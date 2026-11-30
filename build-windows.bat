@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo 请先安装 Node.js 18 或更高版本：https://nodejs.org/
  pause
  exit /b 1
)

if not exist node_modules (
  echo 正在安装依赖...
  call npm install
  if errorlevel 1 ( pause & exit /b 1 )
)

echo 正在构建 Windows 便携版...
call npm run pack:win
if errorlevel 1 ( pause & exit /b 1 )

echo 构建完成：dist\ZhiXuanAlpha-Windows-x64.zip
start "" "dist"
pause
