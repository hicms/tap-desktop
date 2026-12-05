use serde_json::json;
use yunyi_core::csv::{csv_cell, parse_csv};
use yunyi_core::jsish::{head_utf16, js_string, js_trim, parse_int, str_to_number, to_number, truthy, utf16_len};
use yunyi_core::lang::{detect_lang, is_lang};
use yunyi_core::util::{content_disposition, escape_xml, hash_password, like_pattern, safe_filename, verify_password};

#[test]
fn utf16_lengths_and_slices_follow_javascript() {
    assert_eq!(utf16_len("a😀"), 3);
    assert_eq!(utf16_len("中文"), 2);
    assert_eq!(head_utf16("a😀b", 2), "a", "a surrogate pair is never cut");
    assert_eq!(head_utf16("a😀b", 3), "a😀");
    assert_eq!(head_utf16("abc", 10), "abc");
}

#[test]
fn trim_treats_bom_as_space_but_not_next_line() {
    assert_eq!(js_trim("\u{feff} x \u{a0}"), "x");
    assert_eq!(js_trim("\u{85}x"), "\u{85}x");
}

#[test]
fn parse_int_and_number_match_javascript() {
    assert_eq!(parse_int("12px"), Some(12));
    assert_eq!(parse_int("  -7"), Some(-7));
    assert_eq!(parse_int("0x1f"), Some(31));
    assert_eq!(parse_int("abc"), None);
    assert_eq!(parse_int(""), None);
    assert_eq!(str_to_number(""), Some(0.0));
    assert_eq!(str_to_number(" 12 "), Some(12.0));
    assert_eq!(str_to_number("0x10"), Some(16.0));
    assert_eq!(str_to_number("1,2"), None);
    assert_eq!(str_to_number("1e3"), Some(1000.0));
    assert_eq!(to_number(Some(&json!(null))), Some(0.0));
    assert_eq!(to_number(Some(&json!([5]))), Some(5.0));
    assert_eq!(to_number(Some(&json!([1, 2]))), None);
    assert_eq!(to_number(Some(&json!({}))), None);
    assert_eq!(to_number(None), None);
}

#[test]
fn string_conversion_and_truthiness() {
    assert_eq!(js_string(Some(&json!(null))), "null");
    assert_eq!(js_string(Some(&json!(12))), "12");
    assert_eq!(js_string(Some(&json!(true))), "true");
    assert!(!truthy(Some(&json!(""))));
    assert!(!truthy(Some(&json!(0))));
    assert!(!truthy(None));
    assert!(truthy(Some(&json!("x"))));
    assert!(truthy(Some(&json!([]))));
}

#[test]
fn csv_round_trip_with_quotes_and_line_endings() {
    let rows = parse_csv("\u{feff}a,b\r\n\"x,1\",\"say \"\"hi\"\"\"\n\n\"two\nlines\",z", ',');
    assert_eq!(rows, vec![vec!["a", "b"], vec!["x,1", "say \"hi\""], vec!["two\nlines", "z"]]);
    assert_eq!(parse_csv("a\tb\n", '\t'), vec![vec!["a", "b"]]);
    assert_eq!(csv_cell("plain"), "plain");
    assert_eq!(csv_cell("a,b"), "\"a,b\"");
    assert_eq!(csv_cell("q\"q"), "\"q\"\"q\"");
    assert_eq!(parse_csv(&csv_cell("a,\"b\"\nc"), ','), vec![vec!["a,\"b\"\nc"]]);
}

#[test]
fn filenames_and_content_disposition() {
    assert_eq!(safe_filename("a/b:c*?.txt", "x"), "a_b_c_.txt");
    assert_eq!(safe_filename("   ", "fallback"), "fallback");
    assert_eq!(safe_filename("a\nb", "x"), "a_b");
    assert_eq!(safe_filename(&"长".repeat(100), "x").chars().count(), 80);
    assert_eq!(content_disposition("中.bin", "attachment"), "attachment; filename=\"_.bin\"; filename*=UTF-8''%E4%B8%AD.bin");
    assert_eq!(content_disposition("a\"b.txt", "inline"), "inline; filename=\"a_b.txt\"; filename*=UTF-8''a%22b.txt");
}

#[test]
fn like_patterns_escape_wildcards() {
    assert_eq!(like_pattern("50%_off\\"), "%50\\%\\_off\\\\%");
}

#[test]
fn xml_escaping() {
    assert_eq!(escape_xml("<a href=\"x\">&'</a>"), "&lt;a href=&quot;x&quot;&gt;&amp;&apos;&lt;/a&gt;");
}

#[test]
fn passwords_verify_and_reject() {
    let (salt, hash) = hash_password("secret");
    assert!(verify_password("secret", Some(&salt), Some(&hash)));
    assert!(!verify_password("Secret", Some(&salt), Some(&hash)));
    assert!(!verify_password("secret", None, Some(&hash)));
    assert!(!verify_password("secret", Some(""), Some(&hash)));
    assert!(!verify_password("secret", Some("zz"), Some(&hash)));
}

#[test]
fn languages() {
    assert!(is_lang("zh") && is_lang("en"));
    assert!(!is_lang("xx") && !is_lang(""));
    assert_eq!(detect_lang("Hello, how are you today?"), "en");
    assert!(detect_lang("今天天气很好，我们去公园吧").starts_with("zh"));
}
