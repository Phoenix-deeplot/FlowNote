# 流记 · FlowNote — 云端部署与 App 内测指南

本项目采用 **React + Capacitor 单代码库原生壳**，同时产出 **Android 可安装 APK**、**iOS Xcode 工程** 与 **PWA 网页端**，100% 复用 FlowNote v2.9.1 全量功能（单一记录流、PDF/Word/Excel 解析、拍照识图、语音三级容灾、英语词卡 2.0 + 晚间 FSRS 复习、四套主题导出、左滑删除）。

---

## 一、后端云端部署（三选一）

### 方案 A（推荐）：Cloudflare Workers + D1（纯 API 后端，免费、持久化、自带 HTTPS）

推荐采用 **三域隔离架构**（全部使用 `*.zhitree.top` 一级子域，避开 Cloudflare 免费版 Universal SSL 不覆盖二级子域的限制）：

- **公开官网 & 下载页（Vercel）**：`https://flownote.zhitree.top`（产品详情、APK 下载、SEO）
- **App & MCP 专用纯 API（Cloudflare Workers）**：`https://flownote-api.zhitree.top`（不挂 Access，靠 `AUTH_TOKEN` 鉴权，`/admin/*` 返回 `404`）
- **站长私有运营后台（同一个 Worker）**：`https://flownote-admin.zhitree.top`（挂 **Cloudflare Zero Trust Access 邮箱白名单** + `ADMIN_EMAILS` 二次校验，访问 `/admin` 与 `/admin/v1/*`）

#### 方式 A1（推荐，免本机 CLI）：在私有部署仓库通过 GitHub Actions 一键部署

如果你不想把部署记录、Worker 名称或 Actions 日志留在公开仓库，可以在**自己的私有部署仓库**中新建 `.github/workflows/deploy-cloudflare.yml`，在工作流里拉取本仓库代码、注入私有 Secrets（`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`CF_D1_DATABASE_ID`）并执行 D1 迁移与 `wrangler deploy`。

1. **Cloudflare 网页端准备（只需一次）**：
   - 左侧 `Storage & Databases → D1 SQL Database → Create`，新建 `zhitree-db`，复制它的 **Database ID**；
   - 右上角头像 → `My Profile → API Tokens → Create Token`，基于 **Edit Cloudflare Workers** 模板创建（确保包含 D1 Edit 权限），复制 Token；同时在主页 URL 或侧栏复制 **Account ID**。
2. **私有仓库配置 3 个 Secret**（`Settings → Secrets and variables → Actions → New repository secret`）：
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CF_D1_DATABASE_ID`
   - *(可选 Repository Variables：`CF_WORKER_NAME`、`CF_D1_DATABASE_NAME`、`CF_SITE_URL`、`CF_ADMIN_HOST`、`CF_LOCK_MODEL_SETTINGS`)*
3. **一键触发部署**：打开私有仓库 `Actions → Run workflow`（默认 `web_ui_mode = api-only`、`run_migration = true`）。
4. **首次部署后配置门禁、域名与 Zero Trust Access**（后续重跑 workflow 会自动保留）：
   - 在 Cloudflare Worker 后台 `Settings → Variables and Secrets` 必配 `AUTH_TOKEN`（公网接口门禁密码），建议同时配 `ADMIN_EMAILS`（允许访问站长后台的邮箱，多个用逗号分隔）；
   - `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL`（及可选 `VISION_*`）既可在 Secrets 设默认值，也可直接在后台设置页填写（D1 持久化配置优先级高于环境变量默认值）；
   - `Settings → Domains & Routes` 同时绑定两个自定义域：`flownote-api.zhitree.top` 与 `flownote-admin.zhitree.top`；
   - 在 Cloudflare **Zero Trust → Access → Applications** 新建应用保护 `flownote-admin.zhitree.top`，策略设为仅允许你的邮箱通过一次性验证码或 GitHub 登录（**不要**给 `flownote-api.zhitree.top` 加 Access）；
   - 访问 `https://flownote-api.zhitree.top/health` 验证返回 `ok: true`，访问 `https://flownote-admin.zhitree.top/admin` 验证邮箱门禁生效。

#### 方式 A2（本机 CLI 部署）

1. 登录并创建数据库（只需执行一次）：
   ```powershell
   npx wrangler login
   npx wrangler d1 create zhitree-db
   ```
2. 将输出的 `database_id` 填入 [wrangler.jsonc](./wrangler.jsonc) 替换 `REPLACE_WITH_YOUR_D1_ID`。
3. 写入后端模型密钥（密钥保存在云端，不落入前端）：
   ```powershell
   npx wrangler secret put OPENAI_BASE_URL   # 例如 https://api.deepseek.com/v1
   npx wrangler secret put OPENAI_API_KEY    # 你的 API Key
   npx wrangler secret put OPENAI_MODEL      # 例如 deepseek-chat
   # 可选：独立视觉识图（如智谱 glm-4v-flash / Qwen2.5-VL）
   npx wrangler secret put VISION_BASE_URL
   npx wrangler secret put VISION_API_KEY
   npx wrangler secret put VISION_MODEL
   # 强烈建议：公网部署配置访问令牌 & 站长邮箱白名单
   npx wrangler secret put AUTH_TOKEN
   npx wrangler secret put ADMIN_EMAILS      # 你的邮箱，配合 ADMIN_HOST 与 Zero Trust Access
   ```
4. 默认运行模式与双面隔离变量（可在 `wrangler.jsonc` 的 `vars` 中调整）：
   - `WEB_UI_MODE = "api-only"`（**默认**）：仅暴露 App API（`/v1/*`）、`/mcp`、`/share/*`、`/health`；浏览器访问根路径 `/` 会 `302` 跳转到 `SITE_URL`（默认 `https://flownote.zhitree.top`）。
   - `WEB_UI_MODE = "public"`（可选，仅供极客自建私有 iPhone PWA）：配合 `AUTH_TOKEN` 一起开启，Safari「添加到主屏幕」即可全屏使用。
   - `SITE_URL = "https://flownote.zhitree.top"`：官网展示页地址。
   - `ADMIN_HOST = ""`（单人默认留空隐藏；站长部署填入如 `"flownote-admin.zhitree.top"` 后，`/admin` 与 `/admin/v1/*` 仅在该域名下响应）。
   - `LOCK_MODEL_SETTINGS = "false"`（单人默认 `false`；开放多用户注册时改为 `"true"`，防止普通用户通过 `PUT /v1/settings` 修改平台全局模型 Key，仅保留个人复习/同步偏好；Phase 2 可叠加用户自带 Token / BYOK 与按量计费）。
5. 双击运行 [deploy-cloudflare.bat](./deploy-cloudflare.bat)，完成前端构建、D1 表迁移（含 `upload_texts`）和 Workers 发布。
6. 部署后将获得的 `https://zhitree.<你的子域>.workers.dev`（或绑定的自定义域名 `https://flownote-api.zhitree.top`）填入 App「偏好 → 云端服务器连接」。

### 方案 B：自有 VPS / 服务器 Docker 一键部署（适合 `zhitree.top`）

1. 在服务器克隆项目并创建 `.env`（可参考 `.env.example`）。
2. 启动容器（数据持久化在 `./data/zhitree.sqlite`）：
   ```bash
   docker compose up -d --build
   ```
3. 使用 Nginx / Caddy 反向代理 `https://flownote.zhitree.top` → `http://127.0.0.1:3080`（手机录音与实时拍照需要 HTTPS）。

### 方案 C：Vercel 快速预览（适合临时演示）

双击 [deploy-vercel.bat](./deploy-vercel.bat)（或运行 `npm run deploy:vercel`）。  
注意：Vercel Serverless 使用 `/tmp/zhitree.sqlite`，冷启动后数据会重置，**长期使用推荐方案 A 或方案 B**。

---

## 二、Android 真机安装与测试

- 已预编译好的通用安装包：**`releases/FlowNote-v2.9-debug.apk`**。
- **配置后端地址方式 1（免重打包）**：安装打开 App → 点击右上角「**偏好**」→ 在「云端服务器连接」填入你的 HTTPS 后端地址（或局域网 `http://192.168.x.x:3080`）→ 点击「测试连接」→「应用并重连」。
- **配置后端地址方式 2（给测试者发免配置版）**：直接运行：
  ```powershell
  build-android-apk.bat https://你的后端域名
  ```
  脚本会自动把地址内置进前端包并重新产出 `releases/FlowNote-v2.9-debug.apk`，测试者装完打开即用。

---

## 三、iPhone 测试方式（免 Mac 自动打包 `.ipa` + PWA）

- **方式 1（零配置立即可测）**：用 iPhone **Safari** 打开已部署的 HTTPS 后端地址（自建需设 `WEB_UI_MODE=public`）→ 点击底部分享按钮 → **「添加到主屏幕」**，即可作为全屏独立 PWA 使用（支持语音、拍照、PDF/Word/Excel 解析、左滑删除）。
- **方式 2（自动化打包未签名 `.ipa`，无需本地 Mac）**：
  - 公开仓库 `release.yml` 每次发版 tag 会在 GitHub **`macos-latest`** runner 上自动构建 **`FlowNote-vX.Y.Z-unsigned.ipa`** + `SHA256SUMS-ios.txt` 并上传到 GitHub Releases；
  - 私有仓库 `FlowNote_V0` 已配置独立工作流 **`.github/workflows/build-ios.yml`**（手动点 **Run workflow** 即可产出内置 `https://flownote-api.zhitree.top` 的商业版 `FlowNote-cloud-unsigned.ipa`）；
  - 安装方式：使用 **AltStore / SideStore / Sideloadly** 自签侧载到 iPhone（免费 Apple ID 7 天重签），或使用付费开发者证书重签上传 **TestFlight**。
- **方式 3（原生 Xcode 工程）**：仓库已包含 Capacitor 8 SPM 工程 **`apps/web/ios/App/App.xcodeproj`**，在 macOS 上安装 Xcode 后运行 `npx cap open ios` 即可直接真机调试与上架。

---

## 四、电脑本地 DeepSeek / AI Agent 接入指南

电脑端 AI 工具（DeepSeek 桌面端、Codex、Cursor、Claude、Cherry Studio 等）可通过**两种通路**调用 FlowNote 同步下来的文件与任务，推荐同时开启。

### 方式一：配置文件驱动本地同步（推荐，免命令行参数）

纯 Python 3 标准库，零外部依赖，自动遵循 App「偏好」里的同步频率，且 `sync.config.json` 已加入 `.gitignore` 防止误提交令牌：

1. **生成 `AUTH_TOKEN`**：在后台/偏好页点 **「一键自动生成 AUTH_TOKEN」**（前端自动保存不会自锁），或运行：
   ```powershell
   python agent\sync.py --gen-token
   ```
2. **创建 `sync.config.json`**（三选一）：
   - 在 App/网页「偏好」点击 **「导出 sync.config.json」**，放到 FlowNote 根目录；
   - 复制 [sync.config.example.json](./sync.config.example.json) 为 `sync.config.json` 填入 `server` / `outDir` / `authToken`；
   - 直接双击 **[sync-pc.bat](./sync-pc.bat)**（未检测到配置时会自动启动 10 秒中文向导 `python agent\sync.py --init`）。
3. **启动与停止**：
   ```powershell
   # 双击 sync-pc.bat：校验首轮同步后自动转入 pythonw 静默后台双向同步并挂载本地控制台 (:3081)
   # 双击 control-pc.bat：打开极简本地 PC Control 控制台 http://127.0.0.1:3081
   # 双击 stop-sync.bat：一键停止后台同步/控制台进程并清理 sync.pid

   # 也可命令行单次双向同步验证：
   python agent\sync.py --config sync.config.json --once

   # Windows 无黑窗任务计划（每 5 分钟静默同步，不含明文 Token）
   $action = New-ScheduledTaskAction -Execute "pythonw.exe" -Argument "e:\AI-Notes\zhitree\agent\sync.py --config e:\AI-Notes\zhitree\sync.config.json --once"
   $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 5)
   Register-ScheduledTask -TaskName "FlowNote-PC-Sync" -Action $action -Trigger $trigger -Force
   ```

> 参数优先级：命令行参数 > 环境变量（`FLOWNOTE_SERVER` / `FLOWNOTE_OUT_DIR` / `FLOWNOTE_AUTH_TOKEN`）> `sync.config.json` > 默认值。

同步后的目录结构：

```text
e:\AI-Notes\zt\
├── INDEX.md          # 目录总览与 AI 读取指引（每次同步自动更新）
├── TODO.md           # 待办清单（双向勾选同步：保留 <!-- todo:... --> 锚点）
├── projects\         # L2 项目活文档 / Handoff 方案（双向同步；冲突另存 *.conflict-*.md）
├── english\          # 英语词卡 2.0（双向同步）
├── inbox\            # L1 知识卡片（双向同步；新建 .md 自动回写 Frontmatter 并推手机）
├── uploads\          # 独立上传的 PDF / Word / Excel / 图片 / 录音
│   └── *.extracted.md # PDF/DOCX/XLSX 提取文本（纯文本 AI 可直接阅读）
├── assets\           # 卡片内嵌附件
└── local\            # 你自己在电脑手写的纯本地草稿（永不上传、绝不覆盖；可在控制台一键移入 inbox）
```

**常见本地 AI 接法：**
- **Codex / Cursor / Claude Code / Antigravity**：直接将 `e:\AI-Notes\zt` 加入工作区，优先读 `INDEX.md` 与 `TODO.md`。
- **DeepSeek 桌面端（Cherry Studio / AnythingLLM / Obsidian AI）**：填入 DeepSeek API Key 后，把 `e:\AI-Notes\zt` 设为本地知识库目录（或挂载 Filesystem MCP）即可检索分析全部卡片与 `.extracted.md` 文档。
- **网页版 DeepSeek**：浏览器无法直接读本地磁盘，需手动拖入 `.md`；想全自动建议用 Cherry Studio / Cursor + DeepSeek API。

### 方式二：直连 FlowNote MCP（双向任务与知识闭环，推荐）

只读文件夹只能**单向看**；接入 MCP 后可实现 **「读任务 → 执行 → 回推进度/待拍板到手机」** 完整闭环。后端已内置 Streamable HTTP MCP 端点 `https://你的后端域名/mcp`（本地为 `http://127.0.0.1:3080/mcp`），可用 `GET /mcp` 探活。

#### 1. Streamable HTTP MCP 通用 JSON（Cursor / Cherry Studio / Claude 等）

```json
{
  "mcpServers": {
    "flownote": {
      "url": "https://你的后端域名/mcp",
      "headers": {
        "Authorization": "Bearer 你的AUTH_TOKEN（后端未设可省略）"
      }
    }
  }
}
```

#### 2. Codex 配置（`~/.codex/config.toml`）

```toml
[mcp_servers.flownote]
url = "https://你的后端域名/mcp"
# 若后端设置了 AUTH_TOKEN，可附加 bearer_token_env_var 或改用下方 stdio 桥接器
```

#### 3. 仅支持 `stdio` MCP 的客户端（[agent/mcp_bridge.py](./agent/mcp_bridge.py) 自动读取 `sync.config.json`）

```json
{
  "mcpServers": {
    "flownote": {
      "command": "python",
      "args": [
        "e:\\AI-Notes\\zhitree\\agent\\mcp_bridge.py"
      ]
    }
  }
}
```
*(若想手动指定不同配置，也可追加 `"--config", "路径"` 或 `"--url", "...", "--token", "..."`。)*

#### 5 个内置双向 MCP 工具

| 工具名 | 方向 | 作用 |
|---|---|---|
| `memory_search` | 读取 | 检索高价值 L1/L2 卡片（★重点权重 ×1.6，含被否决方案） |
| `asset_get` | 读取 | 读取指定卡片/活文档全文与原始对话溯源 |
| `handoff_get` | 读取 | 按项目名拉取标准化 Handoff 上下文，零重复解释续做 |
| `progress_report` | 回写 | 回写电脑端执行进度，并可将待拍板分歧推入手机「记录」流和「今日待办」 |
| `capture` | 回写 | 将本地 Agent 结论直接写入 FlowNote 成卡 |

> [!TIP]
> **公网安全与极速连接建议**：
> - 部署给外部或公网自用前，务必配置 `AUTH_TOKEN` 与可选的 **`ADMIN_PASSWORD`**（环境变量 / Cloudflare Secret）。设完后，**人在远方无电脑**时打开 App 启动页直接用个人密码（支持 Face ID 自动填充）登录领取 Token，同 IP 连错 5 次自动锁定 5 分钟。
> - **正在电脑前**时，双击 `control-pc.bat` 点 **「📱 连接手机」**（或运行 `python agent/sync.py --pair`）生成 5 分钟一次性二维码与 6 位短码，手机扫码/粘贴即连（本地 `127.0.0.1` 自动替换为局域网 IP）。
> - **iPhone / iPad 试用**：① 最省事用 **Safari 打开 `https://app.zhitree.top`** → 密码登录（支持 Face ID）→ 分享 → **「添加到主屏幕」**（零签名永不过期，与 `flownote-admin.zhitree.top` 站长后台彻底隔离）；② 原生体验可下载 **[FlowNote-v2.9.4-unsigned.ipa](https://github.com/Phoenix-deeplot/FlowNote/releases/download/v2.9.4/FlowNote-v2.9.4-unsigned.ipa)**，在 Windows/macOS 用 **Sideloadly / AltStore / SideStore** 免费 Apple ID 自签安装并开启开发者模式与证书信任。

---

## 五、内测验收清单

- [ ] **基础对话与 Skill**：发送消息、切换 `Skill` 胶囊并发送，核对气泡整洁与流式/Markdown 排版
- [ ] **文档解析**：上传 `.pdf`（文字版与扫描版）、`.docx`、`.xlsx`、`.md`，核对提取字数提示与 AI 摘要
- [ ] **拍照与识图**：底部 `＋` → 现场拍照 / 相册选图 → 点快捷识图按钮
- [ ] **语音输入**：切换麦克风图标 → 长按说话 → 松开发送转写
- [ ] **卡片与左滑删除**：AI 气泡点「存卡」→ 切到「卡片」展开详情 → **左滑卡片确认删除按钮始终可见且可删**
- [ ] **今日页**：底部单手新增待办、切换到「晚间复习」完成 FSRS 卡片打卡
- [ ] **分享链接**：点 AI 气泡/卡片「分享」，验证复制出的链接指向真实云端域名而非 `localhost`
