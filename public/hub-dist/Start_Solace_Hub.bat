@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\pythonw.exe" (
  call Install_Windows.bat
  exit /b 0
)
wscript.exe "%~dp0Start_Solace_Background.vbs"
exit /b 0
