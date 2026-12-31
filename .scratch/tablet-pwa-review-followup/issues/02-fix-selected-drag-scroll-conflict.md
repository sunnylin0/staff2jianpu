# 02: 修正已選取元素的觸控拖曳與捲動衝突

**What to build:** 依票 01 的決定（選項 A），選取音符後的觸控滑動應捲動，不再兩者都不做；選取歌詞、標記、連結線後拖曳仍移動該元素。程式路徑見 touch-gesture.ts 的 shouldStartDrag 與 preventScroll。

**Blocked by:** 01

**Status:** ready-for-agent

- [ ] 依 01 的結論，選取後滑動的行為符合規格
- [ ] 未選取時在譜面上滑動仍會捲動
- [ ] 有測試覆蓋 shouldStartDrag 的已選取與未選取兩種情況
