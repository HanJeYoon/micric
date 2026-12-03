@echo off
chcp 65001 >nul
cd /d "%~dp0"
set PAYMENT_MODE=mock
start "" http://localhost:3000
node server.js
pause
