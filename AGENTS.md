# staff2jianpu Agent 導航

## 程式碼查找：請使用 CodeGraph
- 定位符號、追查呼叫鏈、修改前評估影響範圍時，優先用 MCP `codegraph_explore`（`projectPath` 帶 repo 根目錄），或執行 `codegraph explore "<符號或問題>"`；查純文字、文件或設定內容才用 grep
- 索引位於 `.codegraph/`，資料庫不入版控；新 clone 若無索引，先在根目錄執行 `codegraph init`
- 用 `codegraph status` 查看索引是否為最新，過期時執行 `codegraph sync`

## 檢查與環境慣例
- Python：`ruff check .`、`mypy staff2jianpu server.py`、`pytest`（依賴 `musicnote/` 內測試譜，無檔時自動 skip）
- 前端：**所有 `pnpm` 指令在 repo 根目錄執行**（`package.json` 位於根目錄）；完整驗證跑 `pnpm run check`（自動修整格式跑 `pnpm run fix`）
- 本機服務與 `dist/`：`dist/` 不入版控，改動 `editor/` 後須跑 `pnpm build`，[開啟簡譜編輯器.bat](開啟簡譜編輯器.bat)／`server.py` 才會讀取最新版畫面

## 提交與註解規範
- Git commit 訊息（標題與內文說明）一律使用**繁體中文**撰寫。
- 函式標頭（function docstring／JSDoc 註解）可使用**繁體中文**撰寫，簡潔說明用途與關鍵參數。

## 檔案與職責
- `轉簡譜.py`：CLI 入口與批次轉換報告
- `staff2jianpu/parse.py`：Encore PDF 解析（Distiller 與「列印成 PDF」兩種編碼、譜表大小換算、多行譜表系統、低／中音譜號）、`split_parts()`、`check()`、`UnsupportedScore`
- `staff2jianpu/project.py`、`staff2jianpu/theory.py`：Encore 解析結果轉換為 `jianpu-project` `.json` 專案檔與共用調性計算
- `staff2jianpu/render.py`：僅供舊版 `轉簡譜.py` CLI 排版（見 ADR-0001、ADR-0005）
- `server.py`、`開啟簡譜編輯器.bat`：本機 HTTP 伺服器，提供 `dist/` 靜態網頁與磁碟 `.json` 讀寫 API（`/api/projects`、`/api/project`）；無後台時前端自動切入純靜態模式
- `editor/`：前端 TypeScript / Vite 簡譜編輯器（內含 MuPDF WASM 輸出與 Encore PDF 解析、`.enc`/MusicXML/ABC/MIDI/自產圖檔雙向轉換、總譜檢視；`editor/src/svg-xml.ts` 為共用無 DOM XML 解析器；`editor/scripts/inspect-layout.ts` 可跑 `pnpm run inspect:svg`）
- 觸控與縮放：手勢狀態在 `editor/src/touch-gesture.ts`（deep module，見 GLOSSARY「觸控手勢」），DOM 繫接在 `editor/src/touch-gesture-adapter.ts`；改動前需一併檢視 `editor/src/zoom.ts` 與 `editor/src/style.css` 的 `body { touch-action }`；實機驗收見 `.scratch/tablet-pwa/issues/15-integration-and-device-acceptance.md`
- `CODING_STANDARDS.md`：程式碼品質與領域排版不變量（執行 `/code-review` 時讀取）
- `GLOSSARY.md`：領域詞彙，命名與文件用詞以此為準
- `docs/adr/`、`docs/specs/`：架構決策紀錄與功能規格（接續／待辦狀態見 `.handoff/handoff.md`）
- `設計規格.md`、`使用說明.md`：系統設計規格與終端使用者文件

## Agent skills

### Issue tracker

本地 markdown：issue 與 spec 存放在 `.scratch/<feature>/`（spec 為 `spec.md`，實作票為 `issues/NN-<slug>.md`）。詳見 `docs/agents/issue-tracker.md`。

### Triage labels

使用預設五個 triage 標籤：`needs-triage`、`needs-info`、`ready-for-agent`、`ready-for-human`、`wontfix`，以 `Status:` 行記錄於 issue 檔案。詳見 `docs/agents/triage-labels.md`。

### Domain docs

單一脈絡（single-context）：根目錄 `GLOSSARY.md` 與 `docs/adr/`。詳見 `docs/agents/domain.md`。

## 測試譜與參考資源
- `musicnote/`：含《繁花》五個分部（皆 347 小節）、`01.繁花梆笛_簡譜chatGPT.pdf`（版面參考），以及 `musicnote/小星星/`（同時具備 `.enc`、`.pdf`、`.musicxml`、`.mid` 多格式黃金測試集）
- `C:\github\staff\abcjs673`：abcjs 6.7.3 原始碼（repo 外，唯讀參考，內有 `.codegraph/`），供五線譜分部與拍點對齊查閱，用法見 `docs/adr/0006-abcjs-layout-with-own-beat-positions.md`；程式只引用 `node_modules/abcjs`，不得引用此路徑
