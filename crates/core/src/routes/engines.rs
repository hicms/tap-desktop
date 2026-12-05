use crate::db::Db;
use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, P};
use crate::http::J;
use crate::jsish::{js_string, js_trim, truthy, utf16_len};
use crate::mt::{Engine, TranslateOpts};
use crate::state::AppState;
use crate::util::{new_id, now, req_string_max};
use axum::extract::State;
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use std::sync::Arc;

const MAX_ENGINES: i64 = 10;
const MAX_KEY: usize = 500;
const NO_ENGINE: &str = "请先在账号设置中添加翻译引擎";

struct EngineRow {
    engine: Engine,
    name: String,
    is_default: bool,
    created_at: i64,
}

impl EngineRow {
    fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            engine: Engine { id: r.get("id")?, base_url: r.get("base_url")?, model: r.get("model")?, api_key: r.get("api_key")? },
            name: r.get("name")?,
            is_default: r.get::<_, i64>("is_default")? != 0,
            created_at: r.get("created_at")?,
        })
    }

    /// The key itself never leaves the backend; the list only shows whether one is set and its last characters.
    fn to_json(&self) -> Value {
        let key = &self.engine.api_key;
        let chars: Vec<char> = key.chars().collect();
        let hint: String = if chars.len() >= 8 { chars[chars.len() - 4..].iter().collect() } else { String::new() };
        json!({
            "id": self.engine.id, "name": self.name, "baseUrl": self.engine.base_url, "model": self.engine.model,
            "hasKey": !key.is_empty(), "keyHint": hint, "isDefault": self.is_default, "createdAt": self.created_at,
        })
    }
}

fn no_engine() -> ApiError {
    ApiError::new(400, "no_engine", NO_ENGINE)
}

fn find(c: &Connection, user_id: &str, id: Option<&str>) -> ApiResult<Option<EngineRow>> {
    let row = match id {
        Some(id) => c.query_row("SELECT * FROM engines WHERE id = ? AND user_id = ?", [id, user_id], EngineRow::from_row).optional()?,
        None => c
            .query_row("SELECT * FROM engines WHERE user_id = ? ORDER BY is_default DESC, created_at, rowid LIMIT 1", [user_id], EngineRow::from_row)
            .optional()?,
    };
    Ok(row)
}

/// The engine a request asked for; with no id, the user's default one.
pub fn resolve_engine(db: &Db, user_id: &str, engine_id: Option<&Value>) -> ApiResult<Arc<Engine>> {
    if truthy(engine_id) {
        let id = js_string(engine_id);
        let row = db.with(|c| find(c, user_id, Some(&id)))?;
        return row.map(|r| Arc::new(r.engine)).ok_or_else(|| ApiError::bad("翻译引擎不存在"));
    }
    resolve_engine_or_default(db, user_id, None)
}

/// Like `resolve_engine`, but a missing (for instance deleted) engine falls back to the default one.
pub fn resolve_engine_or_default(db: &Db, user_id: &str, engine_id: Option<&str>) -> ApiResult<Arc<Engine>> {
    let row = db.with(|c| {
        let chosen = match engine_id {
            Some(id) => find(c, user_id, Some(id))?,
            None => None,
        };
        match chosen {
            Some(r) => Ok(Some(r)),
            None => find(c, user_id, None),
        }
    })?;
    row.map(|r| Arc::new(r.engine)).ok_or_else(no_engine)
}

fn parse_base_url(v: Option<&Value>) -> ApiResult<String> {
    let raw = req_string_max(v, "接口地址", 300)?;
    let lower = raw.to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) || raw.contains(char::is_whitespace) || raw.len() <= "https://".len() {
        return Err(ApiError::bad("接口地址需以 http:// 或 https:// 开头"));
    }
    let base = raw.trim_end_matches('/');
    // People paste the full endpoint; only the base is stored.
    let base = base.strip_suffix("/chat/completions").unwrap_or(base);
    Ok(base.trim_end_matches('/').to_string())
}

fn parse_key(v: Option<&Value>) -> ApiResult<Option<String>> {
    let Some(Value::String(s)) = v else { return Ok(None) };
    let key = js_trim(s);
    if utf16_len(key) > MAX_KEY {
        return Err(ApiError::bad(format!("API Key 不能超过 {MAX_KEY} 个字符")));
    }
    Ok(Some(key.to_string()).filter(|k| !k.is_empty()))
}

struct Input {
    name: String,
    base_url: String,
    model: String,
    api_key: Option<String>,
    make_default: bool,
}

fn parse_body(b: &Body) -> ApiResult<Input> {
    Ok(Input {
        name: req_string_max(b.get("name"), "引擎名称", 30)?,
        base_url: parse_base_url(b.get("baseUrl"))?,
        model: req_string_max(b.get("model"), "模型名称", 100)?,
        api_key: parse_key(b.get("apiKey"))?,
        make_default: truthy(b.get("isDefault")),
    })
}

fn clear_default(c: &Connection, user_id: &str) -> ApiResult<()> {
    c.execute("UPDATE engines SET is_default = 0 WHERE user_id = ?", [user_id])?;
    Ok(())
}

fn get_row(c: &Connection, user_id: &str, id: &str) -> ApiResult<EngineRow> {
    find(c, user_id, Some(id))?.ok_or_else(|| ApiError::not_found("翻译引擎不存在"))
}

pub async fn list(State(st): State<AppState>, Auth(user): Auth) -> ApiResult<J> {
    let items = st.db.with(|c| {
        let mut stmt = c.prepare("SELECT * FROM engines WHERE user_id = ? ORDER BY created_at, rowid")?;
        let rows = stmt.query_map([&user.id], EngineRow::from_row)?.collect::<Result<Vec<_>, _>>()?;
        Ok(rows.iter().map(EngineRow::to_json).collect::<Vec<_>>())
    })?;
    Ok(J(json!({"items": items})))
}

pub async fn create(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let v = parse_body(&b)?;
    let item = st.db.with_tx(|c| {
        let count: i64 = c.query_row("SELECT COUNT(*) c FROM engines WHERE user_id = ?", [&user.id], |r| r.get("c"))?;
        if count >= MAX_ENGINES {
            return Err(ApiError::bad(format!("最多可添加 {MAX_ENGINES} 个翻译引擎")));
        }
        let is_default = v.make_default || count == 0;
        if is_default {
            clear_default(c, &user.id)?;
        }
        let id = format!("e:{}", new_id(6));
        c.execute(
            "INSERT INTO engines(id,user_id,name,base_url,model,api_key,is_default,created_at) VALUES(?,?,?,?,?,?,?,?)",
            rusqlite::params![id, user.id, v.name, v.base_url, v.model, v.api_key.unwrap_or_default(), is_default as i64, now()],
        )?;
        Ok(get_row(c, &user.id, &id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn update(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let id = &p[0];
    let v = parse_body(&b)?;
    let item = st.db.with_tx(|c| {
        let current = get_row(c, &user.id, id)?;
        // An empty key keeps the stored one; the key is never sent to the front end, so it cannot be echoed back.
        let key = v.api_key.unwrap_or(current.engine.api_key);
        if v.make_default {
            clear_default(c, &user.id)?;
        }
        c.execute(
            "UPDATE engines SET name = ?, base_url = ?, model = ?, api_key = ?, is_default = ? WHERE id = ?",
            rusqlite::params![v.name, v.base_url, v.model, key, (v.make_default || current.is_default) as i64, id],
        )?;
        Ok(get_row(c, &user.id, id)?.to_json())
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn remove(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    st.db.with_tx(|c| {
        let row = get_row(c, &user.id, &p[0])?;
        c.execute("DELETE FROM engines WHERE id = ?", [&p[0]])?;
        if row.is_default {
            c.execute(
                "UPDATE engines SET is_default = 1 WHERE id = (SELECT id FROM engines WHERE user_id = ? ORDER BY created_at, rowid LIMIT 1)",
                [&user.id],
            )?;
        }
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

/// Sends one short sentence through the engine as typed in the form, before it is saved.
pub async fn test(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let base_url = parse_base_url(b.get("baseUrl"))?;
    let model = req_string_max(b.get("model"), "模型名称", 100)?;
    let typed_key = parse_key(b.get("apiKey"))?;
    let api_key = match (typed_key, b.get("id")) {
        (Some(k), _) => k,
        (None, Some(id)) if truthy(Some(id)) => st.db.with(|c| get_row(c, &user.id, &js_string(Some(id))))?.engine.api_key,
        _ => String::new(),
    };
    let opts = TranslateOpts {
        engine: Arc::new(Engine { id: String::new(), base_url, model, api_key }),
        from: "en".into(),
        to: "zh".into(),
        model: crate::models::DEFAULT_MODEL.into(),
        style_prompt: String::new(),
        entries: Arc::new(vec![]),
    };
    let sample = st.mt.translate_text("Hello", &opts).await?;
    Ok(J(json!({"ok": true, "sample": sample})))
}
