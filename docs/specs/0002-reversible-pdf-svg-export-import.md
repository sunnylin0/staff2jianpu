# 可逆輸出圖檔（PDF / SVG / ZIP）雙向匯出與匯入規格

> 狀態：已定案（對應 [ADR-0004](../adr/0004-embedded-project-in-pdf-and-svg.md)）

## 目標

讓簡譜編輯器匯出的 `.pdf`、`.svg`（含一般文字 SVG 與「文字轉為路徑外框」SVG）以及多頁／多分部打包 `.zip`，可以透過「開啟樂譜／專案」、視窗拖放與「＋從檔案匯入分部」100% 無損還原為本專案曲譜。

## 設計細節

1. **切片範圍（所見即所得）**：
   - `scope = 'current'`：僅保留 `global`、該分部 `parts[currentPartIdx]`，以及屬於該分部或 `anchor === 'page'` 的 `texts`、`styles`、`layout`、`meta`。
   - `scope = 'score'`：僅保留 `showInScore !== false` 的分部及對應 `texts`。
   - `scope = 'all'`：為每個分部產生各自切片專案並寫入各別 PDF／SVG，全體打包為 `.zip` 時即可完整還原。
2. **UI 開關**：
   - 輸出圖檔面板提供預設勾選的 `#export-embed-project-chk`（`embedProject: boolean`，預設 `true`）；取消勾選時產出純圖檔，不寫入內嵌專案資料。
3. **載體規格**：
   - **PDF**：於 `mupdf` WASM（`export-mupdf.ts`）與 PyMuPDF（`staff2jianpu/export.py`）使用標準 PDF Embedded File，附件檔名固定為 `project.jianpu.json`（MIME `application/json`），內容為 UTF-8 JSON。
   - **SVG**（一般 SVG 與 `svgOutline: true` 外框 SVG 皆同）：於根 `<svg>` 內插入 `<metadata><jianpu:project xmlns:jianpu="https://staff2jianpu.local/ns" encoding="deflate+base64" version="1">...</jianpu:project></metadata>`，內容為 UTF-8 JSON 經 `zlib` 壓縮後之 Base64 字串。
4. **匯入與合併行為**：
   - **`.svg`**：解析 XML `<metadata>` 內的 `<jianpu:project>` 並解壓驗證為 `JianpuProject`；若無該中繼資料，明確拋錯提示「此 SVG 未包含本專案曲譜資料，無法匯入」。
   - **`.pdf`**：先檢查 PDF 是否存在 `project.jianpu.json` 內嵌附件；若存在且驗證通過則直接無損載入，否則自動回退現有 Encore PDF 解析流程（`encore-pdf-mupdf.ts`）。
   - **`.zip`**：解壓後依序掃描所有 `.svg` 與 `.pdf` 條目，取出內嵌 `JianpuProject`；同分部（同 `part.id`）跨多頁自動去重，多份不同分部若 `global.measures` 骨架相容（小節數、每小節拍號與調號一致）則自動合併為多分部專案；若骨架不相容則採首個有效專案並於狀態列／提示列舉略過項目；若 `.zip` 中完全找不到可還原資料則明確報錯。
   - **雙匯入入口**：「開啟樂譜／專案」／拖放載入整首曲譜；「＋從檔案匯入分部」支援將自產 PDF／SVG／ZIP 內的各分部送入 `multipart.ts` 進行骨架差異比對與合併。
5. **範圍外項目**：
   - 舊版 CLI `轉簡譜.py` 透過 `render.py` 直出之簡譜 PDF 不在此規格範圍內（CLI 仍使用 `--json` 產出 `.jianpu.json`）。
