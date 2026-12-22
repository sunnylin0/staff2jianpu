# Handoff：前端純靜態化、雙向格式交換與多分部總譜編輯（現況接續）

- **日期**：2026-12-23
- **Repo 狀態**：`HEAD` 為 `9e2cb04`（工作目錄乾淨）；Phase 1（01–14）與 Phase 2（01–04）共 18 張 tickets 已全數 `done`。
- **最新驗證**：`pnpm run check`（`tsc --noEmit`、`eslint`、`prettier --check`、`vitest run` 16 檔共 84 項測試、`vite build`）於最後編輯後通過，最新版靜態輸出已建置於 `dist/`（不入版控）。
  - *補充範圍說明*：Chrome／Edge 無頭離線 CDP 端到端測試於 Ticket 09 的 Code Review 修補前跑過當時 `dist/`（主控台 0 錯誤）；最後一輪修補 `main.ts`／`jianpu.ts`／`styles.ts`／`multipart.ts` 後僅跑過完整 `pnpm run check`（包含 Vitest + MuPDF 347 小節合併 PDF 整合測試與 `vite build`），Python 側（`ruff`/`mypy`/`pytest`）本輪未變動 `.py` 故未執行。

---

## 1. 本輪已完成演進（`d564fb3` → `9e2cb04`）

1. **階段 1 — 純靜態化與懶載入（`7d53d86`）**：
   - `vite.config.ts` 設定 `base: './'`、動態載入 `abcjs`（拆出 ~519 kB chunk）。
   - `editor/src/project-io.ts` 支援本機 `.jianpu.json` 驗證匯入與瀏覽器下載存檔，無 `/api/projects` 後台時自動進入純靜態模式。
2. **階段 2 — MuPDF WASM 瀏覽器端圖檔輸出（`639b1ba`、`e0880df`）**：
   - 移除對 `/api/export` 的執行期依賴，透過 Web Worker（`export-worker.ts`、`export-mupdf.ts`）與 `editor/public/fonts/Iansui-Regular.ttf` 子集化字型產出 PDF／PNG／JPG／SVG（含 `.zip`）。
3. **階段 3 — 瀏覽器端 Encore PDF 解析（`13a468c`，Phase 2 Ticket 03–04）**：
   - 移植 Encore Distiller 與「列印成 PDF」字型編碼解析至 `encore-pdf.ts`／`encore-pdf-mupdf.ts`，透過共用 MuPDF Worker 直接開啟 `.pdf`（支援單／多分部、多行譜表與雙語歌詞對齊）。
4. **Bug 修復（`289fe06`）**：
   - 修正 `小星星.enc` 匯入時含歌詞小節音符間距過寬，以及空小節佔位 `0` 無法增減時值／附點／插入音符問題。
5. **Ticket 08 — MusicXML／ABC／MIDI 雙向匯入與匯出（`a57b7ef`）**：
   - [abc-import.ts](file:///c:/github/staff/staff2jianpu/editor/src/abc-import.ts) + [abc.ts](file:///c:/github/staff/staff2jianpu/editor/src/abc.ts)：`projectToFullAbc`（`V:` 多分部、`w:` 多段歌詞、可選 `%%jianpu 1`）與 `abcToProject`（動態 `abcjs.parseOnly`，自動移除 `%%jianpu` 避免空行斷曲）。
   - [musicxml.ts](file:///c:/github/staff/staff2jianpu/editor/src/musicxml.ts)：支援 `.mxl` ZIP 解壓與 UTF-8 / UTF-16LE/BE（含無 BOM UTF-16LE）、遍歷同小節所有 `<attributes>`（如《小星星》第 15 小節轉調）、拆 `<backup>`/`<forward>`/`<staff>`、容錯亂碼字型屬性與三斜線 `<tremolo>`。
   - [midi.ts](file:///c:/github/staff/staff2jianpu/editor/src/midi.ts)：SMF 雙向讀寫、`'8'`/`'16'`/`'8t'` 量化、無 `0xFF 0x59` 調號時以 Krumhansl-Schmuckler 分布推測並於 UI 對話框確認套用、空軌道名補齊 `Part N`。
6. **Ticket 09 — 多分部合併對齊、總譜檢視與多紙張輸出（`9e2cb04`）**：
   - [multipart.ts](file:///c:/github/staff/staff2jianpu/editor/src/multipart.ts)：新增空白分部、調整順序、刪除保護、全曲骨架差異比對（小節數／拍號／調號／反覆跳房）與合併。
   - [styles.ts](file:///c:/github/staff/staff2jianpu/editor/src/styles.ts) + [jianpu.ts](file:///c:/github/staff/staff2jianpu/editor/src/jianpu.ts) + [export.ts](file:///c:/github/staff/staff2jianpu/editor/src/export.ts)：支援 `A4`/`A3` × 直／橫式紙張；新增 `renderScorePagesSvg` 縱向對齊各分部並自動展開 `multiRest` 為逐小節休止、獨立開關總譜與歌詞顯示，支援總譜畫面直接點選／拖曳／右鍵編輯與合併總譜匯出。

---

## 2. 待接續項目與提醒

- **階段 4（GitHub Pages 部署，尚未實作）**：
  - 尚無 `.github/workflows/deploy.yml`：可新增 GitHub Actions 工作流程，執行 `pnpm install --frozen-lockfile` → `pnpm run check` 後透過 `actions/upload-pages-artifact` + `actions/deploy-pages` 發布 `dist/`（確保 `editor/public/fonts/Iansui-Regular.ttf` 一併正確部署與快取）。
- **修補後瀏覽器回歸抽測**：
  - 可針對 `9e2cb04` 產出的最新版 `dist/` 以 Chrome／Edge 重跑一次總譜檢視互動抽測（特別是總譜模式下跨分部拖曳小節號／歌詞與插入小節錨定文字）。
- **技術細節與環境邊界**：
  - Windows PowerShell 5.1 環境：**無 `rg`**（用 `Select-String`）、**不支援 `&&`**（用 `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`），`pnpm` 指令須於 repo 根目錄執行。
  - **禁止於 `editor/src/abc.ts` 靜態 `import abcjs`**：須維持僅於 `main.ts` 與 `abc-import.ts` 動態 `import('abcjs')`，以保留主程式精簡 chunk。
  - **`jianpu.test.ts` DOM/Regex 邊界**：單分部渲染的 `<g class="measure-group" data-measure-no="..."><rect ...>` 屬性順序受現有測試正則匹配，總譜模式透過外層 `<g class="score-part-row" data-part-idx="...">` 傳遞分部索引。

---

## 3. 重要參考檔案

- 規範與詞彙：`AGENTS.md`、`CODING_STANDARDS.md`、`GLOSSARY.md`
- 規格與決策：`設計規格.md`、`docs/adr/`（`0001`–`0003`）、`.scratch/jianpu-editor-phase1/issues/`、`.scratch/jianpu-editor-phase2/issues/`
- 測試譜資源：`musicnote/小星星/`（`.enc` / `.pdf` / `.musicxml` / `.mid`）、`musicnote/12.繁花琵琶.jianpu.json`、`musicnote/01.繁花梆笛.pdf`、`02.繁花曲笛.pdf`、`03.繁花新笛.pdf`、`17.繁花二胡.pdf`
- 前端核心模組：`editor/src/main.ts`、`editor/src/jianpu.ts`、`editor/src/multipart.ts`、`editor/src/styles.ts`、`editor/src/export.ts`、`editor/src/export-mupdf.ts`、`editor/src/musicxml.ts`、`editor/src/midi.ts`、`editor/src/abc-import.ts`、`editor/src/encore-pdf.ts`

---

## 4. Suggested Skills（建議下個工作階段載入的技能）

- `implement`：實作 GitHub Pages 部署 workflow（階段 4）或後續新開 tickets。
- `diagnosing-bugs`：遇到總譜排版偏移、格式匯入錯音或瀏覽器 WASM/字型載入異常時定位根因。
- `tdd`：新增解析、轉換或編輯指令時依 Seam 跑紅綠燈測試。
- `code-review`：重大改動完成後平行進行 Standards 與 Spec 雙軸審查。
- `browser`（subagent）：驗證線上或本機靜態伺服器實機互動與排版呈現（若 `chrome_devtools` MCP 未連接除錯埠，可改由本機 Chrome/Edge headless CDP 驗證）。
