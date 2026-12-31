# 10: 修正 escapeXmlAttr／escapeXmlText 的用途命名（重構）

**What to build:** escapeXmlAttr 被用在元素文字內容，escapeXmlText 卻用在屬性。函式名與用途相反，容易誤用。調整命名或用途，使名稱與用途相符。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] 每個呼叫點的函式名稱與它插入的位置（屬性或文字）相符
- [x] 輸出位元不變（baseline 測試通過）

## Answer

escapeXmlAttr 改名為 escapeXmlAllChars。它跳脫全部五個特殊字元，文字內容與引號屬性都可用，因此名稱不再暗示只能用於屬性。escapeXmlText（xml.ts）不跳脫單引號，原本就只用於文字或雙引號屬性，維持不變。
