use crate::csv::{csv_cell, parse_csv};
use crate::db::Db;
use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, MaybeAuth, P, Query};
use crate::http::J;
use crate::jsish::{head_utf16, js_string, js_trim, nullish_string, utf16_len};
use crate::lang::is_lang;
use crate::state::AppState;
use crate::util::{content_disposition, like_pattern, new_id, now, page_params, random_below, req_string_max, safe_filename};
use axum::extract::State;
use axum::http::{header, HeaderValue};
use axum::response::{IntoResponse, Response};
use rusqlite::types::Value as Sql;
use rusqlite::{params_from_iter, Connection, OptionalExtension, Row};
use serde_json::{json, Value};

const MAX_GLOSSARIES: i64 = 50;
const MAX_IMPORT_ROWS: usize = 5000;
const MAX_ENTRIES: i64 = 20000;
const COMMON_PREFIX: &str = "common:";
const SHARE_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub struct Entry {
    pub src: String,
    pub dst: String,
}

struct Glossary {
    id: String,
    name: String,
    from_lang: String,
    to_lang: String,
    description: String,
    entry_count: i64,
    created_at: i64,
}

impl Glossary {
    fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            name: r.get("name")?,
            from_lang: r.get("from_lang")?,
            to_lang: r.get("to_lang")?,
            description: r.get("description")?,
            entry_count: r.get("entry_count")?,
            created_at: r.get("created_at")?,
        })
    }
    fn to_json(&self) -> Value {
        json!({
            "id": self.id, "name": self.name, "from": self.from_lang, "to": self.to_lang,
            "description": self.description, "entryCount": self.entry_count, "createdAt": self.created_at,
        })
    }
}

fn entry_json(r: &Row<'_>) -> rusqlite::Result<Value> {
    Ok(json!({
        "id": r.get::<_, String>("id")?, "glossaryId": r.get::<_, String>("glossary_id")?, "src": r.get::<_, String>("src")?,
        "dst": r.get::<_, String>("dst")?, "createdAt": r.get::<_, i64>("created_at")?,
    }))
}

const GLOSSARY_SELECT: &str =
    "SELECT g.*, (SELECT COUNT(*) FROM glossary_entries e WHERE e.glossary_id = g.id) AS entry_count FROM glossaries g";

fn get_g(c: &Connection, id: &str, user_id: &str) -> ApiResult<Glossary> {
    let g = c
        .query_row(&format!("{GLOSSARY_SELECT} WHERE g.id = ? AND g.user_id = ?"), [id, user_id], Glossary::from_row)
        .optional()?;
    g.ok_or_else(|| ApiError::not_found("术语库不存在"))
}

/// Entries usable for translation: the user's glossary or a built-in common one (id "common:xxx").
pub fn resolve_glossary_entries(db: &Db, user_id: Option<&str>, glossary_id: Option<&Value>) -> ApiResult<Vec<Entry>> {
    if !crate::jsish::truthy(glossary_id) {
        return Ok(vec![]);
    }
    let gid = js_string(glossary_id);
    let read = |c: &Connection, sql: &str, id: &str| -> ApiResult<Vec<Entry>> {
        let mut stmt = c.prepare(sql)?;
        let rows = stmt
            .query_map([id], |r| Ok(Entry { src: r.get("src")?, dst: r.get("dst")? }))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    };
    if let Some(common) = gid.strip_prefix(COMMON_PREFIX) {
        return db.with(|c| read(c, "SELECT src, dst FROM common_entries WHERE glossary_id = ?", common));
    }
    let Some(uid) = user_id else { return Err(ApiError::unauthorized_default()) };
    db.with(|c| {
        let found = c.query_row("SELECT id FROM glossaries WHERE id = ? AND user_id = ?", [&gid, uid], |_| Ok(())).optional()?;
        if found.is_none() {
            return Err(ApiError::bad("术语库不存在"));
        }
        read(c, "SELECT src, dst FROM glossary_entries WHERE glossary_id = ?", &gid)
    })
}

struct NewGlossary<'a> {
    name: &'a str,
    from: &'a str,
    to: &'a str,
    description: &'a str,
}

fn insert_glossary(c: &Connection, user_id: &str, g: &NewGlossary) -> ApiResult<String> {
    let count: i64 = c.query_row("SELECT COUNT(*) c FROM glossaries WHERE user_id = ?", [user_id], |r| r.get("c"))?;
    if count >= MAX_GLOSSARIES {
        return Err(ApiError::bad(format!("最多可创建 {MAX_GLOSSARIES} 个术语库")));
    }
    let id = format!("g_{}", new_id(6));
    c.execute(
        "INSERT INTO glossaries(id,user_id,name,from_lang,to_lang,description,created_at) VALUES(?,?,?,?,?,?,?)",
        rusqlite::params![id, user_id, g.name, g.from, g.to, g.description, now()],
    )?;
    Ok(id)
}

fn insert_entry(c: &Connection, glossary_id: &str, src: &str, src_key: &str, dst: &str) -> ApiResult<String> {
    let id = new_id(8);
    c.execute(
        "INSERT INTO glossary_entries(id,glossary_id,src,src_key,dst,created_at) VALUES(?,?,?,?,?,?)",
        rusqlite::params![id, glossary_id, src, src_key, dst, now()],
    )?;
    Ok(id)
}

fn lang_or_bad(v: Option<&Value>, label: &str) -> ApiResult<String> {
    match v {
        Some(Value::String(s)) if is_lang(s) => Ok(s.clone()),
        _ => Err(ApiError::bad(format!("{label}语言不正确"))),
    }
}

pub async fn list_common(State(st): State<AppState>, MaybeAuth(_u): MaybeAuth) -> ApiResult<J> {
    let items = st.db.with(|c| {
        let mut stmt = c.prepare(
            "SELECT c.*, (SELECT COUNT(*) FROM common_entries e WHERE e.glossary_id = c.id) AS entry_count FROM common_glossaries c ORDER BY c.sort",
        )?;
        let rows = stmt
            .query_map([], |r| {
                Ok(json!({
                    "id": format!("{COMMON_PREFIX}{}", r.get::<_, String>("id")?), "name": r.get::<_, String>("name")?,
                    "nameZh": r.get::<_, String>("name_zh")?, "from": r.get::<_, String>("from_lang")?,
                    "to": r.get::<_, String>("to_lang")?, "entryCount": r.get::<_, i64>("entry_count")?,
                }))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })?;
    Ok(J(json!({"items": items})))
}

pub async fn add_common(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let cid = p[0].strip_prefix(COMMON_PREFIX).unwrap_or(&p[0]).to_string();
    let item = st.db.with_tx(|c| {
        let cg = c
            .query_row("SELECT * FROM common_glossaries WHERE id = ?", [&cid], |r| {
                Ok((r.get::<_, String>("name_zh")?, r.get::<_, String>("from_lang")?, r.get::<_, String>("to_lang")?))
            })
            .optional()?;
        let Some((name_zh, from, to)) = cg else { return Err(ApiError::not_found("常用词库不存在")) };
        let desc = format!("来自常用词库「{name_zh}」");
        let gid = insert_glossary(c, &user.id, &NewGlossary { name: &name_zh, from: &from, to: &to, description: &desc })?;
        let mut stmt = c.prepare("SELECT src, dst FROM common_entries WHERE glossary_id = ?")?;
        let entries = stmt
            .query_map([&cid], |r| Ok((r.get::<_, String>("src")?, r.get::<_, String>("dst")?)))?
            .collect::<Result<Vec<_>, _>>()?;
        for (src, dst) in entries {
            insert_entry(c, &gid, &src, &src.to_lowercase(), &dst)?;
        }
        Ok(get_g(c, &gid, &user.id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn redeem(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let code = js_trim(&nullish_string(b.get("code"))).to_uppercase();
    if code.is_empty() {
        return Err(ApiError::bad("请输入分享码"));
    }
    let item = st.db.with_tx(|c| {
        let src = c
            .query_row(
                "SELECT g.* FROM glossary_shares s JOIN glossaries g ON g.id = s.glossary_id WHERE s.code = ?",
                [&code],
                |r| {
                    Ok((
                        r.get::<_, String>("id")?, r.get::<_, String>("name")?, r.get::<_, String>("from_lang")?,
                        r.get::<_, String>("to_lang")?, r.get::<_, String>("description")?,
                    ))
                },
            )
            .optional()?;
        let Some((sid, name, from, to, description)) = src else { return Err(ApiError::bad("分享码无效或已失效")) };
        let new_name = format!("{name}(分享)");
        let gid = insert_glossary(c, &user.id, &NewGlossary { name: head_utf16(&new_name, 40), from: &from, to: &to, description: &description })?;
        let mut stmt = c.prepare("SELECT src, src_key, dst FROM glossary_entries WHERE glossary_id = ?")?;
        let entries = stmt
            .query_map([&sid], |r| Ok((r.get::<_, String>("src")?, r.get::<_, String>("src_key")?, r.get::<_, String>("dst")?)))?
            .collect::<Result<Vec<_>, _>>()?;
        for (s, k, d) in entries {
            insert_entry(c, &gid, &s, &k, &d)?;
        }
        Ok(get_g(c, &gid, &user.id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn list(State(st): State<AppState>, Auth(user): Auth) -> ApiResult<J> {
    let items = st.db.with(|c| {
        let mut stmt = c.prepare(&format!("{GLOSSARY_SELECT} WHERE g.user_id = ? ORDER BY g.created_at DESC, g.rowid DESC"))?;
        let rows = stmt.query_map([&user.id], Glossary::from_row)?.map(|g| g.map(|g| g.to_json())).collect::<Result<Vec<_>, _>>()?;
        Ok(rows)
    })?;
    Ok(J(json!({"items": items})))
}

pub async fn create(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let name = req_string_max(b.get("name"), "术语库名称", 40)?;
    let from = lang_or_bad(b.get("from"), "源")?;
    let to = lang_or_bad(b.get("to"), "目标")?;
    let description = b.str("description").map(|d| head_utf16(js_trim(d), 200).to_string()).unwrap_or_default();
    let item = st.db.with_tx(|c| {
        let id = insert_glossary(c, &user.id, &NewGlossary { name: &name, from: &from, to: &to, description: &description })?;
        Ok(get_g(c, &id, &user.id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn update(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let g = st.db.with(|c| get_g(c, &p[0], &user.id))?;
    let name = match b.get("name") {
        Some(v) => req_string_max(Some(v), "术语库名称", 40)?,
        None => g.name.clone(),
    };
    let from = match b.get("from") {
        Some(v) => lang_or_bad(Some(v), "源")?,
        None => g.from_lang.clone(),
    };
    let to = match b.get("to") {
        Some(v) => lang_or_bad(Some(v), "目标")?,
        None => g.to_lang.clone(),
    };
    let description = match b.get("description") {
        Some(v) => head_utf16(js_trim(&js_string(Some(v))), 200).to_string(),
        None => g.description.clone(),
    };
    let item = st.db.with_tx(|c| {
        c.execute(
            "UPDATE glossaries SET name = ?, from_lang = ?, to_lang = ?, description = ? WHERE id = ?",
            rusqlite::params![name, from, to, description, g.id],
        )?;
        Ok(get_g(c, &g.id, &user.id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn remove(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        c.execute("DELETE FROM glossaries WHERE id = ?", [&g.id])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn list_entries(State(st): State<AppState>, Auth(user): Auth, P(p): P, q: Query) -> ApiResult<J> {
    let pg = page_params(&q.to_map(), 20);
    let out = st.db.with(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let mut where_ = "glossary_id = ?".to_string();
        let mut args = vec![Sql::Text(g.id)];
        let text = js_trim(q.get("q").unwrap_or("")).to_string();
        if !text.is_empty() {
            where_.push_str(" AND (src LIKE ? ESCAPE '\\' OR dst LIKE ? ESCAPE '\\')");
            args.push(Sql::Text(like_pattern(&text)));
            args.push(Sql::Text(like_pattern(&text)));
        }
        let total: i64 = c.query_row(&format!("SELECT COUNT(*) c FROM glossary_entries WHERE {where_}"), params_from_iter(args.iter()), |r| r.get("c"))?;
        args.push(Sql::Integer(pg.limit));
        args.push(Sql::Integer(pg.offset));
        let mut stmt = c.prepare(&format!("SELECT * FROM glossary_entries WHERE {where_} ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?"))?;
        let items = stmt.query_map(params_from_iter(args.iter()), entry_json)?.collect::<Result<Vec<_>, _>>()?;
        Ok(json!({"items": items, "total": total}))
    })?;
    Ok(J(out))
}

fn entry_fields(b: &Body) -> ApiResult<(String, String)> {
    Ok((req_string_max(b.get("src"), "原文术语", 200)?, req_string_max(b.get("dst"), "译文术语", 500)?))
}

pub async fn add_entry(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let item = st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let (src, dst) = entry_fields(&b)?;
        let key = src.to_lowercase();
        let dup = c.query_row("SELECT 1 FROM glossary_entries WHERE glossary_id = ? AND src_key = ?", [&g.id, &key], |_| Ok(())).optional()?;
        if dup.is_some() {
            return Err(ApiError::bad("该术语已存在"));
        }
        if g.entry_count >= MAX_ENTRIES {
            return Err(ApiError::bad(format!("单个术语库最多 {MAX_ENTRIES} 条术语")));
        }
        let id = insert_entry(c, &g.id, &src, &key, &dst)?;
        Ok(c.query_row("SELECT * FROM glossary_entries WHERE id = ?", [&id], entry_json)?)
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn update_entry(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let item = st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let exists = c.query_row("SELECT id FROM glossary_entries WHERE id = ? AND glossary_id = ?", [&p[1], &g.id], |_| Ok(())).optional()?;
        if exists.is_none() {
            return Err(ApiError::not_found("术语不存在"));
        }
        let (src, dst) = entry_fields(&b)?;
        let key = src.to_lowercase();
        let dup = c
            .query_row("SELECT id FROM glossary_entries WHERE glossary_id = ? AND src_key = ? AND id != ?", [&g.id, &key, &p[1]], |_| Ok(()))
            .optional()?;
        if dup.is_some() {
            return Err(ApiError::bad("该术语已存在"));
        }
        c.execute("UPDATE glossary_entries SET src = ?, src_key = ?, dst = ? WHERE id = ?", rusqlite::params![src, key, dst, p[1]])?;
        Ok(c.query_row("SELECT * FROM glossary_entries WHERE id = ?", [&p[1]], entry_json)?)
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn delete_entry(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let n = c.execute("DELETE FROM glossary_entries WHERE id = ? AND glossary_id = ?", [&p[1], &g.id])?;
        if n == 0 {
            return Err(ApiError::not_found("术语不存在"));
        }
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

fn is_header_src(s: &str) -> bool {
    ["src", "source", "term", "原文", "术语", "源语言", "原词"].contains(&s)
}

fn is_header_dst(s: &str) -> bool {
    ["dst", "target", "translation", "译文", "译法", "目标语言", "译词"].contains(&s)
}

pub async fn import(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let imported = st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let csv = match b.str("csv") {
            Some(s) if !js_trim(s).is_empty() => s,
            _ => return Err(ApiError::bad("请提供 CSV 内容")),
        };
        let stripped = csv.strip_prefix('\u{feff}').unwrap_or(csv);
        let first_line = stripped.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).find(|l| !js_trim(l).is_empty()).unwrap_or("");
        let delim = if !first_line.contains(',') && first_line.contains('\t') { '\t' } else { ',' };
        let mut rows: Vec<Vec<String>> = parse_csv(csv, delim).into_iter().filter(|r| r.iter().any(|c| !js_trim(c).is_empty())).collect();
        if let Some(first) = rows.first() {
            let a = first.first().map(|s| js_trim(s).to_lowercase());
            let d = first.get(1).map(|s| js_trim(s).to_lowercase());
            if a.as_deref().is_some_and(is_header_src) && d.as_deref().is_some_and(is_header_dst) {
                rows.remove(0);
            }
        }
        if rows.len() > MAX_IMPORT_ROWS {
            return Err(ApiError::bad(format!("单次最多导入 {MAX_IMPORT_ROWS} 行")));
        }
        let mut imported = 0;
        for r in rows {
            let src = r.first().map(|s| js_trim(s)).unwrap_or("");
            let dst = r.get(1).map(|s| js_trim(s)).unwrap_or("");
            if src.is_empty() || dst.is_empty() || utf16_len(src) > 200 || utf16_len(dst) > 500 {
                continue;
            }
            let key = src.to_lowercase();
            let exists = c.query_row("SELECT 1 FROM glossary_entries WHERE glossary_id = ? AND src_key = ?", [&g.id, &key], |_| Ok(())).optional()?;
            if exists.is_some() {
                continue;
            }
            insert_entry(c, &g.id, src, &key, dst)?;
            imported += 1;
        }
        Ok(imported)
    })?;
    Ok(J(json!({"imported": imported})))
}

pub async fn export(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<Response> {
    let (name, rows) = st.db.with(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let mut stmt = c.prepare("SELECT src, dst FROM glossary_entries WHERE glossary_id = ? ORDER BY created_at, rowid")?;
        let rows = stmt.query_map([&g.id], |r| Ok((r.get::<_, String>("src")?, r.get::<_, String>("dst")?)))?.collect::<Result<Vec<_>, _>>()?;
        Ok((g.name, rows))
    })?;
    let mut lines = vec!["原文,译文".to_string()];
    lines.extend(rows.iter().map(|(s, d)| format!("{},{}", csv_cell(s), csv_cell(d))));
    let body = format!("\u{feff}{}\r\n", lines.join("\r\n"));
    let mut res = body.into_response();
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/csv; charset=utf-8"));
    let cd = content_disposition(&format!("{}.csv", safe_filename(&name, "术语库")), "attachment");
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(&cd).map_err(ApiError::internal)?);
    Ok(res)
}

pub async fn share(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let code = st.db.with_tx(|c| {
        let g = get_g(c, &p[0], &user.id)?;
        let existing: Option<String> = c.query_row("SELECT code FROM glossary_shares WHERE glossary_id = ?", [&g.id], |r| r.get("code")).optional()?;
        if let Some(code) = existing {
            return Ok(code);
        }
        loop {
            let code: String = (0..8).map(|_| SHARE_ALPHABET[random_below(SHARE_ALPHABET.len())] as char).collect();
            let taken = c.query_row("SELECT 1 FROM glossary_shares WHERE code = ?", [&code], |_| Ok(())).optional()?;
            if taken.is_none() {
                c.execute("INSERT INTO glossary_shares(code,glossary_id,created_at) VALUES(?,?,?)", rusqlite::params![code, g.id, now()])?;
                return Ok(code);
            }
        }
    })?;
    Ok(J(json!({"code": code})))
}
