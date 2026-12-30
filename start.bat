@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto :no_node

if not exist "apps\server\node_modules" goto :install_server
:after_server
if not exist "apps\web\node_modules" goto :install_web
:after_web
if not exist "apps\web\dist\index.html" goto :build_web
:after_build

echo [3/3] Starting FlowNote server: http://localhost:3080
start "" http://localhost:3080
node apps\server\src\index.ts || goto :err
goto :eof

:install_server
echo [1/3] Installing server dependencies...
call npm --prefix apps\server install || goto :err
goto :after_server

:install_web
echo [1/3] Installing web dependencies...
call npm --prefix apps\web install || goto :err
goto :after_web

:build_web
echo [2/3] Building web PWA...
call npm run build || goto :err
goto :after_build

:no_node
echo [Error] Node.js not found in PATH.
pause
exit /b 1

:err
echo.
echo [Error] Startup failed. Check logs above.
pause
exit /b 1
