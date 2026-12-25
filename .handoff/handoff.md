# Handoff：五線譜分部、小節選取與格式匯出入

- **更新日期**：2026-12-26
- **分支**：`feat/staff-notation-beat-alignment`，最新提交見 `git log`，**尚未推送或合併**。
- **未提交**：沒有進行到一半的程式；其餘以 `git status` 為準。
- **目前進度**：規格 0003 的 ticket 01–18、規格 0004 的 ticket 01–07 全部完成；[架構檢視報告](../docs/arch/architecture-review-20261225-225114.html)的候選 1–3 與 MIDI 匯出修正已完成。
- **下一步**：待辦 E 的 01–05 建議在合併前先修；**等使用者指定再動工**。

## 待辦事項

### A. ABC、MusicXML 匯出入錯誤

2026-12-26 已全部修正（ticket 01–11）；各格式目前的匯出入情形見[格式對照表](../docs/format-support.md)。

- [x] [01](../.scratch/abc-musicxml-round-trip-fixes/issues/01-abc-staccato-and-dotted-tempo.md)：ABC 斷奏與附點速度改用標準寫法。
- [x] [02](../.scratch/abc-musicxml-round-trip-fixes/issues/02-abc-whole-measure-rest-import.md)：ABC 的 `Z` 與 `X` 休止正確匯入。
- [x] [03](../.scratch/abc-musicxml-round-trip-fixes/issues/03-abc-double-bar-before-repeat.md)：ABC 雙小節線後接左反覆時保留雙小節線。
- [x] [04](../.scratch/abc-musicxml-round-trip-fixes/issues/04-abc-second-verse-only-lyrics.md)：ABC 只有第 2 段歌詞時保留段號。
- [x] [05](../.scratch/abc-musicxml-round-trip-fixes/issues/05-abc-accidentals-across-octaves.md)：ABC 同小節不同八度補上升降或還原記號。
- [x] [06](../.scratch/abc-musicxml-round-trip-fixes/issues/06-abc-grace-chords.md)：ABC 倚音和弦匯出再匯回仍是和弦。
- [x] [07](../.scratch/abc-musicxml-round-trip-fixes/issues/07-musicxml-cross-measure-ties.md)：MusicXML 跨小節的連結線補上結束標記。
- [x] [08](../.scratch/abc-musicxml-round-trip-fixes/issues/08-musicxml-nested-slur-numbers.md)：MusicXML 巢狀圓滑線使用不同編號。
- [x] [09](../.scratch/abc-musicxml-round-trip-fixes/issues/09-musicxml-volta-endings.md)：MusicXML 跳房補上結束標記。
- [x] [10](../.scratch/abc-musicxml-round-trip-fixes/issues/10-abc-parts-with-different-line-counts.md)：ABC 各分部行數不同時音符不跑到別的分部。
- [x] [11](../.scratch/abc-musicxml-round-trip-fixes/issues/11-abc-whole-rest-after-meter-change.md)：ABC 換拍號後的整小節休止長度正確。

未列入的項目：ABC 歌詞延長線 `_` 與休止符上的歌詞，匯回後會消失。另外，第一分部以 `Z2` 以上休止時，只寫在其他分部的拍號、調號變更也會遺失（外來 ABC 才會遇到）。

### B. 架構檢視的候選

來源是[架構檢視報告](../docs/arch/architecture-review-20261225-225114.html)，共 6 個候選，前三個已完成，其餘依需要。

- [x] 候選 1：每個分部的小節都對齊全曲小節骨架（`2d9eeb0`）。修正 ABC、MusicXML 的數小節休止在編輯後音符錯位，以及合併小節數不同的分部；定案做法見報告的「實作結果」。
- [x] 候選 1 討論時發現的 MIDI 匯出錯誤：漏掉和弦、連結線重複發音（`d9c5b5e`）。
- [x] 候選 3：全曲小節骨架只用一種方式增刪，集中在 `skeleton-edit.ts`。修正曲尾增刪小節與合併分部時終止線留在中間或消失、刪除小節弄丟速度與換頁；規則見規格 0004 第 6.3 節。
- [x] 候選 2：數小節休止的規則集中到 `multi-rest.ts`。休止在拍號、反覆等標記處斷開（只影響顯示與匯出），並修正方向鍵、播放游標、曲尾終止線與 ABC 匯出；改拍號、調號會延續到下一個變更處，並重填整小節休止。
- [ ] 候選 4：收攏總譜與分譜各自的版面設定。
- [ ] 候選 5：分譜改走總譜的排版流程。
- [ ] 候選 6：右鍵選單動作只宣告一次。

### C. 其他

- [ ] 在瀏覽器確認合併不同長度分部時的說明文字，以及合併後按 `Ctrl+Z` 還原。
- [ ] 總譜的「取消手動換頁」只作用在點選的分部。
- [ ] `pnpm run check` 的 600 dpi 輸出測試在這台電腦可能逾時。
- [ ] 文件過時：ADR-0006 仍寫「尚未實作」；ADR-0002、0003 仍提到已移除的「五線譜檢視」；`設計規格.md` 的速度範例寫 `"beat": "quarter"`，程式用的是 `"4"`。

### D. 跳房、歌詞、播放與譜面的小問題

做待辦 A 時發現的原有問題，2026-12-26 除 02（依程式判讀）與 06、07（依程式確認）外都已實測重現。建議先做 01，因為播放順序是錯的；驗收條件以 ticket 為準。

- [x] [01](../.scratch/volta-lyric-and-display-fixes/issues/01-playback-multi-measure-volta.md)：播放時多小節跳房的順序正確。
- [x] [02](../.scratch/volta-lyric-and-display-fixes/issues/02-encore-pdf-multi-measure-volta.md)：Encore PDF 的多小節跳房只算一個（等 01 完成）。
- [x] [03](../.scratch/volta-lyric-and-display-fixes/issues/03-musicxml-volta-number-and-rest.md)：MusicXML 跳房編號與休止中的結束位置。
- [x] [04](../.scratch/volta-lyric-and-display-fixes/issues/04-abc-lyric-text-and-verses.md)：ABC 歌詞的特殊文字與段號。
- [x] [05](../.scratch/volta-lyric-and-display-fixes/issues/05-playback-tie-across-empty-measure.md)：播放時連結線不跨過空小節。
- [x] [06](../.scratch/volta-lyric-and-display-fixes/issues/06-staff-grace-chords.md)：五線譜畫出整個倚音和弦。
- [x] [07](../.scratch/volta-lyric-and-display-fixes/issues/07-show-tempo-changes.md)：譜面顯示曲中的速度變更。

### E. 整個分支檢查發現的問題

2026-12-26 以 `main` 為基準檢查整個分支（到 `8969feb`）的結果；重現情形與驗收條件以 ticket 為準。

**合併到 `main` 前建議先修：**

- [ ] [01](../.scratch/branch-review-fixes/issues/01-untrusted-project-values.md)：專案檔的內容不會變成網頁標籤。
- [ ] [02](../.scratch/branch-review-fixes/issues/02-score-edit-covered-rests.md)：在總譜的數小節休止上編輯看得到結果。
- [ ] [03](../.scratch/branch-review-fixes/issues/03-minimum-spacing-across-voices.md)：寬度很窄時不同時刻的音仍前後分開。
- [ ] [04](../.scratch/branch-review-fixes/issues/04-abc-multi-voice-key-change.md)：多聲部樂譜在 ABC 行首換調後可以匯回。
- [ ] [05](../.scratch/branch-review-fixes/issues/05-musicxml-staff-gaps.md)：MusicXML 兩行譜表的音符留在原本的拍點。

**其他錯誤**（10 開始前要由使用者確認行為）：

- [ ] [06](../.scratch/branch-review-fixes/issues/06-encore-pdf-section-title-measure.md)：Encore PDF 的段落標題放在正確的小節。
- [ ] [07](../.scratch/branch-review-fixes/issues/07-staff-chord-second-alignment.md)：符桿朝下的和弦對齊拍點。
- [ ] [08](../.scratch/branch-review-fixes/issues/08-paste-adjacent-tuplets.md)：以音符貼上時相鄰的三連音維持各自一組。
- [ ] [09](../.scratch/branch-review-fixes/issues/09-grand-staff-width-on-delete.md)：刪除大譜表休止的第一小節時保留寬度。
- [ ] [10](../.scratch/branch-review-fixes/issues/10-delete-fixed-key-start.md)：刪除固定調起點的小節後固定調仍在。

**整理與文件**（11 即待辦 B 的候選 5；15 要先討論切法，可與候選 6 一起；16 即待辦 C 的文件過時）：

- [ ] [11](../.scratch/branch-review-fixes/issues/11-shared-line-drawing.md)：分譜與總譜共用一行的繪製流程。
- [ ] [12](../.scratch/branch-review-fixes/issues/12-clickable-area-for-marks.md)：速度與換調標示容易點選。
- [ ] [13](../.scratch/branch-review-fixes/issues/13-deduplicate-small-helpers.md)：合併重複的小段程式並釐清命名。
- [ ] [14](../.scratch/branch-review-fixes/issues/14-shared-mark-sizes-and-arc-kind.md)：記號尺寸與連結線種類只定義一次。
- [ ] [15](../.scratch/branch-review-fixes/issues/15-split-workspace.md)：拆分編輯器狀態管理。
- [ ] [16](../.scratch/branch-review-fixes/issues/16-outdated-documents.md)：更新過時的文件。

## 1. 先讀這些

| 文件 | 用途 |
| --- | --- |
| [AGENTS.md](../AGENTS.md)、[GLOSSARY.md](../GLOSSARY.md)、[CODING_STANDARDS.md](../CODING_STANDARDS.md) | 專案規則、命名與排版不變量 |
| [格式對照表](../docs/format-support.md) | 專案檔、ABC、MusicXML 各能存什麼；做待辦 A 前必讀 |
| [架構檢視報告](../docs/arch/architecture-review-20261225-225114.html) | 做待辦 B 前必讀 |
| [規格 0003](../docs/specs/0003-spacing-optimization-plan.md)、[規格 0004](../docs/specs/0004-measure-selection-and-line-breaks.md) | 拍點間距與五線譜；小節選取、複製貼上與換行 |
| [ADR-0006](../docs/adr/0006-abcjs-layout-with-own-beat-positions.md) | 為何用 abcjs 內部模組、x 由本專案計算 |

各項變更的細節見提交訊息：`git log main..HEAD`。

## 2. 已定案的決定

- 專案**尚未發佈**，不需要相容舊存檔。
- 分部的第 n 筆小節就是第 n 小節；數小節休止蓋住的小節也保存，並填整小節休止。
- ABC 匯出的數小節休止**維持 `Z3`**，不分解成逐小節休止。
- 手動「後方插入小節」與貼到曲尾補的小節是空白，會標紅提醒；合併分部補的小節是整小節休止。
- 拍號、調號延續到下一個原有的變更之前；數小節休止的斷開只在顯示與匯出時計算，不改存檔。
- 和弦名稱不影響間距，可拖動、靠左對齊音符、保留連續空白。
- 內建範例會隨網站公開，使用者已同意。

## 3. 待辦會碰到的程式

| 檔案 | 職責 |
| --- | --- |
| [abc.ts](../editor/src/abc.ts)、[abc-import.ts](../editor/src/abc-import.ts) | ABC 匯出；經 abcjs 解析後匯入 |
| [musicxml.ts](../editor/src/musicxml.ts) | MusicXML 匯出與匯入 |
| [project-builder.ts](../editor/src/project-builder.ts) | 所有匯入格式都經過的 `buildJianpuProject`，在此對齊小節並整理圓滑線編號 |
| [skeleton-align.ts](../editor/src/skeleton-align.ts) | 對齊全曲小節骨架、填補數小節休止、改拍號後重填休止 |
| [multi-rest.ts](../editor/src/multi-rest.ts) | 數小節休止蓋住哪些小節，以及分譜要顯示成哪些欄（`measureColumns`） |
| [skeleton-edit.ts](../editor/src/skeleton-edit.ts) | 全曲小節骨架的增刪：插入、刪除、曲尾補小節，並重編以小節號記錄的資料 |
| [editor.ts](../editor/src/editor.ts) | 其他編輯指令 |
| [measure-clipboard.ts](../editor/src/measure-clipboard.ts)、[multipart.ts](../editor/src/multipart.ts) | 小節的複製貼上、合併分部；補小節與延長全曲都呼叫 `skeleton-edit.ts` |

## 4. abcjs 注意事項

- 必須先呼叫 `setStemHeight`，否則三連音與高度會是 `NaN`。
- 第五線剛好在 y = 0 時，abcjs 的 `topLine` 會誤為第四線，因此由 `bottomLine` 反推。
- 行首的 `[K:]`、`[M:]` 會併入譜號，量測小節時要在前面放一個空小節。
- 小節線用看不見的 `[|]`，實際線條由本專案繪製，才能點選。
- 占滿整小節的休止符（4/4 以內）一律輸出 `z8`，中途換拍號時才會顯示全休止符。
- 大譜表的大括號要自行設定 `x`，否則路徑含 `NaN`。
- `export-mupdf.ts` 不讀取 `viewBox`，頁面座標要從 0 開始；`<g transform>` 的平移與縮放可正常輸出。

## 5. 驗證方式

待辦 D 完成時（2026-12-26）的結果：前端 639 項測試、型別、lint、建置與瀏覽器 E2E 通過。

- **pre-commit**（`.githooks/pre-commit`）只對提交的 TypeScript／Python 檔做格式、lint 與型別檢查，**不跑測試**；提交前要自己跑測試，也不要略過 hook。
- **測試逾時**：同時跑全部測試時，`encore-pdf`、`export-mupdf`（600 dpi）等可能因負載逾時。失敗時先單獨重跑該檔案，再判斷是不是真的錯誤。
- **E2E**：讀取 `dist/`，改動 `editor/` 後先建置，再跑 `pnpm run test:e2e`。
- **改動匯出入**：把樂譜匯出再匯回比對，並用「測試三」（數小節休止）、「測試四」（和弦與連結線）試編輯。
- **改動排版**：先複製一份 `editor/src` 到暫存區，比對新舊版的 `renderPartPagesSvg` 與 `renderScorePagesSvg`；比對腳本未納入 repo。`editor/src/__baselines__/` 只在刻意改變版面時更新。
- **lint 範圍**：用 `pnpm run lint`。直接執行 `eslint .` 會掃到 `.claude/worktrees/` 的副本而報錯。

## 6. 其他已知狀況

- 小星星人聲第 10、24 小節各少一拍，原檔就是如此。
- 首次啟用 GitHub Pages，須在 Settings → Pages 將 Source 設為 GitHub Actions。若 [ci.yml](../.github/workflows/ci.yml) 回報 `pnpm/action-setup` 缺少版本，可比照 [deploy.yml](../.github/workflows/deploy.yml) 補上。

## 7. 與使用者合作的慣例

- 對話、文件、註解與提交訊息都用繁體中文，說明盡量白話。
- 一次做一件事；做完回報但**不自行提交**，使用者說「commit」才提交。不相關的變更分開提交。
- 使用 ticket 時，完成後把 `Status` 改為 `done` 並勾選驗收條件；完成待辦事項時也勾選上方清單。
- 介面或格式有變動時，同步更新[使用說明.md](../使用說明.md)、[設計規格.md](../設計規格.md)與[格式對照表](../docs/format-support.md)。
- 發現範圍外的問題先告知，由使用者決定是否處理。
- 使用者要求討論設計時，先提問並附建議，確認後才動工。

## 8. 建議使用的 skills

- `tdd`：待辦 A 每一項都適合先寫「匯出再匯回」的失敗測試。
- `grilling`、`codebase-design`：動工前和使用者確認候選 4–6 的設計。
- `domain-modeling`：新增詞彙或 ADR 時使用。
- `diagnosing-bugs`：排版或 E2E 出現不易重現的問題時使用。
- `mp-code-review`：合併到 `main` 前，檢查整個分支。
