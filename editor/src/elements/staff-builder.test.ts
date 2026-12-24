import { describe, expect, it } from 'vitest';
import { exportBundleWithMupdf } from '../export-mupdf';
import type { StaffSlot } from './staff-builder';

const { renderStaffLine } = await import('./staff-builder');

/** 含符槓、三連音、升降記號、附點與休止符的單行片段。 */
const FRAGMENT = 'X:1\nL:1/8\nM:4/4\nK:G clef=treble\n^CD (3EFG A3 z |';

/** 依序把元素排開，音符與休止符以固定間距放置，並記錄指定的 x。 */
function placeEvenly(slots: StaffSlot[], step: number): number[] {
	let x = 0;
	return slots.map((slot) => {
		x += slot.type === 'staff-extra' ? 0 : step;
		const placed = x;
		if (slot.type === 'staff-extra') x += slot.right + 6;
		return placed;
	});
}

/** 取出每個音符頭路徑的起點 x。 */
function noteheadStartXs(svg: string): number[] {
	return [...svg.matchAll(/<path\b[^>]*>/g)]
		.map((m) => m[0])
		.filter((tag) => tag.includes('class="abcjs-notehead'))
		.map((tag) => Number(/ d="M\s*(-?[\d.]+)/.exec(tag)![1]));
}

describe('五線譜轉接模組 — abcjs 內部模組', () => {
	it('提供各元素以拍點中心為準的左右寬', () => {
		let seen: StaffSlot[] = [];
		renderStaffLine(FRAGMENT, 600, (slots) => {
			seen = slots;
			return placeEvenly(slots, 40);
		});
		const notes = seen.filter((s) => s.type === 'note');
		expect(notes).toHaveLength(6);
		expect(seen.filter((s) => s.type === 'rest')).toHaveLength(1);
		expect(seen.filter((s) => s.type === 'bar')).toHaveLength(1);
		for (const slot of seen) {
			expect(Number.isFinite(slot.left) && Number.isFinite(slot.right)).toBe(true);
		}
		// 升記號只加寬左側，附點只加寬右側
		expect(notes[0]!.left).toBeGreaterThan(notes[1]!.left + 4);
		expect(notes[5]!.right).toBeGreaterThan(notes[1]!.right + 2);
	});

	it('音符頭跟著指定的 x 移動，且輸出不含 NaN', () => {
		const render = (step: number) => renderStaffLine(FRAGMENT, 600, (slots) => placeEvenly(slots, step));
		const narrow = noteheadStartXs(render(30).svg);
		const wide = noteheadStartXs(render(50).svg);
		expect(narrow).toHaveLength(6);
		narrow.forEach((x, i) => expect(wide[i]! - x).toBeCloseTo((i + 1) * 20, 1));

		const { svg, width, height } = render(50);
		expect(svg).not.toMatch(/NaN|undefined|Infinity/);
		expect(svg).toContain('abcjs-beam-elem');
		expect(svg).toContain('>3</tspan>');
		expect(width).toBe(600);
		expect(height).toBeGreaterThan(30);
	});

	it('位置數量不符或非有限值時直接報錯', () => {
		expect(() => renderStaffLine(FRAGMENT, 600, () => [1])).toThrow(/位置/);
		expect(() => renderStaffLine(FRAGMENT, 600, (slots) => slots.map(() => Number.NaN))).toThrow(/位置/);
	});

	it('輸出可由既有 MuPDF 流程轉成 PDF', () => {
		const { svg } = renderStaffLine(FRAGMENT, 600, (slots) => placeEvenly(slots, 45));
		const out = exportBundleWithMupdf({
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			archiveName: 'staff',
			items: [{ name: 'staff', svgs: [svg] }],
		});
		expect(new TextDecoder('latin1').decode(out.data.slice(0, 5))).toBe('%PDF-');
	});
});
