@echo off
REM VCC Autopilot — double-click / portable entry (repo checkout)
cd /d "%~dp0..\.."
if not "%VCC_LAN_IP%"=="" echo Using VCC_LAN_IP=%VCC_LAN_IP%
call pnpm autopilot
if errorlevel 1 pause
