@echo off
title Solace Bedroom Hub
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  call Install_Windows.bat
  exit /b 0
)

set "APP_URL=https://solace-sleep.bacchus1.workers.dev"
if exist "hub_config.json" (
  for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "(Get-Content hub_config.json | ConvertFrom-Json).cloud_url"`) do (
    if not "%%U"=="" set "APP_URL=%%U"
  )
)

echo Starting Solace Bedroom Hub...
start /B "" ".venv\Scripts\python.exe" solace_hub.py
timeout /t 2 /nobreak >nul

:: Open Solace as a sleek standalone app window in Edge or Chrome
where msedge >nul 2>nul
if %ERRORLEVEL% EQU 0 (
  start "" msedge --app="%APP_URL%"
) else (
  start "" "%APP_URL%"
)

echo.
echo Solace Bedroom Hub is running in the background. Keep this window minimized overnight!
echo Close this window anytime to stop the Bedroom Hub.
echo.
".venv\Scripts\python.exe" -c "import time; [time.sleep(3600) for _ in iter(int, 1)]"
