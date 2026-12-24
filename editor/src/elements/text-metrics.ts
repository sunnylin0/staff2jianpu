import type { LyricEntry } from '../types';

const NARROW_GLYPHS = new Set("iIl1|!.,;:'`- ");
const WIDE_GLYPHS = new Set('mwMW@#%&');

/** 依字型大小確定性估算文字像素寬度（供前置/歌詞剛體排版使用）。 */
export function estimateTextWidth(text: string, fontSize: number): number {
	let units = 0;
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cp > 0xff) {
			units += 1.0;
		} else if (NARROW_GLYPHS.has(ch)) {
			units += 0.36;
		} else if (WIDE_GLYPHS.has(ch)) {
			units += 0.82;
		} else {
			units += 0.56;
		}
	}
	return units * fontSize;
}

/** 依歌詞音節與延音狀態格式化譜面顯示字串。 */
export function formatLyricDisplayText(ly: LyricEntry): string {
	if (ly.extend) return '_';
	return ly.syllabic === 'begin' || ly.syllabic === 'middle' ? `${ly.text}-` : ly.text;
}
