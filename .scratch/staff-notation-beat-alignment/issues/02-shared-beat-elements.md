# 02: 簡譜改用共用元素，輸出不變

**What to build:** 先行重構：簡譜排版改以方案第 3.1 節的 `BeatElement`／`ElementPart` 表示拍點上的元素與左右占寬，取代現有 `Token` 與分散的占寬欄位，為拍點對齊鋪路。使用者看到的結果完全不變。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 占寬方式與分層寬度以資料表示，新增記號不需改計算流程。
- [ ] 重構前先建立分譜與總譜的 SVG 基準（含多聲部、連音、歌詞、倚音、反覆），重構後逐字相同。
- [ ] 舊的 `Token` 與分散占寬欄位已移除，沒有兩套並存。
- [ ] `pnpm run check` 全數通過。
