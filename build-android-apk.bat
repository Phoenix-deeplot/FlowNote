@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "API_URL=%~1"
if not "%API_URL%"=="" goto :with_url
echo [Info] No backend URL passed. You can configure it inside App Settings later.
echo        Usage to bake URL: build-android-apk.bat https://flownote-api.zhitree.top
goto :build

:with_url
set "VITE_API_BASE_URL=%API_URL%"
echo [Config] Built-in backend URL: %VITE_API_BASE_URL%

:build
set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%LOCALAPPDATA%\Android\Sdk"

echo [1/4] Building web assets...
call npm --prefix apps\web run build || goto :err

echo [2/4] Syncing Capacitor Android project...
pushd apps\web
call npx cap sync android || goto :err_pop1

echo [3/4] Building Debug APK...
pushd android
call gradlew.bat assembleDebug || goto :err_pop2
popd
popd

echo [4/4] Copying APK to releases\...
if not exist releases mkdir releases
copy /Y "apps\web\android\app\build\outputs\apk\debug\app-debug.apk" "releases\FlowNote-v2.9-debug.apk" >nul || goto :err

echo.
echo [Done] APK generated: %~dp0releases\FlowNote-v2.9-debug.apk
pause
goto :eof

:err_pop2
popd
:err_pop1
popd
:err
echo.
echo [Error] APK build failed. Check logs above.
pause
exit /b 1
