# Handoff：五線譜分部與拍點對齊（設計定案，尚未實作）

- **日期**：2026-12-24
- **Repo 狀態**：設計文件已提交到分支 `docs/staff-notation-beat-alignment`（自 `main` 的 `62bafdc` 分出，尚未推送或合併；清單見 §1.4），**沒有修改任何程式碼**。
- **目前進度**：五線譜分部與拍點對齊的設計已由使用者定案；使用者表示先不要開始 1A，**動工前要先取得同意**。
- **完成里程碑**：Phase 1（01–14）、Phase 2（01–04，含可逆輸出與 GitHub Pages 自動部署）、架構深化候選 1–5，以及 [`.scratch/jianpu-editor-followup/issues/01..05`](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues) 共 5 張跟進 tickets 已全數 `done`。
- **最新實測驗證（`62bafdc`，未跑 E2E；2026-12-24 只改文件，未重跑）**：
  - **前端**（`pnpm run check`：`tsc --noEmit`、`eslint editor/src`、`prettier --check`、`vitest run`、`vite build`）：22 個測試檔、**116 項測試全數通過**，最新版靜態產物已建置於 `dist/`（不入版控）。
  - **後端／Python**：`ruff check .`（`All checks passed!`）、`mypy staff2jianpu server.py`（6 檔 0 問題）、`pytest -q`（**21 passed**）。
  - **瀏覽器端到端（`pnpm run test:e2e` / [smoke-browser.mjs](file:///c:/github/staff/staff2jianpu/editor/scripts/smoke-browser.mjs)）**：最近一次通過於 `4ce2777`（驗證 `/staff2jianpu/` 子路徑純靜態啟動、字型 `Iansui-Regular.ttf` 與 MuPDF WASM HTTP 200 載入、五線譜／總譜／SVG & PDF Worker 輸出）；`62bafdc` 重構後依指示略過 E2E，接續時建議先補跑一次確認 `runModalDialog` 與 `jianpu.ts` 拆解的實機運作。

---

## 1. 進行中：五線譜分部與拍點對齊

先讀[方案](file:///c:/github/staff/staff2jianpu/docs/specs/0003-spacing-optimization-plan.md)（最前面有白話摘要）與 [ADR-0006](file:///c:/github/staff/staff2jianpu/docs/adr/0006-abcjs-layout-with-own-beat-positions.md)，決定、資料欄位與驗收條件以這兩份為準。間距演算法的背景見[三專案比較](file:///c:/github/staff/staff2jianpu/docs/arch/notation-spacing-comparison.md)。

### 1.1 目標與核心做法

- **總譜**可混排五線譜與簡譜**分部**，所有分部同一**拍點**的 x 相同；小節線可左右拖動。
- 兩種譜共用 `BeatElement`／`ElementPart` 與記號登記表。五線譜由 abcjs 內部模組繪製，但 x 由編輯器計算。

### 1.2 實作順序

| 階段 | 內容 |
| --- | --- |
| 1A | 確認 Vite 能動態載入並打包 abcjs 內部模組；`abcjs` 固定為 `6.7.3` |
| 1B | 簡譜改用共用元素與拍點對齊，並修正重疊與固定字級 |
| 1C | 五線譜分部顯示、存譜號、PDF 輸出；移除「五線譜檢視」 |
| 2 | 五線譜點選修改 |
| 3 | 大譜表 |
| 4 | 拖動小節線 |
| 5 | 國樂記號（清單與畫法動工前另外討論） |

**1A 是最大風險**：行不通就要改變五線譜的做法。後倚音另案處理，不在上述階段內。

### 1.3 原型已確認的事與注意事項

以獨立腳本在 Node 試畫三行五線譜加一行簡譜，[結果圖](file:///c:/github/staff/staff2jianpu/docs/arch/images/mixed-notation-beat-alignment.png)由專案的 `exportBundleWithMupdf` 輸出，PNG 與 PDF 都成功。腳本只存在當時的暫存區，未納入 repo。重做時注意：

- 流程：`Parse` → `AbstractEngraver.createABCLine` → 對各元素 `setX` → `layoutVoice` → `setUpperAndLowerElements` → `setHeight` → `drawStaffGroup`。
- 必須先呼叫 `setStemHeight`，否則三連音與譜表高度會變成 `NaN`。
- 大括號的 `x` 要自行設定，否則路徑含 `NaN`；大括號畫面尚未確認。
- abcjs 的 `Renderer` 依賴瀏覽器。試畫改用自製的 `paper` 物件收集圖形，不需要 DOM。
- abcjs 的 x 是音符頭左緣，拍點是中心，`setX` 前要減去半個音符頭寬。
- `export-mupdf.ts` 不讀取 `viewBox`，圖形座標要從 0 開始，不能靠 `viewBox` 平移或縮放。

尚未驗證：Vite 打包、倚音與歌詞的畫面、連結線、跨行、實際曲譜。

### 1.4 這次提交的檔案

| 檔案 | 說明 |
| --- | --- |
| `docs/specs/0003-spacing-optimization-plan.md` | 新增，方案 |
| `docs/adr/0006-abcjs-layout-with-own-beat-positions.md` | 新增，決策紀錄 |
| `docs/arch/notation-spacing-comparison.md`、`docs/arch/images/` | 新增，比較與試畫圖 |
| `GLOSSARY.md` | 新增記譜方式、大譜表、拍點、譜號、占寬方式、小節寬度倍率 |
| `AGENTS.md` | 新增 CodeGraph 用法與 abcjs 參考路徑 |
| `.gitignore` | 忽略 `.codegraph/`、`.vscode/` 與 Claude Code 個人設定；這次設計工作開始前就已修改 |
| `.handoff/handoff.md` | 本文件 |

### 1.5 1C 移除「五線譜檢視」時要同步的地方

- [設計規格.md](file:///c:/github/staff/staff2jianpu/設計規格.md)、[0001 規格](file:///c:/github/staff/staff2jianpu/docs/specs/0001-jianpu-editor-phase1.md)、`GLOSSARY.md` 的「五線譜檢視」條目。
- [smoke-browser.mjs](file:///c:/github/staff/staff2jianpu/editor/scripts/smoke-browser.mjs) 會點擊 `#toggle-staff-btn`，按鈕移除後測試要改。

---

## 2. 自 `9e2cb04` 後之演進索引（細節見各 Commit 與 ADR）

1. **可逆自產 PDF／SVG／ZIP 雙向匯入與自動化檢查（`27f482e`、`89f6d45`）**：
   - [embedded-project.ts](file:///c:/github/staff/staff2jianpu/editor/src/embedded-project.ts) 與 `mupdf` 附件／`<metadata>` 編解碼，讓自產單／多分部 PDF、SVG（含轉外框）與 `.zip` 可無損還原並參與分部合併；補齊 CI（[ci.yml](file:///c:/github/staff/staff2jianpu/.github/workflows/ci.yml)）與 headless 瀏覽器 E2E 煙霧測試。
2. **架構深化重構（`010ad79` → `f43faf6`）**：
   - **Workspace & SelectionCodec（`010ad79`）**：統一編輯互動狀態至 [workspace.ts](file:///c:/github/staff/staff2jianpu/editor/src/workspace.ts)，DOM 屬性編解碼收斂於 [selection-codec.ts](file:///c:/github/staff/staff2jianpu/editor/src/selection-codec.ts)。
   - **匯入／輸出管線與 MuPDF Worker（`e6eb38f`、`58e7e17`）**：拆分 [score-import.ts](file:///c:/github/staff/staff2jianpu/editor/src/score-import.ts) 與 [score-export.ts](file:///c:/github/staff/staff2jianpu/editor/src/score-export.ts)，共用單一 MuPDF Worker，正式除役 Python `/api/export`（見 [ADR-0005](file:///c:/github/staff/staff2jianpu/docs/adr/0005-browser-only-mupdf-export.md)）。
   - **雙軌 Parity 與核心整併（`223c384`、`f43faf6`）**：建立 [test_encore_parity.py](file:///c:/github/staff/staff2jianpu/tests/test_encore_parity.py)（更新 [ADR-0003](file:///c:/github/staff/staff2jianpu/docs/adr/0003-browser-enc-import-and-dual-encore-track.md)）；統一 XML 解析（[xml.ts](file:///c:/github/staff/staff2jianpu/editor/src/xml.ts)）、分部與專案建構（[project-builder.ts](file:///c:/github/staff/staff2jianpu/editor/src/project-builder.ts)）及調性／時值共用模組。
3. **Code-Review 跟進與階段 4 部署（`9752a97` → `62bafdc`）**：
   - **Ticket 01（`628db1f`）**：[01-finite-number-input-guards.md](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues/01-finite-number-input-guards.md) — 樣式／文字字級之 `0` 值保留與非有限值防護。
   - **Ticket 02（`cb7be17`）**：[02-marcato-and-fermata-editing.md](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues/02-marcato-and-fermata-editing.md) — 強音保持 `marcato` 與延長記號 `fermata`（含 `rest0` 與 `.enc` 休止符飾音槽）之繪製、快捷鍵 `M`/`F` 與 MusicXML／ABC 雙向轉換。
   - **Ticket 03（`6e5074f`）**：[03-import-part-anchored-texts.md](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues/03-import-part-anchored-texts.md) — `mergeIncomingPartsIntoProject` 同步搬移小節錨定文字、重映射碰撞分部 ID、過濾頁面／無關分部文字並支援 undo／redo。
   - **Ticket 04（`4ce2777`）**：[04-github-pages-deploy.md](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues/04-github-pages-deploy.md) — 新增 [deploy.yml](file:///c:/github/staff/staff2jianpu/.github/workflows/deploy.yml)、`editor/public/.nojekyll`、`resolveStaticFontBaseUrl` 子路徑解析與 `/staff2jianpu/` E2E 驗證，同步更新 [設計規格.md](file:///c:/github/staff/staff2jianpu/設計規格.md) 與 [使用說明.md](file:///c:/github/staff/staff2jianpu/使用說明.md)。
   - **Ticket 05（`62bafdc`）**：[05-render-decomposition-and-dedup.md](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues/05-render-decomposition-and-dedup.md) — 共用 `PageRenderShell`／分頁與 `runModalDialog`、拆解 `renderScorePagesSvg` 與 `renderMeasureSlotBody`，收斂 `DEFAULT_PROJECT_LAYOUT`、`parseFiniteInt`/`parseFiniteIntAttr` 與分部 ID 去重（含 `encore-pdf.ts`）。

---

## 3. 其他待接續項目與提醒

- **遠端 GitHub Pages 首次啟用與流水線確認**：
  - 推送 `main` 至 GitHub 後，首次須於儲存庫 **Settings → Pages** 將 **Source** 設為 **GitHub Actions**，驗證 [deploy.yml](file:///c:/github/staff/staff2jianpu/.github/workflows/deploy.yml) 建置與線上字型／WASM 載入。
  - 若既有的 [ci.yml](file:///c:/github/staff/staff2jianpu/.github/workflows/ci.yml) 在 Runner 上回報 `pnpm/action-setup@v4` 缺少版本設定，可比照 `deploy.yml` 補上 `version: 10`（或於 [package.json](file:///c:/github/staff/staff2jianpu/package.json) 統一宣告 `packageManager`）。
- **重構後瀏覽器實機抽測**：
  - `62bafdc` 未執行 E2E，建議先執行 `pnpm run test:e2e` 確認 `runModalDialog`、`parseFiniteIntAttr` 與 [jianpu.ts](file:///c:/github/staff/staff2jianpu/editor/src/jianpu.ts) 拆解於 Chrome／Edge（及 `/staff2jianpu/` 子路徑）正常無誤。
- **後續功能 Phase 3（尚未開始，已併入 §1.2 階段 5）**：
  - 國樂器指法／技巧記號（`NoteEvent['techniques']` 已預留，詳見 [設計規格.md](file:///c:/github/staff/staff2jianpu/設計規格.md) §2 第 20 項與 §13）。
- **環境與領域不變量提醒**：
  - Windows PowerShell 5.1 環境：**無 `rg`**（改用 `Select-String`）、**不支援 `&&`**（改用 `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`），`pnpm` 指令須於 repo 根目錄執行；Git commit 與函式 JSDoc 依 [AGENTS.md](file:///c:/github/staff/staff2jianpu/AGENTS.md) 採繁體中文。
  - **禁止於 `editor/src/abc.ts` 靜態 `import abcjs`**，維持僅在 `main.ts` 與 `abc-import.ts` 動態載入。
  - 保持 `<g class="measure-group..." data-measure-no="..."><rect x="..." ... data-at0-x="..." data-baseline-y="...">` 與總譜 `<g class="score-part-row" data-part-idx="...">` 屬性契約（細節見 [CODING_STANDARDS.md](file:///c:/github/staff/staff2jianpu/CODING_STANDARDS.md)）。

---

## 4. 重要參考路徑

- 規範與詞彙：[AGENTS.md](file:///c:/github/staff/staff2jianpu/AGENTS.md)、[CODING_STANDARDS.md](file:///c:/github/staff/staff2jianpu/CODING_STANDARDS.md)、[GLOSSARY.md](file:///c:/github/staff/staff2jianpu/GLOSSARY.md)
- 規格、決策與追蹤：[設計規格.md](file:///c:/github/staff/staff2jianpu/設計規格.md)、[使用說明.md](file:///c:/github/staff/staff2jianpu/使用說明.md)、[`docs/adr/`](file:///c:/github/staff/staff2jianpu/docs/adr)、[`.scratch/jianpu-editor-followup/issues/`](file:///c:/github/staff/staff2jianpu/.scratch/jianpu-editor-followup/issues)
- abcjs 6.7.3 原始碼（repo 外，唯讀，內有 `.codegraph/`）：`C:\github\staff\abcjs673`；程式只引用 `node_modules/abcjs`

---

## 5. Suggested Skills（建議下個工作階段載入的技能）

- `to-tickets`：將 §1.2 的階段拆成 tickets，從 1A 開始。
- `tdd`：`spacing.ts` 是純函式，適合先寫測試；驗收條件見方案第 7 節。
- `implement`：依 ticket 逐一驅動 `/tdd`、`/code-review` 與分支提交。
- `code-review`：執行 Standards 與 Spec 雙軸獨立審查。
- `codebase-design`：評估新介面邊界與模組深度。
- `diagnosing-bugs`：排查線上 GitHub Pages 部署或瀏覽器 E2E 異常。
- `browser`（subagent）：驗證線上 Pages 網址或本機靜態伺服器之實機畫面與匯出流程。
