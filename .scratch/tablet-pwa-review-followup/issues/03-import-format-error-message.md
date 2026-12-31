# 03: 格式錯誤的匯入顯示明確錯誤

**What to build:** Android 匯入非 .json、非 .pdf 的檔案時，畫面出現可見的錯誤提示。目前錯誤只寫入 statusInfo，實機看不到。

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

- [x] 匯入非支援格式時，畫面出現明確的錯誤訊息（以 window.alert 顯示，main.ts importLocalScoreFile）
- [ ] 錯誤訊息在平板實機可見（記錄實測結果）

## Answer

錯誤訊息文字沿用 score-import.ts 既有的「不支援的檔案格式」說明；原先只寫入狀態列，改為另以對話框顯示。實機可見性尚未驗證，需在 Android 上匯入 .txt 測試並記錄結果。
