# 01: 抽出儲存介面（前置重構）

**What to build:** 把編輯器中所有讀寫專案的呼叫收斂到同一個儲存介面後面，電腦版實作仍然是現有的 `server.py` API。使用者在電腦版的行為完全不變。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 編輯器核心不再直接呼叫 `/api` 路徑，全部經由儲存介面
- [ ] 電腦版列出、開啟、儲存專案的行為與改動前一致
- [x] 既有測試全部通過
