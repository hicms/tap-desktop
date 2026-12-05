use crate::error::{ApiError, ApiResult};
use crate::extract::{Auth, Body, Token};
use crate::http::J;
use crate::jsish::{head_utf16, js_trim, nullish_string, utf16_len};
use crate::state::AppState;
use crate::users::{create_user, find_by_email, find_by_phone, get_user_row, UserRow};
use crate::util::{hash_password, now, random_bytes, req_string_max, verify_password, DAY_MS};
use axum::extract::State;
use regex::Regex;
use rusqlite::Connection;
use serde_json::{json, Value};
use std::sync::OnceLock;

const DEMO_CODE: &str = "000000";
const SESSION_DAYS: i64 = 30;

enum Account {
    Phone(String),
    Email(String),
}

fn is_phone(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^1[0-9]{10}$").expect("phone regex")).is_match(s)
}

fn is_email(s: &str) -> bool {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$").expect("email regex")).is_match(s)
}

fn parse_account(account: Option<&Value>, channel: &str) -> ApiResult<Account> {
    let a = nullish_string(account);
    let a = js_trim(&a);
    match channel {
        "sms" if is_phone(a) => Ok(Account::Phone(a.to_string())),
        "sms" => Err(ApiError::bad("请输入正确的 11 位手机号")),
        "email" if is_email(a) => Ok(Account::Email(a.to_lowercase())),
        "email" => Err(ApiError::bad("请输入正确的邮箱地址")),
        _ if is_phone(a) => Ok(Account::Phone(a.to_string())),
        _ if is_email(a) => Ok(Account::Email(a.to_lowercase())),
        _ => Err(ApiError::bad("请输入手机号或邮箱")),
    }
}

fn find_by_account(c: &Connection, acc: &Account) -> ApiResult<Option<UserRow>> {
    match acc {
        Account::Phone(p) => find_by_phone(c, p),
        Account::Email(e) => find_by_email(c, e),
    }
}

fn check_password_rule(pw: Option<&Value>) -> ApiResult<()> {
    match pw {
        Some(Value::String(s)) if (6..=64).contains(&utf16_len(s)) => Ok(()),
        _ => Err(ApiError::bad("密码长度需为 6-64 位")),
    }
}

fn open_session(c: &Connection, user_id: &str) -> ApiResult<String> {
    let token = hex::encode(random_bytes::<32>());
    c.execute(
        "INSERT INTO sessions(token,user_id,expires_at) VALUES(?,?,?)",
        rusqlite::params![token, user_id, now() + SESSION_DAYS * DAY_MS],
    )?;
    Ok(token)
}

async fn hash_blocking(password: String) -> ApiResult<(String, String)> {
    tokio::task::spawn_blocking(move || hash_password(&password)).await.map_err(|e| ApiError::internal(format!("hash task: {e}")))
}

async fn verify_blocking(password: String, user: &UserRow) -> ApiResult<bool> {
    let (salt, hash) = (user.pass_salt.clone(), user.pass_hash.clone());
    tokio::task::spawn_blocking(move || verify_password(&password, salt.as_deref(), hash.as_deref()))
        .await
        .map_err(|e| ApiError::internal(format!("verify task: {e}")))
}

pub async fn send_code(b: Body) -> ApiResult<J> {
    let channel = b.str("channel").unwrap_or("");
    if channel != "sms" && channel != "email" {
        return Err(ApiError::bad("不支持的验证方式"));
    }
    let acc = parse_account(b.get("target"), channel)?;
    let who = match &acc {
        Account::Phone(p) | Account::Email(p) => p,
    };
    println!("[auth] verification code for {who}: {DEMO_CODE}");
    Ok(J(json!({"ok": true, "hint": "演示环境验证码固定为 000000"})))
}

pub async fn login(State(st): State<AppState>, b: Body) -> ApiResult<J> {
    let channel = b.str("channel").unwrap_or("");
    if !["sms", "email", "password"].contains(&channel) {
        return Err(ApiError::bad("不支持的登录方式"));
    }
    let acc = parse_account(b.get("account"), channel)?;
    let code_ok = b.str("code") == Some(DEMO_CODE);
    let user_json = |u: &UserRow| u.to_json();
    if channel == "password" {
        let user = st.db.with(|c| find_by_account(c, &acc))?;
        let Some(user) = user else { return Err(ApiError::bad("账号不存在，请先使用验证码登录完成注册")) };
        if !user.has_password() {
            return Err(ApiError::bad("该账号尚未设置密码，请使用验证码登录，并在账户设置中设置密码"));
        }
        let ok = match b.str("password") {
            Some(p) => verify_blocking(p.to_string(), &user).await?,
            None => false,
        };
        if !ok {
            return Err(ApiError::bad("账号或密码错误"));
        }
        let token = st.db.with(|c| open_session(c, &user.id))?;
        return Ok(J(json!({"token": token, "user": user_json(&user)})));
    }
    let (token, user) = st.db.with_tx(|c| {
        let existing = find_by_account(c, &acc)?;
        if !code_ok {
            return Err(ApiError::bad("验证码错误或已失效"));
        }
        let user = match existing {
            Some(u) => u,
            None => match &acc {
                Account::Phone(p) => {
                    let tail: String = p.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
                    create_user(c, Some(p), None, &format!("用户{tail}"))?
                }
                Account::Email(e) => {
                    let local = e.split('@').next().unwrap_or("");
                    create_user(c, None, Some(e), head_utf16(local, 20))?
                }
            },
        };
        Ok((open_session(c, &user.id)?, user))
    })?;
    Ok(J(json!({"token": token, "user": user_json(&user)})))
}

pub async fn reset_password(State(st): State<AppState>, b: Body) -> ApiResult<J> {
    let acc = parse_account(b.get("account"), "password")?;
    if b.str("code") != Some(DEMO_CODE) {
        return Err(ApiError::bad("验证码错误或已失效"));
    }
    check_password_rule(b.get("password"))?;
    let user = st.db.with(|c| find_by_account(c, &acc))?.ok_or_else(|| ApiError::bad("该账号尚未注册"))?;
    let (salt, hash) = hash_blocking(b.str("password").unwrap_or("").to_string()).await?;
    st.db.with_tx(|c| {
        c.execute("UPDATE users SET pass_salt = ?, pass_hash = ? WHERE id = ?", rusqlite::params![salt, hash, user.id])?;
        c.execute("DELETE FROM sessions WHERE user_id = ?", [&user.id])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn logout(State(st): State<AppState>, Token(token): Token) -> ApiResult<J> {
    if let Some(t) = token.filter(|t| !t.is_empty()) {
        st.db.with(|c| {
            c.execute("DELETE FROM sessions WHERE token = ?", [&t])?;
            Ok(())
        })?;
    }
    Ok(J(json!({"ok": true})))
}

pub async fn me(Auth(user): Auth) -> ApiResult<J> {
    Ok(J(json!({"user": user.to_json()})))
}

pub async fn patch_me(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    let nickname = match b.get("nickname") {
        Some(v) => Some(req_string_max(Some(v), "昵称", 20)?),
        None => None,
    };
    let fresh = st.db.with_tx(|c| {
        if let Some(n) = &nickname {
            c.execute("UPDATE users SET nickname = ? WHERE id = ?", rusqlite::params![n, user.id])?;
        }
        get_user_row(c, &user.id)
    })?;
    let fresh = fresh.ok_or_else(ApiError::unauthorized_default)?;
    Ok(J(json!({"user": fresh.to_json()})))
}

pub async fn change_password(State(st): State<AppState>, Auth(user): Auth, b: Body) -> ApiResult<J> {
    if user.has_password() {
        let old = nullish_string(b.get("oldPassword"));
        if !verify_blocking(old, &user).await? {
            return Err(ApiError::bad("原密码不正确"));
        }
    }
    check_password_rule(b.get("password"))?;
    let (salt, hash) = hash_blocking(b.str("password").unwrap_or("").to_string()).await?;
    st.db.with(|c| {
        c.execute("UPDATE users SET pass_salt = ?, pass_hash = ? WHERE id = ?", rusqlite::params![salt, hash, user.id])?;
        Ok(())
    })?;
    Ok(J(json!({"ok": true})))
}

pub async fn delete_me(State(st): State<AppState>, Auth(user): Auth) -> ApiResult<J> {
    let projects = st.db.with_tx(|c| {
        let mut stmt = c.prepare("SELECT id FROM graphic_projects WHERE user_id = ?")?;
        let ids = stmt.query_map([&user.id], |r| r.get::<_, String>("id"))?.collect::<Result<Vec<_>, _>>()?;
        drop(stmt);
        c.execute("DELETE FROM users WHERE id = ?", [&user.id])?;
        Ok(ids)
    })?;
    for id in projects {
        let _ = std::fs::remove_dir_all(st.cfg.uploads_dir().join("graphics").join(id));
    }
    Ok(J(json!({"ok": true})))
}
