@echo off
cd /d "%~dp0"
set PORT=8099
if not exist node_modules call npm install
npm start
pause
