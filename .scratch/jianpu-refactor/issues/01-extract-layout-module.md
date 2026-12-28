# 01: 搬出版面計算模組

**What to build:** 把簡譜排版中負責計算版面的函式、常數與型別（拍數、小節寬度、換行、分頁、系統建構）搬到獨立的「版面計算」模組。搬移後，既有的匯出與繪製結果完全不變；外部呼叫端不需要改 import。

**Blocked by:** 00 (staff baseline)

**Status:** done（未提交）

- [x] 版面計算的函式與型別已移到新模組，`jianpu.ts` 仍保留既有匯出（包含 `measureBeats`、`CrowdedLine`）
- [x] `SystemPagesConfig`、`PageRenderShell`、`SlotTrackerState` 型別已移到版面計算模組，且版面計算不依賴其他簡譜排版模組（`SlotTrackerState` 為歸屬修正，見討論）
- [x] `jianpu-baseline.test.ts` 逐字通過，`__baselines__/` 的內容沒有改動
- [x] `pnpm run check` 通過
- [x] 外部呼叫端（`editor.ts`、`score-export.ts`、`workspace*.ts` 等）的 import 沒有改動
- [x] 歸屬與預期不符時已停下回報，未自行修改歸屬（`SlotTrackerState` 經使用者確認後移入）
