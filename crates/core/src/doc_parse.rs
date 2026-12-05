use crate::config::Config;
use crate::error::{ApiError, ApiResult};
use crate::jsish::{head_utf16, js_trim, utf16_len};
use ego_tree::{NodeId, NodeRef};
use regex::Regex;
use scraper::{ElementRef, Html, Node, Selector};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};

pub const MAX_PARAGRAPHS: usize = 2000;
pub const MAX_PDF_PAGES: usize = 300;
pub const UPLOAD_EXTS: &[&str] = &["txt", "md", "srt", "vtt", "html", "htm", "docx", "pdf"];

#[derive(Debug, Clone)]
pub struct Para {
    pub src: String,
    pub meta: Option<Value>,
}

impl Para {
    fn plain(src: impl Into<String>) -> Self {
        Para { src: src.into(), meta: None }
    }
}

pub struct Parsed {
    pub title: Option<String>,
    pub paragraphs: Vec<Para>,
}

fn rx(cell: &'static OnceLock<Regex>, pat: &str) -> &'static Regex {
    cell.get_or_init(|| Regex::new(pat).expect("static regex"))
}

fn normalize(s: &str) -> String {
    static CRLF: OnceLock<Regex> = OnceLock::new();
    let s = s.strip_prefix('\u{feff}').unwrap_or(s);
    rx(&CRLF, r"\r\n?").replace_all(s, "\n").into_owned()
}

fn squash(s: &str) -> String {
    static SPACES: OnceLock<Regex> = OnceLock::new();
    static NEWLINES: OnceLock<Regex> = OnceLock::new();
    let a = rx(&SPACES, r"[ \t\u{a0}\u{3000}]+").replace_all(s, " ");
    let b = rx(&NEWLINES, r"\s*\n\s*").replace_all(&a, "\n");
    js_trim(&b).to_string()
}

/// BOM, then the declared charset, then strict UTF-8, then GBK.
pub fn decode_text(buf: &[u8], content_type: &str) -> String {
    static CT_CHARSET: OnceLock<Regex> = OnceLock::new();
    static META_CHARSET: OnceLock<Regex> = OnceLock::new();
    let head: String = buf.iter().take(4096).map(|b| *b as char).collect();
    let declared = rx(&CT_CHARSET, r"(?i)charset=([\w-]+)")
        .captures(content_type)
        .or_else(|| rx(&META_CHARSET, r#"(?i)<meta[^>]+charset=["']?([\w-]+)"#).captures(&head))
        .map(|c| c[1].to_string());
    if buf.starts_with(&[0xff, 0xfe]) {
        return encoding_rs::UTF_16LE.decode_without_bom_handling(&buf[2..]).0.into_owned();
    }
    if buf.starts_with(&[0xfe, 0xff]) {
        return encoding_rs::UTF_16BE.decode_without_bom_handling(&buf[2..]).0.into_owned();
    }
    for label in [declared.as_deref(), Some("utf-8")].into_iter().flatten() {
        let Some(enc) = encoding_rs::Encoding::for_label(label.as_bytes()) else { continue };
        if label == "utf-8" {
            let body = buf.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(buf);
            if let Ok(s) = std::str::from_utf8(body) {
                return s.to_string();
            }
            continue;
        }
        return enc.decode_with_bom_removal(buf).0.into_owned();
    }
    encoding_rs::GBK.decode_without_bom_handling(buf).0.into_owned()
}

pub fn parse_plain(text: &str, markdown: bool) -> Vec<Para> {
    static FENCE: OnceLock<Regex> = OnceLock::new();
    let normalized = normalize(text);
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut out = Vec::new();
    let mut cur: Vec<&str> = Vec::new();
    let flush = |cur: &mut Vec<&str>, out: &mut Vec<Para>| {
        let s = cur.join("\n");
        if !js_trim(&s).is_empty() {
            out.push(Para::plain(js_trim(&s)));
        }
        cur.clear();
    };
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        if markdown && rx(&FENCE, r"^\s*(```|~~~)").is_match(line) {
            flush(&mut cur, &mut out);
            let fence: String = js_trim(line).chars().take(3).collect();
            let mut block = vec![line];
            i += 1;
            while i < lines.len() {
                block.push(lines[i]);
                if js_trim(lines[i]).starts_with(&fence) {
                    break;
                }
                i += 1;
            }
            out.push(Para { src: block.join("\n"), meta: Some(json!({"skip": true})) });
        } else if js_trim(line).is_empty() {
            flush(&mut cur, &mut out);
        } else {
            cur.push(line);
        }
        i += 1;
    }
    flush(&mut cur, &mut out);
    out
}

pub fn parse_subtitle(text: &str) -> Vec<Para> {
    static BLANKS: OnceLock<Regex> = OnceLock::new();
    static DIGITS: OnceLock<Regex> = OnceLock::new();
    let normalized = normalize(text);
    let mut out = Vec::new();
    for block in rx(&BLANKS, r"\n{2,}").split(&normalized) {
        let lines: Vec<&str> = block.split('\n').collect();
        let Some(ti) = lines.iter().position(|l| l.contains("-->")) else { continue };
        let body = lines[ti + 1..].join("\n");
        let body = js_trim(&body);
        if body.is_empty() {
            continue;
        }
        let mut meta = json!({"time": js_trim(lines[ti])});
        let first = js_trim(lines[0]);
        if ti > 0 && !first.is_empty() && !rx(&DIGITS, r"^\d+$").is_match(first) {
            meta["id"] = json!(first);
        }
        out.push(Para { src: body.to_string(), meta: Some(meta) });
    }
    out
}

const BLOCKS: &str = "p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote,figcaption,dt,dd,pre,summary,caption";
const NOISE: &str = "script,style,noscript,template,svg,iframe,form,nav,footer,aside,header,button,select,dialog,[role=navigation],[role=banner],[role=contentinfo],[aria-hidden=true],.nav,.navbar,.menu,.sidebar,.footer,.comments,.advert,.ads";

fn sel(s: &str) -> Selector {
    Selector::parse(s).expect("static selector")
}

/// Elements the old cheerio code had `.remove()`d; everything below them is ignored.
struct Dom {
    html: Html,
    removed: HashSet<NodeId>,
}

impl Dom {
    fn new(html: &str) -> Dom {
        Dom { html: Html::parse_document(html), removed: HashSet::new() }
    }

    fn in_removed(&self, node: NodeRef<'_, Node>) -> bool {
        self.removed.contains(&node.id()) || node.ancestors().any(|a| self.removed.contains(&a.id()))
    }

    fn select(&self, css: &str) -> Vec<ElementRef<'_>> {
        self.html.select(&sel(css)).filter(|e| !self.in_removed(**e)).collect()
    }

    fn first(&self, css: &str) -> Option<ElementRef<'_>> {
        self.select(css).into_iter().next()
    }

    fn remove_all(&mut self, css: &str) {
        let ids: Vec<NodeId> = self.html.select(&sel(css)).map(|e| e.id()).collect();
        self.removed.extend(ids);
    }

    /// All text below `el`, without removed nodes.
    fn full_text(&self, el: ElementRef<'_>) -> String {
        let mut out = String::new();
        self.collect_text(*el, &mut out, None);
        out
    }

    /// Text of a block: nested blocks are left out, `<br>` becomes a newline.
    fn block_text(&self, el: ElementRef<'_>, blocks: &Selector) -> String {
        let mut out = String::new();
        self.collect_text(*el, &mut out, Some(blocks));
        out
    }

    fn collect_text(&self, node: NodeRef<'_, Node>, out: &mut String, blocks: Option<&Selector>) {
        for child in node.children() {
            if self.removed.contains(&child.id()) {
                continue;
            }
            match child.value() {
                Node::Text(t) => out.push_str(t),
                Node::Element(e) => {
                    let el = ElementRef::wrap(child).expect("element node");
                    if let Some(b) = blocks {
                        if b.matches(&el) {
                            continue;
                        }
                        if e.name() == "br" {
                            out.push('\n');
                            continue;
                        }
                    }
                    self.collect_text(child, out, blocks);
                }
                _ => {}
            }
        }
    }

    fn extract_blocks(&self, root: ElementRef<'_>) -> Vec<Para> {
        static WORD: OnceLock<Regex> = OnceLock::new();
        let blocks = sel(BLOCKS);
        let mut found: Vec<ElementRef<'_>> = Vec::new();
        self.walk_blocks(*root, &blocks, &mut found);
        found
            .into_iter()
            .filter_map(|el| {
                let s = squash(&self.block_text(el, &blocks));
                (!s.is_empty() && rx(&WORD, r"[\p{L}\p{N}]").is_match(&s)).then(|| Para::plain(s))
            })
            .collect()
    }

    fn walk_blocks<'a>(&self, node: NodeRef<'a, Node>, blocks: &Selector, out: &mut Vec<ElementRef<'a>>) {
        for child in node.children() {
            if self.removed.contains(&child.id()) {
                continue;
            }
            if let Some(el) = ElementRef::wrap(child) {
                if blocks.matches(&el) {
                    out.push(el);
                }
                self.walk_blocks(child, blocks, out);
            }
        }
    }
}

pub fn parse_html(html: &str) -> Parsed {
    let mut dom = Dom::new(html);
    let title = dom.first("title").map(|t| squash(&dom.full_text(t))).unwrap_or_default();
    dom.remove_all("script,style,noscript,template,svg,iframe,head");
    let root = dom.first("body").unwrap_or_else(|| dom.html.root_element());
    Parsed { title: Some(title), paragraphs: dom.extract_blocks(root) }
}

pub fn parse_web_page(html: &str, fallback_title: &str) -> Parsed {
    let mut dom = Dom::new(html);
    let noise = sel(NOISE);
    let inner = sel("article, main");
    let candidates: Vec<NodeId> = dom
        .html
        .select(&noise)
        .filter(|el| {
            let name = el.value().name();
            if ["body", "html", "main", "article"].contains(&name) {
                return false;
            }
            if el.select(&inner).next().is_some() {
                return false;
            }
            if name == "header" && el.ancestors().filter_map(ElementRef::wrap).any(|a| inner.matches(&a)) {
                return false;
            }
            true
        })
        .map(|e| e.id())
        .collect();
    dom.removed.extend(candidates);

    let og = dom
        .html
        .select(&sel(r#"meta[property="og:title"]"#))
        .find(|e| !dom.in_removed(**e))
        .and_then(|e| e.value().attr("content").map(squash))
        .unwrap_or_default();
    let title = [og, dom.first("title").map(|t| squash(&dom.full_text(t))).unwrap_or_default(), dom.first("h1").map(|t| squash(&dom.full_text(t))).unwrap_or_default()]
        .into_iter()
        .find(|s| !s.is_empty())
        .unwrap_or_else(|| fallback_title.to_string());

    let text_len = |el: ElementRef<'_>| utf16_len(js_trim(&dom.full_text(el)));
    let mut articles = dom.select("article");
    articles.sort_by_key(|a| std::cmp::Reverse(text_len(*a)));
    let root = if let Some(a) = articles.first().filter(|a| text_len(**a) > 200) {
        Some(*a)
    } else if let Some(m) = dom.first("main").filter(|m| text_len(*m) > 200) {
        Some(m)
    } else {
        dom.first("[role=main]").filter(|m| text_len(*m) > 200)
    };
    let root = root.or_else(|| dom.first("body")).unwrap_or_else(|| dom.html.root_element());
    Parsed { title: Some(title), paragraphs: dom.extract_blocks(root) }
}

fn xml_decode(s: &str) -> String {
    static HEX: OnceLock<Regex> = OnceLock::new();
    static DEC: OnceLock<Regex> = OnceLock::new();
    let a = rx(&HEX, r"(?i)&#x([0-9a-f]+);").replace_all(s, |c: &regex::Captures| {
        u32::from_str_radix(&c[1], 16).ok().and_then(char::from_u32).map(String::from).unwrap_or_else(|| c[0].to_string())
    });
    let b = rx(&DEC, r"&#(\d+);").replace_all(&a, |c: &regex::Captures| {
        c[1].parse::<u32>().ok().and_then(char::from_u32).map(String::from).unwrap_or_else(|| c[0].to_string())
    });
    b.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

pub fn parse_docx(buf: &[u8]) -> ApiResult<Vec<Para>> {
    static PARA: OnceLock<Regex> = OnceLock::new();
    static RUN: OnceLock<Regex> = OnceLock::new();
    let mut zip = zip::ZipArchive::new(std::io::Cursor::new(buf)).map_err(|_| ApiError::bad("无法读取该 Word 文档，文件可能已损坏"))?;
    let xml = {
        let file = zip.by_name("word/document.xml").map_err(|_| ApiError::bad("无法读取该 Word 文档（缺少 document.xml）"))?;
        let mut raw = Vec::new();
        file.take(200 * 1024 * 1024).read_to_end(&mut raw).map_err(|_| ApiError::bad("无法读取该 Word 文档，文件可能已损坏"))?;
        String::from_utf8_lossy(&raw).into_owned()
    };
    let mut out = Vec::new();
    for m in rx(&PARA, r"(?s)<w:p[ >].*?</w:p>").find_iter(&xml) {
        let mut s = String::new();
        for t in rx(&RUN, r"(?s)<w:t(?:\s[^>]*)?>(.*?)</w:t>|<w:tab\s*/>|<w:br\s*/>").captures_iter(m.as_str()) {
            let whole = &t[0];
            if whole.starts_with("<w:tab") {
                s.push('\t');
            } else if whole.starts_with("<w:br") {
                s.push('\n');
            } else {
                s.push_str(&xml_decode(&t[1]));
            }
        }
        let s = js_trim(&s);
        if !s.is_empty() {
            out.push(Para::plain(s));
        }
    }
    Ok(out)
}

fn is_cjk(c: char) -> bool {
    matches!(c, '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '\u{ac00}'..='\u{d7af}')
}

fn join_lines(prev: &str, next: &str) -> String {
    let hyphenated = prev.ends_with('-') && prev.chars().rev().nth(1).is_some_and(|c| c.is_ascii_alphabetic());
    if hyphenated && next.chars().next().is_some_and(|c| c.is_ascii_lowercase()) {
        return format!("{}{}", &prev[..prev.len() - 1], next);
    }
    if prev.chars().next_back().is_some_and(is_cjk) || next.chars().next().is_some_and(is_cjk) {
        return format!("{prev}{next}");
    }
    format!("{prev} {next}")
}

fn missing_pdfium() -> ApiError {
    ApiError::new(500, "internal_error", "PDF 解析组件缺失，无法处理 PDF 文件")
}

fn pdfium_candidates(cfg: &Config) -> Vec<PathBuf> {
    use pdfium_render::prelude::Pdfium;
    let lib = |dir: PathBuf| if dir.is_file() { dir } else { Pdfium::pdfium_platform_library_name_at_path(&dir) };
    if let Some(p) = &cfg.pdfium_lib_path {
        return vec![lib(p.clone())];
    }
    let mut v = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|e| e.parent().map(|p| p.to_path_buf())) {
        v.push(lib(dir));
    }
    v.push(lib(PathBuf::from("vendor").join("pdfium").join("bin")));
    v
}

/// pdfium keeps process-wide state, so only one document is parsed at a time.
static PDFIUM_LOCK: Mutex<()> = Mutex::new(());
static PDFIUM_READY: AtomicBool = AtomicBool::new(false);

pub fn pdf_page_lines(cfg: &Config, buf: &[u8]) -> ApiResult<Vec<Vec<String>>> {
    use pdfium_render::prelude::*;
    static NEWLINE: OnceLock<Regex> = OnceLock::new();
    let _guard = PDFIUM_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    // The library binds once per process; later calls reuse that binding.
    let pdfium = if PDFIUM_READY.load(Ordering::SeqCst) {
        Pdfium::default()
    } else {
        let bindings = pdfium_candidates(cfg).into_iter().find_map(|p| Pdfium::bind_to_library(p).ok()).ok_or_else(missing_pdfium)?;
        let pdfium = Pdfium::new(bindings);
        PDFIUM_READY.store(true, Ordering::SeqCst);
        pdfium
    };
    let doc = pdfium
        .load_pdf_from_byte_slice(buf, None)
        .map_err(|_| ApiError::bad("无法读取该 PDF，文件可能已损坏或已加密"))?;
    let mut pages = Vec::new();
    for page in doc.pages().iter().take(MAX_PDF_PAGES) {
        let text = page.text().map(|t| t.all()).unwrap_or_default();
        pages.push(rx(&NEWLINE, r"\r\n|\r|\n").split(&text).map(|l| js_trim(l).to_string()).collect());
    }
    Ok(pages)
}

/// Turns per-page text lines into paragraphs (hard-wrapped lines are re-joined, lists and headings split).
pub fn pdf_paragraphs(pages: Vec<Vec<String>>) -> ApiResult<Vec<Para>> {
    static BULLET: OnceLock<Regex> = OnceLock::new();
    static END: OnceLock<Regex> = OnceLock::new();
    let bullet = rx(&BULLET, r"^([•·▪●○]|[-–*]\s|\d+[.)]\s|[A-Z][A-Z\s]{6,}$)");
    let end = rx(&END, r#"[.!?。！？:："”)）]$"#);
    let mut paragraphs: Vec<Para> = Vec::new();
    let mut cur = String::new();
    let flush = |cur: &mut String, paragraphs: &mut Vec<Para>| {
        if !js_trim(cur).is_empty() {
            paragraphs.push(Para::plain(js_trim(cur)));
        }
        cur.clear();
    };
    for lines in pages {
        let max_len = lines.iter().map(|l| utf16_len(l)).max().unwrap_or(1).max(1);
        for l in &lines {
            if l.is_empty() {
                flush(&mut cur, &mut paragraphs);
                continue;
            }
            if !cur.is_empty() && bullet.is_match(l) {
                flush(&mut cur, &mut paragraphs);
            }
            cur = if cur.is_empty() { l.clone() } else { join_lines(&cur, l) };
            let short = (utf16_len(l) as f64) < max_len as f64 * 0.7;
            if short && end.is_match(l) {
                flush(&mut cur, &mut paragraphs);
            }
        }
        if !cur.ends_with([',', '，', ';', '；', '-']) {
            flush(&mut cur, &mut paragraphs);
        }
        if paragraphs.len() > MAX_PARAGRAPHS {
            break;
        }
    }
    flush(&mut cur, &mut paragraphs);
    if paragraphs.is_empty() {
        return Err(ApiError::bad("未能从该 PDF 中提取到文字（可能是扫描件，请改用图片翻译）"));
    }
    Ok(paragraphs)
}

pub fn parse_pdf(cfg: &Config, buf: &[u8]) -> ApiResult<Vec<Para>> {
    pdf_paragraphs(pdf_page_lines(cfg, buf)?)
}

pub fn ext_allowed(ext: &str) -> bool {
    UPLOAD_EXTS.contains(&ext)
}

pub fn parse_upload(cfg: &Config, buf: &[u8], ext: &str) -> ApiResult<Parsed> {
    let only = |paragraphs| Parsed { title: None, paragraphs };
    Ok(match ext {
        "txt" => only(parse_plain(&decode_text(buf, ""), false)),
        "md" => only(parse_plain(&decode_text(buf, ""), true)),
        "srt" | "vtt" => only(parse_subtitle(&decode_text(buf, ""))),
        "html" | "htm" => parse_html(&decode_text(buf, "")),
        "docx" => only(parse_docx(buf)?),
        "pdf" => only(parse_pdf(cfg, buf)?),
        _ => return Err(ApiError::bad("不支持该文件格式，请上传 txt、md、srt、vtt、html、docx 或 pdf 文件")),
    })
}

pub fn ensure_paragraphs(paragraphs: &[Para]) -> ApiResult<()> {
    if paragraphs.is_empty() {
        return Err(ApiError::bad("未能从文件中提取到可翻译的文字"));
    }
    if paragraphs.len() > MAX_PARAGRAPHS {
        return Err(ApiError::bad(format!("文档过长（超过 {MAX_PARAGRAPHS} 段），请拆分后再上传")));
    }
    Ok(())
}

pub fn detect_sample(paragraphs: &[Para]) -> String {
    let joined = paragraphs.iter().map(|p| p.src.as_str()).collect::<Vec<_>>().join("\n");
    head_utf16(&joined, 3000).to_string()
}
