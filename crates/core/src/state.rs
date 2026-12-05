use crate::config::Config;
use crate::db::Db;
use crate::doc_worker::DocWorker;
use crate::error::ApiResult;
use crate::mt::Mt;
use crate::seed::seed;
use std::sync::Arc;

#[derive(Clone)]
pub struct AppState {
    pub cfg: Arc<Config>,
    pub db: Db,
    pub mt: Arc<Mt>,
    pub doc_worker: DocWorker,
}

impl AppState {
    /// Must be called inside a tokio runtime: documents left unfinished by a previous run are re-queued.
    pub fn new(cfg: Config) -> ApiResult<AppState> {
        std::fs::create_dir_all(cfg.uploads_dir())?;
        let db = Db::open(&cfg.db_path)?;
        seed(&db)?;
        db.with(|c| {
            c.execute("DELETE FROM sessions WHERE expires_at < ?", [crate::util::now()])?;
            Ok(())
        })?;
        let cfg = Arc::new(cfg);
        let mt = Arc::new(Mt::new());
        let doc_worker = DocWorker::new(db.clone(), mt.clone());
        doc_worker.resume()?;
        Ok(AppState { cfg, db, mt, doc_worker })
    }
}
