# 云译

基于 React 19 + [Astryx](https://github.com/meta/astryx) 和 Rust 的本地可运行翻译应用。界面、名称和素材均为自制。

## 快速开始

```bash
pnpm install
pnpm dev                  # 前端 http://localhost:5173,后端 http://127.0.0.1:8787(Rust,改后端代码后需重启)
```

需要 Rust 工具链(stable,MSVC)。其他命令:

| 命令 | 说明 |
| --- | --- |
| `pnpm build` | 类型检查 + 构建前端到 `dist/` |
| `pnpm start` | 发布模式启动后端,若存在 `dist/index.html` 同时托管页面(浏览器端部署) |
| `pnpm test` | Rust 单元/集成测试 + 黑盒对等测试(`tests/parity`) |
| `node --test "tests/transport/*.test.js"` | 前端传输层测试 |
| `pnpm desktop` | 构建桌面端(Tauri,调试版,不打安装包),产物 `target/debug/yunyi-desktop.exe` |
| `pnpm tauri build` | 生成安装包(NSIS) |

## 浏览器端与桌面端

- 浏览器端:前端经 HTTP 访问 `yunyi-server`(`crates/server`)。
- 桌面端:Tauri 壳(`src-tauri`),**不监听任何端口**。前端通过 Tauri 命令把请求交给同一个 axum 路由(`yunyi_core::ipc`);上传图片通过自定义协议 `yunyi` 读取;下载走系统「另存为」对话框。
- 桌面端数据目录为系统应用数据目录(`DATA_DIR` 可覆盖);翻译引擎不再来自 `.env`,登录后在「账号设置 → 翻译引擎」里添加。
- PDF 文本抽取使用 pdfium。`pnpm install` 会自动从 [pdfium-binaries](https://github.com/bblanchon/pdfium-binaries) 下载对应平台的动态库到 `vendor/pdfium/bin/`(已存在则跳过;下载失败只告警)。可手动运行 `pnpm setup:pdfium` 重试;网络受限时设置 `PDFIUM_URL` 指向镜像上的 `.tgz`,或自行放入动态库,也可用 `PDFIUM_LIB_PATH` 指向其目录。缺失时仅 PDF 相关功能返回错误。

## 翻译引擎

每个账号自己添加翻译引擎(接口地址、模型名称、API Key),可添加多个并指定默认。引擎需兼容 OpenAI `/chat/completions` 接口。API Key 保存在本机 SQLite,只在后端使用,不会回传给前端。必须登录并至少添加一个引擎才能翻译。

## 环境变量(`.env`,已被 git 忽略,可选)

| 变量 | 说明 |
| --- | --- |
| `PORT` | 后端端口,默认 8787(`0` 为随机端口) |
| `DATA_DIR` / `DB_PATH` | 数据目录(默认 `data`)/ 数据库文件(默认 `<DATA_DIR>/app.db`) |
| `ALLOW_PRIVATE_FETCH` | 设为 `1` 时允许抓取内网地址(仅测试用) |
| `PDFIUM_LIB_PATH` | pdfium 动态库所在目录 |

## 功能

文字翻译(流式、多模型对照、收藏、历史、AI 释义)、文档翻译(txt/md/html/docx/srt 等,阅读器对照、重翻、下载)、PDF 链接与网页翻译、图片翻译(本地 PP-OCRv6 识别,可改用 Tesseract)、图文翻译(多页编辑器)、字幕翻译(SRT/VTT)、术语库(导入/导出/分享)、翻译风格、历史与收藏、登录注册与找回密码、账号设置。

## 演示数据

- 短信验证码固定为 `000000`,任意手机号可注册登录。
- 数据存放在本地 SQLite。翻译没有字数或次数限制。

## 结构

- `src/` 前端(页面 `src/pages`,组件 `src/components`)
- `crates/core` 后端业务与路由(Rust,axum + SQLite),含桌面端 IPC 适配 `ipc.rs`;测试在 `crates/core/tests`
- `crates/server` 浏览器端使用的独立后端进程
- `src-tauri` 桌面端壳
- `tests/parity` 黑盒接口测试,`tests/transport` 前端传输层测试
- `docs/API.md` 接口约定,`docs/CONTEXT.md` 开发约定

## 已知限制

- 翻译模型统一使用 Hy-MT3。
- 图片文字识别默认使用内置的 PP-OCRv6(small,ONNX Runtime,模型已编进程序,离线可用),支持中文、日文和多种拉丁字母语言;其他语言自动改用 Tesseract,首次使用需联网下载语言数据,之后缓存在浏览器。设置页可切换识别引擎。
- Windows 上 ONNX Runtime 依赖系统自带的 DirectML.dll(Windows 10 1903 及以上已内置)。
- 不支持竖排/漫画文字。
- 短信验证码为模拟实现。
