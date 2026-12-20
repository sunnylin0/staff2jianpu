# 01: 最小端到端骨架：Encore PDF 轉專案檔與瀏覽器簡譜預覽

**What to build:** 打通「Encore PDF → Python 產生 `.json` **專案檔** → 本機 HTTP Server 啟動並以 Vite/TypeScript 網頁開啟 → 瀏覽器依 `C4` 首調換算繪製基本簡譜音符與三欄頁首頁尾」的完整最小垂直路徑，讓使用者能透過瀏覽器直接查看任一已解析樂譜（例如單分部《繁花》琵琶）的基本簡譜頁面。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] Python 解析轉換能輸出符合 `jianpu-project` 格式的 `.json` **專案檔**，底層僅儲存**原譜音高**（`step`、`octave`、`alter`）與**全曲小節骨架**（`time` 與 `key` 每小節必填，`tempo` 僅於起始與變更處記錄，無變更為 `null`；`multiRest` 歸屬個別**分部**；每個音符事件預留 `techniques: []`、`lyrics: []`、`slurStart: []`、`slurEnd: []`），摘要如下（取自設計規格草案）：
  ```jsonc
  {
    "format": "jianpu-project",
    "version": 1,
    "global": { "measures": [{ "no": 1, "time": [4, 4], "key": 0, "tempo": null, "barLeft": "normal", "barRight": "normal", "volta": null, "section": null }] },
    "parts": [{ "id": "pipa", "name": "琵琶", "octaveBase": "C4", "octaveShift": 0, "jianpuKey": [{ "from": 1, "mode": "follow" }], "measures": [] }]
  }
  ```
- [ ] 本機 HTTP Server 能同時提供靜態前端畫面與磁碟**專案檔**讀取 API（支援從頁面開啟指定 `.json` 並顯示專案狀態，遵守離線本機執行邊界）。
- [ ] 瀏覽器前端（`pnpm` + TypeScript + Vite）能依**專案檔**預設 `C4` 基準計算首調簡譜數字、高低音點、時值減時線／延長線與臨時升降記號（`♯`、`♭`、`♮`），並繪製具三欄頁首、頁碼與行首小節號的可讀 SVG 頁面。
- [ ] 補齊自動化測試：驗證 Encore PDF 轉換出的**專案檔**在《繁花》琵琶 347 小節與《小星星》多**分部**的小節數、原譜音高與調號變更皆與解析結果一致，且前端核心換算函式通過首調／升記號／降記號測試。
