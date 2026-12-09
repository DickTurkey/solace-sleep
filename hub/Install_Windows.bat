@echo off
title Solace Bedroom Hub — One-Time Windows Setup
cd /d "%~dp0"

echo ============================================================
echo   SOLACE SLEEP — One-Time Setup for Windows / Surface Pro
echo ============================================================
echo.

where python >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo Python was not found on this PC yet.
  echo Opening the official Python download page...
  echo IMPORTANT: Check "Add Python to PATH" when installing, then run this file again.
  start https://www.python.org/downloads/windows/
  pause
  exit /b 1
)

echo Creating private workspace for Solace Bedroom Hub...
python -m venv .venv
call .venv\Scripts\activate.bat
python -m pip install --upgrade pip >nul 2>nul
pip install -r requirements.txt

echo.
echo Optional Cloud Sync (lets your iPhone/Android control your bedroom from anywhere):
echo Open Solace in your browser, sign in, go to "Sleep Log & Account", and copy your Pairing Key.
echo Press ENTER to skip for now and run locally only.
echo.
set /p CLOUD_URL=Paste your Solace website URL (e.g. https://solace-sleep.YOURNAME.workers.dev): 
set /p HUB_TOKEN=Paste your Bedroom Hub Pairing Key (solace_hub_...): 

if not "%CLOUD_URL%"=="" (
  > hub_config.json echo {
  >> hub_config.json echo   "port": 8765,
  >> hub_config.json echo   "cloud_url": "%CLOUD_URL%",
  >> hub_config.json echo   "hub_token": "%HUB_TOKEN%"
  >> hub_config.json echo }
  echo Saved Cloud Sync settings to hub_config.json!
)

:: Create a clean Desktop shortcut for 1-click nightly launch
set "SHORTCUT=%USERPROFILE%\Desktop\Solace Sleep.lnk"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath = '%~dp0Start_Solace_Hub.bat'; $s.WorkingDirectory = '%~dp0'; $s.Description = 'Launch Solace Sleep Sanctuary'; $s.Save()" >nul 2>nul

echo.
echo Setup complete! A "Solace Sleep" shortcut is now on your Desktop.
echo Starting Solace right now...
call Start_Solace_Hub.bat
