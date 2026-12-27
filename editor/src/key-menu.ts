import { keySignatureLabel } from './theory';

/** 調號範圍 -7（♭C）到 7（♯C），即 15 個調。 */
const FIXED_KEYS = Array.from({ length: 15 }, (_, i) => i - 7);

export type KeyModeChoice = { mode: 'follow' } | { mode: 'fixed'; key: number };

/** 簡譜調性模式下拉選單：「跟隨原譜」加上 15 個固定調。 */
export const KEY_MODE_CHOICES: Array<{ label: string; choice: KeyModeChoice }> = [
	{ label: '跟隨原譜（首調）', choice: { mode: 'follow' } },
	...FIXED_KEYS.map((k) => ({
		label: `固定 1 = ${keySignatureLabel(k)}`,
		choice: { mode: 'fixed' as const, key: k },
	})),
];

/** 點選 `1=` 標籤時打開的調性清單（15 個調，依圖示順序）。 */
export const KEY_PICKER_CHOICES: Array<{ label: string; key: number }> = FIXED_KEYS.map((k) => ({
	label: keySignatureLabel(k),
	key: k,
}));

/** 右鍵選單中的升降音選項；`semitones` 為半音數，負值為降。 */
export const KEY_TRANSPOSE_ITEMS: Array<{ label: string; semitones: number }> = [
	{ label: '上升半音', semitones: 1 },
	{ label: '上升全音', semitones: 2 },
	{ label: '下降半音', semitones: -1 },
	{ label: '下降全音', semitones: -2 },
];
