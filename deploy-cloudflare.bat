@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

findstr /C:"REPLACE_WITH_YOUR_D1_ID" wrangler.jsonc >nul
if %errorlevel%==0 (
  echo.
  echo [提示] 尚未配置 Cloudflare D1 database_id！
  echo 请先执行以下两步（完全免费）：
  echo   1. npx wrangler login
  echo   2. npx wrangler d1 create zhitree-db
  echo 然后把输出的 database_id 填入 wrangler.jsonc，并按需配置模型密钥：
  echo   npx wrangler secret put OPENAI_BASE_URL
  echo   npx wrangler secret put OPENAI_API_KEY
  echo   npx wrangler secret put OPENAI_MODEL
  echo   （可选）npx wrangler secret put AUTH_TOKEN
  echo 配置完成后重新运行本脚本即可一键上线。
  echo.
  pause
  exit /b 1
)

echo [1/3] 构建前端与 PWA...
call npm run build || goto :err

echo [2/3] 执行 D1 数据库表迁移（含 upload_texts 表）...
call npx wrangler d1 execute zhitree-db --remote --file=migrations/0001_init.sql || goto :err

echo [3/3] 部署到 Cloudflare Workers（默认 api-only 模式 + HTTPS）...
call npx wrangler deploy || goto :err

echo.
echo 部署完成！
echo   - 默认模式 WEB_UI_MODE=api-only：仅暴露 App API（/v1/*）、/mcp、/share/*、/health，
echo     浏览器直接访问 / 会 302 跳转至 https://flownote.zhitree.top（避免公开匿名 Web 聊天入口）。
echo   - 站长私有运营后台（可选）：设置 ADMIN_HOST=flownote-admin.zhitree.top 与 ADMIN_EMAILS=你的邮箱，
echo     并在 Cloudflare Zero Trust Access 中保护 flownote-admin.zhitree.top，开放注册时设 LOCK_MODEL_SETTINGS=true。
echo   - 公网部署建议务必设置访问令牌：npx wrangler secret put AUTH_TOKEN
echo   - 若自建用户需要开启私有 iPhone PWA，请将 wrangler.jsonc 中 WEB_UI_MODE 改为 "public" 并配置 AUTH_TOKEN。
echo   - 把输出的 *.workers.dev（或绑定的 flownote-api.zhitree.top）填入 App「偏好 → 云端服务器连接」即可使用。
pause
goto :eof

:err
echo 部署失败，请检查上方错误信息。
pause
exit /b 1
