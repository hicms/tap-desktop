# Project context (read first)

Goal: a fully working local translation app with its own branding "云译". Everything must work from the UI against a local backend. Use only self-made assets; use Astryx components and simple self-made icons/emoji.

Stack
- Frontend: Vite + React 19 + TypeScript + react-router-dom 7 + Astryx design system (@astryxdesign/core, theme-neutral). Entry src/main.tsx, shell src/App.tsx (TopNav, ModeTabs, Footer, routes already wired, each page is a lazy default export in src/pages/<Name>.tsx).
- Backend: Rust (axum + rusqlite) in `crates/core` (routes under `crates/core/src/routes`), standalone process `crates/server`. Run: `pnpm dev:api` (uses .env; PORT=8787). Vite proxies /api and /files to it. Desktop shell: Tauri in `src-tauri` (no HTTP port; requests go through `src/lib/transport.ts` → Tauri commands → `yunyi_core::ipc`). Frontend code must call the backend only through `src/api.ts` / `src/lib/transport.ts` (`apiFetch`, `fileUrl`, `saveBlob`), never plain `fetch('/api/...')` or `<a href>` downloads.
- Translation engines: per-account rows in the `engines` table (OpenAI-compatible base URL, model, API key), managed in Settings → 翻译引擎 via /api/engines. No MT_* env vars. Requests pick one with `engineId`, otherwise the account's default. The API key stays in the backend: never return it to the front end, never log it. "Translation mode" (`model` field: hy-mt3 / literal / fluent) is only a prompt preset, independent of the engine. Reference model Hy-MT3 (Tencent Hunyuan MT, small 7B translation model).
- API contract: docs/API.md (endpoints) and src/types.ts + src/api.ts (typed client; frontend must use it; extend src/api.ts only by appending new functions, never rename existing ones; if the contract needs a change, make the minimal compatible addition and mention it in your report).
- Auth/config contexts: src/auth.tsx (useAuth: user, requireLogin(), openLogin(), refresh(), setUser), src/config.tsx (useConfig: languages, models, builtinStyles...).

Astryx rules (see AGENTS.md)
- No raw <div>/<span>; use VStack/HStack/Card/Text/Heading/Button/etc. Props: text goes in `label` for Button/Badge/Tab; booleans are `isX`; inputs take `value`/`onChange`.
- Look up components before use: `pnpm exec astryx component <Name> --props` (several names allowed), `pnpm exec astryx component --list`, `pnpm exec astryx template --list --type page`, `pnpm exec astryx docs`. Import each from its own path, e.g. `import {Button} from '@astryxdesign/core/Button'`.
- Style with component props and tokens (var(--color-*|--spacing-*|--radius-*)). No hardcoded hex/px except where a canvas/image overlay needs absolute pixel geometry. Inline `style` is only for things Astryx has no prop for (flex:1, overflow, position for overlays).
- UI text is Simplified Chinese. Every button/menu/dialog must actually do something (no dead controls). Show loading, empty and error states. Surface API errors (ApiError.message) with a Banner/inline message; 401 -> auth.requireLogin().
- Mutating destructive actions (delete/clear) use AlertDialog confirmation.

Working rules
- Only edit files you own (listed in your task). Other workers are editing other files concurrently. Shared files (src/api.ts, src/types.ts, src/App.tsx, docs/API.md) – append-only, minimal.
- Do not run `pnpm add`/install without strong need (frontend deps already installed: tesseract.js, jszip, @tauri-apps/api). If you must add one, report it.
- Verify with `pnpm exec tsc --noEmit` (must be clean for your files). Do NOT use the browser pane/agent-browser (shared with the lead); the lead does integration browser testing. Do not start long-running servers except short-lived ones for tests that you stop afterwards (backend tests may bind PORT 8788+).
- Keep comments sparse and only for non-obvious reasons. Don't create README files.
- Final report: files created, what works, deviations from the contract, anything unverified.
