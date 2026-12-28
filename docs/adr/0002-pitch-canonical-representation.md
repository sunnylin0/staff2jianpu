# 0002. 專案檔儲存原譜音高而非簡譜數字

> Status: accepted（Consequences 第一點的五線譜部分已被 [0007](0007-staff-key-follows-fixed-jianpu-key.md) 取代）

專案檔 `.json` 永遠以 `step`、`octave`、`alter` 儲存原譜音高，並將全曲調號與拍號放在 `global.measures`；簡譜的 `octaveBase`、`octaveShift` 與 `jianpuKey` 僅作為簡譜顯示層的轉換參數，不改動底層音高。

## Considered Options

- **直接儲存簡譜數字與點數**：換調或切換「固定 `1=C`」時必須重寫所有音符資料，且無法無損匯出 MusicXML／ABC 或繪製正確的五線譜預覽。

## Consequences

- 某分部在特定段落設定「固定 `1=C`」（如梆笛 `1=C` 配 ♯4、♯1）時，五線譜與 MusicXML／ABC 匯出仍維持原譜調號（如 D 調），不會被簡譜記法覆蓋。（當時的「五線譜檢視」已移除，現在由分部的五線譜記譜方式顯示。）
- 匯入第二個分部若與 `global.measures` 小節數或拍號不一致，允許帶警示匯入並由使用者手動插入／刪除小節對齊。
