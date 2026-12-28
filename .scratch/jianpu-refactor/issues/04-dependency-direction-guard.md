# 04: 依賴方向防護測試

**What to build:** 加一個自動測試，掃描簡譜排版各模組的 import，若版面計算或共用繪製匯入上層模組（系統框架或入口），測試失敗。讓依賴方向「入口 → 系統框架 → 共用繪製 → 版面計算」之後不會被破壞。

**Blocked by:** 03 (extract system module)

**Status:** done（未提交）

- [x] 測試能偵測到版面計算或共用繪製匯入系統框架或入口的情況（以暫時的違規來源驗證：已在版面計算注入 `import … from './jianpu-system'`，測試失敗後還原）
- [x] 目前的程式碼通過測試
- [x] `pnpm run check` 通過
