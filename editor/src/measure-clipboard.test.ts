import { describe, expect, it } from 'vitest';
import { validatePartBeats } from './editor';
import type { MeasureHit } from './measure-selection';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import type { JianpuProject, NoteEvent, PartMeasure, PitchStep } from './types';
import { createWorkspace, type Workspace } from './workspace';

const STEPS: PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/** 每個分部 `count` 小節；第 n 小節的四個音相同，由小節號與分部決定音高。 */
function makeProject(partCount = 2, count = 12): JianpuProject {
	return buildJianpuProject({
		meta: { title: '複製貼上', composer: '', source: '', sourceApp: '' },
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
		parts: Array.from({ length: partCount }, (_, p) =>
			createPart({
				id: `p${p + 1}`,
				name: `分部${p + 1}`,
				measures: Array.from({ length: count }, (_m, i): PartMeasure => ({
					no: i + 1,
					multiRest: null,
					voices: [
						{
							events: Array.from({ length: 4 }, () =>
								createNoteEvent({
									type: 'note',
									pitches: [{ step: STEPS[i % 7]!, octave: 3 + p, alter: 0 }],
									duration: '4',
								}),
							),
						},
					],
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
}

/** 將第 `from` 小節起的 `count` 小節改成合併的休止。 */
function setRest(project: JianpuProject, partIdx: number, from: number, count: number): void {
	const measures = project.parts[partIdx]!.measures.slice(from - 1, from - 1 + count);
	for (const m of measures) m.voices = [{ events: [] }];
	measures[0]!.multiRest = count;
}

function open(project = makeProject(), viewMode: 'part' | 'score' = 'score'): Workspace {
	const ws = createWorkspace();
	ws.loadProject(project);
	ws.setViewMode(viewMode);
	return ws;
}

const hitAt = (ws: Workspace, no: number, partIdx: number, allParts = false): MeasureHit => ({
	box: ws.getSnapshot().measureBoxes.find((b) => b.partIdx === partIdx && no >= b.firstNo && no <= b.lastNo)!,
	allParts,
});

/** 選取 `from` 到 `to` 小節；`partIdx` 為 `'all'` 時選取所有分部。 */
function select(ws: Workspace, partIdx: number | 'all', from: number, to = from): void {
	const idx = partIdx === 'all' ? 0 : partIdx;
	ws.click(null, { measure: hitAt(ws, from, idx, partIdx === 'all') });
	if (to !== from) ws.click(null, { shift: true, measure: hitAt(ws, to, idx) });
}

const ctrl = (ws: Workspace, key: string) => ws.pressKey({ key, ctrlKey: true });
const proj = (ws: Workspace): JianpuProject => ws.getSnapshot().project!;
const measureOf = (ws: Workspace, partIdx: number, no: number): PartMeasure =>
	proj(ws).parts[partIdx]!.measures[no - 1]!;
const events = (ws: Workspace, partIdx: number, no: number, voice = 0): NoteEvent[] =>
	measureOf(ws, partIdx, no).voices[voice]!.events;
/** 每小節第一個音的音名與八度，沒有內容時為 `-`。 */
const tones = (ws: Workspace, partIdx: number): string =>
	proj(ws)
		.parts[partIdx]!.measures.map((m) => {
			const pitch = m.voices[0]!.events[0]?.pitches[0];
			return pitch ? `${pitch.step}${pitch.octave}` : '-';
		})
		.join(' ');
const rests = (ws: Workspace, partIdx: number) =>
	proj(ws).parts[partIdx]!.measures.flatMap((m) => (m.multiRest ? [[m.no, m.multiRest]] : []));

describe('複製、剪下、清空與以小節貼上', () => {
	it('複製後貼上會覆蓋目標，保留原譜音高，復原一次即還原', () => {
		const ws = open();
		select(ws, 0, 1, 2);
		expect(ctrl(ws, 'c')).toEqual({ handled: true, mutated: false });
		expect(ws.getSnapshot().canUndo).toBe(false);
		select(ws, 1, 5);
		expect(ctrl(ws, 'v')).toEqual({ handled: true, mutated: true });
		expect(tones(ws, 1)).toBe('C4 D4 E4 F4 C3 D3 B4 C4 D4 E4 F4 G4');
		expect(ws.getSnapshot().measureSelection).toMatchObject({ partIdxs: [1], fromNo: 5, toNo: 6 });
		ws.undo();
		expect(tones(ws, 1)).toBe('C4 D4 E4 F4 G4 A4 B4 C4 D4 E4 F4 G4');
		expect(ws.getSnapshot().canUndo).toBe(false);
	});

	it('剪下與 Delete 只清除內容，小節保留', () => {
		const ws = open();
		select(ws, 0, 2, 3);
		ctrl(ws, 'x');
		expect(tones(ws, 0).startsWith('C3 - - F3')).toBe(true);
		expect(proj(ws).global.measures).toHaveLength(12);
		select(ws, 0, 7);
		ctrl(ws, 'v');
		expect(tones(ws, 0)).toBe('C3 - - F3 G3 A3 D3 E3 D3 E3 F3 G3');
		select(ws, 'all', 12);
		expect(ws.pressKey('Delete').mutated).toBe(true);
		expect([events(ws, 0, 12), events(ws, 1, 12)]).toEqual([[], []]);
		// 已經沒有內容時不留下復原紀錄
		expect(ws.pressKey('Delete')).toEqual({ handled: true, mutated: false });
	});

	it('內容包含所有記號，不包含拍號、小節線、換行與寬度', () => {
		const project = makeProject(1);
		const source = project.parts[0]!.measures[0]!;
		Object.assign(source.voices[0]!.events[0]!, {
			lyrics: [{ verse: 1, text: '光', syllabic: 'single' }],
			chordName: 'Am7',
			techniques: ['二'],
			articulations: ['accent'],
			ornaments: ['tr'],
			tremolo: 3,
		});
		source.voices.push({ events: [createRestEvent('1')] });
		source.dynamics = [{ at: 0, text: 'mf' }];
		source.texts = [{ at: 0, text: '漸慢', class: 'expression' }];
		source.manualBreak = true;
		source.pageBreak = true;
		const [gm] = project.global.measures;
		Object.assign(gm!, { time: [3, 4], key: 2, tempo: { beat: '4', bpm: 90 }, section: '甲' });
		project.parts[0]!.measureWidths = { 1: 1.5 };
		const expected = structuredClone({
			voices: source.voices,
			dynamics: source.dynamics,
			texts: source.texts,
		});
		const globals = structuredClone(project.global);
		const ws = open(project, 'part');
		select(ws, 0, 1);
		ctrl(ws, 'c');
		select(ws, 0, 6);
		ctrl(ws, 'v');
		const pasted = measureOf(ws, 0, 6);
		expect(pasted).toMatchObject(expected);
		expect([pasted.manualBreak, pasted.pageBreak]).toEqual([undefined, undefined]);
		expect(proj(ws).global).toEqual(globals);
		expect(proj(ws).parts[0]!.measureWidths).toEqual({ 1: 1.5 });
	});

	it('拍號不同時照原樣貼上，由拍數檢查標出', () => {
		const project = makeProject(1);
		project.global.measures[5]!.time = [3, 4];
		project.parts[0]!.measures[5]!.voices[0]!.events.pop();
		const ws = open(project, 'part');
		select(ws, 0, 1);
		ctrl(ws, 'c');
		select(ws, 0, 6);
		ctrl(ws, 'v');
		expect(events(ws, 0, 6)).toHaveLength(4);
		expect(validatePartBeats(proj(ws).global.measures, proj(ws).parts[0]!).map((b) => b.measureNo)).toEqual([
			6,
		]);
	});
});

describe('分部的對應', () => {
	it('所有分部依順序對應；一個分部貼到所有分部時只貼到目前分部', () => {
		const ws = open(makeProject(3));
		select(ws, 'all', 1);
		ctrl(ws, 'c');
		select(ws, 'all', 4);
		ctrl(ws, 'v');
		expect([0, 1, 2].map((i) => tones(ws, i).split(' ')[3])).toEqual(['C3', 'C4', 'C5']);
		select(ws, 0, 2);
		ctrl(ws, 'c');
		ws.setActivePart(1);
		select(ws, 'all', 6);
		ctrl(ws, 'v');
		expect([0, 1, 2].map((i) => tones(ws, i).split(' ')[5])).toEqual(['A3', 'D3', 'A5']);
	});

	it('所有分部不能貼到一個分部；分部數量不同時也不貼上', () => {
		const ws = open(makeProject(3));
		select(ws, 'all', 1);
		ctrl(ws, 'c');
		select(ws, 1, 4);
		expect(ctrl(ws, 'v')).toEqual({ handled: true, mutated: false });
		expect(ws.getSnapshot().statusMessage).toContain('請先選取所有分部的小節');
		ws.loadProject(makeProject(2));
		ws.setViewMode('score');
		select(ws, 'all', 4);
		expect(ctrl(ws, 'v').mutated).toBe(false);
		expect(ws.getSnapshot().statusMessage).toContain('複製了 3 個分部');
	});

	it('改開另一份專案後仍可貼上，且不受之後的修改影響；新的編輯器沒有內容可貼', () => {
		const ws = open();
		select(ws, 0, 3);
		ctrl(ws, 'c');
		ws.pressKey('Delete');
		ws.loadProject(makeProject(1));
		ws.setViewMode('part');
		select(ws, 0, 1);
		ctrl(ws, 'v');
		expect(tones(ws, 0).startsWith('E3 D3')).toBe(true);
		const fresh = open();
		select(fresh, 0, 1);
		expect(ctrl(fresh, 'v').mutated).toBe(false);
	});
});

describe('連結線、圓滑線與連音', () => {
	/** 第 2～3 小節有圓滑線與連結線，第 3～4、1～2 小節也各有一組，並有一組三連音。 */
	function withLines(): JianpuProject {
		const project = makeProject(1);
		const at = (no: number, i: number): NoteEvent =>
			project.parts[0]!.measures[no - 1]!.voices[0]!.events[i]!;
		for (const [id, from, to] of [
			['a', 1, 2],
			['b', 2, 3],
			['c', 3, 4],
		] as const) {
			at(from, 2).slurStart.push(id);
			at(to, 1).slurEnd.push(id);
		}
		for (const no of [1, 2, 3]) at(no, 3).tieStart = true;
		for (const i of [0, 1, 2]) at(2, i).tuplet = { actual: 3, normal: 2, id: 't' };
		return project;
	}
	const slurs = (ws: Workspace, no: number) =>
		events(ws, 0, no).flatMap((ev) => [
			...ev.slurStart.map((s) => `+${s}`),
			...ev.slurEnd.map((s) => `-${s}`),
		]);

	it('只有兩端都在範圍內的線才會貼上，重複貼上也不會混在一起', () => {
		const ws = open(withLines(), 'part');
		select(ws, 0, 2, 3);
		ctrl(ws, 'c');
		for (const no of [6, 8]) {
			select(ws, 0, no);
			ctrl(ws, 'v');
			expect(slurs(ws, no)).toHaveLength(1);
			expect(slurs(ws, no + 1)).toEqual([slurs(ws, no)[0]!.replace('+', '-')]);
			expect(events(ws, 0, no)[3]!.tieStart).toBe(true);
			expect(events(ws, 0, no + 1)[3]!.tieStart).toBe(false);
		}
		const ids = [2, 6, 8].map((no) => events(ws, 0, no)[0]!.tuplet!.id);
		expect(new Set([...ids, ...[2, 6, 8].map((no) => slurs(ws, no).join())]).size).toBe(6);
		expect(events(ws, 0, 6)[2]!.tuplet!.id).toBe(ids[1]);
		// 來源不變
		expect(slurs(ws, 2)).toEqual(['-a', '+b']);
	});

	it.each(['paste', 'clear'] as const)('目標原有的線有一端被覆蓋時整條移除（%s）', (op) => {
		const ws = open(withLines(), 'part');
		select(ws, 0, 10);
		ctrl(ws, 'c');
		select(ws, 0, 3);
		if (op === 'paste') ctrl(ws, 'v');
		else ws.pressKey('Delete');
		expect([1, 2, 3, 4].map((no) => slurs(ws, no))).toEqual([['+a'], ['-a'], [], []]);
		expect(events(ws, 0, 1)[3]!.tieStart).toBe(true);
		expect(events(ws, 0, 2)[3]!.tieStart).toBe(false);
	});

	it('整首共用同一個圓滑線編號時（MusicXML、ABC 匯入），只處理範圍內的線', () => {
		const project = withLines();
		for (const m of project.parts[0]!.measures) {
			for (const ev of m.voices[0]!.events) {
				ev.slurStart = ev.slurStart.map(() => 's1');
				ev.slurEnd = ev.slurEnd.map(() => 's1');
			}
		}
		const ws = open(project, 'part');
		select(ws, 0, 2, 3);
		ctrl(ws, 'c');
		select(ws, 0, 8);
		ctrl(ws, 'v');
		expect([8, 9].map((no) => slurs(ws, no).length)).toEqual([1, 1]);
		select(ws, 0, 3);
		ws.pressKey('Delete');
		// 第 1～2 小節的線不受影響
		expect([1, 2, 3, 4].map((no) => slurs(ws, no))).toEqual([['+s1'], ['-s1'], [], []]);
		expect([8, 9].map((no) => slurs(ws, no).length)).toEqual([1, 1]);
	});
});

describe('數小節休止', () => {
	it('只覆蓋其中幾小節時，前後剩下的各自合併', () => {
		const project = makeProject(2);
		setRest(project, 0, 3, 8);
		const ws = open(project);
		select(ws, 0, 1, 2);
		ctrl(ws, 'c');
		select(ws, 0, 6);
		ctrl(ws, 'v');
		expect(rests(ws, 0)).toEqual([
			[3, 3],
			[8, 3],
		]);
		expect(tones(ws, 0)).toBe('C3 D3 - - - C3 D3 - - - F3 G3');
	});

	it('複製休止時裁切到選取範圍，貼上後仍合併顯示', () => {
		const project = makeProject(2);
		setRest(project, 0, 3, 4);
		const ws = open(project);
		select(ws, 0, 5, 7);
		ctrl(ws, 'c');
		select(ws, 1, 9);
		ctrl(ws, 'v');
		expect(rests(ws, 1)).toEqual([[9, 2]]);
		expect(tones(ws, 1).split(' ').slice(8, 12)).toEqual(['-', '-', 'B3', 'G4']);
	});

	it('清空時休止維持合併', () => {
		const project = makeProject(1);
		setRest(project, 0, 3, 4);
		const ws = open(project, 'part');
		select(ws, 0, 2, 4);
		ws.pressKey('Delete');
		expect(rests(ws, 0)).toEqual([[3, 4]]);
		expect(events(ws, 0, 2)).toEqual([]);
	});
});

describe('貼到曲尾自動補小節', () => {
	it('沿用最後一小節的拍號與調號，終止線移到新的曲尾，其他分部補空白小節', () => {
		const project = makeProject(3);
		Object.assign(project.global.measures[11]!, {
			time: [3, 4],
			key: 2,
			tempo: { beat: '4', bpm: 90 },
			section: '尾聲',
		});
		const before = structuredClone(project);
		const ws = open(project);
		select(ws, 0, 1, 4);
		ctrl(ws, 'c');
		select(ws, 1, 11);
		ctrl(ws, 'v');
		const { measures } = proj(ws).global;
		expect(measures).toHaveLength(14);
		expect(measures.map((m) => m.no)).toEqual(Array.from({ length: 14 }, (_, i) => i + 1));
		const added = { time: [3, 4], key: 2, tempo: null, section: null };
		expect(measures[12]).toMatchObject({ ...added, barRight: 'normal' });
		expect(measures[13]).toMatchObject({ ...added, barRight: 'final' });
		expect(measures[11]).toMatchObject({ barRight: 'normal', section: '尾聲' });
		expect(tones(ws, 1).split(' ').slice(10)).toEqual(['C3', 'D3', 'E3', 'F3']);
		for (const partIdx of [0, 2]) {
			expect(tones(ws, partIdx).split(' ').slice(12)).toEqual(['-', '-']);
			expect(proj(ws).parts[partIdx]!.measures.map((m) => m.no)).toHaveLength(14);
		}
		expect(ws.getSnapshot().measureSelection).toMatchObject({ partIdxs: [1], fromNo: 11, toNo: 14 });
		expect(ws.getSnapshot().statusMessage).toContain('曲尾已補 2 小節');
		// 補小節與貼上一次復原
		ws.undo();
		expect(proj(ws)).toEqual(before);
		expect(ws.getSnapshot().canUndo).toBe(false);
	});

	it('曲尾不是終止線時不變更小節線', () => {
		const project = makeProject(1);
		project.global.measures[11]!.barRight = 'repeatEnd';
		const ws = open(project, 'part');
		select(ws, 0, 1, 2);
		ctrl(ws, 'c');
		select(ws, 0, 12);
		ctrl(ws, 'v');
		expect(
			proj(ws)
				.global.measures.slice(11)
				.map((m) => m.barRight),
		).toEqual(['repeatEnd', 'normal']);
	});

	it('剛好放得下時不補小節', () => {
		const ws = open();
		select(ws, 0, 1, 2);
		ctrl(ws, 'c');
		select(ws, 0, 11);
		ctrl(ws, 'v');
		expect(proj(ws).global.measures).toHaveLength(12);
		expect(proj(ws).global.measures[11]!.barRight).toBe('final');
	});

	it('曲尾是數小節休止時，貼上處拆開，其他分部接著休止', () => {
		const project = makeProject(2);
		setRest(project, 0, 8, 5);
		setRest(project, 1, 10, 3);
		const ws = open(project);
		select(ws, 0, 1, 4);
		ctrl(ws, 'c');
		select(ws, 0, 11);
		ctrl(ws, 'v');
		expect(rests(ws, 0)).toEqual([[8, 3]]);
		expect(tones(ws, 0).split(' ').slice(7)).toEqual(['-', '-', '-', 'C3', 'D3', 'E3', 'F3']);
		expect(rests(ws, 1)).toEqual([[10, 5]]);
		ws.setViewMode('part');
		expect(ws.getSnapshot().measureBoxes.at(-1)).toMatchObject({ firstNo: 14, lastNo: 14 });
	});
});

describe('右鍵選單與既有按鍵', () => {
	const menu = (ws: Workspace, no: number, partIdx = 0) =>
		ws.openContextMenu({ partIdx, measureNo: no, hit: null, measure: hitAt(ws, no, partIdx) });
	const run = (ws: Workspace, op: 'copy' | 'cut' | 'paste' | 'clear') =>
		ws.executeContextAction({ type: 'measureContent', op });

	it('沒有選取時作用於按右鍵的小節，結果與按鍵相同', () => {
		const ws = open();
		expect(menu(ws, 1)?.availability).toMatchObject({ copyMeasures: true, pasteMeasures: false });
		run(ws, 'copy');
		expect(menu(ws, 5, 1)?.availability.pasteMeasures).toBe(true);
		expect(ws.getSnapshot().measureSelection).toMatchObject({ partIdxs: [1], fromNo: 5, toNo: 5 });
		expect(run(ws, 'paste')).toBe(true);
		expect(tones(ws, 1).split(' ')[4]).toBe('C3');
		menu(ws, 1);
		run(ws, 'clear');
		expect(events(ws, 0, 1)).toEqual([]);
	});

	it('在選取範圍內按右鍵保留範圍，點到音符也一樣；在範圍外改選該小節', () => {
		const ws = open();
		select(ws, 0, 2, 4);
		const hit = { kind: 'pitch', partIdx: 0, measureNo: 3, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 } as const;
		ws.openContextMenu({ partIdx: 0, measureNo: 3, hit, measure: hitAt(ws, 3, 0) });
		expect(ws.getSnapshot().measureSelection).toMatchObject({ fromNo: 2, toNo: 4 });
		run(ws, 'clear');
		expect(tones(ws, 0).startsWith('C3 - - - G3')).toBe(true);
		menu(ws, 8);
		expect(ws.getSnapshot().measureSelection).toMatchObject({ fromNo: 8, toNo: 8 });
	});

	it('選取音符時按鍵行為不變', () => {
		const ws = open();
		ws.click({ kind: 'pitch', partIdx: 0, measureNo: 3, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
		for (const key of ['c', 'x', 'v']) expect(ctrl(ws, key).handled).toBe(false);
		ws.pressKey('Delete');
		expect(events(ws, 0, 3)).toHaveLength(3);
	});
});
