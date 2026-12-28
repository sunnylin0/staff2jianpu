# 01: 搬出版面計算模組

**What to build:** 把簡譜排版中負責計算版面的函式、常數與型別（拍數、小節寬度、換行、分頁、系統建構）搬到獨立的「版面計算」模組。搬移後，既有的匯出與繪製結果完全不變；外部呼叫端不需要改 import。

**Blocked by:** 00 (staff baseline)

**Status:** ready-for-agent

- [ ] 版面計算的函式與型別已移到新模組，`jianpu.ts` 仍保留既有匯出（包含 `measureBeats`、`CrowdedLine`）
- [ ] `SystemPagesConfig` 與 `PageRenderShell` 型別已移到版面計算模組，且版面計算不依賴其他簡譜排版模組
- [ ] `jianpu-baseline.test.ts` 逐字通過，`__baselines__/` 的內容沒有改動
- [ ] `pnpm run check` 通過
- [ ] 外部呼叫端（`editor.ts`、`score-export.ts`、`workspace*.ts` 等）的 import 沒有改動
- [ ] 歸屬與預期不符時已停下回報，未自行修改歸屬
