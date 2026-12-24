# 音符間距與元素寬度比較：staff2jianpu／abcjs／abc2svg

> 比較對象：staff2jianpu（`62bafdc`，簡譜）、`abcjs673`（五線譜）、`abc2svg1.23.8`（五線譜）。
> 整理日期：2026-12-24。優化方案見 [0003-spacing-optimization-plan.md](../specs/0003-spacing-optimization-plan.md)。
>
> 其他兩個專案的路徑以 `C:\github\staff\` 為基準，行號為上述版本。

## 1. 結論

| 主題 | staff2jianpu | abcjs | abc2svg |
| --- | --- | --- | --- |
| 間距算法 | 固定權重表，按比例分配 | 時值開根號 | 查等比表再縮放 |
| 多聲部拍點對齊 | **沒有，只對齊小節線** | 有 | 有 |
| 裝飾音、指法占橫向寬度 | 不占 | 不占 | 多數占一點 |
| 只放大音符時，保留寬度跟著變 | 大多會 | 一部分會 | 不會 |
| 整體縮放 | 沒有，逐類調字級 | 有，整張圖縮放 | 有，整張圖縮放 |

staff2jianpu 與另外兩個專案最大的差距是**多聲部與總譜的拍點沒有對齊**。

## 2. 一行音符的間距

### 2.1 邏輯對照

| | staff2jianpu | abcjs | abc2svg |
| --- | --- | --- | --- |
| 計算單位 | 小節 → 小節內的 Token | 各聲部同時推進的時間點 | 全聲部共用的時間點（`seqst`） |
| 時值換成寬度 | 權重表：四分 15、八分 11.5、十六分 9.8、三十二分以下 8.6，每條延長線 14 | `spacing × √(8 × 時值)` | `spatab` 查表，時值加倍寬度約 ×1.3，中間值內插 |
| 填滿行寬 | `unit = 可用寬 ÷ 行總權重`，一次算出 | 試排後反推 `spacing`，最多 8 次 | 求縮放係數 `spf`，最多 4 次 |
| 避免重疊 | 升降記號、歌詞會重疊時補差額，最多 5 次 | 用 `minx`（已占用右緣）推開 | 每個時間點至少保留 `shrink` |
| 自動斷行 | 逐小節累加，超過可用寬 × 1.15 就換行 | 選用 `wrap`，量小節寬後找較平均的切法 | 估行數，在均分點附近找小節線 |
| 最後一行 | 一律拉滿 | 預設排不到約 66% 就不拉滿 | 預設排到約 75% 以上才拉滿 |

abcjs 另有 `timeBasedLayout` 模式（`layout-in-grid.js`），寬度與時值成正比，本文不含這個模式。

### 2.2 各時值的理想寬度比（四分音符 = 1）

未計碰撞與符桿、符槓微調。

| | 十六分 | 八分 | 二分 | 全音符 |
| --- | --- | --- | --- | --- |
| staff2jianpu | 0.65 | 0.77 | 1.93 | 3.80 |
| abcjs | 0.50 | 0.71 | 1.41 | 2.00 |
| abc2svg | 0.59 | 0.77 | 1.30 | 1.69 |

簡譜的長音特別寬，是因為要畫延長線：全音符是 1 個數字加 3 條線，等於 4 格。這是記譜法造成的，不能直接套用五線譜的比例。

### 2.3 流程圖

**staff2jianpu**

```mermaid
flowchart TD
  A["buildTokensForEvents<br/>音符拆成 Token，查表給權重"] --> B["createMeasureSlot<br/>小節權重 = 最寬聲部 + 8 + 附加"]
  B --> C["buildLines → shouldBreakSystemLine<br/>權重累計超過 可用寬 × 1.15 就換行"]
  C --> D["renderPartPagesSvg<br/>unit = 可用寬 ÷ 行總權重"]
  D --> E["computeVoiceTokenLayout.solvePass<br/>先扣固定寬，剩餘按權重分"]
  E --> F{"升降記號或歌詞會重疊？"}
  F -- "是：補差額，最多 5 次" --> E
  F -- 否 --> G["renderMeasureVoiceRow<br/>依 centers 畫出數字"]
```

**abcjs**

```mermaid
flowchart TD
  A["calcLineWraps → wrapLines<br/>選用；預設照 ABC 原始換行"] --> B["layout → setXSpacing<br/>逐行處理，spacing 初值 30"]
  B --> C["layoutStaffGroup<br/>挑出時間最早的各聲部元素"]
  C --> D["layoutOneItem<br/>對齊同一 x；會碰撞就右移"]
  D --> E["updateNextX<br/>nextx = x + spacing × √(8 × 時值)"]
  E -- 下一個時間點 --> C
  E -- 整行排完 --> F["calcHorizontalSpacing<br/>(目標寬 − 固定寬) ÷ spacingUnits"]
  F -- "寬度差 ≥ 2：重排，最多 8 次" --> C
  F -- 完成 --> G["centerWholeRests → 繪製"]
```

**abc2svg**

```mermaid
flowchart TD
  A["set_allsymwidth → set_width<br/>左右寬 wl／wr 算出最小寬 shrink"] --> B["set_space → time2space<br/>時間差查 spatab，得理想寬 space"]
  B --> C["cut_tune → set_lines<br/>估行數，在均分點附近找小節線"]
  C --> D["set_piece<br/>切出一行的符號鏈結串列"]
  D --> E["set_sym_glue：求 spf<br/>(行寬 − 固定寬) ÷ 可伸縮寬"]
  E -- "誤差 ≥ 0.1，最多 4 次" --> E
  E --> F["set_sym_glue：放置 x<br/>x += max(shrink, space × spf)"]
  F --> G["draw_systems → draw_all_sym"]
  G -- 下一行 --> D
```

### 2.4 主要架構

**staff2jianpu**：沒有 class，用 interface 加純函式。

```mermaid
classDiagram
  direction LR
  ScoreSystem *-- LineLayout
  LineLayout *-- MeasureSlot
  MeasureSlot *-- Token
  Token --> NoteEvent
  class ScoreSystem {
    columnWeights
    rows
  }
  class LineLayout {
    slots
    lineHeight
  }
  class MeasureSlot {
    weight
    rhythmWeight
    lyricWeight
    voiceTokens
  }
  class Token {
    kind
    weight
    leftPadWeight
    lyricHalfWidth
  }
  class NoteEvent {
    duration
    dots
    tuplet
    lyrics
    grace
  }
```

**abcjs**：prototype 類別，layout 是獨立函式。

```mermaid
classDiagram
  direction LR
  EngraverController --> AbstractEngraver
  AbstractEngraver ..> StaffGroupElement
  StaffGroupElement *-- VoiceElement
  VoiceElement *-- AbsoluteElement
  AbsoluteElement *-- RelativeElement
  class EngraverController {
    space
    width
    engraveTune()
  }
  class AbstractEngraver {
    createABCStaff()
  }
  class StaffGroupElement {
    staffs
    w
    setWidth()
  }
  class VoiceElement {
    minx
    nextx
    durationindex
  }
  class AbsoluteElement {
    duration
    w
    extraw
    minspacing
    setX()
  }
  class RelativeElement {
    dx
    w
    setX()
  }
```

**abc2svg**：一個大的 `Abc` 閉包，音符是普通物件，用 `next` 串同聲部、`ts_next` 串時間順序。

```mermaid
classDiagram
  direction LR
  Abc *-- Voice
  Abc --> cfmt
  Voice --> Symbol
  Symbol --> Symbol
  Modules ..> Abc
  class Abc {
    tsfirst
    voice_tb
    set_width()
    set_sym_glue()
    output_music()
  }
  class Voice {
    sym
    clef
    ckey
    meter
  }
  class Symbol {
    time
    dur
    wl
    wr
    shrink
    space
    seqst
    x
    next
    ts_next
  }
  class cfmt {
    spatab
    maxshrink
    breaklimit
    stretchlast
  }
  class Modules {
    set_hooks()
  }
```

### 2.5 主要函式

| 專案 | 函式 | 位置 | 用途 |
| --- | --- | --- | --- |
| staff2jianpu | `buildTokensForEvents` | [jianpu.ts:189](../../editor/src/jianpu.ts#L189) | 音符轉成 Token 權重 |
| | `createMeasureSlot` | [jianpu.ts:416](../../editor/src/jianpu.ts#L416) | 小節權重 |
| | `buildLines` | [jianpu.ts:672](../../editor/src/jianpu.ts#L672) | 分譜斷行 |
| | `computeVoiceTokenLayout` | [jianpu.ts:1039](../../editor/src/jianpu.ts#L1039) | 小節內定位 |
| | `buildScoreSystems` | [jianpu.ts:2727](../../editor/src/jianpu.ts#L2727) | 總譜斷行，各分部取最大小節權重 |
| abcjs | `setXSpacing` | `abcjs673/src/write/layout/layout.js:65` | 外層重排迴圈 |
| | `layoutStaffGroup` | `abcjs673/src/write/layout/staff-group.js:22` | 各聲部同步推進 |
| | `layoutOneItem` | `abcjs673/src/write/layout/voice-elements.js:30` | 放置單一元素 |
| abc2svg | `set_width` | `abc2svg1.23.8/abc2svg-1.js:4319` | 算左右寬 |
| | `time2space` | `abc2svg1.23.8/abc2svg-1.js:4517` | 時值轉理想寬 |
| | `set_allsymwidth` | `abc2svg1.23.8/abc2svg-1.js:4608` | 算出 `shrink` 與 `space` |
| | `set_lines` | `abc2svg1.23.8/abc2svg-1.js:4965` | 斷行 |
| | `set_sym_glue` | `abc2svg1.23.8/abc2svg-1.js:6389` | 決定最終 x |

舊版 CLI 的 [render.py](../../staff2jianpu/render.py) 是另一套相近的 Python 實作。

### 2.6 多聲部對齊實測

同一小節，上聲部是四個四分音符，下聲部是四個八分加兩個四分：

| staff2jianpu | 上聲部 x | 下聲部 x | 相差 |
| --- | --- | --- | --- |
| 第 1 拍 | 139.2 | 117.2 | 22.0 |
| 第 3 拍 | 362.3 | 397.5 | 35.2 |

原因是 `computeVoiceTokenLayout` 對每個聲部各算一次，彼此不知道對方的位置。總譜的不同分部之間也一樣。

## 3. 哪些記號會占橫向寬度

✅ 計入；⚠️ 有條件或只算一部分；❌ 不計。

三邊單位不同，數字只能在同一欄內比較。staff2jianpu 是增加的權重（四分音符為 15），另外兩個是左右保留的寬度。abcjs 的文字寬以每字 8 模擬，圖形寬度是程式的實際值。

| 記號 | staff2jianpu | abcjs | abc2svg |
| --- | --- | --- | --- |
| 升降記號 | ⚠️ 只補不足：四分 +2.2、八分 +5.8 | ✅ 左 14.4 | ✅ 左 4.7→13 |
| 前倚音 | ✅ 每個 +11 | ✅ 每個左 10 | ✅ 一個 16，三個 32 |
| 倚音的升降記號 | ✅ 再 +2.9 | ✅ 再 +6.9 | ✅ 再 +4.5 |
| 後倚音（小節末） | ⚠️ +11，但弧線畫錯方向 | ✅ 掛在隱形休止符上 | ✅ 左 17 |
| 和弦（三度疊） | ❌ 垂直堆疊 | ❌ | ❌ |
| 和弦（二度相鄰） | ❌ 垂直堆疊 | ✅ 右 9.8→19.6 | ✅ 右 4.7→15.7 |
| 和弦的多個升降記號 | ⚠️ 只算一個（垂直堆疊，不需累加） | ✅ 錯開累加 | ✅ 錯開累加 |
| 和弦名稱（Cmaj7） | 沒有這個欄位 | ✅ 以文字寬置中 | ⚠️ 相鄰名稱會撞到才推開 |
| 歌詞 | ⚠️ 只補不足，只看第一聲部 | ✅ 左右各半 | ✅ 左側最多約 14，其餘算右側 |
| 顫音、波音、迴音 | ❌ | ❌ | ✅ 左 6～7 |
| 延長記號 | ❌ | ❌ | ✅ 左 9.5 |
| 斷奏（跳音） | ❌ | ❌ | ❌ |
| 指法數字、弓法 | ❌ | ❌ | ⚠️ 左 5，幾乎沒差 |
| 中文指法（輪指、挑） | ❌ | 未測 | 未測 |
| 琶音記號 | 沒有專用寬度 | ✅ 左 10 | ✅ 左 12 |
| 震音斜線 | ❌ | ❌ | ⚠️ 右 +4.3 |
| 力度（mf） | ❌ | ❌ | ❌ |
| 附點 | ✅ 四分 +7.5 | ✅ 右約 16 | ✅ 右 8 |
| 連音（三連音） | ❌ 與一般八分同寬 | ✅ 照實際時值縮短 | ✅ 縮短後再平均 |
| 連結線、圓滑線 | ❌ | ❌ | ⚠️ 只有連結線，左 6 |
| 中途換拍號 | ✅ +12 | ✅ 字寬 + 10 | ✅ 左 1、右 16 |
| 中途換調號 | ✅ +36 | ✅ 依升降數 + 10 | ✅ 依升降數 |
| 反覆記號開始 | ✅ +8 | ✅ | ✅ |
| 反覆記號結束 | ❌ | ✅ | ✅ |
| 跳房記號 | ❌ | ✅ 文字寬 + 10 | ❌ |
| 速度、段落 | ❌ | ❌ | ❌ |

### 寬度在哪一步加入

| | 加入位置 | 效果 |
| --- | --- | --- |
| staff2jianpu | `buildTokensForEvents` 加權重；`createMeasureSlot` 加拍號、調號；`computeVoiceTokenLayout` 補實際差額 | 影響斷行、小節寬和音符位置 |
| abcjs | 建立 `AbsoluteElement` 時決定，`layoutOneItem` 使用 | 平時只看時值，空間不夠才推開 |
| abc2svg | `set_width` 算 `wl`／`wr`，合併成 `shrink` | 理想寬小於 `shrink` 時才撐開 |

abcjs 由加入方式決定占不占寬度：

- `addExtra`：增加左寬，用於升降記號、倚音、琶音。
- `addRight`、`addHead`：增加右寬，用於音符頭、附點；音符頭往左偏時也增加左寬。
- `addCentered`：左右都增加，用於歌詞、和弦名稱。
- `addFixed`、`addFixedX`：不計寬度，用於裝飾音、指法、小節號。

## 4. 字形放大時的行為

### 4.1 兩種放大方式

| | 只放大音符 | 整體放大 |
| --- | --- | --- |
| staff2jianpu | `styles.note.size`（預設 12.5） | 沒有總縮放，要逐類調字級 |
| abcjs | `V:1 scale=2` 或 `%%voicescale` | `scale` |
| abc2svg | `%%voicescale`、`%%staffscale` | `%%pagescale`、`%%scale` |

abcjs 和 abc2svg 的整體放大做法相同：用原尺寸排版、行寬除以倍率，最後整張圖乘上倍率，因此所有比例不變。abc2svg 會重新斷行；abcjs 預設照原始換行，每行會變擠。

### 4.2 音符放大 2 倍時各元素的變化

| 元素 | staff2jianpu | abcjs | abc2svg |
| --- | --- | --- | --- |
| 音符 | 圖形 ×2，寬度 ×2 | 圖形 ×2，寬度 9.8→19.6 | 圖形 ×2，**寬度不變** |
| 升降記號 | 圖形 ×2，寬度 ×2 | 圖形 ×2，寬度 14.4→22.6 | 圖形 ×2，**寬度不變** |
| 倚音 | 數字 8.5→17，寬度 ×2 | 圖形 ×2，**每個仍只留 10** | 圖形 ×2，**寬度不變** |
| 附點 | 都 ×2 | **圖形固定**，位置跟著右移 | 圖形 ×2，**寬度不變** |
| 裝飾音 | 圖形 ×2，不占寬度 | **圖形固定**，不占寬度 | 跟著聲部縮放，**寬度不變** |
| 指法文字 | **固定 8.5** | 固定，用註解字型 | 跟著聲部縮放，**寬度不變** |
| 歌詞 | 固定，另有字級 | 固定，另有字型 | 固定，另有字型 |
| 音符間距 | `auto` ×2；`fixed` **不變** | 公式不變，碰撞才推開 | 不變 |

abc2svg 的裝飾音、指法、附點圖形是依繪圖程式判斷；寬度不變是實測。

### 4.3 寬度公式

**staff2jianpu：字級乘係數**

- `noteScale = 音符字級 ÷ 12.5`
- 數字右半寬 = 字級 × 0.34
- 升降記號左側寬 = 音符字級 × 0.36 + 升降記號字級 × 0.5
- 倚音字級 = 音符字級 × 0.68
- 歌詞寬 = 每字估算寬度（中文 1.0、窄字 0.36、寬字 0.82、其他 0.56）× 字級
- 升降記號、和弦、裝飾記號的字級預設跟著音符走，個別設定後脫鉤

**abcjs：圖形原寬乘倍率**

- 音符寬 = `getSymbolWidth(圖形) × scale`
- 升降記號左側寬 = 圖形寬 × `scale` + 2 + 圖形寬 ÷ 2，後兩項不跟著放大
- 倚音間隔固定 10，有升降記號再加 7
- 文字寬用瀏覽器實際量測

**abc2svg：固定寬度表**

- 音符半寬查 `hw_tb`（一般音符 4.7），不看聲部倍率；`musicfont` 從 24 改成 48，寬度也不變
- 倍率只在繪圖時由 `set_scale` 套用
- 歌詞例外：字級加倍後，右側保留寬從 35 變成 85.7

### 4.4 `fixed` 模式放大實測（staff2jianpu）

每行 4 小節，每小節 16 個十六分音符：

| 音符字級 | 模式 | 小節寬 | 音符間距 | 數字寬（約） | 結果 |
| --- | --- | --- | --- | --- | --- |
| 12.5 | `fixed` | 123.3 | 7.3 | 7.0 | 幾乎貼齊 |
| 18 | `fixed` | 123.3 | 7.3 | 10.0 | **重疊** |
| 25 | `fixed` | 123.3 | 7.3 | 13.9 | **重疊** |
| 12.5 | `auto` | 164.3 | 9.7 | 7.0 | 正常 |
| 18 | `auto` | 246.5 | 14.7 | 10.0 | 正常 |
| 25 | `auto` | 493.0 | 29.3 | 13.9 | 正常 |

## 5. 量測方式與限制

- staff2jianpu 以 `renderPartPagesSvg` 產生 SVG，由座標反推間距與權重。
- abcjs 直接呼叫 `AbstractEngraver` 讀取元素寬度；文字量測以替身函式代替，不是瀏覽器實測值。
- abc2svg 在 Node.js 執行並攔截 `set_sym_glue`；文字寬度是內建字寬表的估算值。
- 數字寬以 Arial 數字約 0.556 倍字級估算。
