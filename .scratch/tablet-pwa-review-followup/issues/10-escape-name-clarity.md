# 10: 修正 escapeXmlAttr／escapeXmlText 的用途命名（重構）

**What to build:** escapeXmlAttr 被用在元素文字內容，escapeXmlText 卻用在屬性。函式名與用途相反，容易誤用。調整命名或用途，使名稱與用途相符。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 每個呼叫點的函式名稱與它插入的位置（屬性或文字）相符
- [ ] 輸出位元不變
