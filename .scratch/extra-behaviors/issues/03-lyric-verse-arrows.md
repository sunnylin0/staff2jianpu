# 03: 歌詞輸入框 ↑/↓ 切換歌詞組

**What to build:** 在歌詞輸入框中，↑/↓ 切換同一音符的上一組／下一組歌詞。含 `/` 時，第一段存入目前組，其餘帶到新一組的輸入框。已到第一組或最後一組時，停在邊界並顯示提示（最後一組可用分部管理列的「+」增加）。

**Blocked by:** None (already implemented)

**Status:** done（補票，程式與測試已存在）

- [x] ↓ 切到下一組、↑ 切回上一組，並先存入目前的文字
- [x] ↓ 超過最後一組時停在最後一組，並存入文字；↑ 不低於第 1 組
- [x] 含 `/` 時第一段存入目前組，其餘帶到下一組

**來源**：`editor/src/workspace.ts` 的 `commitInlineEdit`（`verseUp`／`verseDown`）；測試見 `editor/src/lyric-rows.test.ts`。
