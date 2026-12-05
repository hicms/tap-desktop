use crate::error::{ApiError, ApiResult};
use crate::extract::{Body, MaybeAuth};
use crate::http::J;
use crate::jsish::{head_utf16, js_trim, nullish_string, utf16_len};
use crate::lang::{detect_lang, languages};
use crate::models::MODELS;
use crate::seed::builtin_styles;
use crate::state::AppState;
use crate::util::{new_id, now, req_string_max};
use axum::extract::State;
use serde_json::{json, Value};

pub async fn config(State(st): State<AppState>) -> ApiResult<J> {
    let cats = st.db.with(|c| {
        let mut stmt = c.prepare("SELECT * FROM common_glossaries ORDER BY sort")?;
        let rows = stmt
            .query_map([], |r| {
                Ok(json!({
                    "id": format!("common:{}", r.get::<_, String>("id")?),
                    "name": r.get::<_, String>("name")?,
                    "nameZh": r.get::<_, String>("name_zh")?,
                    "from": r.get::<_, String>("from_lang")?,
                    "to": r.get::<_, String>("to_lang")?,
                }))
            })?
            .collect::<Result<Vec<Value>, _>>()?;
        Ok(rows)
    })?;
    let models: Vec<Value> = MODELS.iter().map(|m| json!({"id": m.id, "name": m.name, "description": m.description})).collect();
    Ok(J(json!({
        "languages": languages(),
        "models": models,
        "builtinStyles": builtin_styles_json(),
        "glossaryCategories": cats,
    })))
}

pub fn builtin_styles_json() -> Vec<Value> {
    builtin_styles().iter().map(|s| json!({"id": s.id, "name": s.name, "emoji": s.emoji, "prompt": s.prompt, "builtin": true})).collect()
}

pub async fn feedback(State(st): State<AppState>, MaybeAuth(user): MaybeAuth, body: Body) -> ApiResult<J> {
    let content = req_string_max(body.get("content"), "反馈内容", 2000)?;
    let contact = body.str("contact").map(|c| head_utf16(js_trim(c), 100).to_string());
    if utf16_len(&content) < 2 {
        return Err(ApiError::bad("反馈内容太短了"));
    }
    let contact = contact.filter(|c| !c.is_empty());
    st.db.with(|c| {
        c.execute(
            "INSERT INTO feedback(id,user_id,content,contact,created_at) VALUES(?,?,?,?,?)",
            rusqlite::params![new_id(8), user.as_ref().map(|u| u.id.as_str()), content, contact, now()],
        )?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn detect(body: Body) -> ApiResult<J> {
    Ok(J(json!({"lang": detect_lang(&nullish_string(body.get("text")))})))
}
