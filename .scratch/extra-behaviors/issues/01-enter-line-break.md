# 01: 選取小節按 Enter 設定或取消手動換行

**What to build:** 在小節選取狀態下按 Enter，切換選取焦點小節的手動換行（設定後從該小節另起一行；再按一次取消）。與規格 0004 §6 的換行調整並存。

**Blocked by:** None (already implemented)

**Status:** done（補票，程式與測試已存在）

- [x] 選取小節按 Enter 會設定手動換行，再按一次取消
- [x] 只影響選取焦點所在的小節，不影響其他小節的換行
- [x] 有 Shift、Ctrl、Alt 修飾鍵時不觸發

**來源**：`editor/src/workspace-keys.ts` 的 `pressOnMeasures`；測試見 `editor/src/workspace.test.ts`。
