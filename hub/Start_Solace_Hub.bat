@echo off
title Solace Bedroom Hub (Keep Minimized Overnight)
cd /d "%~dp0"

if not exist ".venv\Scripts\python.exe" (
  call Install_Windows.bat
  exit /b 0
)

:: Ensure any newly added packages (like python-kasa) are present cleanly
".venv\Scripts\python.exe" -c "import aiohttp, bleak, broadlink, kasa" >nul 2>nul
if %ERRORLEVEL% NEQ 0 (
  echo Updating Solace Hub packages...
  ".venv\Scripts\pip.exe" install -q -r requirements.txt
)

:: Cleanly stop any previous Solace Hub instance still holding port 8765
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":8765 " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%P >nul 2>nul
)

set "APP_URL=https://solace-sleep.bacchus1.workers.dev"
if exist "hub_config.json" (
  for /f "usebackq delims=" %%U in (`powershell -NoProfile -Command "try { (Get-Content hub_config.json | ConvertFrom-Json).cloud_url } catch { '' }"`) do (
    if not "%%U"=="" set "APP_URL=%%U"
  )
)

echo ============================================================
echo   SOLACE BEDROOM HUB - Active on This PC
echo   Keep this window minimized overnight (7:20 AM All-Off &
echo   Mobile Cloud Remote run right here 24/7).
echo ============================================================
echo.

:: Open Solace as a clean standalone app window after Hub starts listening
start /B "" cmd /c "timeout /t 2 /nobreak >nul & (where msedge >nul 2>nul && start \"\" msedge --app=\"%APP_URL%\" || start \"\" \"%APP_URL%\")"

:: Run Hub in foreground of this window so closing the window cleanly stops the Hub!
".venv\Scripts\python.exe" solace_hub.py
pause
