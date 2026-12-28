# 04: 總譜的分部名稱字級使用樣式設定

**What to build:** 總譜的分部名稱字級直接使用樣式設定（`partName.size`），不再限制上限 10。預設值因此由 10 變為 11，既有總譜的分部名稱會變大。

**Blocked by:** None (already implemented in `0184ec8`)

**Status:** done（補票，程式與基準已存在）

- [x] 總譜的分部名稱字級等於樣式設定的 `partName.size`
- [x] 總譜基準（`__baselines__/score-view.svg`）已更新為字級 11

**來源**：`editor/src/jianpu.ts` 的 `labelSize = st.partName.size`；提交 `0184ec8`。

**注意**：這是既有譜面外觀的改動，專案尚未發佈，接受此預設。
