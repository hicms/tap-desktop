//! Helpers that reproduce JavaScript semantics the old Node backend relied on
//! (UTF-16 lengths, parseInt/Number coercion, String(), trim).

use serde_json::Value;

pub fn utf16_len(s: &str) -> usize {
    s.encode_utf16().count()
}

/// Splits `s` so the head holds at most `n` UTF-16 units, never cutting a surrogate pair.
pub fn split_utf16(s: &str, n: usize) -> (&str, &str) {
    let mut units = 0;
    for (i, ch) in s.char_indices() {
        let w = ch.len_utf16();
        if units + w > n {
            return (&s[..i], &s[i..]);
        }
        units += w;
    }
    (s, "")
}

/// JS `s.slice(0, n)`.
pub fn head_utf16(s: &str, n: usize) -> &str {
    split_utf16(s, n).0
}

pub fn is_js_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

/// JS `String.prototype.trim`.
pub fn js_trim(s: &str) -> &str {
    s.trim_matches(is_js_space)
}

/// JS `parseInt(s)` (radix 10 / 0x prefix); None means NaN.
pub fn parse_int(s: &str) -> Option<i64> {
    let t = s.trim_start_matches(is_js_space);
    let (neg, rest) = match t.strip_prefix('-') {
        Some(r) => (true, r),
        None => (false, t.strip_prefix('+').unwrap_or(t)),
    };
    let (radix, digits) = match rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X")) {
        Some(r) => (16, r),
        None => (10, rest),
    };
    let end = digits.find(|c: char| !c.is_digit(radix)).unwrap_or(digits.len());
    if end == 0 {
        return None;
    }
    let n = i64::from_str_radix(&digits[..end], radix).unwrap_or(i64::MAX);
    Some(if neg { -n } else { n })
}

/// JS `Number(v)`; None means NaN.
pub fn to_number(v: Option<&Value>) -> Option<f64> {
    match v {
        None => None,
        Some(Value::Null) => Some(0.0),
        Some(Value::Bool(b)) => Some(if *b { 1.0 } else { 0.0 }),
        Some(Value::Number(n)) => n.as_f64(),
        Some(Value::String(s)) => str_to_number(s),
        Some(Value::Array(a)) => match a.len() {
            0 => Some(0.0),
            1 => to_number(a.first()),
            _ => None,
        },
        Some(Value::Object(_)) => None,
    }
}

pub fn str_to_number(s: &str) -> Option<f64> {
    let t = js_trim(s);
    if t.is_empty() {
        return Some(0.0);
    }
    let lower = t.to_ascii_lowercase();
    for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if let Some(rest) = lower.strip_prefix(prefix) {
            return u64::from_str_radix(rest, radix).ok().map(|n| n as f64);
        }
    }
    match t {
        "Infinity" | "+Infinity" => return Some(f64::INFINITY),
        "-Infinity" => return Some(f64::NEG_INFINITY),
        _ => {}
    }
    if t.chars().any(|c| !(c.is_ascii_digit() || matches!(c, '+' | '-' | '.' | 'e' | 'E'))) {
        return None;
    }
    t.parse::<f64>().ok()
}

fn fmt_number(n: &serde_json::Number) -> String {
    if let Some(i) = n.as_i64() {
        return i.to_string();
    }
    if let Some(u) = n.as_u64() {
        return u.to_string();
    }
    let f = n.as_f64().unwrap_or(f64::NAN);
    if f.fract() == 0.0 && f.abs() < 1e21 {
        format!("{}", f as i128)
    } else {
        format!("{f}")
    }
}

/// JS `String(v)`; `None` stands for `undefined`.
pub fn js_string(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(Value::Null) => "null".into(),
        Some(Value::Bool(b)) => b.to_string(),
        Some(Value::Number(n)) => fmt_number(n),
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(a)) => a
            .iter()
            .map(|x| if x.is_null() { String::new() } else { js_string(Some(x)) })
            .collect::<Vec<_>>()
            .join(","),
        Some(Value::Object(_)) => "[object Object]".into(),
    }
}

/// JS truthiness of a value (`undefined` is `None`).
pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None | Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(true),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

/// `v ?? ''`-style string access for fields that must be strings to count.
pub fn as_str(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str)
}

/// `String(v ?? '')`.
pub fn nullish_string(v: Option<&Value>) -> String {
    match v {
        None | Some(Value::Null) => String::new(),
        v => js_string(v),
    }
}
