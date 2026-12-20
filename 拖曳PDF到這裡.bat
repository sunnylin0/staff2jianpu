@echo off
chcp 65001 >nul
rem 把五線譜 PDF（或整個資料夾）拖曳到這個檔案上即可轉成簡譜
python --version >nul 2>&1 || (echo 找不到 Python，請先安裝 Python 3：https://www.python.org/downloads/ & pause & exit /b 1)
python -c "import pymupdf" >nul 2>&1 || (echo 第一次使用，正在安裝 PyMuPDF... & python -m pip install pymupdf)
if "%~1"=="" (
  echo 用法：把五線譜 PDF 或資料夾拖曳到「拖曳PDF到這裡.bat」上。
  echo 沒有指定檔案時，會轉換「待轉換」資料夾內的所有 PDF。
  python "%~dp0轉簡譜.py" "%~dp0待轉換"
) else (
  python "%~dp0轉簡譜.py" %*
)
echo.
pause
