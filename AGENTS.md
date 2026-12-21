# staff2jianpu Agent 導航

## 檢查指令
- `ruff check .` — 語法 / lint 檢查
- `mypy staff2jianpu` — 型別檢查
- `pytest` — 執行 `tests/` 回歸測試（依賴 `musicnote/` 內測試譜，無檔時自動 skip）

## 提交規範
- Git commit 訊息（標題與內文說明）一律使用**繁體中文**撰寫。

## 檔案與職責
- `轉簡譜.py`：CLI 入口與批次轉換報告
- `staff2jianpu/parse.py`：Encore PDF 解析（Distiller 與「列印成 PDF」兩種編碼、譜表大小換算、多行譜表系統、低／中音譜號）、`split_parts()` 拆分部、`check()` 拍長驗證、`UnsupportedScore`
- `staff2jianpu/project.py`、`staff2jianpu/theory.py`：Encore 解析結果轉換為 `jianpu-project` `.json` 專案檔與共用調性計算
- `server.py`、`開啟簡譜編輯器.bat`：本機 HTTP 伺服器，提供 `dist/` 靜態網頁與磁碟 `.json` 專案檔讀取 API
- `editor/`：前端 TypeScript / Vite 簡譜編輯器原始碼與單元測試（`pnpm test`、`pnpm run typecheck`、`pnpm build`）
- `staff2jianpu/render.py`：首調換算（`jianpu()`）與 PyMuPDF 簡譜 PDF 排版（只留給舊版 CLI，新版編輯器不再同步實作，見 ADR-0001）
- `設計規格.md`：新版 HTML/JS 簡譜編輯器規格（**已定稿、尚未實作**；實作前必讀）
- `GLOSSARY.md`：領域詞彙（專案檔、分部、聲部、八度基準、簡譜調性模式……），命名與文件用詞以此為準
- `docs/adr/`：架構決策紀錄（0001 本機伺服器與 PyMuPDF 輸出、0002 專案檔存原譜音高、0003 瀏覽器端 `.enc` 解析與 PDF 雙軌共存）
- `docs/specs/`：功能實作規格（依 `to-spec` 產出之問題定義、使用者故事、測試 Seams 與邊界決策）
- `使用說明.md`：終端使用者文件

## 測試譜與參考資源
- 驗證用 Encore 譜（《繁花》五個分部，皆 347 小節）：`musicnote/12.繁花琵琶.pdf`、`musicnote/17.繁花二胡.pdf`、`musicnote/01.繁花梆笛.pdf`、`musicnote/02.繁花曲笛.pdf`、`musicnote/03.繁花新笛.pdf`
- 「列印成 PDF」＋多行譜表（人聲＋鋼琴大譜表、低音譜號）與多格式對照測試集：`musicnote/小星星/` 同時具備 `.enc`、`.pdf`、`.musicxml`（UTF-16，第 15 小節 `<key><fifths>2</fifths></key>` 放在第二個 `<attributes>` 節點，且鋼琴含 `<backup>` 與兩 `<staff>`）與 `.mid`（3 軌，缺調號與第 15 小節速度變化），可作解析與 1c/1d 匯入匯出驗證。
- 設計規格版面參考 PDF：`musicnote/01.繁花梆笛_簡譜chatGPT.pdf`
