import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { buildPlaybackTimeline } from './playback';
import type { GlobalMeasure, JianpuProject, NoteEvent, PartMeasure } from './types';

function evNote(
	step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
	octave = 4,
	alter = 0,
	duration: NoteEvent['duration'] = '4',
	extra?: Partial<NoteEvent>,
): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave, alter }],
		duration,
		dots: 0,
		tuplet: null,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		ornaments: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		grace: false,
		...extra,
	};
}

function evRest(duration: NoteEvent['duration'] = '4', extra?: Partial<NoteEvent>): NoteEvent {
	return {
		type: 'rest',
		pitches: [],
		duration,
		dots: 0,
		tuplet: null,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		ornaments: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		grace: false,
		...extra,
	};
}

function makeDualPartProject(
	globalMeasures: GlobalMeasure[],
	p0Measures: PartMeasure[],
	p1Measures?: PartMeasure[],
): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: {
			title: '播放測試曲',
			composer: '測試',
			source: 'test.enc',
			sourceApp: 'test',
		},
		global: { measures: globalMeasures },
		parts: [
			{
				id: 'p0',
				name: '主奏',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: p0Measures,
			},
			...(p1Measures
				? [
						{
							id: 'p1',
							name: '伴奏',
							octaveBase: 'C4',
							octaveShift: 0,
							jianpuKey: [{ from: 1, mode: 'follow' as const }],
							measures: p1Measures,
						},
					]
				: []),
		],
		texts: [],
		styles: {},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'auto',
		},
	};
}

describe('Ticket 06 — 播放時間軸引擎 buildPlaybackTimeline (Seam 3)', () => {
	it('忽略固定調簡譜與移八度顯示，只依原譜音高計算 MIDI 與依累積速度計算附點／三連音／倚音時長', () => {
		const gms: GlobalMeasure[] = [
			{
				no: 1,
				time: [4, 4],
				key: 2, // D 大調
				tempo: { beat: '4', bpm: 120 }, // 1 拍 = 0.5s
				barLeft: 'normal',
				barRight: 'normal',
				volta: null,
				section: null,
			},
			{
				no: 2,
				time: [2, 4],
				key: 2,
				tempo: { beat: '4', bpm: 60 }, // 1 拍 = 1.0s
				barLeft: 'normal',
				barRight: 'final',
				volta: null,
				section: null,
			},
		];
		const pms: PartMeasure[] = [
			{
				no: 1,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('F', 4, 1, '4', { dots: 1 }), // 0.75s, MIDI 66
							evNote('C', 5, 1, '8'), // 0.25s, MIDI 73
							evNote('D', 4, 0, '8', { tuplet: { actual: 3, normal: 2, id: 't1' } }), // 1/6s * 2? at 120bpm: eighth=0.25s * 2/3 = 1/6s
							evNote('E', 4, 0, '8', { tuplet: { actual: 3, normal: 2, id: 't1' } }),
							evNote('F', 4, 1, '8', { tuplet: { actual: 3, normal: 2, id: 't1' } }),
							evNote('A', 4, 0, '4'), // 0.5s (total m1 = 0.75 + 0.25 + 0.5 + 0.5 = 2.0s)
						],
					},
				],
				dynamics: [],
				texts: [],
			},
			{
				no: 2,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('B', 4, 0, '8', { grace: true }), // 倚音偷取主音一小段時間，不拉長小節
							evNote('A', 4, 0, '2'), // 總共應維持 2.0s（含倚音），total m2 = 2.0s
						],
					},
				],
				dynamics: [],
				texts: [],
			},
		];

		const proj = makeDualPartProject(gms, pms);
		proj.parts[0]!.jianpuKey = [{ from: 1, mode: 'fixed', key: 0 }];
		proj.parts[0]!.octaveShift = 2;

		const full = buildPlaybackTimeline(proj, { partIdx: 0 });
		expect(full.sounds[0]!.midi).toBe(66); // F#4
		expect(full.sounds[1]!.midi).toBe(73); // C#5
		expect(full.sounds[0]!.durationSec).toBeCloseTo(0.75, 4);
		expect(full.sounds[1]!.durationSec).toBeCloseTo(0.25, 4);
		expect(full.sounds[2]!.durationSec).toBeCloseTo(1 / 6, 4);
		expect(full.sounds[3]!.durationSec).toBeCloseTo(1 / 6, 4);
		expect(full.sounds[4]!.durationSec).toBeCloseTo(1 / 6, 4);
		// 第 2 小節 60 BPM：總長 2.0s，全曲 4.0s
		expect(full.totalDurationSec).toBeCloseTo(4.0, 4);
		// 倚音 + 主音加起來仍嚴格等於 2.0s（第 2 小節內）
		const graceSound = full.sounds[6]!;
		const mainAfterGrace = full.sounds[7]!;
		expect(graceSound.startSec).toBeCloseTo(2.0, 4);
		expect(graceSound.durationSec).toBeGreaterThan(0);
		expect(graceSound.durationSec + mainAfterGrace.durationSec).toBeCloseTo(2.0, 4);

		// 從第 2 小節起播：保留該小節累積出的 60 BPM，總長為 2.0s 且時間從 0 起算
		const fromM2 = buildPlaybackTimeline(proj, { partIdx: 0, startMeasureNo: 2 });
		expect(fromM2.totalDurationSec).toBeCloseTo(2.0, 4);
		expect(fromM2.sounds[0]!.startSec).toBeCloseTo(0, 4);
	});

	it('合併跨小節連結線（tieStart）為單次延音，但保留逐音游標高亮切片', () => {
		const gms: GlobalMeasure[] = [1, 2].map((no) => ({
			no,
			time: [2, 4],
			key: 0,
			tempo: no === 1 ? { beat: '4', bpm: 120 } : null,
			barLeft: 'normal',
			barRight: no === 2 ? 'final' : 'normal',
			volta: null,
			section: null,
		}));
		const pms: PartMeasure[] = [
			{
				no: 1,
				multiRest: null,
				voices: [{ events: [evNote('C', 4, 0, '4'), evNote('G', 4, 0, '4', { tieStart: true })] }],
				dynamics: [],
				texts: [],
			},
			{
				no: 2,
				multiRest: null,
				voices: [{ events: [evNote('G', 4, 0, '2')] }],
				dynamics: [],
				texts: [],
			},
		];
		const proj = makeDualPartProject(gms, pms);
		const tl = buildPlaybackTimeline(proj, { partIdx: 0 });

		// 聲音只有 C4(0.5s) 與 合併後的 G4(0.5 + 1.0 = 1.5s)
		expect(tl.sounds).toHaveLength(2);
		expect(tl.sounds[1]!.midi).toBe(67);
		expect(tl.sounds[1]!.startSec).toBeCloseTo(0.5, 4);
		expect(tl.sounds[1]!.durationSec).toBeCloseTo(1.5, 4);

		// 但游標高亮切為 3 段：M1[0], M1[1], M2[0]
		expect(tl.cursors).toHaveLength(3);
		expect(tl.cursors[1]).toMatchObject({ measureNo: 1, eventIdx: 1 });
		expect(tl.cursors[2]).toMatchObject({ measureNo: 2, eventIdx: 0 });
		expect(tl.cursors[2]!.startSec).toBeCloseTo(1.0, 4);
		expect(tl.cursors[2]!.endSec).toBeCloseTo(2.0, 4);
	});

	it('正確展開反覆記號與一／二跳房順序，並支援單一分部與全曲雙分部播放與休止符游標', () => {
		const gms: GlobalMeasure[] = [
			{
				no: 1,
				time: [2, 4],
				key: 0,
				tempo: { beat: '4', bpm: 120 },
				barLeft: 'repeatStart',
				barRight: 'normal',
				volta: null,
				section: null,
			},
			{
				no: 2,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'repeatEnd',
				volta: '1.',
				section: null,
			},
			{
				no: 3,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'normal',
				volta: '2.',
				section: null,
			},
			{
				no: 4,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'final',
				volta: null,
				section: null,
			},
		];
		const p0: PartMeasure[] = [
			{ no: 1, multiRest: null, voices: [{ events: [evNote('C', 4, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 2, multiRest: null, voices: [{ events: [evRest('2')] }], dynamics: [], texts: [] }, // 休止符
			{ no: 3, multiRest: null, voices: [{ events: [evNote('E', 4, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 4, multiRest: null, voices: [{ events: [evNote('G', 4, 0, '2')] }], dynamics: [], texts: [] },
		];
		const p1: PartMeasure[] = [
			{ no: 1, multiRest: null, voices: [{ events: [evNote('C', 3, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 2, multiRest: null, voices: [{ events: [evNote('G', 3, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 3, multiRest: null, voices: [{ events: [evNote('E', 3, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 4, multiRest: null, voices: [{ events: [evNote('C', 3, 0, '2')] }], dynamics: [], texts: [] },
		];
		const proj = makeDualPartProject(gms, p0, p1);

		const solo0 = buildPlaybackTimeline(proj, { partIdx: 0 });
		expect(solo0.measurePassOrder).toEqual([1, 2, 1, 3, 4]);
		// p0 第 2 小節為休止符，應不發聲但留下游標高亮切片
		expect(solo0.sounds.map((s) => s.midi)).toEqual([60, 60, 64, 67]);
		expect(solo0.cursors).toHaveLength(5);
		expect(solo0.cursors[1]).toMatchObject({ partIdx: 0, measureNo: 2, eventIdx: 0 });

		const tutti = buildPlaybackTimeline(proj, { partIdx: null });
		expect(tutti.sounds.filter((s) => s.partIdx === 0)).toHaveLength(4);
		expect(tutti.sounds.filter((s) => s.partIdx === 1)).toHaveLength(5);
		expect(tutti.totalDurationSec).toBeCloseTo(5.0, 4);
	});

	it('支援三次反覆（1,2 跳房與第 3 房）且跨過缺聲部小節時清除殘留連結線', () => {
		const gms: GlobalMeasure[] = [
			{
				no: 1,
				time: [2, 4],
				key: 0,
				tempo: { beat: '4', bpm: 120 },
				barLeft: 'repeatStart',
				barRight: 'normal',
				volta: null,
				section: null,
			},
			{
				no: 2,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'repeatEnd',
				volta: '1,2.',
				section: null,
			},
			{
				no: 3,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'normal',
				volta: '3.',
				section: null,
			},
			{
				no: 4,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'normal',
				volta: null,
				section: null,
			},
			{
				no: 5,
				time: [2, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'final',
				volta: null,
				section: null,
			},
		];
		const p0: PartMeasure[] = [
			{ no: 1, multiRest: null, voices: [{ events: [evNote('C', 4, 0, '2')] }], dynamics: [], texts: [] },
			{ no: 2, multiRest: null, voices: [{ events: [evNote('D', 4, 0, '2')] }], dynamics: [], texts: [] },
			{
				no: 3,
				multiRest: null,
				voices: [
					{ events: [evNote('E', 4, 0, '2')] },
					{ events: [evNote('G', 3, 0, '2', { tieStart: true })] },
				],
				dynamics: [],
				texts: [],
			},
			{ no: 4, multiRest: null, voices: [{ events: [evNote('F', 4, 0, '2')] }], dynamics: [], texts: [] }, // 第 2 聲部缺席
			{
				no: 5,
				multiRest: null,
				voices: [
					{ events: [evNote('G', 4, 0, '2')] },
					{ events: [evNote('G', 3, 0, '2')] }, // 應獨立發聲，不可吃前一小節缺聲部的 tie
				],
				dynamics: [],
				texts: [],
			},
		];
		const tl = buildPlaybackTimeline(makeDualPartProject(gms, p0), { partIdx: 0 });
		expect(tl.measurePassOrder).toEqual([1, 2, 1, 2, 1, 3, 4, 5]);
		const g3Notes = tl.sounds.filter((s) => s.midi === 55);
		expect(g3Notes).toHaveLength(2);
		expect(g3Notes[0]!.durationSec).toBeCloseTo(1.0, 4);
		expect(g3Notes[1]!.durationSec).toBeCloseTo(1.0, 4);
	});
});

describe('多小節跳房的播放順序', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/1\nK:C\n${body}\n`);

	it.each([
		['各一小節', '|: C |[1 D :|[2 E | F |]', [1, 2, 1, 3, 4]],
		['第 1 個兩小節', '|: C |[1 D | E :|[2 F | G |]', [1, 2, 3, 1, 4, 5]],
		['第 1 個三小節', '|: C |[1 D | E | F :|[2 G |]', [1, 2, 3, 4, 1, 5]],
		['合併跳房加第 3 個', '|: C |[1,2 D | E :|[3 F |]', [1, 2, 3, 1, 2, 3, 1, 4]],
		['三個各兩小節', '|: C |[1 D | E :|[2 F | G :|[3 A | B |]', [1, 2, 3, 1, 4, 5, 1, 6, 7]],
		['兩段反覆', '|: C |[1 D | E :|[2 F |: G |[1 A | B :|[2 c |]', [1, 2, 3, 1, 4, 5, 6, 7, 5, 8]],
	])('%s', async (_, body, expected) => {
		const timeline = buildPlaybackTimeline(await load(body));
		expect(timeline.measurePassOrder).toEqual(expected);
		expect(timeline.sounds).toHaveLength(expected.length);
		expect(timeline.cursors.map((c) => c.measureNo)).toEqual(expected);
	});

	it('跳房涵蓋的每一小節都有記號時，順序相同', async () => {
		const project = await load('|: C |[1 D | E :|[2 F | G |]');
		project.global.measures[2]!.volta = '1';
		project.global.measures[4]!.volta = '2';
		expect(buildPlaybackTimeline(project).measurePassOrder).toEqual([1, 2, 3, 1, 4, 5]);
	});

	it('從跳房中間開始播放', async () => {
		const project = await load('|: C |[1 D | E :|[2 F | G |]');
		expect(buildPlaybackTimeline(project, { startMeasureNo: 3 }).measurePassOrder).toEqual([3, 1, 4, 5]);
	});
});

describe('連結線與空小節', () => {
	const sounds = async (body: string, change: (project: JianpuProject) => void): Promise<number[][]> => {
		const project = await abcToProject(`X:1\nT:t\nM:4/4\nL:1/1\nQ:1/4=60\nK:C\n${body}\n`);
		change(project);
		return buildPlaybackTimeline(project).sounds.map((s) => [s.midi, s.startSec, s.durationSec]);
	};

	it('隔著空小節的同音高的音重新發聲', async () => {
		const actual = await sounds('C- | D | C |]', (project) => {
			project.parts[0]!.measures[1]!.voices[0]!.events = [];
		});
		expect(actual).toEqual([
			[60, 0, 4],
			[60, 8, 4],
		]);
	});

	it('只有一個聲部是空的時，不影響另一個聲部的連結線', async () => {
		const actual = await sounds(
			'%%score (1 2)\nV:1\nV:2\n[V:1] c- | c- | c |]\n[V:2] C- | D | C |]',
			(project) => {
				project.parts[0]!.measures[1]!.voices[1]!.events = [];
			},
		);
		expect(actual).toEqual([
			[72, 0, 12],
			[60, 0, 4],
			[60, 8, 4],
		]);
	});
});
