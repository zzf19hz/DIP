@echo off
echo ============================================
echo   DIP Schedule - Firewall Rule Setup
echo ============================================
echo.
echo Adding firewall rule (open port 8765 and 8766)...
netsh advfirewall firewall delete rule name="DIP Schedule Server" >nul 2>&1
netsh advfirewall firewall add rule name="DIP Schedule Server" dir=in action=allow protocol=TCP localport=8765,8766
echo.
if %errorlevel% equ 0 (
    echo [OK] Firewall rule added!
    echo.
    echo Other people can access via:
    for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr "IPv4"') do (
        for /f "tokens=* delims= " %%b in ("%%a") do (
            echo   http://%%b:8765/production-schedule.html
            echo   http://%%b:8766/production-schedule.html
        )
    )
) else (
    echo [FAIL] Please right-click this file and Run as Administrator
)
echo.
pause