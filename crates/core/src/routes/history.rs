use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, P, Query};
use crate::http::J;
use crate::lang::is_lang;
use crate::jsish::{js_trim, nullish_string};
use crate::state::AppState;
use crate::util::{like_pattern, new_id, now, page_params, req_string, ReqString};
use axum::extract::State;
use rusqlite::types::Value as Sql;
use rusqlite::{params_from_iter, Connection, OptionalExtension, Row};
use serde_json::{json, Value};

pub struct NewHistory<'a> {
    pub kind: &'a str,
    pub src: &'a str,
    pub dst: &'a str,
    pub from: &'a str,
    pub to: &'a str,
    pub model: &'a str,
    pub ref_id: Option<&'a str>,
}

pub fn save_history(c: &Connection, user_id: &str, h: &NewHistory) -> ApiResult<String> {
    let id = new_id(8);
    c.execute(
        "INSERT INTO history(id,user_id,type,src,dst,from_lang,to_lang,model,ref_id,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)",
        rusqlite::params![id, user_id, h.kind, h.src, h.dst, h.from, h.to, h.model, h.ref_id, now()],
    )?;
    Ok(id)
}

pub fn remove_history_by_ref(c: &Connection, ref_id: &str) -> ApiResult<()> {
    c.execute("DELETE FROM history WHERE ref_id = ?", [ref_id])?;
    Ok(())
}

fn to_history(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>("id")?, "type": r.get::<_, String>("type")?, "src": r.get::<_, String>("src")?,
        "dst": r.get::<_, String>("dst")?, "from": r.get::<_, String>("from_lang")?, "to": r.get::<_, String>("to_lang")?,
        "model": r.get::<_, String>("model")?, "refId": r.get::<_, Option<String>>("ref_id")?, "createdAt": r.get::<_, i64>("created_at")?,
    }))
}

fn to_favorite(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>("id")?, "src": r.get::<_, String>("src")?, "dst": r.get::<_, String>("dst")?,
        "from": r.get::<_, String>("from_lang")?, "to": r.get::<_, String>("to_lang")?, "createdAt": r.get::<_, i64>("created_at")?,
    }))
}

/// Shared list query: `where` fragments are built from constants only, values are bound.
fn paged_list(
    c: &Connection,
    table: &str,
    where_: &[String],
    mut args: Vec<Sql>,
    limit: i64,
    offset: i64,
    map: fn(&Row<'_>) -> rusqlite::Result<Value>,
) -> ApiResult<Value> {
    let w = where_.join(" AND ");
    let total: i64 = c.query_row(&format!("SELECT COUNT(*) c FROM {table} WHERE {w}"), params_from_iter(args.iter()), |r| r.get("c"))?;
    args.push(Sql::Integer(limit));
    args.push(Sql::Integer(offset));
    let mut stmt = c.prepare(&format!("SELECT * FROM {table} WHERE {w} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?"))?;
    let items = stmt.query_map(params_from_iter(args.iter()), map)?.collect::<Result<Vec<_>, _>>()?;
    Ok(json!({"items": items, "total": total}))
}

fn search_clause(q: &Query, where_: &mut Vec<String>, args: &mut Vec<Sql>) {
    let text = js_trim(q.get("q").unwrap_or("")).to_string();
    if !text.is_empty() {
        where_.push("(src LIKE ? ESCAPE '\\' OR dst LIKE ? ESCAPE '\\')".into());
        args.push(Sql::Text(like_pattern(&text)));
        args.push(Sql::Text(like_pattern(&text)));
    }
}

pub async fn list_history(State(st): State<AppState>, Auth(user): Auth, q: Query) -> ApiResult<J> {
    let p = page_params(&q.to_map(), 20);
    let mut where_ = vec!["user_id = ?".to_string()];
    let mut args = vec![Sql::Text(user.id.clone())];
    let kind = q.get("type").unwrap_or("");
    if ["text", "doc", "image", "graphic", "web"].contains(&kind) {
        where_.push("type = ?".into());
        args.push(Sql::Text(kind.to_string()));
    }
    search_clause(&q, &mut where_, &mut args);
    Ok(J(st.db.with(|c| paged_list(c, "history", &where_, args, p.limit, p.offset, to_history))?))
}

pub async fn delete_history(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with(|c| {
        c.execute("DELETE FROM history WHERE id = ? AND user_id = ?", [&p[0], &user.id])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn clear_history(State(st): State<AppState>, Auth(user): Auth) -> ApiResult<J> {
    st.db.with(|c| {
        c.execute("DELETE FROM history WHERE user_id = ?", [&user.id])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn list_favorites(State(st): State<AppState>, Auth(user): Auth, q: Query) -> ApiResult<J> {
    let p = page_params(&q.to_map(), 20);
    let mut where_ = vec!["user_id = ?".to_string()];
    let mut args = vec![Sql::Text(user.id.clone())];
    search_clause(&q, &mut where_, &mut args);
    Ok(J(st.db.with(|c| paged_list(c, "favorites", &where_, args, p.limit, p.offset, to_favorite))?))
}

pub async fn add_favorite(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let src = req_string(b.get("src"), "原文", ReqString { max: 20000, trim: false, ..Default::default() })?;
    let dst = req_string(b.get("dst"), "译文", ReqString { max: 20000, trim: false, ..Default::default() })?;
    let from = nullish_string(b.get("from"));
    let to = nullish_string(b.get("to"));
    if !is_lang(&to) || (from != "auto" && !is_lang(&from)) {
        return Err(ApiError::bad("语言参数不正确"));
    }
    let item = st.db.with(|c| {
        let existing = c
            .query_row(
                "SELECT * FROM favorites WHERE user_id = ? AND src = ? AND dst = ? AND from_lang = ? AND to_lang = ?",
                rusqlite::params![user.id, src, dst, from, to],
                to_favorite,
            )
            .optional()?;
        if let Some(e) = existing {
            return Ok(e);
        }
        let id = new_id(8);
        c.execute(
            "INSERT INTO favorites(id,user_id,src,dst,from_lang,to_lang,created_at) VALUES(?,?,?,?,?,?,?)",
            rusqlite::params![id, user.id, src, dst, from, to, now()],
        )?;
        Ok(c.query_row("SELECT * FROM favorites WHERE id = ?", [&id], to_favorite)?)
    })?;
    Ok(J(json!({"favorite": item})))
}

pub async fn delete_favorite(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let changes = st.db.with(|c| Ok(c.execute("DELETE FROM favorites WHERE id = ? AND user_id = ?", [&p[0], &user.id])?))?;
    if changes == 0 {
        return Err(ApiError::not_found("收藏不存在"));
    }
    Ok(J(json!({"ok": true})))
}
