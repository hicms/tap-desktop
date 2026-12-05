//! A bare Win32 window shown while WebView2 starts: a webview cannot paint before it exists, and that start takes
//! about a second. It is frameless like the main window, with its size and position, and shows the logo breathing, so the swap to
//! the real window is not visible as a second window.

#[cfg(windows)]
mod imp {
    use std::f32::consts::TAU;
    use std::mem::{size_of, zeroed};
    use std::ptr::{null, null_mut};
    use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
    use std::sync::Mutex;
    use std::time::Instant;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Dwm::{DwmFlush, DwmSetWindowAttribute, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_ROUND};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, CreateBitmap, CreateSolidBrush, DeleteObject, EndPaint, ExcludeClipRect, FillRect, GetDC, GetDeviceCaps, ReleaseDC,
        RestoreDC, SaveDC, SetDIBitsToDevice, UpdateWindow, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, LOGPIXELSX, PAINTSTRUCT,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateIconIndirect, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetClientRect, GetMessageW, PostMessageW,
        PostQuitMessage, RegisterClassW, SendMessageW, ShowWindow, SystemParametersInfoW, TranslateMessage, ICONINFO, ICON_BIG, ICON_SMALL,
        MSG, SPI_GETWORKAREA, SW_SHOW, WM_APP, WM_CLOSE, WM_DESTROY, WM_ERASEBKGND, WM_PAINT, WM_SETICON, WNDCLASSW, WS_POPUP, WS_VISIBLE,
    };

    // Must match the main window's inner size and the page background (#f7f9fa; COLORREF is 0x00BBGGRR).
    const INNER: (f32, f32) = (1280.0, 860.0);
    const BACKGROUND: u32 = 0x00FA_F9F7;
    const BG: [f32; 3] = [247.0, 249.0, 250.0];
    const ACCENT: [f32; 3] = [0.0, 194.0, 39.0];
    const LOGO: f32 = 200.0;
    const SWELL: f32 = 0.07;
    const CYCLE_SECS: f32 = 1.8;
    const WM_DISMISS: u32 = WM_APP + 1;

    static WINDOW: AtomicIsize = AtomicIsize::new(0);
    static ORIGIN_X: AtomicIsize = AtomicIsize::new(0);
    static ORIGIN_Y: AtomicIsize = AtomicIsize::new(0);
    static STOP: AtomicBool = AtomicBool::new(false);
    /// The latest rendered frame (BGRA, `Animation::boxed` square), for repaints the animation thread did not trigger.
    static LAST: Mutex<Vec<u8>> = Mutex::new(Vec::new());
    static BOX: AtomicIsize = AtomicIsize::new(0);

    /// Area-averaged downscale of straight-alpha RGBA, so the logo is smooth at any size instead of GDI's jagged stretch.
    fn resize(rgba: &[u8], width: u32, height: u32, to: u32) -> Vec<u8> {
        let (sw, sh, to) = (width as usize, height as usize, to as usize);
        let mut out = vec![0u8; to * to * 4];
        for dy in 0..to {
            let (y0, y1) = (dy as f32 * sh as f32 / to as f32, (dy + 1) as f32 * sh as f32 / to as f32);
            for dx in 0..to {
                let (x0, x1) = (dx as f32 * sw as f32 / to as f32, (dx + 1) as f32 * sw as f32 / to as f32);
                let (mut r, mut g, mut b, mut a, mut total) = (0.0f32, 0.0f32, 0.0f32, 0.0f32, 0.0f32);
                for sy in y0 as usize..(y1.ceil() as usize).min(sh) {
                    let wy = ((sy + 1) as f32).min(y1) - (sy as f32).max(y0);
                    for sx in x0 as usize..(x1.ceil() as usize).min(sw) {
                        let w = wy * (((sx + 1) as f32).min(x1) - (sx as f32).max(x0));
                        let p = &rgba[(sy * sw + sx) * 4..][..4];
                        let alpha = p[3] as f32 / 255.0;
                        r += p[0] as f32 * alpha * w;
                        g += p[1] as f32 * alpha * w;
                        b += p[2] as f32 * alpha * w;
                        a += alpha * w;
                        total += w;
                    }
                }
                let o = &mut out[(dy * to + dx) * 4..][..4];
                if a > 0.0 {
                    o[0] = (r / a).round() as u8;
                    o[1] = (g / a).round() as u8;
                    o[2] = (b / a).round() as u8;
                    o[3] = (a / total * 255.0).round() as u8;
                }
            }
        }
        out
    }

    fn blur_line(line: &mut [f32], tmp: &mut [f32], r: usize) {
        let n = line.len();
        let win = (2 * r + 1) as f32;
        let mut sum: f32 = line[..=r.min(n - 1)].iter().sum();
        for i in 0..n {
            tmp[i] = sum / win;
            if i + r + 1 < n {
                sum += line[i + r + 1];
            }
            if i >= r {
                sum -= line[i - r];
            }
        }
        line.copy_from_slice(&tmp[..n]);
    }

    fn box_blur(plane: &mut [f32], n: usize, radius: usize, passes: usize) {
        let mut tmp = vec![0f32; n];
        let mut col = vec![0f32; n];
        for _ in 0..passes {
            for row in plane.chunks_exact_mut(n) {
                blur_line(row, &mut tmp, radius);
            }
            for x in 0..n {
                for y in 0..n {
                    col[y] = plane[y * n + x];
                }
                blur_line(&mut col, &mut tmp, radius);
                for y in 0..n {
                    plane[y * n + x] = col[y];
                }
            }
        }
    }

    /// Everything a frame needs that does not change between frames. A frame is then rendered at a fractional size,
    /// every time it is shown, so the swell has no whole-pixel steps and no precomputed frame rate.
    struct Animation {
        boxed: usize,
        side: f32,
        /// The logo at twice its largest size, premultiplied, to be sampled bilinearly.
        mip: Vec<[f32; 4]>,
        mip_side: usize,
        /// The blurred silhouette the glow is drawn from, 0..1.
        glow: Vec<f32>,
    }

    fn sample(mip: &[[f32; 4]], n: usize, u: f32, v: f32) -> [f32; 4] {
        let (fx, fy) = (u - 0.5, v - 0.5);
        let (x0, y0) = (fx.floor(), fy.floor());
        let (tx, ty) = (fx - x0, fy - y0);
        let at = |x: i32, y: i32| -> [f32; 4] {
            if x < 0 || y < 0 || x >= n as i32 || y >= n as i32 {
                [0.0; 4]
            } else {
                mip[y as usize * n + x as usize]
            }
        };
        let (a, b, c, d) = (at(x0 as i32, y0 as i32), at(x0 as i32 + 1, y0 as i32), at(x0 as i32, y0 as i32 + 1), at(x0 as i32 + 1, y0 as i32 + 1));
        let mut out = [0.0; 4];
        for k in 0..4 {
            out[k] = (a[k] * (1.0 - tx) + b[k] * tx) * (1.0 - ty) + (c[k] * (1.0 - tx) + d[k] * tx) * ty;
        }
        out
    }

    impl Animation {
        fn new(rgba: &[u8], src_side: u32, side: u32, boxed: u32, dpi_scale: f32) -> Self {
            let mip_side = ((side as f32 * (1.0 + SWELL)).ceil() as usize) * 2;
            let mip: Vec<[f32; 4]> = resize(rgba, src_side, src_side, mip_side as u32)
                .as_chunks::<4>()
                .0
                .iter()
                .map(|p| {
                    let a = p[3] as f32 / 255.0;
                    [p[0] as f32 * a, p[1] as f32 * a, p[2] as f32 * a, a]
                })
                .collect();
            let bs = boxed as usize;
            let (half, drop) = (bs as f32 / 2.0, 6.0 * dpi_scale);
            let mut glow = vec![0f32; bs * bs];
            for y in 0..bs {
                for x in 0..bs {
                    let u = (x as f32 + 0.5 - half) / side as f32 * mip_side as f32 + mip_side as f32 / 2.0;
                    let v = (y as f32 + 0.5 - half - drop) / side as f32 * mip_side as f32 + mip_side as f32 / 2.0;
                    glow[y * bs + x] = sample(&mip, mip_side, u, v)[3];
                }
            }
            box_blur(&mut glow, bs, ((7.0 * dpi_scale) as usize).max(1), 2);
            Animation { boxed: bs, side: side as f32, mip, mip_side, glow }
        }

        /// Renders the frame at `phase` (0..1 around one breath) as opaque BGRA into `out`.
        fn render(&self, phase: f32, out: &mut [u8]) {
            // A frame has to fit in one display refresh, so the rows are shared between a few threads.
            const WORKERS: usize = 4;
            let swell = 0.5 - 0.5 * (phase * TAU).cos();
            let rows = self.boxed.div_ceil(WORKERS);
            std::thread::scope(|scope| {
                for (i, chunk) in out.chunks_mut(rows * self.boxed * 4).enumerate() {
                    scope.spawn(move || self.render_rows(swell, i * rows, chunk));
                }
            });
        }

        /// The rows starting at `first` for a breath at `swell` (0 = resting, 1 = fullest).
        fn render_rows(&self, swell: f32, first: usize, out: &mut [u8]) {
            let size = self.side * (1.0 + SWELL * swell);
            let glow = 0.25 + 0.2 * swell;
            let (bs, half) = (self.boxed, self.boxed as f32 / 2.0);
            let to_mip = self.mip_side as f32 / size;
            let mid = self.mip_side as f32 / 2.0;
            for (row, line) in out.chunks_exact_mut(bs * 4).enumerate() {
                let y = first + row;
                let v = (y as f32 + 0.5 - half) * to_mip + mid;
                for x in 0..bs {
                    let ga = self.glow[y * bs + x] * glow;
                    let mut c = [0f32; 3];
                    for k in 0..3 {
                        c[k] = BG[k] * (1.0 - ga) + ACCENT[k] * ga;
                    }
                    let u = (x as f32 + 0.5 - half) * to_mip + mid;
                    if u > -1.0 && v > -1.0 && u < self.mip_side as f32 + 1.0 && v < self.mip_side as f32 + 1.0 {
                        let p = sample(&self.mip, self.mip_side, u, v);
                        for k in 0..3 {
                            c[k] = p[k] + c[k] * (1.0 - p[3]);
                        }
                    }
                    let o = &mut line[x * 4..][..4];
                    o[0] = c[2].round() as u8;
                    o[1] = c[1].round() as u8;
                    o[2] = c[0].round() as u8;
                    o[3] = 255;
                }
            }
        }
    }

    unsafe fn blit(dc: windows_sys::Win32::Graphics::Gdi::HDC, at: &RECT, bgra: &[u8]) {
        let side = at.right - at.left;
        let mut info: BITMAPINFO = zeroed();
        info.bmiHeader = BITMAPINFOHEADER {
            biSize: size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: side,
            biHeight: -side,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: 0,
            biSizeImage: 0,
            biXPelsPerMeter: 0,
            biYPelsPerMeter: 0,
            biClrUsed: 0,
            biClrImportant: 0,
        };
        SetDIBitsToDevice(dc, at.left, at.top, side as u32, side as u32, 0, 0, 0, side as u32, bgra.as_ptr().cast(), &info, DIB_RGB_COLORS);
    }

    unsafe fn icon_from_rgba(rgba: &[u8], side: u32) -> isize {
        let mut bgra = rgba.to_vec();
        for px in bgra.as_chunks_mut::<4>().0 {
            px.swap(0, 2);
        }
        let color = CreateBitmap(side as i32, side as i32, 1, 32, bgra.as_ptr().cast());
        let mask = CreateBitmap(side as i32, side as i32, 1, 1, null());
        let info = ICONINFO { fIcon: 1, xHotspot: 0, yHotspot: 0, hbmMask: mask, hbmColor: color };
        let icon = CreateIconIndirect(&info);
        DeleteObject(color);
        DeleteObject(mask);
        icon as isize
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }

    fn logo_rect(hwnd: HWND) -> RECT {
        let mut client: RECT = unsafe { zeroed() };
        unsafe { GetClientRect(hwnd, &mut client) };
        let b = BOX.load(Ordering::SeqCst) as i32;
        let (x, y) = ((client.right - client.left - b) / 2, (client.bottom - client.top - b) / 2);
        RECT { left: x, top: y, right: x + b, bottom: y + b }
    }

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_ERASEBKGND => 1,
            WM_PAINT => {
                let mut ps: PAINTSTRUCT = zeroed();
                let dc = BeginPaint(hwnd, &mut ps);
                let r = logo_rect(hwnd);
                // The frame carries its own background, so the margin is filled around it, never under it.
                let saved = SaveDC(dc);
                ExcludeClipRect(dc, r.left, r.top, r.right, r.bottom);
                let brush = CreateSolidBrush(BACKGROUND);
                FillRect(dc, &ps.rcPaint, brush);
                DeleteObject(brush);
                RestoreDC(dc, saved);
                let last = LAST.lock().unwrap_or_else(|e| e.into_inner());
                if !last.is_empty() {
                    blit(dc, &r, &last);
                }
                EndPaint(hwnd, &ps);
                0
            }
            // The page takes over within a couple of seconds; a click on close would only get in the way.
            WM_CLOSE => 0,
            WM_DISMISS => {
                DestroyWindow(hwnd);
                0
            }
            WM_DESTROY => {
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    pub fn show(rgba: Vec<u8>, width: u32, _height: u32) {
        // Process-wide and before any window exists, so the sizes below are real pixels and match the main window.
        unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
        std::thread::spawn(move || unsafe {
            let screen = GetDC(null_mut());
            let dpi = GetDeviceCaps(screen, LOGPIXELSX as i32);
            ReleaseDC(null_mut(), screen);
            let scale = dpi as f32 / 96.0;
            let side = (LOGO * scale) as u32;
            let boxed = (side as f32 * 1.5) as u32;
            BOX.store(boxed as isize, Ordering::SeqCst);

            let animation = Animation::new(&rgba, width, side, boxed, scale);
            let mut frame = vec![255u8; boxed as usize * boxed as usize * 4];
            animation.render(0.0, &mut frame);
            *LAST.lock().unwrap_or_else(|e| e.into_inner()) = frame.clone();

            let small = icon_from_rgba(&resize(&rgba, width, width, 32), 32);
            let big = icon_from_rgba(&resize(&rgba, width, width, 64), 64);

            // No frame, so the window is exactly the main window's inner size.
            let style = WS_POPUP | WS_VISIBLE;
            let (w, h) = ((INNER.0 * scale) as i32, (INNER.1 * scale) as i32);
            let mut work: RECT = zeroed();
            SystemParametersInfoW(SPI_GETWORKAREA, 0, (&mut work as *mut RECT).cast(), 0);
            let x = work.left + (work.right - work.left - w) / 2;
            let y = work.top + (work.bottom - work.top - h) / 2;
            ORIGIN_X.store(x as isize, Ordering::SeqCst);
            ORIGIN_Y.store(y as isize, Ordering::SeqCst);

            let instance = GetModuleHandleW(null());
            let class = wide("YunyiSplash");
            let mut wc: WNDCLASSW = zeroed();
            wc.lpfnWndProc = Some(proc);
            wc.hInstance = instance;
            wc.lpszClassName = class.as_ptr();
            RegisterClassW(&wc);
            let title = wide("云译");
            let hwnd = CreateWindowExW(0, class.as_ptr(), title.as_ptr(), style, x, y, w, h, null_mut(), null_mut(), instance, null());
            if hwnd.is_null() {
                return;
            }
            // The main window gets rounded corners from Windows 11 automatically; a popup has to ask for them.
            let round = DWMWCP_ROUND;
            DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE as u32, (&round as *const i32).cast(), size_of::<i32>() as u32);
            SendMessageW(hwnd, WM_SETICON, ICON_BIG as usize, big);
            SendMessageW(hwnd, WM_SETICON, ICON_SMALL as usize, small);
            WINDOW.store(hwnd as isize, Ordering::SeqCst);
            ShowWindow(hwnd, SW_SHOW);
            UpdateWindow(hwnd);

            // Frames are drawn straight to the window and paced by the compositor, not by a timer, which only ticks
            // about every 15 ms and makes the motion stutter.
            let target = hwnd as isize;
            std::thread::spawn(move || {
                let hwnd = target as HWND;
                let begin = Instant::now();
                while !STOP.load(Ordering::SeqCst) {
                    animation.render(begin.elapsed().as_secs_f32() / CYCLE_SECS % 1.0, &mut frame);
                    let dc = GetDC(hwnd);
                    if dc.is_null() {
                        break;
                    }
                    blit(dc, &logo_rect(hwnd), &frame);
                    ReleaseDC(hwnd, dc);
                    std::mem::swap(&mut *LAST.lock().unwrap_or_else(|e| e.into_inner()), &mut frame);
                    if DwmFlush() < 0 {
                        std::thread::sleep(std::time::Duration::from_millis(8));
                    }
                }
            });

            let mut msg: MSG = zeroed();
            while GetMessageW(&mut msg, null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        });
    }

    /// Top-left of the splash window in screen pixels, or `None` if it never came up.
    pub fn origin() -> Option<(i32, i32)> {
        (WINDOW.load(Ordering::SeqCst) != 0).then(|| (ORIGIN_X.load(Ordering::SeqCst) as i32, ORIGIN_Y.load(Ordering::SeqCst) as i32))
    }

    pub fn close() {
        STOP.store(true, Ordering::SeqCst);
        let hwnd = WINDOW.swap(0, Ordering::SeqCst);
        if hwnd != 0 {
            unsafe { PostMessageW(hwnd as HWND, WM_DISMISS, 0, 0) };
        }
    }
}

#[cfg(windows)]
pub use imp::{close, origin, show};

#[cfg(not(windows))]
pub fn show(_rgba: Vec<u8>, _width: u32, _height: u32) {}

#[cfg(not(windows))]
pub fn origin() -> Option<(i32, i32)> {
    None
}

#[cfg(not(windows))]
pub fn close() {}
