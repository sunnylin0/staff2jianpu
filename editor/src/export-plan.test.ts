import { describe, expect, it } from 'vitest';
import { canEmbedFormat, planExport } from './export-plan';
import type { JianpuProject, Part } from './types';

/** 測試用的最小專案：只填規劃會讀取的欄位（分部、譜表種類、大譜表分組、總譜顯示）。 */
function makeProject(parts: Array<Partial<Part> & { id: string }>): JianpuProject {
	return { parts: parts.map((p) => ({ name: p.id, notation: 'jianpu', ...p })) } as unknown as JianpuProject;
}

describe('匯出計畫', () => {
	it('canEmbedFormat 只有 PDF 與 SVG 可內嵌', () => {
		expect(canEmbedFormat('pdf')).toBe(true);
		expect(canEmbedFormat('svg')).toBe(true);
		expect(canEmbedFormat('png')).toBe(false);
		expect(canEmbedFormat('jpg')).toBe(false);
	});

	it('current 只規劃目前分部；索引無效時沒有視圖', () => {
		const proj = makeProject([{ id: 'a' }, { id: 'b' }]);
		const plan = planExport(proj, 1, { scope: 'current' });
		expect(plan.kind).toBe('parts');
		if (plan.kind === 'parts') expect(plan.views).toEqual([[1]]);
		const none = planExport(proj, 9, { scope: 'current' });
		if (none.kind === 'parts') expect(none.views).toEqual([]);
	});

	it('all 將大譜表的兩個分部合成一個視圖，依首個索引去重', () => {
		const proj = makeProject([
			{ id: 'a' },
			{ id: 'b', grandStaffId: 'g1' },
			{ id: 'c', grandStaffId: 'g1' },
			{ id: 'd' },
		]);
		const plan = planExport(proj, 0, { scope: 'all' });
		expect(plan.kind).toBe('parts');
		if (plan.kind === 'parts') expect(plan.views).toEqual([[0], [1, 2], [3]]);
	});

	it('score 只取 showInScore 不為 false 的分部', () => {
		const proj = makeProject([{ id: 'a' }, { id: 'b', showInScore: false }, { id: 'c', showInScore: true }]);
		const plan = planExport(proj, 0, { scope: 'score' });
		expect(plan.kind).toBe('score');
		if (plan.kind === 'score') expect(plan.partIndices).toEqual([0, 2]);
	});

	it('needsStaff 依範圍判斷：只有五線譜分部才要求載入繪圖模組', () => {
		const proj = makeProject([{ id: 'a' }, { id: 'b', notation: 'staff' }]);
		expect(planExport(proj, 0, { scope: 'current' }).needsStaff).toBe(false);
		expect(planExport(proj, 1, { scope: 'current' }).needsStaff).toBe(true);
		expect(planExport(proj, 0, { scope: 'all' }).needsStaff).toBe(true);
		expect(planExport(proj, 0, { scope: 'score' }).needsStaff).toBe(true);
	});

	it('canEmbed 只依格式回答，與範圍無關', () => {
		const plan = planExport(makeProject([{ id: 'a' }]), 0, { scope: 'all' });
		expect(plan.canEmbed('pdf')).toBe(true);
		expect(plan.canEmbed('png')).toBe(false);
	});
});
