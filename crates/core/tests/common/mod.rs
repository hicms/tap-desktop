//! Shared helpers for the integration tests: a temporary data directory, an in-process app and a
//! stub translation engine.
#![allow(dead_code)]
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::Notify;
use yunyi_core::config::Config;
use yunyi_core::state::AppState;

pub struct TempDir(pub PathBuf);

impl TempDir {
    pub fn new(tag: &str) -> Self {
        static SEQ: AtomicUsize = AtomicUsize::new(0);
        let dir = std::env::temp_dir().join(format!("yy-rs-{tag}-{}-{}", std::process::id(), SEQ.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&dir).expect("temp dir");
        TempDir(dir)
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Must run inside a tokio runtime (`#[tokio::test]`).
pub fn test_state(dir: &TempDir) -> AppState {
    let mut cfg = Config::for_data_dir(&dir.0);
    cfg.allow_private_fetch = true;
    AppState::new(cfg).expect("app state")
}

#[derive(Clone, Copy, PartialEq)]
pub enum StubMode {
    /// Answers every translation with `[译]` + the source text.
    Echo,
    /// Reads the request, starts a stream (when asked) and then waits for the caller to hang up.
    Hang,
}

pub struct Stub {
    pub url: String,
    /// A request has been read completely.
    pub received: Arc<Notify>,
    /// The caller closed the connection.
    pub closed: Arc<Notify>,
    pub requests: Arc<AtomicUsize>,
}

async fn read_request(sock: &mut tokio::net::TcpStream) -> Option<String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = sock.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..n]);
        let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") else { continue };
        let head = String::from_utf8_lossy(&buf[..end]).to_ascii_lowercase();
        let len = head.lines().find_map(|l| l.strip_prefix("content-length:")).and_then(|v| v.trim().parse::<usize>().ok()).unwrap_or(0);
        while buf.len() < end + 4 + len {
            let n = sock.read(&mut chunk).await.ok()?;
            if n == 0 {
                return None;
            }
            buf.extend_from_slice(&chunk[..n]);
        }
        return Some(String::from_utf8_lossy(&buf[end + 4..end + 4 + len]).into_owned());
    }
}

fn user_text(body: &serde_json::Value) -> String {
    let content = body["messages"].as_array().and_then(|m| m.last()).and_then(|m| m["content"].as_str()).unwrap_or("");
    for marker in ["不要额外解释。\n\n", "without additional explanation.\n\n"] {
        if let Some(i) = content.find(marker) {
            return content[i + marker.len()..].to_string();
        }
    }
    content.to_string()
}

impl Stub {
    pub async fn start(mode: StubMode) -> Stub {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind stub");
        let port = listener.local_addr().expect("addr").port();
        let stub = Stub {
            url: format!("http://127.0.0.1:{port}/v1"),
            received: Arc::new(Notify::new()),
            closed: Arc::new(Notify::new()),
            requests: Arc::new(AtomicUsize::new(0)),
        };
        let (received, closed, requests) = (stub.received.clone(), stub.closed.clone(), stub.requests.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else { return };
                let (received, closed, requests) = (received.clone(), closed.clone(), requests.clone());
                tokio::spawn(async move {
                    let Some(body) = read_request(&mut sock).await else { return };
                    requests.fetch_add(1, Ordering::SeqCst);
                    received.notify_one();
                    let json: serde_json::Value = serde_json::from_str(&body).unwrap_or_default();
                    let streaming = json["stream"].as_bool().unwrap_or(false);
                    if mode == StubMode::Hang {
                        if streaming {
                            let head = "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ntransfer-encoding: chunked\r\n\r\n";
                            let first = "data: {\"choices\":[{\"delta\":{\"content\":\"a\"}}]}\n\n";
                            let _ = sock.write_all(format!("{head}{:x}\r\n{first}\r\n", first.len()).as_bytes()).await;
                        }
                        let mut sink = [0u8; 64];
                        while matches!(sock.read(&mut sink).await, Ok(n) if n > 0) {}
                        closed.notify_one();
                        return;
                    }
                    let out = format!("[译]{}", user_text(&json));
                    let (ctype, payload) = if streaming {
                        let ev = |s: &str| format!("data: {}\n\n", serde_json::json!({"choices": [{"delta": {"content": s}}]}));
                        let cut = out.char_indices().nth(2).map(|(i, _)| i).unwrap_or(out.len());
                        ("text/event-stream", format!("{}{}data: [DONE]\n\n", ev(&out[..cut]), ev(&out[cut..])))
                    } else {
                        ("application/json", serde_json::json!({"choices": [{"message": {"role": "assistant", "content": out}}]}).to_string())
                    };
                    let reply = format!("HTTP/1.1 200 OK\r\ncontent-type: {ctype}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{payload}", payload.len());
                    let _ = sock.write_all(reply.as_bytes()).await;
                });
            }
        });
        stub
    }
}

pub fn multipart(fields: &[(&str, &str)], file: Option<(&str, &str, &[u8])>) -> (String, Vec<u8>) {
    let boundary = "----yunyi-test-boundary";
    let mut body: Vec<u8> = Vec::new();
    for (k, v) in fields {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n").as_bytes());
    }
    if let Some((name, ctype, bytes)) = file {
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{name}\"\r\nContent-Type: {ctype}\r\n\r\n").as_bytes());
        body.extend_from_slice(bytes);
        body.extend_from_slice(b"\r\n");
    }
    body.extend_from_slice(format!("--{boundary}--\r\n").as_bytes());
    (format!("multipart/form-data; boundary={boundary}"), body)
}
