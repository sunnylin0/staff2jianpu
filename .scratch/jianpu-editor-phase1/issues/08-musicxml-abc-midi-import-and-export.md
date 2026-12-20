# 08: MusicXML、ABC 與 MIDI 雙向匯入與匯出

**What to build:** 在瀏覽器端實作 ABC、MusicXML（`.musicxml`／`.xml`／`.mxl`）與 MIDI 的雙向匯出與匯入，確保匯出維持**原譜音高**、標準三斜線震音輪指與多段**歌詞**，匯入能正確應對實測 Encore 檔的多重 `<attributes>`、`<backup>` 多譜表拆**分部**及 MIDI 量化與調號推測，並以《小星星》四格式對照集與 Round-trip 測試把關。

**Blocked by:** 02: 完整簡譜記號、逐段調性切換與 Encore 歌詞擷取呈現

**Status:** ready-for-agent

- [ ] **ABC 雙向支援**：依**原譜音高**與**全曲小節骨架**匯出 ABC（多**分部**以 `V:` 區隔、`w:` 輸出多段**歌詞**、可選加上 `%%jianpu 1`）；匯入時透過 `abcjs` 解析為**專案檔**並略過 `%%jianpu` 類純顯示指令。
- [ ] **MusicXML 雙向支援**：匯出標準 MusicXML（含每分部一個 `<part>`、三斜線震音輪指記號與 `<lyric>`，不受簡譜固定調或**移八度顯示**影響）；匯入支援 `.mxl` 解壓與 XML，實作時必須遍歷同小節內所有 `<attributes>`（以防漏讀置於第二組 `<attributes>` 的 `<key>`）、正確拆解 `<backup>`／`<forward>` 與多 `<staff>` 為獨立**分部**，並容錯忽略亂碼字型屬性。
- [ ] **MIDI 雙向支援**：匯出包含速度、拍號與各分部音高的標準 MIDI；匯入時提供最小量化單位選擇（八分、十六分、三連音），當檔案缺少調號 meta event（如《小星星》`.mid`）時依音高分布推測調號並提示使用者確認後寫入**專案檔**。
- [ ] 補齊自動化測試驗證：使用《小星星》多格式對照集（`.musicxml` 第 15 小節多重 `<attributes>` 轉 D 大調與 `<backup>` 鋼琴拆軌、`.mid` 無調號與空軌道名處理）及《繁花》進行「專案檔 → MusicXML／ABC → 再匯入」Round-trip 比對，確保小節數、音高、時值、調號與歌詞一致。
