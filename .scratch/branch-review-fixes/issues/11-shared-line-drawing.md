# 11: 分譜與總譜共用一行的繪製流程

**What to build:** 分譜與總譜繪製一行的程式合而為一，畫面不變。目前兩邊各有一份幾乎相同的迴圈（左小節線、小節內容、弧線、小節號），`renderPartPagesSvg` 也超過規範的函式長度。即架構檢視的候選 5，做法以報告為準。

**Blocked by:** 無，可直接開始

**Status:** ready-for-agent

- [ ] 分譜、總譜、大譜表共用同一份單行繪製，版面基準與輸出逐字相同。
- [ ] `renderPartPagesSvg` 符合 CODING_STANDARDS 的函式規模。
- [ ] 架構檢視報告與 handoff 的候選 5 標示完成。
- [ ] 格式對照表、規格或使用說明有提到的地方同步更新，handoff 的對應項目打勾。
- [ ] `pnpm run check` 全數通過。
