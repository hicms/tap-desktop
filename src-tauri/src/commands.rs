use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::http::{Request as HttpRequest, Response as HttpResponse};
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request, Response};
use tauri::{AppHandle, Manager, State, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_dialog::DialogExt;
use yunyi_core::ipc::{protocol_reply, Ipc, IpcRequest};
use yunyi_core::state::AppState;

fn header(req: &Request<'_>, name: &str) -> String {
    req.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string()
}

/// `x-yunyi-headers` carries the request headers as a JSON object.
fn header_pairs(json: &str) -> Vec<(String, String)> {
    serde_json::from_str::<HashMap<String, String>>(json).map(|m| m.into_iter().collect()).unwrap_or_default()
}

/// Any request except a long-lived stream. The body arrives as raw bytes (uploads are up to 20 MB).
#[tauri::command]
pub async fn api_call(ipc: State<'_, Ipc>, request: Request<'_>) -> Result<Response, String> {
    let InvokeBody::Raw(body) = request.body() else { return Err("expected a raw body".into()) };
    let req = IpcRequest {
        method: header(&request, "x-yunyi-method"),
        path: header(&request, "x-yunyi-path"),
        headers: header_pairs(&header(&request, "x-yunyi-headers")),
        body: body.clone(),
    };
    Ok(Response::new(ipc.call(&header(&request, "x-yunyi-id"), req).await))
}

/// Server-sent events: head frame, then raw chunks, then an empty chunk.
#[tauri::command]
pub async fn api_stream(
    ipc: State<'_, Ipc>,
    id: String,
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: String,
    on_event: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    let req = IpcRequest { method, path, headers: headers.into_iter().collect(), body: body.into_bytes() };
    ipc.stream(&id, req, |chunk| on_event.send(InvokeResponseBody::Raw(chunk)).is_ok()).await;
    Ok(())
}

#[tauri::command]
pub fn api_cancel(ipc: State<'_, Ipc>, id: String) {
    ipc.cancel(&id);
}

/// Saves a download through a native save dialog. `Ok(false)` means the user cancelled.
#[tauri::command]
pub async fn save_download(app: AppHandle, request: Request<'_>) -> Result<bool, String> {
    let InvokeBody::Raw(bytes) = request.body() else { return Err("expected a raw body".into()) };
    let encoded = header(&request, "x-yunyi-filename");
    let name = percent_encoding::percent_decode_str(&encoded).decode_utf8_lossy().into_owned();
    let picked = app.dialog().file().set_file_name(&name).blocking_save_file();
    let Some(target) = picked else { return Ok(false) };
    let path = target.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, bytes).map_err(|e| format!("保存失败：{e}"))?;
    Ok(true)
}

/// The main window is created off-screen; the page asks for it to be brought in over the splash once its placeholder has painted.
#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    // The page and the startup timeout both call this; only the first may move the window.
    static REVEALED: AtomicBool = AtomicBool::new(false);
    if REVEALED.swap(true, Ordering::SeqCst) {
        return;
    }
    if let Some(w) = app.get_webview_window("main") {
        // The page lands exactly over the splash window, which is then removed. The window itself is placed by its
        // outer edge, which includes the invisible resize border, so it is moved back by the gap to the page.
        match crate::splash::origin() {
            Some((x, y)) => {
                let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
                if let (Ok(outer), Ok(inner)) = (w.outer_position(), w.inner_position()) {
                    let _ = w.set_position(tauri::PhysicalPosition::new(x - (inner.x - outer.x), y - (inner.y - outer.y)));
                }
            }
            None => {
                let _ = w.center();
            }
        }
        let _ = w.set_skip_taskbar(false);
        let _ = w.set_focus();
    }
    crate::splash::close();
}

/// `yunyi://` → uploaded files (`/files/...`) for `<img>` and `fetch`.
pub fn file_protocol(ctx: UriSchemeContext<'_, tauri::Wry>, request: HttpRequest<Vec<u8>>, responder: UriSchemeResponder) {
    let app = ctx.app_handle().clone();
    tauri::async_runtime::spawn(async move {
        let reply = match app.try_state::<AppState>() {
            Some(state) => {
                let (status, headers, body) = protocol_reply(&state, request.method(), request.uri().path(), request.headers()).await;
                let mut out = HttpResponse::builder().status(status);
                for (k, v) in &headers {
                    out = out.header(k.as_str(), v.as_str());
                }
                out.body(body)
            }
            None => HttpResponse::builder().status(503).body(Vec::new()),
        };
        responder.respond(reply.unwrap_or_else(|_| HttpResponse::builder().status(500).body(Vec::new()).expect("empty response")));
    });
}
