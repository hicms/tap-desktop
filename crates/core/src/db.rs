use crate::error::{ApiError, ApiResult};
use rusqlite::Connection;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, nickname TEXT NOT NULL, phone TEXT UNIQUE, email TEXT UNIQUE,
  pass_salt TEXT, pass_hash TEXT,
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS history(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL,
  src TEXT NOT NULL, dst TEXT NOT NULL, from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, model TEXT NOT NULL DEFAULT '',
  ref_id TEXT, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_history_user ON history(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_history_ref ON history(ref_id);
CREATE TABLE IF NOT EXISTS favorites(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  src TEXT NOT NULL, dst TEXT NOT NULL, from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS styles(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, emoji TEXT NOT NULL, prompt TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS glossaries(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS glossary_entries(
  id TEXT PRIMARY KEY, glossary_id TEXT NOT NULL REFERENCES glossaries(id) ON DELETE CASCADE,
  src TEXT NOT NULL, src_key TEXT NOT NULL, dst TEXT NOT NULL, created_at INTEGER NOT NULL,
  UNIQUE(glossary_id, src_key));
CREATE TABLE IF NOT EXISTS glossary_shares(
  code TEXT PRIMARY KEY, glossary_id TEXT NOT NULL REFERENCES glossaries(id) ON DELETE CASCADE, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS common_glossaries(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, name_zh TEXT NOT NULL, from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, sort INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS common_entries(
  glossary_id TEXT NOT NULL REFERENCES common_glossaries(id) ON DELETE CASCADE, src TEXT NOT NULL, dst TEXT NOT NULL,
  PRIMARY KEY(glossary_id, src));
CREATE TABLE IF NOT EXISTS docs(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL,
  title TEXT NOT NULL, source_name TEXT NOT NULL, source_url TEXT, ext TEXT NOT NULL,
  from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, model TEXT NOT NULL, glossary_id TEXT, style_id TEXT,
  status TEXT NOT NULL, error TEXT, total INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0,
  run INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_docs_user ON docs(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS doc_paragraphs(
  doc_id TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, idx INTEGER NOT NULL, src TEXT NOT NULL,
  dst TEXT NOT NULL DEFAULT '', ok INTEGER NOT NULL DEFAULT 0, meta TEXT, PRIMARY KEY(doc_id, idx));
CREATE TABLE IF NOT EXISTS graphic_projects(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, title TEXT NOT NULL,
  from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS graphic_pages(
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES graphic_projects(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL, file TEXT NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', regions TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS feedback(
  id TEXT PRIMARY KEY, user_id TEXT REFERENCES users(id) ON DELETE SET NULL, content TEXT NOT NULL,
  contact TEXT, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS engines(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL, api_key TEXT NOT NULL DEFAULT '',
  is_default INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_engines_user ON engines(user_id, created_at);
"#;

/// Columns added after the first release; `CREATE TABLE IF NOT EXISTS` leaves existing databases without them.
fn migrate(conn: &Connection) -> ApiResult<()> {
    let has_engine_id = conn.prepare("SELECT 1 FROM pragma_table_info('docs') WHERE name = 'engine_id'")?.exists([])?;
    if !has_engine_id {
        conn.execute_batch("ALTER TABLE docs ADD COLUMN engine_id TEXT;")?;
    }
    Ok(())
}

/// One connection behind a mutex. Every critical section runs inside `with`/`with_tx`, so a
/// check and the write that depends on it are never interleaved with another request.
#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

impl Db {
    pub fn open(path: &Path) -> ApiResult<Db> {
        let in_memory = path.as_os_str() == ":memory:";
        if !in_memory {
            if let Some(dir) = std::path::absolute(path).ok().and_then(|p| p.parent().map(Path::to_path_buf)) {
                std::fs::create_dir_all(dir)?;
            }
        }
        let conn = Connection::open(path)?;
        conn.execute_batch("PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;")?;
        conn.execute_batch(SCHEMA)?;
        migrate(&conn)?;
        Ok(Db(Arc::new(Mutex::new(conn))))
    }

    fn lock(&self) -> MutexGuard<'_, Connection> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub fn with<R>(&self, f: impl FnOnce(&Connection) -> ApiResult<R>) -> ApiResult<R> {
        let guard = self.lock();
        f(&guard)
    }

    pub fn with_tx<R>(&self, f: impl FnOnce(&Connection) -> ApiResult<R>) -> ApiResult<R> {
        let guard = self.lock();
        let tx = guard.unchecked_transaction()?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }
}

pub fn db_err(e: rusqlite::Error) -> ApiError {
    e.into()
}
