@echo off
title Smart WhatsApp + Gemini Monitor
cd /d "%~dp0"
echo Starting Smart WhatsApp & Gemini Monitor...
start "" cmd /c "timeout /t 4 >nul && start http://localhost:3000"
npm run dev
pause
