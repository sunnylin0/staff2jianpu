# 10: 修正 escapeXmlAttr／escapeXmlText 的用途命名（重構）

**What to build:** escapeXmlAttr 被用在元素文字內容，escapeXmlText 卻用在屬性。函式名與用途相反，容易誤用。調整命名或用途，使名稱與用途相符。

**Blocked by:** None (can start immediately)

**Status:** ready-for-human

- [ ] 每個呼叫點的函式名稱與它插入的位置（屬性或文字）相符
- [x] 輸出位元不變（baseline 測試通過）


## Answer

改名 escapeXmlAttr → escapeXmlAllChars，輸出不變（baseline 測試通過）。尚未完全達成：文字內容的呼叫點改用中性名稱 escapeXmlAllChars，名稱不再表明插入位置，與票的「名稱與位置相符」字面不同；這是為了保持輸出位元不變而選擇的方案。若要名稱完全對應位置，需要拆成兩個函式，並接受部分 MusicXML 或 SVG 輸出改變，須由你決定。票標為 ready-for-human。
