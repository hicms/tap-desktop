use crate::jsish::head_utf16;
use regex::Regex;
use serde::Deserialize;
use std::collections::HashSet;
use std::sync::OnceLock;

#[derive(Deserialize, Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    pub code: String,
    pub name: String,
    pub name_zh: String,
}

static LANGUAGES_JSON: &str = include_str!("../data/languages.json");

pub fn languages() -> &'static [Language] {
    static CELL: OnceLock<Vec<Language>> = OnceLock::new();
    CELL.get_or_init(|| serde_json::from_str(LANGUAGES_JSON).expect("languages.json"))
}

pub fn is_lang(code: &str) -> bool {
    languages().iter().any(|l| l.code == code)
}

pub fn lang_name(code: &str, zh: bool) -> &str {
    match languages().iter().find(|l| l.code == code) {
        Some(l) => if zh { &l.name_zh } else { &l.name },
        None => code,
    }
}

const PROMPT_ZH: &[(&str, &str)] = &[
    ("zh", "中文"), ("zh-Hant", "繁体中文"), ("en", "英语"), ("fr", "法语"), ("pt", "葡萄牙语"), ("es", "西班牙语"),
    ("ja", "日语"), ("tr", "土耳其语"), ("ru", "俄语"), ("ar", "阿拉伯语"), ("ko", "韩语"), ("th", "泰语"),
    ("it", "意大利语"), ("de", "德语"), ("vi", "越南语"), ("ms", "马来语"), ("id", "印尼语"), ("tl", "菲律宾语"),
    ("hi", "印地语"), ("pl", "波兰语"), ("cs", "捷克语"), ("nl", "荷兰语"), ("km", "高棉语"), ("my", "缅甸语"),
    ("fa", "波斯语"), ("gu", "古吉拉特语"), ("ur", "乌尔都语"), ("te", "泰卢固语"), ("mr", "马拉地语"),
    ("he", "希伯来语"), ("bn", "孟加拉语"), ("ta", "泰米尔语"), ("uk", "乌克兰语"), ("bo", "藏语"),
    ("kk", "哈萨克语"), ("mn", "蒙古语"), ("ug", "维吾尔语"), ("yue", "粤语"),
];

const PROMPT_EN: &[(&str, &str)] = &[
    ("zh", "Chinese"), ("zh-Hant", "Traditional Chinese"), ("en", "English"), ("fr", "French"), ("pt", "Portuguese"),
    ("es", "Spanish"), ("ja", "Japanese"), ("tr", "Turkish"), ("ru", "Russian"), ("ar", "Arabic"), ("ko", "Korean"),
    ("th", "Thai"), ("it", "Italian"), ("de", "German"), ("vi", "Vietnamese"), ("ms", "Malay"), ("id", "Indonesian"),
    ("tl", "Filipino"), ("hi", "Hindi"), ("pl", "Polish"), ("cs", "Czech"), ("nl", "Dutch"), ("km", "Khmer"),
    ("my", "Burmese"), ("fa", "Persian"), ("gu", "Gujarati"), ("ur", "Urdu"), ("te", "Telugu"), ("mr", "Marathi"),
    ("he", "Hebrew"), ("bn", "Bengali"), ("ta", "Tamil"), ("uk", "Ukrainian"), ("bo", "Tibetan"), ("kk", "Kazakh"),
    ("mn", "Mongolian"), ("ug", "Uyghur"), ("yue", "Cantonese"),
];

pub fn prompt_zh(code: &str) -> &str {
    PROMPT_ZH.iter().find(|(c, _)| *c == code).map(|(_, n)| *n).unwrap_or(code)
}

pub fn prompt_en(code: &str) -> &str {
    PROMPT_EN.iter().find(|(c, _)| *c == code).map(|(_, n)| *n).unwrap_or(code)
}

pub fn is_chinese_code(c: &str) -> bool {
    matches!(c, "zh" | "zh-Hant" | "yue")
}

/// Scripts unambiguous enough to trust script-based detection.
pub fn is_non_latin(c: &str) -> bool {
    matches!(c, "zh" | "zh-Hant" | "yue" | "ja" | "ko" | "ru" | "ar" | "th" | "hi" | "el" | "he" | "uk" | "fa" | "ur" | "kk")
}

const TRAD: &str = "們來個這時實過發會學國車長說對給與關麼應當後從電開間點樣經現無問見話謝讀認為處還邊裡麗體幾書買賣東門馬魚鳥龍愛氣萬歲歷終風飛飯貓錢鐵響頭題願顏鬆開愛臺灣區";
const SIMP: &str = "们来个这时实过发会学国车长说对给与关么应当后从电开间点样经现无问见话谢读认为处还边里丽体几书买卖东门马鱼鸟龙爱气万岁历终风飞饭猫钱铁响头题愿颜松台湾区";

const STOP: &[(&str, &[&str])] = &[
    ("en", &["the", "and", "is", "are", "of", "to", "in", "that", "it", "you", "for", "with", "this", "was", "have"]),
    ("de", &["der", "die", "das", "und", "ist", "nicht", "ein", "eine", "ich", "mit", "zu", "den", "auf", "für"]),
    ("fr", &["le", "la", "les", "des", "est", "et", "une", "un", "je", "vous", "nous", "pour", "dans", "que", "pas", "bonjour"]),
    ("es", &["el", "la", "los", "las", "que", "y", "de", "una", "es", "por", "con", "para", "hola", "está", "pero"]),
    ("pt", &["o", "os", "as", "que", "e", "do", "da", "não", "uma", "é", "com", "para", "você", "olá", "obrigado"]),
    ("it", &["il", "di", "che", "è", "per", "una", "non", "sono", "con", "ciao", "gli", "della", "questo"]),
    ("nl", &["de", "het", "een", "van", "en", "is", "niet", "ik", "je", "dat", "met", "zijn", "voor"]),
    ("tr", &["ve", "bir", "bu", "için", "ile", "değil", "merhaba", "çok", "ben", "sen"]),
    ("id", &["yang", "dan", "di", "ini", "itu", "dengan", "untuk", "tidak", "saya", "anda", "dari", "halo"]),
    ("pl", &["nie", "jest", "się", "to", "na", "że", "jak", "ale", "czy", "dzień", "dobry"]),
    ("cs", &["je", "se", "na", "že", "to", "jsem", "ale", "jako", "nebo", "dobrý"]),
    ("vi", &["và", "của", "là", "không", "một", "những", "các", "tôi", "bạn", "xin", "chào"]),
];

const CHARS: &[(&str, &str)] = &[
    ("de", "(?i)[äöüß]"), ("fr", "(?i)[àâçèéêëîïôùûœ]"), ("es", "(?i)[ñ¿¡áéíóú]"), ("pt", "(?i)[ãõçâêô]"),
    ("it", "(?i)[àèéìòù]"), ("tr", "(?i)[ğışİ]"), ("pl", "(?i)[ąćęłńśźż]"), ("cs", "(?i)[ěščřžůď]"),
    ("vi", "(?i)[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữự]"),
];

fn char_regexes() -> &'static Vec<(&'static str, Regex)> {
    static CELL: OnceLock<Vec<(&'static str, Regex)>> = OnceLock::new();
    CELL.get_or_init(|| CHARS.iter().map(|(l, p)| (*l, Regex::new(p).expect("lang regex"))).collect())
}

pub fn detect_lang(text: &str) -> String {
    let s = head_utf16(text, 3000);
    let trad: HashSet<char> = TRAD.chars().collect();
    let simp: HashSet<char> = SIMP.chars().collect();
    let (mut han, mut kana, mut hangul, mut cyr, mut arab, mut thai, mut deva, mut greek, mut hebrew, mut latin) = (0, 0, 0, 0, 0, 0, 0, 0, 0, 0);
    let (mut t, mut sp) = (0, 0);
    for ch in s.chars() {
        let c = ch as u32;
        if (0x4e00..=0x9fff).contains(&c) || (0x3400..=0x4dbf).contains(&c) {
            han += 1;
            if trad.contains(&ch) {
                t += 1;
            } else if simp.contains(&ch) {
                sp += 1;
            }
        } else if (0x3040..=0x30ff).contains(&c) || (0x31f0..=0x31ff).contains(&c) {
            kana += 1;
        } else if (0xac00..=0xd7af).contains(&c) || (0x1100..=0x11ff).contains(&c) || (0x3130..=0x318f).contains(&c) {
            hangul += 1;
        } else if (0x0400..=0x04ff).contains(&c) {
            cyr += 1;
        } else if (0x0600..=0x06ff).contains(&c) || (0x0750..=0x077f).contains(&c) {
            arab += 1;
        } else if (0x0e00..=0x0e7f).contains(&c) {
            thai += 1;
        } else if (0x0900..=0x097f).contains(&c) {
            deva += 1;
        } else if (0x0370..=0x03ff).contains(&c) {
            greek += 1;
        } else if (0x0590..=0x05ff).contains(&c) {
            hebrew += 1;
        } else if (0x41..=0x5a).contains(&c) || (0x61..=0x7a).contains(&c) || (0xc0..=0x24f).contains(&c) || (0x1e00..=0x1eff).contains(&c) {
            latin += 1;
        }
    }
    if kana > 0 && kana >= hangul {
        return "ja".into();
    }
    if hangul > 0 && hangul as f64 >= han as f64 / 2.0 {
        return "ko".into();
    }
    // Same order as the JS object so ties resolve to the same script.
    let counts = [("han", han), ("kana", kana), ("hangul", hangul), ("cyr", cyr), ("arab", arab), ("thai", thai), ("deva", deva), ("greek", greek), ("hebrew", hebrew), ("latin", latin)];
    let mut top = counts[0];
    for e in &counts[1..] {
        if e.1 > top.1 {
            top = *e;
        }
    }
    if top.1 == 0 {
        return "en".into();
    }
    match top.0 {
        "han" => {
            if s.chars().any(|c| "嘅咗嘢唔哋冇啲嚟喺佢".contains(c)) {
                "yue".into()
            } else if t > sp {
                "zh-Hant".into()
            } else {
                "zh".into()
            }
        }
        "cyr" => {
            let lower = s.to_lowercase();
            if lower.chars().any(|c| "іїєґ".contains(c)) {
                "uk".into()
            } else if lower.chars().any(|c| "әғқңөұүһ".contains(c)) {
                "kk".into()
            } else {
                "ru".into()
            }
        }
        "arab" => {
            if s.chars().any(|c| "پچژگ".contains(c)) {
                "fa".into()
            } else if s.chars().any(|c| "ٹڈڑے".contains(c)) {
                "ur".into()
            } else {
                "ar".into()
            }
        }
        "thai" => "th".into(),
        "deva" => "hi".into(),
        "greek" => "en".into(),
        "hebrew" => "he".into(),
        _ => detect_latin(s),
    }
}

fn detect_latin(s: &str) -> String {
    static WORD: OnceLock<Regex> = OnceLock::new();
    let word = WORD.get_or_init(|| Regex::new(r"\p{L}+").expect("word regex"));
    let lower = s.to_lowercase();
    let words: Vec<&str> = word.find_iter(&lower).map(|m| m.as_str()).collect();
    let mut score: Vec<(&str, i64)> = STOP
        .iter()
        .map(|(lang, list)| (*lang, words.iter().filter(|w| list.contains(w)).count() as i64 * 2))
        .collect();
    let bump = |score: &mut Vec<(&str, i64)>, lang: &str, n: i64| {
        if let Some(e) = score.iter_mut().find(|(l, _)| *l == lang) {
            e.1 += n;
        }
    };
    for (lang, re) in char_regexes() {
        bump(&mut score, lang, re.find_iter(s).count() as i64);
    }
    if s.contains('¿') || s.contains('¡') {
        bump(&mut score, "es", 3);
    }
    if s.contains('ı') || s.contains('ğ') || s.contains('Ğ') {
        bump(&mut score, "tr", 3);
    }
    let mut best = "en";
    let mut best_score = score.iter().find(|(l, _)| *l == "en").map(|e| e.1).unwrap_or(0);
    for (lang, v) in &score {
        if *v > best_score {
            best = lang;
            best_score = *v;
        }
    }
    if best_score > 0 { best.to_string() } else { "en".to_string() }
}
