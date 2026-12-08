@echo off
cd /d "%~dp0"
where node.exe >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 20 or newer.
  pause
  exit /b 1
)
if not defined APEX_DEMO_PORT set "APEX_DEMO_PORT=4174"
echo Sample: http://127.0.0.1:%APEX_DEMO_PORT%/
echo Press Ctrl+C to stop.
node server.cjs --sample
if errorlevel 1 pause
