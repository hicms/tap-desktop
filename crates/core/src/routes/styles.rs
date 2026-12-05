use crate::db::Db;
use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, MaybeAuth, P};
use crate::http::J;
use crate::jsish::{js_string, truthy};
use crate::routes::misc::builtin_styles_json;
use crate::seed::builtin_styles;
use crate::state::AppState;
use crate::util::{new_id, now, req_string_max};
use axum::extract::State;
use rusqlite::{OptionalExtension, Row};
use serde_json::{json, Value};

const MAX_STYLES: i64 = 20;

fn to_style(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>("id")?, "name": r.get::<_, String>("name")?, "emoji": r.get::<_, String>("emoji")?,
        "prompt": r.get::<_, String>("prompt")?, "builtin": false,
    }))
}

/// Prompt text for a style id; empty for "no style".
pub fn resolve_style_prompt(db: &Db, user_id: Option<&str>, style_id: Option<&Value>) -> ApiResult<String> {
    if !truthy(style_id) {
        return Ok(String::new());
    }
    let id = js_string(style_id);
    if let Some(b) = builtin_styles().iter().find(|s| s.id == id) {
        return Ok(b.prompt.clone());
    }
    let Some(uid) = user_id else { return Err(ApiError::unauthorized_default()) };
    let row: Option<String> = db.with(|c| {
        Ok(c.query_row("SELECT prompt FROM styles WHERE id = ? AND user_id = ?", [&id, uid], |r| r.get("prompt")).optional()?)
    })?;
    row.ok_or_else(|| ApiError::bad("翻译风格不存在"))
}

struct StyleInput {
    name: String,
    emoji: String,
    prompt: String,
}

fn parse_body(b: &Body) -> ApiResult<StyleInput> {
    let default_emoji = Value::String("✨".into());
    let emoji = if truthy(b.get("emoji")) { b.get("emoji") } else { Some(&default_emoji) };
    Ok(StyleInput {
        name: req_string_max(b.get("name"), "风格名称", 20)?,
        emoji: req_string_max(emoji, "图标", 8)?,
        prompt: req_string_max(b.get("prompt"), "风格提示词", 500)?,
    })
}

pub async fn list(State(st): State<AppState>, MaybeAuth(user): MaybeAuth) -> ApiResult<J> {
    let mut items = builtin_styles_json();
    if let Some(u) = user {
        let mine = st.db.with(|c| {
            let mut stmt = c.prepare("SELECT * FROM styles WHERE user_id = ? ORDER BY created_at, rowid")?;
            let rows = stmt.query_map([&u.id], to_style)?.collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })?;
        items.extend(mine);
    }
    Ok(J(json!({"items": items})))
}

pub async fn create(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let v = parse_body(&b)?;
    let item = st.db.with_tx(|c| {
        let count: i64 = c.query_row("SELECT COUNT(*) c FROM styles WHERE user_id = ?", [&user.id], |r| r.get("c"))?;
        if count >= MAX_STYLES {
            return Err(ApiError::bad(format!("最多可创建 {MAX_STYLES} 个自定义风格")));
        }
        let id = format!("u:{}", new_id(6));
        c.execute(
            "INSERT INTO styles(id,user_id,name,emoji,prompt,created_at) VALUES(?,?,?,?,?,?)",
            rusqlite::params![id, user.id, v.name, v.emoji, v.prompt, now()],
        )?;
        Ok(c.query_row("SELECT * FROM styles WHERE id = ?", [&id], to_style)?)
    })?;
    Ok(J(json!({"item": item})))
}

fn check_own(c: &rusqlite::Connection, id: &str, user_id: &str) -> ApiResult<()> {
    if id.starts_with("builtin:") {
        return Err(ApiError::forbidden("内置风格不可修改或删除"));
    }
    let found = c.query_row("SELECT id FROM styles WHERE id = ? AND user_id = ?", [id, user_id], |_| Ok(())).optional()?;
    found.ok_or_else(|| ApiError::not_found("风格不存在"))
}

pub async fn update(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let id = &p[0];
    st.db.with(|c| check_own(c, id, &user.id))?;
    let v = parse_body(&b)?;
    let item = st.db.with_tx(|c| {
        c.execute("UPDATE styles SET name = ?, emoji = ?, prompt = ? WHERE id = ?", rusqlite::params![v.name, v.emoji, v.prompt, id])?;
        Ok(c.query_row("SELECT * FROM styles WHERE id = ?", [id], to_style).optional()?)
    })?;
    let item = item.ok_or_else(|| ApiError::not_found("风格不存在"))?;
    Ok(J(json!({"item": item})))
}

pub async fn remove(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with(|c| {
        check_own(c, &p[0], &user.id)?;
        c.execute("DELETE FROM styles WHERE id = ?", [&p[0]])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}
