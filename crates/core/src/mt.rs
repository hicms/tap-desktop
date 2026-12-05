use crate::error::ApiError;
use crate::http::sse_frame;
use bytes::Bytes;
use crate::jsish::{is_js_space, js_trim, split_utf16, utf16_len};
use crate::lang::{detect_lang, is_chinese_code, is_non_latin, prompt_en, prompt_zh};
use crate::models::get_model;
use crate::routes::glossaries::Entry;
use futures_util::future::try_join_all;
use futures_util::StreamExt;
use regex::Regex;
use serde_json::{json, Value};
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tokio::sync::{mpsc, Semaphore};

const MAX_PARALLEL: usize = 4;
const TIMEOUT: Duration = Duration::from_secs(120);
const MAX_CHUNK: usize = 1000;

#[derive(Debug)]
pub enum MtError {
    Engine { message: String, detail: String, retryable: bool },
    /// The consumer of a streamed translation went away.
    Closed,
}

impl MtError {
    fn engine(message: impl Into<String>) -> Self {
        MtError::Engine { message: message.into(), detail: String::new(), retryable: false }
    }
    pub fn message(&self) -> String {
        match self {
            MtError::Engine { message, .. } => message.clone(),
            MtError::Closed => "连接已关闭".into(),
        }
    }
}

impl From<MtError> for ApiError {
    fn from(e: MtError) -> Self {
        match e {
            MtError::Engine { message, detail, .. } => ApiError::engine(message, Some(detail)),
            MtError::Closed => ApiError::internal("translation stream closed"),
        }
    }
}

/// An OpenAI-compatible chat endpoint a user configured in their account settings.
#[derive(Clone, Debug)]
pub struct Engine {
    pub id: String,
    pub base_url: String,
    pub model: String,
    pub api_key: String,
}

#[derive(Clone)]
pub struct TranslateOpts {
    pub engine: Arc<Engine>,
    pub from: String,
    pub to: String,
    /// Translation mode (a prompt preset, see `models.rs`), not the upstream model name.
    pub model: String,
    pub style_prompt: String,
    pub entries: Arc<Vec<Entry>>,
}

/// Receives the pieces of a streamed translation and remembers the full text.
pub struct StreamSink {
    tx: mpsc::Sender<Bytes>,
    out: String,
}

impl StreamSink {
    pub fn new(tx: mpsc::Sender<Bytes>) -> Self {
        Self { tx, out: String::new() }
    }
    async fn emit(&mut self, s: &str) -> Result<(), MtError> {
        if s.is_empty() {
            return Ok(());
        }
        self.out.push_str(s);
        self.tx.send(sse_frame(&json!({"delta": s}))).await.map_err(|_| MtError::Closed)
    }
}

/// Drops leading whitespace of the first piece and holds back trailing whitespace until more text follows.
#[derive(Default)]
struct TrimEmitter {
    started: bool,
    pending: String,
}

impl TrimEmitter {
    async fn push(&mut self, d: &str, sink: &mut StreamSink) -> Result<(), MtError> {
        let mut d = d;
        if !self.started {
            d = d.trim_start_matches(is_js_space);
            if d.is_empty() {
                return Ok(());
            }
            self.started = true;
        }
        let body = d.trim_end_matches(is_js_space);
        let ws = &d[body.len()..];
        if !body.is_empty() {
            let piece = format!("{}{}", self.pending, body);
            self.pending = ws.to_string();
            sink.emit(&piece).await
        } else {
            self.pending.push_str(ws);
            Ok(())
        }
    }
}

struct Streaming<'a> {
    trim: TrimEmitter,
    sink: &'a mut StreamSink,
}

pub struct Mt {
    client: reqwest::Client,
    permits: Arc<Semaphore>,
}

impl Default for Mt {
    fn default() -> Self {
        Self::new()
    }
}

impl Mt {
    pub fn new() -> Mt {
        let client = reqwest::Client::builder().no_proxy().build().expect("http client");
        Mt { client, permits: Arc::new(Semaphore::new(MAX_PARALLEL)) }
    }

    async fn attempt(&self, engine: &Engine, messages: &Value, stream: Option<&mut Streaming<'_>>, emitted: &mut bool) -> Result<String, MtError> {
        if engine.base_url.is_empty() || engine.model.is_empty() {
            return Err(MtError::engine("翻译引擎配置不完整，请在账号设置中检查"));
        }
        match tokio::time::timeout(TIMEOUT, self.attempt_inner(engine, messages, stream, emitted)).await {
            Ok(r) => r,
            Err(_) => Err(MtError::engine("翻译超时，请稍后重试")),
        }
    }

    async fn attempt_inner(&self, engine: &Engine, messages: &Value, stream: Option<&mut Streaming<'_>>, emitted: &mut bool) -> Result<String, MtError> {
        let body = json!({"model": engine.model, "messages": messages, "temperature": 0, "stream": stream.is_some()});
        let net_err = |detail: String| MtError::Engine { message: "无法连接翻译服务，请稍后重试".into(), detail, retryable: true };
        let mut req = self
            .client
            .post(format!("{}/chat/completions", engine.base_url))
            .header("content-type", "application/json")
            .body(serde_json::to_vec(&body).unwrap_or_default());
        // Local servers (Ollama, LM Studio) run without a key and some reject an empty bearer token.
        if !engine.api_key.is_empty() {
            req = req.header("authorization", format!("Bearer {}", engine.api_key));
        }
        let res = req.send().await.map_err(|e| net_err(e.to_string()))?;
        let status = res.status();
        if !status.is_success() {
            let text = res.text().await.unwrap_or_default();
            let detail: String = text.chars().take(300).collect();
            return Err(MtError::Engine {
                message: format!("翻译服务返回错误 ({})", status.as_u16()),
                detail,
                retryable: status.as_u16() >= 500,
            });
        }
        let Some(stream) = stream else {
            let bytes = res.bytes().await.map_err(|e| net_err(e.to_string()))?;
            let j: Value = serde_json::from_slice(&bytes).map_err(|e| net_err(e.to_string()))?;
            return Ok(match j.pointer("/choices/0/message/content") {
                None | Some(Value::Null) => String::new(),
                Some(v) => crate::jsish::js_string(Some(v)),
            });
        };
        let mut full = String::new();
        let mut buf: Vec<u8> = Vec::new();
        let mut chunks = res.bytes_stream();
        while let Some(chunk) = chunks.next().await {
            buf.extend_from_slice(&chunk.map_err(|e| net_err(e.to_string()))?);
            while let Some(i) = buf.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buf.drain(..=i).collect();
                handle_line(&String::from_utf8_lossy(&line), &mut full, stream, emitted).await?;
            }
        }
        handle_line(&String::from_utf8_lossy(&buf), &mut full, stream, emitted).await?;
        Ok(full)
    }

    /// One upstream call: concurrency-limited, retried once on 5xx/network failures.
    async fn call_upstream(&self, engine: &Engine, messages: &Value, mut stream: Option<&mut Streaming<'_>>) -> Result<String, MtError> {
        let mut last = None;
        for i in 0..2 {
            let permit = self.permits.clone().acquire_owned().await.map_err(|_| MtError::engine("翻译服务不可用"))?;
            let mut emitted = false;
            let result = self.attempt(engine, messages, stream.as_deref_mut(), &mut emitted).await;
            drop(permit);
            match result {
                Ok(v) => return Ok(v),
                Err(e) => {
                    let retry = matches!(&e, MtError::Engine { retryable: true, .. }) && !emitted;
                    if !retry {
                        return Err(e);
                    }
                    last = Some(e);
                }
            }
            if i == 0 {
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        }
        Err(last.unwrap_or_else(|| MtError::engine("翻译失败")))
    }

    async fn translate_chunk(&self, chunk: &str, o: &TranslateOpts, stream: Option<&mut Streaming<'_>>) -> Result<String, MtError> {
        let entries = pick_glossary(&o.entries, chunk, 30);
        let messages = build_messages(chunk, o, &entries);
        let raw = self.call_upstream(&o.engine, &messages, stream).await?;
        let out = js_trim(&raw).to_string();
        if out.is_empty() {
            return Err(MtError::engine("翻译服务返回了空结果，请重试"));
        }
        Ok(out)
    }

    /// Translates multi-line text; blank lines and symbol-only lines are kept as is.
    /// A failing piece cancels all the others (they are dropped).
    pub async fn translate_text(&self, text: &str, o: &TranslateOpts) -> Result<String, MtError> {
        let lines = prepare(text, o);
        let sep = if no_space_target(&o.to) { "" } else { " " };
        let out = try_join_all(lines.iter().map(|l| async move {
            match l {
                Line::Pass(raw) => Ok::<String, MtError>(raw.clone()),
                Line::Mt { lead, chunks } => {
                    let parts = try_join_all(chunks.iter().map(|c| self.translate_chunk(c, o, None))).await?;
                    Ok(format!("{lead}{}", parts.join(sep)))
                }
            }
        }))
        .await?;
        Ok(out.join("\n"))
    }

    /// Streams the translation line by line (sequentially) into the sink and returns the full text.
    pub async fn translate_text_stream(&self, text: &str, o: &TranslateOpts, sink: &mut StreamSink) -> Result<String, MtError> {
        let lines = prepare(text, o);
        let sep = if no_space_target(&o.to) { "" } else { " " };
        for (i, l) in lines.iter().enumerate() {
            if i > 0 {
                sink.emit("\n").await?;
            }
            match l {
                Line::Pass(raw) => sink.emit(raw).await?,
                Line::Mt { lead, chunks } => {
                    sink.emit(lead).await?;
                    for (j, c) in chunks.iter().enumerate() {
                        if j > 0 {
                            sink.emit(sep).await?;
                        }
                        let mut s = Streaming { trim: TrimEmitter::default(), sink: &mut *sink };
                        self.translate_chunk(c, o, Some(&mut s)).await?;
                    }
                }
            }
        }
        Ok(std::mem::take(&mut sink.out))
    }
}

async fn handle_line(line: &str, full: &mut String, stream: &mut Streaming<'_>, emitted: &mut bool) -> Result<(), MtError> {
    let line = js_trim(line);
    let Some(payload) = line.strip_prefix("data:") else { return Ok(()) };
    let payload = js_trim(payload);
    if payload.is_empty() || payload == "[DONE]" {
        return Ok(());
    }
    let Ok(j) = serde_json::from_str::<Value>(payload) else { return Ok(()) };
    if let Some(Value::String(d)) = j.pointer("/choices/0/delta/content") {
        if !d.is_empty() {
            *emitted = true;
            full.push_str(d);
            stream.trim.push(d, stream.sink).await?;
        }
    }
    Ok(())
}

fn no_space_target(to: &str) -> bool {
    matches!(to, "zh" | "zh-Hant" | "yue" | "ja")
}

fn re(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).expect("static regex"))
}

/// Glossary entries whose source term occurs in `text`; ASCII terms must match whole words. Longest first.
pub fn pick_glossary<'a>(entries: &'a [Entry], text: &str, max: usize) -> Vec<&'a Entry> {
    static WORDY: OnceLock<Regex> = OnceLock::new();
    if entries.is_empty() {
        return vec![];
    }
    let lower = text.to_lowercase();
    let mut hits: Vec<&Entry> = Vec::new();
    for e in entries {
        let key = e.src.to_lowercase();
        let Some(mut idx) = lower.find(&key) else { continue };
        if re(&WORDY, r"^[a-z0-9][a-z0-9 .'-]*$").is_match(&key) {
            let mut ok = false;
            loop {
                let before = lower[..idx].chars().next_back();
                let after = lower[idx + key.len()..].chars().next();
                let alnum = |c: Option<char>| c.is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit());
                if !alnum(before) && !alnum(after) {
                    ok = true;
                    break;
                }
                match lower[idx + 1..].find(&key) {
                    Some(n) => idx = idx + 1 + n,
                    None => break,
                }
            }
            if !ok {
                continue;
            }
        }
        hits.push(e);
    }
    hits.sort_by_key(|e| std::cmp::Reverse(utf16_len(&e.src)));
    hits.truncate(max);
    hits
}

pub fn build_messages(text: &str, o: &TranslateOpts, entries: &[&Entry]) -> Value {
    let from_code = if o.from == "auto" || o.from.is_empty() { detect_lang(text) } else { o.from.clone() };
    let zh_involved = is_chinese_code(&from_code) || is_chinese_code(&o.to);
    let instruction = if zh_involved {
        format!("把下面的文本翻译成{}，不要额外解释。\n\n{}", prompt_zh(&o.to), text)
    } else {
        format!("Translate the following segment into {}, without additional explanation.\n\n{}", prompt_en(&o.to), text)
    };
    let glossary = if entries.is_empty() {
        String::new()
    } else {
        let lines: Vec<String> = entries.iter().map(|e| format!("{} 翻译成 {}", e.src, e.dst)).collect();
        format!("参考下面的翻译：\n{}\n\n", lines.join("\n"))
    };
    let hint = get_model(&o.model).map(|m| m.hint).unwrap_or("");
    let style = if o.style_prompt.is_empty() { String::new() } else { format!("翻译风格要求：{}", o.style_prompt) };
    let system = [hint, style.as_str()].iter().filter(|s| !s.is_empty()).copied().collect::<Vec<_>>().join("\n");
    let mut messages = Vec::new();
    if !system.is_empty() {
        messages.push(json!({"role": "system", "content": system}));
    }
    messages.push(json!({"role": "user", "content": format!("{glossary}{instruction}")}));
    Value::Array(messages)
}

enum Line {
    Pass(String),
    Mt { lead: String, chunks: Vec<String> },
}

fn prepare(text: &str, o: &TranslateOpts) -> Vec<Line> {
    static CRLF: OnceLock<Regex> = OnceLock::new();
    static LETTER: OnceLock<Regex> = OnceLock::new();
    let normalized = re(&CRLF, r"\r\n?").replace_all(text, "\n").into_owned();
    normalized
        .split('\n')
        .map(|raw| {
            let body = js_trim(raw);
            let lead: String = raw.chars().take_while(|c| matches!(c, ' ' | '\t' | '\u{3000}')).collect();
            if body.is_empty() || !re(&LETTER, r"\p{L}").is_match(body) || o.from == o.to {
                return Line::Pass(raw.to_string());
            }
            if o.from == "auto" || o.from.is_empty() {
                let d = detect_lang(body);
                if d == o.to && is_non_latin(&d) {
                    return Line::Pass(raw.to_string());
                }
            }
            Line::Mt { lead, chunks: split_long(body, MAX_CHUNK) }
        })
        .collect()
}

pub fn split_long(line: &str, max: usize) -> Vec<String> {
    static SENTENCE: OnceLock<Regex> = OnceLock::new();
    if utf16_len(line) <= max {
        return vec![line.to_string()];
    }
    let re = re(&SENTENCE, r#"[^。！？.!?；;]+[。！？.!?；;]*["”’)」』]*\s*"#);
    let mut sentences: Vec<&str> = re.find_iter(line).map(|m| m.as_str()).collect();
    if sentences.is_empty() {
        sentences.push(line);
    }
    let mut chunks: Vec<String> = Vec::new();
    let mut cur = String::new();
    let push = |cur: &mut String, chunks: &mut Vec<String>| {
        if !js_trim(cur).is_empty() {
            chunks.push(js_trim(cur).to_string());
        }
        cur.clear();
    };
    for mut s in sentences {
        while utf16_len(s) > max {
            push(&mut cur, &mut chunks);
            let (head, rest) = split_utf16(s, max);
            chunks.push(head.to_string());
            s = rest;
        }
        if utf16_len(&cur) + utf16_len(s) > max {
            push(&mut cur, &mut chunks);
        }
        cur.push_str(s);
    }
    push(&mut cur, &mut chunks);
    chunks
}
