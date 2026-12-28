# 架構圖

> 產生依據：分支 `feat/staff-notation-beat-alignment`（截至 `b7c9598`），以 CodeGraph 索引與 `editor/src` 的 `import` 語句交叉核對。
> 只列執行期（runtime）的相依；`import type` 只用於型別，不會形成執行期循環，因此不畫出。
> 虛線表示動態載入（`import()`）或 Web Worker；圖中以模組群組表示，不是每一條 import 都畫出。

## 1. 系統總覽

專案由三部分組成：瀏覽器端的簡譜編輯器（TypeScript / Vite）、本機 Python 伺服器與批次 CLI，以及存放在磁碟上的專案檔（`.json`）。

```mermaid
flowchart LR
  subgraph SRC["來源與輸出檔"]
    PDF["Encore PDF"]
    EXCH["ABC／MusicXML／MIDI／.enc／SVG／ZIP"]
    PROJ[("jianpu-project .json")]
  end

  CLI["轉簡譜.py<br/>批次 CLI"]
  PKG["staff2jianpu 套件<br/>parse・project・theory・render"]
  SRV["server.py<br/>本機 HTTP 伺服器"]
  DIST["dist/<br/>靜態網頁"]
  EDITOR["瀏覽器：簡譜編輯器<br/>editor/src"]

  PDF --> CLI
  CLI --> PKG
  PKG --> PROJ
  SRV -->|"提供頁面"| DIST
  DIST -->|"載入"| EDITOR
  EDITOR <-->|"/api/projects・/api/project"| SRV
  SRV <-->|"讀寫"| PROJ
  EXCH -->|"匯入"| EDITOR
  EDITOR -->|"匯出 PDF・SVG・MusicXML・ABC・MIDI"| EXCH
  EDITOR -.->|"無後台時：純靜態模式"| EDITOR
```

- `server.py` 只提供靜態頁面與磁碟上 `.json` 的讀寫 API，不解析樂譜。
- 純靜態模式下，編輯器仍可開啟與匯入檔案，只是無法寫回磁碟。
- `staff2jianpu/` 目前只有 `parse`、`project`、`theory`、`render` 四個模組，供 CLI 使用；`render.py` 只服務舊版 CLI（見 ADR-0001、ADR-0005）。

## 2. 前端分層

編輯器依職責分為介面、工作區、編輯狀態、繪譜、匯入匯出，以及共用的資料與規則。上層可以依賴下層，反向依賴只在下列三處出現。

```mermaid
flowchart TB
  UI["介面<br/>index.html・main.ts"]
  WS["工作區<br/>workspace*（拖曳・快捷鍵・選單・播放）"]
  ED["編輯狀態與指令<br/>editor・skeleton-edit・measure-clipboard・note-reflow<br/>line-starts・measure-widths・measure-layout-scope・multipart・project-session"]
  REN["繪譜<br/>jianpu・elements/・staff-loader"]
  IO["匯入與匯出<br/>score-import・score-export・embedded-project・enc<br/>musicxml・midi・mupdf-worker-client"]
  PLAY["播放與範例<br/>playback・samples・zoom"]
  DATA["資料與規則<br/>types・theory・grand-staff・multi-rest・project-builder<br/>project-check・skeleton-align・slur-ids・styles・selection-codec・volta"]
  EXT["外部套件與 Worker<br/>abcjs・MuPDF WASM"]

  UI --> WS
  UI --> ED
  UI --> IO
  UI --> PLAY
  WS --> ED
  WS --> REN
  ED --> REN
  ED --> DATA
  REN --> DATA
  IO --> ED
  IO --> REN
  IO --> DATA
  PLAY --> DATA
  REN -.->|"動態載入"| EXT
  IO -.->|"Web Worker・動態載入"| EXT
```

已知的反向依賴（詳見第 7 節）：

- `elements/staff-abc.ts` → `abc.ts`：繪譜模組依賴匯出模組。
- `measure-widths.ts` → `elements/spacing.ts`：編輯狀態依賴繪譜的間距計算。
- `abc-text.ts` → `abc.ts`：匯入的文字前處理依賴匯出模組的 `separateVoiceField`。

## 3. 編輯器狀態與操作

`workspace.ts` 是工作區的組裝點，其他 `workspace-*` 模組各負責一個互動面向；共用的選取與游標狀態放在 `workspace-core.ts`。實際的資料修改集中在 `editor.ts` 與 `skeleton-edit.ts`。

```mermaid
flowchart LR
  WSX["workspace.ts<br/>組裝入口"]
  CORE["workspace-core.ts<br/>共用狀態"]
  DRAG["workspace-drag.ts<br/>拖曳"]
  KEYS["workspace-keys.ts<br/>快捷鍵"]
  MEAS["workspace-measures.ts<br/>小節操作"]
  MENU["workspace-menu.ts<br/>右鍵選單"]
  ITEMS["workspace-menu-items.ts<br/>選單項目"]
  PBK["workspace-playback.ts<br/>播放"]

  EDIT["editor.ts<br/>編輯指令"]
  SKEL["skeleton-edit.ts<br/>小節增刪與重編"]
  CLIP["measure-clipboard.ts<br/>剪貼與六連音"]
  REFLOW["note-reflow.ts<br/>音符重排"]
  LAYOUT["measure-layout-scope.ts<br/>總譜與分譜版面存取"]
  LINES["line-starts.ts・measure-widths.ts<br/>行首與寬度"]

  WSX --> CORE
  WSX --> DRAG
  WSX --> KEYS
  WSX --> MEAS
  WSX --> MENU
  WSX --> ITEMS
  WSX --> PBK
  KEYS --> MEAS
  KEYS --> MENU
  MENU --> SKEL
  MENU --> ITEMS
  MEAS --> CLIP
  MEAS --> REFLOW
  MEAS --> EDIT
  DRAG --> EDIT
  EDIT --> LAYOUT
  CLIP --> SKEL
  REFLOW --> CLIP
  SKEL --> LAYOUT
  LAYOUT --> LINES
```

- 總譜與分譜的小節寬度、行首都經由 `measure-layout-scope.ts` 存取，不再各自判斷檢視模式（見 `0787f6c`）。
- 匯入新分部的比對與狀態列文字在 `project-session.ts`，不碰 DOM（見 `96e8786`）。

## 4. 繪譜

簡譜是主要的繪製路徑，直接以 SVG 排版。五線譜依賴 abcjs，只在需要時動態載入，避免拖慢主程式。

```mermaid
flowchart LR
  JP["jianpu.ts（入口）<br/>簡譜 SVG 門面"]
  JPS["jianpu-system.ts<br/>系統框架・頁首頁尾"]
  JPP["jianpu-primitives.ts<br/>共用繪製元件"]
  JPL["jianpu-layout.ts<br/>版面計算"]
  JB["jianpu-builder.ts"]
  SE["staff-elements.ts・staff-hits.ts・staff-arcs.ts"]
  SM["staff-marks.ts・marks.ts・articulations.ts"]
  BEAM["beaming.ts・beat-element.ts"]
  TM["tempo-mark.ts・text-metrics.ts・spacing.ts"]
  SL["staff-loader.ts<br/>五線譜載入點"]
  SB["staff-builder.ts"]
  SA["staff-abc.ts<br/>五線譜排版"]
  SP["svg-paper.ts"]
  ABCJS["abcjs"]
  ABCX["abc.ts<br/>匯出模組（反向依賴）"]

  JP --> JB
  JP --> SE
  JP --> SM
  JP --> BEAM
  JP --> TM
  JP --> SL
  JB --> SM
  SE --> JB
  SL -.->|"動態載入"| SB
  SB --> SA
  SB --> SP
  SA --> BEAM
  SA --> SE
  SA -->|"反向依賴"| ABCX
  SB -->|"abcjs 內部模組"| ABCJS
```

- 簡譜與五線譜共用拍點元素（`beat-element.ts`）；五線譜的 abcjs 整合與拍點對齊見 ADR-0006。
- `staff-loader.ts` 是唯一的五線譜進入點；`jianpu.ts` 只靜態引入這個薄層，`staff-builder.ts`（含 abcjs 內部模組）在需要時才動態載入。
- 匯入 ABC 時另用 `import('abcjs')` 載入完整套件（`abc-import.ts`），與繪譜使用的內部模組分開。

## 5. 匯入

`score-import.ts` 依副檔名分派到各格式，所有入口最後都收斂到同一種 `JianpuProject`，再經由共用的校正步驟。

```mermaid
flowchart LR
  IN["importScoreBytes<br/>依副檔名分派"]

  IN -->|"json"| PJ["parseJianpuProjectJson"]
  IN -->|"enc"| ENC["enc.ts"]
  IN -->|"svg・zip"| EMB["embedded-project.ts"]
  IN -->|"pdf"| PDFW["mupdf-worker-client.ts"]
  IN -.->|"abc"| ABCI["abc-import.ts"]
  IN -.->|"musicxml"| MX["musicxml.ts"]
  IN -.->|"midi"| MID["midi.ts"]

  PDFW -.->|"Web Worker"| WRK["mupdf-worker.ts"]
  WRK -.->|"動態載入"| ENCPDF["encore-pdf-mupdf.ts → encore-pdf.ts"]
  EMB --> PDFW

  PJ --> CHK["project-check.ts<br/>結構驗證"]
  ENC --> PB["project-builder.ts"]
  ABCI --> PB
  MX --> PB
  MID --> PB
  ENCPDF --> PB
  CHK --> OUT["JianpuProject"]
  PB --> OUT
  OUT --> NORM["line-starts・measure-widths・multi-rest・slur-ids<br/>正規化"]
```

- `embedded-project.ts` 與 `score-import.ts` 互相引用（執行期循環，見第 7 節）。
- `abc-import.ts` 的文字前處理在 `abc-text.ts`；依 abcjs 位置的部分（`locateGraceChords`、`locateVoices`）仍在 `abc-import.ts`。

## 6. 匯出

匯出分為兩條路徑：圖形格式（PDF、SVG）先經由簡譜排版再交給 MuPDF Worker；交換格式（MusicXML、ABC、MIDI）直接由專案資料產生位元組。

```mermaid
flowchart LR
  EXP["exportGraphicBundle<br/>exportExchangeScore"]

  EXP -->|"PDF・SVG"| BUILD["buildExportPayload"]
  BUILD --> JPR["jianpu.ts（入口）<br/>排版"]
  BUILD -.->|"五線譜需要時"| SLD["staff-loader.ts"]
  EXP --> MWC["mupdf-worker-client.ts"]
  MWC -.->|"Web Worker"| MWK["mupdf-worker.ts"]
  MWK -.->|"動態載入"| XPDF["export-mupdf.ts<br/>MuPDF WASM"]
  XPDF --> SVGX["svg-xml.ts"]

  EXP -.->|"musicxml"| OMX["musicxml.ts"]
  EXP -.->|"abc"| OABC["abc.ts"]
  EXP -.->|"midi"| OMID["midi.ts"]
```

- 匯出 PDF 時，若專案含五線譜才載入 abcjs，因此一般簡譜匯出不會載入五線譜套件。
- 交換格式的產生函式都是動態載入，不會拖慢主程式。

## 7. 相依問題與待辦

下列是以 `import` 圖分析得到的實際狀況。截至 `b7c9598`，執行期循環只有兩組：

| 循環 | 成員 | 影響 | 建議 |
| --- | --- | --- | --- |
| 排版與小節對齊 | `multi-rest.ts`、`project-builder.ts`、`skeleton-align.ts` | 目前因為函式只在呼叫時才使用，運作正常；若日後在模組載入時就用到對方的值，會出現未定義 | 把共用的 `createEmptyMeasure`、`revealCoveredMarks` 移到不依賴其他模組的小模組 |
| 專案檔匯入 | `embedded-project.ts`、`score-import.ts` | 同上 | 把 `parseJianpuProjectJson` 移到獨立模組，讓 `embedded-project.ts` 不再依賴 `score-import.ts` |

其餘的反向依賴（第 2 節列出的三項）不構成循環，但與分層方向相反，若要整理，優先順序是：`staff-abc.ts` → `abc.ts`（把 `separateVoiceField` 搬到共用模組），其次 `measure-widths.ts` → `spacing.ts`。

以上是依 `import` 語句的靜態分析，未涵蓋執行期的動態行為；每次修改模組依賴後應重新核對。
