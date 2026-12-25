# 四種樂譜格式能保存什麼

本文件比較 **專案檔**（`.json`）、**ABC**、**MusicXML**、**Encore `.enc`** 四種格式：能存什麼、不能存什麼、實際寫成什麼字符。內容依 2026-12-25、26 兩天的程式實測。

## 重點

- **專案檔最完整**，是唯一能原樣保存全部內容的格式。要留底、要繼續編輯，請存專案檔。
- **MusicXML 次之**：音高、時值、和弦名稱、多數記號、歌詞、力度都能帶走，適合交給 MuseScore 等軟體。
- **ABC 是精簡的文字格式**：以音符、歌詞、和弦名稱為主，遺失最多。
- **匯出成 ABC 會遺失**：力度、表情文字、段落標題、裝飾音、震音、指法、減時線分組、大譜表、副標題與頁尾、簡譜與版面設定、手動換行。匯出後再匯回本編輯器，還會遺失休止符上的歌詞、歌詞延長線、倚音時值。
- **匯出成 MusicXML 會遺失**：表情文字、段落標題、裝飾音、指法、休止符上的歌詞、大譜表、副標題與頁尾、手動的減時線分組、簡譜與版面設定、換行換頁。匯回本編輯器時，4 條斜線的震音也會消失。
- **Encore `.enc` 只能匯入，不能匯出**。匯入讀得到音符、調號拍號、多數記號、力度、歌詞與大譜表；讀不到和弦名稱、譜號、副標題、段落標題與版面樣式。
- 目前有幾個匯出／匯入的錯誤，見文末 [已知問題](#已知問題)。

## 怎麼看表格

| 寫法 | 意思 |
|---|---|
| **出✓** | 本編輯器匯出時會寫 |
| **入✓** | 本編輯器匯入時讀得回來 |
| **出✗／入✗** | 格式支援，本編輯器未匯出／未匯入 |
| **✗ 不能存** | 這個格式（或專案檔）沒有地方放 |
| （實測） | 備註沒有另外註明的列，都是實際匯出再匯回比對的結果 |
| （依程式）／（依標準） | 沒有實測，依程式或格式標準判讀 |

### Encore `.enc` 欄怎麼看

`.enc` 是二進位檔，沒有可以直接閱讀的文字，所以欄內寫的是「資料放在哪個區塊、哪個位元組、值是多少」：

- `MEAS` 是小節區塊，裡面是一個個事件：`0x90` 音符、`0x80` 休止、`0x50` 記號、`0x20` 調號、`0x60` 歌詞。
- `[0x0F]` 表示事件內第 `0x0F` 個位元組；`MEAS` 標頭 `+0x08` 表示小節標頭起算的位置。
- 「符號編號」指音符事件 `[0x18]` 或 `[0x1A]` 記的記號代碼（十進位）。
- 本編輯器**沒有 `.enc` 匯出**，所以此欄只有 **入✓／入✗**。`入✗` 是指本編輯器沒有讀；Encore 軟體本身能不能存，沒有逐項查證。
- 這欄依本編輯器的解析程式整理；音高、時值、附點、升降、記號編號、力度、三連音、歌詞、小節線、調號、速度與大譜表另用自製測試位元組和 `musicnote/小星星/小星星.enc` 實測。表情文字依程式判讀。

`…` 代表省略了其他內容。表中的 ABC 以 `L:1/8` 為基準（本編輯器固定寫這個值），也就是 `2` 代表四分音符。

## 1. 音高與升降

專案檔一律記「音名 `step`＋八度 `octave`＋升降 `alter`」，不記簡譜數字。`C4` 是中央 C。

**ABC 的升記號是 `^`，寫在音名前，不是 `#`。** 常見的 `#a`、`#a'` 在 ABC 要寫成 `^a`、`^a'`。大寫是中央 C 那個八度，小寫高一個八度，`,` 再低、`'` 再高。

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 低三個八度 C1 | `{"step":"C","octave":1,"alter":0}` | `C,,,` 出✓ 入✓ | `<step>C</step><octave>1</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`24` 入✓ | |
| 低兩個八度 C2 | `"octave":2` | `C,,` 出✓ 入✓ | `<octave>2</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`36` 入✓ | |
| 低八度 C3 | `"octave":3` | `C,` 出✓ 入✓ | `<octave>3</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`48` 入✓ | |
| 中央 C4 | `"octave":4` | `C` 出✓ 入✓ | `<octave>4</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`60` 入✓ | |
| 高八度 C5 | `"octave":5` | `c` 出✓ 入✓ | `<octave>5</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`72` 入✓ | |
| 高兩個八度 C6 | `"octave":6` | `c'` 出✓ 入✓ | `<octave>6</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`84` 入✓ | |
| 高三個八度 C7 | `"octave":7` | `c''` 出✓ 入✓ | `<octave>7</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`96` 入✓ | |
| `a`（A5） | `{"step":"A","octave":5,"alter":0}` | `a` 出✓ 入✓ | `<step>A</step><octave>5</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`81` 入✓ | |
| `a'`（A6） | `"step":"A","octave":6` | `a'` 出✓ 入✓ | `<step>A</step><octave>6</octave>` 出✓ 入✓ | `0x90` `[0x0F]`=`93` 入✓ | 同上列的規則 |
| 升 `#a`（♯A5） | `"step":"A","octave":5,"alter":1` | `^a` 出✓ 入✓ | `<step>A</step><alter>1</alter><octave>5</octave>` 出✓ 入✓ | `[0x0F]`=`82`、`[0x15]`=`1` 入✓ | ABC 不寫 `#a` |
| 升 `#a'`（♯A6） | `"octave":6,"alter":1` | `^a'` 出✓ 入✓ | `<alter>1</alter><octave>6</octave>` 出✓ 入✓ | `[0x0F]`=`94`、`[0x15]`=`1` 入✓ | 同上列的規則 |
| 降 | `"alter":-1` | `_A` 出✓ 入✓ | `<alter>-1</alter>` 出✓ 入✓ | `[0x15]`=`2` 入✓ | |
| 還原 | `"alter":0` | `=A` 出✓ 入✓ | 不寫 `<alter>` 出✓ 入✓ | `[0x15]`=`3` 入✓ | ABC 只在需要抵消時寫 `=` |
| 重升 | `"alter":2` | `^^A` 出✓ 入✓ | `<alter>2</alter>` 出✓ 入✓ | `[0x15]`=`4` 入✓ | |
| 重降 | `"alter":-2` | `__A` 出✓ 入✓ | `<alter>-2</alter>` 出✓ 入✓ | `[0x15]`=`5` 入✓ | |
| 調號或同小節已升降的音 | 仍記完整的 `alter` | 省略記號，例如 G 大調的 ♯F 只寫 `F` 出✓ 入✓ | 每個音都寫完整 `<alter>` 出✓ 入✓ | `[0x15]`=`0`，依調號與同小節前面的記號推算 入✓ | 跨八度見[已知問題](#已知問題)第 5 點 |

## 2. 時值、連音與休止

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 全／二分／四分音符 | `"duration":"1"`／`"2"`／`"4"` | `C8`／`C4`／`C2` 出✓ 入✓ | `<type>whole</type>`／`half`／`quarter` 出✓ 入✓ | `[0x05]`=`1`／`2`／`3` 入✓ | MusicXML 另寫 `<duration>`，四分音符為 `960` |
| 八分／十六分音符 | `"8"`／`"16"` | `C`／`C/2` 出✓ 入✓ | `eighth`／`16th` 出✓ 入✓ | `[0x05]`=`4`／`5` 入✓ | |
| 三十二分／六十四分 | `"32"`／`"64"` | `C/4`／`C/8` 出✓ 入✓ | `32nd`／`64th` 出✓ 入✓ | `[0x05]`=`6`／`7` 入✓ | |
| 附點 | `"duration":"4","dots":1` | `C3` 出✓ 入✓ | `<type>quarter</type><dot/>` 出✓ 入✓ | `[0x0E]` 最低兩位元=`1` 入✓ | |
| 複附點 | `"dots":2` | `C7/2` 出✓ 入✓ | `<dot/><dot/>` 出✓ 入✓ | `[0x0E]`=`2` 入✓ | |
| 三連音 | `"tuplet":{"actual":3,"normal":2,"id":"a"}` | `(3CCC` 出✓ 入✓ | `<actual-notes>3</actual-notes><normal-notes>2</normal-notes>`、`<tuplet type="start"/>` 出✓ 入✓ | `[0x0D]`=`0x32`（3:2）入✓ | |
| 其他連音 | `{"actual":5,"normal":4,…}`、`6:4`、`2:3` | `(5:4:5…`、`(6:4:6…`、`(2:3:2CC` 出✓ 入✓ | 同上，數字換成 `5`／`4` 等 出✓ 入✓ | `[0x0D]`=`0x54`、`0x64`、`0x23` 入✓ | 編輯器畫面只能建立三連音（依程式） |
| 手動減時線分組 | `"beam":"break"` 或 `"join"` | 用空格分組，如 `CD EF`：出✗ 入✗ | `<beam>`：出✗ 入✗ | 入✗ | ABC 匯出時每個音之間都加空格（連音組內除外），別的軟體會把八分音符一個個分開 |
| 休止符 | `"type":"rest","duration":"4"` | `z2` 出✓ 入✓ | `<rest/>` 出✓ 入✓ | 休止事件 `0x80` 入✓ | |
| 整小節休止 | `{"type":"rest","duration":"1"}`，或 `events` 為空 | `z8`（依拍號長度）出✓ 入✓ | `<rest/>`＋`<type>whole</type>`；空小節寫 `<rest measure="yes"/>` 出✓ 入✓ | `0x80` `[0x05]`=`1`；小節沒有任何事件時自動補休止 入✓ | 匯出不寫 ABC 的 `Z` |
| 整小節休止的 `Z` | 同上 | `Z`：出✗，匯入結果錯誤 | 不適用 | 沒有對應寫法 | 單獨的 `Z` 匯入後是**空小節**，見已知問題第 3 點 |
| 數小節休止 | 該小節 `"multiRest":3`，後兩小節仍保存整小節休止 | `Z3` 出✓ 入✓ | `<measure-style><multiple-rest>3</multiple-rest></measure-style>`，另逐小節寫 `<rest measure="yes"/>` 出✓ 入✓ | 沒有讀專用欄位；連續 2 小節以上的純休止自動合併成數小節休止 入✓ | |
| 看不見的休止 | ✗ 不能存 | `x8`：只用在第二聲部的空小節 出✓；入✓ 會變成看得見的休止 | `<note print-object="no">`：出✗ 入✗（依標準、依程式） | 事件 `[0x07]` 含 `0x40` 表示隱藏，匯入時整個略過 | |

## 3. 和弦、和弦名稱、倚音、多聲部

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 和弦（疊音） | `"type":"chord","pitches":[…,…,…]` | `[CEG]2` 出✓ 入✓ | 第二個音起加 `<chord/>` 出✓ 入✓ | 同聲部、同一時間點的多個 `0x90` 入✓ | |
| 和弦名稱 | `"chordName":"Am7"` | `"Am7"C2` 出✓ 入✓ | `<harmony><root><root-step>A</root-step></root><kind text="m7">minor-seventh</kind></harmony>` 出✓ 入✓ | 入✗ | |
| 轉位低音、升降根音 | `"G/Bb"`、`"F#m"` | `"G/Bb"` 出✓ 入✓ | `<bass><bass-step>B</bass-step><bass-alter>-1</bass-alter></bass>`、`<root-alter>1</root-alter>` 出✓ 入✓ | 入✗ | |
| 長音中途換和弦 | `"chordName":"F#m      G/Bb"`（多個空白隔開） | 同一個引號內照寫 出✓ 入✓ | 兩個 `<harmony>`，第二個加 `<offset>480</offset>` 出✓ 入✓ | 入✗ | |
| 無和弦 | `"chordName":"N.C."` | `"N.C."` 出✓ 入✓ | `<kind text="N.C.">none</kind>` 出✓ 入✓ | 入✗ | |
| 和弦名稱拖動位置 | `"chordNameOffset":{"dx":1,"dy":-2}` | ✗ 不能存（本編輯器） | 出✗ 入✗ | 入✗ | （依程式） |
| 倚音 | `"grace":true,"duration":"16"` | `{de} c2` 出✓ 入✓，但時值一律變八分 | `<grace/>`＋`<type>16th</type>` 出✓ 入✓ | `0x90` `[0x06]` 含 `0x20` 入✓，時值保留 | ABC 標準可寫 `{d/}`、`{/g}`（短倚音）：出✗ |
| 倚音和弦 | `"grace":true`，多個 `pitches` | `{df}` 出✓；入✓ 會拆成兩個先後的倚音 | `<grace/><chord/>` 出✓ 入✓ | 多個倚音事件：入✓ 會變成先後的倚音 | 見已知問題第 4 點 |
| 多聲部 | `"voices":[{"events":[…]},{"events":[…]}]` | `%%score (P1v1 P1v2)`、`V:P1v1`／`V:P1v2` 出✓ 入✓ | `<voice>2</voice>`，中間以 `<backup>` 倒回 出✓ 入✓ | 事件類型位元組的低 3 位元（`0x90`、`0x91`…）入✓ | ABC 另有 `&` 寫法，匯入讀得到、匯出不用 |

## 4. 連線、記號、力度、文字

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 連結線 | `"tieStart":true` | `C2- C2` 出✓ 入✓ | `<tie type="start"/>`、`<tied type="start"/>` 出✓ 入✓ | `[0x06]` 含 `0x01` 入✓ | MusicXML 跨小節時缺結束標記，見已知問題第 1 點 |
| 圓滑線（可巢狀、跨小節） | `"slurStart":["s1"]`、`"slurEnd":["s1"]` | `(D2 E2)` 出✓ 入✓ | `<slur type="start" number="1"/>`、`type="stop"` 出✓ 入✓ | `0x50` 事件 `[0x05]`=`0x21`／`0x23`／`0x29`／`0x2B`／`0x30` 入✓（起訖音依水平位置推定） | MusicXML 巢狀時編號重複，見第 2 點 |
| 重音 | `"articulations":["accent"]` | `!accent!C2` 出✓ 入✓ | `<articulations><accent/></articulations>` 出✓ 入✓ | 符號編號 18、34、35 入✓ | |
| 強音保持 | `["marcato"]` | `!marcato!C2` 出✓ 入✓ | `<strong-accent type="up"/>` 出✓ 入✓ | 符號編號 19、38、39 入✓ | `!marcato!` 不在 ABC 2.1 的符號清單（依標準） |
| 斷奏 | `["staccato"]` | `.C2` 出✓ 入✓ | `<staccato/>` 出✓ 入✓ | 符號編號 29、36、37 入✓ | |
| 保持音 | `["tenuto"]` | `!tenuto!C2` 出✓ 入✓ | `<tenuto/>` 出✓ 入✓ | 符號編號 28 入✓ | |
| 延長記號 | `["fermata"]` | `!fermata!C2` 出✓ 入✓ | `<fermata type="upright"/>` 出✓ 入✓ | 符號編號 32、33 入✓ | 休止符上也可以 |
| 裝飾音 | `"ornaments":["trill"]`、`"turn"`、`"mordent"` | `!trill!`、`!turn!`、`!mordent!`：出✗ 入✗ | `<trill-mark/>`、`<turn/>`、`<mordent/>`：出✗ 入✗ | 顫音 4–8（或 `0x50` `[0x05]`=`0x35`）、`turn` 9、`mordent` 10、11 入✓ | 目前只由 Encore 匯入產生（依程式） |
| 震音（輪指） | `"tremolo":3`（1–4 條斜線） | ✗ 不能存（ABC 2.1 沒有震音符號，依標準） | `<ornaments><tremolo type="single">3</tremolo></ornaments>` 出✓ 入✓（只讀 1–3） | 符號編號 13→1 條、14→2 條、3 與 15→3 條、16 與 17→4 條 入✓ | 4 條寫得出、讀不回 |
| 技法（指法、勾托等） | `"techniques":["勾","托"]` | 可用註記 `"^勾"`：出✗ 入✗ | `<technical>`（如 `<fingering>`、`<pluck>`）：出✗ 入✗ | 入✗ | ABC、MusicXML 寫法依標準；畫面目前只能刪除，不能新增（依程式） |
| 力度 | `"dynamics":[{"at":0,"text":"mf"}]` | `!mf!`：出✗ 入✗ | `<dynamics><mf/></dynamics>` 出✓ 入✓ | `0x50` `[0x05]`=`0x80`–`0x8A` 入✓ | 實測 `pp p mp mf f ff fp sfz`。不是標準力度的文字（如 `cresc.`）兩種格式都不匯出 |
| 漸強、漸弱記號（開叉線） | ✗ 不能存（只能當文字） | `!crescendo(!`…`!crescendo)!`：出✗ 入✗ | `<wedge type="crescendo"/>`：出✗ 入✗ | 入✗ | ABC、MusicXML 寫法依標準 |
| 表情文字（漸慢等） | `"texts":[{"at":0,"text":"漸慢","class":"expression"}]` | `"^漸慢"`：出✗ 入✗ | `<words>漸慢</words>`：出✗ **入✓** | `0x50` `[0x05]`=`0x1E`，文字取自 `TEXT` 區塊 入✓ | |
| 換氣、頓音、琶音、滑音等其他記號 | ✗ 不能存 | `!breath!`、`!arpeggio!`、`!slide!` 等：出✗ 入✗ | `<breath-mark/>`、`<staccatissimo/>`、`<arpeggiate/>` 等：出✗ 入✗ | 入✗ | 依標準、依程式 |

## 5. 拍號、調號、速度、小節線與段落

這些放在專案檔的 **全曲小節骨架** `global.measures`，所有分部共用。

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 拍號 | `"time":[6,8]` | `M:6/8`、曲中 `[M:6/8]` 出✓ 入✓ | `<beats>6</beats><beat-type>8</beat-type>` 出✓ 入✓ | `MEAS` 標頭 `+0x08`、`+0x09` 入✓ | |
| `C`／`¢` 拍號符號 | ✗ 不能存（記成 4/4、2/2） | `M:C`、`M:C\|`：出✗ 入✓（變成數字） | `<time symbol="common">`：出✗ 入✗ | 入✗ | 依標準、依程式（`M:C` 實測） |
| 調號 | `"key":-3`（正數升、負數降） | `K:Eb`、曲中 `[K:Eb]` 出✓ 入✓ | `<key><fifths>-3</fifths></key>` 出✓ 入✓ | `0x20` 事件 `[0x05]`：`1`–`7` 為降、`8`–`14` 為升 入✓ | |
| 小調等調式 | ✗ 不能存（只記升降數） | `K:Dm`：出✗ 入✓（記成一個降號） | `<mode>minor</mode>`：出✗ 入✗ | 入✗ | |
| 速度 | `"tempo":{"beat":"4","bpm":100}` | `Q:1/4=100`、曲中 `[Q:1/8=160]` 出✓ 入✓ | `<metronome><beat-unit>quarter</beat-unit><per-minute>100</per-minute></metronome>`、`<sound tempo="100"/>` 出✓ 入✓ | `MEAS` 標頭 `+0x00`，或 `0x50` `[0x05]`=`0x32` 的 `[0x1E]` 入✓ | |
| 附點速度 | `{"beat":"4.","bpm":72}` | `Q:3/8=72` 出✓ 入✓ | `<beat-unit>quarter</beat-unit><beat-unit-dot/>` 出✓ 入✓ | 入✗（一律當四分音符） | ABC 以分數表示附點 |
| 速度文字（Allegro） | ✗ 不能存（只能當文字） | `Q:"Allegro" 1/4=120`：出✗ 入✗ | `<words>`：出✗ 入✓（成為表情文字） | 入✗ | 依標準、依程式 |
| 一般小節線 | `"barRight":"normal"` | `\|` 出✓ 入✓ | 不寫 `<barline>` 出✓ 入✓ | `MEAS` 標頭 `+0x0D`=`0` 入✓ | |
| 雙小節線 | `"barRight":"double"` | `\|\|` 出✓ 入✓ | `<bar-style>light-light</bar-style>` 出✓ 入✓ | `+0x0D`=`1` 或 `2` 入✓ | ABC 若下一小節是左反覆，寫 `\|\|:`，雙線會讀不回 |
| 終止線 | `"barRight":"final"` | `\|]` 出✓ 入✓ | `<bar-style>light-heavy</bar-style>` 出✓ 入✓ | `+0x0D`=`5` 入✓ | |
| 左反覆 | `"barLeft":"repeatStart"` | `\|:` 出✓ 入✓ | `<repeat direction="forward"/>` 出✓ 入✓ | `+0x0C`=`2` 或 `6` 入✓ | |
| 右反覆 | `"barRight":"repeatEnd"` | `:\|` 出✓ 入✓ | `<repeat direction="backward"/>` 出✓ 入✓ | `+0x0D`=`3`、`4`、`6` 入✓ | 左右相連時 ABC 寫 `:\|\|:`（依程式） |
| 跳房 | `"volta":"1"`、`"1,2"` | `[1`、`[1,2` 出✓ 入✓ | `<ending type="start" number="1,2"/>` 出✓ 入✓ | `+0x0F` 低 4 位元=`1`–`8` 入✓；`1,2` 這類合併跳房讀不出 | MusicXML 沒有寫跳房結束，見第 6 點 |
| D.C.、D.S.、Coda、Segno | ✗ 不能存（只能當文字） | `!D.C.!`、`!segno!`、`!coda!`：出✗ 入✗ | `<sound dacapo="yes"/>`、`<segno/>`、`<coda/>`：出✗ 入✗ | 入✗ | 依標準 |
| 段落標題 | `"section":"一　桃花開"` | `P:A`：出✗ 入✗ | `<rehearsal>A</rehearsal>`：出✗ 入✗ | 入✗（打成文字時會變表情文字） | |

## 6. 歌詞、曲目資訊、分部與譜號

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 歌詞 | `"lyrics":[{"verse":1,"text":"一","syllabic":"single"}]` | `w: 一 二`（沒字的音寫 `*`）出✓ 入✓ | `<lyric number="1"><text>一</text></lyric>` 出✓ 入✓ | `0x60` 事件，UTF-16 文字 入✓ | |
| 多段歌詞 | `"verse":2`、`3` | 每段一行 `w:` 出✓ 入✓ | `<lyric number="2">` 出✓ 入✓ | 同一音符上依序排第 1、2…段 入✓ | ABC 見已知問題第 7 點 |
| 分音節 | `"syllabic":"begin"`／`"end"` | `hel- lo` 出✓ 入✓ | `<syllabic>begin</syllabic>` 出✓ 入✓ | 詞尾 `-` 視為 `begin` 入✓，但 `-` 會留在文字裡 | |
| 一個音含空白的詞 | `"text":"two words"` | `two~words` 出✓ 入✓ | `<text>two words</text>` 出✓ 入✓ | 照原文字讀入 入✓ | |
| 歌詞延長線 | `"extend":true` | `_` 出✓ **入✗** | `<extend/>` 出✓ 入✓ | 入✗ | |
| 休止符上的歌詞 | 休止事件的 `lyrics` | `"_啦"z2` 出✓ **入✗** | 出✗ 入✗ | 入✗ | MusicXML 標準可掛在休止符上 |
| 歌詞拖動位置 | `lyrics[].offset`、`layout.lyricOffsets` | ✗ 不能存（本編輯器） | 出✗ 入✗ | 入✗ | （依程式） |
| 曲名 | `meta.title` | `T:曲名` 出✓ 入✓ | `<work-title>` 出✓ 入✓ | `TITL` 區塊第 1 段 入✓ | |
| 副標題 | `meta.subtitle` | 第二個 `T:`：出✗ 入✗ | `<movement-title>`／`<credit>`：出✗ 入✗ | 入✗ | |
| 作者／編曲者 | `meta.composer` | `C:作者` 出✓ 入✓ | `<creator type="composer">` 出✓ 入✓ | `TITL` 區塊第 7 段 入✓ | |
| 頁尾說明 | `meta.footerNote` | `N:` 等：出✗ 入✗ | `<rights>`、`<credit>`：出✗ 入✗ | 入✗ | 依標準、依程式 |
| 分部名稱 | `parts[].name` | `V:P1 … name="梆笛"` 出✓ 入✓ | `<part-name>梆笛</part-name>` 出✓ 入✓ | `TK00` 區塊 入✓ | |
| 多分部 | `parts[]` | `%%score P1 P2`、`[V:P2]` 出✓ 入✓ | 每個分部一個 `<part>` 出✓ 入✓ | 多個 `TK00`／`LINE` 譜表 入✓ | |
| 高音／中音／低音譜號 | `"clef":"treble"`／`"alto"`／`"bass"` | `clef=treble`／`alto`／`bass` 出✓ 入✓ | `G`2／`C`3／`F`4 的 `<sign>`、`<line>` 出✓ 入✓ | 入✗（依音高自動判斷） | 沒設定時匯出依音高判斷 |
| 曲中換譜號、打擊譜、TAB | ✗ 不能存 | `[K:clef=bass]`、`clef=perc`：入✗ | `<clef>`、`percussion`、`TAB`：入✗ | 入✗ | 依程式 |
| 大譜表 | 兩個相鄰分部同 `"grandStaffId":"g1"` | `%%score {P1 P2}`：**出✗** 入✓ | 一個 `<part>` 內 `<staves>2</staves>`：**出✗** 入✓ | 同一音軌剛好兩行譜表 入✓ | 匯出後變成兩個獨立分部 |

## 7. 只屬於簡譜或版面的設定

下列設定只有專案檔保存。ABC 與 MusicXML 一律輸出 **原譜音高**，因此固定調、移八度不會改變匯出的音。

| 項目 | 專案檔 `.json` | ABC 寫法 | MusicXML 寫法 | Encore `.enc` | 備註 |
|---|---|---|---|---|---|
| 固定調（`1=`） | `"jianpuKey":[{"from":1,"mode":"fixed","key":2}]` | ✗ 不能存 | ✗ 不能存 | ✗ 不能存 | |
| 八度基準 | `"octaveBase":"C5"` | ✗ 不能存 | ✗ 不能存 | ✗ 不能存 | 匯入時低音譜號的分部設 `C3`，其他 `C4` |
| 移八度顯示 | `"octaveShift":1` | ✗ 不能存 | ✗ 不能存 | ✗ 不能存 | |
| 記譜方式（簡譜／五線譜） | `"notation":"staff"` | ✗ 不能存 | ✗ 不能存 | ✗ 不能存 | |
| 是否列入總譜、總譜顯示歌詞 | `"showInScore"`、`"showLyricsInScore"` | ✗ 不能存 | `print-object` 等：出✗ 入✗ | 入✗（隱藏譜表的小節補休止） | |
| 原譜換行、手動換行 | 小節的 `"sysBreak"`、`"manualBreak"` | 文字換行：出✗ 入✗ | `<print new-system="yes"/>`：出✗ 入✗ | `LINE` 的起始小節，讀成 `sysBreak` 入✓ | ABC 固定每行幾小節換一行（依 `layout.barsPerLine`，預設 4） |
| 手動換頁 | `"pageBreak":true` | `%%newpage`：出✗ 入✗ | `<print new-page="yes"/>`：出✗ 入✗ | 入✗ | 依標準、依程式 |
| 每行小節數、斷行模式 | `layout.barsPerLine`、`lineBreakMode` | 只影響匯出的換行位置 出✓ 入✗ | ✗ 不能存（本編輯器） | 入✗ | |
| 逐行小節數 | `lineStarts`、`layout.scoreLineStarts` | 出✗ 入✗ | 出✗ 入✗ | 入✗ | |
| 小節寬度倍率 | `measureWidths`、`layout.scoreMeasureWidths` | ✗ 不能存 | `<measure width="…">`：出✗ 入✗ | 入✗ | |
| 插入文字（小節／頁面錨定） | 最外層 `texts[]`（`"anchor":"measure"` 或 `"page"`） | `"@x,y文字"` 或 `%%text`：出✗ 入✗ | `<words>`、`<credit>`：出✗ 入✗ | 沒有插入文字的分類；譜上文字讀成表情文字（見第 4 節） | |
| 樣式（字型、大小、顏色） | `styles` | ✗ 不能存（本編輯器） | 各元素的 `font-size` 等屬性：出✗ 入✗ | 入✗（匯入時套用本編輯器的 Encore 預設樣式） | |
| 紙張、方向、邊距、行距、頁首頁尾 | `layout` | `%%pagewidth` 等：出✗ 入✗ | `<defaults><page-layout>`：出✗ 入✗ | 入✗ | 依標準、依程式 |
| 小節號位置與外框 | `layout.measureNoPosition` 等、`measureNoOffset` | ✗ 不能存（本編輯器） | 出✗ 入✗ | 入✗ | |
| 簡譜相容提示 | 不需要 | `%%jianpu 1`（匯出時可選）出✓；匯入時略過 | ✗ 不能存 | ✗ 不能存 | |
| 來源檔資訊 | `meta.source`、`meta.sourceApp` | 出✗ 入✗ | `<source>`：出✗ 入✗ | 匯入時記 `sourceApp`=`Encore 5` 與檔名 | 匯入時改記新的檔名與格式 |

本節 ABC、MusicXML 欄列出的標準寫法依格式標準；「未匯出」已用含固定調、移八度、換行、插入文字與樣式的小樂譜實測，「未匯入」依程式判讀。

## 已知問題

以下是實測發現、目前尚未修正的行為。

1. **MusicXML 跨小節的連結線只有開頭**：下一小節第一個音缺 `<tie type="stop"/>` 與 `<tied type="stop"/>`。本編輯器匯回不受影響，其他軟體可能畫不出或斷開。
2. **MusicXML 巢狀圓滑線編號重複**：內外兩條都寫 `number="1"`。本編輯器匯回正確，其他軟體可能配錯。
3. **ABC 單獨的 `Z` 匯入成空小節**，不是整小節休止。`Z2` 以上正常。
4. **ABC 倚音和弦寫成 `{df}`**，意思是先後兩個倚音（標準的和弦寫法是 `{[df]}`，但本編輯器匯入時也會拆開）。
5. **ABC 同小節跨八度的升降**：例如 `^F4 f4` 本意是第二個音為還原 F。ABC 2.1 預設臨時記號套用到所有八度，照標準的軟體可能讀成 ♯F（依標準，未用其他軟體驗證）。本編輯器匯回正確。
6. **MusicXML 跳房只有開始**，沒有 `<ending type="stop">`（依程式與匯出內容；未用其他軟體驗證）。
7. **ABC 歌詞段號可能改變**：某一行只有第 2 段而沒有第 1 段時，匯回會變成第 1 段。
