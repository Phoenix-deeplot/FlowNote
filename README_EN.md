<div align="center">

# FlowNote (流记)

**Capture on mobile in one stream. Continue on desktop with AI.**  
Open-source personal AI knowledge flow · PDF/DOCX/XLSX parsing · 0-Token local distillation · FSRS English cards · Bidirectional MCP

[简体中文](./README.md) | **English**

[![Release](https://img.shields.io/badge/release-v2.9.1-0f766e?style=flat-square)](https://github.com/Phoenix-deeplot/FlowNote/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b?style=flat-square)](./LICENSE)
[![Cloud](https://img.shields.io/badge/Official%20Site-flownote.zhitree.top-0284c7?style=flat-square)](https://flownote.zhitree.top)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-6d28d9?style=flat-square)](#connect-local-ai-agents-mcp--sync)

**[🌐 Official Site & Download](https://flownote.zhitree.top)** ·
**[📥 Download Android APK](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.1/FlowNote-v2.9.1.apk)** ·
**[📊 Interactive Architecture](https://phoenix-deeplot.github.io/FlowNote/architecture.html)**

</div>

---

## Why FlowNote?

AI chats vanish into disconnected threads. **FlowNote** keeps one frictionless continuous stream on your phone (text, voice, camera photos, PDF/DOCX/XLSX), distills high-value ideas locally with **zero extra LLM tokens** (TextRank + SimHash), schedules English expressions with **FSRS**, and hands structured context (including rejected options) straight to **Codex, Cursor, Claude, or DeepSeek** via **Markdown sync + MCP**.

| Edition | Open-Source Self-Hosted (This Repo) | Official Cloud ([flownote.zhitree.top](https://flownote.zhitree.top)) |
|---|---|---|
| Core features (Stream, PDF/DOCX/XLSX, Vision, FSRS, MCP) | ✅ Full | ✅ Full |
| Deployment | Self-host on Cloudflare D1 / Docker / VPS | ✅ Zero setup |
| AI model keys | Bring your own keys | ✅ Ready-to-use multi-model pool |
| Multi-user & object storage | Single-user (SQLite / D1) | ✅ Multi-tenant + Cloud storage |

---

## Visual Overview

> Live interactive demo: **[flownote.zhitree.top/#preview](https://flownote.zhitree.top/#preview)** · Full interactive architecture simulator: **[architecture.html](https://phoenix-deeplot.github.io/FlowNote/architecture.html)**

![FlowNote Mobile Flow: Single Stream, 0-Token Cards, and Evening FSRS English Review](./docs/assets/preview-mobile-flow.png)

![FlowNote Cross-Device Sync & Bidirectional MCP Workflow](./docs/assets/preview-desktop-mcp.png)

---

## Key Features

- **Zero-classification single stream** with compact inline expert **Skills**.
- **Document parsing out of the box**: lazy client-side `pdfjs-dist` for `.pdf` (auto-renders page 1 as JPEG if scanned) + zero-dependency Web-standard `DecompressionStream` parser for `.docx` & `.xlsx`.
- **0-Token local distillation**: TextRank + 64-bit SimHash merging avoids burning LLM tokens on casual chats.
- **One-Pass English Card 2.0 + Evening FSRS review** with US/UK speech synthesis.
- **Quiet Editorial Minimalist UI** tuned for mobile thumb ergonomics + sticky left-swipe delete even on expanded cards.
- **Single codebase across Web PWA, Android APK (Capacitor), and iOS Xcode project**.
- **Zero `node:` imports** in all 12 Worker-shared backend modules — runs natively on Node 24, Cloudflare Workers + D1, Vercel, and Docker.

---

## Quick Self-Host

### Cloudflare Workers + D1 (Recommended, Free Persistent HTTPS)
```bash
npx wrangler login
npx wrangler d1 create zhitree-db
# Put database_id into wrangler.jsonc
npx wrangler secret put OPENAI_BASE_URL
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_MODEL
npx wrangler secret put AUTH_TOKEN
npm run deploy:cf
```

### Docker (VPS / Custom Domain)
```bash
cp .env.example .env
docker compose up -d --build
```

---

## Connect Local AI Agents (MCP + Sync)

- **1-Click `AUTH_TOKEN` Generation**: Click **"一键自动生成 AUTH_TOKEN"** in backend settings (or run `python agent/sync.py --gen-token`).
- **Config-File Incremental Markdown Sync** (exports `INDEX.md`, `TODO.md`, Living Docs, and `uploads/*.extracted.md` while never overwriting `local/`):
  1. Export **`sync.config.json`** from Settings (or copy **`sync.config.example.json`**, or run `python agent/sync.py --init` — `sync.config.json` is gitignored).
  2. Double-click **`sync-pc.bat`** (auto-runs `--init` on first launch if missing), or execute:
```bash
python agent/sync.py --config sync.config.json
```

- **Streamable HTTP MCP** (5 tools: `memory_search`, `asset_get`, `handoff_get`, `progress_report`, `capture`):
```json
{
  "mcpServers": {
    "flownote": {
      "url": "https://flownote-api.zhitree.top/mcp",
      "headers": { "Authorization": "Bearer YOUR_AUTH_TOKEN" }
    }
  }
}
```

- **Stdio Bridge** (`agent/mcp_bridge.py` auto-reads the same `sync.config.json`, so no repeated URL/token flags are required):
```json
{
  "mcpServers": {
    "flownote": {
      "command": "python",
      "args": ["agent/mcp_bridge.py"]
    }
  }
}
```

---

## Scripts & Config Reference

| File | Purpose |
|---|---|
| `start.bat` / `dev.bat` | Windows one-click production start (`:3080`) / local hot-reload dev mode |
| `sync-pc.bat` / `stop-sync.bat` | Background PC sync launcher (auto-closes window once detached via `pythonw`, logs to `sync.log`) and clean stop script |
| `sync.config.example.json` | Template for gitignored `sync.config.json` (`server`, `outDir`, `authToken`, `mode`, `intervalSec`) |
| `agent/sync.py` | Zero-dep incremental sync agent (`--init`, `--gen-token`, `--config`, `--watch`, `--once`) |
| `agent/mcp_bridge.py` | Zero-dep `stdio ↔ HTTP` MCP bridge (auto-reads `sync.config.json`) |
| `agent/asr_local.py` | Optional offline Sherpa-ONNX / SenseVoice ASR service |
| `deploy-cloudflare.bat` & `wrangler.jsonc` | Cloudflare Workers + D1 deployment (`api-only` + `ADMIN_HOST` + `LOCK_MODEL_SETTINGS`) |
| `deploy-vercel.bat` & `vercel.json` | Quick Vercel preview deployment (ephemeral `/tmp` SQLite) |
| `build-android-apk.bat` | Local Android Debug APK builder (optionally bakes in backend URL) |
| `scripts/sync-release-docs.mjs` | Automated release doc/version sync (`README*`, `CHANGELOG.md`, `build.gradle`, `docs/architecture.html`) |
| `.env.example` | Server environment variable template (copy to gitignored `.env`) |

---

## Automated Releases & Docs Sync

Push a semantic tag to trigger `.github/workflows/release.yml` — it automatically updates `README.md`, `README_EN.md`, `CHANGELOG.md`, `docs/architecture.html`, builds `FlowNote-vX.Y.Z.apk` with SHA256 checksums, publishes the GitHub Release, and redeploys GitHub Pages (architecture docs only via `pages.yml`):

```bash
git tag v2.9.2
git push origin v2.9.2
```

Licensed under [Apache-2.0](./LICENSE). See [CHANGELOG.md](./CHANGELOG.md) for release history.
