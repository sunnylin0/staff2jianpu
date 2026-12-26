# 06: MusicXML 子名稱對應 part-abbreviation

**What to build:** MusicXML 匯出時，分部名稱寫入 `part-name`，子名稱寫入 `part-abbreviation`；匯入時從 `part-abbreviation` 讀回子名稱。

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] 匯出的 MusicXML 在 `score-part` 寫入 `part-name` 與 `part-abbreviation`
- [ ] 子名稱留空時不寫 `part-abbreviation`（或寫空值，依現有 MusicXML 慣例）
- [ ] 匯入 MusicXML 時讀回 `part-abbreviation` 作為子名稱
- [ ] 匯出再匯入後子名稱與名稱都保留
- [ ] 既有 MusicXML（沒有 `part-abbreviation`）匯入後行為不變
