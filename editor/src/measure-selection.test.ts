import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { groupGrandStaffCommand } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { findMeasureAt, measureSelectionRects, type MeasureBox, type MeasureHit } from './measure-selection';
import { buildJianpuProject, createNoteEvent, createPart } from './project-builder';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, PartMeasure } from './types';
import { createWorkspace, type Workspace } from './workspace';

const quarters = () =>
	(['C', 'D', 'E', 'F'] as const).map((step) =>
		createNoteEvent({ type: 'note', pitches: [{ step, octave: 4, alter: 0 }], duration: '4' }),
	);

/** 每個分部 `count` 小節；`rest` 為第一個分部的數小節休止 `[起始小節, 長度]`。 */
function makeProject(partCount: number, count = 40, rest?: [number, number]): JianpuProject {
	return buildJianpuProject({
		meta: { title: '小節選取', composer: '', source: '', sourceApp: '' },
		globalMeasures: Array.from({ length: count }, (_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: 'normal' as const,
			volta: null,
			section: null,
		})),
		parts: Array.from({ length: partCount }, (_, p) =>
			createPart({
				id: `p${p + 1}`,
				name: `分部${p + 1}`,
				measures: Array.from({ length: count }, (_m, i): PartMeasure => {
					const inRest = p === 0 && rest && i + 1 >= rest[0] && i + 1 < rest[0] + rest[1];
					return {
						no: i + 1,
						multiRest: inRest && i + 1 === rest[0] ? rest[1] : null,
						voices: [{ events: inRest ? [] : quarters() }],
						dynamics: [],
						texts: [],
					};
				}),
			}),
		),
	});
}

function open(project: JianpuProject, viewMode: 'part' | 'score' = 'part'): Workspace {
	const ws = createWorkspace();
	ws.loadProject(project);
	ws.setViewMode(viewMode);
	return ws;
}

const boxOf = (ws: Workspace, no: number, partIdx = 0): MeasureBox =>
	ws.getSnapshot().measureBoxes.find((b) => b.partIdx === partIdx && no >= b.firstNo && no <= b.lastNo)!;

/** 以頁面座標點選；`above` 為點小節上方的範圍。 */
function hitOf(ws: Workspace, no: number, partIdx = 0, above = false): MeasureHit {
	const box = boxOf(ws, no, partIdx);
	const y = above ? box.barTop - 4 : box.barTop + 4;
	return findMeasureAt(ws.getSnapshot().measureBoxes, box.pageIdx, box.x + box.width / 2, y)!;
}

const click = (
	ws: Workspace,
	no: number,
	opts: { partIdx?: number; above?: boolean; shift?: boolean } = {},
) => ws.click(null, { shift: opts.shift, measure: hitOf(ws, no, opts.partIdx, opts.above) });

const selected = (ws: Workspace): [number[], number, number] | null => {
	const sel = ws.getSnapshot().measureSelection;
	return sel && [sel.partIdxs, sel.fromNo, sel.toNo];
};

beforeAll(async () => {
	await loadStaffBuilder();
});

describe('點選小節', () => {
	it.each(['jianpu', 'staff'] as const)('分譜與總譜都能選取（%s）', (notation) => {
		const project = makeProject(3);
		setPartNotationCommand(project, 1, { notation });
		const ws = open(project);
		ws.setActivePart(1);
		click(ws, 3, { partIdx: 1 });
		expect(selected(ws)).toEqual([[1], 3, 3]);
		ws.setViewMode('score');
		expect(selected(ws)).toEqual([[1], 3, 3]);
		click(ws, 5, { partIdx: 2 });
		expect(selected(ws)).toEqual([[2], 5, 5]);
		click(ws, 5, { above: true });
		expect(selected(ws)).toEqual([[0, 1, 2], 5, 5]);
	});

	it('總譜只有第一個分部上方的範圍選取所有分部', () => {
		const ws = open(makeProject(3), 'score');
		expect(hitOf(ws, 2, 0, true).allParts).toBe(true);
		expect(hitOf(ws, 2, 1, true)).toMatchObject({ allParts: false });
		expect(findMeasureAt(ws.getSnapshot().measureBoxes, 0, 1, 1)).toBeNull();
	});

	it('單一分部的分譜點上方只選該分部，隱藏的分部不選', () => {
		const project = makeProject(3);
		project.parts[1]!.showInScore = false;
		const ws = open(project);
		click(ws, 2, { above: true });
		expect(selected(ws)).toEqual([[0], 2, 2]);
		ws.setViewMode('score');
		click(ws, 2, { above: true });
		expect(selected(ws)).toEqual([[0, 2], 2, 2]);
	});

	it('大譜表點哪一行就選哪一行，工具列跟著切換；點上方兩行一起選', () => {
		const project = makeProject(2);
		groupGrandStaffCommand(project, 0);
		const ws = open(project);
		click(ws, 4, { partIdx: 1 });
		expect(selected(ws)).toEqual([[1], 4, 4]);
		expect(ws.getSnapshot().activePartIdx).toBe(1);
		click(ws, 4, { above: true });
		expect(selected(ws)).toEqual([[0, 1], 4, 4]);
	});

	it('點到元素時選取元素並取消小節選取；點空白處全部取消', () => {
		const ws = open(makeProject(1));
		const pitch = { kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 } as const;
		click(ws, 3);
		ws.click(pitch, { measure: hitOf(ws, 1) });
		expect(ws.getSnapshot().selection).toEqual(pitch);
		expect(selected(ws)).toBeNull();
		click(ws, 3);
		expect(ws.getSnapshot().selection).toBeNull();
		ws.click(null, { measure: null });
		expect(selected(ws)).toBeNull();
	});
});

describe('選取範圍', () => {
	it('Shift＋點選跨行、跨頁，方向不限，且不延伸到其他分部', () => {
		const ws = open(makeProject(3, 60), 'score');
		click(ws, 30, { partIdx: 1 });
		click(ws, 55, { partIdx: 2, shift: true });
		expect(selected(ws)).toEqual([[1], 30, 55]);
		expect(boxOf(ws, 55).pageIdx).toBeGreaterThan(boxOf(ws, 30).pageIdx);
		click(ws, 27, { shift: true });
		expect(selected(ws)).toEqual([[1], 27, 30]);
	});

	it('已選小節時，按住 Shift 點到音符也延伸範圍', () => {
		const ws = open(makeProject(1));
		click(ws, 3);
		const pitch = { kind: 'pitch', partIdx: 0, measureNo: 7, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 } as const;
		ws.click(pitch, { shift: true, measure: hitOf(ws, 7) });
		expect(selected(ws)).toEqual([[0], 3, 7]);
	});

	it('Shift＋→ 加到曲尾為止，Shift＋← 減到剩一小節，Esc 取消', () => {
		const ws = open(makeProject(1, 8));
		const press = (key: string, shiftKey = true) => ws.pressKey({ key, shiftKey });
		click(ws, 6);
		for (let i = 0; i < 4; i += 1) press('ArrowRight');
		expect(selected(ws)).toEqual([[0], 6, 8]);
		for (let i = 0; i < 4; i += 1) press('ArrowLeft');
		expect(selected(ws)).toEqual([[0], 6, 6]);
		expect(press('ArrowRight', false).handled).toBe(false);
		press('Escape', false);
		expect(selected(ws)).toBeNull();
	});

	it('數小節休止整段選取', () => {
		const ws = open(makeProject(1, 16, [5, 4]));
		click(ws, 6);
		expect(selected(ws)).toEqual([[0], 5, 8]);
		click(ws, 3, { shift: true });
		expect(selected(ws)).toEqual([[0], 3, 8]);
		click(ws, 4);
		ws.pressKey({ key: 'ArrowRight', shiftKey: true });
		expect(selected(ws)).toEqual([[0], 4, 8]);
		ws.pressKey({ key: 'ArrowLeft', shiftKey: true });
		expect(selected(ws)).toEqual([[0], 4, 4]);
	});
});

describe('選取與其他操作', () => {
	it('切換檢視、換分部、減少小節與復原後不留下畫面外的選取', () => {
		const ws = open(makeProject(3), 'score');
		click(ws, 3, { above: true });
		ws.setViewMode('part');
		expect(selected(ws)).toBeNull();
		click(ws, 3);
		ws.setActivePart(1);
		expect(selected(ws)).toBeNull();
		click(ws, 40, { partIdx: 1 });
		ws.mutate((proj) => {
			proj.global.measures.pop();
			for (const part of proj.parts) part.measures.pop();
			return true;
		});
		expect(selected(ws)).toEqual([[1], 39, 39]);
		ws.undo();
		expect(selected(ws)).toBeNull();
	});

	it('選取小節不改變畫出的樂譜，底色每行一塊', () => {
		const project = makeProject(2, 40);
		const ws = open(project, 'score');
		const before = ws.getSnapshot().pagesSvg.join();
		click(ws, 2, { above: true });
		click(ws, 12, { shift: true });
		const { measureSelection, measureBoxes, pagesSvg } = ws.getSnapshot();
		expect(pagesSvg.join()).toBe(before);
		expect(renderScorePagesSvg(project).join()).toBe(before);
		const lines = new Set(
			measureBoxes.filter((b) => b.firstNo >= 2 && b.lastNo <= 12).map((b) => `${b.pageIdx}:${b.lineIdx}`),
		);
		expect(lines.size).toBeGreaterThan(1);
		expect(measureSelectionRects(measureSelection!, measureBoxes)).toHaveLength(lines.size);
		expect(renderPartPagesSvg(project, 0).join()).not.toContain('measure-selection');
	});
});
