use crate::doc_export::{build_download, ExportDoc, ExportPara};
use crate::doc_parse::{decode_text, detect_sample, ensure_paragraphs, ext_allowed, parse_pdf, parse_web_page, Para};
use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, P, Query};
use crate::http::J;
use crate::jsish::{head_utf16, js_string, js_trim, to_number, truthy};
use crate::lang::{detect_lang, is_lang};
use crate::multipart::authed_upload;
use crate::net::{parse_http_url, safe_fetch, FetchOpts};
use crate::routes::engines::resolve_engine;
use crate::routes::glossaries::resolve_glossary_entries;
use crate::routes::history::remove_history_by_ref;
use crate::routes::styles::resolve_style_prompt;
use crate::routes::translate::{check_langs, check_model, from_field, to_field};
use crate::state::AppState;
use crate::users::UserRow;
use crate::util::{content_disposition, like_pattern, new_id, now, page_params, safe_filename};
use axum::extract::{Request, State};
use axum::http::{header, HeaderValue};
use axum::response::{IntoResponse, Response};
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use std::sync::OnceLock;
use std::time::Duration;

pub const MAX_UPLOAD: usize = 20 * 1024 * 1024;
const MAX_PDF_URL: usize = 30 * 1024 * 1024;

pub struct DocRow {
    pub id: String,
    pub user_id: String,
    pub kind: String,
    pub title: String,
    pub source_name: String,
    pub source_url: Option<String>,
    pub ext: String,
    pub from_lang: String,
    pub to_lang: String,
    pub model: String,
    pub engine_id: Option<String>,
    pub glossary_id: Option<String>,
    pub style_id: Option<String>,
    pub status: String,
    pub error: Option<String>,
    pub total: i64,
    pub done: i64,
    pub run: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

impl DocRow {
    pub fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            user_id: r.get("user_id")?,
            kind: r.get("kind")?,
            title: r.get("title")?,
            source_name: r.get("source_name")?,
            source_url: r.get("source_url")?,
            ext: r.get("ext")?,
            from_lang: r.get("from_lang")?,
            to_lang: r.get("to_lang")?,
            model: r.get("model")?,
            engine_id: r.get("engine_id")?,
            glossary_id: r.get("glossary_id")?,
            style_id: r.get("style_id")?,
            status: r.get("status")?,
            error: r.get("error")?,
            total: r.get("total")?,
            done: r.get("done")?,
            run: r.get("run")?,
            created_at: r.get("created_at")?,
            updated_at: r.get("updated_at")?,
        })
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id, "kind": self.kind, "title": self.title, "sourceName": self.source_name, "sourceUrl": self.source_url,
            "ext": self.ext, "from": self.from_lang, "to": self.to_lang, "model": self.model, "engineId": self.engine_id, "status": self.status, "error": self.error,
            "total": self.total, "done": self.done, "createdAt": self.created_at, "updatedAt": self.updated_at,
        })
    }
}

struct Options {
    from: String,
    to: String,
    model: String,
    engine_id: String,
    glossary_id: Option<String>,
    style_id: Option<String>,
}

fn read_options(st: &AppState, user: &UserRow, b: &Body) -> ApiResult<Options> {
    let from = from_field(b);
    let to = to_field(b);
    check_langs(&from, &to)?;
    let model = check_model(b.get("model"))?;
    resolve_style_prompt(&st.db, Some(&user.id), b.get("styleId"))?;
    resolve_glossary_entries(&st.db, Some(&user.id), b.get("glossaryId"))?;
    let engine_id = resolve_engine(&st.db, &user.id, b.get("engineId"))?.id.clone();
    let pick = |k: &str| truthy(b.get(k)).then(|| js_string(b.get(k)));
    Ok(Options { from, to, model, engine_id, glossary_id: pick("glossaryId"), style_id: pick("styleId") })
}

struct NewDoc {
    kind: &'static str,
    title: String,
    source_name: String,
    source_url: Option<String>,
    ext: String,
    paragraphs: Vec<Para>,
}

fn get_doc(c: &Connection, id: &str, user_id: &str) -> ApiResult<DocRow> {
    let d = c.query_row("SELECT * FROM docs WHERE id = ? AND user_id = ?", [id, user_id], DocRow::from_row).optional()?;
    d.ok_or_else(|| ApiError::not_found("文档不存在"))
}

type ParagraphRow = (i64, String, String, Option<Value>);

fn read_paragraphs(c: &Connection, id: &str) -> ApiResult<Vec<ParagraphRow>> {
    let mut stmt = c.prepare("SELECT idx, src, dst, meta FROM doc_paragraphs WHERE doc_id = ? ORDER BY idx")?;
    let rows = stmt
        .query_map([id], |r| {
            let meta: Option<String> = r.get("meta")?;
            Ok((r.get("idx")?, r.get("src")?, r.get("dst")?, meta.and_then(|m| serde_json::from_str(&m).ok())))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(rows)
}

fn create_doc(st: &AppState, user: &UserRow, o: &Options, d: NewDoc) -> ApiResult<Value> {
    ensure_paragraphs(&d.paragraphs)?;
    let from = if o.from == "auto" { detect_lang(&detect_sample(&d.paragraphs)) } else { o.from.clone() };
    let id = new_id(6);
    let doc = st.db.with_tx(|c| {
        let at = now();
        c.execute(
            "INSERT INTO docs(id,user_id,kind,title,source_name,source_url,ext,from_lang,to_lang,model,engine_id,glossary_id,style_id,status,total,done,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,0,?,?)",
            rusqlite::params![
                id, user.id, d.kind, head_utf16(&d.title, 200), head_utf16(&d.source_name, 300), d.source_url, d.ext, from, o.to, o.model,
                o.engine_id, o.glossary_id, o.style_id, d.paragraphs.len() as i64, at, at
            ],
        )?;
        let mut ins = c.prepare("INSERT INTO doc_paragraphs(doc_id,idx,src,dst,ok,meta) VALUES(?,?,?,?,0,?)")?;
        for (i, p) in d.paragraphs.iter().enumerate() {
            ins.execute(rusqlite::params![id, i as i64, p.src, "", p.meta.as_ref().map(Value::to_string)])?;
        }
        drop(ins);
        get_doc(c, &id, &user.id)
    })?;
    st.doc_worker.enqueue(&id);
    Ok(doc.to_json())
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> ApiResult<T> + Send + 'static) -> ApiResult<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| ApiError::internal(format!("blocking task: {e}")))?
}

pub async fn create(State(st): State<AppState>, req: Request) -> ApiResult<J> {
    let (user, up) = authed_upload(&st, req, MAX_UPLOAD, "file").await?;
    let Some(file) = up.file else { return Err(ApiError::bad("请选择要翻译的文件")) };
    let name = if file.name.is_empty() { "document".to_string() } else { file.name };
    let ext = std::path::Path::new(&name).extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase();
    if !ext_allowed(&ext) {
        return Err(ApiError::bad("不支持该文件格式，请上传 txt、md、srt、vtt、html、docx 或 pdf 文件"));
    }
    let o = read_options(&st, &user, &Body(up.fields))?;
    let (cfg, data, parse_ext) = (st.cfg.clone(), file.data, ext.clone());
    let parsed = blocking(move || crate::doc_parse::parse_upload(&cfg, &data, &parse_ext)).await?;
    static EXT: OnceLock<Regex> = OnceLock::new();
    let stripped = EXT.get_or_init(|| Regex::new(r"\.[^.]+$").expect("static regex")).replace(&name, "").into_owned();
    let base = if stripped.is_empty() { name.clone() } else { stripped };
    let doc = create_doc(
        &st,
        &user,
        &o,
        NewDoc {
            kind: "doc",
            title: parsed.title.filter(|t| !t.is_empty()).unwrap_or(base),
            source_name: name,
            source_url: None,
            ext: if ext == "htm" { "html".into() } else { ext },
            paragraphs: parsed.paragraphs,
        },
    )?;
    Ok(J(json!({"doc": doc})))
}

pub async fn create_from_url(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let kind = b.str("kind").unwrap_or("");
    if kind != "web" && kind != "pdf" {
        return Err(ApiError::bad("不支持的链接类型"));
    }
    let url = parse_http_url(b.get("url"), st.cfg.allow_private_fetch)?;
    let o = read_options(&st, &user, &b)?;
    let hostname = url.host_str().unwrap_or("").to_string();
    if kind == "web" {
        let r = safe_fetch(
            &st.cfg,
            url.clone(),
            FetchOpts { max_bytes: 5 * 1_048_576, timeout: Duration::from_secs(15), accept: "text/html,application/xhtml+xml" },
        )
        .await?;
        if r.buffer.starts_with(b"%PDF-") {
            return Err(ApiError::bad("该链接是 PDF 文件，请使用「PDF 链接翻译」"));
        }
        let fallback = hostname.clone();
        let parsed = blocking(move || Ok(parse_web_page(&decode_text(&r.buffer, &r.content_type), &fallback))).await?;
        let path = if url.path() == "/" { "" } else { url.path() };
        let doc = create_doc(
            &st,
            &user,
            &o,
            NewDoc {
                kind: "web",
                title: parsed.title.filter(|t| !t.is_empty()).unwrap_or_else(|| hostname.clone()),
                source_name: format!("{hostname}{path}"),
                source_url: Some(url.to_string()),
                ext: "html".into(),
                paragraphs: parsed.paragraphs,
            },
        )?;
        return Ok(J(json!({"doc": doc})));
    }
    let r = safe_fetch(&st.cfg, url.clone(), FetchOpts { max_bytes: MAX_PDF_URL, timeout: Duration::from_secs(30), accept: "application/pdf,*/*" }).await?;
    if !r.buffer.starts_with(b"%PDF-") {
        return Err(ApiError::bad("该链接指向的不是 PDF 文件"));
    }
    let cfg = st.cfg.clone();
    let paragraphs = blocking(move || parse_pdf(&cfg, &r.buffer)).await?;
    let last = url.path().split('/').rfind(|s| !s.is_empty()).unwrap_or("");
    let last = percent_encoding::percent_decode_str(last).decode_utf8_lossy().into_owned();
    static PDF_EXT: OnceLock<Regex> = OnceLock::new();
    let last = PDF_EXT.get_or_init(|| Regex::new(r"(?i)\.pdf$").expect("static regex")).replace(&last, "").into_owned();
    let doc = create_doc(
        &st,
        &user,
        &o,
        NewDoc {
            kind: "pdf",
            title: if last.is_empty() { hostname.clone() } else { last.clone() },
            source_name: if last.is_empty() { hostname } else { format!("{last}.pdf") },
            source_url: Some(url.to_string()),
            ext: "pdf".into(),
            paragraphs,
        },
    )?;
    Ok(J(json!({"doc": doc})))
}

pub async fn list(State(st): State<AppState>, Auth(user): Auth, q: Query) -> ApiResult<J> {
    let p = page_params(&q.to_map(), 20);
    let mut where_ = vec!["user_id = ?".to_string()];
    let mut args: Vec<rusqlite::types::Value> = vec![user.id.clone().into()];
    if let Some(kind) = q.get("kind").filter(|k| ["doc", "pdf", "web"].contains(k)) {
        where_.push("kind = ?".into());
        args.push(kind.to_string().into());
    }
    let text = js_trim(q.get("q").unwrap_or("")).to_string();
    if !text.is_empty() {
        where_.push("(title LIKE ? ESCAPE '\\' OR source_name LIKE ? ESCAPE '\\')".into());
        args.push(like_pattern(&text).into());
        args.push(like_pattern(&text).into());
    }
    let w = where_.join(" AND ");
    let out = st.db.with(|c| {
        let total: i64 = c.query_row(&format!("SELECT COUNT(*) c FROM docs WHERE {w}"), rusqlite::params_from_iter(args.iter()), |r| r.get("c"))?;
        args.push(p.limit.into());
        args.push(p.offset.into());
        let mut stmt = c.prepare(&format!("SELECT * FROM docs WHERE {w} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?"))?;
        let items = stmt
            .query_map(rusqlite::params_from_iter(args.iter()), DocRow::from_row)?
            .collect::<Result<Vec<_>, _>>()?
            .iter()
            .map(DocRow::to_json)
            .collect::<Vec<_>>();
        Ok(json!({"items": items, "total": total}))
    })?;
    Ok(J(out))
}

pub async fn get(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let out = st.db.with(|c| {
        let d = get_doc(c, &p[0], &user.id)?;
        let paragraphs: Vec<Value> =
            read_paragraphs(c, &d.id)?.into_iter().map(|(i, src, dst, meta)| json!({"index": i, "src": src, "dst": dst, "meta": meta})).collect();
        Ok(json!({"doc": d.to_json(), "paragraphs": paragraphs}))
    })?;
    Ok(J(out))
}

pub async fn retranslate(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let d = st.db.with(|c| get_doc(c, &p[0], &user.id))?;
    let to = if truthy(b.get("to")) { js_string(b.get("to")) } else { d.to_lang.clone() };
    if !is_lang(&to) {
        return Err(ApiError::bad("不支持的目标语言"));
    }
    let model_value = if truthy(b.get("model")) { b.get("model").cloned() } else { Some(Value::String(d.model.clone())) };
    let model = check_model(model_value.as_ref())?;
    let pick = |key: &str, current: &Option<String>| match b.get(key) {
        Some(v) => truthy(Some(v)).then(|| js_string(Some(v))),
        None => current.clone(),
    };
    let engine_id = if truthy(b.get("engineId")) {
        resolve_engine(&st.db, &user.id, b.get("engineId"))?.id.clone()
    } else {
        crate::routes::engines::resolve_engine_or_default(&st.db, &user.id, d.engine_id.as_deref())?.id.clone()
    };
    let glossary_id = pick("glossaryId", &d.glossary_id);
    let style_id = pick("styleId", &d.style_id);
    resolve_glossary_entries(&st.db, Some(&user.id), glossary_id.clone().map(Value::String).as_ref())?;
    resolve_style_prompt(&st.db, Some(&user.id), style_id.clone().map(Value::String).as_ref())?;
    let doc = st.db.with_tx(|c| {
        c.execute(
            "UPDATE docs SET status = 'queued', error = NULL, done = 0, run = run + 1, to_lang = ?, model = ?, engine_id = ?, glossary_id = ?, style_id = ?, updated_at = ? WHERE id = ?",
            rusqlite::params![to, model, engine_id, glossary_id, style_id, now(), d.id],
        )?;
        c.execute("UPDATE doc_paragraphs SET dst = '', ok = 0 WHERE doc_id = ?", [&d.id])?;
        get_doc(c, &d.id, &user.id)
    })?;
    st.doc_worker.enqueue(&d.id);
    Ok(J(json!({"doc": doc.to_json()})))
}

pub async fn update_paragraph(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let d = st.db.with(|c| get_doc(c, &p[0], &user.id))?;
    let Some(dst) = b.str("dst") else { return Err(ApiError::bad("请提供译文")) };
    let index = to_number(Some(&Value::String(p[1].clone()))).filter(|n| !n.is_nan());
    let changes = match index {
        Some(n) => st.db.with(|c| Ok(c.execute("UPDATE doc_paragraphs SET dst = ?, ok = 1 WHERE doc_id = ? AND idx = ?", rusqlite::params![dst, d.id, n])?))?,
        None => 0,
    };
    if changes == 0 {
        return Err(ApiError::not_found("段落不存在"));
    }
    Ok(J(json!({"ok": true})))
}

pub async fn remove(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with_tx(|c| {
        let d = get_doc(c, &p[0], &user.id)?;
        c.execute("DELETE FROM docs WHERE id = ?", [&d.id])?;
        remove_history_by_ref(c, &d.id)
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn download(State(st): State<AppState>, Auth(user): Auth, P(p): P, q: Query) -> ApiResult<Response> {
    let (d, rows) = st.db.with(|c| {
        let d = get_doc(c, &p[0], &user.id)?;
        let rows = read_paragraphs(c, &d.id)?;
        Ok((d, rows))
    })?;
    let bilingual = q.get("mode") == Some("bilingual");
    let paragraphs: Vec<ExportPara> = rows.into_iter().map(|(_, src, dst, meta)| ExportPara { src, dst, meta }).collect();
    let requested = q.get("format").filter(|f| !f.is_empty());
    let doc = ExportDoc { kind: &d.kind, ext: &d.ext, title: &d.title, to: &d.to_lang };
    let out = build_download(&doc, &paragraphs, bilingual, requested)?;
    let filename = format!("{}-{}.{}", safe_filename(&d.title, "文档"), if bilingual { "双语" } else { "译文" }, out.format);
    let len = out.buffer.len();
    let mut res = out.buffer.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static(out.mime));
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(&content_disposition(&filename, "attachment")).map_err(ApiError::internal)?);
    h.insert(header::CONTENT_LENGTH, HeaderValue::from(len));
    Ok(res)
}
