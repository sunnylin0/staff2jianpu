# 02: 改斷行模式時清除目前檢視的手動行首

**What to build:** 切換斷行模式（auto、source、fixed 等）時，清除目前檢視（總譜或分譜）的手動行首，讓新模式生效。模式不變時不動任何資料。

**Blocked by:** None (already implemented)

**Status:** done（補票，程式與測試已存在）

- [x] 切換斷行模式後，目前檢視的手動行首被清除，新模式立即生效
- [x] 模式不變時，不改動任何資料
- [x] 只清除目前檢視，另一檢視的行首不受影響

**來源**：`editor/src/editor.ts` 的 `clearLineStartsOnModeChange`，由 `editor/src/main.ts` 呼叫；測試見 `editor/src/line-break-mode.test.ts`。

**注意**：這會改變既有行為，切換模式後原本的手動換行會消失。
