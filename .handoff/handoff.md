# Handoff：五線譜分部與拍點對齊（ticket 01–08 完成，下一張 10）

- **日期**：2026-12-25
- **分支**：`feat/staff-notation-beat-alignment`，最新功能提交 `81da515`，比 `main`（`f91be03`）多 15 個提交，**尚未推送或合併**。
- **目前進度**：分譜已可切換成五線譜並輸出；總譜仍全部顯示簡譜。
- **下一步**：建議做 [ticket 10](../.scratch/staff-notation-beat-alignment/issues/10-mixed-notation-score.md)（總譜混排）。使用者尚未指定下一張，**等他說「開始 NN」再動工**。

## 1. 先讀這些

| 文件 | 用途 |
| --- | --- |
| [方案 0003](../docs/specs/0003-spacing-optimization-plan.md) | 決定、間距規則、專案檔欄位、各階段驗收條件 |
| [ADR-0006](../docs/adr/0006-abcjs-layout-with-own-beat-positions.md) | 為何用 abcjs 內部模組、x 由本專案計算 |
| [tickets 01–18](../.scratch/staff-notation-beat-alignment/issues/) | 範圍、阻擋關係與驗收條件 |
| [GLOSSARY.md](../GLOSSARY.md)、[CODING_STANDARDS.md](../CODING_STANDARDS.md) | 命名與排版不變量 |

各張 ticket 的細節見提交訊息：`git log main..HEAD`。

## 2. Ticket 狀態

- **已完成**：01–08。
- **現在可做**：09（譜號匯入匯出）、10（總譜混排）、11（附屬記號與大小設定）、17（拖動小節線）。
- **等 10**：12（連結線與圓滑線）。
- **等 10、11、12**：13（移除「五線譜檢視」）、14（五線譜點選編輯）。
- **更後面**：15、16、18。

使用者另外要求、不在 tickets 內而已完成的：和弦名稱、力度新增與拖動、連音數字與括弧高度、範例選單、樂譜縮放、各自捲動。

## 3. 五線譜分譜的程式結構

| 檔案 | 職責 |
| --- | --- |
| [staff-builder.ts](../editor/src/elements/staff-builder.ts) | 唯一接觸 abcjs 內部模組；量測小節占寬（`measureStaffMeasure`）、行首寬度（`measureStaffLead`）、畫整行（`drawStaffLine`） |
| [staff-abc.ts](../editor/src/elements/staff-abc.ts) | 將小節轉成交給 abcjs 的 ABC，只含音高、時值、符槓與連音 |
| [staff-elements.ts](../editor/src/elements/staff-elements.ts) | 不依賴 abcjs；`toStaffElements` 把簡譜元素換成五線譜占寬，拍點與權重不變 |
| [staff-loader.ts](../editor/src/staff-loader.ts) | abcjs 的動態載入狀態 |
| [jianpu.ts](../editor/src/jianpu.ts) | `layoutStaffLine` 排版一行；`renderMeasureSlotBody` 依 `ctx.staff` 決定畫法 |

### 做 10 時會碰到的地方

- `MeasureSlot.staff`、`signatureWidth` 與 `collectMeasureMetrics` 已能處理多個分部取最大值；`layoutMeasureBeats` 也接受多個分部。
- 總譜目前一律走簡譜：`buildExpandedScoreSlots` 沒有傳入 `StaffContext`，`renderScorePartRow` 固定傳 `staff: null`。
- `layoutStaffLine` 會自行呼叫 `layoutMeasureBeats([slot], …)`，混排時要改成使用所有分部共同算出的拍點。
- 行首寬度目前只在 `renderPartPagesSvg` 以 `leadWidth` 傳給 `breakLines`；總譜要取所有分部的最大值，簡譜行跟著留白。
- 五線譜行首的反覆記號畫在譜號之後，簡譜畫在左側小節線上；混排時兩者的 x 要一致。
- 載入判斷要擴大：`workspace.ts` 的 `recomputePagesAndIssues` 與 `score-export.ts` 的 `exportGraphicBundle` 目前在總譜模式不載入 abcjs。
- 介面提示「總譜目前一律顯示簡譜」（`editor/index.html` 的 `#notation-select`）與[使用說明.md](../使用說明.md)要同步修改。

### abcjs 注意事項

- 必須先呼叫 `setStemHeight`，否則三連音與高度會是 `NaN`。
- 第五線剛好在 y = 0 時，abcjs 的 `topLine` 會誤為第四線，因此由 `bottomLine` 反推。
- 行首的 `[K:]`、`[M:]` 會併入譜號，量測小節時要在前面放一個空小節。
- 小節線用看不見的 `[|]`，實際線條由本專案繪製，才能點選。
- 占滿整小節的休止符（4/4 以內）一律輸出 `z8`，中途換拍號時才會顯示全休止符。
- 大譜表的大括號要自行設定 `x`，否則路徑含 `NaN`；畫面尚未確認（ticket 15）。
- `export-mupdf.ts` 不讀取 `viewBox`，頁面座標要從 0 開始；`<g transform>` 的平移與縮放可正常輸出。

## 4. 已知限制與未處理事項

- **五線譜分譜**：不能點選音符；尚未顯示歌詞、和弦名稱、指法、倚音、演奏記號（11）與連線（12）；譜號只依音高判斷（09），「自動」不會選中音譜號。
- **和弦名稱**：間距方案原本把它列為記號之一，後來依使用者要求**不影響間距**、可拖動、靠左對齊數字、保留連續空白。11 在五線譜上要沿用這些規則。
- **力度與和弦名稱的拖動位置**不會匯出到 MusicXML；編輯器按 `3` 只能新增三連音。
- **小星星範例**：人聲第 10、24 小節各少一拍，原檔就是如此。範例隨 `editor/public/samples/` 進版控，部署後會公開；使用者已於 2026-12-25 確認可以公開。
- **GitHub Pages**：首次啟用須在 Settings → Pages 將 Source 設為 GitHub Actions。若 [ci.yml](../.github/workflows/ci.yml) 回報 `pnpm/action-setup` 缺少版本，可比照 [deploy.yml](../.github/workflows/deploy.yml) 補上。

## 5. 驗證方式

`81da515` 的結果：前端 204 項測試、型別、lint、格式、建置與 E2E 全過。Python 在這個分支沒有改動，未重跑。

- **互不相依的檢查同時跑**：`tsc`、`lint`＋`format:check`、`vitest`、`build` 後接 `test:e2e`。E2E 讀取 `dist/`，改動 `editor/` 後要先建置。
- **確認簡譜輸出不變**：改排版前先複製一份 `editor/src` 到暫存區，再以隨機樂譜比對新舊版的 `renderPartPagesSvg` 與 `renderScorePagesSvg`。08 比對了 2,508 個版面，逐字相同。比對腳本在暫存區，未納入 repo，需要時重寫。
- **目視確認**：以 `exportBundleWithMupdf` 輸出 PNG 來看；07、08 都是看圖才發現重疊問題。
- `editor/src/__baselines__/` 的 SVG 基準只在刻意改變版面時更新，並說明原因。

## 6. 與使用者合作的慣例

- 一次做一張 ticket；做完回報但**不自行提交**，使用者說「commit」才提交。
- Ticket 的提交標題以 `Ticket NN：` 開頭，訊息使用繁體中文。
- 完成時把 ticket 的 `Status` 改為 `done` 並勾選驗收條件。
- 介面有變動時，同步更新[使用說明.md](../使用說明.md)與[設計規格.md](../設計規格.md)。
- 發現範圍外的問題先告知，由使用者決定是否處理。

## 7. 建議使用的 skills

- `tdd`：先為混排對齊寫測試，再實作 10。
- `codebase-design`：10 需要調整 `jianpu.ts` 中分譜與總譜共用的介面，動工前可先評估。
- `code-review`：合併到 `main` 前，以 `main` 為基準檢查整個分支。
- `diagnosing-bugs`：排版或 E2E 出現不易重現的問題時使用。
- `domain-modeling`：新增詞彙或 ADR 時使用。
