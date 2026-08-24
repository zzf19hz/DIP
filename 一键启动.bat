@echo off
cd /d "%~dp0"

REM Check if running as admin, if not, auto-elevate
net session >nul 2>&1
if %errorlevel% neq 0 (
    echo Requesting administrator privileges...
    powershell -Command "Start-Process '%~f0' -Verb RunAs"
    exit /b
)

echo ============================================
echo   DIP Schedule - One Click Start
echo ============================================
echo.

REM Step 1: Add firewall rule
echo [1/3] Adding firewall rule (port 8765)...
netsh advfirewall firewall delete rule name="DIP Schedule Server" >nul 2>&1
netsh advfirewall firewall add rule name="DIP Schedule Server" dir=in action=allow protocol=TCP localport=8765 >nul 2>&1
echo      Done.
echo.

REM Step 2: Kill old server if still running
echo [2/3] Stopping old server if any...
for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":8765" ^| findstr "LISTENING"') do (
    echo      Killing PID %%a ...
    taskkill /PID %%a /F >nul 2>&1
)
timeout /t 1 /nobreak >nul
echo      Done.
echo.

REM Step 3: Start Node server
echo [3/3] Starting DIP server on port 8765...
echo.
echo ============================================
node server.js 8765
pause