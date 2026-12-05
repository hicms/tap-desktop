use crate::db::Db;
use crate::error::ApiResult;
use crate::util::{new_id, now};
use rusqlite::{Connection, OptionalExtension, Row};
use serde_json::{json, Value};

/// Columns are read by name so databases created by older builds (extra columns, other order) keep working.
#[derive(Clone, Debug)]
pub struct UserRow {
    pub id: String,
    pub nickname: String,
    pub phone: Option<String>,
    pub email: Option<String>,
    pub pass_salt: Option<String>,
    pub pass_hash: Option<String>,
    pub created_at: i64,
}

impl UserRow {
    fn from_row(r: &Row<'_>) -> rusqlite::Result<Self> {
        Ok(Self {
            id: r.get("id")?,
            nickname: r.get("nickname")?,
            phone: r.get("phone")?,
            email: r.get("email")?,
            pass_salt: r.get("pass_salt")?,
            pass_hash: r.get("pass_hash")?,
            created_at: r.get("created_at")?,
        })
    }

    pub fn has_password(&self) -> bool {
        self.pass_hash.as_deref().is_some_and(|h| !h.is_empty())
    }

    pub fn to_json(&self) -> Value {
        json!({
            "id": self.id,
            "nickname": self.nickname,
            "account": self.phone.as_deref().or(self.email.as_deref()).unwrap_or(""),
            "email": self.email,
            "phone": self.phone,
            "hasPassword": self.has_password(),
            "createdAt": self.created_at,
        })
    }
}

pub fn get_user_row(c: &Connection, id: &str) -> ApiResult<Option<UserRow>> {
    Ok(c.query_row("SELECT * FROM users WHERE id = ?", [id], UserRow::from_row).optional()?)
}

pub fn find_by_phone(c: &Connection, phone: &str) -> ApiResult<Option<UserRow>> {
    Ok(c.query_row("SELECT * FROM users WHERE phone = ?", [phone], UserRow::from_row).optional()?)
}

pub fn find_by_email(c: &Connection, email: &str) -> ApiResult<Option<UserRow>> {
    Ok(c.query_row("SELECT * FROM users WHERE email = ?", [email], UserRow::from_row).optional()?)
}

pub fn create_user(c: &Connection, phone: Option<&str>, email: Option<&str>, nickname: &str) -> ApiResult<UserRow> {
    let id = new_id(8);
    c.execute(
        "INSERT INTO users(id,nickname,phone,email,created_at) VALUES(?,?,?,?,?)",
        rusqlite::params![id, nickname, phone, email, now()],
    )?;
    Ok(get_user_row(c, &id)?.expect("user just inserted"))
}

pub fn user_by_token(db: &Db, token: &str) -> ApiResult<Option<UserRow>> {
    if token.is_empty() {
        return Ok(None);
    }
    db.with(|c| {
        let s: Option<(String, i64)> = c
            .query_row("SELECT user_id, expires_at FROM sessions WHERE token = ?", [token], |r| Ok((r.get("user_id")?, r.get("expires_at")?)))
            .optional()?;
        let Some((user_id, expires_at)) = s else { return Ok(None) };
        if expires_at < now() {
            c.execute("DELETE FROM sessions WHERE token = ?", [token])?;
            return Ok(None);
        }
        get_user_row(c, &user_id)
    })
}
