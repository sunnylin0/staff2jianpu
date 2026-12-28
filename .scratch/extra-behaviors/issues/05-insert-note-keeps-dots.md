# 05: 插入音符沿用被選音符的附點

**What to build:** 在音符後插入新音符時，新音符沿用被選音符的時值與附點（原本附點固定為 0）。

**Blocked by:** None (already implemented)

**Status:** done（補票，程式已存在；附點沿用尚無自動測試）

- [x] 插入音符沿用被選音符的時值
- [ ] 插入音符沿用被選音符的附點（程式已改，尚無自動測試，需補測試）

**來源**：`editor/src/editor.ts` 的 `insertNoteAfterCommand`，`dots: refEv ? refEv.dots : 0`。

**注意**：票 `insert-mode/03` 只寫「時值相同」，沒有寫附點。這是既有指令的預設改動，已於 2026-12-28 確認保留。
