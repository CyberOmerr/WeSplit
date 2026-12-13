@echo off
rem WeSplit (Windows): double-click this file to start the whole site.
rem It uses Node.js 22.13+ if this computer has it; otherwise it downloads a private copy into this folder (one time, ~30 MB).
setlocal
title WeSplit
cd /d "%~dp0"
set "LOCALNODE=%~dp0.runtime\node"

if exist "%LOCALNODE%\node.exe" (
  set "PATH=%LOCALNODE%;%PATH%"
  goto run
)
where node >nul 2>nul
if not errorlevel 1 (
  node -e "const[a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)" >nul 2>nul
  if not errorlevel 1 goto run
)

echo [wesplit] Node.js 22.13 or newer was not found on this computer.
echo [wesplit] Downloading a private copy into this folder (one time only, needs internet)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\get-node.ps1" -Dest "%LOCALNODE%"
if errorlevel 1 (
  echo.
  echo [wesplit] Could not download Node.js. Check your internet connection and try again,
  echo           or install the LTS version from https://nodejs.org and double-click this file again.
  pause
  exit /b 1
)
set "PATH=%LOCALNODE%;%PATH%"

:run
node scripts\launch.js %*
if errorlevel 1 pause
