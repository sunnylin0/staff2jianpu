import { describe, expect, it } from 'vitest';
import { pickFontKeys } from './export-mupdf';

describe('MuPDF 字型備援順序', () => {
	it('Arial, sans-serif（音符與和弦的預設）使用無襯線 Helvetica，不得落到 Times', () => {
		expect(pickFontKeys('Arial, sans-serif', true, false)[0]).toBe('helv_b');
		expect(pickFontKeys('Arial, sans-serif', false, false)[0]).toBe('helv');
	});

	it('Times New Roman, serif 仍使用襯線 Times', () => {
		expect(pickFontKeys("'Times New Roman', serif", false, true)[0]).toBe('times_i');
	});

	it('微軟正黑體與 Noto Sans TC 先用正黑備援', () => {
		expect(pickFontKeys("'Microsoft JhengHei', 'Noto Sans TC', sans-serif", false, false)[0]).toBe('sans_tc');
	});

	it('標楷體先用楷書', () => {
		expect(pickFontKeys("'DFKai-SB', 'KaiTi', serif", false, false)[0]).toBe('kai');
	});
});
