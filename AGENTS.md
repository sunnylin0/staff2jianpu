# staff2jianpu Agent 導航

## 檢查指令
- `ruff check .` — 語法 / lint 檢查
- `mypy staff2jianpu` — 型別檢查
- `pytest` — 執行 `tests/` 回歸測試（依賴上層 `../12.繁花琵琶.pdf`、`../繁花笛/*.pdf`、`../繁花二胡/*.pdf` 等測試譜，無檔時自動 skip）

## 檔案與職責
- `轉簡譜.py`：CLI 入口與批次轉換報告
- `staff2jianpu/parse.py`：Encore PDF 解析（Distiller 與「列印成 PDF」兩種編碼、譜表大小換算、多行譜表系統、低／中音譜號）、`split_parts()` 拆分部、`check()` 拍長驗證、`UnsupportedScore`
- `staff2jianpu/render.py`：首調換算（`jianpu()`）與 PyMuPDF 簡譜 PDF 排版（只留給舊版 CLI，新版編輯器不再同步實作，見 ADR-0001）
- `設計規格.md`：新版 HTML/JS 簡譜編輯器規格（**已定稿、尚未實作**；實作前必讀）
- `GLOSSARY.md`：領域詞彙（專案檔、分部、聲部、八度基準、簡譜調性模式……），命名與文件用詞以此為準
- `docs/adr/`：架構決策紀錄（0001 本機伺服器與 PyMuPDF 輸出、0002 專案檔存原譜音高）
- `使用說明.md`：終端使用者文件

## 外部測試與參考資源
- 驗證用 Encore 譜（《繁花》五個分部，皆 347 小節）：`../12.繁花琵琶.pdf`、`../繁花二胡/17.繁花二胡.pdf`、`../繁花笛/01.繁花梆笛.pdf`、`../繁花笛/02.繁花曲笛.pdf`、`../繁花笛/03.繁花新笛.pdf`
- 「列印成 PDF」＋多行譜表（人聲＋鋼琴大譜表、低音譜號）測試譜：`../小星星/小星星.pdf`；標準答案為同資料夾 Encore 匯出的 `小星星.musicxml`（UTF-16，**漏記第 15 小節的調號變更**，比對調號時以 PDF 為準）
- 設計規格版面參考 PDF：`../繁花笛/Fan-Hua-C-Octave-Up-Revised.pdf`
