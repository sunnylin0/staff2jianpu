# Handoff：前端純靜態化（`npx serve dist/` / GitHub Pages）與 WASM 遷移規劃

- **日期**：2026-12-22
- **Repo 狀態**：`HEAD` 為 `d564fb3`（Ticket 06 已合併），工作目錄乾淨。
- **目標**：移除執行期對 Python 後台（`server.py`）的依賴，讓 `pnpm build` 產出的 `dist/` 可直接透過 `npx serve dist/` 本機啟動並部署至 GitHub Pages。`轉簡譜.py` CLI 仍保留給本機批次轉檔使用。

---

## 1. 本次對話確認的需求與決策

1. **零後台運行**：不要 `server.py` 常駐後端，所有編輯、開檔、存檔與輸出都在瀏覽器完成（可搭配靜態檔伺服器 `npx serve dist/` 與 GitHub Pages，不要求支援 `file://` 直接雙擊）。
2. **`.json` 專案檔僅需「讀取＋下載」**：
   - 不需寫回本機磁碟，存檔一律走瀏覽器下載（`editor/src/main.ts` 的 `saveCurrentProject()` 在 `currentDiskPath === ''` 時已實作 `triggerBlobDownload()`）。
   - 讀取改由選檔／拖放匯入本機 `.json`（與既有的 `.enc` 併存）。
3. **WASM 與字型子集化方向**：
   - `staff2jianpu/` 唯一原生依賴是 `pyproject.toml` 中的 `pymupdf>=1.24`；其餘前端（`editor/src/enc.ts`、`jianpu.ts`、`editor.ts`、`abc.ts`、`playback.ts`）已全為純 TypeScript。
   - **可做子集化的 WASM 選項**：
     - **`mupdf`（Artifex 官方 npm WASM）**：內建 `PDFDocument.subsetFonts()`，同時可涵蓋 SVG→PDF/PNG/JPG/外框 SVG（取代 `staff2jianpu/export.py`）與 Encore PDF 解析（取代 `staff2jianpu/parse.py`）。
     - **輕量專用組合**：`hb-subset-wasm`（純 ESM、無 Node 依賴）或 `subset-font` 負責子集化 `.ttf`/`.otf`，搭配 `pdf-lib` + `@pdf-lib/fontkit` 出 PDF、`opentype.js` 轉外框 SVG、`<canvas>` 轉 PNG/JPG、`pdf.js` 解析 PDF。
   - **字型限制**：瀏覽器無法讀取 `C:\Windows\Fonts\kaiu.ttf` / `msjh.ttc`，且子集化工具對單檔 `.ttf`/`.otf` 最穩定（應避免 `.ttc`）。目前專案尚無 `fonts/` 或 `lib/fonts/`，需建立 `editor/public/fonts/` 存放可散布開源單檔字型，並在輸出時才 Lazy Fetch。

---

## 2. 本次盤點發現的現況與待修問題

1. **GitHub Pages 子路徑相容性**：
   - `vite.config.ts` 目前未設 `base`（預設 `'/'`），導致目前產出的 `dist/index.html` 引用絕對路徑 `/assets/...`。部署至 GitHub Pages 子路徑（`/<repo>/`）會 404，須改設 `base: './'`。
2. **主程式 Chunk 過大（Vite 500 kB 警告）**：
   - 本機執行 `pnpm build` 產出 `dist/assets/index-LLGHVepH.js` 為 `658.86 kB`（gzip `199.50 kB`）。
   - 主因為 `editor/src/main.ts` 第 2 行靜態 `import abcjs from 'abcjs'`（`package.json` 依賴 `abcjs: ^6.7.3`）。建議改為 `await import('abcjs')` 動態載入或以 `manualChunks` 拆出，未來的 `mupdf` WASM 亦應採動態載入／Web Worker。
3. **檔案開啟入口與無後台啟動行為**：
   - `editor/index.html` 的 `#enc-file-input` 僅設 `accept=".enc"`；`editor/src/main.ts` 的 `importEncFile()` 與 `drop` 事件亦只接受 `.enc`。
   - `editor/src/main.ts` 啟動時會直接呼叫 `refreshProjectList()`（`fetch('/api/projects')`），在純靜態伺服器上會回 404 並顯示錯誤；需改為無後台靜默降級模式（或讀取可選的靜態範例目錄），並讓按鈕／拖放同時支援 `.enc` 與 `.json`。

---

## 3. 建議接續實作步驟（尚未修改任何程式碼）

- **階段 1（優先落地，無 WASM 依賴）**：
  1. 修改 `vite.config.ts`：加入 `base: './'`，並拆分 `abcjs`（或於 `editor/src/main.ts` 改為動態 `import('abcjs')`）消除 500 kB 警告。
  2. 修改 `editor/index.html` 與 `editor/src/main.ts`：支援匯入／拖放 `.json`（驗證 `format === 'jianpu-project'` 後呼叫 `applyLoadedProject(project, file.name, '')`）、無後台時自動切換靜態 UI 提示與下載存檔。
  3. 驗證 `pnpm run check` 並以 `npx serve dist/` 實測。
- **階段 0/2（`mupdf` WASM 匯出 POC 與遷移）**：
  1. 實測 `pnpm add mupdf fflate` 在 Vite + Web Worker 的打包與 `PDFDocument.subsetFonts()`、`toPixmap()`、SVG `text_as_path` 能力（若 `mupdf` SVG 轉外框受限，評估搭配 `opentype.js` 或改走 `hb-subset-wasm` + `pdf-lib`）。
  2. 在 `editor/public/fonts/` 放入開源中文字型，將 `staff2jianpu/export.py` 管線搬進 Worker 並移除 `/api/export` 依賴。
- **階段 3（Encore PDF 前端解析）**：
  - 依 `設計規格.md` 第 4.2 節將 `staff2jianpu/parse.py` 與 `staff2jianpu/project.py` 移植為 TypeScript（復用 `mupdf` WASM 或 `pdf.js`），並以 `musicnote/` 內測試譜驗證與 Python 版輸出一對一相符。
- **階段 4（GitHub Pages 部署）**：
  - 新增 `.github/workflows/deploy.yml`，執行 `pnpm run check` 後透過 GitHub Pages Actions 發布 `dist/`。

---

## 4. 重要參考檔案

- 專案規範與檢查指令：`AGENTS.md`、`CODING_STANDARDS.md`、`GLOSSARY.md`
- 既有架構與設計決策：`設計規格.md`（第 4.1／4.2 節、第 11 節）、`docs/adr/0001-local-server-and-pymupdf-pdf.md`、`docs/adr/0003-browser-enc-import-and-dual-encore-track.md`
- 後端介面與現有匯出／解析實作：`server.py`、`staff2jianpu/parse.py`、`staff2jianpu/project.py`、`staff2jianpu/export.py`
- 前端入口與建置設定：`package.json`、`vite.config.ts`、`editor/index.html`、`editor/src/main.ts`、`editor/src/export.ts`、`editor/src/enc.ts`

---

## 5. Suggested Skills（建議下個工作階段載入的技能）

- `codebase-design`：規劃 `editor/src/` 與 Web Worker／WASM 模組邊界（如 `pdf-export`、`pdf-import` 抽象層與降級介面）。
- `tdd`：階段 1 靜態模式處理、`.json` 驗證與階段 2/3 解析／匯出邏輯補齊 Vitest 測試時使用。
- `diagnosing-bugs`：若整合 `mupdf` WASM / Vite Worker bundling 或字型子集化遇到編譯或執行期問題時使用。
- `code-review`：完成各階段實作後對照 `CODING_STANDARDS.md` 與需求進行審查。
