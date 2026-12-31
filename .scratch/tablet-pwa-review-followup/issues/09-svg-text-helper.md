# 09: 抽出 svgText 小函式，收斂重複的 text 模板（重構）

**What to build:** jianpu-primitives.ts 與 jianpu-system.ts 有約 40 處相同形狀的 <text> 模板，font-family 插值也重複。抽出一個共用函式。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 重複的 <text> 模板改用同一函式
- [ ] SVG 基準檔與輸出不變（測試通過即為證明）
