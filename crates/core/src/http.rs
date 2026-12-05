use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use serde_json::Value;

/// A JSON 200 response with the same content type Express' `res.json` produced.
pub struct J(pub Value);

pub fn json_response(status: StatusCode, value: &Value) -> Response {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"null".to_vec());
    let mut res = Response::new(axum::body::Body::from(body));
    *res.status_mut() = status;
    res.headers_mut().insert(header::CONTENT_TYPE, HeaderValue::from_static("application/json; charset=utf-8"));
    res
}

impl IntoResponse for J {
    fn into_response(self) -> Response {
        json_response(StatusCode::OK, &self.0)
    }
}

/// One server-sent event carrying a JSON payload.
pub fn sse_frame(value: &Value) -> bytes::Bytes {
    bytes::Bytes::from(format!("data: {}\n\n", serde_json::to_string(value).unwrap_or_else(|_| "null".into())))
}

/// Aborts the task when dropped, so a client that goes away stops the upstream work.
pub struct AbortOnDrop(pub tokio::task::AbortHandle);

impl Drop for AbortOnDrop {
    fn drop(&mut self) {
        self.0.abort();
    }
}

/// Streams what `rx` yields as an SSE response; dropping the response aborts `task`.
pub fn sse_response(rx: tokio::sync::mpsc::Receiver<bytes::Bytes>, task: tokio::task::AbortHandle) -> Response {
    let stream = futures_util::stream::unfold((rx, AbortOnDrop(task)), |(mut rx, guard)| async move {
        rx.recv().await.map(|b| (Ok::<_, std::convert::Infallible>(b), (rx, guard)))
    });
    let mut res = Response::new(axum::body::Body::from_stream(stream));
    let h = res.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/event-stream; charset=utf-8"));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache, no-transform"));
    h.insert("x-accel-buffering", HeaderValue::from_static("no"));
    res
}
