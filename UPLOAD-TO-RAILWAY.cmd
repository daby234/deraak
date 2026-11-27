@echo off
setlocal
cd /d "%~dp0"
if not exist package.json goto badfolder
if not exist scripts\start-railway.mjs goto badfolder
where node >nul 2>&1 || goto nonode
where npx >nul 2>&1 || goto nonode
echo Uploading DERAAK to the existing Railway service.
echo Use your own Railway account if a browser sign-in opens.
echo This uploads the source for private testing, not a public release.
call npx --yes @railway/cli@latest up --project 8ae24dc9-b9a4-4b7b-9182-871bf0e3743f --environment da25a2ef-e427-4778-8960-6e7b5fef662b --service 7438cfb4-fee4-4af5-bc60-02ac401036c2 -m "DERAAK v3.6.1 private integration test"
if errorlevel 1 goto failed
echo Upload command finished. Check Railway deployment status before reporting success.
pause
exit /b 0
:badfolder
echo Extract the entire ZIP before opening this file.
goto failed
:nonode
echo Install Node.js 22.14 or newer from https://nodejs.org/ and retry.
:failed
echo Deployment is not confirmed. Share the error message, not any credentials.
pause
exit /b 1
