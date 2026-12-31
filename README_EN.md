<div align="center">

# FlowNote (流记)

**Capture on mobile in one stream. Continue on desktop with AI.**  
Open-source personal AI knowledge flow · PDF/DOCX/XLSX parsing · 0-Token local distillation · FSRS English cards · Bidirectional MCP

[简体中文](./README.md) | **English**

[![Release](https://img.shields.io/badge/release-v2.9.3-0f766e?style=flat-square)](https://github.com/Phoenix-deeplot/FlowNote/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b?style=flat-square)](./LICENSE)
[![Cloud](https://img.shields.io/badge/Official%20Site-flownote.zhitree.top-0284c7?style=flat-square)](https://flownote.zhitree.top)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-6d28d9?style=flat-square)](#connect-local-ai-agents-mcp--sync)

**[🌐 Official Site & Download](https://flownote.zhitree.top)** ·
**[📥 Download Android APK](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.3/FlowNote-v2.9.3.apk)** ·
**[🍎 Download iOS IPA](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.3/FlowNote-v2.9.3-unsigned.ipa)** ·
**[📊 Interactive Architecture](https://docs.zhitree.top/architecture.html)**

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

> Live interactive demo: **[flownote.zhitree.top/#preview](https://flownote.zhitree.top/#preview)** · Full interactive architecture simulator: **[docs.zhitree.top/architecture.html](https://docs.zhitree.top/architecture.html)**

![FlowNote 15-Second Workflow Demo: PDF Parsing, 0-Token Cards, Cloudflare Sync & MCP Handoff](./docs/assets/demo-workflow.gif)

![FlowNote Mobile Flow: Single Stream, 0-Token Cards, and Evening FSRS English Review](./docs/assets/preview-mobile-flow.png)

![FlowNote Cross-Device Sync & Bidirectional MCP Workflow](./docs/assets/preview-desktop-mcp.png)

---

## Key Features

- **Zero-classification single stream** with compact inline expert **Skills**.
- **Document parsing out of the box**: lazy client-side `pdfjs-dist` for `.pdf` (auto-renders page 1 as JPEG if scanned) + zero-dependency Web-standard `DecompressionStream` parser for `.docx` & `.xlsx`.
- **0-Token local distillation**: TextRank + 64-bit SimHash merging avoids burning LLM tokens on casual chats.
- **One-Pass English Card 2.0 + Evening FSRS review** with US/UK speech synthesis.
- **Quiet Editorial Minimalist UI** tuned for mobile thumb ergonomics + sticky left-swipe delete even on expanded cards.
- **Clean startup login & initial setup gate**: no embedded admin sidebar inside the mobile app. Supports **personal password login (`ADMIN_PASSWORD`, PBKDF2-SHA256 + Face ID autofill + IP rate limit)**, **5-minute one-time QR / 6-char pairing** (`control-pc.bat` or `python agent/sync.py --pair`), and self-hosted direct/token mode.
- **Two-way local sync + localhost PC Control Console** (`127.0.0.1:3081`): optimistic-lock `expectedVersion` push, zero-overwrite `*.conflict-*.md` guard, `TODO.md` checkbox sync, and mobile foreground / 15s delta sync.
- **Single codebase across Web PWA, Android APK (Capacitor), and automated unsigned iOS IPA** (sideload on iPhone/iPad via Sideloadly / AltStore / SideStore, or use Safari Add to Home Screen).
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
- **Two-Way Config-File Markdown Sync + Local PC Control Console** (bidirectional sync for `inbox/`, `projects/`, `english/`, and `TODO.md` checkboxes with optimistic locking `expectedVersion`, zero-overwrite `*.conflict-*.md` protection, and `local/` kept strictly local-only; mobile pulls deltas automatically on foreground resume & every 15s):
  1. Export **`sync.config.json`** from Settings (or copy **`sync.config.example.json`**, or run `python agent/sync.py --init` — `sync.config.json` is gitignored).
  2. Double-click **`sync-pc.bat`** for silent background sync, or double-click **`control-pc.bat`** to open the local Control Console at `http://127.0.0.1:3081`, or execute:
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
| `sync-pc.bat` / `control-pc.bat` / `stop-sync.bat` | Silent two-way PC sync launcher, local Control Console shortcut (`http://127.0.0.1:3081`), and clean stop script |
| `sync.config.example.json` | Template for gitignored `sync.config.json` (`server`, `outDir`, `authToken`, `mode`, `intervalSec`, `controlPort`) |
| `agent/sync.py` | Zero-dep two-way sync agent (`expectedVersion` optimistic locking, `*.conflict-*.md` guard, `TODO.md` checkbox sync, `--pair` CLI QR) |
| `agent/control_server.py` | Zero-dep localhost-only PC Control Console (`127.0.0.1:3081`, conflict resolver, todos, drag-drop upload, QR phone pairing, VS Code/Obsidian open) |
| `agent/qr_svg.py` | Zero-dep pure-Python QR generator (SVG & terminal ASCII for offline phone pairing) |
| `agent/mcp_bridge.py` | Zero-dep `stdio ↔ HTTP` MCP bridge (auto-reads `sync.config.json`) |
| `agent/asr_local.py` | Optional offline Sherpa-ONNX / SenseVoice ASR service |
| `deploy-cloudflare.bat` & `wrangler.jsonc` | Cloudflare Workers + D1 deployment (`api-only` + `ADMIN_HOST` + `LOCK_MODEL_SETTINGS`) |
| `deploy-vercel.bat` & `vercel.json` | Quick Vercel preview deployment (ephemeral `/tmp` SQLite) |
| `build-android-apk.bat` | Local Android Debug APK builder (optionally bakes in backend URL) |
| `scripts/sync-release-docs.mjs` | Automated release doc/version sync (`README*`, `CHANGELOG.md`, `build.gradle`, `docs/architecture.html`) |
| `.env.example` | Server environment variable template (includes `ADMIN_PASSWORD` for remote login & `AUTH_TOKEN`; copy to gitignored `.env`) |

---

## Automated Releases & Docs Sync

Push a semantic tag to trigger `.github/workflows/release.yml` — it automatically updates `README.md`, `README_EN.md`, `CHANGELOG.md`, `docs/architecture.html`, builds **`FlowNote-vX.Y.Z.apk` (Android)** and **`FlowNote-vX.Y.Z-unsigned.ipa` (iOS via `macos-latest` — sideload with AltStore/SideStore/Sideloadly or re-sign for TestFlight)** with SHA256 checksums, publishes the GitHub Release, and redeploys GitHub Pages to **[https://docs.zhitree.top](https://docs.zhitree.top/architecture.html)**:

```bash
git tag v2.9.2
git push origin v2.9.2
```

If FlowNote saves you time across mobile AI and desktop coding agents, consider giving it a **Star ⭐** or opening an [Issue / PR](https://github.com/Phoenix-deeplot/FlowNote/issues)!

Licensed under [Apache-2.0](./LICENSE) · [CHANGELOG.md](./CHANGELOG.md) · [Official Site](https://flownote.zhitree.top) · [Docs](https://docs.zhitree.top/architecture.html).
