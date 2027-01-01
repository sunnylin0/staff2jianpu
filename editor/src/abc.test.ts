import abcjs from 'abcjs';
import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import { validatePartBeats } from './editor';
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

function makeProject(
	globalMeasures: GlobalMeasure[],
	partMeasures: PartMeasure[],
	partOverrides?: Partial<JianpuProject['parts'][number]>,
): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: {
			title: '測試曲目',
			composer: '測試作者',
			source: 'test.enc',
			sourceApp: 'test',
		},
		global: { measures: globalMeasures },
		parts: [
			{
				id: 'p1',
				name: '梆笛',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: partMeasures,
				...partOverrides,
			},
		],
		texts: [],
		styles: {},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'auto',
			barsPerLine: 4,
		},
	};
}

describe('projectToFullAbc 轉換 (Seam 1)', () => {
	it('嚴格遵循 ADR-0002：固定 1=C 與 octaveShift 不影響五線譜 K: 調號與音高，且追蹤小節內臨時升降', () => {
		const gm: GlobalMeasure = {
			no: 1,
			time: [4, 4],
			key: 2, // D 大調（F#, C#）
			tempo: { beat: '4', bpm: 108 },
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		};
		const pm: PartMeasure = {
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('F', 4, 1, '4'), // D調內音 F#4 -> F2
						evNote('F', 4, 0, '4'), // 臨時還原 F4 -> =F2
						evNote('C', 5, 1, '4'), // D調內音 C#5 -> c2
						evNote('D', 4, 0, '4'), // D4 -> D2
					],
				},
			],
			dynamics: [],
			texts: [],
		};
		const proj = makeProject([gm], [pm], {
			jianpuKey: [{ from: 1, mode: 'fixed', key: 0 }],
			octaveShift: 2,
		});

		const abc = projectToFullAbc(proj);
		expect(abc).toMatch(/K:D\nV:P1 clef=treble/);
		expect(abc).toContain('Q:1/4=108');
		expect(abc).toMatch(/F2\s+=F2\s+c2\s+D2\s*\|]/);
	});

	it('低音域分部自動選用 bass 譜號並正確計算時值、附點、三連音與小節數休止', () => {
		const gms: GlobalMeasure[] = [1, 2, 3].map((no) => ({
			no,
			time: [4, 4],
			key: -1, // F 大調
			tempo: no === 1 ? { beat: '4', bpm: 80 } : null,
			barLeft: 'normal',
			barRight: no === 3 ? 'final' : 'normal',
			volta: null,
			section: null,
		}));
		const pms: PartMeasure[] = [
			{
				no: 1,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('F', 3, 0, '4', { dots: 1, tieStart: true }),
							evNote('F', 3, 0, '8', { slurStart: ['s1'] }),
							evNote('G', 3, 0, '8', { tuplet: { actual: 3, normal: 2, id: 't1' } }),
							evNote('A', 3, 0, '8', { tuplet: { actual: 3, normal: 2, id: 't1' } }),
							evNote('B', 3, -1, '8', {
								tuplet: { actual: 3, normal: 2, id: 't1' },
								slurEnd: ['s1'],
							}),
						],
					},
				],
				dynamics: [],
				texts: [],
			},
			{
				no: 2,
				multiRest: 2,
				voices: [{ events: [] }],
				dynamics: [],
				texts: [],
			},
		];
		const proj = makeProject(gms, pms, { name: '大提琴' });
		const abc = projectToFullAbc(proj);

		expect(abc).toMatch(/K:F\nV:P1 clef=bass/);
		expect(abc).toContain('F,3-');
		expect(abc).toContain('(F, (3G,A,B,)');
		expect(abc).toContain('Z2');
	});

	it('輸出多段 w: 歌詞與休止符歌詞，僅略過倚音且保持後續音符 w: 對位', () => {
		const gm: GlobalMeasure = {
			no: 1,
			time: [4, 4],
			key: 0,
			tempo: { beat: '4', bpm: 96 },
			barLeft: 'normal',
			barRight: 'normal',
			volta: null,
			section: null,
		};
		const pm: PartMeasure = {
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('C', 4, 0, '4', {
							lyrics: [
								{ verse: 1, text: 'hap', syllabic: 'begin' },
								{ verse: 2, text: '一', syllabic: 'single' },
							],
						}),
						evNote('D', 4, 0, '8', { grace: true }), // 倚音應略過歌詞
						evRest('4', {
							lyrics: [
								{ verse: 1, text: '休', syllabic: 'single' },
								{ verse: 2, text: '空', syllabic: 'single' },
							],
						}),
						evNote('E', 4, 0, '4', {
							lyrics: [
								{ verse: 1, text: 'py', syllabic: 'end' },
								{ verse: 2, text: '二', syllabic: 'single' },
							],
						}),
						evNote('F', 4, 0, '4', {
							lyrics: [{ verse: 1, text: '', syllabic: 'single', extend: true }],
						}),
					],
				},
			],
			dynamics: [],
			texts: [],
		};
		const proj = makeProject([gm], [pm]);
		const abc = projectToFullAbc(proj);

		expect(abc).toContain('{D} "_休\\n空"z2');
		expect(abc).toContain('w: hap- py _');
		expect(abc).toContain('w: 一 二 *');
	});
});

describe('Ticket 06 — abcjs 離線相容性驗證 (Seam 2)', () => {
	it('含反覆、跳房、中途變調／變拍／變速、多聲部與休止符歌詞的 ABC 可被 abcjs.parseOnly 零警告解析', () => {
		const gms: GlobalMeasure[] = [
			{
				no: 1,
				time: [4, 4],
				key: 0,
				tempo: { beat: '4', bpm: 100 },
				barLeft: 'repeatStart',
				barRight: 'normal',
				volta: null,
				section: 'A段',
			},
			{
				no: 2,
				time: [4, 4],
				key: 0,
				tempo: null,
				barLeft: 'normal',
				barRight: 'repeatEnd',
				volta: '1.',
				section: null,
			},
			{
				no: 3,
				time: [3, 4],
				key: 2, // 轉 D 大調
				tempo: { beat: '4', bpm: 132 },
				barLeft: 'normal',
				barRight: 'final',
				volta: '2.',
				section: 'B段',
			},
		];
		const pms: PartMeasure[] = [
			{
				no: 1,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('C', 4, 0, '4', {
								lyrics: [{ verse: 1, text: '春', syllabic: 'single' }],
							}),
							evRest('4', {
								lyrics: [{ verse: 1, text: '氣', syllabic: 'single' }],
							}),
							evNote('E', 4, 0, '4', {
								lyrics: [{ verse: 1, text: '風', syllabic: 'single' }],
							}),
							evNote('G', 4, 0, '4', {
								lyrics: [{ verse: 1, text: '吹', syllabic: 'single' }],
							}),
						],
					},
					{
						events: [evNote('C', 3, 0, '2'), evNote('G', 3, 0, '2')],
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
							evNote('A', 4, 0, '2', {
								lyrics: [{ verse: 1, text: '過', syllabic: 'single' }],
							}),
							evNote('G', 4, 0, '2', {
								lyrics: [{ verse: 1, text: '來', syllabic: 'single' }],
							}),
						],
					},
					{
						events: [evNote('F', 3, 0, '1')],
					},
				],
				dynamics: [],
				texts: [],
			},
			{
				no: 3,
				multiRest: null,
				voices: [
					{
						events: [
							evNote('D', 5, 0, '4', {
								lyrics: [{ verse: 1, text: '新', syllabic: 'single' }],
							}),
							evNote('F', 5, 1, '4', {
								lyrics: [{ verse: 1, text: '年', syllabic: 'single' }],
							}),
							evNote('A', 5, 0, '4', {
								lyrics: [{ verse: 1, text: '到', syllabic: 'single' }],
							}),
						],
					},
					{
						events: [evNote('D', 4, 0, '2', { dots: 1 })],
					},
				],
				dynamics: [],
				texts: [],
			},
		];

		const proj = makeProject(gms, pms);
		const abc = projectToFullAbc(proj);
		const tunes = abcjs.parseOnly(abc);

		expect(tunes).toHaveLength(1);
		const tune = tunes[0]!;
		expect(tune.warnings ?? []).toEqual([]);

		// 驗證第一聲部元素：休止符有 below annotation「氣」，緊鄰的 E 與 G 各對到「風」「吹」
		const allV0Elems = tune.lines.flatMap(
			(line) => (line.staff?.[0]?.voices?.[0] ?? []) as unknown as abcjs.AbcElem[],
		);
		const restElem = allV0Elems.find((el) => el.el_type === 'note' && el.rest);
		expect(restElem?.chord).toEqual(
			expect.arrayContaining([expect.objectContaining({ name: '氣', position: 'below' })]),
		);
		const lyricTexts = allV0Elems
			.filter((el) => el.el_type === 'note' && el.lyric?.length)
			.flatMap((el) => el.lyric!.map((l) => l.syllable));
		expect(lyricTexts).toEqual(['春', '風', '吹', '過', '來', '新', '年', '到']);

		expect(allV0Elems.filter((el) => el.el_type === 'note')).toHaveLength(9);
	});

	it('3/16 拍號空聲部使用分數時值、NaN BPM 安全保底、休止符不印 -，且倚音不另占音符', () => {
		const gm: GlobalMeasure = {
			no: 1,
			time: [3, 16],
			key: 0,
			tempo: { beat: '4', bpm: Number.NaN },
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		};
		const pm: PartMeasure = {
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('C', 4, 0, '16', { slurStart: ['s1'] }),
						evNote('D', 4, 0, '16', { grace: true }),
						evRest('16', {
							tieStart: true,
							slurEnd: ['s1'],
							lyrics: [{ verse: 1, text: '吸', syllabic: 'single' }],
						}),
						evNote('E', 4, 0, '16'),
					],
				},
				{ events: [] },
			],
			dynamics: [],
			texts: [],
		};
		const abc = projectToFullAbc(makeProject([gm], [pm]));
		expect(abc).toContain('Q:1/4=100');
		expect(abc).toContain('[V:P1v2] x3/2 |]');
		expect(abc).not.toContain('z1/2-');

		const tune = abcjs.parseOnly(abc)[0]!;
		expect(tune.warnings ?? []).toEqual([]);
		const v0Notes = (tune.lines[0]!.staff?.[0]?.voices?.[0] ?? []) as unknown as abcjs.AbcElem[];
		expect(v0Notes.filter((el) => el.el_type === 'note')).toHaveLength(3);
	});
});

describe('Ticket 08 — ABC 雙向匯出與匯入 (Seam 1)', () => {
	it('支援 %%jianpu 1 指令與多分部 V: 匯出，且 abcToProject 匯入時正確略過 %%jianpu 並還原原譜音高與歌詞', async () => {
		const gms: GlobalMeasure[] = [
			{
				no: 1,
				time: [4, 4],
				key: 0,
				tempo: { beat: '4', bpm: 92 },
				barLeft: 'normal',
				barRight: 'normal',
				volta: null,
				section: null,
			},
			{
				no: 2,
				time: [3, 4],
				key: 2, // 轉 D 大調
				tempo: null,
				barLeft: 'normal',
				barRight: 'final',
				volta: null,
				section: null,
			},
		];
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: 'ABC雙向測試', composer: '測試者', source: 'abc.test', sourceApp: 'test' },
			global: { measures: gms },
			parts: [
				{
					id: 'vocal',
					name: '人聲',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'fixed', key: 0 }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										evNote('C', 4, 0, '4', {
											lyrics: [
												{ verse: 1, text: '春', syllabic: 'single' },
												{ verse: 2, text: 'hap', syllabic: 'begin' },
											],
										}),
										evNote('D', 4, 0, '4', {
											lyrics: [
												{ verse: 1, text: '風', syllabic: 'single' },
												{ verse: 2, text: 'py', syllabic: 'end' },
											],
										}),
										evNote('E', 4, 0, '2', {
											slurStart: ['s1'],
											lyrics: [{ verse: 1, text: '吹', syllabic: 'single' }],
										}),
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
										evNote('F', 4, 1, '4', { slurEnd: ['s1'] }),
										evNote('F', 4, 0, '4'), // 臨時還原 F4
										evRest('4'),
									],
								},
							],
							dynamics: [],
							texts: [],
						},
					],
				},
				{
					id: 'piano',
					name: '鋼琴',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [{ events: [evNote('C', 3, 0, '2'), evNote('G', 3, 0, '2')] }],
							dynamics: [],
							texts: [],
						},
						{
							no: 2,
							multiRest: null,
							voices: [{ events: [evNote('D', 3, 0, '2', { dots: 1 })] }],
							dynamics: [],
							texts: [],
						},
					],
				},
			],
			texts: [],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
		};

		const ev0 = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		ev0.articulations = ['marcato'];
		const m2Rest = proj.parts[0]!.measures[1]!.voices[0]!.events[2]!;
		m2Rest.articulations = ['fermata'];

		const abcText = projectToFullAbc(proj, { jianpuDirective: true });
		expect(abcText).toContain('%%jianpu 1');
		expect(abcText).toContain('V:');
		expect(abcText).toContain('!marcato!');
		expect(abcText).toContain('!fermata!');

		const roundTripped = await abcToProject(abcText, 'roundtrip.abc');
		expect(roundTripped.meta.title).toContain('ABC雙向測試');
		expect(roundTripped.global.measures).toHaveLength(2);
		expect(roundTripped.global.measures[0]!.key).toBe(0);
		expect(roundTripped.global.measures[0]!.time).toEqual([4, 4]);
		expect(roundTripped.global.measures[1]!.key).toBe(2);
		expect(roundTripped.global.measures[1]!.time).toEqual([3, 4]);
		expect(roundTripped.parts).toHaveLength(2);
		expect(roundTripped.parts[0]!.name).toBe('人聲');
		expect(roundTripped.parts[1]!.name).toBe('鋼琴');
		expect(roundTripped.parts[0]!.measures[0]!.voices[0]!.events.map((e) => e.pitches[0])).toEqual([
			{ step: 'C', octave: 4, alter: 0 },
			{ step: 'D', octave: 4, alter: 0 },
			{ step: 'E', octave: 4, alter: 0 },
		]);
		expect(roundTripped.parts[0]!.measures[1]!.voices[0]!.events.map((e) => e.pitches[0])).toEqual([
			{ step: 'F', octave: 4, alter: 1 },
			{ step: 'F', octave: 4, alter: 0 },
			undefined,
		]);
		expect(roundTripped.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toEqual([
			{ verse: 1, text: '春', syllabic: 'single' },
			{ verse: 2, text: 'hap', syllabic: 'begin' },
		]);
		expect(roundTripped.parts[0]!.measures[0]!.voices[0]!.events[0]!.articulations).toEqual(['marcato']);
		expect(roundTripped.parts[0]!.measures[1]!.voices[0]!.events[2]!.articulations).toEqual(['fermata']);
	});
});

/** 匯入以四分音符為單位、100 拍的 ABC。 */
const loadAbc = (body: string, meter = '4/4'): Promise<JianpuProject> =>
	abcToProject(`X:1\nT:t\nM:${meter}\nL:1/4\nQ:1/4=100\n${body}\n`);
/** 事件的音名與時值，如 `C1 r2.`。 */
const eventText = (events: NoteEvent[]): string =>
	events.map((ev) => `${ev.pitches[0]?.step ?? 'r'}${ev.duration}${'.'.repeat(ev.dots)}`).join(' ');
/** 所有分部中拍數不符的小節號。 */
const beatIssues = (project: JianpuProject): number[] =>
	project.parts.flatMap((part) =>
		validatePartBeats(project.global.measures, part).map((issue) => issue.measureNo),
	);

describe('ABC 標準寫法：匯出再匯回', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/8\nQ:1/4=100\nK:C\n${body}\n`);
	const warnings = (abc: string): unknown => abcjs.parseOnly(abc)[0]!.warnings ?? [];
	const articulations = (project: JianpuProject): string[][] =>
		project.parts[0]!.measures.flatMap((m) => m.voices[0]!.events.map((ev) => ev.articulations));

	it('斷奏寫成 .C，與其他記號、和弦、連結線、圓滑線、三連音並用時都保留', async () => {
		const project = await load('C2 [CEG]2 C2- C2 | (C2 D2) (3CDE z2 |]');
		const [first, second] = project.parts[0]!.measures.map((m) => m.voices[0]!.events);
		first![0]!.articulations = ['staccato'];
		first![1]!.articulations = ['staccato', 'accent'];
		first![2]!.articulations = ['tenuto', 'staccato', 'fermata'];
		second![0]!.articulations = ['staccato'];
		for (const ev of second!.slice(2, 5)) ev.articulations = ['staccato'];

		const abc = projectToFullAbc(project);
		expect(abc).toContain('.C2 ');
		expect(abc).not.toContain('!staccato!');
		expect(warnings(abc)).toEqual([]);
		const back = await abcToProject(abc);
		expect(articulations(back).map((a) => [...a].sort())).toEqual(
			articulations(project).map((a) => [...a].sort()),
		);
		expect(projectToFullAbc(back)).toBe(abc);
	});

	it.each([
		['4', '1/4'],
		['4.', '3/8'],
		['2.', '3/4'],
		['8.', '3/16'],
		['1.', '3/2'],
		['4..', '7/16'],
		['8', '1/8'],
	])('拍位 %s 的速度寫成 Q:%s=72，曲首與曲中都保留', async (beat, unit) => {
		const project = await load('C8 | C8 |]');
		project.global.measures[0]!.tempo = { beat, bpm: 72 };
		project.global.measures[1]!.tempo = { beat, bpm: 90 };

		const abc = projectToFullAbc(project);
		expect(abc).toContain(`\nQ:${unit}=72\n`);
		expect(abc).toContain(`[Q:${unit}=90]`);
		expect(warnings(abc)).toEqual([]);
		const back = await abcToProject(abc);
		expect(back.global.measures.map((m) => m.tempo)).toEqual([
			{ beat, bpm: 72 },
			{ beat, bpm: 90 },
		]);
	});
});

describe('ABC 整小節休止 Z 與 X 的匯入', () => {
	/** 每小節各聲部的內容；數小節休止的開頭以 `R小節數` 標示。 */
	const content = (project: JianpuProject, partIdx = 0): string[] =>
		project.parts[partIdx]!.measures.map(
			(m) => (m.multiRest ? `R${m.multiRest} ` : '') + m.voices.map((v) => eventText(v.events)).join(' & '),
		);
	it.each(['Z', 'Z1', 'X', 'X1'])('%s 是一個整小節休止，長度依當時的拍號', async (rest) => {
		const project = await loadAbc(
			`K:C\nC4 | ${rest} | [M:3/4] ${rest} | [M:6/8] ${rest} | [M:5/4] ${rest} | [M:4/4] C4 |]`,
		);
		expect(content(project)).toEqual(['C1', 'r1', 'r2.', 'r2.', 'r1 r4', 'C1']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('拍號只寫在另一個分部時，休止長度仍依全曲的拍號', async () => {
		const project = await loadAbc(
			'K:C\nV:1\nV:2\n[V:1] C4 | [M:3/4] C3 | C3 | C3 |]\n[V:2] C4 | Z | X | C3 |]',
		);
		expect(content(project, 1)).toEqual(['C1', 'r2.', 'r2.', 'C2.']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('整小節休止上的和弦名稱與延長記號保留', async () => {
		const project = await loadAbc('K:C\n"Am"Z | "F"!fermata!X |]');
		expect(content(project)).toEqual(['r1', 'r1']);
		const events = project.parts[0]!.measures.map((m) => m.voices[0]!.events[0]!);
		expect(events.map((ev) => ev.chordName)).toEqual(['Am', 'F']);
		expect(events[1]!.articulations).toEqual(['fermata']);
	});

	it.each(['Z', 'X'])('%s2 是兩小節的數小節休止，後面的小節不位移', async (rest) => {
		const project = await loadAbc(
			`K:C\nV:1\nV:2\n[V:1] C4 | C4 | [M:3/4] C3 | C3 |]\n[V:2] C4 | ${rest}2 | E3 |]`,
		);
		expect(content(project, 1)).toEqual(['C1', 'R2 r1', 'r2.', 'E2.']);
		expect(beatIssues(project)).toEqual([]);
	});

	it.each(['Z', 'X'])('另一聲部有音符時，第二聲部的 %s2 填成逐小節休止', async (rest) => {
		const project = await loadAbc(
			`%%score (1 2)\nK:C\nV:1\nV:2\n[V:1] C4 | [M:3/4] C3 | C3 |]\n[V:2] ${rest}2 | E3 |]`,
		);
		expect(content(project)).toEqual(['C1 & r1', 'C2. & r2.', 'C2. & E2.']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('兩個聲部都休止時仍合併成數小節休止', async () => {
		const project = await loadAbc('%%score (1 2)\nK:C\nV:1\nV:2\n[V:1] X2 | C4 |]\n[V:2] X2 | E4 |]');
		expect(content(project)).toEqual(['R2 r1', 'r1', 'C1 & E1']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('各聲部的數小節休止互相重疊時不遮住音符，匯出再匯回仍保留', async () => {
		const project = await loadAbc(
			'%%score (1 2)\nK:C\nV:1\nV:2\n[V:1] X2 | C4 | D4 |]\n[V:2] E4 | X2 | G4 |]',
		);
		const expected = ['r1 & E1', 'r1 & r1', 'C1 & r1', 'D1 & G1'];
		expect(content(project)).toEqual(expected);
		expect(content(await abcToProject(projectToFullAbc(project)))).toEqual(expected);
	});

	it('各聲部的休止長度不同時，每一小節都填滿', async () => {
		const project = await loadAbc(
			'%%score (1 2 3)\nK:C\nV:1\nV:2\nV:3\n[V:1] X2 | C4 |]\n[V:2] X3 |]\n[V:3] E4 | E4 | E4 |]',
		);
		expect(content(project)).toEqual(['r1 & r1 & E1', 'r1 & r1 & E1', 'C1 & r1 & E1']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('休止前有倚音時，長度仍依當時的拍號', async () => {
		const project = await loadAbc('K:C\nC4 | [M:3/4] {d}Z | {d}X |]');
		expect(content(project)).toEqual(['C1', 'D8 r2.', 'D8 r2.']);
		expect(beatIssues(project)).toEqual([]);
	});
});

describe('ABC 各分部行數不同時的匯入', () => {
	/** 各分部的名稱與每小節的音名；聲部以 `&` 分隔，休止為 `r`。 */
	const summary = (project: JianpuProject): string[] =>
		project.parts.map((part) => {
			const measures = part.measures.map((m) =>
				m.voices.map((v) => v.events.map((ev) => ev.pitches[0]?.step ?? 'r').join('')).join('&'),
			);
			return `${part.name}: ${measures.join(' ')}`;
		});

	it('一個分部整段休止時，匯出再匯回的各分部內容不變', async () => {
		const project = await loadAbc(
			'K:C\nV:1 name="A"\nV:2 name="B"\nV:3 name="C"\n[V:1] C4 | D4 | E4 | F4 | G4 | A4 |]\n[V:2] Z6 |]\n[V:3] B4 | A4 | G4 | F4 | E4 | D4 |]',
		);
		const expected = ['A: C D E F G A', 'B: r r r r r r', 'C: B A G F E D'];
		expect(summary(project)).toEqual(expected);
		expect(summary(await abcToProject(projectToFullAbc(project)))).toEqual(expected);
	});

	it.each([
		[
			'前',
			'[V:1] Z3 |]\n[V:2] D4 |\n[V:3] E4 |\n[V:2] D4 | F4 |]\n[V:3] E4 | G4 |]',
			['r r r', 'D D F', 'E E G'],
		],
		[
			'中',
			'[V:1] C4 |\n[V:2] Z3 |]\n[V:3] E4 |\n[V:1] C4 | F4 |]\n[V:3] E4 | G4 |]',
			['C C F', 'r r r', 'E E G'],
		],
		[
			'後',
			'[V:1] C4 |\n[V:2] D4 |\n[V:3] Z3 |]\n[V:1] C4 | F4 |]\n[V:2] D4 | G4 |]',
			['C C F', 'D D G', 'r r r'],
		],
	])('缺行的分部在%s面時，音符留在原本的分部', async (_, body, expected) => {
		const project = await loadAbc(`K:C\nV:1 name="A"\nV:2 name="B"\nV:3 name="C"\n${body}`);
		expect(summary(project)).toEqual(['A', 'B', 'C'].map((name, i) => `${name}: ${expected[i]}`));
	});

	it('同一分部的聲部與大譜表缺行時，仍留在原本的聲部與分部', async () => {
		const project = await loadAbc(
			'%%score (1 2) {3 4}\nK:C\nV:1 name="A"\nV:2\nV:3 name="RH"\nV:4 clef=bass name="LH"\n' +
				'[V:1] Z2 | A4 |]\n[V:2] D4 |\n[V:3] Z3 |]\n[V:4] F4 |\n[V:2] D4 | B4 |]\n[V:4] F4 | G4 |]',
		);
		expect(summary(project)).toEqual(['A: r&D r&D A&B', 'RH: r r r', 'LH: F F G']);
		expect(project.parts.map((part) => part.clef)).toEqual(['treble', 'treble', 'bass']);
		expect(project.parts[1]!.grandStaffId).toBeTruthy();
		expect(project.parts[2]!.grandStaffId).toBe(project.parts[1]!.grandStaffId);
	});

	it('逐聲部分段書寫且行數不同時，內容與順序正確', async () => {
		const project = await loadAbc(
			'K:C\nV:1 name="A"\nZ3 |]\nV:2 name="B"\nD4 |\nE4 |\nF4 |]\nV:3 name="C"\nG4 | A4 |\nB4 |]',
		);
		expect(summary(project)).toEqual(['A: r r r', 'B: D E F', 'C: G A B']);
	});

	const HEADER = 'V:1 name="A"\nV:2 name="B"\nK:C\n';
	it.each([
		['段落標記 P:', `${HEADER}P:A\n[V:1] C4 |\n[V:2] D4 |\nP:B\n[V:1] E4 |]\n[V:2] F4 |]`],
		[
			'%%MIDI 指令',
			'K:C\nV:1 name="A"\n%%MIDI program 3\nC4 | E4 |]\nV:2 name="B"\n%%MIDI program 5\nD4 | F4 |]',
		],
		['註解裡的 [V:2]', `${HEADER}[V:1] C4 | % 接 [V:2]\nE4 |]\n[V:2] D4 |\nF4 |]`],
		['歌詞裡的 [V:2]', `${HEADER}[V:1] C4 |\nw: [V:2]\nE4 |]\n[V:2] D4 |\nF4 |]`],
		['註記裡的 [V:2]', `${HEADER}[V:1] "^[V:2]"C4 |\nE4 |]\n[V:2] D4 |\nF4 |]`],
		['標題裡的 [V:9]', `${HEADER}[V:1] C4 |\nT:[V:9]\nE4 |]\n[V:2] D4 |\nF4 |]`],
		['縮排的 V:', 'K:C\n  V:1 name="A"\nC4 | E4 |]\n  V:2 name="B"\nD4 | F4 |]'],
		['緊接註解的 V:', 'K:C\nV:1%c\nC4 | E4 |]\nV:2%c\nD4 | F4 |]'],
		[
			'另一首曲子的 %%score',
			`${HEADER}[V:1] C4 | E4 |]\n[V:2] D4 | F4 |]\n\nX:2\nT:u\n%%score 2 1\nK:C\n[V:1] C4 |]`,
		],
	])('%s 不影響分部的判斷', async (_, body) => {
		expect(summary(await loadAbc(body)).map((line) => line.replace(/^.*: /, ''))).toEqual(['C E', 'D F']);
	});

	it('Windows 換行的檔案同樣依 %%score 排列，並忽略註解', async () => {
		const abc =
			'X:1\nT:t\nM:4/4\nL:1/4\n%%score 2 1\nK:C\nV:1 name="A"\nV:2 name="B"\n' +
			'[V:1] C4 | % 接 [V:2]\nE4 |]\n[V:2] D4 |\nF4 |]\n';
		const expected = ['B: D F', 'A: C E'];
		expect(summary(await abcToProject(abc))).toEqual(expected);
		expect(summary(await abcToProject(abc.replace(/\n/g, '\r\n')))).toEqual(expected);
	});

	it('有宣告但沒有音樂的分部仍保留在原本的位置', async () => {
		const project = await loadAbc('K:C\nV:1 name="A"\nV:2 name="B"\n[V:2] C4 |\n[V:2] D4 |]');
		expect(project.parts).toHaveLength(2);
		expect(summary(project)[1]).toBe('B: C D');
	});

	it('沒有 V:，或第一個 V: 之前就有音符時，結果不變', async () => {
		expect(summary(await loadAbc('K:C\nC4 |\nD4 |]'))).toEqual(['Part 1: C D']);
		expect(summary(await loadAbc('K:C\nC4 |\nV:1\nD4 |]\nV:2\nE4 |\nF4 |]'))).toEqual([
			'Part 1: C D',
			'Part 2: E F',
		]);
	});
});

describe('ABC 換拍號後的整小節休止', () => {
	const rests = (project: JianpuProject, partIdx = 0): string[] =>
		project.parts[partIdx]!.measures.map((m) => eventText(m.voices[0]!.events));
	it.each([
		['3/4', 'z4 | [M:4/4] z4 | [M:2/4] z4 | C2 |]', ['r2.', 'r1', 'r2', 'C2']],
		['4/4', 'z4 | [M:3/4] z4 | [M:4/4] z4 | C4 |]', ['r1', 'r2.', 'r1', 'C1']],
	])('曲首 %s：單獨的全休止符依該小節的拍號', async (meter, body, expected) => {
		const project = await loadAbc(`K:C\n${body}`, meter);
		expect(rests(project)).toEqual(expected);
		expect(beatIssues(project)).toEqual([]);
	});

	it('小節內還有其他音符或休止符時，全休止符維持四拍', async () => {
		const project = await loadAbc('K:C\nC3 | [M:6/4] z4 z2 | C2 z4 |]', '3/4');
		expect(rests(project)).toEqual(['C2.', 'r1 r2', 'C2 r1']);
		expect(beatIssues(project)).toEqual([]);
	});

	it('多分部含多次換拍號時，匯出再匯回後拍數不變', async () => {
		const project = await loadAbc(
			'K:C\nV:1\nV:2\n[V:1] C3 | [M:4/4] C4 | [M:2/4] C2 | [M:4/4] z4 |]\n[V:2] z3 | Z | z2 | [M:4/4] C4 |]',
			'3/4',
		);
		const expected = ['r2.', 'r1', 'r2', 'C1'];
		expect(rests(project, 1)).toEqual(expected);
		const back = await abcToProject(projectToFullAbc(project));
		expect(rests(back, 1)).toEqual(expected);
		expect(rests(back)).toEqual(['C2.', 'C1', 'C2', 'r1']);
		expect(beatIssues(back)).toEqual([]);
	});
});

describe('ABC 小節線：匯出再匯回', () => {
	/** 各小節的左右小節線、跳房、拍號與調號。 */
	const bars = (project: JianpuProject): string[] =>
		project.global.measures.map(
			(gm) => `${gm.barLeft}/${gm.barRight}/${gm.volta ?? '-'}/${gm.time.join('-')}/${gm.key}`,
		);
	const N = 'normal';

	it('雙小節線後接左反覆時兩個記號都保留', async () => {
		const project = await loadAbc('K:C\nC4 || |: D4 :| E4 |]');
		const expected = [`${N}/double/-/4-4/0`, 'repeatStart/repeatEnd/-/4-4/0', `${N}/final/-/4-4/0`];
		expect(bars(project)).toEqual(expected);
		const abc = projectToFullAbc(project);
		expect(abc).toContain('|| |:');
		expect(abc).not.toContain('||:');
		expect(bars(await abcToProject(abc))).toEqual(expected);
	});

	it('左反覆的小節同時有跳房、拍號與調號變更時也正確', async () => {
		const project = await loadAbc('K:C\nC4 || |: D2 :| E2 |]');
		Object.assign(project.global.measures[1]!, { volta: '1', time: [2, 4], key: 1 });
		Object.assign(project.global.measures[2]!, { time: [2, 4], key: 1 });
		expect(bars(await abcToProject(projectToFullAbc(project)))).toEqual(bars(project));
	});

	it('雙小節線落在行尾、左反覆落在下一行行首時也正確', async () => {
		const project = await loadAbc('K:C\nC4 | C4 | C4 | C4 || |: D4 :| E4 |]');
		project.layout.barsPerLine = 4;
		expect(bars(await abcToProject(projectToFullAbc(project)))).toEqual(bars(project));
	});

	it.each([
		['一般小節線', 'C4 | |: D4 :|', '|:'],
		['終止線', 'C4 |] |: D4 :|', '|] |:'],
		['左右反覆相連', '|: C4 :||: D4 :|', ':||:'],
		['雙小節線後沒有反覆', 'C4 || D4 |]', '||'],
	])('%s的寫法不變', async (_, body, expected) => {
		const project = await loadAbc(`K:C\n${body}`);
		const abc = projectToFullAbc(project);
		expect(abc.split('\n').at(-1)).toMatch(new RegExp(` ${expected.replace(/[|\]]/g, '\\$&')} `));
		expect(bars(await abcToProject(abc))).toEqual(bars(project));
	});
});

describe('ABC 歌詞段號：匯出再匯回', () => {
	/** 第一分部每個音的歌詞，如 `1一+2二`；沒有歌詞為 `.`，休止為 `r`。 */
	const words = (project: JianpuProject): string =>
		project.parts[0]!.measures.flatMap((m) => m.voices[0]!.events)
			.map((ev) =>
				ev.type === 'rest' ? 'r' : ev.lyrics.map((ly) => `${ly.verse}${ly.text}`).join('+') || '.',
			)
			.join(' ');
	/** 依序把歌詞放到各音符上，寫法同 `words`。 */
	const withWords = async (body: string, text: string): Promise<JianpuProject> => {
		const project = await loadAbc(`K:C\n${body}`);
		const events = project.parts[0]!.measures.flatMap((m) => m.voices[0]!.events);
		text.split(' ').forEach((item, i) => {
			if (item === '.' || item === 'r') return;
			events[i]!.lyrics = item
				.split('+')
				.map((word) => ({ verse: Number(word[0]), text: word.slice(1), syllabic: 'single' }));
		});
		return project;
	};

	it.each([
		['只有第 2 段', 'C D E F |]', '2甲 2乙 . 2丁', ['w: * * * *', 'w: 甲 乙 * 丁']],
		['只有第 3 段', 'C D E F |]', '. 3乙 3丙 3丁', ['w: * * * *', 'w: * * * *', 'w: * 乙 丙 丁']],
		['第 1、3 段', 'C D E F |]', '1一+3甲 1二 3丙 3丁', ['w: 一 二 * *', 'w: * * * *', 'w: 甲 * 丙 丁']],
		['各段連續', 'C D E F |]', '1一+2甲 1二+2乙 1三+2丙 1四+2丁', ['w: 一 二 三 四', 'w: 甲 乙 丙 丁']],
		['行內有休止符', 'C z E F | z D E z |]', '2甲 r . 2乙 r 2丙 2丁 r', ['w: * * * * *', 'w: 甲 * 乙 丙 丁']],
	])('%s時段號與對應的音符不變', async (_, body, text, lines) => {
		const project = await withWords(body, text);
		const abc = projectToFullAbc(project);
		expect(abc.split('\n').filter((line) => line.startsWith('w:'))).toEqual(lines);
		expect(words(await abcToProject(abc))).toBe(text);
	});

	it('只有第二行有第 2 段時，沒有歌詞的第一行不輸出 w:', async () => {
		const project = await withWords('C4 | C4 |\nC4 | C4 |]', '. . 2甲 2乙');
		project.layout.barsPerLine = 2;
		const abc = projectToFullAbc(project);
		expect(
			abc
				.split('\n')
				.slice(-4)
				.map((line) => line.slice(0, 2)),
		).toEqual(['[V', '[V', 'w:', 'w:']);
		expect(words(await abcToProject(abc))).toBe('. . 2甲 2乙');
	});

	it('第 1 段有延長線且行內有休止符時，第 2 段仍在原本的音符', async () => {
		const project = await withWords('C z D E F |]', '1一 r . . 2乙');
		project.parts[0]!.measures[0]!.voices[0]!.events[2]!.lyrics = [
			{ verse: 1, text: '', syllabic: 'single', extend: true },
		];
		expect(words(await abcToProject(projectToFullAbc(project)))).toBe('1一 r . . 2乙');
	});

	it('匯入的 * 只略過音符，不略過休止符，且可以連寫', async () => {
		expect(words(await loadAbc('K:C\nz C D E |]\nw: * 二 三'))).toBe('r . 1二 1三');
		expect(words(await loadAbc('K:C\nC D E F |]\nw: **三 四'))).toBe('. . 1三 1四');
	});
});

describe('ABC 同小節不同八度的升降記號', () => {
	const pitches = (project: JianpuProject): string =>
		project.parts[0]!.measures.map((m) =>
			m.voices[0]!.events.map((ev) =>
				ev.pitches.map((p) => `${p.step}${p.octave}:${p.alter}`).join('+'),
			).join(' '),
		).join(' | ');

	// 匯入時臨時記號只適用同八度，因此輸入可以省略其他八度的記號
	it.each([
		['升記號後接高八度的本位音', 'K:C\n^C c z2 |]', '^C2 =c2 z4 |]'],
		['高八度在前', 'K:C\n^c C z2 |]', '^c2 =C2 z4 |]'],
		['來回交替', 'K:C\n^C c C c |]', '^C2 =c2 ^C2 =c2 |]'],
		['還原記號後接調號內的升音', 'K:G\n=F f z2 |]', '=F2 ^f2 z4 |]'],
		['同時發聲的和弦', 'K:C\n[^Cc]4 |]', '[^C=c]8 |]'],
		['倚音影響後面的音', 'K:C\n{^c}C4 |]', '{^c} =C8 |]'],
		['跨小節後重新計算', 'K:C\n^C4 | c4 |]', '^C8 | c8 |]'],
		['升降相同的八度', 'K:C\n^C ^c C c |]', '^C2 ^c2 C2 c2 |]'],
		['不同音名', 'K:C\n^C d ^F g |]', '^C2 d2 ^F2 g2 |]'],
		['調號內的音', 'K:G\nF f F f |]', 'F2 f2 F2 f2 |]'],
	])('%s', async (_, body, expected) => {
		const project = await loadAbc(body);
		const abc = projectToFullAbc(project);
		expect(abc.split('\n').at(-1)!.replace('[V:P1] ', '')).toBe(expected);
		expect(pitches(await abcToProject(abc))).toBe(pitches(project));
	});
});

describe('ABC 倚音和弦', () => {
	/** 各分部的音，倚音加 `{}`、和弦以 `+` 相連；小節以 `|`、聲部以 `&` 分隔。 */
	const notes = (project: JianpuProject): string[] =>
		project.parts.map((part) =>
			part.measures
				.map((m) =>
					m.voices
						.map((v) =>
							v.events
								.map((ev) => {
									const text =
										ev.pitches.map((p) => `${p.step}${p.octave}${p.alter ? `:${p.alter}` : ''}`).join('+') ||
										'r';
									return ev.grace ? `{${text}}` : text;
								})
								.join(' '),
						)
						.join(' & '),
				)
				.join(' | '),
		);

	it.each([
		['倚音和弦', '{[df]}C4 |]', '{D5+F5} C4', '{[df]} C8 |]'],
		['先後兩個倚音', '{df}C4 |]', '{D5} {F5} C4', '{df} C8 |]'],
		['混合寫法', '{c[df]a}C4 |]', '{C5} {D5+F5} {A5} C4', '{c[df]a} C8 |]'],
		['和弦內的臨時記號與八度', "{[^F,=f']}^F4 |]", '{F3:1+F6} F4:1', "{[^F,=f']} ^F8 |]"],
	])('%s匯入後匯出，寫法與內容不變', async (_, body, expected, line) => {
		const project = await loadAbc(`K:C\n${body}`);
		expect(notes(project)).toEqual([expected]);
		const abc = projectToFullAbc(project);
		expect(abc.split('\n').at(-1)).toBe(`[V:P1] ${line}`);
		expect(notes(await abcToProject(abc))).toEqual([expected]);
	});

	it.each([
		[
			'斜線、時值、連線與空白',
			'{/[df]}C ({[d/f/]2}D {[d f]}E) {d f}F |]',
			'{D5+F5} C4 {D5+F5} D4 {D5+F5} E4 {D5} {F5} F4',
		],
		['引號與註解裡的括號', '"^{[ab]}"{df}C2 {[df]}"^{ab}"D2 | % {ab}\nC4 |]', '{D5} {F5} C4 {D5+F5} D4 | C4'],
		['連音與和弦名稱', '(3{[df]}CDE "Am"{[df]}!accent!F2 |]', '{D5+F5} C4 D4 E4 {D5+F5} F4'],
		['引號裡跳脫的百分號', '{[df]}C2 "^a\\%"{eg}E2 |]', '{D5+F5} C4 {E5} {G5} E4'],
		['沒有配對的引號', '{[df]}C2 [r:5" x]{eg}E2 "G"z4 |]', '{D5+F5} C4 {E5} {G5} E4 r'],
		['倚音後換行接續', 'C2 {[df]}\\\nD2 |]', 'C4 {D5+F5} D4'],
	])('%s不影響判斷', async (_, body, expected) => {
		expect(notes(await loadAbc(`K:C\n${body}`))).toEqual([expected]);
	});

	it('多分部、多聲部與 %%jianpu 指令存在時仍正確，且不影響歌詞與時值', async () => {
		const project = await loadAbc(
			'%%score (1 2) 3\nK:C\nV:1\nV:2\nV:3\n[V:1] {[df]}c4 | {df}c4 |]\nw: 一 二\n' +
				'[V:2] {eg}C4 | {[eg]}C4 |]\n[V:3] E4 | {[ac]b}E4 |]',
		);
		const expected = ['{D5+F5} C5 & {E5} {G5} C4 | {D5} {F5} C5 & {E5+G5} C4', 'E4 | {A5+C5} {B5} E4'];
		expect(notes(project)).toEqual(expected);
		const back = await abcToProject(projectToFullAbc(project, { jianpuDirective: true }));
		expect(notes(back)).toEqual(expected);
		const [grace, main] = back.parts[0]!.measures[0]!.voices[0]!.events;
		expect(grace).toMatchObject({ grace: true, duration: '8', lyrics: [] });
		expect(main!.lyrics.map((ly) => ly.text)).toEqual(['一']);
		expect(beatIssues(back)).toEqual([]);
	});
});

describe('ABC 歌詞的特殊文字與段號', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/4\nK:C\n${body}\n`);
	const lyrics = (project: JianpuProject): string[] =>
		project.parts[0]!.measures.flatMap((m) =>
			m.voices[0]!.events.map((ev) => ev.lyrics.map((l) => `${l.verse}:${l.text}`).join(' ')),
		);

	it.each(['a*b', 'two words', 'a-b', 'a_b', 'a~b', 'a|b', '50%', 'a\\b', '你&我', '*', '-', '_'])(
		'歌詞「%s」匯出再匯回不變',
		async (text) => {
			const project = await load('C D E F |]');
			project.parts[0]!.measures[0]!.voices[0]!.events.forEach((ev, i) => {
				ev.lyrics = [{ verse: 1, text: i === 0 ? text : `x${i}`, syllabic: 'single', extend: false }];
			});
			expect(lyrics(await abcToProject(projectToFullAbc(project)))).toEqual([
				`1:${text}`,
				'1:x1',
				'1:x2',
				'1:x3',
			]);
		},
	);

	it.each([
		['第 1 段比音符短', 'C D E F |]\nw: a b\nw: k l m n', ['1:a 2:k', '1:b 2:l', '2:m', '2:n']],
		['三段長短不一', 'C D E F |]\nw: a\nw: k l\nw: p q r s', ['1:a 2:k 3:p', '2:l 3:q', '3:r', '3:s']],
		[
			'以小節線對齊並跨多行',
			'C D E F | G A B c |\nw: a | b\nw: k l m n o p q r\nC D |]\nw: y z',
			['1:a 2:k', '2:l', '2:m', '2:n', '1:b 2:o', '2:p', '2:q', '2:r', '1:y', '1:z'],
		],
		['中間有休止', 'C z E F |]\nw: a\nw: k l m', ['1:a 2:k', '', '2:l', '2:m']],
		['行尾有註解', 'C D E F |]\nw: a b % c\nw: k l m n', ['1:a 2:k', '1:b 2:l', '2:m', '2:n']],
		['兩段之間有註解', 'C D E F |]\nw: a b\n% abc\nw: k l m n', ['1:a 2:k', '1:b 2:l', '2:m', '2:n']],
	])('%s', async (_, body, expected) => {
		expect(lyrics(await load(body))).toEqual(expected);
	});
});

describe('多聲部樂譜的換調', () => {
	const HEAD = 'X:1\nM:4/4\nL:1/8\n%%score (P1v1 P1v2)\nK:C\nV:P1v1\nV:P1v2\n';
	const fPitches = (project: JianpuProject): number[][] =>
		project.parts[0]!.measures.map((m) =>
			m.voices.flatMap((v) => v.events.flatMap((ev) => ev.pitches.map((p) => p.alter))),
		);

	it.each([
		['只有調號', '[K:F] ', 'B8'],
		['先換拍號', '[M:3/4][K:F] ', 'B6'],
		['後換拍號', '[K:F][M:3/4] ', 'B6'],
		['先換速度', '[Q:1/4=90][K:F] ', 'B8'],
	])('以前匯出的檔案可以匯入：%s', async (_, change, notes) => {
		const project = await abcToProject(
			`${HEAD}[V:P1v1] B8 |\n[V:P1v2] B,8 |\n[V:P1v1] ${change}${notes} |]\n[V:P1v2] ${change}${notes.replace('B', 'B,')} |]\n`,
		);
		expect(project.global.measures.map((m) => m.key)).toEqual([0, -1]);
		expect(project.parts).toHaveLength(1);
		expect(project.parts[0]!.measures.map((m) => m.voices.length)).toEqual([2, 2]);
		expect(fPitches(project)).toEqual([
			[0, 0],
			[-1, -1],
		]);
	});

	it.each([1, 2, 3])('每行 %i 小節時匯出再匯回，調號、音高與聲部不變', async (barsPerLine) => {
		const line = (id: string, note: string): string =>
			`[V:${id}] ${note}8 | ${note}8 | [K:F] ${note}8 | [K:D] ${note}8 |]\n`;
		const project = await abcToProject(
			`${HEAD.replace('(P1v1 P1v2)', '(P1v1 P1v2 P1v3)')}V:P1v3\n${line('P1v1', 'f')}${line('P1v2', 'F')}${line('P1v3', 'B,')}`,
		);
		project.layout.barsPerLine = barsPerLine;
		const abc = projectToFullAbc(project);
		const back = await abcToProject(abc);
		expect(back.global.measures.map((m) => m.key)).toEqual([0, 0, -1, 2]);
		expect(back.parts.map((p) => p.measures.map((m) => m.voices))).toEqual(
			project.parts.map((p) => p.measures.map((m) => m.voices)),
		);
		// 其他以 abcjs 解析的軟體也讀得進來
		expect(() => abcjs.parseOnly(abc)).not.toThrow();
	});
});

describe('ABC 換行依換行模式與換行標記', () => {
	/** 每個 ABC 行（分部 P1 的一行）對應的小節數。 */
	const linesOf = (abc: string): number[] =>
		abc
			.split('\n')
			.filter((line) => line.startsWith('[V:P1] '))
			.map((line) => line.split('|').length - 1);

	/** 四小節的單聲部樂譜，各小節為一個全音符；第 `at` 小節（從 1 起算）的旗標由呼叫端設定。 */
	const fourBars = async (mode: 'source' | 'fixed' | 'auto', bars = 4): Promise<JianpuProject> => {
		const project = await loadAbc('K:C\nC4 | C4 | C4 | C4 |]');
		project.layout = { ...project.layout, lineBreakMode: mode, barsPerLine: bars };
		return project;
	};
	const mark = (project: JianpuProject, at: number, flag: Partial<PartMeasure>): void => {
		Object.assign(project.parts[0]!.measures[at - 1]!, flag);
	};

	it('來源模式在來源的系統換行處換行', async () => {
		const project = await fourBars('source');
		mark(project, 3, { sysBreak: true });
		expect(linesOf(projectToFullAbc(project))).toEqual([2, 2]);
	});

	it('自動模式在手動換行處換行', async () => {
		const project = await fourBars('auto');
		mark(project, 3, { manualBreak: true });
		expect(linesOf(projectToFullAbc(project))).toEqual([2, 2]);
	});

	it('固定模式不看來源的系統換行，只依每行小節數', async () => {
		const project = await fourBars('fixed');
		mark(project, 3, { sysBreak: true });
		expect(linesOf(projectToFullAbc(project))).toEqual([4]);
	});

	it('換頁一定換行，即使是自動模式', async () => {
		const project = await fourBars('auto');
		mark(project, 2, { pageBreak: true });
		expect(linesOf(projectToFullAbc(project))).toEqual([1, 3]);
	});

	it('指定行首時依行首換行，不看換行模式與每行小節數', async () => {
		const project = await fourBars('source');
		project.layout.scoreLineStarts = [3];
		expect(linesOf(projectToFullAbc(project))).toEqual([2, 2]);
	});
});

describe('分部子名稱 sname', () => {
	it('匯出時寫在分部第一個聲部，與 name 同一行', async () => {
		const project = await loadAbc('K:C\nV:1 name="笛子"\nV:2 name="二胡"\n[V:1] C4 |]\n[V:2] D4 |]');
		project.parts[0]!.subName = '笛';
		project.parts[1]!.subName = '胡';
		const abc = projectToFullAbc(project);
		expect(abc).toMatch(/V:\w+ clef=\w+ name="笛子" sname="笛"/);
		expect(abc).toMatch(/V:\w+ clef=\w+ name="二胡" sname="胡"/);
	});

	it('子名稱留空時不寫 sname', async () => {
		const project = await loadAbc('K:C\nV:1 name="笛子"\n[V:1] C4 |]');
		expect(projectToFullAbc(project)).not.toContain('sname');
	});

	it('匯出再匯入後子名稱與名稱都保留', async () => {
		const project = await loadAbc(
			'K:C\nV:1 name="笛子" sname="笛"\nV:2 name="二胡"\n[V:1] C4 |]\n[V:2] D4 |]',
		);
		const back = await abcToProject(projectToFullAbc(project));
		expect(back.parts.map((part) => part.name)).toEqual(['笛子', '二胡']);
		expect(back.parts.map((part) => part.subName)).toEqual(['笛', undefined]);
	});

	it('既有的 ABC（沒有 sname）匯入後沒有子名稱', async () => {
		const project = await loadAbc('K:C\nV:1 name="A"\n[V:1] C4 |]');
		expect(project.parts[0]!.subName).toBeUndefined();
	});
});

describe('分部子名稱 sname 的邊界', () => {
	it('子名稱只有空白時不寫 sname', async () => {
		const project = await loadAbc('K:C\nV:1 name="笛子"\n[V:1] C4 |]');
		project.parts[0]!.subName = '   ';
		expect(projectToFullAbc(project)).not.toContain('sname');
	});

	it('手寫的 sname 匯入後存入子名稱', async () => {
		const project = await loadAbc('K:C\nV:1 name="笛子" sname="笛"\n[V:1] C4 |]');
		expect(project.parts[0]!.subName).toBe('笛');
	});

	it('註解中的 sname 不計入子名稱', async () => {
		const project = await loadAbc('K:C\nV:1 name="笛子" % sname="x"\n[V:1] C4 |]');
		expect(project.parts[0]!.subName).toBeUndefined();
	});
});

describe('ABC 匯出力度標記', () => {
	it('力度寫在對應音符前；無對應音符者寫在小節開頭；不在白名單的力度略過', () => {
		const gm: GlobalMeasure = {
			no: 1,
			time: [4, 4],
			key: 0,
			tempo: { beat: '4', bpm: 80 },
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		};
		const pm: PartMeasure = {
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('C', 4, 0, '4'),
						evNote('D', 4, 0, '4'),
						evNote('E', 4, 0, '4'),
						evNote('F', 4, 0, '4'),
					],
				},
			],
			dynamics: [
				{ at: 0, text: 'p' },
				{ at: 2, text: 'ff' },
				{ at: 9, text: 'mp' },
				{ at: 1, text: 'xyz' },
			],
			texts: [],
		};
		const abc = projectToFullAbc(makeProject([gm], [pm]));
		expect(abc).toMatch(/!p!!mp!C2/);
		expect(abc).toMatch(/!ff!E2/);
		expect(abc).not.toContain('xyz');
	});

	it('數小節休止的力度寫在休止前', () => {
		const gmOf = (no: number): GlobalMeasure => ({
			no,
			time: [4, 4],
			key: 0,
			tempo: no === 1 ? { beat: '4', bpm: 80 } : null,
			barLeft: 'normal',
			barRight: no === 3 ? 'final' : 'normal',
			volta: null,
			section: null,
		});
		const pm: PartMeasure = {
			no: 1,
			multiRest: 3,
			voices: [{ events: [] }],
			dynamics: [{ at: 0, text: 'f' }],
			texts: [],
		};
		const abc = projectToFullAbc(makeProject([gmOf(1), gmOf(2), gmOf(3)], [pm]));
		expect(abc).toContain('!f!Z3');
	});
});

describe('ABC 力度往返匯入', () => {
	it('匯出的力度匯入後仍在對應的音符前', async () => {
		const gm: GlobalMeasure = {
			no: 1,
			time: [4, 4],
			key: 0,
			tempo: { beat: '4', bpm: 80 },
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		};
		const pm: PartMeasure = {
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('C', 4, 0, '4'),
						evNote('D', 4, 0, '4'),
						evNote('E', 4, 0, '4'),
						evNote('F', 4, 0, '4'),
					],
				},
			],
			dynamics: [
				{ at: 0, text: 'p' },
				{ at: 2, text: 'ff' },
			],
			texts: [],
		};
		const abc = projectToFullAbc(makeProject([gm], [pm]));
		const project = await abcToProject(abc);
		const dyn = project.parts[0]!.measures[0]!.dynamics.map(({ at, text }) => ({ at, text }));
		expect(dyn).toEqual([
			{ at: 0, text: 'p' },
			{ at: 2, text: 'ff' },
		]);
	});
});
