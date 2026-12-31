# 05: 點選區視覺上明顯變大

**What to build:** spec 要求點選區明顯變大。目前只調整了觸控命中半徑 TOUCH_HIT_RADIUS_PX=22，畫面目標沒有放大。

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

- [x] 點選目標在平板上視覺上明顯變大（style.css：觸控模式下已選取元素的外框加粗為 3px、外距為 8px）
- [ ] 實機紀錄放大前後的差異

## Answer

放大的尺寸由實作者決定（外框 2px→3px、外距 2px→8px），僅在 html.touch-input 下生效。實機放大前後的對照尚未記錄。
