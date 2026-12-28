# 06: 匯出 ABC 與 MusicXML 的歌詞行

**What to build:** 匯出時，每個分部的每組歌詞行對應一條歌詞：ABC 為一條 `w:` 行，依第 1、2、3 組順序；MusicXML 為該分部的 `lyric number`。對齊與占寬不匯出。

**Blocked by:** 01

**Status:** done（匯出檔不含對齊資訊尚無自動測試）

- [x] ABC 匯出的 `w:` 行數與各分部的歌詞行數一致
- [x] MusicXML 每個歌詞的 `lyric number` 對應其組號
- [ ] 匯出檔不包含對齊或占寬的資訊
