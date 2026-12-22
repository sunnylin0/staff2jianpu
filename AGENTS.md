# staff2jianpu Agent 導航

## 檢查與環境須知
- Python：`ruff check .`、`mypy staff2jianpu server.py`、`pytest`（依賴 `musicnote/` 內測試譜，無檔時自動 skip）
- 前端：**所有 `pnpm` 指令在 repo 根目錄執行**（`package.json` 位於根目錄，勿切進 `editor/`）；完整驗證跑 `pnpm run check`（依序執行 `typecheck`、`lint`、`format:check`、`test`、`build`）
- 本機服務與 `dist/`：`dist/` 不入版控，改動 `editor/` 後須跑 `pnpm build`，[開啟簡譜編輯器.bat](開啟簡譜編輯器.bat)／`server.py` 才會讀取最新版畫面
- Windows PowerShell 5.1 環境：**沒有 `rg`**（改用 `Select-String`），且不支援 `&&`（改用 `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`）

## 提交與註解規範
- Git commit 訊息（標題與內文說明）一律使用**繁體中文**撰寫。
- 函式標頭（function docstring／JSDoc 註解）可使用**繁體中文**撰寫，簡潔說明用途與關鍵參數。

## 檔案與職責
- `轉簡譜.py`：CLI 入口與批次轉換報告
- `staff2jianpu/parse.py`：Encore PDF 解析（Distiller 與「列印成 PDF」兩種編碼、譜表大小換算、多行譜表系統、低／中音譜號）、`split_parts()` 拆分部、`check()` 拍長驗證、`UnsupportedScore`
- `staff2jianpu/project.py`、`staff2jianpu/theory.py`：Encore 解析結果轉換為 `jianpu-project` `.json` 專案檔與共用調性計算
- `server.py`、`開啟簡譜編輯器.bat`：本機 HTTP 伺服器，提供 `dist/` 靜態網頁、磁碟 `.json` 專案檔讀寫 API（`GET /api/projects`、`GET`/`POST /api/project`）與舊版 Python 輸出 API（`POST /api/export`）；前端無後台時會自動切入純靜態模式（靠瀏覽器端 `.jianpu.json` 讀寫與 MuPDF WASM）
- `editor/`：前端 TypeScript / Vite 簡譜編輯器（`editor/scripts/inspect-layout.ts` 可跑 `pnpm run inspect:svg` 快速檢視 SVG 排版座標）；內含 MuPDF WASM 圖檔輸出與 Encore PDF 解析、`.enc`/MusicXML/ABC/MIDI 雙向轉換及總譜檢視。**禁止於 `editor/src/abc.ts` 靜態 `import abcjs`**（僅於 `main.ts` 與 `abc-import.ts` 動態載入，以維持主 bundle 精簡）
- `staff2jianpu/export.py`、`staff2jianpu/render.py`：`export.py` 提供 Python 側 SVG → PDF/PNG/JPG/外框 SVG 轉換（供 `server.py` `/api/export` 使用）；`render.py` 為首調換算（`jianpu()`）與 PyMuPDF 簡譜 PDF 排版（僅供舊版 CLI，新功能以 `editor/` 為主，見 ADR-0001）
- `設計規格.md`：新版 HTML/TS 簡譜編輯器規格（Phase 1 Ticket 01–14 與 Phase 2 Ticket 01–04 已全數實作，詳見 `.scratch/jianpu-editor-phase1/issues/` 與 `.scratch/jianpu-editor-phase2/issues/`；接續與待辦見 `.handoff/handoff.md`）
- `CODING_STANDARDS.md`：程式碼品質與領域排版不變量（執行 `/code-review` 時讀取）
- `GLOSSARY.md`：領域詞彙（專案檔、分部、聲部、八度基準、簡譜調性模式……），命名與文件用詞以此為準
- `docs/adr/`：架構決策紀錄（0001 本機伺服器與 PyMuPDF 輸出、0002 專案檔存原譜音高、0003 瀏覽器端 `.enc` 解析與 PDF 雙軌共存）
- `docs/specs/`：功能實作規格與邊界決策
- `使用說明.md`：終端使用者文件

## 測試譜與參考資源
- 驗證用 Encore 譜（《繁花》五個分部，皆 347 小節）：`musicnote/12.繁花琵琶.pdf`、`musicnote/17.繁花二胡.pdf`、`musicnote/01.繁花梆笛.pdf`、`musicnote/02.繁花曲笛.pdf`、`musicnote/03.繁花新笛.pdf`
- 「列印成 PDF」＋多行譜表（人聲＋鋼琴大譜表、低音譜號）與多格式對照測試集：`musicnote/小星星/` 同時具備 `.enc`、`.pdf`、`.musicxml`（UTF-16，第 15 小節 `<key><fifths>2</fifths></key>` 放在第二個 `<attributes>` 節點，且鋼琴含 `<backup>` 與兩 `<staff>`）與 `.mid`（3 軌，缺調號與第 15 小節速度變化），可作解析與 1c/1d 匯入匯出驗證
- 設計規格版面參考 PDF：`musicnote/01.繁花梆笛_簡譜chatGPT.pdf`
