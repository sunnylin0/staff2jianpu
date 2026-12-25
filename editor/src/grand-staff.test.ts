import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand, setPitchDegreeCommand, type EditorSelection } from './editor';
import { mergeEmbeddedProjects, sliceProjectForParts } from './embedded-project';
import { groupGrandStaffCommand, partViewIndices, ungroupGrandStaffCommand } from './grand-staff';
import { measureColumns } from './multi-rest';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { deletePart, mergeIncomingPartsIntoProject, reorderPart } from './multipart';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { buildExportPayload } from './score-export';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, NoteEvent, PartMeasure } from './types';
import { createWorkspace, type Workspace } from './workspace';

const note = (
	step: 'C' | 'D' | 'E' | 'G',
	octave: number,
	duration: NoteEvent['duration'] = '4',
): NoteEvent => createNoteEvent({ type: 'note', pitches: [{ step, octave, alter: 0 }], duration });
const quarters = (octave: number): NoteEvent[] => [0, 1, 2, 3].map(() => note('C', octave));
const halves = (octave: number): NoteEvent[] => [note('E', octave, '2'), note('G', octave, '2')];

/** 每個分部以小節內容列出；數字代表從該小節開始的數小節休止。 */
type Row = Array<NoteEvent[] | number>;
function project(rows: Row[]): JianpuProject {
	const count = rows[0]!.length;
	return buildJianpuProject({
		meta: { title: '大譜表測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: Array.from({ length: count }, (_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: i === count - 1 ? ('final' as const) : ('normal' as const),
			volta: null,
			section: null,
		})),
		parts: rows.map((row, p) =>
			createPart({
				id: `p${p + 1}`,
				name: `分部${p + 1}`,
				measures: row.map((content, i): PartMeasure => ({
					no: i + 1,
					multiRest: typeof content === 'number' && content > 1 ? content : null,
					voices: [{ events: typeof content === 'number' ? [] : structuredClone(content) }],
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
}

/** 上行高音、下行低音的大譜表。 */
function piano(
	rows: Row[] = [
		[quarters(5), halves(5)],
		[halves(3), quarters(3)],
	],
): JianpuProject {
	const proj = project(rows);
	setPartNotationCommand(proj, 0, { notation: 'staff', clef: 'treble' });
	setPartNotationCommand(proj, 1, { notation: 'staff', clef: 'bass' });
	groupGrandStaffCommand(proj, 0);
	return proj;
}

const rowsOf = (svg: string): string[] => svg.split('<g class="score-part-row"').slice(1);
const barXs = (row: string): string[] => [...row.matchAll(/data-at0-x="([\d.]+)"/g)].map((m) => m[1]!);
const noteCenters = (row: string): Map<string, number> =>
	new Map(
		[
			...row.matchAll(
				/data-measure-no="(\d+)" data-voice-idx="0" data-event-idx="(\d+)" data-pitch-idx="0"><rect class="staff-hit" x="([\d.]+)" y="[\d.-]+" width="([\d.]+)"/g,
			),
		].map((m) => [`${m[1]}:${m[2]}`, Number(m[3]) + Number(m[4]) / 2]),
	);
const groupIds = (proj: JianpuProject): Array<string | undefined> => proj.parts.map((p) => p.grandStaffId);

async function open(proj: JianpuProject): Promise<Workspace> {
	const workspace = createWorkspace();
	workspace.loadProject(proj);
	await Promise.resolve();
	return workspace;
}

describe('大譜表的分組', () => {
	it('與下一個分部成組、解散，並可復原；已成組的分部不能再加入其他組', async () => {
		const ws = await open(project([[quarters(5)], [quarters(3)], [quarters(4)]]));
		expect(ws.mutate((proj) => groupGrandStaffCommand(proj, 0))).toBe(true);
		const grouped = (): number[] => partViewIndices(ws.getSnapshot().project!, 1);
		expect(grouped()).toEqual([0, 1]);
		expect(ws.mutate((proj) => groupGrandStaffCommand(proj, 1))).toBe(false);
		expect(ws.mutate((proj) => groupGrandStaffCommand(proj, 2))).toBe(false);
		ws.undo();
		expect(grouped()).toEqual([1]);
		ws.redo();
		expect(ws.mutate((proj) => ungroupGrandStaffCommand(proj, 1))).toBe(true);
		expect(groupIds(ws.getSnapshot().project!)).toEqual([undefined, undefined, undefined]);
	});

	it('記譜方式一起切換，譜號各自保存；成組時不同則都改為五線譜', () => {
		const proj = project([[quarters(5)], [quarters(2)]]);
		setPartNotationCommand(proj, 0, { notation: 'staff' });
		groupGrandStaffCommand(proj, 0);
		expect(proj.parts.map((p) => [p.notation, p.clef])).toEqual([
			['staff', 'treble'],
			['staff', 'bass'],
		]);
		setPartNotationCommand(proj, 1, { notation: 'jianpu' });
		expect(proj.parts.map((p) => p.notation)).toEqual(['jianpu', 'jianpu']);
		setPartNotationCommand(proj, 0, { notation: 'staff' });
		setPartNotationCommand(proj, 1, { clef: 'alto' });
		expect(proj.parts.map((p) => [p.notation, p.clef])).toEqual([
			['staff', 'treble'],
			['staff', 'alto'],
		]);
	});

	it('存檔後重開仍成組；不完整或不相鄰的分組會移除', () => {
		const proj = piano();
		expect(parseJianpuProjectJson(JSON.stringify(proj)).parts).toEqual(proj.parts);
		const broken = project([[quarters(5)], [quarters(4)], [quarters(3)]]);
		broken.parts[0]!.grandStaffId = 'x';
		broken.parts[2]!.grandStaffId = 'x';
		broken.parts[1]!.grandStaffId = 'y';
		expect(groupIds(parseJianpuProjectJson(JSON.stringify(broken)))).toEqual([
			undefined,
			undefined,
			undefined,
		]);
	});

	it('刪除其中一個分部後，另一個改為獨立', () => {
		const proj = piano();
		deletePart(proj, 0);
		expect(groupIds(proj)).toEqual([undefined]);
	});

	it('調整順序時整組移動，組內移動則上下對調並保留寬度倍率', () => {
		const make = (): JianpuProject => {
			const proj = project([[quarters(5)], [quarters(3)], [quarters(4)], [quarters(4)]]);
			groupGrandStaffCommand(proj, 0);
			proj.parts[0]!.measureWidths = { 1: 1.5 };
			return proj;
		};
		const order = (from: number, to: number): string => {
			const proj = make();
			expect(reorderPart(proj, from, to)).toBe(true);
			expect(new Set(proj.parts.flatMap((_, i) => partViewIndices(proj, i).length))).toEqual(new Set([1, 2]));
			return proj.parts.map((p) => p.id).join(' ');
		};
		expect(order(1, 2)).toBe('p3 p1 p2 p4');
		expect(order(3, 1)).toBe('p4 p1 p2 p3');
		expect(order(0, 3)).toBe('p3 p4 p1 p2');
		expect(order(2, 3)).toBe('p1 p2 p4 p3');
		const swapped = make();
		reorderPart(swapped, 0, 1);
		expect(swapped.parts.map((p) => p.id)).toEqual(['p2', 'p1', 'p3', 'p4']);
		expect(swapped.parts.map((p) => p.measureWidths)).toEqual([{ 1: 1.5 }, undefined, undefined, undefined]);
	});

	it('併入其他專案時，分組識別碼不衝突，也不會只帶入半組', () => {
		const target = piano();
		mergeIncomingPartsIntoProject(target, piano());
		const ids = groupIds(target);
		expect(ids[0]).toBe(ids[1]);
		expect(ids[2]).toBe(ids[3]);
		expect(ids[0]).not.toBe(ids[2]);
		mergeIncomingPartsIntoProject(target, { ...piano(), parts: [piano().parts[1]!] });
		expect(groupIds(target)[4]).toBeUndefined();
	});
});

describe('共同的數小節休止', () => {
	const layout = (rows: Row[]): string[] => {
		const { global, parts } = project(rows);
		return measureColumns(global.measures, parts).map(({ globalMeasure, measures }) => {
			expect(new Set(measures.map((m) => m.multiRest)).size).toBe(1);
			return `${globalMeasure.no}x${measures[0]!.multiRest ?? 1}`;
		});
	};

	it('只有兩行都休止時才合併，長度不同時分段', () => {
		const n = quarters(4);
		expect(
			layout([
				[4, 0, 0, 0, n],
				[4, 0, 0, 0, n],
			]),
		).toEqual(['1x4', '5x1']);
		expect(
			layout([
				[4, 0, 0, 0, n],
				[n, n, n, n, n],
			]),
		).toEqual(['1x1', '2x1', '3x1', '4x1', '5x1']);
		expect(
			layout([
				[4, 0, 0, 0, n],
				[2, 0, n, n, n],
			]),
		).toEqual(['1x2', '3x1', '4x1', '5x1']);
		expect(
			layout([
				[4, 0, 0, 0, n],
				[[createRestEvent('1')], [], [], [], n],
			]),
		).toEqual(['1x4', '5x1']);
		expect(
			layout([
				[[], [], n],
				[[], [], n],
			]),
		).toEqual(['1x1', '2x1', '3x1']);
	});

	it('在展開的休止小節填入音符後，前後的休止仍正確', () => {
		const proj = project([
			[5, 0, 0, 0, 0],
			[quarters(3), quarters(3), quarters(3), quarters(3), quarters(3)],
		]);
		const sel: EditorSelection = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 3,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		expect(setPitchDegreeCommand(proj, sel, 1)).toBe(true);
		expect(proj.parts[0]!.measures.map((m) => m.multiRest)).toEqual([2, null, null, 2, null]);
		const [upper] = measureColumns(proj.global.measures, proj.parts)
			.map((m) => m.measures[0]!)
			.filter((m) => m.no === 3);
		expect(upper!.voices[0]!.events).toHaveLength(1);
	});
});

describe('大譜表的顯示與輸出', () => {
	beforeAll(async () => {
		await loadStaffBuilder();
	}, 30_000);

	it('從任一分部都看到兩行，共用換行，同一起拍的 x 誤差不超過 0.1', () => {
		const measures = Array.from({ length: 12 }, (_, i) => i);
		const proj = piano([
			measures.map((i) => (i % 2 ? halves(5) : quarters(5))),
			measures.map((i) => (i % 2 ? quarters(3) : halves(3))),
		]);
		const pages = renderPartPagesSvg(proj, 0);
		expect(renderPartPagesSvg(proj, 1)).toEqual(pages);
		const rows = rowsOf(pages.join(''));
		expect(rows.length).toBeGreaterThanOrEqual(4);
		for (let i = 0; i < rows.length; i += 2) {
			const [upper, lower] = [noteCenters(rows[i]!), noteCenters(rows[i + 1]!)];
			expect(barXs(rows[i]!).length).toBe(barXs(rows[i + 1]!).length);
			let compared = 0;
			for (const [id, x] of upper) {
				const [no, ev] = id.split(':').map(Number) as [number, number];
				// 偶數小節上行為二分音符，奇數小節下行為二分音符：第 2 個二分音符對第 3 個四分音符
				const other = no % 2 ? (ev === 0 ? 0 : ev === 2 ? 1 : null) : ev * 2;
				if (other === null) continue;
				const otherX = lower.get(`${no}:${other}`);
				expect(Math.abs(otherX! - x), `m.${id}`).toBeLessThanOrEqual(0.1);
				compared += 1;
			}
			expect(compared).toBeGreaterThan(0);
		}
		expect(pages.join('')).not.toMatch(/NaN|undefined|Infinity/);
	});

	it('分譜與總譜每個系統都有一個大括號；總譜隱藏其中一行時不畫', () => {
		const proj = piano([
			[quarters(5), quarters(5)],
			[quarters(3), quarters(3)],
			[quarters(4), quarters(4)],
		]);
		const braces = (pages: string[]): number => pages.join('').match(/grand-staff-brace/g)?.length ?? 0;
		expect(braces(renderPartPagesSvg(proj, 0))).toBe(rowsOf(renderPartPagesSvg(proj, 0).join('')).length / 2);
		expect(braces(renderPartPagesSvg(proj, 2))).toBe(0);
		expect(braces(renderScorePagesSvg(proj))).toBe(rowsOf(renderScorePagesSvg(proj).join('')).length / 3);
		proj.parts[1]!.showInScore = false;
		expect(braces(renderScorePagesSvg(proj))).toBe(0);
		setPartNotationCommand(proj, 0, { notation: 'jianpu' });
		const jianpu = renderPartPagesSvg(proj, 0);
		expect(braces(jianpu)).toBeGreaterThan(0);
		expect(jianpu.join('')).not.toContain('class="staff-line"');
	});

	it('兩行都休止時各畫一個數小節休止，頁首小節範圍正確', () => {
		const svg = renderPartPagesSvg(
			piano([
				[quarters(5), 3, 0, 0],
				[quarters(3), 3, 0, 0],
			]),
			0,
		).join('');
		expect(svg.match(/font-weight="700" fill="#111">3<\/text>/g)).toHaveLength(2);
		expect(svg).toContain('mm. 1 – 4');
	});

	it('點選下行音符可編輯，目前分部隨之改變；拍數警示包含兩行', async () => {
		const ws = await open(piano([[quarters(5)], [[note('C', 3)]]]));
		expect(ws.getSnapshot().beatIssues.map((b) => b.partIdx)).toEqual([1]);
		ws.click({ kind: 'pitch', partIdx: 1, measureNo: 1, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
		expect(ws.getSnapshot().activePartIdx).toBe(1);
		ws.pressKey('ArrowUp');
		const { project: proj, pagesSvg } = ws.getSnapshot();
		expect(proj!.parts[1]!.measures[0]!.voices[0]!.events[0]!.pitches[0]!.step).toBe('D');
		const rows = rowsOf(pagesSvg.join(''));
		expect(rows[0]).not.toContain('is-selected');
		expect(rows[1]).toContain('is-selected');
	});

	it('從任一分部拖動小節線，倍率都存在第一個分部', async () => {
		const ws = await open(piano());
		ws.setActivePart(1);
		ws.beginDrag({
			target: { kind: 'barline', partIdx: 1, measureNo: 1, side: 'right' },
			startClientX: 0,
			startClientY: 0,
			scaleX: 1,
			scaleY: 1,
		});
		const preview = ws.moveDrag(20, 0);
		expect(preview!.selector).toContain('.grand-staff-bar[data-bar-no="1"]');
		ws.endDrag(20, 0);
		const { parts } = ws.getSnapshot().project!;
		expect(parts[0]!.measureWidths).toBeDefined();
		expect(parts[1]!.measureWidths).toBeUndefined();
	});

	it('輸出全部分譜時合成一份，內嵌資料保留分組，合併後不會拆開', () => {
		const proj = piano([[quarters(5)], [quarters(3)], [quarters(4)]]);
		const options = { format: 'svg', dpi: 300, svgOutline: false } as const;
		const { items } = buildExportPayload(proj, 0, { ...options, scope: 'all' });
		expect(items.map((item) => item.name)).toEqual(['分部1、分部2', '分部3']);
		const restored = mergeEmbeddedProjects(
			items.map((item) => ({ filename: item.name, project: parseJianpuProjectJson(item.projectJson!) })),
		).project;
		expect(restored.parts.map((p) => [p.id, p.grandStaffId])).toEqual(
			proj.parts.map((p) => [p.id, p.grandStaffId]),
		);
		expect(buildExportPayload(proj, 1, { ...options, scope: 'current' }).items[0]!.svgs).toEqual(
			items[0]!.svgs,
		);
		expect(groupIds(sliceProjectForParts(proj, [0, 2]))).toEqual([undefined, undefined]);
	});
});
