# 06: Encore PDF 的段落標題放在正確的小節

**What to build:** 網頁匯入《繁花》曲笛 PDF 時，「(一) 桃花開」放在第 6 小節，與其他四個分部和 Python 解析相同。目前放在第 16 小節：mupdf 把標題與旁邊的休止符字元併成同一列，網頁版用整列的範圍判斷屬於哪一行，結果掛到下一行（已確認成因，`main` 就有）。

**Blocked by:** 無，可直接開始

**Status:** ready-for-agent

- [ ] 文字的位置只依文字本身的字元判斷，不受同列的音樂符號影響。
- [ ] 五份《繁花》與《小星星》PDF 的 Python 與網頁版解析結果一致，`tests/test_encore_parity.py` 通過。
- [ ] 格式對照表、規格或使用說明有提到的地方同步更新，handoff 的對應項目打勾。
- [ ] `pnpm run check` 全數通過。
