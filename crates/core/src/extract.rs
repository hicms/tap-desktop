use crate::error::ApiError;
use crate::state::AppState;
use crate::users::{user_by_token, UserRow};
use axum::extract::{FromRequestParts, RawPathParams};
use axum::http::request::Parts;
use axum::http::{header, Method};
use serde_json::Value;

/// Parsed JSON body (`req.body ?? {}`), filled in by the JSON middleware.
#[derive(Clone)]
pub struct JsonBody(pub Value);

pub struct Body(pub Value);

impl Body {
    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.get(key)
    }
    /// The field when it is a JSON string.
    pub fn str(&self, key: &str) -> Option<&str> {
        self.0.get(key).and_then(Value::as_str)
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Body {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        Ok(Body(parts.extensions.get::<JsonBody>().map(|b| b.0.clone()).unwrap_or_else(|| Value::Object(Default::default()))))
    }
}

/// Query string; repeated keys keep the first value (a key given twice is an array for Express).
pub struct Query(pub Vec<(String, String)>);

impl Query {
    pub fn parse(raw: Option<&str>) -> Query {
        Query(serde_urlencoded::from_str::<Vec<(String, String)>>(raw.unwrap_or("")).unwrap_or_default())
    }
    pub fn get(&self, key: &str) -> Option<&str> {
        self.0.iter().find(|(k, _)| k == key).map(|(_, v)| v.as_str())
    }
    pub fn count(&self, key: &str) -> usize {
        self.0.iter().filter(|(k, _)| k == key).count()
    }
    pub fn to_map(&self) -> std::collections::HashMap<String, String> {
        let mut m = std::collections::HashMap::new();
        for (k, v) in &self.0 {
            m.entry(k.clone()).or_insert_with(|| v.clone());
        }
        m
    }
}

impl<S: Send + Sync> FromRequestParts<S> for Query {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        Ok(Query::parse(parts.uri.query()))
    }
}

/// Positional path captures, percent-decoded.
pub struct P(pub Vec<String>);

impl<S: Send + Sync> FromRequestParts<S> for P {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, ApiError> {
        let raw = RawPathParams::from_request_parts(parts, state).await.map_err(|_| ApiError::bad("请求格式不正确"))?;
        Ok(P(raw.iter().map(|(_, v)| v.to_string()).collect()))
    }
}

/// Mirrors the old `find`: a Bearer header wins; GET may pass `?token=`.
pub fn find_token(parts: &Parts) -> Option<String> {
    if let Some(h) = parts.headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()) {
        if let Some(rest) = h.strip_prefix("Bearer ") {
            return Some(crate::jsish::js_trim(rest).to_string());
        }
    }
    if parts.method == Method::GET {
        let q = Query::parse(parts.uri.query());
        if q.count("token") == 1 {
            return q.get("token").map(str::to_string);
        }
    }
    None
}

/// Required login (`auth.required`).
pub struct Auth(pub UserRow);

impl FromRequestParts<AppState> for Auth {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        let token = find_token(parts).filter(|t| !t.is_empty());
        match &token {
            None => Err(ApiError::unauthorized_default()),
            Some(t) => match user_by_token(&state.db, t)? {
                Some(u) => Ok(Auth(u)),
                None => Err(ApiError::unauthorized("登录已过期，请重新登录")),
            },
        }
    }
}

/// Optional login (`auth.optional`).
pub struct MaybeAuth(pub Option<UserRow>);

impl FromRequestParts<AppState> for MaybeAuth {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, state: &AppState) -> Result<Self, ApiError> {
        match find_token(parts) {
            Some(t) => Ok(MaybeAuth(user_by_token(&state.db, &t)?)),
            None => Ok(MaybeAuth(None)),
        }
    }
}

/// The raw token the request carries (`tokenOf`), without validating it.
pub struct Token(pub Option<String>);

impl<S: Send + Sync> FromRequestParts<S> for Token {
    type Rejection = ApiError;
    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, ApiError> {
        Ok(Token(find_token(parts)))
    }
}
