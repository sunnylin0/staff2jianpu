# 0001. 第一階段採用本機 Python HTTP Server 與 PyMuPDF 處理檔案與圖檔輸出

> Status: superseded on PDF/raster export by [ADR-0005](0005-browser-only-mupdf-export.md)（前端圖檔輸出已全面移轉至瀏覽器 MuPDF WASM；`server.py` 現專責本機磁碟 `.json` 專案檔讀寫與 `dist/` 服務，Python 側僅保留 `parse.py` 與舊版 CLI `render.py`）

第一階段的 `簡譜編輯器.html` 由本機 Python 啟動微型 HTTP Server 開啟，透過本機 API 直接讀寫磁碟上的 `.json` 專案檔，並由後端 PyMuPDF 將前端排版好的 SVG 轉為內嵌子集化中文字型的 A4 PDF，以及一致的 PNG、JPG 與轉外框 SVG。

## Considered Options

- **純 `file://` 雙擊開啟 + 瀏覽器 `jsPDF` / `<canvas>`**：Chrome/Edge 在 `file://` 下會阻擋 ES Modules 與本機 `fetch()`；`jsPDF` 無法對 Windows 系統 `.ttc` 中文字型做子集化（每份 PDF 暴增 15–30 MB）；`<canvas>` 轉點陣圖也可能與 PDF 字型不一致。
- **瀏覽器 `window.print()` 另存 PDF**：無法達到「不經列印對話框直接下載 PDF」的規格需求，且受限於瀏覽器列印邊距與頁首頁尾設定。

## Consequences

- `簡譜編輯器.html` 必須透過啟動腳本（如 `.bat`）或 `python` 指令開啟，不能直接雙擊 `file://` 執行。
- 第 1 階段既有的 Python + PyMuPDF 環境同時承擔 Encore PDF 解析與 PDF／PNG／JPG／外框 SVG 輸出；原有 `staff2jianpu/render.py` 僅保留給舊版 CLI 批次轉檔，不再同步實作新版排版。
