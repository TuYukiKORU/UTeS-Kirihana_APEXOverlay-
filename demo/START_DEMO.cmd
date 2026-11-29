@echo off
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 20 or newer.
  pause
  exit /b 1
)
echo Control: http://127.0.0.1:4173/
echo OBS:     http://127.0.0.1:4173/overlay
echo Press Ctrl+C to stop.
node server.cjs
if errorlevel 1 pause
