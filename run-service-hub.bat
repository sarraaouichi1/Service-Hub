@echo off
setlocal EnableExtensions
title Service-Hub - install and run
cd /d "%~dp0"

echo ========================================================
echo   Service-Hub - install and run (Windows)
echo ========================================================
echo.

REM ---- Settings (match .env.example defaults; local/demo only) ----
set "PGPORT_SH=5433"
set "PGSUPER_PASSWORD=servicehub"
set "PGBIN=C:\Program Files\PostgreSQL\16\bin"
set "DATABASE_URL=postgresql://servicehub:servicehub@localhost:%PGPORT_SH%/servicehub"
set "SESSION_SECRET=dev-only-secret-change-me-at-least-32-chars"
set "WEB_ORIGIN=http://localhost:5173"
set "SEED_PASSWORD=ChangeMe123!dev"

REM ---- Notifications (optional) ----
REM Without these, emails and Teams messages are not sent: they appear in
REM Administration - Notifications - Message log instead.
REM Remove "REM " in front of a line to switch it on.
REM set "SMTP_HOST=smtp.office365.com"
REM set "SMTP_PORT=587"
REM set "SMTP_USER=aouichi.sarra@scheidt-bachmann.de"
REM set "SMTP_PASS=your-password"
REM set "MAIL_FROM=entervo Service Hub <aouichi.sarra@scheidt-bachmann.de>"
REM set "TEAMS_WEBHOOK_URL=https://...logic.azure.com/workflows/..."

REM ---- Company network ----
REM Node.js ignores the Windows proxy and certificate store unless told to.
REM These let the server reach Microsoft (Teams, email) the way the browser does.
set "NODE_USE_SYSTEM_CA=1"
set "NODE_USE_ENV_PROXY=1"
REM Local traffic (the database, the web app talking to the API) never goes through a proxy.
set "NO_PROXY=localhost,127.0.0.1,::1"
REM Take the proxy from Windows' internet settings, unless one is set already.
if not defined HTTPS_PROXY (
  for /f "tokens=1,2,*" %%a in ('reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyEnable 2^>nul ^| find "ProxyEnable"') do set "WIN_PROXY_ON=%%c"
  for /f "tokens=1,2,*" %%a in ('reg query "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings" /v ProxyServer 2^>nul ^| find "ProxyServer"') do set "WIN_PROXY=%%c"
)
if not defined HTTPS_PROXY if "%WIN_PROXY_ON%"=="0x1" if defined WIN_PROXY (
  echo %WIN_PROXY% | find "=" >nul && (
    echo Windows proxy has per-protocol settings - set HTTPS_PROXY by hand below if Teams or email fail.
  ) || (
    set "HTTPS_PROXY=http://%WIN_PROXY%"
    set "HTTP_PROXY=http://%WIN_PROXY%"
  )
)
REM If your company uses a proxy script instead, ask IT for the proxy address and set it here:
REM set "HTTPS_PROXY=http://proxy.scheidt-bachmann.de:8080"
REM set "HTTP_PROXY=http://proxy.scheidt-bachmann.de:8080"
if defined HTTPS_PROXY (echo Using proxy %HTTPS_PROXY% for Teams and email.) else (echo No proxy configured - the server connects to the internet directly.)
for /f "delims=" %%v in ('node -v 2^>nul') do echo Node.js %%v ^(proxy support needs v22.21 or v24 and later^)

echo [1/6] Checking Node.js and pnpm...
where node >nul 2>nul || (echo [ERROR] Node.js not found. Install it from https://nodejs.org/ and re-run. & goto :fail)
where pnpm >nul 2>nul
if errorlevel 1 (
  echo pnpm not found - installing it with npm...
  call npm install -g pnpm || goto :fail
)
call node -v
call pnpm -v

echo.
echo [2/6] Checking PostgreSQL...
if not exist "%PGBIN%\psql.exe" (
  echo PostgreSQL 16 not found - installing with winget ^(approve the admin prompt^)...
  where winget >nul 2>nul || (echo [ERROR] winget not available. Install PostgreSQL 16 manually on port %PGPORT_SH% with password "%PGSUPER_PASSWORD%". & goto :fail)
  winget install --id PostgreSQL.PostgreSQL.16 -e --accept-package-agreements --accept-source-agreements --override "--mode unattended --unattendedmodeui none --superpassword %PGSUPER_PASSWORD% --serverport %PGPORT_SH%" || goto :fail
)
sc query postgresql-x64-16 | find "RUNNING" >nul
if errorlevel 1 (
  echo Starting PostgreSQL service...
  net start postgresql-x64-16 >nul 2>nul
  if errorlevel 1 (echo [ERROR] Could not start the postgresql-x64-16 service. Run this script as Administrator once. & goto :fail)
)

echo.
echo [3/6] Ensuring the servicehub database exists...
set "PGPASSWORD=%PGSUPER_PASSWORD%"
"%PGBIN%\psql.exe" -h localhost -p %PGPORT_SH% -U postgres -c "select 1" >nul 2>nul
if errorlevel 1 (echo [ERROR] Cannot connect to PostgreSQL on port %PGPORT_SH% as "postgres" with the expected password. & goto :fail)
"%PGBIN%\psql.exe" -h localhost -p %PGPORT_SH% -U postgres -c "CREATE ROLE servicehub LOGIN PASSWORD 'servicehub'" >nul 2>nul
"%PGBIN%\psql.exe" -h localhost -p %PGPORT_SH% -U postgres -c "CREATE DATABASE servicehub OWNER servicehub" >nul 2>nul
"%PGBIN%\psql.exe" -h localhost -p %PGPORT_SH% -U postgres -tAc "SELECT 1 FROM pg_database WHERE datname='servicehub'" | find "1" >nul
if errorlevel 1 (echo [ERROR] Database "servicehub" could not be created. & goto :fail)
echo Database ready.

echo.
echo Checking that no other Service-Hub is still running...
netstat -ano | find ":3001 " | find "LISTENING" >nul
if not errorlevel 1 (
  echo [ERROR] Port 3001 is already in use - an earlier Service-Hub is probably still running.
  echo         Close its window, or end every "Node.js JavaScript Runtime" in Task Manager, then re-run.
  echo         ^(Otherwise Windows keeps Prisma's engine file locked: "EPERM: operation not permitted".^)
  goto :fail
)
netstat -ano | find ":5173 " | find "LISTENING" >nul
if not errorlevel 1 (
  echo [ERROR] Port 5173 is already in use - another copy of the web app is running.
  echo         Close that window ^(e.g. "Service-Hub Starter"^), then re-run.
  goto :fail
)

echo.
echo [4/6] Installing dependencies...
call pnpm install || goto :fail
call pnpm --filter @service-hub/api db:generate || goto :fail
call pnpm --filter @service-hub/shared build || goto :fail

echo.
echo [5/6] Migrating and seeding the database...
REM A database created with "prisma db push" before the patch-management
REM migration existed failed it with "column already exists" (P3018), which
REM leaves it marked failed. The migration is now re-runnable; clear that mark
REM so it can be applied. On any other database this does nothing.
call pnpm --filter @service-hub/api exec prisma migrate resolve --rolled-back 20261103100000_patch_requests_and_user_settings >nul 2>nul
REM The same for the notification inbox (v1.9): a database that had run an
REM unreleased build already had its "event" column.
call pnpm --filter @service-hub/api exec prisma migrate resolve --rolled-back 20261221100000_notification_inbox >nul 2>nul
call pnpm --filter @service-hub/api db:migrate || goto :fail
REM The seed only adds what is missing (new demo data such as account
REM managers) and never overwrites edits, so it runs every time.
call pnpm --filter @service-hub/api db:seed || goto :fail

echo.
echo [6/6] Starting API (:3001) and web (:5173)...
echo.
echo   Open:   http://localhost:5173
echo   Login:  admin@scheidt-bachmann.de  /  %SEED_PASSWORD%
echo   Stop:   press Ctrl+C
echo.
start "" /b cmd /c "timeout /t 8 /nobreak >nul & start http://localhost:5173"
call pnpm dev
goto :eof

:fail
echo.
echo Setup failed - see the messages above.
pause
exit /b 1
