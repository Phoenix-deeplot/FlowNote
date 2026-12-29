@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

if not exist "apps\server\node_modules" (
  echo [1/3] 首次运行：安装后端依赖...
  call npm --prefix apps\server install || goto :err
)
if not exist "apps\web\node_modules" (
  echo [1/3] 首次运行：安装前端依赖...
  call npm --prefix apps\web install || goto :err
)
if not exist "apps\web\dist\index.html" (
  echo [2/3] 构建前端 PWA...
  call npm run build || goto :err
)

echo [3/3] 启动服务: http://localhost:3080
start "" http://localhost:3080
node apps\server\src\index.ts
goto :eof

:err
echo 启动失败，请检查上方错误信息。
pause
exit /b 1
