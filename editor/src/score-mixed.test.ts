import { describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { exportBundleWithMupdf } from './export-mupdf';
import { renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { buildExportPayload } from './score-export';
import { getStaffBuilder, loadStaffBuilder } from './staff-loader';
import type { DurationValue, GlobalMeasure, JianpuProject, NoteEvent, PartMeasure } from './types';
import { createWorkspace } from './workspace';

type Step = NoteEvent['pitches'][number]['step'];

const note = (step: Step, duration: DurationValue = '4', extra: Partial<NoteEvent> = {}, alter = 0) =>
	createNoteEvent({ type: 'note', pitches: [{ step, octave: 4, alter }], duration, ...extra });

const globalMeasure = (no: number, extra: Partial<GlobalMeasure> = {}): GlobalMeasure => ({
	no,
	time: [4, 4],
	key: 0,
	tempo: null,
	barLeft: 'normal',
	barRight: 'normal',
	volta: null,
	section: null,
	...extra,
});

const measure = (no: number, events: NoteEvent[], extra: Partial<PartMeasure> = {}): PartMeasure => ({
	no,
	multiRest: null,
	voices: [{ events }],
	dynamics: [],
	texts: [],
	...extra,
});

/** 建立多分部專案；`staff` 列出以五線譜顯示的分部。 */
function score(globalMeasures: GlobalMeasure[], parts: PartMeasure[][], staff: number[]): JianpuProject {
	const project = buildJianpuProject({
		meta: { title: '混排測試', composer: '', source: '', sourceApp: '' },
		globalMeasures,
		parts: parts.map((measures, i) => createPart({ name: `分部${i + 1}`, measures })),
	});
	for (const idx of staff) setPartNotationCommand(project, idx, { notation: 'staff', clef: 'treble' });
	return project;
}

const quarters = (alter = 0): NoteEvent[] =>
	(['C', 'D', 'E', 'F'] as const).map((step) => note(step, '4', {}, alter));

const render = async (project: JianpuProject): Promise<string> => {
	await loadStaffBuilder();
	return renderScorePagesSvg(project).join('');
};

/** 取出指定分部的所有行，依出現順序。 */
function rowsOf(svg: string, partIdx: number): string[] {
	return svg
		.split('<g class="score-part-row" data-part-idx="')
		.slice(1)
		.filter((row) => row.startsWith(`${partIdx}"`));
}

/** 一行五線譜各音符頭的路徑起點，換算成頁面座標；與圖形中心的差距固定。 */
function noteheadXs(row: string): number[] {
	const [, left, scale] =
		/class="staff-line" transform="translate\(([\d.]+) [\d.-]+\) scale\(([\d.]+)\)"/.exec(row)!;
	return [...row.matchAll(/<path\b[^>]*>/g)]
		.map((m) => m[0])
		.filter((tag) => tag.includes('class="abcjs-notehead'))
		.map((tag) => Number(left) + Number(/ d="M\s*(-?[\d.]+)/.exec(tag)![1]) * Number(scale));
}

interface MeasureBox {
	x: number;
	width: number;
	at0: number;
}

function measureBox(row: string, no: number): MeasureBox {
	const m = new RegExp(
		`data-measure-no="${no}"><rect x="([\\d.]+)"[^>]*width="([\\d.]+)"[^>]*data-at0-x="([\\d.]+)"`,
	).exec(row)!;
	return { x: Number(m[1]), width: Number(m[2]), at0: Number(m[3]) };
}

const spread = (xs: number[]): number => Math.max(...xs) - Math.min(...xs);

/** 簡譜數字的中心。 */
const digitCenters = (row: string): number[] =>
	[...row.matchAll(/<text x="([\d.]+)"[^>]*text-anchor="middle"[^>]*>[1-7]<\/text>/g)].map((m) =>
		Number(m[1]),
	);

describe('總譜混排五線譜與簡譜', () => {
	it('五線譜尚未載入時會報錯；隱藏的五線譜分部不需要載入', () => {
		const measures = [[measure(1, quarters())], [measure(1, quarters())]];
		const project = score([globalMeasure(1)], measures, [0]);
		expect(getStaffBuilder()).toBeNull();
		expect(() => renderScorePagesSvg(project)).toThrow(/尚未載入/);
		project.parts[0]!.showInScore = false;
		expect(renderScorePagesSvg(project)).toHaveLength(1);
	});

	it('所有分部同一起拍的 x 誤差不超過 0.1，含三連音、長音與升降記號', async () => {
		const triplet = { actual: 3, normal: 2, id: 't1' };
		const busy = [
			...(['G', 'A', 'B'] as const).map((step) => note(step, '8', { tuplet: triplet })),
			note('C', '4', {}, 1),
			note('D'),
			note('E'),
		];
		const project = score(
			[globalMeasure(1)],
			[[measure(1, busy)], [measure(1, quarters())], [measure(1, quarters())]],
			[0, 2],
		);
		const svg = await render(project);
		const top = noteheadXs(rowsOf(svg, 0)[0]!);
		const digits = digitCenters(rowsOf(svg, 1)[0]!);
		const bottom = noteheadXs(rowsOf(svg, 2)[0]!);
		expect(top).toHaveLength(6);
		expect(digits).toHaveLength(4);
		const pairs = [0, 3, 4, 5].map((topIdx, beat) => [top[topIdx]!, digits[beat]!, bottom[beat]!]);
		// 起點與中心的差距以第一拍校正，其餘各拍必須相同；中心位置另由 E2E 量測
		const offset = top[0]! - digits[0]!;
		for (const [a, b, c] of pairs) {
			expect(Math.abs(a! - b! - offset)).toBeLessThanOrEqual(0.1);
			expect(Math.abs(c! - b! - offset)).toBeLessThanOrEqual(0.1);
		}
		expect(spread([0, 1, 2].map((p) => measureBox(rowsOf(svg, p)[0]!, 1).at0))).toBeLessThanOrEqual(0.1);
		expect(svg).not.toMatch(/NaN|undefined|Infinity/);
	});

	it('每行行首取所有分部的最大寬度，簡譜行跟著留白', async () => {
		const globals = Array.from({ length: 12 }, (_, i) => globalMeasure(i + 1, { key: i < 8 ? 0 : 5 }));
		const part = (): PartMeasure[] => globals.map(({ no }) => measure(no, quarters()));
		const project = score(globals, [part(), part()], []);
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 4 };
		const plain = await render(project);
		setPartNotationCommand(project, 1, { notation: 'staff', clef: 'treble' });
		const mixed = await render(project);
		const firstNos = rowsOf(mixed, 0).map((row) => Number(/data-measure-no="(\d+)"/.exec(row)![1]));
		expect(firstNos).toEqual([1, 5, 9]);
		const plainX = measureBox(rowsOf(plain, 0)[0]!, 1).x;
		const leads = firstNos.map((no, line) => {
			const xs = [0, 1].map((p) => measureBox(rowsOf(mixed, p)[line]!, no));
			expect(xs[0]).toEqual(xs[1]);
			return xs[0]!.x - plainX;
		});
		for (const lead of leads) expect(lead).toBeGreaterThan(15);
		// 五個升號的行首比沒有升降號的行首寬
		expect(leads[2]!).toBeGreaterThan(leads[1]!);
		// 只有第一行顯示拍號
		expect(leads[0]!).toBeGreaterThan(leads[1]!);
	});

	it('行首的反覆記號在所有分部對齊，且都排在譜號之後', async () => {
		const globals = [
			globalMeasure(1, { barLeft: 'repeatStart' }),
			globalMeasure(2, { barRight: 'repeatEnd' }),
		];
		const part = (): PartMeasure[] => globals.map(({ no }) => measure(no, quarters()));
		const svg = await render(score(globals, [part(), part()], [1]));
		const dots = [0, 1].map((p) =>
			[...rowsOf(svg, p)[0]!.matchAll(/<circle cx="([\d.]+)"[^>]*r="1\.1"/g)].map((m) => Number(m[1])),
		);
		expect(dots[0]).toHaveLength(4);
		expect(dots[0]).toEqual(dots[1]);
		expect(dots[0]![0]!).toBeGreaterThan(measureBox(rowsOf(svg, 1)[0]!, 1).x);
	});

	it('行中換拍號與轉調時，兩種記譜方式仍對齊且不重疊', async () => {
		const globals = [globalMeasure(1), globalMeasure(2, { key: 3, time: [3, 4] })];
		const part = (): PartMeasure[] => [measure(1, quarters()), measure(2, quarters().slice(0, 3))];
		const svg = await render(score(globals, [part(), part()], [0]));
		const boxes = [0, 1].map((p) => measureBox(rowsOf(svg, p)[0]!, 2));
		expect(boxes[0]).toEqual(boxes[1]);
		expect(boxes[0]!.at0 - boxes[0]!.x).toBeGreaterThan(40);
	});

	it('簡譜行跨行的連結線從第一個小節開始，不穿過行首留白', async () => {
		const globals = [1, 2].map((no) => globalMeasure(no));
		const tied = [measure(1, [note('C', '1', { tieStart: true })]), measure(2, [note('C', '1')])];
		const staffPart = [measure(1, quarters()), measure(2, quarters())];
		const project = score(globals, [tied, staffPart], [1]);
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 1 };
		const svg = await render(project);
		const contentX = measureBox(rowsOf(svg, 0)[1]!, 2).x;
		const starts = [...svg.matchAll(/data-select-type="tie"[^>]*><path d="M ?([\d.]+)/g)].map((m) =>
			Number(m[1]),
		);
		expect(starts).toHaveLength(2);
		expect(starts[1]!).toBeGreaterThanOrEqual(contentX - 4.1);
	});

	it('行尾小節被轉調與換拍號擠窄時，最後一個音符頭仍不壓到小節線', async () => {
		const globals = [
			globalMeasure(1, { barLeft: 'repeatStart', key: 2 }),
			globalMeasure(2, { key: 2 }),
			globalMeasure(3, { key: 2, barRight: 'repeatEnd' }),
			globalMeasure(4, { key: -3, time: [3, 4] }),
		];
		const eighths = (count: number): NoteEvent[] =>
			Array.from({ length: count }, (_, i) =>
				note((['G', 'A', 'B', 'C'] as const)[i % 4]!, '8', {}, i === 3 ? 1 : 0),
			);
		const staffPart = globals.map(({ no }) => measure(no, eighths(no === 4 ? 6 : 8)));
		const jianpuPart = globals.map(({ no }) => measure(no, quarters().slice(0, no === 4 ? 3 : 4)));
		const project = score(globals, [jianpuPart, staffPart], [1]);
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 4 };
		const row = rowsOf(await render(project), 1)[0]!;
		const heads = noteheadXs(row);
		const toCenter = measureBox(row, 1).at0 - heads[0]!;
		const { x, width } = measureBox(row, 4);
		// 預設字級下音符頭半寬約 3.6，另留間隙
		expect(x + width - (heads[heads.length - 1]! + toCenter)).toBeGreaterThan(7);
	});

	it('數小節休止在五線譜行展開為逐小節休止', async () => {
		const globals = [1, 2, 3].map((no) => globalMeasure(no));
		const resting = [measure(1, [], { multiRest: 2 }), measure(3, [createRestEvent('1')])];
		const playing = globals.map(({ no }) => measure(no, quarters()));
		const svg = await render(score(globals, [resting, playing], [0]));
		expect(rowsOf(svg, 0)[0]!.match(/class="measure-group" data-measure-no/g)).toHaveLength(3);
	});

	it('切換記譜方式後重排，切回簡譜與原本完全相同；復原與重做同步更新', async () => {
		await loadStaffBuilder();
		const globals = [1, 2, 3].map((no) => globalMeasure(no));
		const part = (): PartMeasure[] => globals.map(({ no }) => measure(no, quarters()));
		const workspace = createWorkspace({});
		workspace.loadProject(score(globals, [part(), part(), part()], []));
		workspace.setViewMode('score');
		const pages = (): string => workspace.getSnapshot().pagesSvg.join('');
		const plain = pages();
		for (const idx of [0, 1, 2]) {
			workspace.mutate((proj) => setPartNotationCommand(proj, idx, { notation: 'staff', clef: 'treble' }));
			const mixed = pages();
			expect(mixed.match(/class="staff-line"/g)).toHaveLength(rowsOf(mixed, idx).length);
			expect(rowsOf(mixed, idx)[0]).toContain('class="staff-line"');
			workspace.undo();
			expect(pages()).toBe(plain);
			workspace.redo();
			expect(pages()).toBe(mixed);
			workspace.mutate((proj) => setPartNotationCommand(proj, idx, { notation: 'jianpu' }));
			expect(pages()).toBe(plain);
		}
	});

	it('PDF、PNG 與 SVG 輸出使用與畫面相同的總譜頁面', async () => {
		const part = (): PartMeasure[] => [measure(1, quarters())];
		const project = score([globalMeasure(1)], [part(), part()], [0]);
		const screen = await render(project);
		for (const format of ['pdf', 'png', 'svg'] as const) {
			const payload = buildExportPayload(project, 0, {
				format,
				dpi: 150,
				svgOutline: false,
				scope: 'score',
				includeStaff: false,
			});
			expect(payload.items[0]!.svgs.join('')).toBe(screen);
			expect(exportBundleWithMupdf(payload).data.length).toBeGreaterThan(500);
		}
	});
});
