# Coding Standards（審查基準）

> 本文件供 **Review Agent**（`/code-review`）檢查風格與設計不變量；語法、型別、縮排等機械檢查交由 `pre-commit`、`ruff`、`mypy`、`eslint` 與 `prettier` 把關，不在此重複。

## 1. 資料主權與狀態分離
- **原譜資料與編輯覆寫分離**：切換或取消使用者設定（如 `manualBreak`）時，不可覆寫原譜解析標記（如 `sysBreak`）。
- **派生樣式比例連動**：`accidental`、`chord`、`staff`、`articulation` 預設依比例跟隨 `note.size`；僅在使用者明確修改該類 `size` 時脫鉤（改顏色／字型／粗斜體須維持 `keepLinkedSize`）。
- **數值 `0` 保留與有限檢查**：表單與版面數值一律透過 `parseFiniteNumber`／`clampFinite`（位於 `numeric.ts`）解析，禁止以 `val || default` 導致 `0` 被靜默覆寫或讓 `NaN` 寫入 JSON。

## 2. 簡譜排版（彈簧與剛體模型）
- **實算字寬與短缺差額**：前置（臨時升降／還原記號、倚音）、後置（附點）與置中（歌詞）的水平剛體保留寬度須由字型大小與字元比例實算（如 `ACCIDENTAL_WIDTH_RATIO`、`estimateTextWidth`），僅在實際可能重疊時補齊短缺差額，避免寬鬆小節出現多餘留白。
- **跨聲部／多頁協調**：計算 `auto` 換行寬度時須將前置與歌詞剛體納入小節權重；手動換行／換頁與右鍵選單邏輯必須與目前 `lineBreakMode` 一致。
- **控制函式規模**：新增繪圖邏輯時拆為職責單一的小型輔助函式，避免把渲染細項繼續堆入 `renderPartPagesSvg()` 或 `renderScorePagesSvg()` 主迴圈。
- **繁體中文函式標頭**：新增或重點函式的標頭註解（docstring／JSDoc）可使用繁體中文簡潔說明職責與不變量。

## 3. 安全性與 DOM／HTTP 邊界
- **SVG 字串淨化**：所有外部或使用者樣式欄位插入 SVG 屬性前須通過 `escapeXmlAllChars()`（或用於文字與雙引號屬性的 `escapeXmlText()`）與 `sanitizeColor()`，不得未跳脫直接內插顏色或字型。
- **互動命中區與 DOM 屬性不變量**：可右鍵或點選的 SVG 群組（如 `<g class="measure-group">`）須內含透明 `<rect>`，避免滑鼠點在小節空白處無法觸發事件；單分部渲染的 `<g class="measure-group" data-measure-no="..."><rect ...>` 屬性順序受 `jianpu.test.ts` 正則匹配約束，總譜模式則透過外層 `<g class="score-part-row" data-part-idx="...">` 傳遞分部索引。分譜（含大譜表）同樣輸出 `score-part-row` 與 `score-system` 外層群組，供列首小節線拖動行距時的預覽與命中，群組沒有 transform，不影響版面。
- **磁碟寫入保護**：`server.py` 寫入 API 須通過 `_safe_under()`、拒絕 `_SKIP_DIRS`、驗證 `format == 'jianpu-project'`，並在 JSON 回應附帶 `Cache-Control: no-store`。
