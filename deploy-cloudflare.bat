@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

findstr /C:"REPLACE_WITH_YOUR_D1_ID" wrangler.jsonc >nul
if not errorlevel 1 goto :need_d1

echo [1/3] Building web PWA...
call npm run build || goto :err

echo [2/3] Running D1 schema migration...
call npx wrangler d1 execute zhitree-db --remote --file=migrations/0001_init.sql || goto :err

echo [3/3] Deploying to Cloudflare Workers...
call npx wrangler deploy || goto :err

echo.
echo Done!
echo   - Default WEB_UI_MODE=api-only exposes /v1/*, /mcp, /share/*, /health.
echo   - Browser requests to / redirect 302 to https://flownote.zhitree.top.
echo   - Optional admin host: set ADMIN_HOST=flownote-admin.zhitree.top and ADMIN_EMAILS.
echo   - Recommended secret: npx wrangler secret put AUTH_TOKEN
pause
goto :eof

:need_d1
echo.
echo [Info] Cloudflare D1 database_id is not configured yet in wrangler.jsonc.
echo Run once:
echo   1. npx wrangler login
echo   2. npx wrangler d1 create zhitree-db
echo Then paste database_id into wrangler.jsonc and set secrets:
echo   npx wrangler secret put OPENAI_BASE_URL
echo   npx wrangler secret put OPENAI_API_KEY
echo   npx wrangler secret put OPENAI_MODEL
echo   npx wrangler secret put AUTH_TOKEN
echo Or deploy via GitHub Actions in your private deploy repo.
echo.
pause
exit /b 1

:err
echo.
echo [Error] Deploy failed. Check logs above.
pause
exit /b 1
