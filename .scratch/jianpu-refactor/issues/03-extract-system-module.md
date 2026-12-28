# 03: 搬出系統框架模組，入口檔只保留總譜與分譜入口

**What to build:** 把系統框架（系統、行、大譜表括號與框線、頁首頁尾、分頁外殼、系統層級的渲染入口）搬到獨立的「系統框架」模組。`jianpu.ts` 只保留總譜與分譜的兩個入口、它們的設定計算，以及既有的公開匯出。搬移後繪製結果完全不變。

**Blocked by:** 02 (extract primitives module)

**Status:** done（未提交）

- [x] 系統框架的函式與型別已移到新模組（`RowTop`、`createRowTop`、`finishRowTop`、`RenderOptions` 已在票 02 移到共用繪製，系統框架改為匯入）；`RenderOptions` 仍可由 `jianpu.ts` 匯入
- [x] `jianpu.ts` 只剩兩個入口、入口專用的設定計算與既有匯出（`DEFAULT_PAGE_TEXT_X/Y` 依討論移到版面計算，入口重新匯出）
- [x] `jianpu-baseline.test.ts` 逐字通過，`__baselines__/` 的內容沒有改動
- [x] `pnpm run check` 通過
- [x] 外部呼叫端（`renderScorePagesSvg` 30 個、`renderPartPagesSvg` 51 個）的 import 與呼叫方式沒有改動
- [x] `docs/architecture.md` 與交接文件第 3 節的檔案表已更新，說明 `jianpu.ts` 與三個新模組的職責
- [x] 歸屬與預期不符時已停下回報，未自行修改歸屬
