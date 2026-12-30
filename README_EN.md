<div align="center">

# FlowNote (流记)

**Capture on mobile in one stream. Continue on desktop with AI.**  
Open-source personal AI knowledge flow · PDF/DOCX/XLSX parsing · 0-Token local distillation · FSRS English cards · Bidirectional MCP

[简体中文](./README.md) | **English**

[![Release](https://img.shields.io/badge/release-<!-- FLOWNOTE_VERSION -->v2.9.1<!-- /FLOWNOTE_VERSION -->-0f766e?style=flat-square)](<!-- FLOWNOTE_REPO_URL -->https://github.com/Phoenix-deeplot/FlowNote<!-- /FLOWNOTE_REPO_URL -->/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b?style=flat-square)](./LICENSE)
[![Cloud](https://img.shields.io/badge/Official%20Site-flownote.zhitree.top-0284c7?style=flat-square)](<!-- FLOWNOTE_CLOUD_URL -->https://flownote.zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-6d28d9?style=flat-square)](#connect-local-ai-agents-mcp--sync)

**[🌐 Official Site & Download](<!-- FLOWNOTE_CLOUD_URL -->https://flownote.zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)** ·
**[📥 Download Android APK](<!-- FLOWNOTE_APK_URL -->https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.1/FlowNote-v2.9.1.apk<!-- /FLOWNOTE_APK_URL -->)** ·
**[📊 Interactive Architecture](./docs/architecture.html)**

</div>

---

## Why FlowNote?

AI chats vanish into disconnected threads. **FlowNote** keeps one frictionless continuous stream on your phone (text, voice, camera photos, PDF/DOCX/XLSX), distills high-value ideas locally with **zero extra LLM tokens** (TextRank + SimHash), schedules English expressions with **FSRS**, and hands structured context (including rejected options) straight to **Codex, Cursor, Claude, or DeepSeek** via **Markdown sync + MCP**.

| Edition | Open-Source Self-Hosted (This Repo) | Official Cloud ([flownote.zhitree.top](<!-- FLOWNOTE_CLOUD_URL -->https://flownote.zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)) |
|---|---|---|
| Core features (Stream, PDF/DOCX/XLSX, Vision, FSRS, MCP) | ✅ Full | ✅ Full |
| Deployment | Self-host on Cloudflare D1 / Docker / VPS | ✅ Zero setup |
| AI model keys | Bring your own keys | ✅ Ready-to-use multi-model pool |
| Multi-user & object storage | Single-user (SQLite / D1) | ✅ Multi-tenant + Cloud storage |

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

## Automated Releases & Docs Sync

Push a semantic tag to trigger `.github/workflows/release.yml` — it automatically updates `README.md`, `README_EN.md`, `CHANGELOG.md`, `docs/architecture.html`, builds `FlowNote-vX.Y.Z.apk` with SHA256 checksums, publishes the GitHub Release, and redeploys GitHub Pages (architecture docs only via `pages.yml`):

```bash
git tag v2.9.2
git push origin v2.9.2
```

Licensed under [Apache-2.0](./LICENSE). See [CHANGELOG.md](./CHANGELOG.md) for release history.
