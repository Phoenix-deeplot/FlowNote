@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "STOPPED=0"

if not exist "sync.pid" goto :scan_fallback
set "PID="
set /p PID=<"sync.pid"
if "%PID%"=="" goto :del_pid
taskkill /PID %PID% /F >nul 2>nul
if not errorlevel 1 set "STOPPED=1"
if "%STOPPED%"=="1" echo [OK] Stopped FlowNote sync process [PID=%PID%].

:del_pid
del /Q "sync.pid" >nul 2>nul

:scan_fallback
powershell -NoProfile -Command "$procs = Get-CimInstance Win32_Process | Where-Object { ($_.Name -match '^pythonw?\.exe$') -and ($_.CommandLine -match 'agent[\\/](sync|control_server)\.py') }; if ($procs) { $procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('[OK] Stopped lingering sync process [PID=' + $_.ProcessId + '].') }; exit 0 } else { exit 1 }"
if not errorlevel 1 set "STOPPED=1"

if "%STOPPED%"=="0" echo [Info] No running FlowNote background sync process found.
if "%STOPPED%"=="1" echo [OK] FlowNote background sync stopped.
ping -n 3 127.0.0.1 >nul
exit /b 0
