# 02: 搬出共用繪製模組

**What to build:** 把總譜與分譜共用的繪製元件（線條、小節線、記號、連音與連結線、歌詞、和弦名稱、五線譜元件、小節內容）搬到獨立的「共用繪製」模組。它只依賴版面計算，不依賴系統框架。搬移後繪製結果完全不變。

**Blocked by:** 01 (extract layout module)

**Status:** done（未提交）

- [x] 共用繪製的函式與型別已移到新模組（包含 `RowTop`、`createRowTop`、`finishRowTop`、`RenderOptions`，見討論）
- [x] 共用繪製模組只依賴版面計算模組，不 import 系統框架或入口
- [x] `jianpu-baseline.test.ts` 逐字通過，`__baselines__/` 的內容沒有改動
- [x] `pnpm run check` 通過
- [x] 外部呼叫端的 import 沒有改動
- [x] 歸屬與預期不符時已停下回報，未自行修改歸屬
