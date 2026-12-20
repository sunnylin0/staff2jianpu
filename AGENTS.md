# staff2jianpu Agent 導航

## 檢查指令
- `ruff check .` — 語法 / lint 檢查
- `mypy staff2jianpu` — 型別檢查
- `pytest` — 執行 `tests/` 回歸測試（依賴上層 `../12.繁花琵琶.pdf` 等測試譜，無檔時自動 skip）

## 檔案與職責
- `轉簡譜.py`：CLI 入口與批次轉換報告
- `staff2jianpu/parse.py`：Encore PDF（Anastasia 字型）解析、`check()` 拍長驗證、`UnsupportedScore`
- `staff2jianpu/render.py`：首調換算（`jianpu()`）與 PyMuPDF 簡譜 PDF 排版
- `設計規格.md`：新版 HTML/JS 簡譜編輯器規格（討論稿；實作前必讀）
- `使用說明.md`：終端使用者文件

## 外部測試與參考資源
- 驗證用 Encore 譜：`../12.繁花琵琶.pdf`、`../繁花笛/01.繁花梆笛.pdf`、`../繁花二胡/17.繁花二胡.pdf`
- 設計規格版面參考 PDF：`../繁花笛/Fan-Hua-C-Octave-Up-Revised.pdf`
