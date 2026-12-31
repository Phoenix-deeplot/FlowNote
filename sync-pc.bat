@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 goto :no_python

if not "%~1"=="" goto :cli_mode
if not exist "sync.config.json" goto :init_cfg
goto :start_bg

:cli_mode
set "SERVER=%~1"
set "OUT_DIR=%~2"
if "%OUT_DIR%"=="" set "OUT_DIR=e:\AI-Notes\zt"
set "TOKEN=%~3"
echo.
echo [FlowNote] Starting PC sync agent [CLI foreground mode]
echo   Server: %SERVER%
echo   OutDir: %OUT_DIR%
echo.
if "%TOKEN%"=="" python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --watch
if not "%TOKEN%"=="" python agent\sync.py --server "%SERVER%" --out "%OUT_DIR%" --token "%TOKEN%" --watch
pause
goto :eof

:init_cfg
echo.
echo [FlowNote] sync.config.json not found. Starting setup wizard...
python agent\sync.py --init
if not exist "sync.config.json" goto :cancel_cfg
goto :start_bg

:start_bg
if not exist "sync.pid" goto :preflight
set "OLD_PID="
set /p OLD_PID=<"sync.pid"
if "%OLD_PID%"=="" goto :preflight
tasklist /FI "PID eq %OLD_PID%" /NH 2>nul | findstr /R /I "pythonw\.exe python\.exe" >nul
if errorlevel 1 goto :stale_pid
echo.
echo [FlowNote] Background sync is already running [PID=%OLD_PID%].
echo            Run stop-sync.bat to stop it. Logs: sync.log
ping -n 3 127.0.0.1 >nul
goto :eof

:stale_pid
del /Q "sync.pid" >nul 2>nul

:preflight
echo.
echo [FlowNote] Checking connection and running initial sync...
python agent\sync.py --config sync.config.json --once
if errorlevel 1 goto :err

findstr /R /I "\"mode\"[ ]*:[ ]*\"once\"" sync.config.json >nul
if not errorlevel 1 goto :once_done

set "PYW=pythonw"
where pythonw >nul 2>nul
if errorlevel 1 set "PYW=python"
if "%PYW%"=="python" echo [Info] pythonw not found, falling back to python.exe

echo [FlowNote] Launching silent background sync...
if "%PYW%"=="pythonw" start "" pythonw agent\sync.py --config sync.config.json --watch --pid-file sync.pid --log-file sync.log
if "%PYW%"=="python" start "" /MIN python agent\sync.py --config sync.config.json --watch --pid-file sync.pid --log-file sync.log

ping -n 3 127.0.0.1 >nul
if not exist "sync.pid" goto :bg_fail
set "NEW_PID="
set /p NEW_PID=<"sync.pid"
if "%NEW_PID%"=="" goto :bg_fail
tasklist /FI "PID eq %NEW_PID%" /NH 2>nul | findstr /R /I "pythonw\.exe python\.exe" >nul
if errorlevel 1 goto :bg_fail

echo.
echo [OK] FlowNote background bidirectional sync + Control UI started [PID=%NEW_PID%].
echo      Control UI: http://127.0.0.1:3081 ^(shortcut: control-pc.bat^)
echo      Window will close automatically. Logs: sync.log ^| Stop: stop-sync.bat
ping -n 3 127.0.0.1 >nul
exit /b 0

:once_done
echo.
echo [OK] Single sync complete [mode=once]. Window will close automatically.
ping -n 3 127.0.0.1 >nul
exit /b 0

:bg_fail
echo.
echo [Error] Background sync did not stay running. Recent sync.log:
if exist "sync.log" type "sync.log"
pause
exit /b 1

:cancel_cfg
echo [FlowNote] Config was not created. Cancelled.
pause
exit /b 1

:no_python
echo [FlowNote] Python not found in PATH. Please install Python 3 first.
pause
exit /b 1

:err
echo.
echo [FlowNote] Preflight sync failed. Check logs above.
pause
exit /b 1
