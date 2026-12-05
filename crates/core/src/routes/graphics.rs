use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, P};
use crate::http::J;
use crate::jsish::{head_utf16, js_string, nullish_string, to_number, truthy};
use crate::lang::is_lang;
use crate::multipart::authed_upload;
use crate::routes::history::{remove_history_by_ref, save_history, NewHistory};
use crate::state::AppState;
use crate::util::{new_id, now, req_string_max};
use axum::extract::{Request, State};
use regex::Regex;
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const MAX_IMAGE: usize = 15 * 1024 * 1024;
const MAX_PAGES: i64 = 100;
const MAX_REGIONS: usize = 500;

fn sniff_image(b: &[u8]) -> Option<&'static str> {
    if b.len() > 12 {
        if b.starts_with(&[0x89, 0x50, 0x4e, 0x47]) {
            return Some("png");
        }
        if b.starts_with(&[0xff, 0xd8, 0xff]) {
            return Some("jpg");
        }
        if &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
            return Some("webp");
        }
        if &b[0..4] == b"GIF8" {
            return Some("gif");
        }
    }
    None
}

fn is_single(title: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^单图[:：]").expect("static regex")).is_match(title)
}

struct Project {
    id: String,
    user_id: String,
    title: String,
    from_lang: String,
    to_lang: String,
    created_at: i64,
    updated_at: i64,
}

impl Project {
    fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            user_id: r.get("user_id")?,
            title: r.get("title")?,
            from_lang: r.get("from_lang")?,
            to_lang: r.get("to_lang")?,
            created_at: r.get("created_at")?,
            updated_at: r.get("updated_at")?,
        })
    }

    fn to_json(&self, c: &Connection) -> ApiResult<Value> {
        let first: Option<String> = c
            .query_row("SELECT file FROM graphic_pages WHERE project_id = ? ORDER BY idx LIMIT 1", [&self.id], |r| r.get(0))
            .optional()?;
        let page_count: i64 = c.query_row("SELECT COUNT(*) c FROM graphic_pages WHERE project_id = ?", [&self.id], |r| r.get("c"))?;
        Ok(json!({
            "id": self.id, "title": self.title, "from": self.from_lang, "to": self.to_lang, "pageCount": page_count,
            "coverUrl": first.map(|f| format!("/files/graphics/{}/{f}", self.id)), "createdAt": self.created_at, "updatedAt": self.updated_at,
        }))
    }
}

struct Page {
    id: String,
    project_id: String,
    idx: i64,
    file: String,
    width: i64,
    height: i64,
    status: String,
    regions: String,
}

impl Page {
    fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            project_id: r.get("project_id")?,
            idx: r.get("idx")?,
            file: r.get("file")?,
            width: r.get("width")?,
            height: r.get("height")?,
            status: r.get("status")?,
            regions: r.get("regions")?,
        })
    }

    fn to_json(&self) -> ApiResult<Value> {
        let regions: Value = serde_json::from_str(&self.regions).map_err(|e| ApiError::internal(format!("regions json: {e}")))?;
        Ok(json!({
            "id": self.id, "projectId": self.project_id, "index": self.idx, "url": format!("/files/graphics/{}/{}", self.project_id, self.file),
            "width": self.width, "height": self.height, "status": self.status, "regions": regions,
        }))
    }
}

fn get_project(c: &Connection, id: &str, user_id: &str) -> ApiResult<Project> {
    let p = c.query_row("SELECT * FROM graphic_projects WHERE id = ? AND user_id = ?", [id, user_id], Project::from_row).optional()?;
    p.ok_or_else(|| ApiError::not_found("图文项目不存在"))
}

fn get_page(c: &Connection, id: &str, project_id: &str) -> ApiResult<Page> {
    let p = c.query_row("SELECT * FROM graphic_pages WHERE id = ? AND project_id = ?", [id, project_id], Page::from_row).optional()?;
    p.ok_or_else(|| ApiError::not_found("页面不存在"))
}

fn touch(c: &Connection, id: &str) -> ApiResult<()> {
    c.execute("UPDATE graphic_projects SET updated_at = ? WHERE id = ?", rusqlite::params![now(), id])?;
    Ok(())
}

fn project_dir(uploads: &Path, id: &str) -> PathBuf {
    uploads.join("graphics").join(id)
}

fn refresh_history(c: &Connection, p: &Project) -> ApiResult<()> {
    let mut stmt = c.prepare("SELECT regions FROM graphic_pages WHERE project_id = ? AND status = 'done' ORDER BY idx")?;
    let blobs = stmt.query_map([&p.id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
    let regions: Vec<Value> = blobs.iter().flat_map(|b| serde_json::from_str::<Vec<Value>>(b).unwrap_or_default()).collect();
    let pick = |k: &str| {
        let joined = regions.iter().take(5).filter_map(|r| r.get(k).and_then(Value::as_str)).filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ");
        head_utf16(&joined, 200).to_string()
    };
    let (src, dst) = (pick("src"), pick("dst"));
    remove_history_by_ref(c, &p.id)?;
    save_history(
        c,
        &p.user_id,
        &NewHistory {
            kind: if is_single(&p.title) { "image" } else { "graphic" },
            src: if src.is_empty() { &p.title } else { &src },
            dst: if dst.is_empty() { &p.title } else { &dst },
            from: &p.from_lang,
            to: &p.to_lang,
            model: "",
            ref_id: Some(&p.id),
        },
    )?;
    Ok(())
}

pub async fn list(State(st): State<AppState>, Auth(user): Auth) -> ApiResult<J> {
    let items = st.db.with(|c| {
        let mut stmt = c.prepare("SELECT * FROM graphic_projects WHERE user_id = ? ORDER BY updated_at DESC, rowid DESC")?;
        let rows = stmt.query_map([&user.id], Project::from_row)?.collect::<Result<Vec<_>, _>>()?;
        rows.iter().map(|p| p.to_json(c)).collect::<ApiResult<Vec<_>>>()
    })?;
    Ok(J(json!({"items": items})))
}

pub async fn create(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let title = req_string_max(b.get("title"), "标题", 100)?;
    let from = if truthy(b.get("from")) { js_string(b.get("from")) } else { "auto".into() };
    let to = js_string(b.get("to"));
    if !is_lang(&to) || (from != "auto" && !is_lang(&from)) {
        return Err(ApiError::bad("语言参数不正确"));
    }
    let item = st.db.with(|c| {
        let id = new_id(6);
        let at = now();
        c.execute(
            "INSERT INTO graphic_projects(id,user_id,title,from_lang,to_lang,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            rusqlite::params![id, user.id, title, from, to, at, at],
        )?;
        get_project(c, &id, &user.id)?.to_json(c)
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn get(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let out = st.db.with(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        let mut stmt = c.prepare("SELECT * FROM graphic_pages WHERE project_id = ? ORDER BY idx")?;
        let pages = stmt.query_map([&project.id], Page::from_row)?.collect::<Result<Vec<_>, _>>()?;
        let pages = pages.iter().map(Page::to_json).collect::<ApiResult<Vec<_>>>()?;
        Ok(json!({"item": project.to_json(c)?, "pages": pages}))
    })?;
    Ok(J(out))
}

pub async fn rename(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let item = st.db.with(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        let title = req_string_max(b.get("title"), "标题", 100)?;
        c.execute("UPDATE graphic_projects SET title = ?, updated_at = ? WHERE id = ?", rusqlite::params![title, now(), project.id])?;
        let updated = get_project(c, &project.id, &user.id)?;
        let has_history: Option<i64> = c.query_row("SELECT 1 FROM history WHERE ref_id = ?", [&project.id], |r| r.get(0)).optional()?;
        if has_history.is_some() {
            refresh_history(c, &updated)?;
        }
        updated.to_json(c)
    })?;
    Ok(J(json!({"item": item})))
}

pub async fn remove(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let id = st.db.with(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        c.execute("DELETE FROM graphic_projects WHERE id = ?", [&project.id])?;
        remove_history_by_ref(c, &project.id)?;
        Ok(project.id)
    })?;
    let _ = std::fs::remove_dir_all(project_dir(&st.cfg.uploads_dir(), &id));
    Ok(J(json!({"ok": true})))
}

/// `Math.round(Number(v))`, accepted only in 1..=100000.
fn dimension(v: Option<&Value>) -> Option<i64> {
    let rounded = (to_number(v)? + 0.5).floor();
    (rounded > 0.0 && rounded <= 100000.0).then_some(rounded as i64)
}

pub async fn add_page(State(st): State<AppState>, P(p): P, req: Request) -> ApiResult<J> {
    let (user, up) = authed_upload(&st, req, MAX_IMAGE, "image").await?;
    let uploads = st.cfg.uploads_dir();
    let page = st.db.with(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        let Some(file) = &up.file else { return Err(ApiError::bad("请上传图片")) };
        let ext = sniff_image(&file.data).ok_or_else(|| ApiError::bad("仅支持 PNG、JPEG、WebP、GIF 图片"))?;
        let (Some(width), Some(height)) = (dimension(up.fields.get("width")), dimension(up.fields.get("height"))) else {
            return Err(ApiError::bad("图片尺寸参数不正确"));
        };
        let (count, max_idx): (i64, i64) =
            c.query_row("SELECT COUNT(*) c, COALESCE(MAX(idx), -1) m FROM graphic_pages WHERE project_id = ?", [&project.id], |r| Ok((r.get("c")?, r.get("m")?)))?;
        if count >= MAX_PAGES {
            return Err(ApiError::bad(format!("单个项目最多 {MAX_PAGES} 页")));
        }
        let id = new_id(6);
        let name = format!("{id}.{ext}");
        let dir = project_dir(&uploads, &project.id);
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(&name);
        std::fs::write(&path, &file.data)?;
        let inserted = c.execute(
            "INSERT INTO graphic_pages(id,project_id,idx,file,width,height,status,regions,created_at) VALUES(?,?,?,?,?,?,?,?,?)",
            rusqlite::params![id, project.id, max_idx + 1, name, width, height, "pending", "[]", now()],
        );
        if let Err(e) = inserted {
            let _ = std::fs::remove_file(&path);
            return Err(e.into());
        }
        touch(c, &project.id)?;
        get_page(c, &id, &project.id)?.to_json()
    })?;
    Ok(J(json!({"page": page})))
}

/// `Number.isFinite(Number(v)) ? Number(v) : 0`, written the way `JSON.stringify` would.
fn region_number(v: Option<&Value>) -> Value {
    match to_number(v) {
        Some(f) if f.is_finite() && f.fract() == 0.0 && f.abs() < 9e15 => json!(f as i64),
        Some(f) if f.is_finite() => json!(f),
        _ => json!(0),
    }
}

pub async fn update_page(State(st): State<AppState>, Auth(user): Auth, P(p): P, b: Body) -> ApiResult<J> {
    let page = st.db.with(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        let page = get_page(c, &p[1], &project.id)?;
        let regions = match b.get("regions") {
            Some(Value::Array(a)) if a.len() <= MAX_REGIONS => a,
            _ => return Err(ApiError::bad("区域数据不正确")),
        };
        let status = match b.str("status") {
            Some(s @ ("pending" | "done" | "failed")) => s,
            _ => return Err(ApiError::bad("页面状态不正确")),
        };
        let text = |r: &Value, k: &str| head_utf16(&nullish_string(r.get(k)), 5000).to_string();
        let clean: Vec<Value> = regions
            .iter()
            .map(|r| {
                json!({
                    "x": region_number(r.get("x")), "y": region_number(r.get("y")), "w": region_number(r.get("w")), "h": region_number(r.get("h")),
                    "src": text(r, "src"), "dst": text(r, "dst"),
                })
            })
            .collect();
        c.execute("UPDATE graphic_pages SET regions = ?, status = ? WHERE id = ?", rusqlite::params![Value::Array(clean).to_string(), status, page.id])?;
        touch(c, &project.id)?;
        if status == "done" {
            refresh_history(c, &project)?;
        }
        get_page(c, &page.id, &project.id)?.to_json()
    })?;
    Ok(J(json!({"page": page})))
}

pub async fn remove_page(State(st): State<AppState>, Auth(user): Auth, P(p): P) -> ApiResult<J> {
    let (project_id, file) = st.db.with_tx(|c| {
        let project = get_project(c, &p[0], &user.id)?;
        let page = get_page(c, &p[1], &project.id)?;
        c.execute("DELETE FROM graphic_pages WHERE id = ?", [&page.id])?;
        let mut stmt = c.prepare("SELECT id FROM graphic_pages WHERE project_id = ? ORDER BY idx")?;
        let ids = stmt.query_map([&project.id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
        for (i, id) in ids.iter().enumerate() {
            c.execute("UPDATE graphic_pages SET idx = ? WHERE id = ?", rusqlite::params![i as i64, id])?;
        }
        touch(c, &project.id)?;
        Ok((project.id, page.file))
    })?;
    let _ = std::fs::remove_file(project_dir(&st.cfg.uploads_dir(), &project_id).join(file));
    Ok(J(json!({"ok": true})))
}
