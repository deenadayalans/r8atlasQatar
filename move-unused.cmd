@echo off
REM Double-click or run from Command Prompt to move obsolete JS into UNUSED_OBSOLETE\
cd /d "%~dp0"
node scripts\move-to-unused-obsolete.cjs
if errorlevel 1 pause
