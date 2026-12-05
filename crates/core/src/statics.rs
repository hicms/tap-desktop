use crate::app::is_api_path;
use crate::error::ApiError;
use crate::state::AppState;
use axum::body::Body;
use axum::extract::Request;
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub struct StaticOpts {
    pub max_age_secs: u32,
    pub nosniff: bool,
}

/// Resolves a URL path under `root`. A path with a dot-segment, a parent reference or a character
/// that is special in file names is refused.
fn resolve(root: &Path, url_path: &str, index: bool) -> Option<PathBuf> {
    let decoded = percent_decode_str(url_path).decode_utf8().ok()?;
    let mut out = root.to_path_buf();
    let mut any = false;
    for seg in decoded.split('/').filter(|s| !s.is_empty()) {
        if seg.starts_with('.') || seg.contains(['\\', ':', '\0']) {
            return None;
        }
        out.push(seg);
        any = true;
    }
    if index && (!any || decoded.ends_with('/') || out.is_dir()) {
        out.push("index.html");
    }
    Some(out)
}

fn weak_etag(len: u64, modified: SystemTime) -> String {
    let ms = modified.duration_since(UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    format!("W/\"{len:x}-{ms:x}\"")
}

fn content_type(path: &Path) -> String {
    let mime = mime_guess::from_path(path).first_or_octet_stream();
    if mime.type_() == mime_guess::mime::TEXT || mime.essence_str() == "application/javascript" || mime.essence_str() == "application/json" {
        format!("{}; charset=UTF-8", mime.essence_str())
    } else {
        mime.essence_str().to_string()
    }
}

fn etag_matches(header_value: &str, etag: &str) -> bool {
    let strip = |s: &str| s.trim().trim_start_matches("W/").to_string();
    let want = strip(etag);
    header_value.split(',').any(|t| t.trim() == "*" || strip(t) == want)
}

async fn serve_path(file: &Path, method: &Method, headers: &HeaderMap, opts: &StaticOpts) -> Option<Response> {
    let meta = tokio::fs::metadata(file).await.ok().filter(|m| m.is_file())?;
    let modified = meta.modified().unwrap_or(UNIX_EPOCH);
    let etag = weak_etag(meta.len(), modified);
    let last_modified = httpdate::fmt_http_date(modified);
    let no_cache = headers
        .get(header::CACHE_CONTROL)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.split(',').any(|t| t.trim().eq_ignore_ascii_case("no-cache")));
    let not_modified = !no_cache && match headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()) {
        Some(inm) => etag_matches(inm, &etag),
        None => headers
            .get(header::IF_MODIFIED_SINCE)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| httpdate::parse_http_date(v).ok())
            .is_some_and(|since| {
                let secs = |t: SystemTime| t.duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
                secs(modified) <= secs(since)
            }),
    };
    let body = if not_modified || method == Method::HEAD { Vec::new() } else { tokio::fs::read(file).await.ok()? };
    let mut res = Response::new(Body::from(body));
    let h = res.headers_mut();
    let put = |h: &mut HeaderMap, k: header::HeaderName, v: &str| {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(k, v);
        }
    };
    put(h, header::ETAG, &etag);
    put(h, header::LAST_MODIFIED, &last_modified);
    put(h, header::CACHE_CONTROL, &format!("public, max-age={}", opts.max_age_secs));
    if opts.nosniff {
        h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    }
    if not_modified {
        *res.status_mut() = StatusCode::NOT_MODIFIED;
    } else {
        put(h, header::CONTENT_TYPE, &content_type(file));
        put(h, header::CONTENT_LENGTH, &meta.len().to_string());
    }
    Some(res)
}

/// `/files/...` — uploaded graphics. `url_path` is the path below `/files`.
pub async fn serve_upload(uploads_dir: &Path, url_path: &str, method: &Method, headers: &HeaderMap) -> Response {
    let opts = StaticOpts { max_age_secs: 3600, nosniff: true };
    if let Some(file) = resolve(uploads_dir, url_path, false) {
        if let Some(res) = serve_path(&file, method, headers, &opts).await {
            return res;
        }
    }
    ApiError::not_found_default().into_response()
}

fn is_files_path(path: &str) -> bool {
    path == "/files" || path.starts_with("/files/")
}

/// Everything that is not `/api`: uploaded files, then the built front-end with SPA fallback.
pub async fn serve_fallback(state: AppState, req: Request) -> Response {
    let path = req.uri().path().to_string();
    let readable = req.method() == Method::GET || req.method() == Method::HEAD;
    if is_api_path(&path) || !readable {
        return not_found_plain();
    }
    if is_files_path(&path) {
        let rest = path.strip_prefix("/files").unwrap_or("");
        return serve_upload(&state.cfg.uploads_dir(), rest, req.method(), req.headers()).await;
    }
    let Some(dist) = state.cfg.dist_dir.as_ref() else { return not_found_plain() };
    let opts = StaticOpts { max_age_secs: 0, nosniff: false };
    if let Some(file) = resolve(dist, &path, true) {
        if let Some(res) = serve_path(&file, req.method(), req.headers(), &opts).await {
            return res;
        }
    }
    if req.method() == Method::GET {
        if let Some(res) = serve_path(&dist.join("index.html"), req.method(), req.headers(), &opts).await {
            return res;
        }
    }
    not_found_plain()
}

fn not_found_plain() -> Response {
    (StatusCode::NOT_FOUND, "Not Found").into_response()
}
