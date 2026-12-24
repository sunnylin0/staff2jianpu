# 09: 譜號匯入與匯出

**What to build:** 匯入樂譜時保留來源的譜號，匯出時使用專案檔所存的譜號，不再依八度基準或平均音高猜測。

**Blocked by:** 08: 分譜可切換成五線譜並輸出

**Status:** ready-for-agent

- [ ] MusicXML、ABC、Encore PDF 的高音、中音、低音譜號都會存入專案檔。
- [ ] `.enc`、MIDI 與沒有譜號的舊專案檔依音高判斷。
- [ ] MusicXML 與 ABC 經匯入、存檔、重開、匯出後譜號一致。
- [ ] 一般匯入仍預設以簡譜顯示。
- [ ] `pnpm run check` 全數通過。
