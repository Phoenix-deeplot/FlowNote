<div align="center">

# 流记 · FlowNote

**手机随手记，电脑 AI 直接续做。**  
极简跨端个人 AI 知识流：单一记录流 · PDF/Word/Excel 直读 · 0-Token 成卡 · 英语词卡 FSRS · MCP 双向闭环

**简体中文** | [English](./README_EN.md)

[![Version](https://img.shields.io/badge/release-<!-- FLOWNOTE_VERSION -->v2.9.1<!-- /FLOWNOTE_VERSION -->-0f766e?style=flat-square)](<!-- FLOWNOTE_REPO_URL -->https://github.com/Phoenix-deeplot/FlowNote<!-- /FLOWNOTE_REPO_URL -->/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b?style=flat-square)](./LICENSE)
[![Cloud](https://img.shields.io/badge/Cloud-zhitree.top-0284c7?style=flat-square)](<!-- FLOWNOTE_CLOUD_URL -->https://zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-6d28d9?style=flat-square)](#四电脑端同步与本地-deepseek--ai-agent-接入双向闭环)

**[☁️ 立即体验官方云端版（免部署）](<!-- FLOWNOTE_CLOUD_URL -->https://zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)** ·
**[📥 下载 Android APK](<!-- FLOWNOTE_APK_URL -->https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.1/FlowNote-v2.9.1.apk<!-- /FLOWNOTE_APK_URL -->)** ·
**[🌐 官网下载页](<!-- FLOWNOTE_CLOUD_URL -->https://zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->/download)** ·
**[📊 互动架构 Demo](./docs/architecture.html)**

</div>

---

## 开源单人版 vs 官方云端版

本仓库完整开源 **FlowNote 单人核心**（Apache-2.0），极客可 3 分钟免费自建；如果你不想折腾服务器与多套模型 API Key，可以直接使用 **[官方云端托管版（zhitree.top）](<!-- FLOWNOTE_CLOUD_URL -->https://zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)**：

| 对比维度 | 开源单人版（本仓库） | 官方云端版（[zhitree.top](<!-- FLOWNOTE_CLOUD_URL -->https://zhitree.top<!-- /FLOWNOTE_CLOUD_URL -->)） |
|---|---|---|
| 核心功能（单流 / PDF / 识图 / FSRS / MCP） | ✅ 完整开放 | ✅ 完整开放 |
| 部署与维护 | 自备 Cloudflare D1 / Docker / VPS | ✅ 零部署，打开即用 |
| 模型密钥配置 | 自备 DeepSeek / 视觉 / 导图 / 语音 Key | ✅ 内置多模型池，免配 Key |
| 多账号隔离与对象存储 | 单人（SQLite / D1） | ✅ 多租户隔离 + 云端对象存储 |
| 数据主权与导出 | 本地 Markdown + SQLite | ✅ 支持随时导出 Markdown |

---

## 一、核心亮点

1. **One-Pass 省 Token + 用户主权**：单一连续记录流，普通闲聊 **0 后台 Token**；有价值讨论仅挂轻建议按钮（`存卡`），点一下才用 0-Token 本地 TextRank + SimHash 算法落盘与自动归并。
2. **全主流文档直读解析**：支持 **`.pdf`**（前端 `pdfjs-dist` 按需懒加载提取文字，扫描版自动渲染首页转 JPEG 识图）、**`.docx` / `.xlsx`**（服务端零依赖 `DecompressionStream` 解析为 Markdown / 表格，缓存至 `upload_texts`）、文本代码（≤500KB）及图片（≤2.5MB）。
3. **两条自动规则**：① **英语表达查询**自动生成「英语词卡 2.0」（音标、搭配、同反义、美英音朗读）并排入晚间 `21:00` FSRS 复习；② **明确指令**生成文档/卡片，原文件进入独立「📎 附件文件」列表。
4. **高级极简 + 移动端单手优化**：温润石膏灰 + 深墨 + 线性 SVG 图标；移动端保留 `16px` 高对比排版、`42×42px` 拇指热区、以及卡片展开详情态仍可用的 sticky 左滑删除。
5. **多引擎快语音**：`MediaRecorder` 32kbps 轻量录制，支持本地免费 Sherpa-ONNX → 云端 SenseVoice → 浏览器 `Web Speech API` 三级容灾。
6. **单代码库全端输出**：React + Vite + Capacitor 同时产出 Web PWA、Android APK（`build-android-apk.bat`）与 iOS Xcode 工程；App 内「偏好 → 云端服务器连接」可随时切换自建或官方云端后端。

---

## 二、前后端项目文件夹结构

```text
e:/AI-Notes/zhitree/
├── apps/
│   ├── server/src/          # 后端服务（Hono + SQLite / D1）
│   │   ├── routes.ts        #   REST API + /v1/* + /mcp + /share/*
│   │   ├── db.ts            #   SQL 抽象 + Schema + upload_texts 缓存
│   │   ├── docParser.ts     #   零依赖 DOCX / XLSX 解析器（纯 Web API）
│   │   ├── llm.ts           #   对话 / 识图 / 导图精炼 / 生图 / ASR
│   │   ├── extractor.ts     #   0-Token TextRank + SimHash 自动归并
│   │   ├── pipeline.ts      #   10轮热窗口 + 重点穿透 + 按需成卡
│   │   ├── mcp.ts           #   5 工具 Streamable HTTP MCP Server
│   │   ├── fsrs.ts          #   晚间英语 FSRS 间隔复习调度
│   │   ├── settings.ts      #   后端集中密钥与环境变量覆盖
│   │   ├── sse.ts           #   实时事件推送总线
│   │   ├── d1-driver.ts     #   Cloudflare D1 驱动适配器
│   │   ├── worker.ts        #   Cloudflare Workers 入口（0 node:）
│   │   ├── node-driver.ts   #   Node 24 node:sqlite 驱动
│   │   └── index.ts         #   本地 / Docker 启动入口（加载 .env）
│   └── web/                 # 前端 React + Vite + Capacitor 原生壳
│       ├── src/             #   App.tsx · api.ts · styles.css · 15 个组件
│       │                    #   utils/(pdfExtractor,exportHarness) · hooks · data/skills
│       ├── dist/            #   Vite 构建产物（Web 与 App 共用）
│       ├── capacitor.config.ts
│       ├── android/         #   Capacitor Android 原生工程
│       └── ios/             #   Capacitor iOS Xcode 工程
├── docs/                    # GitHub Pages（仅架构文档与互动 Demo：architecture.html）
├── scripts/sync-release-docs.mjs  # 发版自动同步文档与版本号脚本
├── .github/workflows/       # CI 校验 + 自动 Release APK + GitHub Pages
├── api/index.ts             # Vercel Serverless 入口
├── migrations/0001_init.sql # Cloudflare D1 初始化迁移（含 upload_texts）
├── agent/                   # 电脑端 Python 零依赖工具集（sync.py / mcp_bridge.py / asr_local.py）
└── wrangler.jsonc · vercel.json · Dockerfile · docker-compose.yml · .env.example
```

- **后端共享层严格 0 `node:` 导入**：除 `index.ts`、`node-driver.ts`、`api/index.ts` 外，其余 12 个核心模块仅依赖标准 Web API，一套代码同时跑在 **Node 24 / Cloudflare Workers + D1 / Vercel / Docker**。

---

## 三、3 分钟自建部署

### 1. 本地一键启动（Windows）
双击 **[start.bat](./start.bat)** → 自动安装依赖、构建前端并打开：
- 主应用：`http://localhost:3080`
- 互动架构演示页：`http://localhost:3080/architecture`

### 2. Cloudflare Workers + D1（⭐ 推荐：免费持久化 + 自动 HTTPS）
```powershell
npx wrangler login
npx wrangler d1 create zhitree-db
# 把输出的 database_id 填入 wrangler.jsonc
npx wrangler secret put OPENAI_BASE_URL
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_MODEL
npx wrangler secret put AUTH_TOKEN   # 公网建议配置
```
然后双击 **[deploy-cloudflare.bat](./deploy-cloudflare.bat)**（迁移脚本已包含 `upload_texts` 表）。

### 3. 自有 VPS Docker / Vercel 预览
- **Docker 自托管**：复制 `.env.example` 为 `.env` → `docker compose up -d --build`（数据持久在 `./data`）。
- **Vercel 快速预览**：双击 **[deploy-vercel.bat](./deploy-vercel.bat)**（`/tmp/zhitree.sqlite` 冷启动会重置）。

完整部署与验收清单见 **[DEPLOY_AND_TEST.md](./DEPLOY_AND_TEST.md)**。

---

## 四、电脑端同步与本地 DeepSeek / AI Agent 接入（双向闭环）

### 方式一：本地 Markdown 同步文件夹（含 `TODO.md` / `INDEX.md` / 提取文本）
双击 **[sync-pc.bat](./sync-pc.bat)** 或运行：
```powershell
python agent/sync.py --server https://你的域名 --out e:/AI-Notes/zt --watch
```
增量同步卡片（含个人笔记与被否决方案）、**`TODO.md`**、**`INDEX.md`**、独立附件 **`uploads/`** 及 PDF/DOCX/XLSX 提取文本 **`uploads/*.extracted.md`**，绝不覆盖 `local/` 手写目录。支持直连 **Codex / Cursor / Antigravity / Cherry Studio（DeepSeek API） / AnythingLLM / Obsidian**。

### 方式二：MCP 协议双向直连（HTTP + stdio 双模式）
- **Streamable HTTP MCP**（Cursor / Cherry Studio / Claude）：
```json
{
  "mcpServers": {
    "flownote": {
      "url": "https://你的域名/mcp",
      "headers": { "Authorization": "Bearer 你的AUTH_TOKEN（未设可省略）" }
    }
  }
}
```
- **Codex（`~/.codex/config.toml`）**：
```toml
[mcp_servers.flownote]
url = "https://你的域名/mcp"
```
- **仅支持 `stdio` 的客户端**（零依赖桥接器 **[agent/mcp_bridge.py](./agent/mcp_bridge.py)**）：
```json
{
  "mcpServers": {
    "flownote": {
      "command": "python",
      "args": ["e:\\AI-Notes\\zhitree\\agent\\mcp_bridge.py", "--url", "https://你的域名/mcp"]
    }
  }
}
```

内置 5 个工具：`memory_search`、`asset_get`、`handoff_get`、`progress_report`、`capture`。

---

## 五、自动化 Release 与文档同步

本仓库已配置 3 条 GitHub Actions 流水线（[`.github/workflows/`](./.github/workflows)）：
- **`ci.yml`**：每次 Push / PR 自动检查 12 个共享后端模块零 `node:` 导入、TS 类型、Vite 构建与 Python 语法。
- **`release.yml`**：只需推送版本标签即可**全自动更新文档 + 构建 APK + 发布 Release**：
  ```bash
  git tag v2.9.2
  git push origin v2.9.2
  ```
  自动执行 `scripts/sync-release-docs.mjs` 同步更新 `README.md`、`README_EN.md`、`CHANGELOG.md`、`docs/architecture.html`、`package.json` 与 `build.gradle`，自动提交回 `main` 并附带 `FlowNote-vX.Y.Z.apk` 与 `SHA256SUMS.txt` 发布 Release。
- **`pages.yml`**：自动把 `docs/`（架构文档与互动 Demo）部署到 GitHub Pages。
  > 下载落地页与 SEO 文件（`index.html`、`robots.txt`、`sitemap.xml`）独立存放在闭源建站目录 `zhitree-site/`，用于部署到 Vercel（`zhitree.top`）。

---

## 开源协议

基于 [Apache-2.0](./LICENSE) 开源 · 更新日志见 [CHANGELOG.md](./CHANGELOG.md)。
