use crate::error::{ApiError, ApiResult};
use crate::explain::explain;
use crate::extract::{Auth, Body};
use crate::http::{sse_frame, sse_response, J};
use crate::jsish::{js_string, js_trim, truthy, utf16_len};
use crate::lang::{detect_lang, is_lang};
use crate::models::{get_model, DEFAULT_MODEL};
use crate::mt::{MtError, StreamSink, TranslateOpts};
use crate::routes::engines::resolve_engine;
use crate::routes::glossaries::resolve_glossary_entries;
use crate::routes::history::{save_history, NewHistory};
use crate::routes::styles::resolve_style_prompt;
use crate::state::AppState;
use axum::extract::State;
use axum::response::{IntoResponse, Response};
use futures_util::future::try_join_all;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};
use tokio::sync::mpsc;

const MAX_TEXT: usize = 20000;
const MAX_BATCH: usize = 200;

pub(crate) fn check_model(v: Option<&Value>) -> ApiResult<String> {
    let id = if truthy(v) { js_string(v) } else { DEFAULT_MODEL.to_string() };
    get_model(&id).map(|m| m.id.to_string()).ok_or_else(|| ApiError::bad("不支持的翻译模型"))
}

pub(crate) fn check_langs(from: &str, to: &str) -> ApiResult<()> {
    if !is_lang(to) {
        return Err(ApiError::bad("不支持的目标语言"));
    }
    if from != "auto" && !is_lang(from) {
        return Err(ApiError::bad("不支持的源语言"));
    }
    Ok(())
}

/// `b.from || 'auto'`.
pub(crate) fn from_field(b: &Body) -> String {
    if truthy(b.get("from")) { js_string(b.get("from")) } else { "auto".into() }
}

pub(crate) fn to_field(b: &Body) -> String {
    js_string(b.get("to"))
}

fn normalize_newlines(s: &str) -> String {
    static CRLF: OnceLock<Regex> = OnceLock::new();
    CRLF.get_or_init(|| Regex::new(r"\r\n?").expect("regex")).replace_all(s, "\n").into_owned()
}

pub async fn translate(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<Response> {
    let raw = match b.str("text") {
        Some(t) if !js_trim(t).is_empty() => t,
        _ => return Err(ApiError::bad("请输入要翻译的内容")),
    };
    let text = normalize_newlines(raw);
    if utf16_len(&text) > MAX_TEXT {
        return Err(ApiError::bad(format!("单次翻译最多 {MAX_TEXT} 个字符")));
    }
    let from = from_field(&b);
    let to = to_field(&b);
    check_langs(&from, &to)?;
    let model = check_model(b.get("model"))?;
    let style_prompt = resolve_style_prompt(&st.db, Some(&user.id), b.get("styleId"))?;
    let entries = resolve_glossary_entries(&st.db, Some(&user.id), b.get("glossaryId"))?;
    let engine = resolve_engine(&st.db, &user.id, b.get("engineId"))?;
    let detected = if from == "auto" { detect_lang(&text) } else { from.clone() };
    let opts = TranslateOpts { engine, from, to: to.clone(), model: model.clone(), style_prompt, entries: Arc::new(entries) };

    let finish = {
        let db = st.db.clone();
        let (text, detected, to, model, uid) = (text.clone(), detected.clone(), to.clone(), model.clone(), user.id.clone());
        move |translation: &str| -> ApiResult<Option<String>> {
            let h = NewHistory { kind: "text", src: &text, dst: translation, from: &detected, to: &to, model: &model, ref_id: None };
            Ok(Some(db.with(|c| save_history(c, &uid, &h))?))
        }
    };

    if !truthy(b.get("stream")) {
        let translation = st.mt.translate_text(&text, &opts).await?;
        let history_id = finish(&translation)?;
        let mut out = json!({"translation": translation, "from": detected, "model": model});
        if let Some(id) = history_id {
            out["historyId"] = json!(id);
        }
        return Ok(J(out).into_response());
    }

    let (tx, rx) = mpsc::channel(64);
    let mt = st.mt.clone();
    let task = tokio::spawn(async move {
        let mut sink = StreamSink::new(tx.clone());
        let result = match mt.translate_text_stream(&text, &opts, &mut sink).await {
            Ok(translation) => finish(&translation).map_err(|e| MtError::Engine { message: e.message, detail: String::new(), retryable: false }),
            Err(e) => Err(e),
        };
        let event = match result {
            Ok(history_id) => {
                let mut ev = json!({"done": true, "from": detected});
                if let Some(id) = history_id {
                    ev["historyId"] = json!(id);
                }
                ev
            }
            Err(MtError::Closed) => return,
            Err(e) => {
                let message = e.message();
                if let MtError::Engine { detail, .. } = &e {
                    eprintln!("[translate:stream] {message} {detail}");
                }
                json!({"error": if message.is_empty() { "翻译失败".to_string() } else { message }})
            }
        };
        let _ = tx.send(sse_frame(&event)).await;
    });
    Ok(sse_response(rx, task.abort_handle()))
}

pub async fn batch(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let texts: Vec<&str> = match b.get("texts") {
        Some(Value::Array(a)) if !a.is_empty() && a.iter().all(Value::is_string) => a.iter().filter_map(Value::as_str).collect(),
        _ => return Err(ApiError::bad("请提供待翻译文本数组")),
    };
    if texts.len() > MAX_BATCH {
        return Err(ApiError::bad(format!("单次最多翻译 {MAX_BATCH} 段文本")));
    }
    if texts.iter().map(|t| utf16_len(t)).sum::<usize>() > MAX_TEXT {
        return Err(ApiError::bad(format!("单次翻译最多 {MAX_TEXT} 个字符")));
    }
    let from = from_field(&b);
    let to = to_field(&b);
    check_langs(&from, &to)?;
    let model = check_model(b.get("model"))?;
    let style_prompt = resolve_style_prompt(&st.db, Some(&user.id), b.get("styleId"))?;
    let entries = resolve_glossary_entries(&st.db, Some(&user.id), b.get("glossaryId"))?;
    let engine = resolve_engine(&st.db, &user.id, b.get("engineId"))?;
    let detected = if from == "auto" { detect_lang(&texts.join("\n")) } else { from.clone() };
    let opts = TranslateOpts { engine, from, to, model, style_prompt, entries: Arc::new(entries) };
    let translations = try_join_all(texts.iter().map(|t| {
        let opts = &opts;
        let st = &st;
        async move {
            if js_trim(t).is_empty() { Ok(t.to_string()) } else { st.mt.translate_text(t, opts).await }
        }
    }))
    .await?;
    Ok(J(json!({"translations": translations, "from": detected})))
}

pub async fn explain_route(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let text = match b.str("text") {
        Some(t) if !js_trim(t).is_empty() => js_trim(t),
        _ => return Err(ApiError::bad("请输入要释义的内容")),
    };
    if utf16_len(text) > 500 {
        return Err(ApiError::bad("释义内容最多 500 个字符"));
    }
    let to = to_field(&b);
    if !is_lang(&to) {
        return Err(ApiError::bad("不支持的目标语言"));
    }
    let engine = resolve_engine(&st.db, &user.id, b.get("engineId"))?;
    let markdown = explain(&st.mt, &engine, text, &to).await?;
    Ok(J(json!({"markdown": markdown})))
}
