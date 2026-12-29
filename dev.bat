@echo off
chcp 65001 >nul
cd /d "%~dp0"
start "Zhitree-Server-3080" cmd /k "node --watch apps\server\src\index.ts"
start "Zhitree-Web-5173" cmd /k "npm --prefix apps\web run dev"
echo 已启动前后端开发窗口：前端 http://localhost:5173  后端 http://localhost:3080
