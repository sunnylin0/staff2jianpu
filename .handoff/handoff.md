# Handoff：五線譜分部、小節選取與格式匯出入

- **更新日期**：2026-12-29
- **分支**：目前在 `main`，`main` 已快轉合併 `feat/score-rows-part-names`（最新提交 `4255631`）。功能分支已刪除。**沒有遠端，尚未推送任何分支**。最新提交見 `git log`。
- **未提交**：無。2026-12-28 的票檔與測試、2026-12-29 的 spacing 防護均已提交。
- **目前進度**：規格 0003 的 ticket 01–18、規格 0004 的 ticket 01–07 全部完成；架構檢視候選 1、2、3、5、6 完成，候選 4 只剩換行優先順序未收攏；待辦 A、D、E 已完成。調性票 01–05、歌詞行票 01–07、分譜行距票 00–03 已於 2026-12-28 依程式與測試更新狀態（見第 9 節）。
- **下一步**：由使用者決定是否推送；其餘為待辦 B 的候選 4 未完成部分、待辦 C，以及第 9 節列出的瀏覽器實測與未處理的發現。

## 未完成項目總表

下表彙整所有尚未完成的項目；各項的細節見對應的待辦段落。

### 待辦與架構

- [ ] 候選 4（前一輪報告）：換行優先順序仍分散在 `abc.ts` 的 `abcLineStarts` 與 `jianpu.ts`，未收攏（見待辦 B）。
- [ ] 候選 3（後一輪報告 20261226）：`openProject`、`importLocalScoreFile`、`openSampleScore` 仍用 `loadSeq`，`importFileAsNewPart` 用 `getCurrentProject() !== targetProj`，兩種過期防護未統一（LoadGate 未做）。
- [ ] 候選 4（後一輪報告 20261226）：`locateGraceChords`、`locateVoices` 仍依賴 abcjs 位置，留在 `abc-import.ts`；完整分層未做。
- [ ] 候選 2（後一輪報告 20261226）刻意保留的直接存取：`line-starts.ts` 的 `extendLineStarts`、`score-import.ts` 的正規化、`styles.ts` 的 `replaceLayout`、`jianpu.ts` 的唯讀渲染。
- [ ] 執行期循環：`multi-rest.ts`、`project-builder.ts`、`skeleton-align.ts`；`embedded-project.ts`、`score-import.ts`（見 `docs/architecture.md` 第 7 節）。
- [ ] 反向依賴：`elements/staff-abc.ts` → `abc.ts`；`measure-widths.ts` → `elements/spacing.ts`；`abc-text.ts` → `abc.ts`（`separateVoiceField`）。
- [ ] 待辦 C 的三項（見下方）。

### 待辦 C（其他）

- [ ] 在瀏覽器確認合併不同長度分部時的說明文字，以及合併後按 `Ctrl+Z` 還原。
- [ ] 總譜的「取消手動換頁」只作用在點選的分部。
- [ ] `pnpm run check` 的 600 dpi 輸出測試在這台電腦可能逾時。

### 驗證待補

- [ ] `5868c38`（ABC 換行）尚未 codereview，也未在 abcjs 實際渲染匯出的 ABC 檔確認。
- [ ] `b7c9598`（ABC 文字前處理）尚未 codereview。
- [x] `tests/test_encore_parity.py`：2026-12-28 重跑，1 項通過（先前的失敗已不存在）。
- [ ] 第 9 節的瀏覽器實測與未測項目。

### 已知而未處理（不列入待辦，記錄在各段）

- A：ABC 歌詞延長線 `_` 與休止符上的歌詞匯回後會消失；第一分部以 `Z2` 以上休止時，只寫在其他分部的拍號、調號變更會遺失；同分部兩個聲部的升降記號不互補還原；歌詞特殊字元匯出成 `\uXXXX`。
- D：最後一個跳房後面又有右反覆時，播放多跳一次；很多小節固定在同一行又每小節變速時，速度標示可能相疊；多小節跳房的 PDF 匯入沒有真實樂譜可測。
- E：相鄰兩小節各有一組同編號的三個八分音符六連音時，複製後會被當成同一組。

## 待辦事項

### A. ABC、MusicXML 匯出入錯誤（已完成）

ticket 01–11 見 `.scratch/abc-musicxml-round-trip-fixes/issues/`，各格式目前的匯出入情形見[格式對照表](../docs/format-support.md)。

已知而未處理：

- ABC 歌詞延長線 `_` 與休止符上的歌詞，匯回後會消失。
- 第一分部以 `Z2` 以上休止時，只寫在其他分部的拍號、調號變更會遺失（外來 ABC 才會遇到）。
- 同分部兩個聲部的升降記號分開計算，匯出 ABC 時彼此不補還原記號。
- 歌詞的特殊字元匯出成 `\uXXXX`，不支援的軟體會直接顯示代碼。

### B. 架構檢視的候選

來源是[架構檢視報告](../docs/arch/architecture-review-20261225-225114.html)，共 6 個候選，候選 4 只剩換行優先順序未收攏，依需要再做。

- [x] 候選 1：每個分部的小節都對齊全曲小節骨架（`2d9eeb0`）。修正 ABC、MusicXML 的數小節休止在編輯後音符錯位，以及合併小節數不同的分部；定案做法見報告的「實作結果」。
- [x] 候選 1 討論時發現的 MIDI 匯出錯誤：漏掉和弦、連結線重複發音（`d9c5b5e`）。
- [x] 候選 3：全曲小節骨架只用一種方式增刪，集中在 `skeleton-edit.ts`。修正曲尾增刪小節與合併分部時終止線留在中間或消失、刪除小節弄丟速度與換頁；規則見規格 0004 第 6.3 節。
- [x] 候選 2：數小節休止的規則集中到 `multi-rest.ts`。休止在拍號、反覆等標記處斷開（只影響顯示與匯出），並修正方向鍵、播放游標、曲尾終止線與 ABC 匯出；改拍號、調號會延續到下一個變更處，並重填整小節休止。
- [x] 候選 4：收攏總譜與分譜各自的版面設定（`0787f6c`，歸屬規則已集中到 `measure-layout-scope.ts`）。未完成：報告建議的「換行優先順序」仍分散在 `abc.ts` 的 `abcLineStarts` 與 `jianpu.ts`，未收進同一處。
  - 對照：後一輪報告（20261226）的候選 2 即此項；後一輪的候選 1、3、4 另見[架構檢視報告](../docs/arch/architecture-review-20261226-205328.html)。
- [x] 候選 5：分譜改走總譜的排版流程（待辦 E 的 11）。
- [x] 候選 6：右鍵選單動作只宣告一次，與拆分 `createWorkspace` 一起完成（待辦 E 的 15）；切法見報告。

### C. 其他

- [ ] 在瀏覽器確認合併不同長度分部時的說明文字，以及合併後按 `Ctrl+Z` 還原。
- [ ] 總譜的「取消手動換頁」只作用在點選的分部。
- [ ] `pnpm run check` 的 600 dpi 輸出測試在這台電腦可能逾時。
- [x] 文件過時：ADR-0006 仍寫「尚未實作」；ADR-0002、0003 仍提到已移除的「五線譜檢視」；`設計規格.md` 的速度範例寫 `"beat": "quarter"`，程式用的是 `"4"`。

### D. 跳房、歌詞、播放與譜面的小問題（已完成）

ticket 01–07 見 `.scratch/volta-lyric-and-display-fixes/issues/`。

已知而未處理：

- 最後一個跳房後面又有右反覆時，播放會多跳一次（原有行為）。
- 手動把很多小節固定在同一行、又每小節變速時，速度標示可能相疊；自動換行沒有發現這個情形。
- 多小節跳房的 PDF 匯入是用改過括弧的《繁花》內容測試，手上沒有真正的實例。

### E. 整個分支檢查發現的問題（已完成）

2026-12-26 以 `main` 為基準檢查整個分支（到 `8969feb`）的結果；重現情形與驗收條件以 ticket 為準。

**合併到 `main` 前要先修的：**

- [x] [01](../.scratch/branch-review-fixes/issues/01-untrusted-project-values.md)：專案檔的內容不會變成網頁標籤。
- [x] [02](../.scratch/branch-review-fixes/issues/02-score-edit-covered-rests.md)：在總譜的數小節休止上編輯看得到結果。
- [x] [03](../.scratch/branch-review-fixes/issues/03-minimum-spacing-across-voices.md)：寬度很窄時不同時刻的音仍前後分開。
- [x] [04](../.scratch/branch-review-fixes/issues/04-abc-multi-voice-key-change.md)：多聲部樂譜在 ABC 行首換調後可以匯回。
- [x] [05](../.scratch/branch-review-fixes/issues/05-musicxml-staff-gaps.md)：MusicXML 兩行譜表的音符留在原本的拍點。

**其他錯誤**（10 由使用者確認：固定調交給下一小節）：

- [x] [06](../.scratch/branch-review-fixes/issues/06-encore-pdf-section-title-measure.md)：Encore PDF 的段落標題放在正確的小節。
- [x] [07](../.scratch/branch-review-fixes/issues/07-staff-chord-second-alignment.md)：符桿朝下的和弦對齊拍點。
- [x] [08](../.scratch/branch-review-fixes/issues/08-paste-adjacent-tuplets.md)：以音符貼上時相鄰的三連音維持各自一組。
- [x] [09](../.scratch/branch-review-fixes/issues/09-grand-staff-width-on-delete.md)：刪除大譜表休止的第一小節時保留寬度。
- [x] [10](../.scratch/branch-review-fixes/issues/10-delete-fixed-key-start.md)：刪除固定調起點的小節後固定調仍在。

**整理與文件**（11、15 即待辦 B 的候選 5、6；16 即待辦 C 的文件過時）：

- [x] [11](../.scratch/branch-review-fixes/issues/11-shared-line-drawing.md)：分譜與總譜共用一行的繪製流程。
- [x] [12](../.scratch/branch-review-fixes/issues/12-clickable-area-for-marks.md)：速度與換調標示容易點選。
- [x] [13](../.scratch/branch-review-fixes/issues/13-deduplicate-small-helpers.md)：合併重複的小段程式並釐清命名。
- [x] [14](../.scratch/branch-review-fixes/issues/14-shared-mark-sizes-and-arc-kind.md)：記號尺寸與連結線種類只定義一次。
- [x] [15](../.scratch/branch-review-fixes/issues/15-split-workspace.md)：拆分編輯器狀態管理。
- [x] [16](../.scratch/branch-review-fixes/issues/16-outdated-documents.md)：更新過時的文件。

已知而未處理：

- 相鄰兩小節各有一組「以三個八分音符寫成的六連音」且編號相同時，複製後會當成同一組；和「一組六連音跨過小節線」無法區分。

## 1. 先讀這些

| 文件 | 用途 |
| --- | --- |
| [AGENTS.md](../AGENTS.md)、[GLOSSARY.md](../GLOSSARY.md)、[CODING_STANDARDS.md](../CODING_STANDARDS.md) | 專案規則、命名與排版不變量 |
| [格式對照表](../docs/format-support.md) | 專案檔、ABC、MusicXML 各能存什麼 |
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
- 最後一個跳房不延伸到曲尾終止線，只涵蓋一小節、不封口；跳房範圍由 `volta.ts` 判斷，專案檔只記錄開始的小節。
- 速度變更標在小節左上方；每頁第一小節只標在頁首，總譜只標最上方分部。
- 內建範例會隨網站公開，使用者已同意。

## 3. 待辦會碰到的程式

| 檔案 | 職責 |
| --- | --- |
| [abc.ts](../editor/src/abc.ts)、[abc-import.ts](../editor/src/abc-import.ts) | ABC 匯出；經 abcjs 解析後匯入 |
| [musicxml.ts](../editor/src/musicxml.ts) | MusicXML 匯出與匯入 |
| [project-builder.ts](../editor/src/project-builder.ts) | 所有匯入格式都經過的 `buildJianpuProject`，在此對齊小節並整理圓滑線編號 |
| [score-import.ts](../editor/src/score-import.ts) | 讀入專案檔（含 PDF、SVG 內嵌的專案檔） |
| [volta.ts](../editor/src/volta.ts) | 跳房涵蓋哪些小節、第幾遍演奏 |
| [jianpu.ts](../editor/src/jianpu.ts)（入口）、[jianpu-layout.ts](../editor/src/jianpu-layout.ts)（版面計算）、[jianpu-primitives.ts](../editor/src/jianpu-primitives.ts)（共用繪製）、[jianpu-system.ts](../editor/src/jianpu-system.ts)（系統框架）、[spacing.ts](../editor/src/elements/spacing.ts) | 簡譜、五線譜共用的排版與繪製；拍點間距。依單向依賴：入口 → 系統框架 → 共用繪製 → 版面計算 |
| [staff-builder.ts](../editor/src/elements/staff-builder.ts) | 唯一可引用 abcjs 內部模組的檔案（lint 會檢查） |
| [encore-pdf.ts](../editor/src/encore-pdf.ts)、[parse.py](../staff2jianpu/parse.py) | 網頁版與 Python 的 Encore PDF 解析，結果要一致 |
| [skeleton-align.ts](../editor/src/skeleton-align.ts) | 對齊全曲小節骨架、填補數小節休止、改拍號後重填休止 |
| [multi-rest.ts](../editor/src/multi-rest.ts) | 數小節休止蓋住哪些小節，以及分譜要顯示成哪些欄（`measureColumns`） |
| [skeleton-edit.ts](../editor/src/skeleton-edit.ts) | 全曲小節骨架的增刪：插入、刪除、曲尾補小節，並重編以小節號記錄的資料 |
| [editor.ts](../editor/src/editor.ts) | 其他編輯指令 |
| [workspace.ts](../editor/src/workspace.ts)、`workspace-*.ts` | 編輯器狀態、復原與選取；拖動、小節操作、選單、快捷鍵、播放各一個檔案 |
| [measure-clipboard.ts](../editor/src/measure-clipboard.ts)、[multipart.ts](../editor/src/multipart.ts) | 小節的複製貼上、合併分部；補小節與延長全曲都呼叫 `skeleton-edit.ts` |

## 4. abcjs 注意事項

- 必須先呼叫 `setStemHeight`，否則三連音與高度會是 `NaN`。
- 第五線剛好在 y = 0 時，abcjs 的 `topLine` 會誤為第四線，因此由 `bottomLine` 反推。
- 行首的 `[K:]`、`[M:]` 會併入譜號，量測小節時要在前面放一個空小節。
- 小節線用看不見的 `[|]`，實際線條由本專案繪製，才能點選。
- 占滿整小節的休止符（4/4 以內）一律輸出 `z8`，中途換拍號時才會顯示全休止符。
- 倚音中的方括號會被忽略；倚音和弦由 `GraceChordEngraver` 只交最高音給 abcjs，再補上其餘的音。
- 大譜表的大括號要自行設定 `x`，否則路徑含 `NaN`。
- `export-mupdf.ts` 不讀取 `viewBox`，頁面座標要從 0 開始；`<g transform>` 的平移與縮放可正常輸出。

## 5. 驗證方式

待辦 D 完成時（2026-12-26）的結果：前端 639 項測試、型別、lint、建置與瀏覽器 E2E 通過；Python 21 項通過、1 項失敗（`tests/test_encore_parity.py`，即待辦 E 的 06，`main` 就有）。

2026-12-29（`main`，`4255631`）：`pnpm run check` 通過，前端 899 項測試、型別、lint、格式、建置全部通過。

2026-12-28：前端 `vitest run` 888 項全部通過（含新增的 6 項，見第 9 節）；`tsc --noEmit`、`pnpm run lint` 通過；`tests/test_encore_parity.py` 通過。

- **pre-commit**（`.githooks/pre-commit`）只對提交的 TypeScript／Python 檔做格式、lint 與型別檢查，**不跑測試**；提交前要自己跑測試，也不要略過 hook。
- **測試逾時**：同時跑全部測試時，`encore-pdf`、`export-mupdf`（600 dpi）等可能因負載逾時。失敗時先單獨重跑該檔案，再判斷是不是真的錯誤。
- **pytest**：這台電腦要用 `python -m pytest -q --import-mode=importlib`；直接跑 `pytest` 會因其他套件也有 `tests` 而收集失敗。約需 2 分鐘。
- **E2E**：讀取 `dist/`，改動 `editor/` 後先建置，再跑 `pnpm run test:e2e`。
- **改動匯出入**：把樂譜匯出再匯回比對，並用「測試三」（數小節休止）、「測試四」（和弦與連結線）試編輯。
- **改動排版**：先複製一份 `editor/src` 到暫存區，比對新舊版的 `renderPartPagesSvg` 與 `renderScorePagesSvg`；比對腳本未納入 repo。`editor/src/__baselines__/` 只在刻意改變版面時更新。
- **lint 範圍**：用 `pnpm run lint`。直接執行 `eslint .` 會掃到 `.claude/worktrees/` 的副本而報錯。

## 6. 其他已知狀況

- 小星星人聲第 10、24 小節各少一拍，原檔就是如此。
- 首次啟用 GitHub Pages，須在 Settings → Pages 將 Source 設為 GitHub Actions。若 [ci.yml](../.github/workflows/ci.yml) 回報 `pnpm/action-setup` 缺少版本，可比照 [deploy.yml](../.github/workflows/deploy.yml) 補上。

## 7. 與使用者合作的慣例

- 對話、文件、註解與提交訊息都用繁體中文，說明盡量白話。
- 一次做一件事；做完回報但**不自行提交**，使用者說「commit」才提交；例外是 `/implement`，流程本身包含提交，每張 ticket 一個提交。不相關的變更分開提交。
- 使用 ticket 時，完成後把 `Status` 改為 `done` 並勾選驗收條件；完成待辦事項時也勾選上方清單。
- 介面或格式有變動時，同步更新[使用說明.md](../使用說明.md)、[設計規格.md](../設計規格.md)與[格式對照表](../docs/format-support.md)。
- 發現範圍外的問題先告知，由使用者決定是否處理。
- 使用者要求討論設計時，先提問並附建議，確認後才動工。

## 8. 建議使用的 skills

- `implement`：依張號做 ticket；流程包含測試先行、檢查與提交。
- `tdd`：待辦 E 的 01–10 都適合先寫失敗測試；ticket 已附重現情形。
- `grilling`、`codebase-design`：動工前和使用者確認候選 4–6，以及待辦 E 的 10、15。
- `domain-modeling`：新增詞彙或 ADR 時使用。
- `diagnosing-bugs`：排版或 E2E 出現不易重現的問題時使用。
- `codereview`：待辦 E 的 01–05 修完後，只需檢查 `7381d6d` 之後的變更；之前的已檢查過。

## 9. 票與未完成項目（2026-12-29 合併到 `main` 後）

功能分支 `feat/score-rows-part-names` 已快轉合併到 `main` 並刪除，主要新功能的票檔在 `.scratch/`。以下是 2026-12-28 核對後的狀態，2026-12-29 補上 `jianpu.ts` 重構的結果。

**票的狀態**

| 票 | 狀態 | 尚未確認的項目 |
| --- | --- | --- |
| `tone-key` 01–05（調性清單、改 1=、升降音、右鍵選單、拖動 1=） | done | 點選打開清單、已選取標示、右鍵選單的顯示與套用，只經程式閱讀，待瀏覽器實測；02 的五線譜調號顯示；03 的 F 調例子；05 的位置實際存於 `jianpuKey.offset`，與票面「版面設定」不同 |
| `lyric-row-alignment` 01–07（歌詞行、對齊、占寬、匯出入） | done | 01 不同分部行數互不影響；06 匯出檔不含對齊資訊，兩者尚無自動測試 |
| `part-view-row-gap` 00–03（分譜行距、組內行距） | done | 無 |
| `score-rows-and-part-names` 01、02、04、07 | done（未變更） | 存檔後重新開啟、文字格 1～5 的按鈕操作，仍待瀏覽器實測 |

**2026-12-28 新增的測試**

- `editor/src/key-label-reset.test.ts`：改 1=G 後簡譜為 5 6 7 1；升降命令連續累積；升降不改 1=；以零位移重設 1= 標籤回到預設位置。
- `editor/src/lyric-offset-persist.test.ts`：歌詞拖動位移疊加在自動對齊之後；手動對齊與占寬經 JSON 往返後保留、版面不變。

**已決定（2026-12-28）**

- 多字歌詞不占寬、允許超出音符欄位並蓋到相鄰音符，是刻意設計（例如 `啦~~~~~~` 的連續延長），需要時以拖動微調，不是缺陷。
- `eef7312` 造成的既有譜面排版變化（如測試譜第一小節寬度 91.6→75.7）為刻意改動。專案尚未發佈，不需保留舊存檔的排版。票 `lyric-row-alignment/01` 已改寫對應文字。

**其餘待補（未寫測試）**

- 票 `lyric-row-alignment` 01 的不同分部區塊高度互不影響；06 的匯出檔不含對齊資訊。
- 票 `insert-mode`／`extra-behaviors/05` 的插入附點沿用尚無測試。
- 票 `tone-key` 03 的 1=F 簡譜數字（`D E F# G` 在 1=F 為 `6 7 #1 2`）尚無自動測試。

**已決定（2026-12-28 第二輪）**

- `tone-key/03`：原「F 調中 G 升半音」改為「G 調中 `D E F# G` 升半音」，簡譜 `#5 #6 1 #1` 為 1=G 的數字。
- `tone-key/05`：1= 位置維持存在該段的 `jianpuKey[i].offset`，票面文字已改為此做法。
- 超出票面的五項功能保留並補票，新增 `.scratch/extra-behaviors/issues/01–05`（Enter 換行、改模式清行首、↑/↓ 切組、總譜分部名稱字級、插入沿用附點）。

**`jianpu.ts` 重構（2026-12-29 完成，純搬移，baseline 逐字不變）**

- 票 00 五線譜與大譜表基準（`344710c`，新測試 `jianpu-staff-baseline.test.ts`）。
- 票 01 版面計算 `jianpu-layout.ts`（`3225b9a`）；`SlotTrackerState` 依決定移入。
- 票 02 共用繪製 `jianpu-primitives.ts`（`9b98bb8`）；`RowTop`、`createRowTop`、`finishRowTop`、`RenderOptions` 依決定移入。
- 票 03 系統框架 `jianpu-system.ts`（`ebbd8fe`）；`DEFAULT_PAGE_TEXT_X/Y` 依決定移到版面計算，入口重新匯出。
- 票 04 依賴方向防護測試 `jianpu-dependency-direction.test.ts`（`4883204`）。
- 票 05 統一判斷為 `scoreView`（`ec2909c`）；`labelSize` 只作為字級。新測試 `jianpu-view-flag.test.ts`。
- 票 06 分譜大譜表括號與左側欄位無重疊，不修正（`c87a998`）。

**未處理的發現**

- `jianpu-system.ts` 的註解寫「只有總譜加群組」，但程式對分譜也輸出 `score-system` 群組。需另開票並更新分譜基準。
- 總譜分部名稱欄寬上限 72，名稱約 7 個漢字以上可能延伸到括號（依字寬估算，未在瀏覽器驗證）。需另開票。
- `cross-voice-spacing.test.ts` 在完整執行時偶爾逾時（7.7 秒），單獨執行約 0.15 秒，判定為負載造成，不是程式邏輯問題。
- `elements/spacing.ts` 的 `layoutBeats` 倍增搜尋加上上限 60 次（`4255631`），避免寬度為 `Infinity` 或權重全為 0 時無限迴圈；有測試。

**2026-12-29 其他**

- `main` 上 E2E `smoke-browser.mjs` 4c 的檢查寫死 45px／335px 寬度，樣式面板改版後容易失敗，未驗證。
- ADR 0007（固定 `1=` 的段落五線譜調號跟隨簡譜調性）已在程式實作（`createStaffContent` 使用有效調號）。
