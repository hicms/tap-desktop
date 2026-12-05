use crate::db::Db;
use crate::error::ApiResult;
use crate::jsish::{head_utf16, js_trim, truthy};
use crate::mt::{Mt, TranslateOpts};
use crate::routes::docs::DocRow;
use crate::routes::engines::resolve_engine_or_default;
use crate::routes::glossaries::resolve_glossary_entries;
use crate::routes::history::{remove_history_by_ref, save_history, NewHistory};
use crate::routes::styles::resolve_style_prompt;
use crate::util::now;
use futures_util::future::join_all;
use regex::Regex;
use rusqlite::{Connection, OptionalExtension};
use serde_json::Value;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

const PARALLEL: usize = 3;

fn md_prefix(line: &str) -> &str {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)*").expect("static regex"));
    re.find(line).map_or("", |m| m.as_str())
}

struct Queue {
    items: VecDeque<String>,
    running: bool,
}

struct Inner {
    db: Db,
    mt: Arc<Mt>,
    queue: Mutex<Queue>,
}

/// Translates queued documents one at a time, three paragraphs in parallel.
#[derive(Clone)]
pub struct DocWorker(Arc<Inner>);

#[derive(Clone, Copy)]
enum Touch<'a> {
    Processing,
    Done,
    Failed(&'a str),
    Progress(i64),
}

fn touch(c: &Connection, id: &str, t: Touch) -> ApiResult<()> {
    let at = now();
    match t {
        Touch::Processing => c.execute("UPDATE docs SET status = 'processing', error = NULL, updated_at = ? WHERE id = ?", rusqlite::params![at, id])?,
        Touch::Done => c.execute("UPDATE docs SET status = 'done', updated_at = ? WHERE id = ?", rusqlite::params![at, id])?,
        Touch::Failed(msg) => c.execute("UPDATE docs SET status = 'failed', error = ?, updated_at = ? WHERE id = ?", rusqlite::params![msg, at, id])?,
        Touch::Progress(n) => c.execute("UPDATE docs SET done = ?, updated_at = ? WHERE id = ?", rusqlite::params![n, at, id])?,
    };
    Ok(())
}

fn current_run(c: &Connection, id: &str) -> ApiResult<Option<i64>> {
    Ok(c.query_row("SELECT run FROM docs WHERE id = ?", [id], |r| r.get(0)).optional()?)
}

impl DocWorker {
    pub fn new(db: Db, mt: Arc<Mt>) -> Self {
        DocWorker(Arc::new(Inner { db, mt, queue: Mutex::new(Queue { items: VecDeque::new(), running: false }) }))
    }

    /// Must be called inside a tokio runtime.
    pub fn enqueue(&self, id: &str) {
        let start = {
            let mut q = self.0.queue.lock().unwrap_or_else(|e| e.into_inner());
            if !q.items.iter().any(|i| i == id) {
                q.items.push_back(id.to_string());
            }
            !std::mem::replace(&mut q.running, true)
        };
        if start {
            let me = self.clone();
            tokio::spawn(async move { me.pump().await });
        }
    }

    /// Picks up documents left queued or half-processed by a previous run.
    pub fn resume(&self) -> ApiResult<()> {
        let ids = self.0.db.with(|c| {
            c.execute("UPDATE docs SET status = 'queued' WHERE status = 'processing'", [])?;
            let mut stmt = c.prepare("SELECT id FROM docs WHERE status = 'queued' ORDER BY created_at")?;
            let ids = stmt.query_map([], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            Ok(ids)
        })?;
        for id in ids {
            self.enqueue(&id);
        }
        Ok(())
    }

    async fn pump(self) {
        loop {
            let id = {
                let mut q = self.0.queue.lock().unwrap_or_else(|e| e.into_inner());
                match q.items.pop_front() {
                    Some(id) => id,
                    None => {
                        q.running = false;
                        return;
                    }
                }
            };
            let me = self.clone();
            let job = id.clone();
            let outcome = tokio::spawn(async move { me.process(&job).await }).await;
            let failed = match outcome {
                Ok(Ok(())) => false,
                Ok(Err(e)) => {
                    eprintln!("[docs] unexpected failure {id} {}", e.message);
                    true
                }
                Err(e) => {
                    eprintln!("[docs] unexpected failure {id} {e}");
                    true
                }
            };
            if failed {
                let _ = self.0.db.with(|c| touch(c, &id, Touch::Failed("文档处理出错，请重试")));
            }
        }
    }

    async fn translate_paragraph(&self, doc: &DocRow, src: &str, meta: Option<&Value>, opts: &TranslateOpts) -> Result<String, crate::mt::MtError> {
        if truthy(meta.and_then(|m| m.get("skip"))) {
            return Ok(src.to_string());
        }
        if doc.ext != "md" {
            return self.0.mt.translate_text(src, opts).await;
        }
        // Markdown markers (#, >, -, 1.) are kept out of the model input and re-attached afterwards.
        let lines = join_all(src.split('\n').map(|line| async move {
            let prefix = md_prefix(line);
            let body = &line[prefix.len()..];
            if js_trim(body).is_empty() {
                Ok(line.to_string())
            } else {
                Ok::<_, crate::mt::MtError>(format!("{prefix}{}", self.0.mt.translate_text(body, opts).await?))
            }
        }))
        .await;
        Ok(lines.into_iter().collect::<Result<Vec<_>, _>>()?.join("\n"))
    }

    async fn process(&self, id: &str) -> ApiResult<()> {
        let db = &self.0.db;
        let Some(doc) = db.with(|c| {
            let doc = c.query_row("SELECT * FROM docs WHERE id = ?", [id], DocRow::from_row).optional()?;
            if doc.is_some() {
                touch(c, id, Touch::Processing)?;
            }
            Ok(doc)
        })?
        else {
            return Ok(());
        };
        let run = doc.run;
        let alive = |c: &Connection| -> ApiResult<bool> { Ok(current_run(c, id)? == Some(run)) };

        // A glossary or style deleted since upload: translate without it.
        let glossary = doc.glossary_id.clone().map(Value::String);
        let style = doc.style_id.clone().map(Value::String);
        let entries = resolve_glossary_entries(db, Some(&doc.user_id), glossary.as_ref()).unwrap_or_default();
        let style_prompt = resolve_style_prompt(db, Some(&doc.user_id), style.as_ref()).unwrap_or_default();
        // The engine was deleted or never set (older documents): the user's default one takes over.
        let engine = match resolve_engine_or_default(db, &doc.user_id, doc.engine_id.as_deref()) {
            Ok(engine) => engine,
            Err(e) => return db.with(|c| if alive(c)? { touch(c, id, Touch::Failed(&e.message)) } else { Ok(()) }),
        };
        let opts = TranslateOpts {
            engine,
            from: doc.from_lang.clone(),
            to: doc.to_lang.clone(),
            model: doc.model.clone(),
            style_prompt,
            entries: Arc::new(entries),
        };

        let pending: Vec<(i64, String, Option<Value>)> = db.with(|c| {
            let mut stmt = c.prepare("SELECT idx, src, meta FROM doc_paragraphs WHERE doc_id = ? AND ok = 0 ORDER BY idx")?;
            let rows = stmt
                .query_map([id], |r| {
                    let meta: Option<String> = r.get("meta")?;
                    Ok((r.get::<_, i64>("idx")?, r.get::<_, String>("src")?, meta.and_then(|m| serde_json::from_str(&m).ok())))
                })?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })?;

        let next = AtomicUsize::new(0);
        let failure: Mutex<Option<String>> = Mutex::new(None);
        let lane = || async {
            while failure.lock().unwrap_or_else(|e| e.into_inner()).is_none() {
                let i = next.fetch_add(1, Ordering::SeqCst);
                let Some((idx, src, meta)) = pending.get(i) else { return Ok(()) };
                if !db.with(|c| alive(c))? {
                    return Ok(());
                }
                match self.translate_paragraph(&doc, src, meta.as_ref(), &opts).await {
                    Ok(dst) => {
                        let written = db.with(|c| {
                            if !alive(c)? {
                                return Ok(false);
                            }
                            c.execute("UPDATE doc_paragraphs SET dst = ?, ok = 1 WHERE doc_id = ? AND idx = ?", rusqlite::params![dst, id, idx])?;
                            let done: i64 = c.query_row("SELECT COUNT(*) c FROM doc_paragraphs WHERE doc_id = ? AND ok = 1", [id], |r| r.get("c"))?;
                            touch(c, id, Touch::Progress(done))?;
                            Ok(true)
                        })?;
                        if !written {
                            return Ok(());
                        }
                    }
                    Err(e) => {
                        if let crate::mt::MtError::Engine { detail, .. } = &e {
                            eprintln!("[docs] {id} {} {detail}", e.message());
                        } else {
                            eprintln!("[docs] {id} {}", e.message());
                        }
                        let msg = e.message();
                        *failure.lock().unwrap_or_else(|e| e.into_inner()) = Some(if msg.is_empty() { "翻译失败".to_string() } else { msg });
                    }
                }
            }
            Ok::<(), crate::error::ApiError>(())
        };
        for r in join_all((0..PARALLEL).map(|_| lane())).await {
            r?;
        }

        let failure = failure.into_inner().unwrap_or_else(|e| e.into_inner());
        db.with(|c| {
            if !alive(c)? {
                return Ok(());
            }
            if let Some(msg) = failure {
                return touch(c, id, Touch::Failed(&msg));
            }
            touch(c, id, Touch::Done)?;
            let mut stmt = c.prepare("SELECT dst FROM doc_paragraphs WHERE doc_id = ? AND dst != '' ORDER BY idx LIMIT 3")?;
            let first = stmt.query_map([id], |r| r.get::<_, String>(0))?.collect::<Result<Vec<_>, _>>()?;
            remove_history_by_ref(c, id)?;
            let dst = first.join(" ");
            save_history(
                c,
                &doc.user_id,
                &NewHistory {
                    kind: if doc.kind == "web" { "web" } else { "doc" },
                    src: &doc.title,
                    dst: head_utf16(&dst, 200),
                    from: &doc.from_lang,
                    to: &doc.to_lang,
                    model: &doc.model,
                    ref_id: Some(id),
                },
            )?;
            Ok(())
        })
    }
}
