use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};
use yunyi_core::config::Config;

/// Where the optional settings file lives: next to the database. `.env` is read, never bundled.
fn env_files(data_dir: &Path) -> Vec<PathBuf> {
    let mut files = vec![data_dir.join(".env")];
    if cfg!(debug_assertions) {
        files.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join(".env"));
    }
    files
}

fn pdfium_dir(app: &AppHandle) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("pdfium"));
    }
    if let Some(exe_dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(Path::to_path_buf)) {
        candidates.push(exe_dir.join("pdfium"));
    }
    if cfg!(debug_assertions) {
        candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("vendor").join("pdfium").join("bin"));
    }
    candidates.into_iter().find(|d| d.join("pdfium.dll").is_file() || d.join("libpdfium.so").is_file() || d.join("libpdfium.dylib").is_file())
}

/// The same variables as the standalone server, with the per-user app data directory as the default
/// data directory (`DATA_DIR` / `DB_PATH` still win).
pub fn load_config(app: &AppHandle) -> Result<Config, Box<dyn std::error::Error>> {
    let data_dir = match std::env::var("DATA_DIR").ok().filter(|v| !v.is_empty()) {
        Some(dir) => PathBuf::from(dir),
        None => app.path().app_data_dir()?,
    };
    std::fs::create_dir_all(&data_dir)?;
    for file in env_files(&data_dir) {
        let _ = dotenvy::from_path(file);
    }
    let mut cfg = Config::from_env_vars();
    cfg.data_dir = std::path::absolute(&data_dir).unwrap_or(data_dir);
    if std::env::var("DB_PATH").map(|v| v.is_empty()).unwrap_or(true) {
        cfg.db_path = cfg.data_dir.join("app.db");
    }
    if cfg.pdfium_lib_path.is_none() {
        cfg.pdfium_lib_path = pdfium_dir(app);
    }
    Ok(cfg)
}
