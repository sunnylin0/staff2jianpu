# 0005. 圖檔匯出單軌化至瀏覽器 MuPDF WASM 並除役 Python /api/export

> Status: accepted (supersedes backend PyMuPDF export in ADR-0001 and dual-backend sync in ADR-0004)

編輯器自透過 Web Worker 內的 `mupdf` WASM（`editor/src/export-mupdf.ts`）直接於瀏覽器端完成子集化字型 PDF、PNG、JPG 與轉外框 SVG 輸出後，前端執行期與 CLI（`轉簡譜.py` 使用 `staff2jianpu/render.py` 與 `--json`）均不再呼叫 `server.py` `/api/export` 或 `staff2jianpu/export.py`。為消除雙份 SVG 解析與字型子集化邏輯的同步成本，正式除役 `/api/export` 路由與 `staff2jianpu/export.py`，讓 `server.py` 專責提供 `dist/` 靜態網頁與磁碟 `.json` 專案檔讀寫，圖檔輸出僅維護瀏覽器 WASM 單一模組。

## Considered Options

- **維持 Python `staff2jianpu/export.py` 與 `/api/export` 雙軌並存**：可存取本機 Windows 系統字型（`C:\Windows\Fonts\`），但每逢匯出格式擴充（如 ADR-0004 內嵌可還原專案資料）均須跨 TS／Python 雙份實作與測試逾千行邏輯，而實務已無任何執行期呼叫者。

## Consequences

- **跨平台一致性取代系統字型直讀**：瀏覽器端統一隨附開源芫荽體（`editor/public/fonts/Iansui-Regular.ttf`）與 MuPDF 內建字型進行子集化嵌入，不再依賴 `C:\Windows\Fonts\` 的標楷體／微軟正黑體直讀。
- **前後端職責更單純**：`server.py` 僅保留 `/api/projects` 與 `/api/project` 磁碟讀寫與靜態服務；Python 端 `staff2jianpu/parse.py`（Encore PDF 解析）與 `staff2jianpu/render.py`（舊版 `轉簡譜.py` CLI 預設 PDF 輸出）維持不變。
