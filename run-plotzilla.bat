@echo off
setlocal
cd /d "%~dp0" || exit /b 1

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo npm was not found. Install Node.js 24 LTS and try again.
    pause
    exit /b 1
)

if not exist "node_modules\.bin\vite.cmd" (
    call npm.cmd ci
    if errorlevel 1 goto failed
)

call npm.cmd run dev -- --open
if errorlevel 1 goto failed
exit /b 0

:failed
echo Plotzilla could not start. See the error above.
pause
exit /b 1
