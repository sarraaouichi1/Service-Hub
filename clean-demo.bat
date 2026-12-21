@echo off
setlocal
title Service-Hub - clean the hub for the demo
cd /d "%~dp0"
REM Same database and password as run-service-hub.bat.
set "DATABASE_URL=postgresql://servicehub:servicehub@localhost:5433/servicehub"
set "SEED_PASSWORD=ChangeMe123!dev"

echo ==============================================================
echo   Clean the Service Hub for the demo
echo ==============================================================
echo.
echo This REMOVES every request, installation, draft, notification and
echo logged email from this computer's Service Hub - the examples and
echo everything you have tested. Accounts, country templates, validation
echo rules and settings stay. It cannot be undone.
echo.
echo Afterwards it loads one example request for each step: Brussels Central
echo Station (onboarded), Rotterdam Harbour (ready for deployment), Manchester
echo Arena (Delivery Check) and Geneva Centre Mall (withdrawn).
echo Start run-service-hub.bat first and leave its windows open.
echo.
set /p "ANSWER=Type YES to continue: "
if /i not "%ANSWER%"=="YES" (echo Nothing was changed. & goto :end)

echo.
call pnpm --filter @service-hub/api exec prisma migrate deploy >nul || goto :fail
call pnpm --filter @service-hub/api exec tsx prisma/clean-demo.ts || goto :fail
echo.
node scripts\load-examples.mjs || goto :fail
echo.
echo Done. Refresh the browser (F5).
goto :end

:fail
echo.
echo [ERROR] Something went wrong - see the message above.
echo Is run-service-hub.bat running?

:end
echo.
pause
