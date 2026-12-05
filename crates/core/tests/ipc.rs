mod common;

use common::{multipart, test_state, Stub, StubMode, TempDir};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use yunyi_core::ipc::{encode_frame, files_path_from_protocol, serve_protocol, Ipc, IpcRequest};

struct Frame {
    status: u16,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

fn decode(frame: &[u8]) -> Frame {
    let head_len = u32::from_be_bytes(frame[..4].try_into().expect("length prefix")) as usize;
    let head: Value = serde_json::from_slice(&frame[4..4 + head_len]).expect("header json");
    Frame {
        status: head["status"].as_u64().expect("status") as u16,
        headers: head["headers"].as_array().expect("headers").iter().map(|h| (h[0].as_str().unwrap().to_string(), h[1].as_str().unwrap().to_string())).collect(),
        body: frame[4 + head_len..].to_vec(),
    }
}

impl Frame {
    fn json(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or_else(|_| panic!("not json: {}", String::from_utf8_lossy(&self.body)))
    }
    fn header(&self, name: &str) -> Option<&str> {
        self.headers.iter().find(|(k, _)| k == name).map(|(_, v)| v.as_str())
    }
}

fn req(method: &str, path: &str, headers: &[(&str, &str)], body: Vec<u8>) -> IpcRequest {
    IpcRequest { method: method.into(), path: path.into(), headers: headers.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect(), body }
}

fn json_req(method: &str, path: &str, token: Option<&str>, body: Value) -> IpcRequest {
    let mut headers = if body.is_null() { vec![] } else { vec![("content-type", "application/json")] };
    let bearer;
    if let Some(t) = token {
        bearer = format!("Bearer {t}");
        headers.push(("authorization", &bearer));
    }
    let payload = if body.is_null() { Vec::new() } else { body.to_string().into_bytes() };
    req(method, path, &headers, payload)
}

async fn login(ipc: &Ipc) -> String {
    let f = decode(&ipc.call("login", json_req("POST", "/api/auth/login", None, json!({"channel": "sms", "account": "13900001111", "code": "000000"}))).await);
    assert_eq!(f.status, 200);
    f.json()["token"].as_str().expect("token").to_string()
}

/// Logs in and adds the stub as the account's default translation engine.
async fn login_with_engine(ipc: &Ipc, url: &str) -> String {
    let token = login(ipc).await;
    let f = decode(&ipc.call("engine", json_req("POST", "/api/engines", Some(&token), json!({"name": "stub", "baseUrl": url, "model": "stub", "apiKey": "test-key"}))).await);
    assert_eq!(f.status, 200, "{}", String::from_utf8_lossy(&f.body));
    token
}

#[test]
fn frames_match_the_shared_golden_vectors() {
    let path = concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/fixtures/ipc-frames.json");
    let vectors: Vec<Value> = serde_json::from_slice(&std::fs::read(path).expect("fixture")).expect("fixture json");
    assert!(!vectors.is_empty());
    for v in vectors {
        let headers: Vec<(String, String)> = v["headers"].as_array().unwrap().iter().map(|h| (h[0].as_str().unwrap().into(), h[1].as_str().unwrap().into())).collect();
        let body = hex::decode(v["bodyHex"].as_str().unwrap()).unwrap();
        let frame = encode_frame(v["status"].as_u64().unwrap() as u16, &headers, &body);
        assert_eq!(hex::encode(&frame), v["frameHex"].as_str().unwrap(), "{}", v["name"]);
    }
}

#[tokio::test]
async fn call_answers_json_requests() {
    let dir = TempDir::new("ipc-json");
    let ipc = Ipc::new(test_state(&dir));
    let f = decode(&ipc.call("a", req("GET", "/api/config", &[], vec![])).await);
    assert_eq!(f.status, 200);
    assert!(f.header("content-type").unwrap().starts_with("application/json"));
    assert!(f.json().get("languages").is_some());

    let f = decode(&ipc.call("b", req("GET", "/api/me", &[], vec![])).await);
    assert_eq!(f.status, 401);
    assert_eq!(f.json()["error"]["code"], "unauthorized");

    // Same ordering as over HTTP: a malformed JSON body fails before authentication.
    let f = decode(&ipc.call("c", req("POST", "/api/translate", &[("content-type", "application/json")], b"{bad".to_vec())).await);
    assert_eq!(f.status, 400);
    assert_eq!(f.json()["error"]["message"], "请求格式不正确");

    // The transport's own content-length is ignored in favour of the real body.
    let f = decode(&ipc.call("d", req("POST", "/api/detect", &[("content-type", "application/json"), ("content-length", "999999")], br#"{"text":"hello"}"#.to_vec())).await);
    assert_eq!(f.status, 200);
}

#[tokio::test]
async fn only_api_paths_are_accepted() {
    let dir = TempDir::new("ipc-paths");
    let ipc = Ipc::new(test_state(&dir));
    for path in ["/files/x.png", "/api", "//api/config", "/etc/passwd", "api/config", "/index.html", "http://evil.example/api/config", "/api\\config"] {
        let f = decode(&ipc.call("p", req("GET", path, &[], vec![])).await);
        assert_eq!(f.status, 404, "{path}");
        assert_eq!(f.json()["error"]["code"], "not_found", "{path}");
    }
    let f = decode(&ipc.call("m", req("BAD METHOD", "/api/config", &[], vec![])).await);
    assert_eq!(f.status, 400);
    // Unknown /api routes get the normal JSON 404, trailing slash tolerated.
    assert_eq!(decode(&ipc.call("n", req("GET", "/api/nothing", &[], vec![])).await).status, 404);
    assert_eq!(decode(&ipc.call("o", req("GET", "/api/config/", &[], vec![])).await).status, 200);
}

#[tokio::test]
async fn multipart_upload_and_download_round_trip() {
    let dir = TempDir::new("ipc-upload");
    let stub = Stub::start(StubMode::Echo).await;
    let ipc = Ipc::new(test_state(&dir));
    let token = login_with_engine(&ipc, &stub.url).await;
    let (ctype, body) = multipart(&[("from", "auto"), ("to", "zh")], Some(("hello.txt", "text/plain", "Hello there.".as_bytes())));
    let auth = format!("Bearer {token}");
    let f = decode(&ipc.call("up", req("POST", "/api/docs", &[("content-type", &ctype), ("authorization", &auth)], body)).await);
    assert!(f.status < 300, "{} {}", f.status, String::from_utf8_lossy(&f.body));
    let id = f.json()["doc"]["id"].as_str().expect("doc id").to_string();

    let mut status = String::new();
    for _ in 0..100 {
        let f = decode(&ipc.call("poll", req("GET", &format!("/api/docs/{id}"), &[("authorization", &auth)], vec![])).await);
        status = f.json()["doc"]["status"].as_str().unwrap_or("").to_string();
        if status == "done" || status == "failed" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(status, "done");

    let f = decode(&ipc.call("dl", req("GET", &format!("/api/docs/{id}/download?mode=translated&format=txt"), &[("authorization", &auth)], vec![])).await);
    assert_eq!(f.status, 200);
    assert!(f.header("content-disposition").unwrap().contains("attachment"));
    assert!(String::from_utf8_lossy(&f.body).contains("[译]Hello there."));

    // A request that fails authentication before its upload is read still answers.
    let (ctype, body) = multipart(&[], Some(("a.txt", "text/plain", &vec![b'x'; 3 * 1024 * 1024])));
    let f = decode(&ipc.call("noauth", req("POST", "/api/docs", &[("content-type", &ctype)], body)).await);
    assert_eq!(f.status, 401);
}

#[tokio::test]
async fn stream_delivers_head_chunks_then_an_empty_end_marker() {
    let dir = TempDir::new("ipc-stream");
    let stub = Stub::start(StubMode::Echo).await;
    let ipc = Ipc::new(test_state(&dir));
    let token = login_with_engine(&ipc, &stub.url).await;
    let sent = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let sink = sent.clone();
    ipc.stream("s1", json_req("POST", "/api/translate", Some(&token), json!({"text": "Hi", "to": "zh", "stream": true})), move |chunk| {
        sink.lock().unwrap().push(chunk);
        true
    })
    .await;
    let sent = sent.lock().unwrap();
    assert!(sent.len() >= 3, "head, at least one chunk, end marker: {}", sent.len());
    let head = decode(&sent[0]);
    assert_eq!(head.status, 200);
    assert!(head.header("content-type").unwrap().starts_with("text/event-stream"));
    assert!(head.body.is_empty());
    assert!(sent.last().unwrap().is_empty(), "end marker");
    assert!(sent[1..sent.len() - 1].iter().all(|c| !c.is_empty()));
    let text: String = sent[1..].iter().map(|c| String::from_utf8_lossy(c).into_owned()).collect();
    assert!(text.contains(r#"{"delta":"[译"}"#) && text.contains(r#"{"delta":"]Hi"}"#), "{text}");
    assert!(text.contains(r#""done":true"#), "{text}");
}

#[tokio::test]
async fn stream_errors_arrive_as_a_normal_response() {
    let dir = TempDir::new("ipc-stream-err");
    let ipc = Ipc::new(test_state(&dir));
    let token = login(&ipc).await;
    let sent = Arc::new(Mutex::new(Vec::<Vec<u8>>::new()));
    let sink = sent.clone();
    ipc.stream("s2", json_req("POST", "/api/translate", Some(&token), json!({"text": "", "to": "zh", "stream": true})), move |c| {
        sink.lock().unwrap().push(c);
        true
    })
    .await;
    let sent = sent.lock().unwrap();
    assert_eq!(decode(&sent[0]).status, 400);
    assert!(sent.last().unwrap().is_empty());
}

#[tokio::test]
async fn cancel_ends_a_stream_and_hangs_up_on_the_engine() {
    let dir = TempDir::new("ipc-cancel");
    let stub = Stub::start(StubMode::Hang).await;
    let ipc = Ipc::new(test_state(&dir));
    let token = login_with_engine(&ipc, &stub.url).await;
    let runner = {
        let ipc = ipc.clone();
        tokio::spawn(async move {
            ipc.stream("c1", json_req("POST", "/api/translate", Some(&token), json!({"text": "Hi", "to": "zh", "stream": true})), |_| true).await;
        })
    };
    tokio::time::timeout(Duration::from_secs(10), stub.received.notified()).await.expect("engine request");
    ipc.cancel("c1");
    tokio::time::timeout(Duration::from_secs(10), runner).await.expect("stream ends after cancel").expect("task");
    tokio::time::timeout(Duration::from_secs(10), stub.closed.notified()).await.expect("engine connection closed");
}

#[tokio::test]
async fn dropping_the_receiver_also_hangs_up_on_the_engine() {
    let dir = TempDir::new("ipc-drop");
    let stub = Stub::start(StubMode::Hang).await;
    let ipc = Ipc::new(test_state(&dir));
    let calls = Arc::new(std::sync::atomic::AtomicUsize::new(0));
    let counter = calls.clone();
    let token = login_with_engine(&ipc, &stub.url).await;
    let runner = {
        let ipc = ipc.clone();
        tokio::spawn(async move {
            // The receiver goes away after the head frame.
            ipc.stream("c2", json_req("POST", "/api/translate", Some(&token), json!({"text": "Hi", "to": "zh", "stream": true})), move |_| counter.fetch_add(1, std::sync::atomic::Ordering::SeqCst) < 1).await;
        })
    };
    tokio::time::timeout(Duration::from_secs(10), runner).await.expect("stream ends").expect("task");
    tokio::time::timeout(Duration::from_secs(10), stub.closed.notified()).await.expect("engine connection closed");
}

#[tokio::test]
async fn cancel_aborts_a_plain_call_and_early_cancel_is_remembered() {
    let dir = TempDir::new("ipc-cancel-call");
    let stub = Stub::start(StubMode::Hang).await;
    let ipc = Ipc::new(test_state(&dir));
    let token = login_with_engine(&ipc, &stub.url).await;
    let runner = {
        let ipc = ipc.clone();
        tokio::spawn(async move { ipc.call("c3", json_req("POST", "/api/translate", Some(&token), json!({"text": "Hi", "to": "zh"}))).await })
    };
    tokio::time::timeout(Duration::from_secs(10), stub.received.notified()).await.expect("engine request");
    ipc.cancel("c3");
    let frame = tokio::time::timeout(Duration::from_secs(10), runner).await.expect("call ends").expect("task");
    assert_eq!(decode(&frame).status, 499);
    tokio::time::timeout(Duration::from_secs(10), stub.closed.notified()).await.expect("engine connection closed");

    ipc.cancel("c4");
    let f = decode(&ipc.call("c4", req("GET", "/api/config", &[], vec![])).await);
    assert_eq!(f.status, 499);
    // The tombstone is used once.
    assert_eq!(decode(&ipc.call("c4", req("GET", "/api/config", &[], vec![])).await).status, 200);
}

#[test]
fn protocol_paths_are_unescaped_once_and_must_be_under_files() {
    assert_eq!(files_path_from_protocol("/%2Ffiles%2Fa%2Fb.png").as_deref(), Some("/a/b.png"));
    assert_eq!(files_path_from_protocol("/%2ffiles%2fa%2fb.png").as_deref(), Some("/a/b.png"));
    assert_eq!(files_path_from_protocol("//files/a/b.png").as_deref(), Some("/a/b.png"));
    assert_eq!(files_path_from_protocol("/files/a/%E4%B8%AD.png").as_deref(), Some("/a/%E4%B8%AD.png"));
    assert_eq!(files_path_from_protocol("/%252Ffiles/a").as_deref(), None);
    assert_eq!(files_path_from_protocol("/%2Fapi%2Fconfig"), None);
    assert_eq!(files_path_from_protocol("/%2Ffiles"), None);
    assert_eq!(files_path_from_protocol("/"), None);
    // A double-encoded dot stays encoded here and is refused by the file handler.
    assert_eq!(files_path_from_protocol("/%2Ffiles%2F%252e%252e%2Fx").as_deref(), Some("/%252e%252e/x"));
}

#[tokio::test]
async fn protocol_serves_uploads_with_cors_and_refuses_everything_else() {
    use axum::http::{HeaderMap, Method};
    let dir = TempDir::new("ipc-protocol");
    let state = test_state(&dir);
    let uploads = state.cfg.uploads_dir();
    std::fs::create_dir_all(uploads.join("g1")).unwrap();
    std::fs::write(uploads.join("g1").join("p.png"), b"png-bytes").unwrap();
    std::fs::write(uploads.join("g1").join(".hidden"), b"secret").unwrap();
    std::fs::write(dir.0.join("outside.txt"), b"outside").unwrap();
    let h = HeaderMap::new();

    let res = serve_protocol(&state, &Method::GET, "/%2Ffiles%2Fg1%2Fp.png", &h).await;
    assert_eq!(res.status(), 200);
    assert_eq!(res.headers()["access-control-allow-origin"], "*");
    assert_eq!(res.headers()["x-content-type-options"], "nosniff");
    assert_eq!(res.headers()["content-type"], "image/png");
    let body = axum::body::to_bytes(res.into_body(), usize::MAX).await.unwrap();
    assert_eq!(&body[..], b"png-bytes");

    for path in ["/%2Ffiles%2Fg1%2F.hidden", "/%2Ffiles%2F..%2Foutside.txt", "/%2Ffiles%2F%252e%252e%2Foutside.txt", "/%2Ffiles%2Fg1%2Fnone.png", "/%2Fapi%2Fconfig", "/%2Ffiles%2Fg1%5Cp.png"] {
        let res = serve_protocol(&state, &Method::GET, path, &h).await;
        assert_eq!(res.status(), 404, "{path}");
        assert_eq!(res.headers()["access-control-allow-origin"], "*", "{path}");
    }
    assert_eq!(serve_protocol(&state, &Method::POST, "/%2Ffiles%2Fg1%2Fp.png", &h).await.status(), 405);
}

#[tokio::test]
async fn translating_needs_a_login_and_a_configured_engine() {
    let dir = TempDir::new("ipc-no-engine");
    let ipc = Ipc::new(test_state(&dir));
    let body = json!({"text": "Hi", "to": "zh"});

    let f = decode(&ipc.call("anon", json_req("POST", "/api/translate", None, body.clone())).await);
    assert_eq!(f.status, 401);

    let token = login(&ipc).await;
    let f = decode(&ipc.call("none", json_req("POST", "/api/translate", Some(&token), body.clone())).await);
    assert_eq!(f.status, 400);
    assert_eq!(f.json()["error"]["code"], "no_engine");

    let f = decode(&ipc.call("explain", json_req("POST", "/api/explain", Some(&token), json!({"text": "Hi", "to": "zh"}))).await);
    assert_eq!(f.json()["error"]["code"], "no_engine");

    let f = decode(&ipc.call("unknown", json_req("POST", "/api/translate", Some(&token), json!({"text": "Hi", "to": "zh", "engineId": "e:nope"}))).await);
    assert_eq!(f.status, 400);
    assert_eq!(f.json()["error"]["message"], "翻译引擎不存在");
}

#[tokio::test]
async fn engines_are_managed_per_account_and_the_key_stays_on_the_backend() {
    let dir = TempDir::new("ipc-engines");
    let stub = Stub::start(StubMode::Echo).await;
    let ipc = Ipc::new(test_state(&dir));
    let token = login(&ipc).await;
    let call = |tag: &'static str, method: &'static str, path: String, body: Value| {
        let (ipc, token) = (ipc.clone(), token.clone());
        async move { decode(&ipc.call(tag, json_req(method, &path, Some(&token), body)).await) }
    };

    let a = call("a", "POST", "/api/engines".into(), json!({"name": "A", "baseUrl": format!("{}/", stub.url), "model": "m1", "apiKey": "sk-secret-1234"})).await;
    assert_eq!(a.status, 200);
    let a = a.json()["item"].clone();
    assert_eq!(a["isDefault"], true, "the first engine becomes the default");
    assert_eq!(a["baseUrl"], stub.url.as_str(), "a trailing slash is dropped");
    assert_eq!(a["hasKey"], true);
    assert_eq!(a["keyHint"], "1234");
    assert!(!a.to_string().contains("secret"), "{a}");

    let b = call("b", "POST", "/api/engines".into(), json!({"name": "B", "baseUrl": format!("{}/chat/completions", stub.url), "model": "m2"})).await;
    let b = b.json()["item"].clone();
    assert_eq!(b["isDefault"], false);
    assert_eq!(b["baseUrl"], stub.url.as_str(), "a pasted full endpoint is cut back to the base");
    assert_eq!(b["hasKey"], false);

    let bad = call("bad", "POST", "/api/engines".into(), json!({"name": "C", "baseUrl": "ftp://x", "model": "m"})).await;
    assert_eq!(bad.status, 400);

    // Editing without a key keeps the stored one; making B the default moves the flag.
    let b_id = b["id"].as_str().unwrap().to_string();
    let a_id = a["id"].as_str().unwrap().to_string();
    let upd = call("upd", "PUT", format!("/api/engines/{a_id}"), json!({"name": "A2", "baseUrl": stub.url, "model": "m1"})).await.json()["item"].clone();
    assert_eq!(upd["name"], "A2");
    assert_eq!(upd["keyHint"], "1234");
    call("def", "PUT", format!("/api/engines/{b_id}"), json!({"name": "B", "baseUrl": stub.url, "model": "m2", "isDefault": true})).await;
    let list = call("list", "GET", "/api/engines".into(), Value::Null).await.json();
    let defaults: Vec<&str> = list["items"].as_array().unwrap().iter().filter(|e| e["isDefault"] == true).map(|e| e["id"].as_str().unwrap()).collect();
    assert_eq!(defaults, vec![b_id.as_str()]);

    // The test endpoint uses the stored key when the form leaves it empty.
    let t = call("t", "POST", "/api/engines/test".into(), json!({"id": a_id, "baseUrl": stub.url, "model": "m1"})).await;
    assert_eq!(t.status, 200, "{}", String::from_utf8_lossy(&t.body));
    assert_eq!(t.json()["sample"], "[译]Hello");

    // Another account cannot see or use these engines.
    let other = decode(&ipc.call("login2", json_req("POST", "/api/auth/login", None, json!({"channel": "sms", "account": "13900002222", "code": "000000"}))).await);
    let other = other.json()["token"].as_str().unwrap().to_string();
    let f = decode(&ipc.call("o1", json_req("GET", "/api/engines", Some(&other), Value::Null)).await);
    assert_eq!(f.json()["items"].as_array().unwrap().len(), 0);
    let f = decode(&ipc.call("o2", json_req("POST", "/api/translate", Some(&other), json!({"text": "Hi", "to": "zh", "engineId": a_id}))).await);
    assert_eq!(f.status, 400);
    let f = decode(&ipc.call("o3", json_req("DELETE", &format!("/api/engines/{a_id}"), Some(&other), Value::Null)).await);
    assert_eq!(f.status, 404);

    // Translating with an explicit engine, then deleting the default hands the flag to the remaining one.
    let f = call("tr", "POST", "/api/translate".into(), json!({"text": "Hi", "to": "zh", "engineId": a_id})).await;
    assert_eq!(f.status, 200);
    assert_eq!(f.json()["translation"], "[译]Hi");
    assert_eq!(call("del", "DELETE", format!("/api/engines/{b_id}"), Value::Null).await.status, 200);
    let list = call("list2", "GET", "/api/engines".into(), Value::Null).await.json();
    assert_eq!(list["items"][0]["isDefault"], true);
}

#[tokio::test]
async fn databases_from_before_engines_are_upgraded_in_place() {
    let dir = TempDir::new("ipc-migrate");
    {
        // A database as an earlier release left it: a docs table without engine_id and a finished document.
        let conn = rusqlite::Connection::open(dir.0.join("app.db")).unwrap();
        conn.execute_batch(
            "CREATE TABLE users(id TEXT PRIMARY KEY, nickname TEXT NOT NULL, phone TEXT UNIQUE, email TEXT UNIQUE, pass_salt TEXT, pass_hash TEXT, created_at INTEGER NOT NULL);
             CREATE TABLE docs(id TEXT PRIMARY KEY, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, source_name TEXT NOT NULL, source_url TEXT, ext TEXT NOT NULL,
               from_lang TEXT NOT NULL, to_lang TEXT NOT NULL, model TEXT NOT NULL, glossary_id TEXT, style_id TEXT, status TEXT NOT NULL, error TEXT,
               total INTEGER NOT NULL DEFAULT 0, done INTEGER NOT NULL DEFAULT 0, run INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
             INSERT INTO docs(id,user_id,kind,title,source_name,ext,from_lang,to_lang,model,status,created_at,updated_at) VALUES('d1','u1','doc','t','t.txt','txt','en','zh','hy-mt3','done',1,1);",
        )
        .unwrap();
    }
    let state = test_state(&dir);
    let engine_id: Option<String> = state.db.with(|c| Ok(c.query_row("SELECT engine_id FROM docs WHERE id = 'd1'", [], |r| r.get(0))?)).unwrap();
    assert_eq!(engine_id, None);
    // Opening it a second time must not try to add the column again.
    drop(state);
    let _ = test_state(&dir);
}
