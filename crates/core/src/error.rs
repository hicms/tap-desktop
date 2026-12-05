use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use crate::http::json_response;
use serde_json::json;

pub const INTERNAL_MESSAGE: &str = "服务器开小差了，请稍后重试";

#[derive(Debug, Clone)]
pub struct ApiError {
    pub status: StatusCode,
    pub code: &'static str,
    pub message: String,
    pub detail: Option<String>,
}

pub type ApiResult<T> = Result<T, ApiError>;

impl ApiError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR),
            code,
            message: message.into(),
            detail: None,
        }
    }
    pub fn bad(message: impl Into<String>) -> Self {
        Self::new(400, "bad_request", message)
    }
    pub fn unauthorized(message: impl Into<String>) -> Self {
        Self::new(401, "unauthorized", message)
    }
    pub fn unauthorized_default() -> Self {
        Self::unauthorized("请先登录")
    }
    pub fn forbidden(message: impl Into<String>) -> Self {
        Self::new(403, "forbidden", message)
    }
    pub fn not_found(message: impl Into<String>) -> Self {
        Self::new(404, "not_found", message)
    }
    pub fn not_found_default() -> Self {
        Self::not_found("资源不存在")
    }
    pub fn payload_too_large() -> Self {
        Self::new(413, "bad_request", "请求内容过大")
    }
    pub fn engine(message: impl Into<String>, detail: Option<String>) -> Self {
        let mut e = Self::new(502, "engine_error", message);
        e.detail = detail;
        e
    }
    pub fn internal(context: impl std::fmt::Display) -> Self {
        eprintln!("[error] {context}");
        Self::new(500, "internal_error", INTERNAL_MESSAGE)
    }
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}", self.message)
    }
}

impl std::error::Error for ApiError {}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        if self.code == "engine_error" {
            eprintln!("[engine] {} {}", self.message, self.detail.as_deref().unwrap_or(""));
        }
        json_response(self.status, &json!({"error": {"code": self.code, "message": self.message}}))
    }
}

impl From<rusqlite::Error> for ApiError {
    fn from(e: rusqlite::Error) -> Self {
        ApiError::internal(format!("sqlite: {e}"))
    }
}

impl From<std::io::Error> for ApiError {
    fn from(e: std::io::Error) -> Self {
        ApiError::internal(format!("io: {e}"))
    }
}
