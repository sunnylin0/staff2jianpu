# 05: 統一總譜與分譜的判斷旗標

**What to build:** 目前區分總譜與分譜有兩個並存的判斷：`scoreView`（布林）與 `labelSize`（非 null 才畫分部名稱）。兩者目前同步，但沒有任何機制保證；之後若有人只改其中一個，總譜與分譜的版面就會悄悄分歧。這張票只保留一個判斷來源，讓總譜與分譜的差異只在一處定義。

**Blocked by:** 03 (extract system module)

**Status:** done（未提交）

- [x] 總譜與分譜只由一個判斷來源區分：`scoreView`。`labelSize` 保留為字級數值（分譜為 `null`），不再用來判斷檢視
- [x] 總譜與分譜的既有輸出逐字不變（`jianpu-baseline.test.ts` 與五線譜基準通過）
- [x] 新增的判斷來源有測試，驗證兩種檢視的差異沒有分歧（`jianpu-view-flag.test.ts`）
- [x] `pnpm run check` 通過（897 項）

**Decision:** 保留 `scoreView`（使用者確認）。

**Notes (from code, as of ebbd8fe):**
- `scoreView` 在 `renderScorePagesSvg` 設為 `true`、在 `renderPartPagesSvg` 設為 `false`（`jianpu.ts`）。
- `labelSize` 在總譜為 `st.partName.size`、在分譜為 `null`（`jianpu.ts`）。
- `jianpu-system.ts` 內 `isScore = labelSize !== null` 與 `scoreView` 同時使用，`shift` 計算只看 `scoreView`。
- 此票會改變判斷方式，不屬於純搬移，需獨立提交並跑完整 baseline。

**Finding（未處理）：** `jianpu-system.ts` 內 `score-system` 群組註解寫「只有總譜加群組」，但程式對分譜也輸出該群組（分譜的輸出與先前相同）。這是註解與程式不一致，不是本票的範圍；要改行為需另開票並更新分譜基準。
