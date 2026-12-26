import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { deleteMeasureCommand, insertMeasureCommand } from './skeleton-edit';
import { groupGrandStaffCommand, ungroupGrandStaffCommand } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import {
	findInnerBarline,
	layoutMeasureWidths,
	type MeasureLine,
	type MeasureWidthFactors,
} from './measure-widths';
import { buildJianpuProject, createNoteEvent, createPart } from './project-builder';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import { applyStyleTemplate, createStyleTemplate } from './styles';
import type { JianpuProject, NoteEvent } from './types';
import { createWorkspace, type BarlineSelection, type Workspace } from './workspace';

const note = (step: 'C' | 'D' | 'E' | 'F' | 'G'): NoteEvent =>
	createNoteEvent({ type: 'note', pitches: [{ step, octave: 4, alter: 0 }], duration: '4' });

/** 兩個分部、八小節，每行固定四小節。 */
function sample(): JianpuProject {
	const nos = [1, 2, 3, 4, 5, 6, 7, 8];
	const project = buildJianpuProject({
		meta: { title: '寬度測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: nos.map((no) => ({
			no,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: no === 3 ? ('repeatStart' as const) : ('normal' as const),
			barRight: 'normal' as const,
			volta: null,
			section: null,
		})),
		parts: ['甲', '乙'].map((name) =>
			createPart({
				name,
				measures: nos.map((no) => ({
					no,
					multiRest: null,
					voices: [{ events: [note('C'), note('D'), note('E'), note('F')] }],
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
	project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 4 };
	return project;
}

function open(project = sample()): Workspace {
	const ws = createWorkspace();
	ws.loadProject(project);
	return ws;
}

const svgOf = (ws: Workspace): string => ws.getSnapshot().pagesSvg.join('');
const bar = (measureNo: number, side: 'left' | 'right' = 'right', partIdx = 0): BarlineSelection => ({
	kind: 'barline',
	partIdx,
	measureNo,
	side,
});

/** 各小節（依分部、小節順序）的左緣與寬度。 */
function boxes(svg: string): Array<{ no: number; x: number; width: number }> {
	return [
		...svg.matchAll(
			/class="measure-group[^"]*" data-measure-no="(\d+)"><rect x="([\d.]+)"[^>]*? width="([\d.]+)"/g,
		),
	].map((m) => ({ no: Number(m[1]), x: Number(m[2]), width: Number(m[3]) }));
}

/** 去掉指定小節的內容，用來確認其他小節完全沒變。 */
const without = (svg: string, nos: number[]): string =>
	svg
		.split('<g class="measure-group')
		.filter((chunk) => !nos.some((no) => chunk.startsWith(`" data-measure-no="${no}"`)))
		.join('|');

function lines(project: JianpuProject): MeasureLine[] {
	let out: MeasureLine[] = [];
	renderPartPagesSvg(project, 0, { onMeasureLines: (value) => (out = value) });
	return out;
}

describe('Ticket 17 拖動小節線', () => {
	beforeAll(async () => {
		await loadStaffBuilder();
	}, 30_000);

	it('只改變左右兩個小節，其他小節與整行寬度不變', () => {
		const ws = open();
		const before = svgOf(ws);
		expect(ws.commitDrag(bar(2), { dx: 15, dy: 40 })).toBe(true);
		const after = svgOf(ws);
		const [a, b] = [boxes(before), boxes(after)];
		expect(b[1]!.width - a[1]!.width).toBeCloseTo(15, 0);
		expect(b[2]!.width - a[2]!.width).toBeCloseTo(-15, 0);
		expect(b[2]!.x + b[2]!.width).toBeCloseTo(a[2]!.x + a[2]!.width, 0);
		expect(without(after, [2, 3])).toBe(without(before, [2, 3]));
	});

	it('行中反覆記號的左小節線等同前一小節的右小節線；行首不能拖，行尾的右側小節線可以拖', () => {
		const right = open();
		const left = open();
		expect(right.commitDrag(bar(2), { dx: -10, dy: 0 })).toBe(true);
		expect(left.commitDrag(bar(3, 'left'), { dx: -10, dy: 0 })).toBe(true);
		expect(boxes(svgOf(left))).toEqual(boxes(svgOf(right)));

		const ws = open();
		for (const target of [bar(1, 'left'), bar(5, 'left')]) {
			expect(ws.canDragBarline(target)).toBe(false);
			expect(ws.commitDrag(target, { dx: 20, dy: 0 })).toBe(false);
		}
		expect(ws.canDragBarline(bar(5))).toBe(true);
		expect(ws.canDragBarline(bar(8))).toBe(true);
		expect(ws.getSnapshot().canUndo).toBe(false);
	});

	it.each([
		[-9999, 0],
		[9999, 1],
	])('拖過頭（%d）時停在最小寬，預覽與結果一致', (dx, side) => {
		const ws = open();
		const before = boxes(svgOf(ws));
		const [row] = lines(sample());
		const limit = side === 0 ? row![1]!.min - row![1]!.width : row![2]!.width - row![2]!.min;
		ws.beginDrag({ target: bar(2), startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 });
		const preview = ws.moveDrag(dx, 30);
		expect(preview!.dxSvg).toBeCloseTo(limit, 5);
		expect(preview!.dySvg).toBe(0);
		expect(ws.endDrag(dx, 30)).toBe(true);
		const after = boxes(svgOf(ws));
		expect(after[2]!.x - before[2]!.x).toBeCloseTo(limit, 0);
		// 已到底，不能再往同方向拖
		expect(ws.commitDrag(bar(2), { dx, dy: 0 })).toBe(false);
	});

	it('縮到最窄時，增時線仍不碰到音符與小節線', () => {
		const project = sample();
		const half = createNoteEvent({
			type: 'note',
			pitches: [{ step: 'G', octave: 4, alter: 0 }],
			duration: '2',
		});
		project.parts[0]!.measures[1]!.voices[0]!.events = [half, structuredClone(half)];
		const ws = open(project);
		expect(ws.commitDrag(bar(2), { dx: -9999, dy: 0 })).toBe(true);
		const [, second] = svgOf(ws).split('<g class="measure-group').slice(1);
		const digits = [...second!.matchAll(/<text x="([\d.]+)"[^>]*>5</g)].map((m) => Number(m[1]));
		const dashes = [...second!.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="\2"/g)]
			.map((m) => [Number(m[1]), Number(m[3])] as const)
			.filter(([x1, x2]) => Math.abs(x2 - x1 - 7) < 0.2);
		expect(digits).toHaveLength(2);
		expect(dashes).toHaveLength(2);
		const box = boxes(svgOf(ws))[1]!;
		dashes.forEach(([x1, x2], i) => {
			expect(x1 - digits[i]!).toBeGreaterThan(3);
			expect((digits[i + 1] ?? box.x + box.width + 3) - x2).toBeGreaterThan(3);
		});
	});

	it('總譜所有分部一起動，且與分譜分開保存', () => {
		const project = sample();
		setPartNotationCommand(project, 1, { notation: 'staff', clef: 'treble' });
		const ws = open(project);
		const partBefore = svgOf(ws);
		ws.setViewMode('score');
		expect(ws.commitDrag(bar(2, 'right', 1), { dx: 12, dy: 0 })).toBe(true);
		const rows = svgOf(ws).split('<g class="score-part-row"').slice(1);
		expect(boxes(rows[0]!)).toEqual(boxes(rows[1]!));
		const saved = ws.getSnapshot().project!;
		expect(Object.keys(saved.layout.scoreMeasureWidths!)).toEqual(['2', '3']);
		expect(saved.parts.every((part) => part.measureWidths === undefined)).toBe(true);
		ws.setViewMode('part');
		expect(svgOf(ws)).toBe(partBefore);

		ws.commitDrag(bar(1), { dx: 8, dy: 0 });
		const next = ws.getSnapshot().project!;
		expect(Object.keys(next.parts[0]!.measureWidths!)).toEqual(['1', '2']);
		expect(next.parts[1]!.measureWidths).toBeUndefined();
	});

	it('一次拖動是一個復原步驟，復原與重做完全還原', () => {
		const ws = open();
		// 直接由專案重畫，不含選取標示
		const drawn = (): string => renderPartPagesSvg(ws.getSnapshot().project!, 0).join('');
		const before = drawn();
		const projectBefore = structuredClone(ws.getSnapshot().project);
		ws.beginDrag({ target: bar(2), startClientX: 0, startClientY: 0, scaleX: 0.5, scaleY: 0.5 });
		for (const x of [6, 12, 18, 24]) ws.moveDrag(x, 0);
		ws.endDrag(24, 0);
		const after = drawn();
		expect(after).not.toBe(before);
		ws.undo();
		expect(drawn()).toBe(before);
		expect(ws.getSnapshot().project).toEqual(projectBefore);
		expect(ws.getSnapshot().canUndo).toBe(false);
		ws.redo();
		expect(drawn()).toBe(after);
	});

	it('位移不超過門檻時視為點選，仍可選取小節線', () => {
		const ws = open();
		const before = svgOf(ws);
		ws.beginDrag({ target: bar(2), startClientX: 0, startClientY: 0, scaleX: 1, scaleY: 1 });
		expect(ws.moveDrag(3, 0)).toBeNull();
		// 上下晃動不算拖動
		expect(ws.moveDrag(3, 30)).toBeNull();
		expect(ws.endDrag(3, 30)).toBe(false);
		const sel = { kind: 'barline' as const, partIdx: 0, measureNo: 2, side: 'right' as const };
		ws.click(sel);
		expect(ws.getSnapshot().selection).toEqual(sel);
		expect(boxes(svgOf(ws))).toEqual(boxes(before));
	});

	it('重新換行後沿用倍率並填滿整行；再拖動時只動左右兩個小節', () => {
		const ws = open();
		ws.commitDrag(bar(2), { dx: 25, dy: 0 });
		const saved = ws.getSnapshot().project!;
		const reflowed = structuredClone(saved);
		reflowed.layout.barsPerLine = 2;
		const [row] = lines(reflowed);
		expect(row!.map((m) => m.no)).toEqual([1, 2]);
		expect(row![1]!.width).toBeGreaterThan(row![0]!.width + 20);
		const total = (items: MeasureLine): number => items.reduce((acc, m) => acc + m.width, 0);
		expect(total(row!)).toBeCloseTo(total(lines(saved)[0]!), 3);

		reflowed.layout.barsPerLine = 3;
		const again = open(reflowed);
		const before = svgOf(again);
		expect(again.commitDrag(bar(1), { dx: 10, dy: 0 })).toBe(true);
		expect(without(svgOf(again), [1, 2])).toBe(without(before, [1, 2]));
	});

	it('倍率隨專案檔保存；舊檔沒有欄位視為 1，無效值會移除', () => {
		const project = sample();
		const plain = renderPartPagesSvg(project, 0).join('');
		const ws = open(project);
		ws.commitDrag(bar(2), { dx: 20, dy: 0 });
		const saved = ws.getSnapshot().project!;
		const reopened = parseJianpuProjectJson(JSON.stringify(saved));
		expect(reopened.version).toBe(1);
		expect(renderPartPagesSvg(reopened, 0).join('')).toBe(renderPartPagesSvg(saved, 0).join(''));

		const raw = sample() as unknown as {
			parts: Array<Record<string, unknown>>;
			layout: Record<string, unknown>;
		};
		raw.parts[0]!['measureWidths'] = { 1: 0, 2: -3, 3: 'x', foo: 2, 4: null };
		raw.layout['scoreMeasureWidths'] = [1, 2];
		const cleaned = parseJianpuProjectJson(JSON.stringify(raw));
		expect(cleaned.parts[0]).not.toHaveProperty('measureWidths');
		expect(cleaned.layout).not.toHaveProperty('scoreMeasureWidths');
		expect(renderPartPagesSvg(cleaned, 0).join('')).toBe(plain);
	});

	it('套用樣式範本不會清掉或帶入總譜的小節寬度', () => {
		const ws = open();
		ws.setViewMode('score');
		ws.commitDrag(bar(2), { dx: 20, dy: 0 });
		const project = ws.getSnapshot().project!;
		const widths = structuredClone(project.layout.scoreMeasureWidths);
		const template = createStyleTemplate('範本', project.styles, project.layout);
		expect(template.layout).not.toHaveProperty('scoreMeasureWidths');
		applyStyleTemplate(project, template);
		expect(project.layout.scoreMeasureWidths).toEqual(widths);
		expect(renderScorePagesSvg(project).join('')).not.toContain('NaN');
	});

	it('行尾小節線只縮短最後一小節，其他小節寬度不變；拉回時不超過原本寬度', () => {
		const ws = open();
		const widthOf = (svg: string, no: number): number => boxes(svg).find((b) => b.no === no)!.width;
		const before = svgOf(ws);
		expect(ws.commitDrag(bar(8), { dx: -20, dy: 0 })).toBe(true);
		const after = svgOf(ws);
		for (const other of [1, 2, 3, 4, 5, 6, 7]) {
			expect(widthOf(after, other)).toBeCloseTo(widthOf(before, other), 1);
		}
		expect(widthOf(after, 8)).toBeCloseTo(widthOf(before, 8) - 20, 0);
		expect(ws.getSnapshot().project!.parts[0]!.lineEnds).toEqual({ 8: -20 });

		// 拉回超過原本寬度：停在原本寬度，縮短量清除
		expect(ws.commitDrag(bar(8), { dx: 999, dy: 0 })).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.lineEnds).toBeUndefined();
		expect(widthOf(svgOf(ws), 8)).toBeCloseTo(widthOf(before, 8), 0);
	});
});

describe('Ticket 18 小節寬度的還原與沿用', () => {
	const widened = (): JianpuProject => {
		const project = sample();
		project.parts[0]!.measureWidths = { 2: 1.4, 5: 0.8 };
		project.parts[1]!.measureWidths = { 3: 1.2 };
		project.layout.scoreMeasureWidths = { 2: 1.3, 8: 0.9 };
		return project;
	};
	const factorsOf = ({ parts, layout }: JianpuProject): unknown[] => [
		parts[0]!.measureWidths,
		parts[1]!.measureWidths,
		layout.scoreMeasureWidths,
	];
	const menuAt = (ws: Workspace, measureNo: number, partIdx = 0): { one: boolean; all: boolean } => {
		const { availability } = ws.openContextMenu({ partIdx, measureNo })!;
		return { one: availability.resetWidth, all: availability.resetAllWidths };
	};

	it('插入與刪除小節時，總譜與所有分譜的倍率跟著小節號移動', () => {
		const project = widened();
		insertMeasureCommand(project, 2);
		expect(factorsOf(project)).toEqual([{ 2: 1.4, 6: 0.8 }, { 4: 1.2 }, { 2: 1.3, 9: 0.9 }]);
		deleteMeasureCommand(project, 3);
		expect(factorsOf(project)).toEqual(factorsOf(widened()));
		insertMeasureCommand(project, 0);
		expect(factorsOf(project)).toEqual([{ 3: 1.4, 6: 0.8 }, { 4: 1.2 }, { 3: 1.3, 9: 0.9 }]);
		deleteMeasureCommand(project, 4);
		expect(factorsOf(project)).toEqual([{ 3: 1.4, 5: 0.8 }, undefined, { 3: 1.3, 8: 0.9 }]);
	});

	it('刪除數小節休止的第一小節後，剩下的休止沿用寬度', () => {
		const project = sample();
		const part = project.parts[0]!;
		part.measures[1]!.multiRest = 3;
		part.measureWidths = { 2: 1.5 };
		deleteMeasureCommand(project, 2);
		expect(part.measures[1]!.multiRest).toBe(2);
		expect(part.measureWidths).toEqual({ 2: 1.5 });
	});

	it.each([
		['上行', 0],
		['下行', 1],
	])('大譜表的休止開頭在%s時，刪除第一小節也沿用寬度', (_, restPart) => {
		const project = sample();
		expect(groupGrandStaffCommand(project, 0)).toBe(true);
		for (const part of project.parts.slice(0, 2)) {
			for (const measure of part.measures.slice(4, 7)) measure.voices = [{ events: [] }];
		}
		project.parts[restPart]!.measures[4]!.multiRest = 3;
		project.parts[0]!.measureWidths = { 5: 1.5 };
		deleteMeasureCommand(project, 5);
		expect(project.parts.slice(0, 2).map((part) => part.measureWidths)).toEqual([{ 5: 1.5 }, undefined]);
	});

	it('大譜表的另一行只休止一小節時，下一小節保留自己的寬度', () => {
		const project = sample();
		expect(groupGrandStaffCommand(project, 0)).toBe(true);
		const [upper, lower] = project.parts;
		upper!.measures[4]!.voices = [{ events: [] }];
		for (const measure of lower!.measures.slice(4, 6)) measure.voices = [{ events: [] }];
		lower!.measures[4]!.multiRest = 2;
		upper!.measureWidths = { 5: 1.5, 6: 0.7 };
		deleteMeasureCommand(project, 5);
		expect(upper!.measureWidths).toEqual({ 5: 0.7 });
	});

	it('右鍵可還原此小節，不影響其他檢視；可復原', () => {
		const ws = open(widened());
		expect(menuAt(ws, 1)).toEqual({ one: false, all: true });
		expect(ws.executeContextAction({ type: 'widthOp', op: 'resetOne' })).toBe(false);
		expect(menuAt(ws, 2)).toEqual({ one: true, all: true });
		expect(ws.executeContextAction({ type: 'widthOp', op: 'resetOne' })).toBe(true);
		expect(factorsOf(ws.getSnapshot().project!)).toEqual([{ 5: 0.8 }, { 3: 1.2 }, { 2: 1.3, 8: 0.9 }]);
		ws.undo();
		expect(factorsOf(ws.getSnapshot().project!)).toEqual(factorsOf(widened()));
	});

	it('全部還原只影響目前的分譜或總譜，版面回到未調整的樣子', () => {
		const ws = open(widened());
		menuAt(ws, 1);
		expect(ws.executeContextAction({ type: 'widthOp', op: 'resetAll' })).toBe(true);
		expect(svgOf(ws)).toBe(svgOf(open()));
		expect(menuAt(ws, 2)).toEqual({ one: false, all: false });
		ws.setViewMode('score');
		expect(menuAt(ws, 8)).toEqual({ one: true, all: true });
		expect(ws.executeContextAction({ type: 'widthOp', op: 'resetAll' })).toBe(true);
		expect(factorsOf(ws.getSnapshot().project!)).toEqual([undefined, { 3: 1.2 }, undefined]);
	});

	it.each([2, 3, 5, 8])('重新換行（每行 %d 小節）後沿用倍率，但不小於最小寬', (barsPerLine) => {
		const project = sample();
		project.layout.barsPerLine = barsPerLine;
		const total = lines(project).map((line) => line.reduce((sum, m) => sum + m.width, 0));
		project.parts[0]!.measureWidths = { 2: 1.3, 6: 0.01 };
		const adjusted = lines(project);
		adjusted.forEach((line, i) => {
			expect(line.reduce((sum, m) => sum + m.width, 0)).toBeCloseTo(total[i]!, 5);
			for (const m of line) expect(m.width).toBeGreaterThanOrEqual(m.min - 1e-6);
		});
		const byNo = new Map(adjusted.flat().map((m) => [m.no, m]));
		expect(byNo.get(2)!.width).toBeGreaterThan(byNo.get(1)!.width);
		expect(byNo.get(6)!.width).toBeCloseTo(byNo.get(6)!.min, 5);
	});

	it('大譜表共用第一個分部的倍率；解散後第二個分部恢復自己的倍率', () => {
		const project = widened();
		groupGrandStaffCommand(project, 0);
		const ws = open(project);
		ws.setActivePart(1);
		expect(menuAt(ws, 3, 1)).toEqual({ one: false, all: true });
		expect(menuAt(ws, 2, 1)).toEqual({ one: true, all: true });
		expect(ws.executeContextAction({ type: 'widthOp', op: 'resetOne' })).toBe(true);
		ws.mutate((proj) => insertMeasureCommand(proj, 1));
		ws.mutate((proj) => ungroupGrandStaffCommand(proj, 0));
		expect(factorsOf(ws.getSnapshot().project!).slice(0, 2)).toEqual([{ 6: 0.8 }, { 4: 1.2 }]);
	});
});

describe('行尾小節線（票 02）', () => {
	/** 三個等寬的小節，最後一個的最小寬為 20。 */
	const columns = [1, 2, 3].map((no) => ({
		no,
		weight: 1,
		minWidth: 20,
		clearWidth: () => 0,
	}));
	const measuresOf = (ends?: MeasureWidthFactors) =>
		layoutMeasureWidths(columns, 300, undefined, ends).measures;
	const total = (ends?: MeasureWidthFactors) => measuresOf(ends).reduce((sum, m) => sum + m.width, 0);

	it('縮短最後一小節只改它的寬度，其他小節不變，行長比可用寬度短', () => {
		const plain = measuresOf();
		const shorter = measuresOf({ 3: -40 });
		expect(shorter[0]!.width).toBeCloseTo(plain[0]!.width, 6);
		expect(shorter[1]!.width).toBeCloseTo(plain[1]!.width, 6);
		expect(shorter[2]!.width).toBeCloseTo(plain[2]!.width - 40, 6);
		expect(total({ 3: -40 })).toBeLessThan(300);
	});

	it('不會拉長超過整行的可用寬度；正值會被忽略', () => {
		const plain = measuresOf();
		expect(total({ 3: 60 })).toBeCloseTo(300, 6);
		expect(measuresOf({ 3: 60 })[2]!.width).toBeCloseTo(plain[2]!.width, 6);
		expect(measuresOf({ 3: -40 })[2]!.max).toBeCloseTo(plain[2]!.width, 6);
	});

	it('縮小時不低於最小寬', () => {
		expect(measuresOf({ 3: -999 })[2]!.width).toBe(20);
	});

	it('行首小節線不能拖，內部小節線與行尾的右側小節線可以拖', () => {
		const line = measuresOf();
		expect(findInnerBarline([line], { measureNo: 1, side: 'left' })).toBeNull();
		expect(findInnerBarline([line], { measureNo: 2, side: 'right' })).toMatchObject({ left: 1 });
		expect(findInnerBarline([line], { measureNo: 3, side: 'right' })).toMatchObject({ left: 2, end: true });
	});
});
