@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo [提示] Vercel 适合快速在线预览（使用 /tmp/zhitree.sqlite，冷启动会重置）。
echo 长期持久化使用推荐运行 deploy-cloudflare.bat（免费 Cloudflare D1）。
echo.

echo [1/2] 构建前端 PWA...
call npm run build || goto :err

echo [2/2] 部署到 Vercel...
call vercel --prod || goto :err
pause
goto :eof

:err
echo 部署失败，请检查上方错误信息。
pause
exit /b 1
