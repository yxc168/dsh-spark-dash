@echo off
chcp 65001 >nul
setlocal
echo ============================================
echo   spark-dash plugin installer for Windows
echo ============================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-plugin.ps1"
echo.
echo If it succeeded, quit DeepSeek Harness completely and start it again.
echo Details are in install-log.txt next to this file.
pause
