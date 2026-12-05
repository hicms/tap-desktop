# Local API contract

All endpoints are under `/api`, JSON in/out, UTF-8. Auth: `Authorization: Bearer <token>`.
Errors: HTTP status + `{ "error": { "code": "string", "message": "中文提示" } }`. 401 = not logged in (`code: "unauthorized"`), 404, 400 (`bad_request`).
Guests (no token) may use: config, detect, feedback. Translate, batch and explain need a login and at least one engine (otherwise 400 `no_engine`). Everything that persists per user needs a token.
Timestamps are epoch milliseconds. Ids are strings.

## Config
- GET /api/config -> { languages: Language[], models: ModelOption[], builtinStyles: StyleItem[], glossaryCategories: GlossaryCategory[] }

## Engines (login required; the API key is write-only)
- GET /api/engines -> { items: [{ id, name, baseUrl, model, hasKey, keyHint, isDefault, createdAt }] }
- POST /api/engines { name, baseUrl, model, apiKey?, isDefault? } -> { item } (first engine becomes the default; max 10; a pasted `/chat/completions` suffix is stripped)
- PUT /api/engines/:id { same fields } -> { item } (empty/missing apiKey keeps the stored key)
- DELETE /api/engines/:id -> { ok } (the default moves to the oldest remaining engine)
- POST /api/engines/test { id?, baseUrl, model, apiKey? } -> { ok, sample } (translates "Hello" with the engine as typed; `id` lets an empty key fall back to the stored one)

## Auth (demo mode: every verification code is "000000")
- POST /api/auth/send-code { target, channel: "sms"|"email", purpose?: "login"|"reset" } -> { ok: true, hint: "演示环境验证码固定为 000000" }
- POST /api/auth/login { channel: "sms"|"email"|"password", account, code?, password? } -> { token, user }. sms/email auto-register. channel=password requires an existing password.
- POST /api/auth/reset-password { account, code, password } -> { ok: true }
- POST /api/auth/logout -> { ok: true }
- GET /api/me -> { user: User }
- PATCH /api/me { nickname? } -> { user }
- POST /api/me/password { oldPassword?, password } -> { ok: true } (oldPassword required only when hasPassword)
- DELETE /api/me -> { ok: true } (deletes account + data)

## Translate
- POST /api/translate { text, from ("auto" allowed), to, model? (translation mode), engineId?, styleId?, glossaryId?, stream?: boolean }
  - stream=false -> { translation, from (detected code), model, historyId? }
  - stream=true -> text/event-stream; events: `data: {"delta":"..."}`, final `data: {"done":true,"from":"en","historyId":"..."}`, error `data: {"error":"msg"}`. 
  - Persists to history only when logged in.
- POST /api/translate/batch { texts: string[], from, to, model?, engineId?, glossaryId?, styleId? } -> { translations: string[], from } (used by image translation).
- POST /api/explain { text, to, engineId? } -> { markdown: string } (AI 释义/云释义)
- POST /api/detect { text } -> { lang }

## History / Favorites (login required)
- GET /api/history?type=text|doc|image|graphic|web&q=&page=1&pageSize=20 -> { items: HistoryItem[], total }
- DELETE /api/history/:id -> { ok } ; DELETE /api/history -> { ok } (clear all)
- GET /api/favorites?q=&page=&pageSize= -> { items: Favorite[], total }
- POST /api/favorites { src, dst, from, to } -> { favorite } ; DELETE /api/favorites/:id -> { ok }

## Styles (custom translation styles; login required for write)
- GET /api/styles -> { items: StyleItem[] } (builtin + user's)
- POST /api/styles { name, emoji, prompt } -> { item } ; PUT /api/styles/:id ; DELETE /api/styles/:id

## Glossaries (术语库; login required)
- GET /api/glossaries -> { items: Glossary[] } (each has entryCount)
- POST /api/glossaries { name, from, to, description? } -> { item }
- PUT /api/glossaries/:id { name?, from?, to?, description? } ; DELETE /api/glossaries/:id
- GET /api/glossaries/:id/entries?q=&page=&pageSize= -> { items: GlossaryEntry[], total }
- POST /api/glossaries/:id/entries { src, dst } -> { item } ; PUT /api/glossaries/:id/entries/:eid ; DELETE /api/glossaries/:id/entries/:eid
- POST /api/glossaries/:id/import { csv: string } (lines "src,dst") -> { imported: number }
- GET /api/glossaries/:id/export -> text/csv attachment
- POST /api/glossaries/:id/share -> { code } ; POST /api/glossaries/redeem { code } -> { item } (copies glossary to current user)
- GET /api/glossaries/common -> { items: { id, name, nameZh, from, to, entryCount }[] } builtin common dictionaries; POST /api/glossaries/common/:id/add -> { item } (copy into user's)

## Documents / web pages / PDF links / subtitles (login required). Unified pipeline.
Doc kinds: "doc" (txt, md, srt, vtt, html, docx, pdf upload), "pdf" (pdf by URL), "web" (webpage by URL). Max upload 20MB.
- POST /api/docs multipart (file, from, to, model?, engineId?, glossaryId?, styleId?) -> { doc: DocRecord } (status "queued"→"processing"→"done"|"failed", processed in background)
- POST /api/docs/url { url, kind: "pdf"|"web", from, to, model?, engineId?, glossaryId?, styleId? } -> { doc: DocRecord }
- GET /api/docs?kind=&q=&page=&pageSize= -> { items: DocRecord[], total }
- GET /api/docs/:id -> { doc: DocRecord, paragraphs: Paragraph[] } (paragraphs fill in as processing progresses; poll every ~1s while status is queued/processing)
- POST /api/docs/:id/retranslate { model?, engineId?, glossaryId?, styleId?, to? } -> { doc }
- PUT /api/docs/:id/paragraphs/:index { dst } -> { ok } (manual edit)
- DELETE /api/docs/:id -> { ok }
- GET /api/docs/:id/download?mode=translated|bilingual&format=txt|md|html|srt|docx -> attachment (srt only for kind srt/vtt; default format by source; docx only when requested)

## Graphics (图文/image translation records; login required)
OCR runs on the client (PP-OCRv6 via `POST /api/ocr`, tesseract.js as the fallback) and produces regions; server stores pages and files.
- GET /api/graphics -> { items: GraphicProject[] }
- POST /api/graphics { title, from, to } -> { item }
- GET /api/graphics/:id -> { item, pages: GraphicPage[] }
- POST /api/graphics/:id/pages multipart (image, width, height) -> { page } (stores file; image served at /files/<path>)
- PUT /api/graphics/:id/pages/:pageId { regions: Region[], status } -> { page }
- DELETE /api/graphics/:id/pages/:pageId ; DELETE /api/graphics/:id ; PUT /api/graphics/:id { title }

## OCR (login required)
- POST /api/ocr multipart (image: png/jpeg/webp/gif/bmp, max 15 MB) -> { width, height, lines: [{ text, confidence (0..100), x, y, w, h }] } — text lines in reading order, boxes in pixels of the uploaded image. Runs PP-OCRv6 (small) locally via ONNX Runtime; the models are compiled into the binary. Reads Chinese, Japanese and Latin-script text. Undecodable image -> 502 "engine_error"; no file -> 400.
- Single image translate page uses these endpoints too (project with 1 page, type kind "image").

## Misc
- POST /api/feedback { content, contact? } -> { ok }
- GET /files/* static uploads.

## Types (also in src/types.ts)
See src/types.ts; it is the source of truth for field names.

## Transport
The same routes are reachable two ways. Browser: HTTP. Desktop app: no port is opened; `src/lib/transport.ts` sends `/api/...` requests through the Tauri commands `api_call` (everything except SSE) and `api_stream` (SSE) and rebuilds a standard `Response`. Frame returned by the commands: `[u32 BE header length][JSON {"status":..,"headers":[[name,value]..]}][body]` (pinned by `tests/fixtures/ipc-frames.json`). Only paths under `/api/` are accepted. Uploaded images (`/files/...`) are read through the `yunyi` URI scheme. Downloads in the desktop app are fetched with the Bearer token and saved through a native save dialog; in the browser they are links carrying `?token=`.

Differences from the old Node server: route matching is case sensitive; `PORT=0` picks a random port; the built front-end is served whenever `./dist/index.html` exists; a malformed multipart body answers 400; HTTP Range requests are not supported; PDF text comes from pdfium, so paragraph boundaries can differ slightly from pdf.js.
