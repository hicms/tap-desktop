use crate::error::{ApiError, ApiResult};
use crate::http::J;
use crate::multipart::authed_upload;
use crate::ppocr;
use crate::routes::graphics::MAX_IMAGE;
use crate::state::AppState;
use axum::extract::{Request, State};
use serde_json::json;

/// Recognizes the text in an uploaded image; coordinates are pixels of the uploaded image.
pub async fn recognize(State(st): State<AppState>, req: Request) -> ApiResult<J> {
    let (_user, up) = authed_upload(&st, req, MAX_IMAGE, "image").await?;
    let Some(file) = up.file else { return Err(ApiError::bad("请上传图片")) };
    let out = tokio::task::spawn_blocking(move || ppocr::recognize(&file.data))
        .await
        .map_err(|e| ApiError::internal(format!("ocr join: {e}")))?
        .map_err(|message| ApiError::engine(message, None))?;
    let lines: Vec<_> = out
        .lines
        .iter()
        .map(|l| json!({"text": l.text, "confidence": l.confidence, "x": l.x, "y": l.y, "w": l.w, "h": l.h}))
        .collect();
    Ok(J(json!({"width": out.width, "height": out.height, "lines": lines})))
}
