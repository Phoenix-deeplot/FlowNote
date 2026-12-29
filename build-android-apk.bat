@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "API_URL=%~1"
if not "%API_URL%"=="" (
  set "VITE_API_BASE_URL=%API_URL%"
  echo [配置] 已内置后端地址: %VITE_API_BASE_URL%
) else (
  echo [提示] 未传入后端地址参数。安装后可在 App 右上角「偏好 → 云端服务器连接」手动填入。
  echo        如需内置地址免配置版，用法: build-android-apk.bat https://你的后端域名
)

set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-21.0.13.10002-hotspot"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%LOCALAPPDATA%\Android\Sdk"

echo [1/4] 构建前端资源...
call npm --prefix apps\web run build || goto :err

echo [2/4] 同步到 Android 原生工程...
pushd apps\web
call npx cap sync android || (popd & goto :err)

echo [3/4] 编译 Debug APK...
pushd android
call gradlew.bat assembleDebug || (popd & popd & goto :err)
popd
popd

echo [4/4] 输出安装包到 releases\...
if not exist releases mkdir releases
copy /Y "apps\web\android\app\build\outputs\apk\debug\app-debug.apk" "releases\FlowNote-v2.9-debug.apk" >nul || goto :err

echo.
echo [完成] APK 已生成: %~dp0releases\FlowNote-v2.9-debug.apk
pause
goto :eof

:err
echo.
echo [失败] 打包出错，请检查上方日志。
pause
exit /b 1
