use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, JsonBody};
use crate::state::AppState;
use crate::users::UserRow;
use axum::body::Body;
use axum::extract::{FromRequestParts, Request};
use axum::http::header;
use bytes::Bytes;
use futures_util::{Stream, StreamExt};
use serde_json::{Map, Value};
use std::time::Duration;
use tokio::sync::mpsc;

const MAX_FIELD: usize = 1024 * 1024;
const DRAIN_TIMEOUT: Duration = Duration::from_secs(60);

pub struct UploadFile {
    pub name: String,
    pub data: Vec<u8>,
}

pub struct Upload {
    /// Text fields of a multipart body, or the parsed JSON body when the request is not multipart.
    pub fields: Value,
    pub file: Option<UploadFile>,
}

/// Hands the request body to a reader while a background task keeps pulling it. When the reader
/// stops early (rejected request, file too large) the rest is still consumed, so the client gets
/// the error response instead of a reset connection. `cap` bounds how much is drained.
fn drained(body: Body, cap: usize) -> impl Stream<Item = Result<Bytes, axum::Error>> + Send + 'static {
    let (tx, rx) = mpsc::channel(4);
    tokio::spawn(async move {
        let mut stream = body.into_data_stream();
        let mut seen = 0usize;
        let mut open = true;
        let pump = async {
            while let Some(item) = stream.next().await {
                if let Ok(chunk) = &item {
                    seen += chunk.len();
                    if seen > cap {
                        break;
                    }
                }
                if open && tx.send(item).await.is_err() {
                    open = false;
                }
            }
        };
        let _ = tokio::time::timeout(DRAIN_TIMEOUT, pump).await;
    });
    futures_util::stream::unfold(rx, |mut rx| async move { rx.recv().await.map(|item| (item, rx)) })
}

fn failed() -> ApiError {
    ApiError::bad("文件上传失败")
}

fn too_large() -> ApiError {
    ApiError::bad("文件过大，超出大小限制")
}

/// Authentication first, then what multer's `single(field)` accepts: one file part with that field
/// name and text fields up to 1 MB. A request that is not multipart yields no file, like multer.
pub async fn authed_upload(st: &AppState, req: Request, max_file: usize, field_name: &str) -> ApiResult<(UserRow, Upload)> {
    let (mut parts, body) = req.into_parts();
    let stream = drained(body, max_file.saturating_mul(4));
    let Auth(user) = Auth::from_request_parts(&mut parts, st).await?;
    let boundary = parts
        .headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|ct| ct.trim_start().to_ascii_lowercase().starts_with("multipart/form-data"))
        .map(|ct| multer::parse_boundary(ct).map_err(|_| failed()));
    let Some(boundary) = boundary else {
        let fields = parts.extensions.get::<JsonBody>().map(|b| b.0.clone()).unwrap_or_else(|| Value::Object(Map::new()));
        return Ok((user, Upload { fields, file: None }));
    };
    let mut mp = multer::Multipart::new(stream, boundary?);
    let mut fields = Map::new();
    let mut file = None;
    while let Some(mut field) = mp.next_field().await.map_err(|_| failed())? {
        let name = field.name().unwrap_or("").to_string();
        match field.file_name().map(str::to_string) {
            Some(fname) if fname.is_empty() => continue,
            Some(fname) => {
                if name != field_name || file.is_some() {
                    return Err(failed());
                }
                let mut data = Vec::new();
                while let Some(chunk) = field.chunk().await.map_err(|_| failed())? {
                    if data.len() + chunk.len() > max_file {
                        return Err(too_large());
                    }
                    data.extend_from_slice(&chunk);
                }
                file = Some(UploadFile { name: fname, data });
            }
            None => {
                let mut data = Vec::new();
                while let Some(chunk) = field.chunk().await.map_err(|_| failed())? {
                    if data.len() + chunk.len() > MAX_FIELD {
                        return Err(failed());
                    }
                    data.extend_from_slice(&chunk);
                }
                fields.entry(name).or_insert_with(|| Value::String(String::from_utf8_lossy(&data).into_owned()));
            }
        }
    }
    Ok((user, Upload { fields: Value::Object(fields), file }))
}
