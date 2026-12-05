use crate::config::Config;
use crate::error::{ApiError, ApiResult};
use crate::jsish::{js_string, js_trim};
use futures_util::StreamExt;
use reqwest::redirect::Policy;
use reqwest::Url;
use serde_json::Value;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};
use std::time::Duration;

const UA: &str = "Mozilla/5.0 (compatible; YunyiBot/1.0; +local-translation-demo)";
const MAX_REDIRECTS: usize = 5;
const BLOCKED: &str = "不允许访问内网或本机地址";

fn private_v4(ip: Ipv4Addr) -> bool {
    let [a, b, _, _] = ip.octets();
    // 198.18.0.0/15 is deliberately allowed: fake-IP proxies (Clash/TUN) answer every DNS lookup from that range.
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && (b == 168 || b == 0))
        || a >= 224
}

fn private_v6(ip: Ipv6Addr) -> bool {
    if let Some(v4) = ip.to_ipv4_mapped() {
        return private_v4(v4);
    }
    let first = ip.segments()[0];
    ip.is_loopback() || ip.is_unspecified() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80 || (first >> 8) == 0xff
}

pub fn is_private_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => private_v4(v),
        IpAddr::V6(v) => private_v6(v),
    }
}

/// `new URL(String(raw).trim())` with the http(s) and literal-IP checks of the old backend.
pub fn parse_http_url(raw: Option<&Value>, allow_private: bool) -> ApiResult<Url> {
    let text = js_string(raw);
    let u = Url::parse(js_trim(&text)).map_err(|_| ApiError::bad("请输入有效的网址（需以 http:// 或 https:// 开头）"))?;
    if u.scheme() != "http" && u.scheme() != "https" {
        return Err(ApiError::bad("仅支持 http / https 网址"));
    }
    let literal = match u.host() {
        Some(url::Host::Ipv4(ip)) => Some(IpAddr::V4(ip)),
        Some(url::Host::Ipv6(ip)) => Some(IpAddr::V6(ip)),
        _ => None,
    };
    if let Some(ip) = literal {
        if !allow_private && is_private_ip(ip) {
            return Err(ApiError::bad(BLOCKED));
        }
    }
    Ok(u)
}

pub struct Fetched {
    pub buffer: Vec<u8>,
    pub content_type: String,
    pub url: Url,
}

pub struct FetchOpts<'a> {
    pub max_bytes: usize,
    pub timeout: Duration,
    pub accept: &'a str,
}

enum Hop {
    Redirect(Url),
    Done { status: u16, content_type: String, buffer: Vec<u8> },
}

fn too_large(max: usize) -> ApiError {
    ApiError::bad(format!("文件过大（超过 {}MB）", (max as f64 / 1_048_576.0).round() as u64))
}

/// Resolves the host once, checks every address, and pins the connection to those addresses so the
/// check and the connect cannot see different DNS answers.
async fn resolve(u: &Url, allow_private: bool) -> ApiResult<Vec<SocketAddr>> {
    let port = u.port_or_known_default().unwrap_or(80);
    let addrs: Vec<SocketAddr> = match u.host() {
        Some(url::Host::Ipv4(ip)) => vec![SocketAddr::new(IpAddr::V4(ip), port)],
        Some(url::Host::Ipv6(ip)) => vec![SocketAddr::new(IpAddr::V6(ip), port)],
        Some(url::Host::Domain(d)) => tokio::net::lookup_host((d, port)).await.map_err(|_| ApiError::bad("无法解析该网址的域名"))?.collect(),
        None => return Err(ApiError::bad("请输入有效的网址（需以 http:// 或 https:// 开头）")),
    };
    if addrs.is_empty() {
        return Err(ApiError::bad("无法解析该网址的域名"));
    }
    if !allow_private && addrs.iter().any(|a| is_private_ip(a.ip())) {
        return Err(ApiError::bad(BLOCKED));
    }
    Ok(addrs)
}

async fn hop(u: &Url, cfg: &Config, o: &FetchOpts<'_>) -> ApiResult<Hop> {
    let addrs = resolve(u, cfg.allow_private_fetch).await?;
    let mut builder = reqwest::Client::builder().no_proxy().redirect(Policy::none()).user_agent(UA);
    if let Some(url::Host::Domain(d)) = u.host() {
        builder = builder.resolve_to_addrs(d, &addrs);
    }
    let client = builder.build().map_err(|e| ApiError::internal(format!("http client: {e}")))?;
    let net_err = |_: reqwest::Error| ApiError::bad("无法访问该网址（连接失败）");
    let res = client
        .get(u.clone())
        .header("accept", o.accept)
        .header("accept-encoding", "identity")
        .header("accept-language", "en,zh;q=0.8")
        .send()
        .await
        .map_err(net_err)?;
    let status = res.status().as_u16();
    if (300..400).contains(&status) {
        if let Some(loc) = res.headers().get("location").and_then(|v| v.to_str().ok()) {
            let next = u.join(loc).map_err(|_| ApiError::bad("无法访问该网址（重定向地址无效）"))?;
            return Ok(Hop::Redirect(next));
        }
    }
    if res.content_length().is_some_and(|n| n as usize > o.max_bytes) {
        return Err(too_large(o.max_bytes));
    }
    let content_type = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let mut buffer = Vec::new();
    let mut body = res.bytes_stream();
    while let Some(chunk) = body.next().await {
        let chunk = chunk.map_err(net_err)?;
        if buffer.len() + chunk.len() > o.max_bytes {
            return Err(too_large(o.max_bytes));
        }
        buffer.extend_from_slice(&chunk);
    }
    Ok(Hop::Done { status, content_type, buffer })
}

/// GET with redirects checked hop by hop; the time limit covers the request and the body.
pub async fn safe_fetch(cfg: &Config, url: Url, o: FetchOpts<'_>) -> ApiResult<Fetched> {
    let mut u = url;
    for _ in 0..=MAX_REDIRECTS {
        let hop = tokio::time::timeout(o.timeout, hop(&u, cfg, &o)).await.map_err(|_| ApiError::bad("访问网址超时"))??;
        match hop {
            Hop::Redirect(next) => {
                u = parse_http_url(Some(&Value::String(next.to_string())), cfg.allow_private_fetch)?;
            }
            Hop::Done { status, content_type, buffer } => {
                if !(200..300).contains(&status) {
                    return Err(ApiError::bad(format!("目标网址返回了错误状态 {status}")));
                }
                return Ok(Fetched { buffer, content_type, url: u });
            }
        }
    }
    Err(ApiError::bad("网址重定向次数过多"))
}
