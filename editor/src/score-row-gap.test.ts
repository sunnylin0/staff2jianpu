import { describe, expect, it } from 'vitest';
import { renumberLayoutData } from './measure-layout-scope';
import {
	partInnerRowGapAt,
	partRowGapAt,
	scoreInnerRowGapAt,
	scoreRowGapAt,
	setPartInnerRowGapCommand,
	setPartRowGapCommand,
	setScoreInnerRowGapCommand,
	setScoreRowGapCommand,
} from './score-row-gap';
import type { JianpuProject, Part } from './types';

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

/** 含兩個分部的最小專案（行距測試用）。 */
const twoPartProject = (): JianpuProject => {
	const project = blankProject();
	const part = (): Part => ({ measures: [] }) as unknown as Part;
	project.parts = [part(), part()];
	return project;
};

describe('分譜行距（每個分部各自保存）', () => {
	it('設定只改動該分部，另一個分部不受影響', () => {
		const project = twoPartProject();
		expect(setPartRowGapCommand(project, 0, 9, 14)).toBe(true);
		expect(project.parts[0]!.partRowGaps).toEqual({ 9: 14 });
		expect(project.parts[1]!.partRowGaps).toBeUndefined();
		expect(partRowGapAt(project.parts[0], 9)).toBe(14);
		expect(partRowGapAt(project.parts[1], 9)).toBe(0);
	});

	it('與總譜行距分開保存', () => {
		const project = twoPartProject();
		setPartRowGapCommand(project, 0, 9, 14);
		expect(project.layout.scoreRowGaps).toBeUndefined();
		setScoreRowGapCommand(project, 9, 30);
		expect(partRowGapAt(project.parts[0], 9)).toBe(14);
	});

	it('夾在範圍內，設回 0 移除，無效數值不寫入', () => {
		const project = twoPartProject();
		setPartRowGapCommand(project, 0, 1, 9999);
		expect(partRowGapAt(project.parts[0], 1)).toBe(200);
		expect(setPartRowGapCommand(project, 0, 1, 0)).toBe(true);
		expect(project.parts[0]!.partRowGaps).toEqual({});
		expect(setPartRowGapCommand(project, 0, 1, Number.NaN)).toBe(false);
		expect(setPartRowGapCommand(project, 7, 1, 5)).toBe(false);
	});
});

describe('組內行距', () => {
	it('總譜組內行距以「小節號:分部編號」為鍵，與組行距分開', () => {
		const project = twoPartProject();
		expect(setScoreInnerRowGapCommand(project, 9, 1, 12)).toBe(true);
		expect(project.layout.scoreInnerRowGaps).toEqual({ '9:1': 12 });
		expect(scoreInnerRowGapAt(project.layout.scoreInnerRowGaps, 9, 1)).toBe(12);
		expect(scoreInnerRowGapAt(project.layout.scoreInnerRowGaps, 9, 0)).toBe(0);
		expect(scoreRowGapAt(project.layout.scoreRowGaps, 9)).toBe(0);
	});

	it('分譜組內行距只改動該分部', () => {
		const project = twoPartProject();
		expect(setPartInnerRowGapCommand(project, 1, 9, -8)).toBe(true);
		expect(partInnerRowGapAt(project.parts[1], 9)).toBe(-8);
		expect(partInnerRowGapAt(project.parts[0], 9)).toBe(0);
		expect(setPartInnerRowGapCommand(project, 1, 9, -8)).toBe(false);
	});
});

describe('增刪小節後分譜與組內行距重編號', () => {
	it('分部行距與組內行距跟著小節移動；總譜組內行距的鍵也一起重編號', () => {
		const project = twoPartProject();
		project.parts[0]!.partRowGaps = { 3: 10 };
		project.parts[1]!.partInnerRowGaps = { 5: 6 };
		project.layout.scoreInnerRowGaps = { '3:1': 4 };
		renumberLayoutData(project, (no) => no + 2, 20);
		expect(project.parts[0]!.partRowGaps).toEqual({ 5: 10 });
		expect(project.parts[1]!.partInnerRowGaps).toEqual({ 7: 6 });
		expect(project.layout.scoreInnerRowGaps).toEqual({ '5:1': 4 });
	});
});

describe('行距範圍下限', () => {
	it('分譜行距下限為 -40，超出時夾在 -40', () => {
		const project = twoPartProject();
		expect(setPartRowGapCommand(project, 0, 1, -9999)).toBe(true);
		expect(partRowGapAt(project.parts[0], 1)).toBe(-40);
	});
});
