# 08: 同步 CODING_STANDARDS.md 的函式名稱

**What to build:** §3 仍寫 escapeXml()，§1 仍寫 parseFiniteInput／clampFinite 的位置。改為現行名稱：escapeXmlText、escapeXmlAttr、clampFinite（位於 numeric.ts）、parseFiniteNumber。

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] CODING_STANDARDS.md §1 與 §3 的函式名稱與現行程式一致
- [x] 不改變條文的規範意義

## Answer

§1 改為 parseFiniteNumber／clampFinite（numeric.ts）；§3 改為 escapeXmlAllChars()（或文字用的 escapeXmlText()）。條文的要求未變。
