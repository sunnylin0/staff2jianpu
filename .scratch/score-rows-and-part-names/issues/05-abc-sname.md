# 05: ABC 匯出入子名稱 sname

**What to build:** ABC 匯出時，把分部子名稱寫在該分部第一個聲部，格式為 `sname="..."`（與 `name="..."` 同一行）；匯入時讀回子名稱。

**Blocked by:** 04

**Status:** ready-for-agent

- [ ] 匯出的 ABC 在該分部第一個聲部寫入 `sname="..."`
- [ ] 子名稱留空時不寫 `sname`
- [ ] 匯入 ABC 時讀回 `sname`，並存入分部的子名稱欄位
- [ ] 匯出再匯入後子名稱與名稱都保留
- [ ] 既有 ABC（沒有 `sname`）匯入後行為不變
