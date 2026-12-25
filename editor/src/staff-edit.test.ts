import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand, shiftStepCommand, type EditorSelection } from './editor';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, NoteEvent } from './types';
import { createWorkspace, type Workspace } from './workspace';

type PitchSelection = Extract<EditorSelection, { kind: 'pitch' }>;
type Step = NoteEvent['pitches'][number]['step'];

const pitch = (name: string): NoteEvent['pitches'][number] => ({
	step: name[0] as Step,
	octave: Number(name.at(-1)),
	alter: name.includes('#') ? 1 : name.includes('b') ? -1 : 0,
});
/** 以空白分隔的多個音高為和弦。 */
const note = (names: string, extra: Partial<NoteEvent> = {}): NoteEvent =>
	createNoteEvent({ type: 'note', pitches: names.split(' ').map(pitch), duration: '4', ...extra });
const grace = (name: string): NoteEvent => note(name, { grace: true, duration: '16' });
const nameOf = ({ step, alter, octave }: NoteEvent['pitches'][number]): string =>
	`${step}${alter > 0 ? '#' : alter < 0 ? 'b' : ''}${octave}`;

function project(measures: NoteEvent[][][], { key = 0, parts = 1 } = {}): JianpuProject {
	return buildJianpuProject({
		meta: { title: '編輯測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: measures.map((_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key,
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
}

function toStaff(proj: JianpuProject, partIdx = 0): JianpuProject {
	setPartNotationCommand(proj, partIdx, { notation: 'staff', clef: 'treble' });
	return proj;
}

interface Hit {
	/** `小節:聲部:事件:音`。 */
	id: string;
	left: number;
	right: number;
	top: number;
	bottom: number;
}

function hits(svg: string): Hit[] {
	return [
		...svg.matchAll(
			/<g class="selectable[^"]*" ([^>]*data-select-type="pitch"[^>]*)><rect class="staff-hit" ([^>]*)\/><\/g>/g,
		),
	].map(([, attrs, rect]) => {
		const get = (src: string, name: string): string =>
			new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(src)![1]!;
		const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((n) => Number(get(rect!, n)));
		const id = ['measure-no', 'voice-idx', 'event-idx', 'pitch-idx']
			.map((n) => get(attrs!, `data-${n}`))
			.join(':');
		return { id, left: x!, right: x! + width!, top: y!, bottom: y! + height! };
	});
}
const partHits = (proj: JianpuProject): Hit[] => hits(renderPartPagesSvg(proj, 0).join(''));
const ids = (list: Hit[]): string[] => list.map((h) => h.id);
const midY = (h: Hit): number => (h.top + h.bottom) / 2;
const byId = (list: Hit[], id: string): Hit => list.find((h) => h.id === id)!;

const select = (eventIdx: number, extra: Partial<PitchSelection> = {}): PitchSelection => ({
	kind: 'pitch',
	partIdx: 0,
	measureNo: 1,
	voiceIdx: 0,
	eventIdx,
	pitchIdx: 0,
	...extra,
});

async function open(proj: JianpuProject): Promise<Workspace> {
	const workspace = createWorkspace();
	workspace.loadProject(proj);
	await Promise.resolve();
	return workspace;
}
const eventsOf = (ws: Workspace): NoteEvent[] =>
	ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events;
const names = (ws: Workspace): string[] => eventsOf(ws).map((ev) => ev.pitches.map(nameOf).join(' '));

describe('五線譜點選編輯', () => {
	beforeAll(async () => {
		await loadStaffBuilder();
	}, 30_000);

	it('每個音符頭、休止符與倚音各有一塊點選範圍', () => {
		const proj = toStaff(
			project([
				[[grace('D5'), grace('E5'), note('C5'), createRestEvent('4'), note('C4 E4 G4'), note('A4')]],
				[[createRestEvent('1')]],
				[[]],
			]),
		);
		expect(ids(partHits(proj)).sort()).toEqual(
			[
				'1:0:0:0',
				'1:0:1:0',
				'1:0:2:0',
				'1:0:3:0',
				'1:0:4:0',
				'1:0:4:1',
				'1:0:4:2',
				'1:0:5:0',
				'2:0:0:0',
				'3:0:0:0',
			].sort(),
		);
		const list = partHits(proj);
		expect(byId(list, '1:0:0:0').right).toBeLessThan(byId(list, '1:0:1:0').right);
		expect(byId(list, '1:0:1:0').right).toBeLessThan(byId(list, '1:0:2:0').right);
	});

	it('倚音和弦的音上下對齊並各有點選範圍，先後的倚音仍分開', () => {
		const list = partHits(
			toStaff(project([[[grace('F5 D5'), grace('A5'), note('C5'), grace('D5'), grace('F5'), note('E4')]]])),
		);
		expect(ids(list).sort()).toEqual(
			['1:0:0:0', '1:0:0:1', '1:0:1:0', '1:0:2:0', '1:0:3:0', '1:0:4:0', '1:0:5:0'].sort(),
		);
		const [f, d, a, second, third] = ['0:0', '0:1', '1:0', '3:0', '4:0'].map((id) => byId(list, `1:0:${id}`));
		expect(d!.left).toBeCloseTo(f!.left, 1);
		expect(midY(d!)).toBeGreaterThan(midY(f!));
		expect(a!.left).toBeGreaterThan(f!.right - 1);
		expect(third!.left).toBeGreaterThan(second!.right - 1);
	});

	it('和弦的音不論存放順序，都對到正確高度的音符頭', () => {
		const list = partHits(toStaff(project([[[note('G4 C4 E4'), note('E5 D5 F5 C5')]]])));
		const order = (ev: number, idx: number[]): number[] => idx.map((i) => midY(byId(list, `1:0:${ev}:${i}`)));
		// 依 C、E、G 由低到高，畫面 y 遞減
		const chord = order(0, [1, 2, 0]);
		expect(chord).toEqual([...chord].sort((a, b) => b - a));
		const cluster = order(1, [3, 1, 0, 2]);
		expect(cluster).toEqual([...cluster].sort((a, b) => b - a));
		expect(new Set(cluster).size).toBe(4);
	});

	it('兩個聲部同音或相鄰時，範圍不重疊，兩邊都點得到', () => {
		const list = partHits(
			toStaff(
				project([
					[
						[note('C5'), note('E5'), note('G5')],
						[note('C5'), note('D5'), note('A4')],
					],
				]),
			),
		);
		expect(list).toHaveLength(6);
		for (const a of list) {
			expect(a.bottom - a.top).toBeGreaterThan(1);
			for (const b of list) {
				if (a.id.split(':')[1] === b.id.split(':')[1]) continue;
				const overlap =
					Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.11 &&
					Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.11;
				expect(overlap, `${a.id} 與 ${b.id}`).toBe(false);
			}
		}
		expect(byId(list, '1:0:0:0').top).toBeLessThan(byId(list, '1:1:0:0').top);
	});

	it('總譜混排時，五線譜與簡譜的分部有相同的選取資訊', () => {
		const measures = [[[note('C4 E4'), note('D4'), createRestEvent('4'), note('G4')]]];
		const svg = renderScorePagesSvg(toStaff(project(measures, { parts: 2 }))).join('');
		const [staffRow, jianpuRow] = svg.split('data-part-idx="1"');
		const selectIds = (row: string): string[] =>
			[...row.matchAll(/data-select-type="pitch" ([^>]*)>/g)].map((m) => m[1]!).sort();
		expect(selectIds(staffRow!)).toEqual(selectIds(jianpuRow!));
	});

	it('選取的音符標示在五線譜上，切換記譜方式後仍是同一個音', async () => {
		const ws = await open(toStaff(project([[[note('C4 E4 G4'), note('D4')]]])));
		ws.click(select(0, { pitchIdx: 1 }));
		const selectedIds = (): string[] => {
			const { project: proj, selection } = ws.getSnapshot();
			const svg = renderPartPagesSvg(proj!, 0, { selected: selection }).join('');
			return [
				...svg.matchAll(
					/<g class="selectable is-selected" [^>]*data-event-idx="(\d+)" data-pitch-idx="(\d+)"/g,
				),
			].map((m) => `${m[1]}:${m[2]}`);
		};
		expect(selectedIds()).toEqual(['0:1']);
		ws.mutate((proj) => setPartNotationCommand(proj, 0, { notation: 'jianpu' }));
		expect(selectedIds()).toEqual(['0:1']);
	});

	it('↑、↓ 移動一個音級，依當時調號升降且不改時值；加 Shift 移動八度', async () => {
		const ws = await open(
			toStaff(project([[[note('E4', { duration: '8', dots: 1 }), note('B4')]]], { key: 2 })),
		);
		ws.click(select(0));
		ws.pressKey('ArrowUp');
		expect(names(ws)[0]).toBe('F#4');
		expect(eventsOf(ws)[0]).toMatchObject({ duration: '8', dots: 1 });
		ws.pressKey({ key: 'ArrowDown', shiftKey: true });
		expect(names(ws)[0]).toBe('F#3');
		ws.click(select(1));
		ws.pressKey('ArrowUp');
		expect(names(ws)[1]).toBe('C#5');
		ws.pressKey('ArrowDown');
		expect(names(ws)[1]).toBe('B4');
		ws.undo();
		expect(names(ws)[1]).toBe('C#5');
		ws.redo();
		expect(names(ws)[1]).toBe('B4');
	});

	it('和弦可單獨移動一個音，或整顆、多選一起移動', async () => {
		const ws = await open(toStaff(project([[[note('C4 E4 G4'), note('D4')]]])));
		ws.click(select(0, { pitchIdx: 1 }));
		ws.pressKey('ArrowUp');
		expect(names(ws)[0]).toBe('C4 F4 G4');
		ws.click(select(0, { wholeEvent: true }));
		ws.pressKey('ArrowDown');
		expect(names(ws)[0]).toBe('B3 E4 F4');
		ws.click(select(1, { range: [0, 1] }));
		ws.pressKey('ArrowUp');
		expect(names(ws)).toEqual(['C4 F4 G4', 'E4']);
	});

	it('簡譜分部的 ↑ 仍是八度；移出音域時不動', async () => {
		const ws = await open(project([[[note('C4')]]]));
		ws.click(select(0));
		ws.pressKey('ArrowUp');
		expect(names(ws)).toEqual(['C5']);
		const proj = project([[[note('B8'), note('C1')]]]);
		expect(shiftStepCommand(proj, select(0), 1)).toBe(false);
		expect(shiftStepCommand(proj, select(1), -1)).toBe(false);
	});

	it('其他快捷鍵在兩種記譜方式得到相同的專案資料', async () => {
		const keys = ['5', '#', 'n', '.', '+', '-', 't', 'a', 'm', 'f', 'r', '_', '>', 'Insert', '0', '3'];
		const run = async (staff: boolean): Promise<unknown> => {
			const proj = project([[[note('C4'), note('E4 G4'), note('A4')]]], { key: -1 });
			const ws = await open(staff ? toStaff(proj) : proj);
			ws.click(select(1, { pitchIdx: 1 }));
			for (const key of keys) ws.pressKey(key);
			ws.pressKey({ key: '1', code: 'Digit1', altKey: true });
			ws.pressKey('ArrowRight');
			ws.pressKey('Delete');
			return eventsOf(ws);
		};
		expect(await run(true)).toEqual(await run(false));
	});

	it('沒有內容的小節可點選並填入音符', async () => {
		const ws = await open(toStaff(project([[[]]])));
		ws.click(select(0));
		ws.pressKey('3');
		expect(names(ws)).toEqual(['E4']);
		expect(ids(partHits(ws.getSnapshot().project!))).toEqual(['1:0:0:0']);
	});
});
