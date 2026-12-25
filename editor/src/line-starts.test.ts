import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { groupGrandStaffCommand } from './grand-staff';
import { moveBetweenLines, normalizeLineStarts } from './line-starts';
import type { MeasureHit } from './measure-selection';
import { reorderPart } from './multipart';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import { replaceLayout } from './styles';
import type { JianpuProject } from './types';
import { createWorkspace, type Workspace } from './workspace';

let sampleJson = '';
/** 小星星：26 小節，總譜每行 4 小節，最後一行 2 小節。 */
const littleStar = (): JianpuProject => parseJianpuProjectJson(sampleJson);

function open(project = littleStar(), viewMode: 'part' | 'score' = 'score'): Workspace {
	const ws = createWorkspace();
	ws.loadProject(project);
	ws.setViewMode(viewMode);
	return ws;
}

/** 由畫面上的小節位置算出每行的欄數。 */
function lineCounts(ws: Workspace): number[] {
	const { measureBoxes } = ws.getSnapshot();
	const partIdx = measureBoxes[0]!.partIdx;
	const lines = new Map<string, number>();
	for (const b of measureBoxes.filter((box) => box.partIdx === partIdx)) {
		const key = `${b.pageIdx}:${b.lineIdx}`;
		lines.set(key, (lines.get(key) ?? 0) + 1);
	}
	return [...lines.values()];
}

function select(ws: Workspace, no: number, shift = false): void {
	const box = ws.getSnapshot().measureBoxes.find((b) => no >= b.firstNo && no <= b.lastNo)!;
	const measure: MeasureHit = { box, allParts: false };
	ws.click(null, { shift, measure });
}

const move = (ws: Workspace, dir: 'Left' | 'Right') => ws.pressKey({ key: `Arrow${dir}`, ctrlKey: true });

beforeAll(async () => {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，前端專案本身未依賴 @types/node
	const fs = (await import('node:fs')) as { readFileSync(path: URL, encoding: 'utf-8'): string };
	sampleJson = fs.readFileSync(
		new URL('../public/samples/little-star.jianpu.json', import.meta.url),
		'utf-8',
	);
	await loadStaffBuilder();
});

describe('moveBetweenLines', () => {
	it.each([
		// 規格 0004 第 6.1 節
		[[4, 4, 4, 4], 1, -1, [5, 4, 4, 3]],
		[[4, 4, 4, 4], 1, 1, [4, 3, 4, 4, 1]],
		[[4, 3, 4, 4, 1], 1, 1, [4, 2, 4, 4, 2]],
		[[4, 4, 4, 2], 1, 1, [4, 3, 4, 3]],
		[[5, 4, 4, 3], 3, -1, [5, 4, 5, 2]],
		[[3, 1, 4, 4], 1, -1, [4, 4, 4]],
		// 規格 0004 第 6.2 節
		[[4, 4], 0, -1, null],
		[[4, 4], 1, 1, [4, 3, 1]],
		[[4, 1], 1, 1, null],
		[[4, 1], 1, -1, [5]],
		[[4, 4, 1], 1, -1, [5, 4]],
		[[3, 1, 4, 4], 1, 1, [3, 4, 4, 1]],
	] as const)('%j 第 %i 行（由 0 起算）移動 %i → %j', (counts, index, dir, expected) => {
		expect(moveBetweenLines(counts, index, dir)).toEqual(expected);
	});
});

describe('用 Ctrl＋←／→ 調整每行小節數', () => {
	it('總譜可以排出 5、4、5，復原一次還原一步', () => {
		const ws = open();
		expect(lineCounts(ws)).toEqual([4, 4, 4, 4, 4, 4, 2]);
		select(ws, 6);
		expect(move(ws, 'Left')).toEqual({ handled: true, mutated: true });
		expect(lineCounts(ws)).toEqual([5, 4, 4, 4, 4, 4, 1]);
		select(ws, 15);
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([5, 4, 5, 4, 4, 4]);
		ws.undo();
		expect(lineCounts(ws)).toEqual([5, 4, 4, 4, 4, 4, 1]);
		ws.undo();
		expect(lineCounts(ws)).toEqual([4, 4, 4, 4, 4, 4, 2]);
		expect(ws.getSnapshot().project!.layout.scoreLineStarts).toBeUndefined();
	});

	it('移動後選取留在原小節；範圍跨行時以最後點的小節為準', () => {
		const ws = open();
		select(ws, 2);
		select(ws, 10, true);
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([4, 5, 4, 4, 4, 4, 1]);
		expect(ws.getSnapshot().measureSelection).toMatchObject({ fromNo: 2, toNo: 10, focusNo: 10 });
		// 從尾端縮到第二行後，改以新的尾端為準
		for (let i = 0; i < 2; i += 1) ws.pressKey({ key: 'ArrowLeft', shiftKey: true });
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([5, 5, 4, 4, 4, 4]);
	});

	it('第一行按 Ctrl＋← 沒有動作；最後一行按 Ctrl＋→ 另起一行，剩一小節時沒有動作', () => {
		const ws = open();
		select(ws, 1);
		expect(move(ws, 'Left')).toEqual({ handled: true, mutated: false });
		expect(ws.getSnapshot().canUndo).toBe(false);
		select(ws, 26);
		move(ws, 'Right');
		expect(lineCounts(ws)).toEqual([4, 4, 4, 4, 4, 4, 1, 1]);
		expect(move(ws, 'Right').mutated).toBe(false);
	});

	it('不跨過手動換頁', () => {
		const project = littleStar();
		project.parts[1]!.measures[12]!.pageBreak = true;
		const ws = open(project);
		select(ws, 13);
		expect(move(ws, 'Left').mutated).toBe(false);
		select(ws, 6);
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([5, 4, 3, 4, 4, 4, 2]);
		select(ws, 12);
		move(ws, 'Right');
		expect(lineCounts(ws)).toEqual([5, 4, 2, 1, 4, 4, 4, 2]);
	});

	it('放不下時照使用者的安排，並回報放不下的行', () => {
		const ws = open();
		select(ws, 5);
		for (let i = 0; i < 12; i += 1) {
			select(ws, lineCounts(ws)[0]! + 1);
			move(ws, 'Left');
		}
		expect(lineCounts(ws)[0]).toBe(16);
		expect(ws.getSnapshot().crowdedLines[0]).toEqual({ firstMeasureNo: 1, lastMeasureNo: 16 });
	});

	it('總譜與各分譜互不影響，還原只作用於目前的檢視', () => {
		const ws = open();
		select(ws, 6);
		move(ws, 'Left');
		ws.setViewMode('part');
		const partLines = lineCounts(ws);
		expect(
			ws.openContextMenu({ partIdx: ws.getSnapshot().activePartIdx, measureNo: 6 })?.availability.resetLines,
		).toBe(false);
		select(ws, 6);
		move(ws, 'Right');
		expect(lineCounts(ws)).not.toEqual(partLines);
		ws.setActivePart(1);
		expect(
			ws.openContextMenu({ partIdx: ws.getSnapshot().activePartIdx, measureNo: 6 })?.availability.resetLines,
		).toBe(false);
		ws.setActivePart(0);
		expect(
			ws.openContextMenu({ partIdx: ws.getSnapshot().activePartIdx, measureNo: 6 })?.availability.resetLines,
		).toBe(true);
		expect(ws.executeContextAction({ type: 'resetLines' })).toBe(true);
		expect(lineCounts(ws)).toEqual(partLines);
		ws.setViewMode('score');
		expect(lineCounts(ws).slice(0, 2)).toEqual([5, 4]);
	});

	it('大譜表的兩行共用一組，對調上下行後仍保留', () => {
		const project = littleStar();
		groupGrandStaffCommand(project, 1);
		const ws = open(project, 'part');
		ws.setActivePart(2);
		select(ws, 6);
		move(ws, 'Left');
		const adjusted = lineCounts(ws);
		expect(ws.getSnapshot().project!.parts[1]!.lineStarts).toBeDefined();
		ws.setActivePart(1);
		expect(lineCounts(ws)).toEqual(adjusted);
		ws.mutate((proj) => reorderPart(proj, 1, 2));
		expect(lineCounts(ws)).toEqual(adjusted);
	});

	it('五線譜分部也能調整，數小節休止整段移動', () => {
		const project = littleStar();
		const [part] = project.parts;
		setPartNotationCommand(project, 0, { notation: 'staff' });
		for (const m of part!.measures.slice(4, 8)) m.voices = [{ events: [] }];
		part!.measures[4]!.multiRest = 4;
		for (const m of part!.measures) m.sysBreak = false;
		part!.measures[4]!.manualBreak = true;
		part!.measures[8]!.manualBreak = true;
		const ws = open(project, 'part');
		expect(lineCounts(ws).slice(0, 2)).toEqual([4, 1]);
		select(ws, 6);
		move(ws, 'Left');
		expect(lineCounts(ws)[0]).toBe(5);
		const { measureBoxes } = ws.getSnapshot();
		expect(measureBoxes[4]).toMatchObject({ lineIdx: 0, firstNo: 5, lastNo: 8 });
	});

	it('存檔重開與變更版面設定後換行相同，無效的值會略過', () => {
		const ws = open();
		select(ws, 6);
		move(ws, 'Left');
		const adjusted = lineCounts(ws);
		const saved = JSON.stringify(ws.getSnapshot().project);
		expect(lineCounts(open(parseJianpuProjectJson(saved)))).toEqual(adjusted);
		ws.mutate((proj) => {
			replaceLayout(proj, { ...proj.layout, scoreLineStarts: undefined, lineBreakMode: 'auto' });
			return true;
		});
		expect(lineCounts(ws)).toEqual(adjusted);
		expect(normalizeLineStarts([5, 1, 5, 0, -2, 1.5, '9', null])).toEqual([1, 5]);
		expect(normalizeLineStarts([])).toBeUndefined();
		expect(normalizeLineStarts({ 1: 5 })).toBeUndefined();
	});
});

describe('調整後的手動換行、增刪與補小節', () => {
	/** 總譜調整成 5、4、5、4、4、4。 */
	function openAdjusted(project = littleStar()): Workspace {
		const ws = open(project);
		select(ws, 6);
		move(ws, 'Left');
		select(ws, 15);
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([5, 4, 5, 4, 4, 4]);
		return ws;
	}
	const menu = (ws: Workspace, measureNo: number) =>
		ws.openContextMenu({ partIdx: ws.getSnapshot().activePartIdx, measureNo });
	const toggle = (ws: Workspace, measureNo: number): boolean => {
		menu(ws, measureNo);
		return ws.executeContextAction({ type: 'toggleSysBreak' });
	};
	const measureOp = (ws: Workspace, measureNo: number, op: 'insertAfter' | 'delete'): boolean => {
		menu(ws, measureNo);
		return ws.executeContextAction({ type: 'measureOp', op });
	};

	it('新設的手動換行會生效，也可以取消；只影響目前的檢視', () => {
		const ws = openAdjusted();
		const marks = JSON.stringify(ws.getSnapshot().project!.parts);
		expect(menu(ws, 8)?.sysBreakLabel).toBe('設定手動換行');
		expect(toggle(ws, 8)).toBe(true);
		expect(lineCounts(ws)).toEqual([5, 2, 2, 5, 4, 4, 4]);
		expect(menu(ws, 8)?.sysBreakLabel).toBe('取消手動換行');
		expect(toggle(ws, 8)).toBe(true);
		expect(lineCounts(ws)).toEqual([5, 4, 5, 4, 4, 4]);
		expect(JSON.stringify(ws.getSnapshot().project!.parts)).toBe(marks);
		ws.undo();
		expect(lineCounts(ws)).toEqual([5, 2, 2, 5, 4, 4, 4]);
	});

	it('第一小節與換頁處不能切換換行，也不留下復原紀錄', () => {
		const project = littleStar();
		project.parts[0]!.measures[14]!.pageBreak = true;
		const ws = open(project);
		select(ws, 6);
		move(ws, 'Left');
		const lines = lineCounts(ws);
		for (const no of [1, 15]) expect(toggle(ws, no)).toBe(false);
		expect(lineCounts(ws)).toEqual(lines);
		ws.undo();
		expect(ws.getSnapshot().canUndo).toBe(false);
	});

	it('原有的換行標記保留，還原自動換行後恢復', () => {
		const project = littleStar();
		project.parts[0]!.measures[6]!.manualBreak = true;
		const original = lineCounts(open(structuredClone(project)));
		const ws = open(project);
		select(ws, 1);
		move(ws, 'Right');
		expect(lineCounts(ws)).not.toEqual(original);
		toggle(ws, 3);
		menu(ws, 1);
		ws.executeContextAction({ type: 'resetLines' });
		expect(lineCounts(ws)).toEqual(original);
	});

	it.each([
		['insertAfter', 7, [5, 5, 5, 4, 4, 4]],
		['insertAfter', 9, [5, 5, 5, 4, 4, 4]],
		['insertAfter', 26, [5, 4, 5, 4, 4, 5]],
		['delete', 7, [5, 3, 5, 4, 4, 4]],
		['delete', 6, [5, 3, 5, 4, 4, 4]],
		['delete', 1, [4, 4, 5, 4, 4, 4]],
		['delete', 26, [5, 4, 5, 4, 4, 3]],
	] as const)('%s 第 %i 小節後只有那一行改變', (op, no, expected) => {
		const ws = openAdjusted();
		expect(measureOp(ws, no, op)).toBe(true);
		expect(lineCounts(ws)).toEqual(expected);
		ws.undo();
		expect(lineCounts(ws)).toEqual([5, 4, 5, 4, 4, 4]);
	});

	it('刪除某行唯一的小節後，該行消失，其他行不變', () => {
		const ws = openAdjusted();
		toggle(ws, 7);
		expect(lineCounts(ws)).toEqual([5, 1, 3, 5, 4, 4, 4]);
		measureOp(ws, 6, 'delete');
		expect(lineCounts(ws)).toEqual([5, 3, 5, 4, 4, 4]);
	});

	it('在總譜增刪小節時，分譜的設定也跟著正確的小節', () => {
		const ws = open(littleStar(), 'part');
		select(ws, 6);
		move(ws, 'Left');
		const [first, second, third, ...rest] = lineCounts(ws);
		ws.setViewMode('score');
		measureOp(ws, 2, 'insertAfter');
		ws.setViewMode('part');
		expect(lineCounts(ws)).toEqual([first! + 1, second, third, ...rest]);
	});

	it('貼上時補在曲尾的小節，先補滿最後一行再另起新行', () => {
		const ws = open();
		select(ws, 23);
		move(ws, 'Right');
		// 最後兩行為 3、3
		const lines = lineCounts(ws);
		expect(lines).toEqual([4, 4, 4, 4, 4, 3, 3]);
		select(ws, 6);
		move(ws, 'Left');
		expect(lineCounts(ws)).toEqual([5, 4, 4, 4, 4, 3, 2]);
		select(ws, 1);
		select(ws, 6, true);
		ws.pressKey({ key: 'c', ctrlKey: true });
		select(ws, 26);
		ws.pressKey({ key: 'v', ctrlKey: true });
		expect(lineCounts(ws)).toEqual([5, 4, 4, 4, 4, 3, 3, 3, 1]);
		ws.undo();
		expect(lineCounts(ws)).toEqual([5, 4, 4, 4, 4, 3, 2]);
	});

	it('分譜的曲尾是數小節休止時，補上的小節也依規則排列', () => {
		const project = littleStar();
		const [part] = project.parts;
		for (const m of part!.measures.slice(22)) m.voices = [{ events: [] }];
		part!.measures[22]!.multiRest = 4;
		part!.lineStarts = [1, 5, 9, 13, 17, 21];
		const ws = open(project, 'part');
		expect(lineCounts(ws)).toEqual([4, 4, 4, 4, 4, 3]);
		select(ws, 1);
		select(ws, 3, true);
		ws.pressKey({ key: 'c', ctrlKey: true });
		// 在第二個分部補小節時，第一個分部接著休止，行數不變
		ws.setActivePart(1);
		select(ws, 26);
		ws.pressKey({ key: 'v', ctrlKey: true });
		ws.setActivePart(0);
		expect(lineCounts(ws)).toEqual([4, 4, 4, 4, 4, 3]);
		expect(ws.getSnapshot().measureBoxes.at(-1)).toMatchObject({ firstNo: 23, lastNo: 28 });
	});
});
