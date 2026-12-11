@echo off
REM Autopilot with A2 ISO-timestamped disconnect/resume logging.
REM Keeps VCC_ENV=production (security); only turns on VCC_SIG_VERBOSE.
cd /d "%~dp0..\.."
set NODE_TLS_REJECT_UNAUTHORIZED=0
set VCC_SIG_VERBOSE=1
echo [start-verbose] VCC_SIG_VERBOSE=%VCC_SIG_VERBOSE% cwd=%CD%
node apps\autopilot\src\index.mjs
