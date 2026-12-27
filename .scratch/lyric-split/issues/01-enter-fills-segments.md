# 01: Enter 批次填入歌詞分段

**What to build:** 在歌詞輸入框中以 `/` 分段，按 Enter 時，目前音符填第一段，其後每一段依序填入之後的音符，直到填完。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [ ] 輸入含 `/` 的歌詞後按 Enter，每段依序填入一個音符
- [ ] 覆蓋後面音符同一段（verse）的既有歌詞
- [ ] 只作用於目前的段數；`Shift+Enter` 仍是切到下一段
- [ ] `/` 不存入歌詞
- [ ] 音符不夠時填到最後一個音符為止，剩下的留在輸入框，狀態列顯示「歌詞尚未填完」
- [ ] 沒有 `/` 時 Enter 的行為與現況相同
