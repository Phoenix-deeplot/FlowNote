# 更新日志（Changelog）

本文件由 `scripts/sync-release-docs.mjs` 与 GitHub Actions 自动维护。

<!-- CHANGELOG_TOP -->

## v2.9.4 (2026-12-31)

- Merge branch 'master' of github.com:Phoenix-deeplot/FlowNote
- Signed-off-by: e <1774742242@qq.com>
- chore(release): sync docs for v2.9.2 [skip ci]


## v2.9.2 (2026-12-31)

- Merge branch 'master' of github.com:Phoenix-deeplot/FlowNote
- feat(sync,control,auth): two-way sync, local control console, password login & QR pairing


## v2.9.3 (2026-12-31)

- 处理IOS 打包
- feat(ios,seo,docs): add macOS IPA build, switch to docs.zhitree.top, and embed 15s demo GIF
- docs: add mobile/desktop showcase visuals and README visual overview
- feat(sync): add 1-click AUTH_TOKEN generator, sync.config.json wizard, and updated docs
- feat(admin): isolate api/admin hosts and add LOCK_MODEL_SETTINGS
- feat(deploy): support api-only Worker mode for private cloud deploy


## v2.9.1 (2026-12-29)

- 新增全主流办公文档解析：`.pdf`（前端 `pdfjs-dist` 懒加载提取文字，扫描版自动渲染首页识图）与 `.docx` / `.xlsx`（服务端零依赖 `DecompressionStream` 解析为 Markdown/表格，缓存于 `upload_texts`）。
- 升级为 **Quiet Editorial Minimalism** 高级极简视觉（温润石膏灰 + 深墨 + 线性 SVG 图标），并补齐移动端专属可读性与 `42×42px` 单手拇指热区。
- 修复卡片展开详情时左滑删除不生效问题（非 passive `touchmove` + `overflow: clip` sticky 删除按钮），移除多余编辑图标。
- 完成 **React + Capacitor** 原生壳初始化（产出 Android Debug APK 与 iOS Xcode 工程），App 内支持配置与测试云端后端地址。
- 补齐 `migrations/0001_init.sql`（`upload_texts`）、`Dockerfile` / `docker-compose.yml`、跨域 CORS、`sync-pc.bat`（同步 `INDEX.md`、`TODO.md` 与 `uploads/*.extracted.md`）、`agent/mcp_bridge.py` stdio 桥接器及 `/mcp` 鉴权。
- 开源版 `docs/` 保留前后端互动架构页（`/architecture`）；App 下载落地页与 SEO 文件（`robots.txt` / `sitemap.xml`）拆至独立闭源 Vercel 建站目录 `zhitree-site/`。
