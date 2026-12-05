use std::path::Path;
use yunyi_core::app::build_app;
use yunyi_core::config::Config;
use yunyi_core::state::AppState;

fn listen_port() -> u16 {
    match std::env::var("PORT") {
        Ok(v) if !v.trim().is_empty() => v.trim().parse().unwrap_or(8787),
        _ => 8787,
    }
}

#[tokio::main]
async fn main() {
    let mut cfg = Config::from_env();
    let dist = std::path::absolute(Path::new("dist")).unwrap_or_else(|_| "dist".into());
    if dist.join("index.html").is_file() {
        cfg.dist_dir = Some(dist);
    }
    let state = match AppState::new(cfg) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("[server] failed to start: {}", e.message);
            std::process::exit(1);
        }
    };
    let app = build_app(state);
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", listen_port())).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("[server] cannot listen: {e}");
            std::process::exit(1);
        }
    };
    let addr = listener.local_addr().expect("local addr");
    println!("[server] listening on http://127.0.0.1:{}", addr.port());
    let service = axum::ServiceExt::<axum::extract::Request>::into_make_service(app);
    let serve = axum::serve(listener, service).with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    });
    if let Err(e) = serve.await {
        eprintln!("[server] error: {e}");
        std::process::exit(1);
    }
}
