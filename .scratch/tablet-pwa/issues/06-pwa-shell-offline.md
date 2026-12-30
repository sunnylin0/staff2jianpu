# 06: PWA 外殼與離線快取

**What to build:** 編輯器可安裝到平板主畫面，首次載入後離線也能開啟，並能在離線時編輯與匯出 PDF。

**Blocked by:** None (can start immediately)

**Status:** ready-for-agent

- [x] 提供 manifest 與圖示，可加入主畫面
- [x] 首次載入後關閉網路仍可開啟編輯器
- [x] 所有資源（包含 MuPDF WASM 與字型 Iansui）預先快取
- [x] 離線時匯出 PDF 可成功
- [ ] 有新版本時顯示更新提示

## 實機回報（2026-12-31）

- Android 可安裝到主畫面。
- 首次載入後離線可開啟編輯器，也可開啟「小星星」範例。
- 離線匯出 PDF 與更新提示尚未測試。
- Android 實測：關閉 Wi-Fi 後可匯出 PDF、SVG，也可開啟 PDF、SVG 與 zip 檔。
- 新版部署尚未進行，更新提示尚未測試。
