@echo off
chcp 65001 >nul
setlocal
echo ============================================
echo   spark-dash plugin installer for Windows
echo ============================================
echo.

rem Windows shows a .cmd from inside a zip without extracting its neighbours,
rem so the helper script is missing and the install would fail silently.
if not exist "%~dp0install-plugin.ps1" (
  echo [ERROR] install-plugin.ps1 was not found next to this file.
  echo.
  echo This happens when the .cmd is run directly from inside the .zip preview.
  echo Right-click the ZIP -^> "Extract All..." -^> pick a folder -^> then run
  echo install.cmd from that folder.
  echo.
  pause
  exit /b 1
)

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-plugin.ps1"
echo.
echo If it succeeded, quit DeepSeek Harness completely and start it again.
echo Details are in install-log.txt next to this file.
pause
