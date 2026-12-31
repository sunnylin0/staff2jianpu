# 04: 請求持久化儲存並顯示結果

**What to build:** 啟動時請求持久化儲存，並把結果顯示給使用者。目前 storagePersisted 只存進變數，未持久化也未顯示。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 啟動時呼叫持久化儲存請求
- [x] 結果（已持久化或未持久化）顯示給使用者（狀態列附加 persistenceResultMessage 的文字）

## Answer

新增 persistenceResultMessage（project-store.ts）並以兩項測試覆蓋；啟動時請求的結果附加到狀態列。
