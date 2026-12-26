import { describe, expect, it } from 'vitest';
import { renumberLayoutData } from './measure-layout-scope';
import { scoreRowGapAt, setScoreRowGapCommand } from './score-row-gap';
import type { JianpuProject } from './types';

/** 只有組譜表行距需要的最小專案。 */
const blankProject = (): JianpuProject =>
	({
		format: 'jianpu-project',
		version: 1,
		meta: { title: 't', composer: '', source: 's', sourceApp: 'test' },
		global: { measures: [] },
		parts: [],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	}) as unknown as JianpuProject;

describe('組譜表行距', () => {
	it('沒有設定過的組譜表行距為 0', () => {
		expect(scoreRowGapAt(undefined, 5)).toBe(0);
		expect(scoreRowGapAt({ 1: 12 }, 5)).toBe(0);
	});

	it('設定後以該組第一個小節的小節號為鍵保存', () => {
		const project = blankProject();
		expect(setScoreRowGapCommand(project, 9, 14)).toBe(true);
		expect(project.layout.scoreRowGaps).toEqual({ 9: 14 });
		expect(scoreRowGapAt(project.layout.scoreRowGaps, 9)).toBe(14);
	});

	it('超出範圍時夾在允許的範圍內', () => {
		expect(scoreRowGapAt({ 1: 9999 }, 1)).toBe(200);
		expect(scoreRowGapAt({ 1: -9999 }, 1)).toBe(-40);
		expect(scoreRowGapAt({ 1: Number.NaN }, 1)).toBe(0);
	});

	it('設回 0 時移除該組的設定，沒有實際變動時回傳 false', () => {
		const project = blankProject();
		setScoreRowGapCommand(project, 3, 10);
		expect(setScoreRowGapCommand(project, 3, 0)).toBe(true);
		expect(project.layout.scoreRowGaps).toEqual({});
		expect(setScoreRowGapCommand(project, 3, 0)).toBe(false);
	});

	it('非有限數值不寫入', () => {
		const project = blankProject();
		expect(setScoreRowGapCommand(project, 2, Number.NaN)).toBe(false);
		expect(project.layout.scoreRowGaps).toBeUndefined();
	});
});

describe('增刪小節後組譜表行距重編號', () => {
	it('小節號映射後行距跟著該組移動，映射為 null 的組則移除', () => {
		const project = blankProject();
		project.layout.scoreRowGaps = { 3: 12, 7: 20 };
		renumberLayoutData(project, (no) => (no === 7 ? null : no + 2), 20);
		expect(project.layout.scoreRowGaps).toEqual({ 5: 12 });
	});
});

describe('增刪小節後行尾縮短量重編號', () => {
	it('行尾縮短量跟著小節移動', () => {
		const project = blankProject();
		project.layout.scoreLineEnds = { 3: -5 };
		renumberLayoutData(project, (no) => no + 2, 20);
		expect(project.layout.scoreLineEnds).toEqual({ 5: -5 });
	});
});
