#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod commands;
mod paths;
mod splash;

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use yunyi_core::ipc::Ipc;
use yunyi_core::state::AppState;

fn main() {
    let context = tauri::generate_context!();
    if let Ok(logo) = tauri::image::Image::from_bytes(include_bytes!("../../public/illustrations/logo.png")) {
        splash::show(logo.rgba().to_vec(), logo.width(), logo.height());
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("yunyi", commands::file_protocol)
        .invoke_handler(tauri::generate_handler![commands::api_call, commands::api_stream, commands::api_cancel, commands::save_download, commands::show_main_window])
        .setup(|app| {
            let cfg = paths::load_config(app.handle())?;
            // The state spawns background work (unfinished documents resume), so it needs the runtime.
            let state = tauri::async_runtime::block_on(async { AppState::new(cfg) }).map_err(|e| e.message)?;
            app.manage(Ipc::new(state.clone()));
            app.manage(state);
            // Created here, not from the config, so the state above exists before the page can ask for anything.
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
                .title("云译")
                .decorations(false)
                .inner_size(1280.0, 860.0)
                .min_inner_size(960.0, 640.0)
                .visible(false)
                .skip_taskbar(true)
                .build()?;
            // A hidden WebView2 does not paint. Once the webview exists the window is shown off-screen so the page can
            // paint, then moved into view by show_main_window. Showing it in place would open on a blank frame.
            window.set_position(tauri::LogicalPosition::new(-20000.0, -20000.0))?;
            window.show()?;
            // If the page never reports in (a script error, a blocked load), the window must still appear.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(6));
                commands::show_main_window(handle);
            });
            Ok(())
        })
        .run(context)
        .expect("failed to run the desktop app");
}
