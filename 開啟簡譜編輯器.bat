@echo off
chcp 65001 >nul
cd /d "%~dp0"
python --version >nul 2>&1 || (echo 找不到 Python，請先安裝 Python 3：https://www.python.org/downloads/ & pause & exit /b 1)
if not exist "dist\index.html" (
    where pnpm >nul 2>nul && (echo 正在建置簡譜編輯器前端資源... & call pnpm build)
)
python "%~dp0server.py" %*
if errorlevel 1 pause
