# 09: 抽出 svgText 小函式，收斂重複的 text 模板（重構）

**What to build:** jianpu-primitives.ts 與 jianpu-system.ts 有約 40 處相同形狀的 <text> 模板，font-family 插值也重複。抽出一個共用函式。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 重複的 <text> 模板改用同一函式（部分：21 處單行模板已改用 svgText；未改：jianpu-primitives.ts 7 處、jianpu-system.ts 2 處單行模板，以及多行或含 tspan 的模板）
- [x] SVG 基準檔與輸出不變（jianpu-baseline、jianpu-staff-baseline 測試通過）


## Answer

selection-codec.ts 新增 svgText(attrs, content)，與 escapeXmlAllChars 同處。已改 21 處單行模板。更正：先前 commit 訊息寫「剩餘皆為多行或含 tspan」不正確，實際仍有 9 處單行模板未改（primitives 第 303、309、314、465、767、773、1253 行；system 第 206、270 行），另有多行與 tspan 模板。font-family 插值尚未抽出。票維持 ready-for-agent。
