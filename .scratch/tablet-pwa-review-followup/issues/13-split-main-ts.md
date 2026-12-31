# 13: 拆分 main.ts（Divergent Change）

**What to build:** main.ts 新增約 580 行，同時處理專案清單、儲存、版面表單、觸控長按、側選單與選取。依變更理由拆成獨立模組，每個模組只因一種理由變動。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 至少拆出專案儲存流程與版面表單兩個模組
- [ ] 行為不變，pnpm run check 通過
