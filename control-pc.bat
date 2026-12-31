@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 goto :no_python

if not exist "sync.config.json" call "%~dp0sync-pc.bat"
if not exist "sync.config.json" goto :eof

set "CPORT=3081"
for /f "usebackq delims=" %%P in (`python -c "import json; print(int(json.load(open('sync.config.json','r',encoding='utf-8-sig')).get('controlPort',3081) or 3081))" 2^>nul`) do set "CPORT=%%P"

powershell -NoProfile -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%CPORT%/api/status' -TimeoutSec 2; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; exit 1" >nul 2>nul
if not errorlevel 1 goto :open_ui

echo [FlowNote] Starting background bidirectional sync and Control Console...
call "%~dp0sync-pc.bat"

powershell -NoProfile -Command "for ($i=0; $i -lt 10; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%CPORT%/api/status' -TimeoutSec 1; if ($r.StatusCode -eq 200) { exit 0 } } catch {}; Start-Sleep -Milliseconds 500 }; exit 1" >nul 2>nul
if errorlevel 1 goto :fallback_standalone

:open_ui
echo [OK] Opening FlowNote PC Control Console: http://127.0.0.1:%CPORT%
start "" "http://127.0.0.1:%CPORT%"
ping -n 2 127.0.0.1 >nul
exit /b 0

:fallback_standalone
echo [Info] Launching standalone Control Console on http://127.0.0.1:%CPORT%
start "" "http://127.0.0.1:%CPORT%"
python agent\control_server.py --config sync.config.json --port %CPORT%
pause
exit /b 0

:no_python
echo [FlowNote] Python not found in PATH. Please install Python 3 first.
pause
exit /b 1
