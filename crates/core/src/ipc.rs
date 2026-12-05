//! Desktop transport: the Tauri shell has no HTTP listener. It hands each front-end request to the
//! same axum router through `tower::ServiceExt::oneshot` and sends the answer back as a frame.
//!
//! Frame: `[u32 big-endian header length][header JSON {"status":..,"headers":[[name,value],..]}][body]`.
//! The front-end copy of the format is `src/lib/transport.ts`; `tests/fixtures/ipc-frames.json`
//! pins both.
use crate::app::build_app;
use crate::state::AppState;
use axum::body::Body;
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method, Request, StatusCode, Uri};
use axum::response::Response;
use futures_util::future::{AbortHandle, Abortable};
use futures_util::StreamExt;
use serde_json::json;
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use tower::ServiceExt;
use tower_http::normalize_path::NormalizePath;

pub struct IpcRequest {
    pub method: String,
    pub path: String,
    pub headers: Vec<(String, String)>,
    pub body: Vec<u8>,
}

pub type Headers = Vec<(String, String)>;

pub fn encode_head(status: u16, headers: &[(String, String)]) -> Vec<u8> {
    let head = json!({"status": status, "headers": headers}).to_string().into_bytes();
    let mut out = Vec::with_capacity(4 + head.len());
    out.extend_from_slice(&(head.len() as u32).to_be_bytes());
    out.extend_from_slice(&head);
    out
}

pub fn encode_frame(status: u16, headers: &[(String, String)], body: &[u8]) -> Vec<u8> {
    let mut out = encode_head(status, headers);
    out.extend_from_slice(body);
    out
}

fn header_list(map: &HeaderMap) -> Headers {
    map.iter().map(|(k, v)| (k.as_str().to_string(), String::from_utf8_lossy(v.as_bytes()).into_owned())).collect()
}

fn error_frame(status: StatusCode, code: &str, message: &str) -> Vec<u8> {
    let body = json!({"error": {"code": code, "message": message}}).to_string();
    encode_frame(status.as_u16(), &[("content-type".into(), "application/json; charset=utf-8".into())], body.as_bytes())
}

fn is_valid_api_path(path: &str) -> bool {
    path.starts_with("/api/") && !path.starts_with("//") && !path.contains(['\\', '#']) && path.parse::<Uri>().is_ok_and(|u| u.path().starts_with("/api/"))
}

fn build_request(req: IpcRequest) -> Result<Request<Body>, Vec<u8>> {
    let bad = |m: &str| error_frame(StatusCode::BAD_REQUEST, "bad_request", m);
    if !is_valid_api_path(&req.path) {
        return Err(error_frame(StatusCode::NOT_FOUND, "not_found", "接口不存在"));
    }
    let method = Method::from_bytes(req.method.to_ascii_uppercase().as_bytes()).map_err(|_| bad("请求格式不正确"))?;
    let mut builder = Request::builder().method(method).uri(&req.path);
    for (k, v) in &req.headers {
        let lower = k.to_ascii_lowercase();
        // The body length is the real one, and a transport must not choose its own host.
        if matches!(lower.as_str(), "content-length" | "host" | "transfer-encoding" | "connection") {
            continue;
        }
        let (Ok(name), Ok(value)) = (HeaderName::from_bytes(lower.as_bytes()), HeaderValue::from_str(v)) else { continue };
        builder = builder.header(name, value);
    }
    builder = builder.header(header::CONTENT_LENGTH, req.body.len());
    builder.body(Body::from(req.body)).map_err(|_| bad("请求格式不正确"))
}

#[derive(Default)]
struct Registry {
    running: HashMap<String, AbortHandle>,
    /// Cancels that arrived before their request was registered.
    early: VecDeque<String>,
}

const EARLY_CANCELS_KEPT: usize = 256;

#[derive(Clone)]
pub struct Ipc {
    app: NormalizePath<axum::Router>,
    registry: Arc<Mutex<Registry>>,
}

struct Registered<'a> {
    ipc: &'a Ipc,
    id: &'a str,
}

impl Drop for Registered<'_> {
    fn drop(&mut self) {
        if let Ok(mut reg) = self.ipc.registry.lock() {
            reg.running.remove(self.id);
        }
    }
}

impl Ipc {
    pub fn new(state: AppState) -> Self {
        Self { app: build_app(state), registry: Arc::default() }
    }

    /// Registers a cancellable request. `None` means it was cancelled before it started.
    fn register<'a>(&'a self, id: &'a str) -> Option<(Registered<'a>, futures_util::future::AbortRegistration)> {
        let (handle, reg) = AbortHandle::new_pair();
        let mut guard = self.registry.lock().ok()?;
        if let Some(pos) = guard.early.iter().position(|e| e == id) {
            guard.early.remove(pos);
            return None;
        }
        guard.running.insert(id.to_string(), handle);
        Some((Registered { ipc: self, id }, reg))
    }

    /// Stops the request with this id: its response body is dropped, which ends the upstream call.
    pub fn cancel(&self, id: &str) {
        let Ok(mut guard) = self.registry.lock() else { return };
        match guard.running.remove(id) {
            Some(handle) => handle.abort(),
            None => {
                guard.early.push_back(id.to_string());
                if guard.early.len() > EARLY_CANCELS_KEPT {
                    guard.early.pop_front();
                }
            }
        }
    }

    async fn dispatch(&self, req: IpcRequest) -> Result<Response, Vec<u8>> {
        let request = build_request(req)?;
        match self.app.clone().oneshot(request).await {
            Ok(res) => Ok(res),
            Err(never) => match never {},
        }
    }

    /// A complete request/response exchange; returns one frame.
    pub async fn call(&self, id: &str, req: IpcRequest) -> Vec<u8> {
        let Some((_guard, reg)) = self.register(id) else { return cancelled_frame() };
        let work = async {
            let res = match self.dispatch(req).await {
                Ok(r) => r,
                Err(frame) => return frame,
            };
            let (parts, body) = res.into_parts();
            match axum::body::to_bytes(body, usize::MAX).await {
                Ok(bytes) => encode_frame(parts.status.as_u16(), &header_list(&parts.headers), &bytes),
                Err(_) => error_frame(StatusCode::INTERNAL_SERVER_ERROR, "internal_error", "服务器开小差了，请稍后重试"),
            }
        };
        Abortable::new(work, reg).await.unwrap_or_else(|_| cancelled_frame())
    }

    /// A long-lived response (SSE). `send` gets the head frame first, then each body chunk, then an
    /// empty chunk as the end marker. When `send` returns false the receiver is gone and the
    /// response body is dropped.
    pub async fn stream(&self, id: &str, req: IpcRequest, mut send: impl FnMut(Vec<u8>) -> bool + Send) {
        let Some((_guard, reg)) = self.register(id) else {
            send(cancelled_frame());
            return;
        };
        let work = async {
            let res = match self.dispatch(req).await {
                Ok(r) => r,
                Err(frame) => {
                    send(frame);
                    return;
                }
            };
            let (parts, body) = res.into_parts();
            if !send(encode_head(parts.status.as_u16(), &header_list(&parts.headers))) {
                return;
            }
            let mut chunks = body.into_data_stream();
            while let Some(chunk) = chunks.next().await {
                let Ok(chunk) = chunk else { break };
                if !chunk.is_empty() && !send(chunk.to_vec()) {
                    return;
                }
            }
            send(Vec::new());
        };
        let _ = Abortable::new(work, reg).await;
    }
}

fn cancelled_frame() -> Vec<u8> {
    error_frame(StatusCode::from_u16(499).unwrap_or(StatusCode::BAD_REQUEST), "cancelled", "请求已取消")
}

/// `convertFileSrc('/files/a/b.png', 'yunyi')` becomes a URL whose path is the whole server path
/// with its slashes escaped (`/%2Ffiles%2Fa%2Fb.png`). Returns the path below `/files`
/// (`/a/b.png`), still percent-encoded otherwise; `None` when it is not a `/files/` path.
pub fn files_path_from_protocol(uri_path: &str) -> Option<String> {
    let bytes = uri_path.as_bytes();
    let mut unescaped: Vec<u8> = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() && bytes[i + 1] == b'2' && matches!(bytes[i + 2], b'F' | b'f') {
            unescaped.push(b'/');
            i += 3;
        } else {
            unescaped.push(bytes[i]);
            i += 1;
        }
    }
    let unescaped = String::from_utf8(unescaped).ok()?;
    let trimmed = unescaped.trim_start_matches('/');
    trimmed.strip_prefix("files/").map(|rest| format!("/{rest}"))
}

/// Handler for the `yunyi` URI scheme: uploaded files for `<img>` and `fetch` in the desktop app.
pub async fn serve_protocol(state: &AppState, method: &Method, uri_path: &str, headers: &HeaderMap) -> Response {
    let mut res = if method != Method::GET && method != Method::HEAD {
        let mut r = Response::new(Body::empty());
        *r.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
        r
    } else if let Some(rest) = files_path_from_protocol(uri_path) {
        crate::statics::serve_upload(&state.cfg.uploads_dir(), &rest, method, headers).await
    } else {
        let mut r = Response::new(Body::empty());
        *r.status_mut() = StatusCode::NOT_FOUND;
        r
    };
    // The page runs on another origin (tauri.localhost), so `fetch` needs this to read the image.
    res.headers_mut().insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, HeaderValue::from_static("*"));
    res
}

/// [`serve_protocol`] with the body collected, ready to hand to the webview.
pub async fn protocol_reply(state: &AppState, method: &Method, uri_path: &str, headers: &HeaderMap) -> (u16, Headers, Vec<u8>) {
    let (parts, body) = serve_protocol(state, method, uri_path, headers).await.into_parts();
    let bytes = axum::body::to_bytes(body, usize::MAX).await.map(|b| b.to_vec()).unwrap_or_default();
    (parts.status.as_u16(), header_list(&parts.headers), bytes)
}
