@echo off
chcp 65001 >nul
setlocal
title OmniMouse Hub - 通用板载鼠标驱动
cd /d "%~dp0"

echo ========================================================
echo   OmniMouse Hub 通用板载鼠标驱动 - 一键启动
echo ========================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
    echo [错误] 未检测到 Node.js 环境。
    echo 请先安装 Node.js 20 或以上版本: https://nodejs.org/
    echo.
    pause
    exit /b 1
)

echo [信息] 正在启动本地 WebHID 驱动服务并自动打开 Chrome / Edge ...
echo [提示] 按 Ctrl+C 或直接关闭本窗口即可停止服务（宏烧录到板载内存后无需保持打开）。
echo.

node src\server.js --open
if errorlevel 1 (
    echo.
    echo [错误] 驱动服务异常退出，请查看上方日志信息。
    pause
)
endlocal
