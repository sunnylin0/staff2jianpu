# 09: 抽出 svgText 小函式，收斂重複的 text 模板（重構）

**What to build:** jianpu-primitives.ts 與 jianpu-system.ts 有約 40 處相同形狀的 <text> 模板，font-family 插值也重複。抽出一個共用函式。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 重複的 <text> 模板改用同一函式（部分：單行模板 21 處改用 svgText；多行或含 tspan 的模板未改）
- [x] SVG 基準檔與輸出不變（jianpu-baseline、jianpu-staff-baseline 測試通過）

## Answer

selection-codec.ts 新增 svgText(attrs, content)，與 escapeXmlAllChars 同處。剩餘約 20 處多行或含 tspan 的 <text> 模板未改，票維持 ready-for-agent 以便之後收斂。
