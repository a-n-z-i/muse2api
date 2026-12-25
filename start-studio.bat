@echo off
rem Muse2API Studio launcher (Windows). Builds the renderer with the project's Node 24 runtime,
rem then starts the Electron desktop app from desktop\node_modules. Backend is started by Electron.
setlocal
rem Some IDE / automation shells inject this; Electron would run as plain Node and exit immediately.
set "ELECTRON_RUN_AS_NODE="
set "ROOT=%~dp0"
set "NODE_DIR=D:\DevEnv\runtime\node-v24.24.0-win-x64"
if exist "%NODE_DIR%\node.exe" set "PATH=%NODE_DIR%;%PATH%"
if not exist "%ROOT%desktop\node_modules\electron\dist\electron.exe" (
  echo [X] Electron dependencies are missing. Run: cd desktop ^&^& npm install
  exit /b 1
)
pushd "%ROOT%desktop"
call npm run build >nul 2>nul
if errorlevel 1 (
  echo [X] Renderer build failed. Run "npm run build" in desktop to see details.
  popd
  exit /b 1
)
popd
start "" "%ROOT%desktop\node_modules\electron\dist\electron.exe" "%ROOT%desktop"
exit /b 0
