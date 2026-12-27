import { describe, expect, it } from 'vitest';
import { KEY_MODE_CHOICES, KEY_PICKER_CHOICES, KEY_TRANSPOSE_ITEMS } from './key-menu';

describe('調性清單（票 01，DOM 資料）', () => {
	it('清單為 15 個調，由 Cb 到 C#（-7 到 7），順序與圖示一致', () => {
		expect(KEY_PICKER_CHOICES.map((c) => c.label)).toEqual([
			'♭C',
			'♭G',
			'♭D',
			'♭A',
			'♭E',
			'♭B',
			'F',
			'C',
			'G',
			'D',
			'A',
			'E',
			'B',
			'♯F',
			'♯C',
		]);
		expect(KEY_PICKER_CHOICES.map((c) => c.key)).toEqual([
			-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7,
		]);
	});

	it('1= 下拉選單為「跟隨原譜」加上 15 個固定調', () => {
		expect(KEY_MODE_CHOICES).toHaveLength(16);
		expect(KEY_MODE_CHOICES[0]!.choice).toEqual({ mode: 'follow' });
		expect(KEY_MODE_CHOICES[1]!.choice).toEqual({ mode: 'fixed', key: -7 });
		expect(KEY_MODE_CHOICES[15]!.choice).toEqual({ mode: 'fixed', key: 7 });
	});
});

describe('升降音選項（票 04，DOM 資料）', () => {
	it('右鍵選單有上升半音、上升全音、下降半音、下降全音四項，依序為 +1、+2、-1、-2', () => {
		expect(KEY_TRANSPOSE_ITEMS.map((i) => i.label)).toEqual(['上升半音', '上升全音', '下降半音', '下降全音']);
		expect(KEY_TRANSPOSE_ITEMS.map((i) => i.semitones)).toEqual([1, 2, -1, -2]);
	});
});
