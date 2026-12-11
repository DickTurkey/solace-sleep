@echo off
setlocal EnableDelayedExpansion
title Solace Bedroom Hub - One-Time Windows Setup
cd /d "%~dp0"

echo ============================================================
echo   SOLACE SLEEP - One-Time Setup for Windows / Surface Pro
echo ============================================================
echo.

where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo Python was not found on this PC yet.
  echo Opening the official Python download page...
  echo IMPORTANT: Check "Add Python to PATH" at the bottom of the installer,
  echo then double-click Install_Windows.bat again!
  start https://www.python.org/downloads/windows/
  pause
  exit /b 1
)

echo [1/3] Installing lightweight Solace Bedroom Hub components...
if not exist ".venv\Scripts\python.exe" (
  python -m venv .venv
)
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip >nul 2>nul
pip install -r requirements.txt

echo.
echo [2/3] Checking Cloud Sync connection...
if exist "hub_config.json" (
  echo Your Cloud Sync connection is already configured in hub_config.json!
  echo ^(When you sign into Solace in your browser, it also auto-pairs automatically.^)
) else (
  > hub_config.json echo {
  >> hub_config.json echo   "port": 8765,
  >> hub_config.json echo   "cloud_url": "https://solace-sleep.bacchus1.workers.dev",
  >> hub_config.json echo   "hub_token": ""
  >> hub_config.json echo }
  echo Ready! Sign into your Solace account when the app opens and it will pair automatically.
)

echo.
echo [3/3] Creating "Solace Sleep" shortcut on your Desktop...
set "SHORTCUT=%USERPROFILE%\Desktop\Solace Sleep.lnk"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath = '%~dp0Start_Solace_Hub.bat'; $s.WorkingDirectory = '%~dp0'; $s.Description = 'Launch Solace Sleep Sanctuary'; $s.Save()" >nul 2>nul

echo.
echo Setup complete! Use the "Solace Sleep" icon on your Desktop every night.
echo Launching Solace Bedroom Hub right now...
call Start_Solace_Hub.bat
