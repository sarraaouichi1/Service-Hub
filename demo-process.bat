@echo off
setlocal
title Service-Hub - load the New Onboarding demo
cd /d "%~dp0"
REM Same database as run-service-hub.bat, so earlier "Test ..." requests can be removed first.
set "DATABASE_URL=postgresql://servicehub:servicehub@localhost:5433/servicehub"
set "SEED_PASSWORD=ChangeMe123!dev"
echo Loading the New Onboarding demo into the running Service Hub...
echo (Start run-service-hub.bat first and leave its windows open.)
echo.
node scripts\demo-process.mjs
echo.
pause
