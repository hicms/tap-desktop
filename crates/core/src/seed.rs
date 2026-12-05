use crate::db::Db;
use crate::error::ApiResult;
use serde::Deserialize;
use std::sync::OnceLock;

#[derive(Deserialize, Clone, Debug)]
pub struct BuiltinStyle {
    pub id: String,
    pub name: String,
    pub emoji: String,
    pub prompt: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CommonGlossary {
    id: String,
    name: String,
    name_zh: String,
    entries: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedFile {
    builtin_styles: Vec<BuiltinStyle>,
    common_glossaries: Vec<CommonGlossary>,
}

fn seed_file() -> &'static SeedFile {
    static CELL: OnceLock<SeedFile> = OnceLock::new();
    CELL.get_or_init(|| serde_json::from_str(include_str!("../data/seed.json")).expect("seed.json"))
}

pub fn builtin_styles() -> &'static [BuiltinStyle] {
    &seed_file().builtin_styles
}

pub fn seed(db: &Db) -> ApiResult<()> {
    db.with_tx(|c| {
        let mut ins_g = c.prepare("INSERT OR IGNORE INTO common_glossaries(id,name,name_zh,from_lang,to_lang,sort) VALUES(?,?,?,?,?,?)")?;
        let mut ins_e = c.prepare("INSERT OR IGNORE INTO common_entries(glossary_id,src,dst) VALUES(?,?,?)")?;
        for (i, g) in seed_file().common_glossaries.iter().enumerate() {
            ins_g.execute(rusqlite::params![g.id, g.name, g.name_zh, "en", "zh", i as i64])?;
            for line in g.entries.split('\n') {
                let mut parts = line.split('|');
                let (src, dst) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
                if !src.is_empty() && !dst.is_empty() {
                    ins_e.execute(rusqlite::params![g.id, src.trim(), dst.trim()])?;
                }
            }
        }
        Ok(())
    })
}
