import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { exportBundleWithMupdf } from './export-mupdf';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { buildExportPayload } from './score-export';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, NoteEvent } from './types';
import { createWorkspace } from './workspace';

type Step = NoteEvent['pitches'][number]['step'];

const pitch = (name: string): NoteEvent['pitches'][number] => ({
	step: name[0] as Step,
	octave: Number(name.at(-1)),
	alter: name.includes('#') ? 1 : name.includes('b') ? -1 : 0,
});
/** 以空白分隔的多個音高為和弦。 */
const note = (names: string, extra: Partial<NoteEvent> = {}): NoteEvent =>
	createNoteEvent({ type: 'note', pitches: names.split(' ').map(pitch), duration: '4', ...extra });
const tie = { tieStart: true };
const from = (...ids: string[]): Partial<NoteEvent> => ({ slurStart: ids });
const to = (...ids: string[]): Partial<NoteEvent> => ({ slurEnd: ids });

function project(measures: NoteEvent[][][], { barsPerLine = 4, parts = 1 } = {}): JianpuProject {
	const out = buildJianpuProject({
		meta: { title: '弧線測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: measures.map((_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: 'normal' as const,
			volta: null,
			section: null,
		})),
		parts: Array.from({ length: parts }, (_, p) =>
			createPart({
				name: `分部${p + 1}`,
				measures: measures.map((voices, i) => ({
					no: i + 1,
					multiRest: null,
					voices: voices.map((events) => ({ events: structuredClone(events) })),
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
	out.layout = { ...out.layout, lineBreakMode: 'fixed', barsPerLine };
	setPartNotationCommand(out, 0, { notation: 'staff', clef: 'treble' });
	return out;
}

interface Arc {
	id: string;
	x0: number;
	y0: number;
	x1: number;
	y1: number;
	/** 往上彎為真。 */
	up: boolean;
	/** 曲線最外側的高度。 */
	peak: number;
}

/** 畫面上的弧線；ID 為圓滑線 ID，或連結線的 `小節:聲部:事件`。 */
function arcs(svg: string): Arc[] {
	return [
		...svg.matchAll(/<g class="selectable[^"]*" ([^>]*data-select-type="(?:slur|tie)"[^>]*)>(.*?)<\/g>/g),
	].flatMap(([, attrs, body]) => {
		const attr = (name: string): string => new RegExp(`${name}="([^"]*)"`).exec(attrs!)?.[1] ?? '';
		const id =
			attr('data-slur-id') ||
			[attr('data-measure-no'), attr('data-voice-idx'), attr('data-event-idx')].join(':');
		return [
			...body!.matchAll(
				/d="M ([\d.-]+) ([\d.-]+) C [\d.-]+ ([\d.-]+) [\d.-]+ ([\d.-]+) ([\d.-]+) ([\d.-]+)" fill="none"/g,
			),
		].map((m) => {
			const [x0, y0, c0, c1, x1, y1] = m.slice(1).map(Number) as [
				number,
				number,
				number,
				number,
				number,
				number,
			];
			const peak = (y0 + 3 * c0 + 3 * c1 + y1) / 8;
			return { id, x0, y0, x1, y1, up: peak < (y0 + y1) / 2, peak };
		});
	});
}

/** 各小節第一拍的位置與第一線高度。 */
const measureAt = (svg: string): Map<number, { x: number; y: number; right: number }> =>
	new Map(
		[
			...svg.matchAll(
				/data-measure-no="(\d+)"><rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="[\d.]+" data-at0-x="([\d.]+)" data-baseline-y="([\d.]+)"/g,
			),
		].map((m) => [Number(m[1]), { x: Number(m[4]), y: Number(m[5]), right: Number(m[2]) + Number(m[3]) }]),
	);

const drawPart = (p: JianpuProject): string => renderPartPagesSvg(p, 0).join('');

describe('Ticket 12 五線譜的連結線與圓滑線', () => {
	beforeAll(async () => {
		await loadStaffBuilder();
	}, 30_000);

	it('兩端跟著共用拍點，跨小節時接到下一小節的第一拍', () => {
		const svg = drawPart(
			project([
				[[note('C5', from('s')), note('D5'), note('E5'), note('F5', tie)]],
				[[note('F5'), note('E5'), note('D5'), note('C5')]],
				[[note('G4', { duration: '1', ...to('s') })]],
			]),
		);
		const at = measureAt(svg);
		const list = arcs(svg);
		expect(list).toHaveLength(2);
		const slur = list.find((a) => a.id === 's')!;
		expect(Math.abs(slur.x0 - at.get(1)!.x)).toBeLessThanOrEqual(0.1);
		expect(Math.abs(slur.x1 - at.get(3)!.x)).toBeLessThanOrEqual(0.1);
		const tied = list.find((a) => a.id === '1:0:3')!;
		expect(tied.y0).toBe(tied.y1);
		expect(tied.x0).toBeLessThan(at.get(1)!.right);
		expect(at.get(2)!.x - tied.x1).toBeGreaterThan(0);
		expect(at.get(2)!.x - tied.x1).toBeLessThan(8);
	});

	it('拖動小節線後，弧線跟著新的拍點', () => {
		const ws = createWorkspace();
		ws.loadProject(
			project([
				[[note('C5', { duration: '1', ...from('s') })]],
				[[note('D5', { duration: '1', ...to('s') })]],
			]),
		);
		const read = (): { arc: Arc; x: number } => {
			const svg = ws.getSnapshot().pagesSvg.join('');
			return { arc: arcs(svg)[0]!, x: measureAt(svg).get(2)!.x };
		};
		const before = read();
		ws.commitDrag({ kind: 'barline', partIdx: 0, measureNo: 1, side: 'right' }, { dx: -40, dy: 0 });
		const after = read();
		expect(after.x).toBeLessThan(before.x - 20);
		expect(Math.abs(after.arc.x1 - after.x)).toBeLessThanOrEqual(0.1);
	});

	it('跨行、跨頁時每一行都有對應的線段，方向一致', () => {
		const whole = (names: string, extra: Partial<NoteEvent> = {}): NoteEvent[][] => [
			[note(names, { duration: '1', ...extra })],
		];
		// 第一行符桿朝下、之後朝上，方向仍以第一行為準
		const p = project(
			[whole('E5', from('s')), whole('C4'), whole('C4', { ...to('s'), ...tie }), whole('C4'), whole('C4')],
			{ barsPerLine: 1 },
		);
		p.parts[0]!.measures[2]!.pageBreak = true;
		const pages = renderPartPagesSvg(p, 0);
		expect(pages).toHaveLength(2);
		const first = arcs(pages[0]!);
		const second = arcs(pages[1]!);
		expect(first.map((a) => a.id)).toEqual(['s', 's']);
		expect(second.map((a) => a.id).sort()).toEqual(['3:0:0', '3:0:0', 's']);
		expect([...first, ...second].filter((a) => a.id === 's').every((a) => a.up)).toBe(true);
		const right = measureAt(pages[0]!).get(1)!.right;
		expect(right - first[0]!.x1).toBeGreaterThanOrEqual(0);
		expect(right - first[0]!.x1).toBeLessThan(6);
		// 接續的線段從譜號之後開始，接到音符
		const at3 = measureAt(pages[1]!).get(3)!;
		const incoming = second.find((a) => a.id === 's')!;
		expect(Math.abs(incoming.x1 - at3.x)).toBeLessThanOrEqual(0.1);
		expect(incoming.x1 - incoming.x0).toBeGreaterThan(8);
		const ties = second.filter((a) => a.id === '3:0:0');
		expect(ties[0]!.up).toBe(ties[1]!.up);
	});

	it('和弦只連相同音高的音，上半往上彎、下半往下彎', () => {
		const svg = drawPart(
			project([[[note('G5 C4 E4', { duration: '2', ...tie }), note('E4 G5 A4', { duration: '2' })]]]),
		);
		const ties = arcs(svg);
		expect(ties).toHaveLength(2);
		expect(new Set(ties.map((a) => a.id))).toEqual(new Set(['1:0:0']));
		const [low, high] = [...ties].sort((a, b) => b.y0 - a.y0);
		expect(low!.up).toBe(false);
		expect(high!.up).toBe(true);
		for (const t of ties) expect(t.y0).toBe(t.y1);
		// G5 比 E4 高九個音級
		const space = (low!.y0 - high!.y0) / 2;
		expect(space).toBeGreaterThan(10);
	});

	it('同音異名視為同一音；音高不同時仍畫一條弧線，不會漏掉', () => {
		const enharmonic = arcs(
			drawPart(project([[[note('F#4', { duration: '2', ...tie }), note('Gb4', { duration: '2' })]]])),
		);
		expect(enharmonic).toHaveLength(1);
		const different = arcs(
			drawPart(project([[[note('C4', { duration: '2', ...tie }), note('A4', { duration: '2' })]]])),
		);
		expect(different).toHaveLength(1);
	});

	it('多聲部各自連線：第一聲部往上、第二聲部往下，不會接到別的聲部', () => {
		const half = (n: string, extra: Partial<NoteEvent> = {}): NoteEvent =>
			note(n, { duration: '2', ...extra });
		const svg = drawPart(
			project([
				[
					[half('G5', from('a')), half('A5', { ...to('a'), ...tie })],
					[half('E4', from('b')), half('D4', { ...to('b'), ...tie })],
				],
				[
					[half('A5'), half('G5')],
					[half('D4'), half('C4')],
				],
			]),
		);
		const byId = new Map(arcs(svg).map((a) => [a.id, a]));
		expect([...byId.keys()].sort()).toEqual(['1:0:1', '1:1:1', 'a', 'b']);
		expect(byId.get('a')!.up && byId.get('1:0:1')!.up).toBe(true);
		expect(byId.get('b')!.up || byId.get('1:1:1')!.up).toBe(false);
		expect(byId.get('1:1:1')!.y0).toBeGreaterThan(byId.get('1:0:1')!.y0 + 15);
	});

	it('巢狀圓滑線：外層包住內層，兩端各自接對音', () => {
		const svg = drawPart(
			project([
				[[note('C5', from('outer', 'inner')), note('D5', to('inner')), note('A5'), note('E5', to('outer'))]],
			]),
		);
		const [inner, outer] = ['inner', 'outer'].map((id) => arcs(svg).find((a) => a.id === id)!);
		expect(outer!.x0).toBe(inner!.x0);
		expect(outer!.x1).toBeGreaterThan(inner!.x1 + 10);
		expect(outer!.peak).toBeLessThan(inner!.peak - 2);
	});

	it('重複使用的圓滑線 ID 依先後配對，不會漏畫', () => {
		const svg = drawPart(
			project([[[note('C5', from('1')), note('D5', to('1')), note('E5', from('1')), note('F5', to('1'))]]]),
		);
		const list = arcs(svg);
		expect(list).toHaveLength(2);
		expect(list[1]!.x0).toBeGreaterThan(list[0]!.x1);
	});

	it('倚音端點接到主音；只包住倚音的圓滑線不重複畫', () => {
		const grace = (extra: Partial<NoteEvent>): NoteEvent =>
			note('D5', { duration: '16', grace: true, ...extra });
		const svg = drawPart(
			project([
				[
					[
						grace(from('g')),
						note('C5', to('g')),
						grace(from('h')),
						note('E5'),
						note('F5', to('h')),
						createRestEvent('4'),
					],
				],
			]),
		);
		const list = arcs(svg);
		expect(list.map((a) => a.id)).toEqual(['h']);
		expect(list[0]!.x1 - list[0]!.x0).toBeGreaterThan(15);
	});

	it('混排時簡譜分部的弧線不變，兩個分部各有自己的弧線', () => {
		const measures = [
			[[note('C5', { ...from('s'), ...tie }), note('C5'), note('D5'), note('E5', to('s'))]],
			[[note('C5', { duration: '1' })]],
		];
		const mixed = project(measures, { parts: 2 });
		const svg = renderScorePagesSvg(mixed).join('');
		const own = (part: number, kind: string): number =>
			svg
				.split('<g class="selectable')
				.filter((s) => s.includes(`data-part-idx="${part}"`) && s.includes(`data-select-type="${kind}"`))
				.length;
		for (const part of [0, 1]) expect([own(part, 'slur'), own(part, 'tie')]).toEqual([1, 1]);

		// 拿掉五線譜分部的弧線，簡譜分部的弧線仍完全相同
		const plain = structuredClone(mixed);
		for (const ev of plain.parts[0]!.measures[0]!.voices[0]!.events) {
			Object.assign(ev, { tieStart: false, slurStart: [], slurEnd: [] });
		}
		const jianpuArcs = (s: string): string[] =>
			[...s.matchAll(/d="M ([\d.]+) [\d.]+ Q ([\d.]+) [\d.]+ ([\d.]+)/g)].map((m) => m.slice(1).join());
		expect(jianpuArcs(svg)).toHaveLength(4);
		expect(jianpuArcs(renderScorePagesSvg(plain).join(''))).toEqual(jianpuArcs(svg));
	});

	it('可點選並刪除，與簡譜使用相同的選取', () => {
		const ws = createWorkspace();
		ws.loadProject(project([[[note('C5', { ...tie, ...from('s') }), note('C5'), note('D5', to('s'))]]]));
		const ids = (): string[] => arcs(ws.getSnapshot().pagesSvg.join('')).map((a) => a.id);
		expect(ids().sort()).toEqual(['1:0:0', 's']);
		ws.setSelection({ kind: 'slur', partIdx: 0, slurId: 's' });
		ws.pressKey('Delete');
		expect(ids()).toEqual(['1:0:0']);
		ws.setSelection({ kind: 'tie', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 });
		ws.pressKey('Delete');
		expect(ids()).toEqual([]);
	});

	it('SVG、PDF、PNG 都能輸出，內容與畫面一致且不含 NaN', () => {
		const p = project([
			[
				[
					note('C5 E5', { ...tie, ...from('s') }),
					note('C5 E5'),
					note('D5'),
					note('E5', { ...to('s'), ...tie }),
				],
			],
		]);
		const screen = drawPart(p);
		expect(screen).not.toMatch(/NaN|undefined|Infinity/);
		const run = (format: 'svg' | 'pdf' | 'png'): Uint8Array =>
			exportBundleWithMupdf(
				buildExportPayload(p, 0, {
					format,
					dpi: 150,
					svgOutline: false,
					scope: 'current',
					includeStaff: false,
				}),
			).data;
		const svg = new TextDecoder().decode(run('svg'));
		expect(arcs(svg)).toEqual(arcs(screen));
		expect(arcs(svg)).toHaveLength(4);
		expect(new TextDecoder().decode(run('pdf').slice(0, 5))).toBe('%PDF-');
		expect([...run('png').slice(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
	}, 30_000);
});
