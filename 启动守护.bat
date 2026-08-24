@echo off
cd /d "%~dp0"

echo ============================================
echo   DIP Schedule - Watchdog Daemon
echo ============================================
echo   1. Start server on port 8765
echo   2. Heartbeat check every 15s
echo   3. Auto-restart if server crashes
echo   4. Clean up orphan processes
echo.
echo   Server: http://localhost:8765/production-schedule.html
echo   Log:    watchdog.log
echo ============================================
echo.

node watchdog.js 8765
pause
