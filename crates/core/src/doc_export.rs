use crate::error::{ApiError, ApiResult};
use crate::jsish::js_trim;
use crate::util::escape_xml;
use regex::Regex;
use serde_json::Value;
use std::io::Write;
use std::sync::OnceLock;

pub struct ExportDoc<'a> {
    pub kind: &'a str,
    pub ext: &'a str,
    pub title: &'a str,
    pub to: &'a str,
}

pub struct ExportPara {
    pub src: String,
    pub dst: String,
    pub meta: Option<Value>,
}

impl ExportPara {
    fn dst_or_src(&self) -> &str {
        if js_trim(&self.dst).is_empty() { &self.src } else { &self.dst }
    }
    fn time(&self) -> Option<&str> {
        self.meta.as_ref().and_then(|m| m.get("time")).and_then(Value::as_str).filter(|t| !t.is_empty())
    }
    fn id(&self) -> Option<&str> {
        self.meta.as_ref().and_then(|m| m.get("id")).and_then(Value::as_str).filter(|t| !t.is_empty())
    }
}

pub struct Download {
    pub buffer: Vec<u8>,
    pub mime: &'static str,
    pub format: String,
}

fn mime_of(format: &str) -> &'static str {
    match format {
        "md" => "text/markdown; charset=utf-8",
        "html" => "text/html; charset=utf-8",
        "srt" => "application/x-subrip; charset=utf-8",
        "vtt" => "text/vtt; charset=utf-8",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        _ => "text/plain; charset=utf-8",
    }
}

fn time_parts(t: &str, fix: impl Fn(usize, &str) -> String) -> String {
    t.split("-->")
        .enumerate()
        .map(|(i, part)| {
            let mut s = js_trim(part);
            if i == 1 {
                s = s.split_whitespace().next().unwrap_or("");
            }
            fix(i, s)
        })
        .collect::<Vec<_>>()
        .join(" --> ")
}

fn to_srt_time(t: &str) -> String {
    static SHORT: OnceLock<Regex> = OnceLock::new();
    let short = SHORT.get_or_init(|| Regex::new(r"^\d+:\d{2}[.,]\d{3}$").expect("regex"));
    time_parts(t, |_, s| {
        let s = if short.is_match(s) { format!("00:{s}") } else { s.to_string() };
        s.replacen('.', ",", 1)
    })
}

fn to_vtt_time(t: &str) -> String {
    time_parts(t, |_, s| s.replacen(',', ".", 1))
}

fn subtitle(paragraphs: &[ExportPara], bilingual: bool, format: &str) -> String {
    let cues: Vec<String> = paragraphs
        .iter()
        .filter_map(|p| p.time().map(|t| (p, t)))
        .enumerate()
        .map(|(i, (p, time))| {
            let text = if bilingual { format!("{}\n{}", p.src, p.dst_or_src()) } else { p.dst_or_src().to_string() };
            if format == "srt" {
                format!("{}\n{}\n{}", i + 1, to_srt_time(time), text)
            } else {
                format!("{}{}\n{}", p.id().map(|id| format!("{id}\n")).unwrap_or_default(), to_vtt_time(time), text)
            }
        })
        .collect();
    format!("{}{}\n", if format == "vtt" { "WEBVTT\n\n" } else { "" }, cues.join("\n\n"))
}

fn html_page(title: &str, paragraphs: &[ExportPara], bilingual: bool, lang: &str) -> String {
    let esc = |s: &str| escape_xml(s).replace('\n', "<br>");
    let body: Vec<String> = paragraphs
        .iter()
        .map(|p| {
            if bilingual {
                format!("<div class=\"pair\"><p class=\"src\">{}</p><p class=\"dst\">{}</p></div>", esc(&p.src), esc(p.dst_or_src()))
            } else {
                format!("<p>{}</p>", esc(p.dst_or_src()))
            }
        })
        .collect();
    format!(
        "<!doctype html>\n<html lang=\"{}\"><head><meta charset=\"utf-8\"><title>{}</title>\n<style>body{{max-width:760px;margin:2em auto;padding:0 1em;font:16px/1.75 system-ui,\"PingFang SC\",\"Microsoft YaHei\",sans-serif;color:#222}}\n.pair{{margin:0 0 1.2em}}.src{{margin:0;color:#777}}.dst{{margin:.15em 0 0}}</style></head>\n<body><h1>{}</h1>\n{}\n</body></html>\n",
        escape_xml(lang),
        escape_xml(title),
        escape_xml(title),
        body.join("\n")
    )
}

fn clean_xml(s: &str) -> String {
    s.chars().filter(|c| !matches!(*c, '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}')).collect()
}

fn w_runs(text: &str, r_pr: &str) -> String {
    clean_xml(text)
        .split('\n')
        .map(|line| format!("<w:r>{r_pr}<w:t xml:space=\"preserve\">{}</w:t></w:r>", escape_xml(line)))
        .collect::<Vec<_>>()
        .join("<w:r><w:br/></w:r>")
}

const CONTENT_TYPES: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/></Types>";
const RELS: &str = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"word/document.xml\"/></Relationships>";

pub fn build_docx(paragraphs: &[ExportPara], bilingual: bool) -> ApiResult<Vec<u8>> {
    let grey = "<w:rPr><w:i/><w:color w:val=\"7F7F7F\"/></w:rPr>";
    let paras: Vec<String> = paragraphs
        .iter()
        .flat_map(|p| {
            if bilingual {
                vec![format!("<w:p>{}</w:p>", w_runs(&p.src, "")), format!("<w:p>{}</w:p>", w_runs(p.dst_or_src(), grey))]
            } else {
                vec![format!("<w:p>{}</w:p>", w_runs(p.dst_or_src(), ""))]
            }
        })
        .collect();
    let document = format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\"><w:body>{}<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/><w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/></w:sectPr></w:body></w:document>",
        paras.join("")
    );
    let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
    let opts = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
    let io = |e: &dyn std::fmt::Display| ApiError::internal(format!("docx: {e}"));
    for (name, data) in [("[Content_Types].xml", CONTENT_TYPES), ("_rels/.rels", RELS), ("word/document.xml", document.as_str())] {
        zip.start_file(name, opts).map_err(|e| io(&e))?;
        zip.write_all(data.as_bytes()).map_err(|e| io(&e))?;
    }
    Ok(zip.finish().map_err(|e| io(&e))?.into_inner())
}

pub fn resolve_format(doc: &ExportDoc, requested: Option<&str>) -> ApiResult<String> {
    let is_sub = doc.ext == "srt" || doc.ext == "vtt";
    let default = match doc.ext {
        "txt" => "txt",
        "md" => "md",
        "srt" => "srt",
        "vtt" => "vtt",
        "html" => "html",
        "docx" => "docx",
        "pdf" => "txt",
        _ => "txt",
    };
    let format = match requested.filter(|r| !r.is_empty()) {
        Some(r) => r,
        None if doc.kind == "web" => "html",
        None => default,
    };
    let allowed = ["txt", "md", "html", "docx"].contains(&format) || (is_sub && (format == "srt" || format == "vtt"));
    if !allowed {
        return Err(ApiError::bad(if is_sub { "不支持的下载格式" } else { "字幕格式（srt/vtt）仅适用于字幕文件" }));
    }
    Ok(format.to_string())
}

pub fn build_download(doc: &ExportDoc, paragraphs: &[ExportPara], bilingual: bool, requested: Option<&str>) -> ApiResult<Download> {
    let format = resolve_format(doc, requested)?;
    let text = match format.as_str() {
        "srt" | "vtt" => subtitle(paragraphs, bilingual, &format),
        "html" => html_page(doc.title, paragraphs, bilingual, doc.to),
        "docx" => return Ok(Download { buffer: build_docx(paragraphs, bilingual)?, mime: mime_of("docx"), format }),
        "md" => {
            let parts: Vec<String> = paragraphs.iter().map(|p| if bilingual { format!("{}\n\n{}", p.src, p.dst_or_src()) } else { p.dst_or_src().to_string() }).collect();
            format!("{}\n", parts.join("\n\n"))
        }
        _ => {
            let parts: Vec<String> = paragraphs.iter().map(|p| if bilingual { format!("{}\n{}", p.src, p.dst_or_src()) } else { p.dst_or_src().to_string() }).collect();
            format!("{}\n", parts.join("\n\n"))
        }
    };
    let mime = mime_of(&format);
    Ok(Download { buffer: text.into_bytes(), mime, format })
}
