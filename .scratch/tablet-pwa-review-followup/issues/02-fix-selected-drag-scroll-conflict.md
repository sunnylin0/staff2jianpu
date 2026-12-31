# 02: 修正已選取元素的觸控拖曳與捲動衝突

**What to build:** 依票 01 的決定（選項 A），選取音符後的觸控滑動應捲動，不再兩者都不做；選取歌詞、標記、連結線後拖曳仍移動該元素。程式路徑見 touch-gesture.ts 的 shouldStartDrag 與 preventScroll。

**Blocked by:** 01

**Status:** resolved

- [x] 依 01 的結論，選取後滑動的行為符合規格（單元測試）；實機待驗
- [x] 未選取時在譜面上滑動仍會捲動（單元測試）
- [x] 有測試覆蓋 shouldStartDrag 的已選取與未選取兩種情況

## Answer

按下已選取的音符時不再鎖定捲動（touch-gesture.ts 的 press 不呼叫 lock）；拖曳實際開始（dragStarted）才鎖定。音符不移動，因此滑動會捲動。新增兩項測試，並更新一項舊測試（它固定了舊的鎖定行為）。pnpm run check 通過（90 個測試檔、995 項測試）。實機的選取後滑動尚未在平板上驗證。
