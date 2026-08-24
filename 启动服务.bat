@echo off
cd /d "%~dp0"
echo ============================================
echo   DIP Schedule - Start Server
echo ============================================
echo.
echo Starting server on port 8765...
node server.js 8765
if %errorlevel% neq 0 (
    echo.
    echo Port 8765 is in use, trying 8766...
    echo To free port 8765: Task Manager -^> end node process
    echo.
    node server.js 8766
)
pause