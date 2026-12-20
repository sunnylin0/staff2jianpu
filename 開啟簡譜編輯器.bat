@echo off
chcp 65001 >nul
cd /d "%~dp0"

if not exist "dist\index.html" (
    where pnpm >nul 2>nul
    if %errorlevel%==0 (
        echo 正在建置簡譜編輯器前端資源...
        call pnpm build
    )
)

python server.py %*
