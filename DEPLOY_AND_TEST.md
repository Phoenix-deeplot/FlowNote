# 流记 · FlowNote — 云端部署与 App 内测指南

本项目采用 **React + Capacitor 单代码库原生壳**，同时产出 **Android 可安装 APK**、**iOS Xcode 工程** 与 **PWA 网页端**，100% 复用 FlowNote v2.9.1 全量功能（单一记录流、PDF/Word/Excel 解析、拍照识图、语音三级容灾、英语词卡 2.0 + 晚间 FSRS 复习、四套主题导出、左滑删除）。

---

## 一、后端云端部署（三选一）

### 方案 A（推荐）：Cloudflare Workers + D1（纯 API 后端，免费、持久化、自带 HTTPS）

推荐与 **Vercel 静态官网（`zhitree.top`）** 分工部署：**官网只负责展示、下载与 SEO**，**Cloudflare Workers + D1 负责 App 后端 API（`api.zhitree.top`）**，避免公开匿名 Web 聊天入口与密钥泄露风险。

#### 方式 A1（推荐，免本机 CLI）：在私有部署仓库通过 GitHub Actions 一键部署

如果你不想把部署记录、Worker 名称或 Actions 日志留在公开仓库，可以在**自己的私有部署仓库**中新建 `.github/workflows/deploy-cloudflare.yml`，在工作流里拉取本仓库代码、注入私有 Secrets（`CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`、`CF_D1_DATABASE_ID`）并执行 D1 迁移与 `wrangler deploy`。

1. **Cloudflare 网页端准备（只需一次）**：
   - 左侧 `Storage & Databases → D1 SQL Database → Create`，新建 `zhitree-db`，复制它的 **Database ID**；
   - 右上角头像 → `My Profile → API Tokens → Create Token`，基于 **Edit Cloudflare Workers** 模板创建（确保包含 D1 Edit 权限），复制 Token；同时在主页 URL 或侧栏复制 **Account ID**。
2. **私有仓库配置 3 个 Secret**（`Settings → Secrets and variables → Actions → New repository secret`）：
   - `CLOUDFLARE_API_TOKEN`
   - `CLOUDFLARE_ACCOUNT_ID`
   - `CF_D1_DATABASE_ID`
   - *(可选 Repository Variables：`CF_WORKER_NAME`、`CF_D1_DATABASE_NAME`、`CF_SITE_URL`)*
3. **一键触发部署**：打开私有仓库 `Actions → Run workflow`（默认 `web_ui_mode = api-only`、`run_migration = true`）。
4. **首次部署后配置门禁与模型**（后续重跑 workflow 会自动保留）：
   - 建议在 Cloudflare Worker 后台 `Settings → Variables and Secrets` 必配 `AUTH_TOKEN`（公网接口门禁密码，防止 `/v1/*` 与 `/mcp` 被陌生人调用）；
   - `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL`（及可选 `VISION_*`）既可以在 Secrets 设默认值，也可以直接在 App/管理后台设置页填写（存入 D1 的配置优先级高于环境变量默认值）；
   - `Settings → Domains & Routes` 绑定自定义域名 `api.zhitree.top`，访问 `https://api.zhitree.top/health` 验证返回 `ok: true`。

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
   # 强烈建议：公网部署配置访问令牌
   npx wrangler secret put AUTH_TOKEN
   ```
4. 默认运行模式（可在 `wrangler.jsonc` 的 `vars` 中调整）：
   - `WEB_UI_MODE = "api-only"`（**默认**）：仅暴露 App API（`/v1/*`）、`/mcp`、`/share/*`、`/health`；浏览器访问根路径 `/` 会 `302` 跳转到 `SITE_URL`（默认 `https://zhitree.top`），避免公开匿名网页入口。
   - `WEB_UI_MODE = "public"`（可选，仅供极客自建私有 iPhone PWA）：配合 `AUTH_TOKEN` 一起开启，Safari「添加到主屏幕」即可全屏使用。
   - `SITE_URL = "https://zhitree.top"`：官网展示页地址。
5. 双击运行 [deploy-cloudflare.bat](./deploy-cloudflare.bat)，完成前端构建、D1 表迁移（含 `upload_texts`）和 Workers 发布。
6. 部署后将获得的 `https://zhitree.<你的子域>.workers.dev`（或绑定的自定义域名 `https://api.zhitree.top`）填入 App「偏好 → 云端服务器连接」。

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

## 三、iPhone 测试方式

- **立即可测（推荐内测）**：用 iPhone **Safari** 打开已部署的 HTTPS 后端地址 → 点击底部分享按钮 → **「添加到主屏幕」**，即可作为全屏独立 PWA 使用（支持语音、拍照、PDF/Word/Excel 解析、左滑删除）。
- **原生 iOS App（IPA / TestFlight）**：本仓库已生成标准 Xcode 工程 **`apps/web/ios/App/App.xcodeproj`**，在 macOS 上安装 Xcode 后运行 `npx cap open ios` 即可签名打包上传 TestFlight。

---

## 四、电脑本地 DeepSeek / AI Agent 接入指南

电脑端 AI 工具（DeepSeek 桌面端、Codex、Cursor、Claude、Cherry Studio 等）可通过**两种通路**调用 FlowNote 同步下来的文件与任务，推荐同时开启。

### 方式一：本地同步文件夹（所有能读本地文件的 AI 通用）

双击运行根目录 **[sync-pc.bat](./sync-pc.bat)**，或命令行执行（纯 Python 3 标准库，零外部依赖，自动遵循 App「偏好」里的同步频率）：

```powershell
# 持续同步（默认连 http://127.0.0.1:3080 -> e:\AI-Notes\zt）
python agent\sync.py --server https://你的后端域名 --out e:\AI-Notes\zt --watch

# 若后端配置了 AUTH_TOKEN：
sync-pc.bat https://你的后端域名 e:\AI-Notes\zt 你的AUTH_TOKEN

# 单次快速拉取
python agent\sync.py --server https://你的后端域名 --out e:\AI-Notes\zt --once
```

同步后的目录结构：

```text
e:\AI-Notes\zt\
├── INDEX.md          # 目录总览与 AI 读取指引（每次同步自动更新）
├── TODO.md           # 待办清单（区分自己记 / AI 提炼 / 电脑回流，附关联卡片）
├── projects\         # L2 项目活文档 / Handoff 方案（含 YAML、个人笔记与被否决方案）
├── english\          # 英语词卡 2.0
├── inbox\            # L1 知识卡片
├── uploads\          # 独立上传的 PDF / Word / Excel / 图片 / 录音
│   └── *.extracted.md # PDF/DOCX/XLSX 提取文本（纯文本 AI 可直接阅读）
├── assets\           # 卡片内嵌附件
└── local\            # 你自己在电脑手写的文件（同步脚本绝不覆盖）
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

#### 3. 仅支持 `stdio` MCP 的客户端（使用零依赖桥接器 [agent/mcp_bridge.py](./agent/mcp_bridge.py)）

```json
{
  "mcpServers": {
    "flownote": {
      "command": "python",
      "args": [
        "e:\\AI-Notes\\zhitree\\agent\\mcp_bridge.py",
        "--url",
        "https://你的后端域名/mcp",
        "--token",
        "你的AUTH_TOKEN（未设可删除 --token 两项）"
      ]
    }
  }
}
```

#### 5 个内置双向 MCP 工具

| 工具名 | 方向 | 作用 |
|---|---|---|
| `memory_search` | 读取 | 检索高价值 L1/L2 卡片（★重点权重 ×1.6，含被否决方案） |
| `asset_get` | 读取 | 读取指定卡片/活文档全文与原始对话溯源 |
| `handoff_get` | 读取 | 按项目名拉取标准化 Handoff 上下文，零重复解释续做 |
| `progress_report` | 回写 | 回写电脑端执行进度，并可将待拍板分歧推入手机「记录」流和「今日待办」 |
| `capture` | 回写 | 将本地 Agent 结论直接写入 FlowNote 成卡 |

> [!TIP]
> **公网安全建议**：部署给外部人员测试前，务必在后端环境变量配置 `AUTH_TOKEN`。设置后 `/v1/*` 与 `/mcp`（`GET` 与 `POST`）都会强制校验 `Bearer <token>`（也兼容 `?token=<token>`）。

---

## 五、内测验收清单

- [ ] **基础对话与 Skill**：发送消息、切换 `Skill` 胶囊并发送，核对气泡整洁与流式/Markdown 排版
- [ ] **文档解析**：上传 `.pdf`（文字版与扫描版）、`.docx`、`.xlsx`、`.md`，核对提取字数提示与 AI 摘要
- [ ] **拍照与识图**：底部 `＋` → 现场拍照 / 相册选图 → 点快捷识图按钮
- [ ] **语音输入**：切换麦克风图标 → 长按说话 → 松开发送转写
- [ ] **卡片与左滑删除**：AI 气泡点「存卡」→ 切到「卡片」展开详情 → **左滑卡片确认删除按钮始终可见且可删**
- [ ] **今日页**：底部单手新增待办、切换到「晚间复习」完成 FSRS 卡片打卡
- [ ] **分享链接**：点 AI 气泡/卡片「分享」，验证复制出的链接指向真实云端域名而非 `localhost`
