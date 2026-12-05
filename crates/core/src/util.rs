use crate::error::{ApiError, ApiResult};
use crate::jsish::{head_utf16, js_trim, parse_int, utf16_len};
use regex::Regex;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{SystemTime, UNIX_EPOCH};

pub const DAY_MS: i64 = 86_400_000;

pub fn now() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut b = [0u8; N];
    rand::fill(&mut b);
    b
}

pub fn new_id(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::fill(&mut b[..]);
    hex::encode(b)
}

pub fn random_below(n: usize) -> usize {
    rand::random_range(0..n)
}

pub struct PageParams {
    pub limit: i64,
    pub offset: i64,
}

pub fn page_params(query: &HashMap<String, String>, def_size: i64) -> PageParams {
    let page = query.get("page").and_then(|s| parse_int(s)).filter(|n| *n != 0).unwrap_or(1).max(1);
    let size = query.get("pageSize").and_then(|s| parse_int(s)).filter(|n| *n != 0).unwrap_or(def_size).clamp(1, 100);
    PageParams { limit: size, offset: (page - 1) * size }
}

/// Use with `LIKE ? ESCAPE '\'`.
pub fn like_pattern(q: &str) -> String {
    let mut out = String::from("%");
    for c in q.chars() {
        if matches!(c, '\\' | '%' | '_') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

pub fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            c => out.push(c),
        }
    }
    out
}

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).expect("static regex"))
}

pub fn safe_filename(name: &str, fallback: &str) -> String {
    static BAD: OnceLock<Regex> = OnceLock::new();
    static WS: OnceLock<Regex> = OnceLock::new();
    let a = re(&BAD, r#"[\\/:*?"<>|\x00-\x1f]+"#).replace_all(name, "_");
    let b = re(&WS, r"\s+").replace_all(&a, " ");
    let cleaned = head_utf16(js_trim(&b), 80);
    if cleaned.is_empty() { fallback.to_string() } else { cleaned.to_string() }
}

pub fn content_disposition(filename: &str, kind: &str) -> String {
    let mut ascii = String::new();
    for c in filename.chars() {
        if (' '..='~').contains(&c) {
            ascii.push(if c == '"' || c == '\\' { '_' } else { c });
        } else {
            for _ in 0..c.len_utf16() {
                ascii.push('_');
            }
        }
    }
    let mut enc = String::new();
    for b in filename.bytes() {
        let keep = b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'!' | b'~');
        if keep {
            enc.push(b as char);
        } else {
            enc.push_str(&format!("%{b:02X}"));
        }
    }
    format!("{kind}; filename=\"{ascii}\"; filename*=UTF-8''{enc}")
}

pub struct ReqString {
    pub min: usize,
    pub max: usize,
    pub trim: bool,
}

impl Default for ReqString {
    fn default() -> Self {
        Self { min: 1, max: 200, trim: true }
    }
}

pub fn req_string(value: Option<&Value>, label: &str, opts: ReqString) -> ApiResult<String> {
    let Some(Value::String(s)) = value else {
        return Err(ApiError::bad(format!("请填写{label}")));
    };
    let v = if opts.trim { js_trim(s) } else { s.as_str() };
    let len = utf16_len(v);
    if len < opts.min {
        return Err(ApiError::bad(format!("请填写{label}")));
    }
    if len > opts.max {
        return Err(ApiError::bad(format!("{label}不能超过 {} 个字符", opts.max)));
    }
    Ok(v.to_string())
}

pub fn req_string_max(value: Option<&Value>, label: &str, max: usize) -> ApiResult<String> {
    req_string(value, label, ReqString { max, ..Default::default() })
}

pub fn hash_password(password: &str) -> (String, String) {
    let salt: [u8; 16] = random_bytes();
    let hash = scrypt_hash(password.as_bytes(), &salt);
    (hex::encode(salt), hex::encode(hash))
}

fn scrypt_hash(password: &[u8], salt: &[u8]) -> [u8; 64] {
    let params = scrypt::Params::new(14, 8, 1).expect("scrypt params");
    let mut out = [0u8; 64];
    scrypt::scrypt(password, salt, &params, &mut out).expect("scrypt output length");
    out
}

pub fn verify_password(password: &str, salt_hex: Option<&str>, hash_hex: Option<&str>) -> bool {
    use subtle::ConstantTimeEq;
    let (Some(s), Some(h)) = (salt_hex, hash_hex) else { return false };
    if s.is_empty() || h.is_empty() {
        return false;
    }
    let (Ok(salt), Ok(expected)) = (hex::decode(s), hex::decode(h)) else { return false };
    let hash = scrypt_hash(password.as_bytes(), &salt);
    hash.len() == expected.len() && bool::from(hash.ct_eq(&expected))
}
