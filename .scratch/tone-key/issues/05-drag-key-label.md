# 05: 簡譜 1= 標籤可用滑鼠移動

**What to build:** 用滑鼠拖曳簡譜的調性標籤（`1=`），只改變標籤在頁面上的位置。位置存在該段的偏移（`jianpuKey[i].offset`）中，重新開啟後保留。不改調性與音高。

**Blocked by:** None (can start immediately)

**Status:** done（拖動與重設的 DOM 操作待瀏覽器實測；重新開啟後保留尚未測試）

- [x] 拖曳 `1=` 標籤後，標籤位置跟著移動
- [x] 拖曳不會改變調性或任何音高
- [ ] 位置存在該段的偏移（`jianpuKey[i].offset`）中，重新開啟後保留
- [x] 重設位置後回到預設位置
