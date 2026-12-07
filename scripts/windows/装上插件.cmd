@echo off
chcp 65001 >nul
setlocal
echo ==========================================
echo   spark-dash 插件安装（DeepSeek Harness）
echo ==========================================
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-plugin.ps1"
echo.
echo 如果上面提示成功，请完全退出 DSH 再重新打开。
echo 详细日志在同目录 install-log.txt
pause
