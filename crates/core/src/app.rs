use crate::error::ApiError;
use crate::extract::JsonBody;
use crate::http::json_response;
use crate::routes;
use crate::state::AppState;
use axum::body::Body;
use futures_util::StreamExt;
use axum::extract::Request;
use axum::http::{header, StatusCode};
use axum::middleware::{from_fn, Next};
use axum::response::{IntoResponse, Response};
use axum::Router;
use serde_json::{json, Value};
use tower::Layer;
use tower_http::normalize_path::{NormalizePath, NormalizePathLayer};

const JSON_LIMIT: usize = 2 * 1024 * 1024;

pub fn is_api_path(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/")
}

fn is_json_content_type(req: &Request) -> bool {
    let Some(ct) = req.headers().get(header::CONTENT_TYPE).and_then(|v| v.to_str().ok()) else { return false };
    ct.split(';').next().is_some_and(|m| m.trim().eq_ignore_ascii_case("application/json"))
}

fn parse_json_strict(raw: &[u8]) -> Result<Value, ApiError> {
    let text = String::from_utf8_lossy(raw);
    if text.is_empty() {
        return Ok(json!({}));
    }
    let first = text.chars().find(|c| !matches!(c, ' ' | '\t' | '\n' | '\r'));
    if !matches!(first, Some('{') | Some('[')) {
        return Err(ApiError::bad("请求格式不正确"));
    }
    serde_json::from_str(&text).map_err(|_| ApiError::bad("请求格式不正确"))
}

/// Reads and discards what is left of a rejected request body, so the client receives the error
/// response instead of a reset connection. Bounded in size and time.
pub fn drain_in_background(mut stream: impl futures_util::Stream<Item = Result<bytes::Bytes, axum::Error>> + Send + Unpin + 'static) {
    tokio::spawn(async move {
        let drain = async {
            let mut seen = 0usize;
            while let Some(Ok(chunk)) = stream.next().await {
                seen += chunk.len();
                if seen > 64 * 1024 * 1024 {
                    break;
                }
            }
        };
        let _ = tokio::time::timeout(std::time::Duration::from_secs(30), drain).await;
    });
}

/// Same position and rules as Express' `express.json({limit: '2mb'})` mounted on `/api`: it runs
/// before authentication and routing, so a malformed body fails first.
async fn json_body(mut req: Request, next: Next) -> Response {
    if is_api_path(req.uri().path()) && is_json_content_type(&req) {
        let declared = req.headers().get(header::CONTENT_LENGTH).and_then(|v| v.to_str().ok()).and_then(|v| v.parse::<usize>().ok());
        let (parts, body) = req.into_parts();
        if declared.is_some_and(|n| n > JSON_LIMIT) {
            drain_in_background(body.into_data_stream());
            return ApiError::payload_too_large().into_response();
        }
        let mut stream = body.into_data_stream();
        let mut collected: Vec<u8> = Vec::new();
        while let Some(chunk) = stream.next().await {
            let Ok(chunk) = chunk else { return ApiError::bad("请求格式不正确").into_response() };
            if collected.len() + chunk.len() > JSON_LIMIT {
                drain_in_background(stream);
                return ApiError::payload_too_large().into_response();
            }
            collected.extend_from_slice(&chunk);
        }
        let bytes = collected;
        let value = match parse_json_strict(&bytes) {
            Ok(v) => v,
            Err(e) => return e.into_response(),
        };
        req = Request::from_parts(parts, Body::empty());
        req.extensions_mut().insert(JsonBody(value));
    }
    next.run(req).await
}

pub fn api_not_found() -> Response {
    json_response(StatusCode::NOT_FOUND, &json!({"error": {"code": "not_found", "message": "接口不存在"}}))
}

async fn fallback(axum::extract::State(state): axum::extract::State<AppState>, req: Request) -> Response {
    if is_api_path(req.uri().path()) {
        return api_not_found();
    }
    crate::statics::serve_fallback(state, req).await
}

async fn method_not_allowed(req: Request) -> Response {
    if is_api_path(req.uri().path()) {
        return api_not_found();
    }
    StatusCode::METHOD_NOT_ALLOWED.into_response()
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .merge(routes::api_routes())
        .method_not_allowed_fallback(method_not_allowed)
        .fallback(fallback)
        .layer(from_fn(json_body))
        .with_state(state)
}

/// The router plus trailing-slash tolerance (Express ignores a trailing `/`).
pub fn build_app(state: AppState) -> NormalizePath<Router> {
    NormalizePathLayer::trim_trailing_slash().layer(build_router(state))
}
