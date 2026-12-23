import abcjs from 'abcjs';
import { describe, expect, it } from 'vitest';
import { projectToAbc, projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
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

describe('Ticket 06 — projectToAbc 轉換 (Seam 1)', () => {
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

		const res = projectToAbc(proj, 0);
		expect(res.clef).toBe('treble');
		expect(res.abc).toContain('K:D clef=treble');
		expect(res.abc).toContain('Q:1/4=108');
		expect(res.abc).toMatch(/F2\s+=F2\s+c2\s+D2\s*\|]/);
		expect(res.mappings).toHaveLength(4);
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
		const res = projectToAbc(proj, 0);

		expect(res.clef).toBe('bass');
		expect(res.abc).toContain('K:F clef=bass');
		expect(res.abc).toContain('F,3-');
		expect(res.abc).toContain('(F, (3G,A,B,)');
		expect(res.abc).toContain('Z2');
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
		const res = projectToAbc(proj, 0);

		expect(res.abc).toContain('{D} "_休\\n空"z2');
		expect(res.abc).toContain('w: hap- py _');
		expect(res.abc).toContain('w: 一 二 *');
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
		const res = projectToAbc(proj, 0);
		const tunes = abcjs.parseOnly(res.abc);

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

		// 驗證區間重疊比對可 100% 將每顆五線譜音符／休止符對應回正確事件，含反覆首音與轉調轉拍首音
		const noteElems = allV0Elems.filter((el) => el.el_type === 'note');
		expect(noteElems).toHaveLength(9);
		const matchedEvents = noteElems.map((el) => {
			const s = el.startChar!;
			const e = el.endChar ?? s + 1;
			return res.mappings.find((m) => s < m.endChar && e > m.startChar);
		});
		expect(matchedEvents.every((m) => m !== undefined)).toBe(true);
		expect(matchedEvents.map((m) => `${m!.measureNo}:${m!.eventIdx}`)).toEqual([
			'1:0',
			'1:1',
			'1:2',
			'1:3',
			'2:0',
			'2:1',
			'3:0',
			'3:1',
			'3:2',
		]);
	});

	it('3/16 拍號空聲部使用分數時值、NaN BPM 安全保底、休止符不印 - 且提供倚音對照與區間重疊匹配', () => {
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
		const res = projectToAbc(makeProject([gm], [pm]), 0);
		expect(res.abc).toContain('Q:1/4=100');
		expect(res.abc).toContain('[V:2] x3/2 |]');
		expect(res.abc).not.toContain('z1/2-');
		expect(res.graceAliases).toEqual({ '1:0:1': '1:0:2' });

		const tune = abcjs.parseOnly(res.abc)[0]!;
		expect(tune.warnings ?? []).toEqual([]);
		const v0Notes = (tune.lines[0]!.staff?.[0]?.voices?.[0] ?? []) as unknown as abcjs.AbcElem[];
		const matched = v0Notes
			.filter((el) => el.el_type === 'note')
			.map((el) => {
				const s = el.startChar!;
				const e = el.endChar ?? s + 1;
				return res.mappings.find((m) => s < m.endChar && e > m.startChar)?.eventIdx;
			});
		// 即使含圓滑線 (C1/2、倚音+休止歌詞 {D} "_吸"z/2)，區間重疊仍精準對應 0, 2, 3
		expect(matched).toEqual([0, 2, 3]);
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
