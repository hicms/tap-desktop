use std::path::{Path, PathBuf};

#[derive(Clone, Debug)]
pub struct Config {
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
    pub allow_private_fetch: bool,
    /// When set, pdfium is loaded only from here (no fallback locations).
    pub pdfium_lib_path: Option<PathBuf>,
    /// Built front-end served by the standalone server; `None` for the desktop shell.
    pub dist_dir: Option<PathBuf>,
}

fn env_nonempty(key: &str) -> Option<String> {
    std::env::var(key).ok().filter(|v| !v.is_empty())
}

fn absolute(p: PathBuf) -> PathBuf {
    std::path::absolute(&p).unwrap_or(p)
}

impl Config {
    pub fn for_data_dir(data_dir: impl AsRef<Path>) -> Self {
        let data_dir = absolute(data_dir.as_ref().to_path_buf());
        Self {
            db_path: data_dir.join("app.db"),
            data_dir,
            allow_private_fetch: false,
            pdfium_lib_path: None,
            dist_dir: None,
        }
    }

    /// Reads `./.env` (never overriding variables that already exist) and then the environment.
    pub fn from_env() -> Self {
        let _ = dotenvy::dotenv();
        Self::from_env_vars()
    }

    /// Environment only; callers that locate their own `.env` load it first.
    pub fn from_env_vars() -> Self {
        let data_dir = env_nonempty("DATA_DIR").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("data"));
        let mut cfg = Self::for_data_dir(data_dir);
        if let Some(p) = env_nonempty("DB_PATH") {
            cfg.db_path = absolute(PathBuf::from(p));
        }
        cfg.allow_private_fetch = std::env::var("ALLOW_PRIVATE_FETCH").map(|v| v == "1").unwrap_or(false);
        cfg.pdfium_lib_path = env_nonempty("PDFIUM_LIB_PATH").map(PathBuf::from);
        cfg
    }

    pub fn uploads_dir(&self) -> PathBuf {
        self.data_dir.join("uploads")
    }
}
