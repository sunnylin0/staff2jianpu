# 0003. Encore 原生 `.enc` 直接於瀏覽器端解析並與 Encore PDF 雙軌共存

> Status: accepted（現況補充：Encore PDF 已於前端透過 `editor/src/encore-pdf.ts`／`encore-pdf-mupdf.ts` 在 Web Worker 內完成瀏覽器端原生解析；Python 端 `staff2jianpu/parse.py` 與 `project.py` 繼續保留供 `轉簡譜.py` CLI 與跨語言對齊測試基準 `tests/test_encore_parity.py` 使用）

Encore 原生 `.enc` 檔直接於瀏覽器端以 TypeScript 解析為 **專案檔**，而 Encore PDF 第一階段仍維持由本機 Python 解析；`.enc` 匯入保留多 **聲部**、顫音與 **倚音**，並依 **全曲小節骨架** 自動補齊 **隱藏譜表** 休止。

## Considered Options

- **僅在 Python 實作 `.enc` 解析，或棄用 Encore PDF 改全走 `.enc`**：實務常只取得 Encore 轉出的 PDF 而無 `.enc` 檔，故 PDF 路徑不可廢除；且 `.enc` 僅 40–100 KB 純二進位結構，不依賴 `pdf.js` 或 PyMuPDF，放在瀏覽器端可一次到位、免去第 2 階段重寫。

## Consequences

- 匯入管道採高保真雙軌：取得 `.enc` 時直接拖入網頁無損解析（含 `0x60` 歌詞、`0x50` 弧線、多聲部與隱藏譜表）；僅有 PDF 時仍走 Python 路徑，並以 `Encore5` 反組譯確認的符號表持續補強。
- `.enc` 若包含第 1 階段簡譜尚不支援編輯的次要聲部，仍須依 **原譜音高** 完整保留於 `part.measures[].voices[]`，並於簡譜分層呈現、於 **五線譜檢視**（已移除，現在由分部的五線譜記譜方式顯示）與 MusicXML 匯出時維持完整。
