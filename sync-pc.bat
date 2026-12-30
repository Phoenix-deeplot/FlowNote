@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not "%~1"=="" (
  set "SERVER=%~1"
  set "OUT_DIR=%~2"
  if "%OUT_DIR%"=="" set "OUT_DIR=e:\AI-Notes\zt"
  set "TOKEN=%~3"
  echo.
  echo [流记 · FlowNote] 启动本地增量同步 Agent（命令行模式）
  echo   后端地址: %SERVER%
  echo   同步目录: %OUT_DIR%
  echo.
  if "%TOKEN%"=="" (
    python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --watch
  ) else (
    python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --token "%TOKEN%" --watch
  )
  pause
  goto :eof
)

if not exist "sync.config.json" (
  echo.
  echo [流记 · FlowNote] 首次使用未检测到 sync.config.json，启动 10 秒配置向导...
  python agent\sync.py --init
  if not exist "sync.config.json" (
    echo [提示] 未生成配置文件，已取消启动。
    pause
    exit /b 1
  )
)

echo.
echo [流记 · FlowNote] 读取 sync.config.json 启动本地增量同步 Agent...
echo.
python agent\sync.py --config sync.config.json
pause
