<div align="center">

# 流记 · FlowNote

**手机随手记，电脑 AI 直接续做。**  
极简跨端个人 AI 知识流：单一记录流 · PDF/Word/Excel 直读 · 0-Token 成卡 · 英语词卡 FSRS · MCP 双向闭环

**简体中文** | [English](./README_EN.md)

[![Version](https://img.shields.io/badge/release-v2.9.4-0f766e?style=flat-square)](https://github.com/Phoenix-deeplot/FlowNote/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-18181b?style=flat-square)](./LICENSE)
[![Cloud](https://img.shields.io/badge/Cloud-flownote.zhitree.top-0284c7?style=flat-square)](https://flownote.zhitree.top)
[![MCP](https://img.shields.io/badge/MCP-Streamable%20HTTP%20%2B%20stdio-6d28d9?style=flat-square)](#四电脑端同步与本地-deepseek--ai-agent-接入双向闭环)

**[🌐 官方官网与下载](https://flownote.zhitree.top)** ·
**[📥 下载 Android APK](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.4/FlowNote-v2.9.4.apk)** ·
**[🍎 下载 iOS IPA](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.4/FlowNote-v2.9.4-unsigned.ipa)** ·
**[📊 互动架构 Demo](https://docs.zhitree.top/architecture.html)**

</div>

---

## 开源单人版 vs 官方云端版

本仓库完整开源 **FlowNote 单人核心**（Apache-2.0），极客可 3 分钟免费自建；如果你不想折腾服务器与多套模型 API Key，可以访问 **[flownote.zhitree.top](https://flownote.zhitree.top)** 下载客户端：

| 对比维度 | 开源单人版（本仓库） | 官方云端版（[flownote.zhitree.top](https://flownote.zhitree.top)） |
|---|---|---|
| 核心功能（单流 / PDF / 识图 / FSRS / MCP） | ✅ 完整开放 | ✅ 完整开放 |
| 部署与维护 | 自备 Cloudflare D1 / Docker / VPS | ✅ 零部署，打开即用 |
| 模型密钥配置 | 自备 DeepSeek / 视觉 / 导图 / 语音 Key | ✅ 内置多模型池，免配 Key |
| 多账号隔离与对象存储 | 单人（SQLite / D1） | ✅ 多租户隔离 + 云端对象存储 |
| 数据主权与导出 | 本地 Markdown + SQLite | ✅ 支持随时导出 Markdown |

---

## 界面与工作流一览

> 在线体验交互 Demo：**[flownote.zhitree.top/#preview](https://flownote.zhitree.top/#preview)** · 完整互动架构页：**[docs.zhitree.top/architecture.html](https://docs.zhitree.top/architecture.html)**

![流记 FlowNote 15 秒实操演示：传 PDF → 0-Token 一键存卡与 FSRS 复习 → Cloudflare 同步 → Codex/DeepSeek MCP 双向回推](./docs/assets/demo-workflow.gif)

![流记 FlowNote 移动端三联界面示意图：单一记录流、0-Token 卡片沉淀与英语词卡 FSRS 复习](./docs/assets/preview-mobile-flow.png)

![流记 FlowNote 跨端同步与 DeepSeek / Codex MCP 双向闭环示意图](./docs/assets/preview-desktop-mcp.png)

---

## 一、核心亮点

1. **One-Pass 省 Token + 用户主权**：单一连续记录流，普通闲聊 **0 后台 Token**；有价值讨论仅挂轻建议按钮（`存卡`），点一下才用 0-Token 本地 TextRank + SimHash 算法落盘与自动归并。
2. **全主流文档直读解析**：支持 **`.pdf`**（前端 `pdfjs-dist` 按需懒加载提取文字，扫描版自动渲染首页转 JPEG 识图）、**`.docx` / `.xlsx`**（服务端零依赖 `DecompressionStream` 解析为 Markdown / 表格，缓存至 `upload_texts`）、文本代码（≤500KB）及图片（≤2.5MB）。
3. **两条自动规则**：① **英语表达查询**自动生成「英语词卡 2.0」（音标、搭配、同反义、美英音朗读）并排入晚间 `21:00` FSRS 复习；② **明确指令**生成文档/卡片，原文件进入独立「📎 附件文件」列表。
4. **高级极简 + 移动端单手优化**：温润石膏灰 + 深墨 + 线性 SVG 图标；移动端保留 `16px` 高对比排版、`42×42px` 拇指热区、以及卡片展开详情态仍可用的 sticky 左滑删除。
5. **多引擎快语音**：`MediaRecorder` 32kbps 轻量录制，支持本地免费 Sherpa-ONNX → 云端 SenseVoice → 浏览器 `Web Speech API` 三级容灾。
6. **全端交付 + 启动即登录（无内置后台杂项）**：React + Vite + Capacitor 产出 **Web PWA、Android APK 与 iOS 未签名 `.ipa`**（Windows 可用 Sideloadly / AltStore / SideStore 免费自签试用，或 Safari 添加主屏幕）。启动页独立承载 **个人密码登录（Face ID 自动填充 + IP 防爆破限流）**、**5 分钟一次性扫码 / 6 位短码配对** 与自建免密/令牌接入；电脑端通过 `control-pc.bat`（`127.0.0.1:3081`）管理双向同步、冲突与手机出码。

---

## 二、前后端项目文件夹结构

```text
e:/AI-Notes/zhitree/
├── apps/
│   ├── server/src/          # 后端服务（Hono + SQLite / D1）
│   │   ├── routes.ts        #   REST API + /v1/* + /admin/v1/* + /mcp + /share/* + 生成 AUTH_TOKEN
│   │   ├── db.ts            #   SQL 抽象 + Schema + upload_texts 缓存
│   │   ├── docParser.ts     #   零依赖 DOCX / XLSX 解析器（纯 Web API）
│   │   ├── llm.ts           #   对话 / 识图 / 导图精炼 / 生图 / ASR
│   │   ├── extractor.ts     #   0-Token TextRank + SimHash 自动归并
│   │   ├── pipeline.ts      #   10轮热窗口 + 重点穿透 + 按需成卡
│   │   ├── mcp.ts           #   5 工具 Streamable HTTP MCP Server
│   │   ├── fsrs.ts          #   晚间英语 FSRS 间隔复习调度
│   │   ├── settings.ts      #   后端集中密钥 + 环境变量覆盖 + LOCK_MODEL_SETTINGS
│   │   ├── sse.ts           #   实时事件推送总线
│   │   ├── d1-driver.ts     #   Cloudflare D1 驱动适配器
│   │   ├── worker.ts        #   Cloudflare Workers 入口（0 node: · api-only + ADMIN_HOST 隔离）
│   │   ├── node-driver.ts   #   Node 24 node:sqlite 驱动
│   │   └── index.ts         #   本地 / Docker 启动入口（加载 .env）
│   └── web/                 # 前端 React + Vite + Capacitor 原生壳
│       ├── src/             #   App.tsx（纯净三栏 + 启动登录门禁）· WelcomeSetupView · QrScannerModal · api.ts · styles.css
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
├── agent/                   # 电脑端 Python 零依赖工具集（sync.py / control_server.py / qr_svg.py / mcp_bridge.py / asr_local.py）
├── sync.config.example.json # 电脑端同步配置模板（复制为 sync.config.json，已 gitignore）
├── start.bat · dev.bat · sync-pc.bat · control-pc.bat · stop-sync.bat · deploy-cloudflare.bat · deploy-vercel.bat · build-android-apk.bat
└── wrangler.jsonc · vercel.json · Dockerfile · docker-compose.yml · .env.example
```

- **后端共享层严格 0 `node:` 导入**：除 `index.ts`、`node-driver.ts`、`api/index.ts` 外，其余 12 个核心模块仅依赖标准 Web API，一套代码同时跑在 **Node 24 / Cloudflare Workers + D1 / Vercel / Docker**。

### 常用脚本与配置文件速查

| 文件 | 作用与用法 |
|---|---|
| `start.bat` | Windows 一键启动：自动安装依赖、构建前端并启动 `http://localhost:3080` |
| `dev.bat` | 开发模式：同时启动后端热重载与 Vite 前端开发服务器 |
| `sync-pc.bat` | 电脑端后台静默**双向同步**：首次自动启动 10 秒中文配置向导；拉起无窗口 `pythonw` 后台常驻（同时挂载本地 PC 控制台 `:3081`）并**自动关闭窗口**（日志写 `sync.log`） |
| `control-pc.bat` | 打开极简本地 PC Control 控制台（`http://127.0.0.1:3081`）：管今日待办/拍板、看冲突处理、检索/微调 Markdown（`Ctrl+S` 即时推回手机）、一键用 VS Code / Obsidian 打开 |
| `stop-sync.bat` | 一键停止 `sync-pc.bat` / `control-pc.bat` 启动的后台进程并清理 `sync.pid` |
| `sync.config.example.json` | 同步配置模板（字段：`server` / `outDir` / `authToken` / `mode` / `intervalSec` / `controlPort`）；复制为 `sync.config.json`（已 gitignore） |
| `agent/sync.py` | 零依赖**双向同步**核心：支持乐观锁 `expectedVersion` 推送、新建 `.md` 自动回写 Frontmatter、双端冲突另存 `*.conflict-*.md`（绝不覆盖）、`TODO.md` 勾选双向同步及 `--pair` 终端出码 |
| `agent/control_server.py` | 零依赖本地 PC Control 控制台服务端（仅监听 `127.0.0.1`，默认端口 `3081`，含「📱 连接手机」二维码出码与冲突解决） |
| `agent/qr_svg.py` | 零依赖纯 Python 离线 QR Code 生成器（支持 SVG 与终端 ASCII 二维码，供控制台与 `--pair` 出码） |
| `agent/mcp_bridge.py` | 零依赖 `stdio ↔ HTTP` MCP 桥接器；默认自动读取 `sync.config.json`，无需重复填 URL 与 Token |
| `agent/asr_local.py` | 可选免费本地离线语音转写服务（Sherpa-ONNX / SenseVoice） |
| `deploy-cloudflare.bat` & `wrangler.jsonc` | Cloudflare Workers + D1 一键部署（支持 `APP_HOST` 独立用户 Web/PWA 域、`ADMIN_HOST` 站长运维域与 `api-only` 纯接口域四域隔离） |
| `deploy-vercel.bat` & `vercel.json` | Vercel 快速预览部署（`/tmp` 临时 SQLite，适合临时演示） |
| `build-android-apk.bat` | 本地构建 Android Debug APK（可传后端域名直接内置进安装包） |
| `scripts/sync-release-docs.mjs` | 发版自动同步脚本：更新版本号、`README.md`、`README_EN.md`、`CHANGELOG.md`、`build.gradle` 与 `docs/architecture.html` |
| `.env.example` | 后端环境变量模板（含 `ADMIN_PASSWORD` 远方密码登录与 `AUTH_TOKEN`，复制为 `.env`，已 gitignore） |

---

## 三、3 分钟自建部署

### 1. 本地一键启动（Windows）
双击 **[start.bat](./start.bat)** → 自动安装依赖、构建前端并打开：
- 主应用：`http://localhost:3080`
- 互动架构演示页：`http://localhost:3080/architecture`

### 2. Cloudflare Workers + D1（⭐ 推荐：免费持久化 + 自动 HTTPS + 三域隔离）
默认支持 **api-only 纯接口模式** 与 **站长/用户双面隔离**（可选配置 `ADMIN_HOST`、`ADMIN_EMAILS` 与 Cloudflare Zero Trust Access 邮箱白名单；未来开放多用户时设 `LOCK_MODEL_SETTINGS=true` 即可锁住全局模型 Key）：
```powershell
npx wrangler login
npx wrangler d1 create zhitree-db
# 把输出的 database_id 填入 wrangler.jsonc
npx wrangler secret put OPENAI_BASE_URL
npx wrangler secret put OPENAI_API_KEY
npx wrangler secret put OPENAI_MODEL
npx wrangler secret put AUTH_TOKEN   # 可用 python agent/sync.py --gen-token 自动生成
```
然后双击 **[deploy-cloudflare.bat](./deploy-cloudflare.bat)**（迁移脚本已包含 `upload_texts` 表）。不想在本地跑 CLI 的话，也可以在自己的私有部署仓库用 GitHub Actions 拉取本仓库部署，详见 **[DEPLOY_AND_TEST.md](./DEPLOY_AND_TEST.md)**。

### 3. 自有 VPS Docker / Vercel 预览
- **Docker 自托管**：复制 `.env.example` 为 `.env` → `docker compose up -d --build`（数据持久在 `./data`）。
- **Vercel 快速预览**：双击 **[deploy-vercel.bat](./deploy-vercel.bat)**（`/tmp/zhitree.sqlite` 冷启动会重置）。

完整部署与验收清单见 **[DEPLOY_AND_TEST.md](./DEPLOY_AND_TEST.md)**。

---

## 四、电脑端同步与本地 DeepSeek / AI Agent 接入（双向闭环）

### 方式一：配置文件驱动本地同步（推荐，零命令行参数）

只需 3 步，以后双击即可自动同步：

1. **一键生成 `AUTH_TOKEN`**：
   - 在后台/偏好页面点击 **「一键自动生成 AUTH_TOKEN」**（前端会自动同步保存，不会把自己锁在门外）；
   - 或在终端运行：`python agent/sync.py --gen-token`（生成 `fn_...` 51 位强随机令牌）。
2. **准备 `sync.config.json`**（已加入 `.gitignore`，不会误提交 Git）：
   - **最省事**：在 App/网页「偏好」点击 **「导出 sync.config.json」**，放到 FlowNote 根目录；
   - **或者**复制 **[sync.config.example.json](./sync.config.example.json)** 改名为 `sync.config.json`，填入 `server`、`outDir`、`authToken`；
   - **或者**直接双击 **[sync-pc.bat](./sync-pc.bat)**，首次缺失配置时会自动弹出 10 秒中文向导（输入 `gen` 可直接生成令牌）。
3. **双击 [sync-pc.bat](./sync-pc.bat) 或 [control-pc.bat](./control-pc.bat) 开始双向同步**：
   - 自动读取 `sync.config.json`（优先级：命令行参数 > 环境变量 > `sync.config.json` > 默认值）；
   - **双向同步**：`inbox/`、`projects/`、`english/` 下的修改与新建 `.md` 自动带乐观锁推回云端并同步手机（手机切回前台自动刷新，前台活跃每 15s 增量拉取）；双端同时改时绝不覆盖，自动另存 `*.conflict-*.md`；
   - **`TODO.md` 双向勾选**：把 `[ ]` 改为 `[x]`（保留末尾 `<!-- todo:... -->`）自动回写手机待办；
   - **`local/` 纯本地隔离**：绝不上传、绝不覆盖；也可在本地 PC 控制台（`http://127.0.0.1:3081`）一键「移入云同步」；
   - 同步目录同时包含 **`INDEX.md`**、独立附件 **`uploads/`** 及 PDF/DOCX/XLSX 提取文本 **`uploads/*.extracted.md`**。
   - **Windows 无黑窗开机自启（任务计划每 5 分钟静默同步，命令行不含明文 Token）**：
     ```powershell
     $action = New-ScheduledTaskAction -Execute "pythonw.exe" -Argument "e:\AI-Notes\zhitree\agent\sync.py --config e:\AI-Notes\zhitree\sync.config.json --once"
     $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
     Register-ScheduledTask -TaskName "FlowNote-PC-Sync" -Action $action -Trigger $trigger -Force
     ```

### 方式二：MCP 协议双向直连（HTTP + stdio 双模式）
- **Streamable HTTP MCP**（Cursor / Cherry Studio / Claude）：
```json
{
  "mcpServers": {
    "flownote": {
      "url": "https://flownote-api.zhitree.top/mcp",
      "headers": { "Authorization": "Bearer 你的AUTH_TOKEN（未设可省略）" }
    }
  }
}
```
- **Codex（`~/.codex/config.toml`）**：
```toml
[mcp_servers.flownote]
url = "https://flownote-api.zhitree.top/mcp"
```
- **仅支持 `stdio` 的客户端**（零依赖桥接器 **[agent/mcp_bridge.py](./agent/mcp_bridge.py)** 会**自动读取同一份 `sync.config.json`**，无需重复填 URL 和 Token）：
```json
{
  "mcpServers": {
    "flownote": {
      "command": "python",
      "args": ["e:\\AI-Notes\\zhitree\\agent\\mcp_bridge.py"]
    }
  }
}
```

内置 5 个工具：`memory_search`、`asset_get`、`handoff_get`、`progress_report`、`capture`。

---

## 五、自动化 Release 与文档同步

本仓库已配置 3 条 GitHub Actions 流水线（[`.github/workflows/`](./.github/workflows)）：
- **`ci.yml`**：每次 Push / PR 自动检查 12 个共享后端模块零 `node:` 导入、TS 类型、Vite 构建与 Python 语法。
- **`release.yml`**：只需推送版本标签即可**全自动更新文档 + 构建 Android APK & iOS 未签名 `.ipa`（`macos-latest`）+ 发布 Release**：
  ```bash
  git tag v2.9.2
  git push origin v2.9.2
  ```
  自动执行 `scripts/sync-release-docs.mjs` 同步更新 `README.md`、`README_EN.md`、`CHANGELOG.md`、`docs/architecture.html`、`package.json` 与 `build.gradle`，并附带 `FlowNote-vX.Y.Z.apk`、`FlowNote-vX.Y.Z-unsigned.ipa`（可用 AltStore / SideStore / Sideloadly 侧载，或在 Mac 上签名上传 TestFlight）与 SHA256 校验文件发布 Release。
- **`pages.yml`**：自动把 `docs/`（架构文档、互动 Demo 与 `CNAME`）部署到 GitHub Pages（**`https://docs.zhitree.top`**）。
  > 下载落地页与 SEO 文件（`index.html`、`robots.txt`、`sitemap.xml`）独立存放在闭源建站仓库 `zhitree-site/`，用于部署到 Vercel（`flownote.zhitree.top`）。

---

## 支持与开源协议

如果 **流记 · FlowNote** 对你的 AI 工作流有帮助，欢迎点一颗 **Star ⭐** 支持持续迭代，或提交 [Issue / PR](https://github.com/Phoenix-deeplot/FlowNote/issues) 反馈需求与建议。

基于 [Apache-2.0](./LICENSE) 开源 · 更新日志见 [CHANGELOG.md](./CHANGELOG.md) · 官网 [flownote.zhitree.top](https://flownote.zhitree.top) · 架构文档 [docs.zhitree.top](https://docs.zhitree.top/architecture.html)。
