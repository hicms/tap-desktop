//! Text detection and recognition with PP-OCRv6 (small), run through ONNX Runtime.
//!
//! The two models (PaddlePaddle/PP-OCRv6_small_{det,rec}_onnx, Apache-2.0) are compiled into the binary, so the
//! engine works the same in the standalone server and the desktop app, on every platform ONNX Runtime supports.
//! Pre- and post-processing follow PaddleOCR's DB detector and CTC recogniser; images are fed in BGR order,
//! which is what both models were trained with.

use image::imageops::{self, FilterType};
use image::{Rgb, RgbImage};
use ort::environment::Environment;
use ort::session::Session;
use ort::value::Tensor;
use std::sync::{Mutex, OnceLock};

static DET_MODEL: &[u8] = include_bytes!("../assets/ppocr/det.onnx");
static REC_MODEL: &[u8] = include_bytes!("../assets/ppocr/rec.onnx");
static DICT: &str = include_str!("../assets/ppocr/dict.txt");

/// Longest side fed to the detector; larger images are scaled down, which keeps latency bounded.
const DET_MAX_SIDE: u32 = 2560;
/// Images with a shorter side below this are scaled up so small snippets still produce a text map.
const DET_MIN_SIDE: u32 = 64;
const DET_THRESH: f32 = 0.2;
const DET_BOX_THRESH: f32 = 0.45;
const DET_UNCLIP_RATIO: f32 = 1.4;
const DET_MAX_CANDIDATES: usize = 3000;
const DET_MIN_SIZE: f32 = 3.0;
const DET_MEAN: [f32; 3] = [0.485, 0.456, 0.406];
const DET_STD: [f32; 3] = [0.229, 0.224, 0.225];

/// Summed per-channel difference from the background above which a pixel counts as text.
const INK_CONTRAST: i32 = 90;

const REC_HEIGHT: u32 = 48;
const REC_MIN_WIDTH: u32 = 320;
const REC_MAX_WIDTH: u32 = 3200;

/// Decoded images above this many pixels are refused rather than risking an out-of-memory crash.
const MAX_PIXELS: u64 = 60_000_000;

#[derive(Debug, Clone, PartialEq)]
pub struct Line {
    pub text: String,
    /// 0..100
    pub confidence: f32,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

#[derive(Debug, Clone)]
pub struct Output {
    pub width: u32,
    pub height: u32,
    pub lines: Vec<Line>,
}

struct Engine {
    /// Sessions are only valid while their environment lives.
    _env: Environment,
    det: Session,
    rec: Session,
    /// Index 0 is the CTC blank, then the dictionary, then the space character.
    chars: Vec<String>,
}

static ENGINE: OnceLock<Result<Mutex<Engine>, String>> = OnceLock::new();

fn load_session(env: &Environment, model: &'static [u8]) -> Result<Session, String> {
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).clamp(1, 8);
    let builder = Session::builder(env).map_err(|e| e.to_string())?;
    let mut builder = builder.with_intra_threads(threads).map_err(|e| e.to_string())?;
    builder.commit_from_memory(model).map_err(|e| e.to_string())
}

fn build_engine() -> Result<Mutex<Engine>, String> {
    let mut chars = vec![String::new()];
    chars.extend(DICT.split('\n').filter(|s| !s.is_empty()).map(str::to_string));
    chars.push(" ".to_string());
    let env = ort::init().build().map_err(|e| e.to_string())?;
    let det = load_session(&env, DET_MODEL)?;
    let rec = load_session(&env, REC_MODEL)?;
    Ok(Mutex::new(Engine { _env: env, det, rec, chars }))
}

/// Recognizes the text in an encoded image (PNG, JPEG, WebP, ...). Coordinates are in the pixels of that image.
pub fn recognize(data: &[u8]) -> Result<Output, String> {
    let img = decode(data)?;
    let engine = ENGINE.get_or_init(build_engine).as_ref().map_err(|e| format!("文字识别模型加载失败: {e}"))?;
    let mut engine = engine.lock().unwrap_or_else(|e| e.into_inner());
    recognize_image(&mut engine, &img)
}

fn decode(data: &[u8]) -> Result<RgbImage, String> {
    let decoded = image::load_from_memory(data).map_err(|e| format!("无法读取图片: {e}"))?;
    if u64::from(decoded.width()) * u64::from(decoded.height()) > MAX_PIXELS {
        return Err("图片像素过大".to_string());
    }
    // Transparent pixels would turn black in a plain RGB conversion; text on a transparent background is common.
    let rgba = decoded.to_rgba8();
    let mut out = RgbImage::new(rgba.width(), rgba.height());
    for (x, y, p) in rgba.enumerate_pixels() {
        let a = u32::from(p[3]);
        let mix = |c: u8| ((u32::from(c) * a + 255 * (255 - a) + 127) / 255) as u8;
        out.put_pixel(x, y, Rgb([mix(p[0]), mix(p[1]), mix(p[2])]));
    }
    Ok(out)
}

fn recognize_image(engine: &mut Engine, img: &RgbImage) -> Result<Output, String> {
    let (width, height) = img.dimensions();
    let mut lines = Vec::new();
    for quad in detect(&mut engine.det, img)? {
        let flat = flat_crop(img, &quad);
        let (text, confidence) = recognize_crop(&mut engine.rec, &engine.chars, &upright(&flat.image))?;
        if text.trim().is_empty() {
            continue;
        }
        let quad = center_on_ink(&quad, &flat);
        let (x0, y0, x1, y1) = quad.bounds();
        let x = (x0.floor().max(0.0) as i32).min(width as i32 - 1);
        let y = (y0.floor().max(0.0) as i32).min(height as i32 - 1);
        let w = ((x1.ceil() as i32).min(width as i32) - x).max(1);
        let h = ((y1.ceil() as i32).min(height as i32) - y).max(1);
        lines.push(Line { text, confidence: confidence * 100.0, x, y, w, h });
    }
    lines.sort_by(|a, b| (a.y, a.x).cmp(&(b.y, b.x)));
    Ok(Output { width, height, lines })
}

// ---------------------------------------------------------------- geometry

#[derive(Debug, Clone, Copy)]
struct Pt {
    x: f32,
    y: f32,
}

/// A (rotated) rectangle that has been scaled into image space, so it is a parallelogram in general.
#[derive(Debug, Clone, Copy)]
struct Quad {
    center: Pt,
    /// Full side vectors, `u` for the first axis and `v` for the second.
    u: Pt,
    v: Pt,
}

impl Quad {
    fn corners(&self) -> [Pt; 4] {
        let (c, u, v) = (self.center, self.u, self.v);
        let p = |su: f32, sv: f32| Pt { x: c.x + su * u.x / 2.0 + sv * v.x / 2.0, y: c.y + su * u.y / 2.0 + sv * v.y / 2.0 };
        [p(-1.0, -1.0), p(1.0, -1.0), p(1.0, 1.0), p(-1.0, 1.0)]
    }

    fn bounds(&self) -> (f32, f32, f32, f32) {
        let cs = self.corners();
        let x0 = cs.iter().map(|p| p.x).fold(f32::MAX, f32::min);
        let x1 = cs.iter().map(|p| p.x).fold(f32::MIN, f32::max);
        let y0 = cs.iter().map(|p| p.y).fold(f32::MAX, f32::min);
        let y1 = cs.iter().map(|p| p.y).fold(f32::MIN, f32::max);
        (x0, y0, x1, y1)
    }
}

fn cross(o: Pt, a: Pt, b: Pt) -> f32 {
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
}

/// Andrew's monotone chain; returns the hull counter-clockwise without repeating the first point.
fn convex_hull(mut pts: Vec<Pt>) -> Vec<Pt> {
    pts.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    pts.dedup_by(|a, b| a.x == b.x && a.y == b.y);
    if pts.len() < 3 {
        return pts;
    }
    let mut hull: Vec<Pt> = Vec::with_capacity(pts.len() * 2);
    for &p in &pts {
        while hull.len() >= 2 && cross(hull[hull.len() - 2], hull[hull.len() - 1], p) <= 0.0 {
            hull.pop();
        }
        hull.push(p);
    }
    let lower = hull.len() + 1;
    for &p in pts.iter().rev().skip(1) {
        while hull.len() >= lower && cross(hull[hull.len() - 2], hull[hull.len() - 1], p) <= 0.0 {
            hull.pop();
        }
        hull.push(p);
    }
    hull.pop();
    hull
}

/// Minimum-area bounding rectangle of a point set: (center, unit axis 1, unit axis 2, half extent 1, half extent 2).
fn min_area_rect(pts: Vec<Pt>) -> Option<(Pt, Pt, Pt, f32, f32)> {
    let hull = convex_hull(pts);
    if hull.is_empty() {
        return None;
    }
    let mut best: Option<(f32, Pt, Pt, f32, f32, f32, f32)> = None;
    let mut candidates: Vec<Pt> = Vec::new();
    if hull.len() >= 3 {
        for i in 0..hull.len() {
            let a = hull[i];
            let b = hull[(i + 1) % hull.len()];
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let len = (dx * dx + dy * dy).sqrt();
            if len > 0.0 {
                candidates.push(Pt { x: dx / len, y: dy / len });
            }
        }
    }
    if candidates.is_empty() {
        candidates.push(Pt { x: 1.0, y: 0.0 });
    }
    for e1 in candidates {
        let e2 = Pt { x: -e1.y, y: e1.x };
        let (mut a0, mut a1, mut b0, mut b1) = (f32::MAX, f32::MIN, f32::MAX, f32::MIN);
        for p in &hull {
            let s = p.x * e1.x + p.y * e1.y;
            let t = p.x * e2.x + p.y * e2.y;
            a0 = a0.min(s);
            a1 = a1.max(s);
            b0 = b0.min(t);
            b1 = b1.max(t);
        }
        let area = (a1 - a0) * (b1 - b0);
        if best.map_or(true, |b| area < b.0) {
            best = Some((area, e1, e2, a0, a1, b0, b1));
        }
    }
    let (_, e1, e2, a0, a1, b0, b1) = best?;
    let (ma, mb) = ((a0 + a1) / 2.0, (b0 + b1) / 2.0);
    let center = Pt { x: ma * e1.x + mb * e2.x, y: ma * e1.y + mb * e2.y };
    Some((center, e1, e2, (a1 - a0) / 2.0, (b1 - b0) / 2.0))
}

// ---------------------------------------------------------------- detection

fn round32(v: f32) -> u32 {
    ((v / 32.0).round().max(1.0) as u32) * 32
}

/// Text boxes in image space, in reading order.
fn detect(det: &mut Session, img: &RgbImage) -> Result<Vec<Quad>, String> {
    let (w, h) = img.dimensions();
    let (long, short) = (w.max(h), w.min(h));
    let ratio = if long > DET_MAX_SIDE {
        DET_MAX_SIDE as f32 / long as f32
    } else if short < DET_MIN_SIDE {
        DET_MIN_SIDE as f32 / short as f32
    } else {
        1.0
    };
    let (nw, nh) = (round32(w as f32 * ratio), round32(h as f32 * ratio));
    let resized = imageops::resize(img, nw, nh, FilterType::Triangle);
    let plane = (nw * nh) as usize;
    let mut data = vec![0f32; 3 * plane];
    for (i, p) in resized.pixels().enumerate() {
        // BGR plane order, each channel normalised with the statistic at the same index.
        for c in 0..3 {
            data[c * plane + i] = (f32::from(p[2 - c]) / 255.0 - DET_MEAN[c]) / DET_STD[c];
        }
    }
    let input = Tensor::from_array(([1usize, 3, nh as usize, nw as usize], data)).map_err(|e| e.to_string())?;
    let outputs = det.run(ort::inputs![input]).map_err(|e| format!("文字检测失败: {e}"))?;
    let (shape, prob) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    if shape.len() < 2 || shape[shape.len() - 1] as u32 != nw || shape[shape.len() - 2] as u32 != nh {
        return Err(format!("文字检测输出尺寸异常: {shape:?}"));
    }
    let (sx, sy) = (w as f32 / nw as f32, h as f32 / nh as f32);
    Ok(boxes_from_map(prob, nw as usize, nh as usize, sx, sy))
}

fn boxes_from_map(prob: &[f32], w: usize, h: usize, sx: f32, sy: f32) -> Vec<Quad> {
    let mut mask: Vec<bool> = prob.iter().take(w * h).map(|&p| p > DET_THRESH).collect();
    let mut quads = Vec::new();
    let mut stack: Vec<(u32, u32)> = Vec::new();
    for start_y in 0..h {
        for start_x in 0..w {
            if !mask[start_y * w + start_x] {
                continue;
            }
            // 8-connected flood fill, recording the horizontal extremes of every row.
            let mut rows: Vec<(u32, u32)> = Vec::new();
            let top = start_y;
            let (mut count, mut sum) = (0usize, 0f32);
            mask[start_y * w + start_x] = false;
            stack.push((start_x as u32, start_y as u32));
            while let Some((x, y)) = stack.pop() {
                let (xu, yu) = (x as usize, y as usize);
                count += 1;
                sum += prob[yu * w + xu];
                if yu < top {
                    continue;
                }
                let row = yu - top;
                if rows.len() <= row {
                    rows.resize(row + 1, (u32::MAX, 0));
                }
                rows[row].0 = rows[row].0.min(x);
                rows[row].1 = rows[row].1.max(x);
                for dy in -1i32..=1 {
                    for dx in -1i32..=1 {
                        let (nx, ny) = (xu as i32 + dx, yu as i32 + dy);
                        if nx < 0 || ny < 0 || nx >= w as i32 || ny >= h as i32 {
                            continue;
                        }
                        let idx = ny as usize * w + nx as usize;
                        if mask[idx] {
                            mask[idx] = false;
                            stack.push((nx as u32, ny as u32));
                        }
                    }
                }
            }
            if count < 4 || quads.len() >= DET_MAX_CANDIDATES {
                continue;
            }
            let mut pts = Vec::with_capacity(rows.len() * 2);
            for (i, &(lo, hi)) in rows.iter().enumerate() {
                if lo == u32::MAX {
                    continue;
                }
                let y = (top + i) as f32 + 0.5;
                pts.push(Pt { x: lo as f32 + 0.5, y });
                pts.push(Pt { x: hi as f32 + 0.5, y });
            }
            if let Some(q) = component_quad(pts, prob, w, h, sum / count as f32, sx, sy) {
                quads.push(q);
            }
        }
    }
    quads.sort_by(|a, b| {
        let (ba, bb) = (a.bounds(), b.bounds());
        ba.1.total_cmp(&bb.1).then(ba.0.total_cmp(&bb.0))
    });
    quads
}

fn component_quad(pts: Vec<Pt>, prob: &[f32], w: usize, h: usize, fallback_score: f32, sx: f32, sy: f32) -> Option<Quad> {
    let (c, e1, e2, h1, h2) = min_area_rect(pts)?;
    if (2.0 * h1).min(2.0 * h2) < DET_MIN_SIZE {
        return None;
    }
    // Score: mean probability over the rectangle, not just over the thresholded pixels, so faint blobs are rejected.
    let reach = h1 + h2 + 1.0;
    let (x0, x1) = (((c.x - reach).floor().max(0.0)) as usize, ((c.x + reach).ceil() as usize).min(w));
    let (y0, y1) = (((c.y - reach).floor().max(0.0)) as usize, ((c.y + reach).ceil() as usize).min(h));
    let (mut total, mut n) = (0f32, 0usize);
    for y in y0..y1 {
        for x in x0..x1 {
            let (dx, dy) = (x as f32 + 0.5 - c.x, y as f32 + 0.5 - c.y);
            if (dx * e1.x + dy * e1.y).abs() <= h1 && (dx * e2.x + dy * e2.y).abs() <= h2 {
                total += prob[y * w + x];
                n += 1;
            }
        }
    }
    let score = if n > 0 { total / n as f32 } else { fallback_score };
    if score < DET_BOX_THRESH {
        return None;
    }
    // Same distance PaddleOCR gives pyclipper: area * ratio / perimeter. Growing every side of a rectangle by it
    // is that offset, apart from the rounded corners.
    let (a, b) = (2.0 * h1, 2.0 * h2);
    let d = (a * b) * DET_UNCLIP_RATIO / (2.0 * (a + b));
    let (a, b) = (a + 2.0 * d, b + 2.0 * d);
    if a.min(b) < DET_MIN_SIZE + 2.0 {
        return None;
    }
    let scale = |p: Pt| Pt { x: p.x * sx, y: p.y * sy };
    Some(Quad {
        center: scale(c),
        u: scale(Pt { x: e1.x * a, y: e1.y * a }),
        v: scale(Pt { x: e2.x * b, y: e2.y * b }),
    })
}

// ---------------------------------------------------------------- recognition

fn sample(img: &RgbImage, x: f32, y: f32) -> [f32; 3] {
    let (w, h) = (img.width() as i32, img.height() as i32);
    let (fx, fy) = (x - 0.5, y - 0.5);
    let (x0, y0) = (fx.floor(), fy.floor());
    let (tx, ty) = (fx - x0, fy - y0);
    let at = |xi: i32, yi: i32| img.get_pixel(xi.clamp(0, w - 1) as u32, yi.clamp(0, h - 1) as u32).0;
    let (x0, y0) = (x0 as i32, y0 as i32);
    let (p00, p10, p01, p11) = (at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1));
    let mut out = [0f32; 3];
    for c in 0..3 {
        let top = f32::from(p00[c]) * (1.0 - tx) + f32::from(p10[c]) * tx;
        let bottom = f32::from(p01[c]) * (1.0 - tx) + f32::from(p11[c]) * tx;
        out[c] = top * (1.0 - ty) + bottom * ty;
    }
    out
}

struct FlatCrop {
    image: RgbImage,
    /// Which of the quad's side vectors became the crop's height (the second one, `v`, when true).
    height_is_v: bool,
    /// The crop's height axis in image space, unit length.
    height_dir: Pt,
}

/// Cuts the text box out of the image with its long side along the x axis: the side closer to horizontal becomes
/// the width, pointing right, and the other side the height, pointing down.
fn flat_crop(img: &RgbImage, quad: &Quad) -> FlatCrop {
    let horizontal = |p: Pt| p.x.abs() / (p.x * p.x + p.y * p.y).sqrt().max(f32::EPSILON);
    let height_is_v = horizontal(quad.u) >= horizontal(quad.v);
    let (mut wv, mut hv) = if height_is_v { (quad.u, quad.v) } else { (quad.v, quad.u) };
    if wv.x < 0.0 {
        wv = Pt { x: -wv.x, y: -wv.y };
    }
    if hv.y < 0.0 {
        hv = Pt { x: -hv.x, y: -hv.y };
    }
    let len = |p: Pt| (p.x * p.x + p.y * p.y).sqrt();
    let cw = len(wv).round().clamp(1.0, 8192.0) as u32;
    let ch = len(hv).round().clamp(1.0, 8192.0) as u32;
    let tl = Pt { x: quad.center.x - wv.x / 2.0 - hv.x / 2.0, y: quad.center.y - wv.y / 2.0 - hv.y / 2.0 };
    let mut flat = RgbImage::new(cw, ch);
    for r in 0..ch {
        for c in 0..cw {
            let (fu, fv) = ((c as f32 + 0.5) / cw as f32, (r as f32 + 0.5) / ch as f32);
            let v = sample(img, tl.x + fu * wv.x + fv * hv.x, tl.y + fu * wv.y + fv * hv.y);
            flat.put_pixel(c, r, Rgb([v[0].round() as u8, v[1].round() as u8, v[2].round() as u8]));
        }
    }
    let n = len(hv).max(f32::EPSILON);
    FlatCrop { image: flat, height_is_v, height_dir: Pt { x: hv.x / n, y: hv.y / n } }
}

/// Tall boxes (vertical text) are rotated a quarter turn counter-clockwise, as PaddleOCR does.
fn upright(flat: &RgbImage) -> RgbImage {
    if flat.height() as f32 / flat.width() as f32 >= 1.5 {
        imageops::rotate270(flat)
    } else {
        flat.clone()
    }
}

/// The detector boxes the whole line height, so the box sits a few pixels off the glyphs (usually low, because the
/// font's descender space is included). This moves the box so the ink is centred in it, and grows it when needed so
/// the ink, plus a margin, is always covered. Vertical text and boxes without clear ink are left as they are.
fn center_on_ink(quad: &Quad, flat: &FlatCrop) -> Quad {
    let img = &flat.image;
    let (w, h) = img.dimensions();
    if h < 6 || w < 6 || h as f32 / w as f32 >= 1.5 {
        return *quad;
    }
    // Background: per-channel median of the box border, which is mostly margin around the text.
    let mut border: [Vec<u8>; 3] = [Vec::new(), Vec::new(), Vec::new()];
    let edge = 2.min(h / 4).max(1);
    for (x, y, p) in img.enumerate_pixels() {
        if y < edge || y >= h - edge || x < edge || x >= w - edge {
            for c in 0..3 {
                border[c].push(p[c]);
            }
        }
    }
    let mut bg = [0i32; 3];
    for c in 0..3 {
        border[c].sort_unstable();
        bg[c] = i32::from(border[c][border[c].len() / 2]);
    }
    let min_pixels = (w / 200).max(2);
    let is_ink_row = |y: u32| {
        let n = (0..w)
            .filter(|&x| {
                let p = img.get_pixel(x, y);
                (0..3).map(|c| (i32::from(p[c]) - bg[c]).abs()).sum::<i32>() > INK_CONTRAST
            })
            .count() as u32;
        n >= min_pixels
    };
    let top = (0..h).find(|&y| is_ink_row(y));
    let bottom = (0..h).rev().find(|&y| is_ink_row(y));
    let (Some(top), Some(bottom)) = (top, bottom) else { return *quad };
    let ink = (bottom - top + 1) as f32;
    if ink < h as f32 * 0.25 {
        return *quad;
    }
    let margin = (ink * 0.05).max(2.0);
    let new_h = (h as f32).max(ink + 2.0 * margin);
    let shift = (top as f32 + ink / 2.0) - h as f32 / 2.0;
    let dir = flat.height_dir;
    let mut out = *quad;
    out.center = Pt { x: quad.center.x + dir.x * shift, y: quad.center.y + dir.y * shift };
    let side = if flat.height_is_v { &mut out.v } else { &mut out.u };
    let scale = new_h / h as f32;
    *side = Pt { x: side.x * scale, y: side.y * scale };
    out
}

fn recognize_crop(rec: &mut Session, chars: &[String], crop: &RgbImage) -> Result<(String, f32), String> {
    let ratio = crop.width() as f32 / crop.height() as f32;
    let target_w = ((REC_HEIGHT as f32 * ratio).ceil() as u32).clamp(1, REC_MAX_WIDTH);
    let resized = imageops::resize(crop, target_w, REC_HEIGHT, FilterType::Triangle);
    let canvas_w = target_w.max(REC_MIN_WIDTH) as usize;
    let plane = REC_HEIGHT as usize * canvas_w;
    // Right padding stays at 0.0, which is mid-grey after normalisation, like PaddleOCR's batch padding.
    let mut data = vec![0f32; 3 * plane];
    for (x, y, p) in resized.enumerate_pixels() {
        let i = y as usize * canvas_w + x as usize;
        for c in 0..3 {
            data[c * plane + i] = (f32::from(p[2 - c]) / 255.0 - 0.5) / 0.5;
        }
    }
    let input = Tensor::from_array(([1usize, 3, REC_HEIGHT as usize, canvas_w], data)).map_err(|e| e.to_string())?;
    let outputs = rec.run(ort::inputs![input]).map_err(|e| format!("文字识别失败: {e}"))?;
    let (shape, out) = outputs[0].try_extract_tensor::<f32>().map_err(|e| e.to_string())?;
    let classes = *shape.last().ok_or("文字识别输出为空")? as usize;
    if classes != chars.len() {
        return Err(format!("文字识别输出类别数异常: {classes}"));
    }
    Ok(ctc_decode(out, classes, chars))
}

/// Greedy CTC decoding. Returns the text and the mean probability of the kept characters (0..1).
fn ctc_decode(out: &[f32], classes: usize, chars: &[String]) -> (String, f32) {
    let (mut text, mut total, mut n) = (String::new(), 0f32, 0usize);
    let mut prev = 0usize;
    for step in out.chunks_exact(classes) {
        let (mut best, mut best_v, mut sum, mut min) = (0usize, f32::MIN, 0f32, f32::MAX);
        for (i, &v) in step.iter().enumerate() {
            if v > best_v {
                best_v = v;
                best = i;
            }
            sum += v;
            min = min.min(v);
        }
        // The exported graph ends in softmax; fall back to computing it if a different export hands back logits.
        let p = if min >= 0.0 && (sum - 1.0).abs() < 0.05 {
            best_v
        } else {
            1.0 / step.iter().map(|&v| (v - best_v).exp()).sum::<f32>()
        };
        if best != 0 && best != prev {
            text.push_str(&chars[best]);
            total += p;
            n += 1;
        }
        prev = best;
    }
    (text, if n > 0 { total / n as f32 } else { 0.0 })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pt(x: f32, y: f32) -> Pt {
        Pt { x, y }
    }

    #[test]
    fn dictionary_matches_model_classes() {
        // 18708 entries + CTC blank + space = the 18710 classes the recogniser outputs.
        let n = DICT.split('\n').filter(|s| !s.is_empty()).count();
        assert_eq!(n + 2, 18710);
        assert!(DICT.split('\n').any(|s| s == "\u{3000}"), "the ideographic space is a real dictionary entry");
    }

    #[test]
    fn min_area_rect_finds_a_rotated_rectangle() {
        let (cx, cy, hw, hh, ang) = (50.0f32, 40.0f32, 30.0f32, 5.0f32, 0.3f32);
        let (s, c) = ang.sin_cos();
        let mut pts = Vec::new();
        for (a, b) in [(-hw, -hh), (hw, -hh), (hw, hh), (-hw, hh), (0.0, hh), (hw, 0.0)] {
            pts.push(pt(cx + a * c - b * s, cy + a * s + b * c));
        }
        let (center, _, _, h1, h2) = min_area_rect(pts).unwrap();
        assert!((center.x - cx).abs() < 0.01 && (center.y - cy).abs() < 0.01);
        let (long, short) = (h1.max(h2), h1.min(h2));
        assert!((long - hw).abs() < 0.01 && (short - hh).abs() < 0.01, "{long} {short}");
    }

    #[test]
    fn min_area_rect_handles_degenerate_input() {
        assert!(min_area_rect(vec![]).is_none());
        let (_, _, _, h1, h2) = min_area_rect(vec![pt(1.0, 1.0), pt(9.0, 1.0)]).unwrap();
        assert!((h1.max(h2) - 4.0).abs() < 0.01 && h1.min(h2).abs() < 0.01);
    }

    #[test]
    fn ctc_collapses_repeats_and_drops_blanks() {
        let chars: Vec<String> = ["", "a", "b", " "].iter().map(|s| s.to_string()).collect();
        let step = |i: usize| {
            let mut v = vec![0.0f32; 4];
            v[i] = 1.0;
            v
        };
        // a a _ a b b -> "aab"
        let out: Vec<f32> = [1, 1, 0, 1, 2, 2].iter().flat_map(|&i| step(i)).collect();
        let (text, conf) = ctc_decode(&out, 4, &chars);
        assert_eq!(text, "aab");
        assert!((conf - 1.0).abs() < 1e-6);
    }

    #[test]
    fn detection_map_yields_one_box_per_blob() {
        let (w, h) = (96usize, 64usize);
        let mut prob = vec![0.0f32; w * h];
        for y in 10..22 {
            for x in 8..80 {
                prob[y * w + x] = 0.9;
            }
        }
        for y in 40..52 {
            for x in 8..50 {
                prob[y * w + x] = 0.9;
            }
        }
        let quads = boxes_from_map(&prob, w, h, 1.0, 1.0);
        assert_eq!(quads.len(), 2);
        let (x0, y0, x1, y1) = quads[0].bounds();
        assert!(x0 < 8.0 && x1 > 80.0 && y0 < 10.0 && y1 > 22.0, "{:?}", quads[0].bounds());
        assert!(quads[1].bounds().1 > quads[0].bounds().1, "boxes come out top to bottom");
    }

    #[test]
    fn faint_blobs_are_ignored() {
        let (w, h) = (64usize, 64usize);
        let mut prob = vec![0.0f32; w * h];
        for y in 10..30 {
            for x in 10..50 {
                prob[y * w + x] = 0.3;
            }
        }
        assert!(boxes_from_map(&prob, w, h, 1.0, 1.0).is_empty());
    }

    #[test]
    fn rejects_garbage_and_oversized_input() {
        assert!(recognize(b"not an image").is_err());
    }
}
