@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22.14 or newer, then run this file again.
  pause
  exit /b 1
)
call npm run local
if errorlevel 1 (
  echo Deraak did not start. Review the error above. Existing data was not reset.
  pause
  exit /b 1
)
