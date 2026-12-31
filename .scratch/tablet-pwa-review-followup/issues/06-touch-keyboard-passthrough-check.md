# 06: 觸控不攔截實體鍵盤的驗證

**What to build:** 證明觸控操作時，實體鍵盤的快捷鍵仍可用（票 14 第 3 條）。目前沒有實機或測試證據。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 有測試或實機紀錄，證明觸控後實體鍵盤仍可操作
- [ ] 若發現被攔截，修正並補上回歸測試

## Answer

程式碼檢查（尚未實機）：main.ts 的 document keydown 只在焦點為 INPUT、SELECT、TEXTAREA 時略過快捷鍵；觸控路徑（touch-gesture-adapter.ts 的 pointerdown）不呼叫 preventDefault，handleTargetPress 只在拖曳開始時呼叫 e.preventDefault()，不影響鍵盤事件。未發現攔截路徑，但此結論來自閱讀程式碼，未加回歸測試（keydown 綁定在 main.ts 內，無法單元測試）。票仍待實機紀錄，保持 ready-for-agent。
