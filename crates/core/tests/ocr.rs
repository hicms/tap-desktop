mod common;

use common::{test_state, TempDir};
use serde_json::{json, Value};
use yunyi_core::ipc::{Ipc, IpcRequest};

fn fixture(name: &str) -> Vec<u8> {
    std::fs::read(format!("{}/../../tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"))).expect("fixture")
}

fn upload(path: &str, token: Option<&str>, file: &[u8]) -> IpcRequest {
    let boundary = "----ocr-test-boundary";
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"a.png\"\r\nContent-Type: image/png\r\n\r\n").into_bytes();
    body.extend_from_slice(file);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let mut headers = vec![("content-type".to_string(), format!("multipart/form-data; boundary={boundary}"))];
    if let Some(t) = token {
        headers.push(("authorization".to_string(), format!("Bearer {t}")));
    }
    IpcRequest { method: "POST".into(), path: path.into(), headers, body }
}

fn decode(frame: &[u8]) -> (u16, Value) {
    let head_len = u32::from_be_bytes(frame[..4].try_into().unwrap()) as usize;
    let head: Value = serde_json::from_slice(&frame[4..4 + head_len]).unwrap();
    let body = serde_json::from_slice(&frame[4 + head_len..]).unwrap_or(Value::Null);
    (head["status"].as_u64().unwrap() as u16, body)
}

async fn login(ipc: &Ipc) -> String {
    let req = IpcRequest {
        method: "POST".into(),
        path: "/api/auth/login".into(),
        headers: vec![("content-type".into(), "application/json".into())],
        body: json!({"channel": "sms", "account": "13900001111", "code": "000000"}).to_string().into_bytes(),
    };
    let (status, body) = decode(&ipc.call("login", req).await);
    assert_eq!(status, 200);
    body["token"].as_str().unwrap().to_string()
}

fn all_text(out: &yunyi_core::ppocr::Output) -> String {
    out.lines.iter().map(|l| l.text.as_str()).collect::<Vec<_>>().join("\n")
}

#[test]
fn recognizes_mixed_chinese_and_english_in_png_and_jpeg() {
    for name in ["ocr-sample.png", "ocr-sample.jpg"] {
        let out = yunyi_core::ppocr::recognize(&fixture(name)).expect(name);
        assert_eq!((out.width, out.height), (900, 420), "{name}");
        let text = all_text(&out);
        for want in ["云译图片翻译测试", "Hello World", "image translation", "Total price", "128.50", "第二段中文文字"] {
            assert!(text.contains(want), "{name}: missing {want:?} in {text:?}");
        }
        assert_eq!(out.lines.len(), 4, "{name}: {text:?}");
        // Lines come back top to bottom, inside the image, with sane confidence.
        let ys: Vec<i32> = out.lines.iter().map(|l| l.y).collect();
        assert!(ys.windows(2).all(|w| w[0] < w[1]), "{name}: {ys:?}");
        for l in &out.lines {
            assert!(l.x >= 0 && l.y >= 0 && l.x + l.w <= 900 && l.y + l.h <= 420, "{name}: {l:?}");
            assert!(l.confidence > 80.0 && l.confidence <= 100.0, "{name}: {l:?}");
        }
        // The first line sits in the top part of the image, near where it is drawn (y about 45..90).
        assert!(out.lines[0].y < 80 && out.lines[0].y + out.lines[0].h > 55, "{name}: {:?}", out.lines[0]);
    }
}

/// Prints what the engine reads from your own images: `OCR_DUMP=a.png;b.jpg cargo test -p yunyi-core --test ocr dump -- --ignored --nocapture`.
#[test]
#[ignore]
fn dump() {
    let files = std::env::var("OCR_DUMP").expect("OCR_DUMP");
    for path in files.split(';').filter(|p| !p.is_empty()) {
        let data = std::fs::read(path).expect(path);
        for run in 0..2 {
            let started = std::time::Instant::now();
            let out = yunyi_core::ppocr::recognize(&data).expect(path);
            println!("{path} run {run}: {}x{}, {} lines, {:?}", out.width, out.height, out.lines.len(), started.elapsed());
            if run == 1 {
                for l in &out.lines {
                    println!("  [{:>5.1}] ({},{} {}x{}) {}", l.confidence, l.x, l.y, l.w, l.h, l.text);
                }
            }
        }
    }
}

/// Rows (top, bottom) holding dark pixels inside x0..x1 between y0..y1.
fn ink_rows(img: &image::GrayImage, x0: u32, x1: u32, y0: u32, y1: u32) -> (i32, i32) {
    let rows: Vec<u32> = (y0..y1).filter(|&y| (x0..x1).any(|x| img.get_pixel(x, y)[0] < 160)).collect();
    (*rows.first().unwrap() as i32, *rows.last().unwrap() as i32)
}

#[test]
fn boxes_cover_the_text_and_sit_centered_on_it() {
    let png = fixture("ocr-sample.png");
    let gray = image::load_from_memory(&png).unwrap().to_luma8();
    let out = yunyi_core::ppocr::recognize(&png).unwrap();
    assert_eq!(out.lines.len(), 4);
    for l in &out.lines {
        let (x0, x1) = (l.x.max(0) as u32, ((l.x + l.w) as u32).min(gray.width()));
        let (y0, y1) = ((l.y - 12).max(0) as u32, ((l.y + l.h + 12) as u32).min(gray.height()));
        let (top, bottom) = ink_rows(&gray, x0, x1, y0, y1);
        assert!(l.y <= top && l.y + l.h > bottom, "box does not cover the text: {l:?} ink {top}..{bottom}");
        let (box_mid, ink_mid) = (l.y as f32 + l.h as f32 / 2.0, (top + bottom + 1) as f32 / 2.0);
        assert!((box_mid - ink_mid).abs() <= 1.5, "box is off the text: {l:?} ink {top}..{bottom}");
    }
}

#[test]
fn blank_image_has_no_lines() {
    let mut png = Vec::new();
    let img = image::RgbImage::from_pixel(300, 200, image::Rgb([255, 255, 255]));
    image::DynamicImage::ImageRgb8(img).write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png).unwrap();
    let out = yunyi_core::ppocr::recognize(&png).unwrap();
    assert!(out.lines.is_empty(), "{:?}", out.lines);
}

#[tokio::test]
async fn route_requires_login_and_returns_lines() {
    let dir = TempDir::new("ocr");
    let ipc = Ipc::new(test_state(&dir));
    let png = fixture("ocr-sample.png");

    let (status, _) = decode(&ipc.call("a", upload("/api/ocr", None, &png)).await);
    assert_eq!(status, 401);

    let token = login(&ipc).await;
    let (status, body) = decode(&ipc.call("b", upload("/api/ocr", Some(&token), &png)).await);
    assert_eq!(status, 200, "{body}");
    assert_eq!((body["width"].as_u64(), body["height"].as_u64()), (Some(900), Some(420)));
    let lines = body["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 4, "{body}");
    assert!(lines[1]["text"].as_str().unwrap().contains("Hello World"));
    for key in ["x", "y", "w", "h", "confidence"] {
        assert!(lines[0][key].is_number(), "{key}");
    }

    let (status, _) = decode(&ipc.call("c", upload("/api/ocr", Some(&token), b"not an image")).await);
    assert_eq!(status, 502);

    let empty = IpcRequest {
        method: "POST".into(),
        path: "/api/ocr".into(),
        headers: vec![("content-type".into(), "application/json".into()), ("authorization".into(), format!("Bearer {token}"))],
        body: b"{}".to_vec(),
    };
    let (status, _) = decode(&ipc.call("d", empty).await);
    assert_eq!(status, 400);
}
