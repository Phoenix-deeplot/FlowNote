@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "SERVER=%~1"
if "%SERVER%"=="" set "SERVER=http://127.0.0.1:3080"

set "OUT_DIR=%~2"
if "%OUT_DIR%"=="" set "OUT_DIR=e:\AI-Notes\zt"

set "TOKEN=%~3"

echo.
echo [流记 · FlowNote] 启动本地增量同步 Agent（卡片 + TODO.md + INDEX.md + 独立附件）
echo   后端地址: %SERVER%
echo   同步目录: %OUT_DIR%
echo.

if "%TOKEN%"=="" (
  python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --watch
) else (
  python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --token "%TOKEN%" --watch
)

pause
