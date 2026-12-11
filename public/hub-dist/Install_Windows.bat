@echo off
setlocal EnableDelayedExpansion
title Solace Sleep - One-Time Windows PC Setup
cd /d "%~dp0"

echo ============================================================
echo   SOLACE SLEEP - One-Time Setup for Windows PC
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

echo [1/3] Installing lightweight Solace PC Hub components...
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
) else (
  > hub_config.json echo {
  >> hub_config.json echo   "port": 8765,
  >> hub_config.json echo   "cloud_url": "https://solacesleep.us",
  >> hub_config.json echo   "hub_token": ""
  >> hub_config.json echo }
  echo Ready! Sign into Solace when the app opens and it will pair automatically.
)

echo.
echo [3/3] Creating silent "Solace Sleep" app icon on your Desktop (zero black box)...
set "SHORTCUT=%USERPROFILE%\Desktop\Solace Sleep.lnk"
powershell -NoProfile -Command "$ws = New-Object -ComObject WScript.Shell; $s = $ws.CreateShortcut('%SHORTCUT%'); $s.TargetPath = 'wscript.exe'; $s.Arguments = '\"%~dp0Start_Solace_Background.vbs\"'; $s.WorkingDirectory = '%~dp0'; $s.Description = 'Launch Solace Sleep silently in the background'; $s.Save()" >nul 2>nul

echo.
echo Setup complete! Launching Solace silently in the background now...
wscript.exe "%~dp0Start_Solace_Background.vbs"
timeout /t 2 /nobreak >nul
exit /b 0
