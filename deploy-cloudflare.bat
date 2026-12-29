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

echo [3/3] 部署到 Cloudflare Workers（含静态前端 + HTTPS）...
call npx wrangler deploy || goto :err

echo.
echo 部署完成！把输出的 *.workers.dev（或自定义域名）填入 App「偏好 → 云端服务器连接」即可给测试者使用。
pause
goto :eof

:err
echo 部署失败，请检查上方错误信息。
pause
exit /b 1
