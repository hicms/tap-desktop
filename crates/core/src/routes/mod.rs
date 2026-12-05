pub mod auth;
pub mod docs;
pub mod engines;
pub mod glossaries;
pub mod graphics;
pub mod history;
pub mod misc;
pub mod ocr;
pub mod styles;
pub mod translate;

use crate::state::AppState;
use axum::extract::DefaultBodyLimit;
use axum::routing::{delete, get, post, put};
use axum::Router;

pub fn api_routes() -> Router<AppState> {
    Router::new()
        .route("/api/auth/send-code", post(auth::send_code))
        .route("/api/auth/login", post(auth::login))
        .route("/api/auth/reset-password", post(auth::reset_password))
        .route("/api/auth/logout", post(auth::logout))
        .route("/api/me", get(auth::me).patch(auth::patch_me).delete(auth::delete_me))
        .route("/api/me/password", post(auth::change_password))
        .route("/api/config", get(misc::config))
        .route("/api/feedback", post(misc::feedback))
        .route("/api/detect", post(misc::detect))
        .route("/api/engines", get(engines::list).post(engines::create))
        .route("/api/engines/test", post(engines::test))
        .route("/api/engines/{id}", put(engines::update).delete(engines::remove))
        .route("/api/translate", post(translate::translate))
        .route("/api/translate/batch", post(translate::batch))
        .route("/api/explain", post(translate::explain_route))
        .route("/api/history", get(history::list_history).delete(history::clear_history))
        .route("/api/history/{id}", delete(history::delete_history))
        .route("/api/favorites", get(history::list_favorites).post(history::add_favorite))
        .route("/api/favorites/{id}", delete(history::delete_favorite))
        .route("/api/styles", get(styles::list).post(styles::create))
        .route("/api/styles/{id}", put(styles::update).delete(styles::remove))
        .route("/api/glossaries/common", get(glossaries::list_common))
        .route("/api/glossaries/common/{id}/add", post(glossaries::add_common))
        .route("/api/glossaries/redeem", post(glossaries::redeem))
        .route("/api/glossaries", get(glossaries::list).post(glossaries::create))
        .route("/api/glossaries/{id}", put(glossaries::update).delete(glossaries::remove))
        .route("/api/glossaries/{id}/entries", get(glossaries::list_entries).post(glossaries::add_entry))
        .route("/api/glossaries/{id}/entries/{eid}", put(glossaries::update_entry).delete(glossaries::delete_entry))
        .route("/api/glossaries/{id}/import", post(glossaries::import))
        .route("/api/glossaries/{id}/export", get(glossaries::export))
        .route("/api/glossaries/{id}/share", post(glossaries::share))
        .route("/api/graphics", get(graphics::list).post(graphics::create))
        .route("/api/graphics/{id}", get(graphics::get).put(graphics::rename).delete(graphics::remove))
        .route(
            "/api/graphics/{id}/pages",
            post(graphics::add_page).layer(DefaultBodyLimit::max(graphics::MAX_IMAGE + 2 * 1024 * 1024)),
        )
        .route("/api/graphics/{id}/pages/{pageId}", put(graphics::update_page).delete(graphics::remove_page))
        .route("/api/ocr", post(ocr::recognize).layer(DefaultBodyLimit::max(graphics::MAX_IMAGE + 2 * 1024 * 1024)))
        .route("/api/docs", get(docs::list).post(docs::create).layer(DefaultBodyLimit::max(docs::MAX_UPLOAD + 2 * 1024 * 1024)))
        .route("/api/docs/url", post(docs::create_from_url))
        .route("/api/docs/{id}", get(docs::get).delete(docs::remove))
        .route("/api/docs/{id}/retranslate", post(docs::retranslate))
        .route("/api/docs/{id}/paragraphs/{index}", put(docs::update_paragraph))
        .route("/api/docs/{id}/download", get(docs::download))
}
