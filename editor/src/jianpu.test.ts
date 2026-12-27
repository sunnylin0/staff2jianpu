import { describe, expect, it } from 'vitest';
import { estimateTextWidth } from './elements/text-metrics';
import { measureBeats, renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import {
	keySignatureLabel,
	pitchToJianpu,
	removePartJianpuKeySegment,
	resolveJianpuKey,
	setPartJianpuKeySegment,
} from './theory';
import type { JianpuProject, NoteEvent } from './types';

describe('pitchToJianpu', () => {
	it('converts canonical pitches in C major relative to C4 base', () => {
		expect(pitchToJianpu({ step: 'C', octave: 4, alter: 0 }, 0, 'C4', 0)).toEqual({
			degree: 1,
			octave: 0,
			accidental: '',
		});
		expect(pitchToJianpu({ step: 'E', octave: 5, alter: 0 }, 0, 'C4', 0)).toEqual({
			degree: 3,
			octave: 1,
			accidental: '',
		});
		expect(pitchToJianpu({ step: 'F', octave: 4, alter: 1 }, 0, 'C4', 0)).toEqual({
			degree: 4,
			octave: 0,
			accidental: '♯',
		});
	});

	it('handles key signatures and movable-do accidentals', () => {
		// 1=G (key=1): F#4 is 7 (no accidental), F4 is b7
		expect(pitchToJianpu({ step: 'F', octave: 4, alter: 1 }, 1, 'C4', 0)).toEqual({
			degree: 7,
			octave: -1,
			accidental: '',
		});
		expect(pitchToJianpu({ step: 'F', octave: 4, alter: 0 }, 1, 'C4', 0)).toEqual({
			degree: 7,
			octave: -1,
			accidental: '♭',
		});
		// 1=Eb (key=-3): Eb4 is 1
		expect(pitchToJianpu({ step: 'E', octave: 4, alter: -1 }, -3, 'C4', 0)).toEqual({
			degree: 1,
			octave: 0,
			accidental: '',
		});
		expect(keySignatureLabel(-3)).toBe('♭E');
	});
});

describe('renderPartPagesSvg', () => {
	it('renders readable SVG page with 3-column header, page info bar, and jianpu notes', () => {
		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '繁花', composer: '盧亮輝 編曲', source: 'pipa.pdf', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: { beat: 'quarter', bpm: 132 },
						barLeft: 'normal',
						barRight: 'normal',
						volta: null,
						section: null,
					},
					{
						no: 2,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'pipa',
					name: '琵琶',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										{
											type: 'note',
											pitches: [{ step: 'E', octave: 5, alter: 0 }],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'rest',
											pitches: [],
											duration: '2',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'note',
											pitches: [{ step: 'C', octave: 4, alter: 0 }],
											duration: '8',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'note',
											pitches: [{ step: 'D', octave: 4, alter: 0 }],
											duration: '8',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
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
										{
											type: 'note',
											pitches: [{ step: 'G', octave: 4, alter: 0 }],
											duration: '1',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
									],
								},
							],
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

		const pages = renderPartPagesSvg(project, 0);
		expect(pages).toHaveLength(1);
		const svg = pages[0]!;
		expect(svg).toContain('<svg');
		expect(svg).toContain('繁　花');
		expect(svg).toContain('琵琶簡譜');
		expect(svg).toContain('盧亮輝 編曲');
		expect(svg).toContain('1 = C');
		expect(svg).toContain('1 / 1');
		expect(svg).toContain('>3<');
		expect(svg).toContain('>0<');
		expect(svg).toContain('>1<');
		expect(svg).toContain('>5<');
	});

	it('renders dotted half rests as 3 zeros, octave-scoped naturals, and non-overlapping chord dots', () => {
		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '測試', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [3, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'normal',
						volta: null,
						section: null,
					},
					{
						no: 2,
						time: [3, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '主奏',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										{
											type: 'rest',
											pitches: [],
											duration: '2',
											dots: 1,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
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
										{
											type: 'note',
											pitches: [{ step: 'F', octave: 5, alter: 1 }],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'note',
											pitches: [{ step: 'F', octave: 4, alter: 0 }],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'chord',
											pitches: [
												{ step: 'C', octave: 5, alter: 0 },
												{ step: 'E', octave: 5, alter: 0 },
											],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
									],
								},
							],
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

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 附點二分休止符應為 3 個 0
		expect(svg.match(/>0</g)).toHaveLength(3);
		// F#5 後跨八度的 F4 不得誤加 ♮
		expect(svg).not.toContain('>♮<');
		// 同八度 F#4 後接 F4 應標示 ♮
		project.parts[0]!.measures[1]!.voices[0]!.events[0]!.pitches[0]!.octave = 4;
		const svgSameOctave = renderPartPagesSvg(project, 0)[0]!;
		expect(svgSameOctave).toContain('>♮<');
		// 和弦下層音 C5 的高音點不可和上層音 E5 的數字位置重疊
		const chordNoteYs = [
			...svgSameOctave.matchAll(/<text[^>]*y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>[13]<\/text>/g),
		].map((m) => Number(m[1]));
		const dotCys = [...svgSameOctave.matchAll(/<circle[^>]*cy="([\d.]+)"[^>]*>/g)].map((m) => Number(m[1]));
		expect(chordNoteYs).toHaveLength(2);
		expect(dotCys).toHaveLength(2);
		const [lowerNoteY, upperNoteY] = [Math.max(...chordNoteYs), Math.min(...chordNoteYs)];
		const lowerHighDotY = Math.max(...dotCys);
		expect(lowerHighDotY).toBeLessThan(lowerNoteY);
		expect(lowerHighDotY - upperNoteY).toBeGreaterThan(4);
	});

	it('beams underlines together within the same beat but splits across beats', () => {
		const eighth = (step: 'C' | 'D' | 'E' | 'F') => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter: 0 }],
			duration: '8' as const,
			dots: 0,
			tuplet: null,
			tieStart: false,
			slurStart: [],
			slurEnd: [],
			articulations: [],
			tremolo: 0,
			techniques: [],
			lyrics: [],
			grace: false,
		});
		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '連線測試', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [2, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '主奏',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [{ events: [eighth('C'), eighth('D'), eighth('E'), eighth('F')] }],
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

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 第 1 層減時線（水平且 stroke-width="0.9"）：4 個八分音符分成 2 拍，應合併為 2 條橫線而非 4 條斷線
		const underlines = [
			...svg.matchAll(
				/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g,
			),
		].filter((m) => m[2] === m[4]);
		expect(underlines).toHaveLength(2);
		expect(Number(underlines[0]![3]) - Number(underlines[0]![1])).toBeGreaterThan(20);
		expect(Number(underlines[1]![3]) - Number(underlines[1]![1])).toBeGreaterThan(20);

		// 混合節奏：第 1 拍為「八分 + 兩十六分」→ 第 1 層貫穿 3 音，第 2 層僅連後兩音
		const sixteenth = (step: 'C' | 'D' | 'E' | 'F') => ({ ...eighth(step), duration: '16' as const });
		project.parts[0]!.measures[0]!.voices[0]!.events = [
			eighth('C'),
			sixteenth('D'),
			sixteenth('E'),
			eighth('F'),
			eighth('C'),
		];
		const mixedSvg = renderPartPagesSvg(project, 0)[0]!;
		const mixedUnderlines = [
			...mixedSvg.matchAll(
				/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g,
			),
		].filter((m) => m[2] === m[4]);
		// 應有 2 條第 1 層線（分別在 y1 與 y2）＋ 1 條第 2 層線（僅連兩個十六分）＝ 共 3 條
		expect(mixedUnderlines).toHaveLength(3);
	});

	it('supports fixed jianpuKey segments, octaveShift, full articulations, slurs, tuplets, sections, voltas, and multi-verse lyrics', () => {
		const note = (
			step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
			octave: number,
			alter: number,
			extra: Partial<JianpuProject['parts'][0]['measures'][0]['voices'][0]['events'][0]> = {},
		) => ({
			type: 'note' as const,
			pitches: [{ step, octave, alter }],
			duration: '4' as const,
			dots: 0,
			tuplet: null,
			tieStart: false,
			slurStart: [],
			slurEnd: [],
			articulations: [],
			tremolo: 0,
			techniques: [],
			lyrics: [],
			grace: false,
			...extra,
		});

		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '繁花', composer: '盧亮輝', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 2, // 原譜 D 大調
						tempo: { beat: 'quarter', bpm: 120 },
						barLeft: 'repeatStart',
						barRight: 'double',
						volta: '1',
						section: '(一) 桃花開',
					},
					{
						no: 2,
						time: [4, 4],
						key: 2, // 仍在 D 大調，但第 2 小節設定簡譜固定 1=C
						tempo: null,
						barLeft: 'normal',
						barRight: 'repeatEnd',
						volta: '2',
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'bangdi',
					name: '梆笛',
					octaveBase: 'C5',
					octaveShift: 1,
					jianpuKey: [
						{ from: 1, mode: 'follow' },
						{ from: 2, mode: 'fixed', key: 0 },
					],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										note('D', 5, 0, {
											articulations: ['staccato', 'accent', 'tenuto', 'fermata'],
											tremolo: 3,
											slurStart: ['s1'],
											lyrics: [
												{ verse: 1, text: '一', syllabic: 'single' },
												{ verse: 2, text: 'twi', syllabic: 'begin' },
											],
										}),
										note('F', 5, 1, {
											duration: '8',
											tuplet: { actual: 3, normal: 2, id: 't1' },
											lyrics: [{ verse: 2, text: 'n', syllabic: 'end' }],
										}),
										note('E', 5, 0, {
											duration: '8',
											tuplet: { actual: 3, normal: 2, id: 't1' },
										}),
										note('D', 5, 0, {
											duration: '8',
											tuplet: { actual: 3, normal: 2, id: 't1' },
										}),
									],
								},
							],
							dynamics: [{ at: 0, text: 'mf' }],
							texts: [{ at: 0, text: '漸慢', class: 'expression' }],
							sysBreak: false,
						},
						{
							no: 2,
							multiRest: null,
							voices: [
								{
									events: [
										note('F', 5, 1, { slurEnd: ['s1'], tieStart: true }), // 固定 1=C 下 F#5 應顯示為 ♯4
										note('F', 5, 1), // tieStart 應自動畫弧線連至此音
									],
								},
							],
							dynamics: [],
							texts: [],
							sysBreak: true, // 測試跨行圓滑線
						},
					],
				},
			],
			texts: [],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
		};

		const part = project.parts[0]!;
		expect(resolveJianpuKey(part, 1, 2)).toBe(2);
		expect(resolveJianpuKey(part, 2, 2)).toBe(0);

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 段落標題、表情、力度、多段歌詞、跳房、三連音與演奏記號
		expect(svg).toContain('(一) 桃花開');
		expect(svg).toContain('漸慢');
		expect(svg).toContain('>mf<');
		expect(svg).toContain('>一<');
		expect(svg).toContain('>twi-<');
		expect(svg).toContain('>1.<');
		expect(svg).toContain('>2.<');
		expect(svg).toContain('>3<'); // 三連音數字
		expect(svg).toContain('<polygon'); // staccato 倒三角
		expect(svg).toContain('>&gt;<'); // accent
		// 第 2 小節切換為固定 1=C，應在小節上方標示 1 = C 與臨時升記號 ♯4
		expect(svg).toContain('>1 = C<');
		expect(svg).toContain('♯');
		// 跨行圓滑線 (2 段) + tieStart 連結線 (1 段) = 至少 3 條弧線（含 fermata 共 >= 4 個 <path>）
		expect((svg.match(/<path d="M [^"]+ Q /g) ?? []).length).toBeGreaterThanOrEqual(4);
		// 確認力度、表情文字與歌詞依序排列且不重疊
		const mfY = Number(/y="([\d.]+)"[^>]*>mf</.exec(svg)?.[1]);
		const exprY = Number(/y="([\d.]+)"[^>]*>漸慢</.exec(svg)?.[1]);
		const lyric1Y = Number(/y="([\d.]+)"[^>]*>一</.exec(svg)?.[1]);
		const lyric2Y = Number(/y="([\d.]+)"[^>]*>twi-</.exec(svg)?.[1]);
		expect(exprY - mfY).toBeGreaterThanOrEqual(10);
		expect(lyric1Y - exprY).toBeGreaterThanOrEqual(10);
		expect(lyric2Y - lyric1Y).toBeGreaterThanOrEqual(10);
		// 頁尾應含八度基準與移八度顯示說明，且不改動底層原譜音高
		expect(svg).toContain('C5');
		expect(svg).toContain('移八度顯示 +1');
		expect(part.measures[1]!.voices[0]!.events[0]!.pitches[0]).toEqual({ step: 'F', octave: 5, alter: 1 });

		// 切換調性模式回 follow 與移除分段時應回復原譜 D 大調，底層音高依舊不變
		removePartJianpuKeySegment(part, 2);
		expect(resolveJianpuKey(part, 2, 2)).toBe(2);
		setPartJianpuKeySegment(part, 2, 'follow');
		expect(resolveJianpuKey(part, 2, 2)).toBe(2);
		const svgFollow = renderPartPagesSvg(project, 0)[0]!;
		expect(svgFollow).not.toContain('m.2 起固定');
		expect(part.measures[1]!.voices[0]!.events[0]!.pitches[0]).toEqual({ step: 'F', octave: 5, alter: 1 });
	});

	it('renders mid-line repeatStart barlines and multiRest end ticks', () => {
		const note = (step: 'C' | 'D' | 'E') => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter: 0 }],
			duration: '1' as const,
			dots: 0,
			tuplet: null,
			tieStart: false,
			slurStart: [],
			slurEnd: [],
			articulations: [],
			tremolo: 0,
			techniques: [],
			lyrics: [],
			grace: false,
		});
		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '反覆測試', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'normal',
						volta: null,
						section: null,
					},
					{
						no: 2,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'repeatStart',
						barRight: 'repeatEnd',
						volta: null,
						section: null,
					},
					...Array.from({ length: 15 }, (_, k) => ({
						no: 3 + k,
						time: [4, 4] as [number, number],
						key: 0,
						tempo: null,
						barLeft: 'normal' as const,
						barRight: (k === 14 ? 'final' : 'normal') as 'final' | 'normal',
						volta: null,
						section: null,
					})),
				],
			},
			parts: [
				{
					id: 'p1',
					name: '梆笛',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{ no: 1, multiRest: null, voices: [{ events: [note('C')] }], dynamics: [], texts: [] },
						{ no: 2, multiRest: null, voices: [{ events: [note('D')] }], dynamics: [], texts: [] },
						{ no: 3, multiRest: 15, voices: [{ events: [] }], dynamics: [], texts: [] },
					],
				},
			],
			texts: [],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
		};

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 第 2 小節位於行中且為 repeatStart，加上第 2 小節 repeatEnd，合計應有 4 顆反覆圓點
		const repeatDots = svg.match(/<circle cx="[\d.]+" cy="[\d.]+" r="1\.1" fill="#111" \/>/g) ?? [];
		expect(repeatDots).toHaveLength(4);
		// 15 小節數小節休止應顯示數字 15 且帶橫槓
		expect(svg).toContain('>15<');
		expect(svg).toContain('<rect ');
	});

	it('renders trill ornaments, variable tremolo strokes, grace notes excluded from beats, and layered multi-voice staves', () => {
		const mk = (
			step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
			duration: '1' | '2' | '4' | '8' | '16',
			extra: Partial<JianpuProject['parts'][0]['measures'][0]['voices'][0]['events'][0]> = {},
		) => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter: 0 }],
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
		});

		const m1Voice = [
			// 倚音 (degree 1) 不佔拍長，緊接 D4+E4 (degree 2,3 各 8 分音符) 應共用一條第 1 拍減時線
			mk('C', '16', { grace: true }),
			mk('D', '8', { ornaments: ['trill'] }),
			mk('E', '8', { tremolo: 2 }),
			mk('G', '2', { tremolo: 4 }),
			mk('F', '4'),
		];
		expect(measureBeats(m1Voice)).toBe(4);

		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '進階記號', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'normal',
						volta: null,
						section: null,
					},
					{
						no: 2,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '梆笛',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{ no: 1, multiRest: null, voices: [{ events: m1Voice }], dynamics: [], texts: [] },
						{
							no: 2,
							multiRest: null,
							voices: [
								{ events: [mk('E', '2'), mk('D', '2')] },
								{ events: [mk('C', '1', { pitches: [{ step: 'C', octave: 3, alter: 0 }] })] },
							],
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

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 1. 顫音 tr 標記
		expect(svg).toContain('>tr</text>');
		// 2. 震音斜線（y1 !== y2 傾斜線段，區別於水平減時線）：2 條 + 4 條 = 6 條
		const slantedTrems = [
			...svg.matchAll(
				/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g,
			),
		].filter((m) => m[2] !== m[4]);
		expect(slantedTrems).toHaveLength(6);
		// 3. 倚音用小字號於主音左上方，且 D4+E4 共用單一條 1 拍減時線
		expect(svg).toMatch(/font-size="8\.5"[^>]*>1<\/text>/);
		const dMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>2<\/text>/.exec(svg);
		const eMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>3<\/text>/.exec(svg);
		const graceMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="8\.5"[^>]*>1<\/text>/.exec(svg);
		expect(dMatch && eMatch && graceMatch).toBeTruthy();
		expect(Number(graceMatch![1])).toBeLessThan(Number(dMatch![1]));
		expect(Number(graceMatch![2])).toBeLessThan(Number(dMatch![2]));
		const underlineSegs = [
			...svg.matchAll(
				/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="\2" stroke="#111" stroke-width="0\.9" \/>/g,
			),
		];
		expect(
			underlineSegs.some((m) => Number(m[1]) < Number(dMatch![1]) && Number(m[3]) > Number(eMatch![1])),
		).toBe(true);
		// 4. 雙聲部分層：第 2 小節 voice 0 (degree 3) 與 voice 1 (degree 1，y 不同層級且位於下方)
		const m2Top = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>3<\/text>/.exec(svg);
		const lowMatches = [
			...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/g),
		];
		expect(m2Top && lowMatches.length >= 1).toBe(true);
		expect(Number(lowMatches[0]![2])).toBeGreaterThan(Number(m2Top![2]) + 14);
	});

	it('prevents sharp/flat/natural accidental from overlapping the preceding note', () => {
		const mk = (
			step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
			duration: '4' | '8' | '16',
			alter = 0,
			dots = 0,
		) => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter }],
			duration,
			dots,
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
		});

		// 4 拍 8 個八分音符（每行 4 小節）或含附點八分+十六分，第 2 音帶升記號
		const measureEvents = [
			mk('C', '8', 0, 1),
			mk('F', '16', 1, 0),
			mk('G', '8', 0),
			mk('A', '8', 0),
			mk('G', '8', 0),
			mk('F', '8', 0),
			mk('E', '8', 0),
			mk('D', '8', 0),
		];
		const measures = Array.from({ length: 4 }, (_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: (i === 3 ? 'final' : 'normal') as 'final' | 'normal',
			volta: null,
			section: null,
		}));
		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '升降對齊測試', composer: '', source: 't.enc', sourceApp: 'Encore' },
			global: { measures },
			parts: [
				{
					id: 'p1',
					name: '主奏',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: measures.map((m) => ({
						no: m.no,
						multiRest: null,
						voices: [{ events: measureEvents }],
						dynamics: [],
						texts: [],
					})),
				},
			],
			texts: [],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'fixed', barsPerLine: 4 },
		};

		const svg = renderPartPagesSvg(project, 0)[0]!;
		const prevX = Number(
			/data-measure-no="1".*?<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/.exec(svg)![1],
		);
		const prevDotX = Number(/<circle cx="([\d.]+)"[^>]*r="1\.1"/.exec(svg)![1]);
		const accMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="10\.5"[^>]*>♯<\/text>/.exec(svg)!;
		const accRightX = Number(accMatch[1]);
		const accY = Number(accMatch[2]);
		const sharpMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>4<\/text>/.exec(svg)!;
		const sharpX = Number(sharpMatch[1]);
		const sharpY = Number(sharpMatch[2]);
		expect(svg).toContain('font-size="10.5"');
		// 升降記號 Y 座標降低至約基線上方 3px（-0.24 * toneSize），與音符齊眼不飄高
		expect(accY).toBeGreaterThanOrEqual(sharpY - 3.5);

		// 10.5pt 粗體 ♯/♭/♮ 寬度約 5.3px；其左緣 (accRightX - 5.3) 必須位於前一音符附點右緣與字元右緣之後，不重疊且不留過多空白
		const prevRightEdge = Math.max(prevX + 4.0, prevDotX + 1.1);
		const accLeftEdge = accRightX - 5.3;
		expect(accLeftEdge - prevRightEdge).toBeGreaterThanOrEqual(0.8);
		expect(accLeftEdge - prevRightEdge).toBeLessThan(8.0);
		// 升記號右緣也不能蓋住目標音符「4」左緣
		expect(sharpX - 3.6 - accRightX).toBeGreaterThanOrEqual(0.8);

		// 透過樣式模組單獨放大臨時升降記號至 16pt 時，字級與前置剛體皆連動更新且不撞前一音符
		project.styles.accidental = { size: 16, color: '#b00020', bold: true };
		const largeAccSvg = renderPartPagesSvg(project, 0)[0]!;
		expect(largeAccSvg).toContain('font-size="16"');
		expect(largeAccSvg).toContain('fill="#b00020"');
		const largePrevX = Number(
			/data-measure-no="1".*?<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/.exec(largeAccSvg)![1],
		);
		const largePrevDotX = Number(/<circle cx="([\d.]+)"[^>]*r="1\.1"/.exec(largeAccSvg)![1]);
		const largeAccRightX = Number(
			/<text x="([\d.]+)"[^>]*font-size="16"[^>]*>♯<\/text>/.exec(largeAccSvg)![1],
		);
		expect(largeAccRightX - 8.0 - Math.max(largePrevX + 4.0, largePrevDotX + 1.1)).toBeGreaterThanOrEqual(
			0.8,
		);
		delete project.styles.accidental;

		// 寬鬆四分音符小節本身已足夠容納升降記號，不應額外撐出過寬空白
		const quarterProj: JianpuProject = {
			...project,
			global: { measures: [{ ...measures[0]!, barRight: 'final' }] },
			parts: [
				{
					...project.parts[0]!,
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [{ events: [mk('C', '4', 0), mk('F', '4', 1), mk('G', '4', 0), mk('A', '4', 0)] }],
							dynamics: [],
							texts: [],
						},
					],
				},
			],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
		};
		const quarterSvg = renderPartPagesSvg(quarterProj, 0)[0]!;
		const q1X = Number(/<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/.exec(quarterSvg)![1]);
		const q4X = Number(/<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>4<\/text>/.exec(quarterSvg)![1]);
		const q5X = Number(/<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>5<\/text>/.exec(quarterSvg)![1]);
		// #4 不應比正常無升降的 4->5 間距被撐大太多（兩者幾乎等寬）
		expect(Math.abs(q4X - q1X - (q5X - q4X))).toBeLessThan(2);

		// 高密度 16 分音符含臨時升／降／還原記號時同樣不可重疊
		const dense16Events = [
			mk('C', '16', 0),
			mk('C', '16', 1),
			mk('C', '16', 0), // 同音高還原 ♮
			mk('D', '16', 0),
			mk('E', '16', -1),
			mk('F', '16', 0),
			mk('G', '16', 1),
			mk('A', '16', 0),
		];
		const denseProj: JianpuProject = {
			...project,
			parts: [
				{
					...project.parts[0]!,
					measures: measures.map((m) => ({
						no: m.no,
						multiRest: null,
						voices: [{ events: dense16Events }],
						dynamics: [],
						texts: [],
					})),
				},
			],
		};
		const denseSvg = renderPartPagesSvg(denseProj, 0)[0]!;
		const m1First1 = Number(
			/data-measure-no="1".*?<text x="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/.exec(denseSvg)![1],
		);
		const m1FirstSharpRight = Number(
			/data-measure-no="1".*?<text x="([\d.]+)"[^>]*text-anchor="end"[^>]*>♯<\/text>/.exec(denseSvg)![1],
		);
		expect(denseSvg).toContain('>♮<');
		expect(denseSvg).toContain('>♭<');
		expect(m1FirstSharpRight - 5.3 - (m1First1 + 4.0)).toBeGreaterThanOrEqual(0.8);
	});

	it('reserves centered bidirectional width for English lyrics, supports auto wrap, and clears grace accidentals', () => {
		const mkLyricNote = (
			step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
			duration: '2' | '4' | '8' | '16',
			word: string,
			opts?: {
				alter?: number;
				dots?: number;
				grace?: boolean;
				syllabic?: 'single' | 'begin' | 'middle' | 'end';
			},
		) => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter: opts?.alter ?? 0 }],
			duration,
			dots: opts?.dots ?? 0,
			tuplet: null,
			tieStart: false,
			slurStart: [],
			slurEnd: [],
			articulations: [],
			ornaments: [],
			tremolo: 0,
			techniques: [],
			// 本測試驗證「占寬」的置中保留寬度；多字歌詞預設不占寬，因此明確設為置中占寬
			lyrics: word
				? [
						{
							verse: 1,
							text: word,
							syllabic: opts?.syllabic ?? 'single',
							placement: { align: 'center' as const, takesWidth: true },
						},
					]
				: [],
			grace: opts?.grace ?? false,
		});

		const englishEvents = [
			mkLyricNote('C', '8', 'bright', { dots: 1 }),
			mkLyricNote('C', '16', 'starry', { grace: true, alter: 1 }),
			mkLyricNote('F', '16', 'night', { alter: 1 }),
			mkLyricNote('G', '8', 'wonder', { syllabic: 'begin' }),
			mkLyricNote('A', '8', 'land', { syllabic: 'end' }),
			mkLyricNote('G', '2', 'forever'), // 後接延長線 '-'，無需被過度撐開仍不應與前詞相撞
		];
		// 僅以 English 音符填滿每小節（不計 grace 測試自動跨行與相鄰距離）
		const vocalEvents = englishEvents.filter((e) => !e.grace);
		const measures = Array.from({ length: 6 }, (_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: (i === 5 ? 'final' : 'normal') as 'final' | 'normal',
			volta: null,
			section: null,
		}));

		const project: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: 'English Song', composer: '', source: 'song.enc', sourceApp: 'Encore' },
			global: { measures },
			parts: [
				{
					id: 'vocal',
					name: 'Vocal',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: measures.map((m) => ({
						no: m.no,
						multiRest: null,
						voices: [{ events: vocalEvents }],
						dynamics: [],
						texts: [],
					})),
				},
			],
			texts: [],
			styles: {},
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'auto' },
		};

		const svg = renderPartPagesSvg(project, 0)[0]!;
		// 第 1 小節中 'bright' (left/right centered) 與緊鄰 'night'，以及 'night'、'wonder-'、'land' 不可重疊
		const words = ['bright', 'night', 'wonder-', 'land', 'forever'] as const;
		const xs = words.map((w) =>
			Number(new RegExp(`data-measure-no="1".*?<text x="([\\d.]+)"[^>]*>${w}<\\/text>`).exec(svg)![1]),
		);
		const lyricSize = 9.5;
		for (let i = 1; i < words.length; i += 1) {
			const prevHalf = estimateTextWidth(words[i - 1]!, lyricSize) / 2;
			const curHalf = estimateTextWidth(words[i]!, lyricSize) / 2;
			expect(
				xs[i]! - xs[i - 1]!,
				`pair ${i} (${words[i - 1]}->${words[i]}) xs=${JSON.stringify(xs)}`,
			).toBeGreaterThanOrEqual(prevHalf + curHalf + 2.0);
		}

		// 調大歌詞字級至 16pt 時，auto 斷行應排出更多譜行
		const smallLines = new Set(
			[...svg.matchAll(/<g class="measure-group" data-measure-no="\d+"><rect x="[^"]+" y="([^"]+)"/g)].map(
				(m) => m[1],
			),
		).size;
		project.styles.lyric = { size: 16 };
		const largePages = renderPartPagesSvg(project, 0);
		const largeLines = new Set([
			...largePages.flatMap((p) =>
				[...p.matchAll(/<g class="measure-group" data-measure-no="\d+"><rect x="[^"]+" y="([^"]+)"/g)].map(
					(m) => m[1],
				),
			),
		]).size;
		expect(largeLines).toBeGreaterThan(smallLines);

		// 倚音含升降號跟在附點音符後面時，倚音升記號也不可撞到前音附點
		const graceProj: JianpuProject = {
			...project,
			global: { measures: [measures[0]!] },
			parts: [
				{
					...project.parts[0]!,
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										mkLyricNote('C', '8', '', { dots: 1 }),
										mkLyricNote('F', '16', '', { grace: true, alter: 1 }),
										mkLyricNote('G', '8', ''),
									],
								},
							],
							dynamics: [],
							texts: [],
						},
					],
				},
			],
			styles: {},
		};
		const graceSvg = renderPartPagesSvg(graceProj, 0)[0]!;
		const dotX = Number(/<circle cx="([\d.]+)"[^>]*r="1\.1"/.exec(graceSvg)![1]);
		const graceSharpRight = Number(/<text x="([\d.]+)"[^>]*font-size="8"[^>]*>♯<\/text>/.exec(graceSvg)![1]);
		expect(graceSharpRight - 5.0 - (dotX + 1.1)).toBeGreaterThan(0);

		// 支援獨立副標題與分部名稱樣式分離
		project.meta.subtitle = '台灣民謠選粹';
		project.styles.subtitle = { size: 13.5, color: '#334455', italic: true };
		project.styles.partName = { size: 10.5, color: '#662200' };
		const subSvg = renderPartPagesSvg(project, 0)[0]!;
		expect(subSvg).toContain('台灣民謠選粹');
		expect(subSvg).toContain('font-size="13.5"');
		expect(subSvg).toContain('fill="#334455"');
		expect(subSvg).toContain('font-size="10.5"');
		expect(subSvg).toContain('fill="#662200"');
	});

	it('renders measure numbers centered above left/right barlines, handles multiRest end, and supports enclosures', () => {
		const mkQuarter = (step: 'C' | 'D' | 'E' | 'G' = 'C'): NoteEvent => ({
			type: 'note',
			pitches: [{ step, octave: 4, alter: 0 }],
			duration: '4',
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
		});
		const mkMeasure = (no: number, multiRest: number | null = null) => ({
			no,
			multiRest,
			voices: [{ events: [mkQuarter('C'), mkQuarter('D'), mkQuarter('E'), mkQuarter('G')] }],
			dynamics: [],
			texts: [],
			sysBreak: no === 3,
		});
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '小節號測試', composer: '', source: 't.pdf', sourceApp: 'Encore' },
			global: {
				measures: [1, 2, 3, 4, 5, 6].map((no) => ({
					no,
					time: [4, 4] as [number, number],
					key: 0,
					tempo: null,
					barLeft: 'normal' as const,
					barRight: no === 6 ? ('final' as const) : ('normal' as const),
					volta: null,
					section: null,
				})),
			},
			parts: [
				{
					id: 'p1',
					name: '主旋律',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						mkMeasure(1),
						mkMeasure(2),
						mkMeasure(3, 4),
						{ no: 4, multiRest: null, voices: [{ events: [] }], dynamics: [], texts: [] },
						{ no: 5, multiRest: null, voices: [{ events: [] }], dynamics: [], texts: [] },
						{ no: 6, multiRest: null, voices: [{ events: [] }], dynamics: [], texts: [] },
					],
				},
			],
			texts: [],
			styles: { measureNo: { size: 7.5, color: '#666666' } },
			layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
		};

		// 預設 lineStart：置中於左小節線 (marginLeft 42 + 18 - 4 = 56) 上方，第 2 行起為 multiRest 起始號 3
		const startSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(startSvg).toMatch(
			/data-select-type="measureNo" data-measure-no="1"[^>]*>.*?<text x="56(?:\.0)?" y="[\d.]+" text-anchor="middle"[^>]*>1<\/text>/,
		);
		expect(startSvg).toMatch(
			/data-select-type="measureNo" data-measure-no="3"[^>]*>.*?<text x="56(?:\.0)?" y="[\d.]+" text-anchor="middle"[^>]*>3<\/text>/,
		);

		// lineEnd：置中於右小節線 (595 - 42 = 553) 上方，第 1 行結尾為 2，第 2 行 multiRest 槽位錨點為 3、顯示結束號 6
		proj.layout.measureNoPosition = 'lineEnd';
		proj.layout.measureNoEnclosure = 'box';
		const endBoxSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(endBoxSvg).toMatch(
			/data-select-type="measureNo" data-measure-no="2"[^>]*>.*?<rect [^>]*fill="none" stroke="#666666"[^>]*\/>.*?<text x="553(?:\.0)?" y="[\d.]+" text-anchor="middle"[^>]*>2<\/text>/,
		);
		expect(endBoxSvg).toMatch(
			/data-select-type="measureNo" data-measure-no="3"[^>]*>.*?<text x="553(?:\.0)?" y="[\d.]+" text-anchor="middle"[^>]*>6<\/text>/,
		);

		// paren：半形緊貼括弧
		proj.layout.measureNoEnclosure = 'paren';
		const parenSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(parenSvg).toContain('>(2)<');
		expect(parenSvg).toContain('>(6)<');

		// none：隱藏不輸出
		proj.layout.measureNoPosition = 'none';
		const hiddenSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(hiddenSvg).not.toContain('data-select-type="measureNo"');

		// 兩層向量疊加（基準向量 + 分部小節錨點偏移）與選取狀態 class
		proj.layout.measureNoPosition = 'lineStart';
		proj.layout.measureNoEnclosure = 'none';
		proj.layout.measureNoOffset = { lineStart: { dx: 5, dy: -3 }, lineEnd: { dx: 20, dy: 10 } };
		proj.parts[0]!.measures[2]!.measureNoOffset = { dx: 4, dy: 2 };
		const offsetSvg = renderPartPagesSvg(proj, 0, {
			selected: { kind: 'measureNo', partIdx: 0, measureNo: 3 },
		})[0]!;
		// m.1: base 56 + baseOffset 5 = 61，並含透明互動熱區
		expect(offsetSvg).toMatch(
			/data-select-type="measureNo" data-measure-no="1"[^>]*><rect [^>]*fill="transparent" \/><text x="61\.0" /,
		);
		// m.3: base 56 + baseOffset 5 + anchorOffset 4 = 65，且具備 is-selected
		expect(offsetSvg).toMatch(
			/class="selectable is-selected" data-select-type="measureNo" data-measure-no="3"[^>]*><rect [^>]*fill="transparent" \/><text x="65\.0" /,
		);

		// 跳房（volta）閃避：行首小節有 volta 時小節號 y 座標須高於跳房線上方
		proj.layout.measureNoOffset = undefined;
		proj.parts[0]!.measures[2]!.measureNoOffset = undefined;
		proj.global.measures[0]!.volta = '1';
		const voltaSvg = renderPartPagesSvg(proj, 0)[0]!;
		const m1NoY = Number(
			/data-select-type="measureNo" data-measure-no="1"[^>]*>.*?<text x="56\.0" y="([\d.]+)"/.exec(
				voltaSvg,
			)![1],
		);
		const m3NoY = Number(
			/data-select-type="measureNo" data-measure-no="3"[^>]*>.*?<text x="56\.0" y="([\d.]+)"/.exec(
				voltaSvg,
			)![1],
		);
		expect(m1NoY).toBeLessThan(m3NoY - 10);

		// 窄邊距縮排：行尾小節號應精準對齊該行右小節線 x 座標
		proj.layout.measureNoPosition = 'lineEnd';
		proj.layout.margins = { top: 44, bottom: 44, left: 140, right: 140 };
		const narrowSvg = renderPartPagesSvg(proj, 0)[0]!;
		const rightBarX =
			/data-select-type="barline" data-measure-no="2" data-barline-side="right"[^>]*>.*?<line x1="([\d.]+)"/.exec(
				narrowSvg,
			)?.[1];
		const measNoX = /data-select-type="measureNo" data-measure-no="2"[^>]*>.*?<text x="([\d.]+)"/.exec(
			narrowSvg,
		)?.[1];
		expect(rightBarX).toBeTruthy();
		expect(measNoX).toBe(rightBarX);
	});

	it('renders lyrics on rests (including half rests) with two-layer offsets and transparent hit rects', () => {
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '休止詞測試', composer: '', source: 't.enc', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '主唱',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										{
											type: 'rest',
											pitches: [],
											duration: '2',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [
												{
													verse: 1,
													text: '空拍',
													syllabic: 'single',
													offset: { dx: 4, dy: -2 },
												},
												{ verse: 2, text: '等一', syllabic: 'single' },
											],
											grace: false,
										},
										{
											type: 'rest',
											pitches: [],
											duration: '2',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: [],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [{ verse: 1, text: '後半', syllabic: 'single' }],
											grace: false,
										},
									],
								},
							],
							dynamics: [],
							texts: [],
						},
					],
				},
			],
			texts: [],
			styles: {},
			layout: {
				paper: 'A4',
				orientation: 'portrait',
				lineBreakMode: 'source',
				lyricOffsets: { '1': { dx: 10, dy: 5 } },
			},
		};

		const svg = renderPartPagesSvg(proj, 0)[0]!;
		const v1Event0X = Number(
			/data-select-type="lyric" data-measure-no="1" data-voice-idx="0" data-event-idx="0" data-verse="1"[^>]*><rect [^>]*fill="transparent" \/><text x="([\d.]+)"/.exec(
				svg,
			)?.[1],
		);
		const v1Event1X = Number(
			/data-select-type="lyric" data-measure-no="1" data-voice-idx="0" data-event-idx="1" data-verse="1"[^>]*><rect [^>]*fill="transparent" \/><text x="([\d.]+)"/.exec(
				svg,
			)?.[1],
		);
		const v2Event0X = Number(
			/data-select-type="lyric" data-measure-no="1" data-voice-idx="0" data-event-idx="0" data-verse="2"[^>]*><rect [^>]*fill="transparent" \/><text x="([\d.]+)"/.exec(
				svg,
			)?.[1],
		);
		expect(Number.isFinite(v1Event0X) && Number.isFinite(v1Event1X) && Number.isFinite(v2Event0X)).toBe(true);
		// verse 1 有 verseOffset dx=10，且 event 0 額外有 anchor dx=4，故相對 verse 2 (無 offset) 偏移 +14
		expect(v1Event0X - v2Event0X).toBeCloseTo(14, 1);
		expect(v1Event1X).toBeGreaterThan(v1Event0X);
	});

	it('keeps equal-duration notes uniformly spaced when non-overlapping lyrics are present', () => {
		const mkQ = (step: 'C' | 'G', lyric: string) => ({
			type: 'note' as const,
			pitches: [{ step, octave: 4, alter: 0 }],
			duration: '4' as const,
			dots: 0,
			tuplet: null,
			tieStart: false,
			slurStart: [],
			slurEnd: [],
			articulations: [],
			ornaments: [],
			tremolo: 0,
			techniques: [],
			lyrics: [{ verse: 1, text: lyric, syllabic: 'single' as const }],
			grace: false,
		});
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '等距歌詞測試', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '人聲',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [{ events: [mkQ('C', '一'), mkQ('C', '閃'), mkQ('G', '一'), mkQ('G', '閃')] }],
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

		const svg = renderPartPagesSvg(proj, 0)[0]!;
		const xs = [
			...svg.matchAll(
				/data-select-type="pitch"[^>]*data-measure-no="1"[^>]*data-voice-idx="0"[^>]*data-pitch-idx="0"[\s\S]*?<text[^>]*x="([\d.]+)"/g,
			),
		].map((m) => Number(m[1]));
		expect(xs).toHaveLength(4);
		const gaps = xs.slice(1).map((x, idx) => Number((x - xs[idx]!).toFixed(1)));
		expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(0.5);
	});

	it('renders marcato on notes and fermata on rests with hit rects and non-overlapping stacking in part & score views', () => {
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '強音延長測試', composer: '', source: '', sourceApp: 'Encore' },
			global: {
				measures: [
					{
						no: 1,
						time: [4, 4],
						key: 0,
						tempo: null,
						barLeft: 'normal',
						barRight: 'final',
						volta: null,
						section: null,
					},
				],
			},
			parts: [
				{
					id: 'p1',
					name: '主奏',
					octaveBase: 'C4',
					octaveShift: 0,
					jianpuKey: [{ from: 1, mode: 'follow' }],
					measures: [
						{
							no: 1,
							multiRest: null,
							voices: [
								{
									events: [
										{
											type: 'note',
											pitches: [{ step: 'C', octave: 4, alter: 0 }],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: ['marcato'],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'rest',
											pitches: [],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: ['fermata'],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'note',
											pitches: [{ step: 'E', octave: 4, alter: 0 }],
											duration: '2',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: ['marcato', 'fermata'],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'rest',
											pitches: [],
											duration: '2',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: ['fermata'],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
									],
								},
							],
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

		for (const svg of [renderPartPagesSvg(proj, 0)[0]!, renderScorePagesSvg(proj)[0]!]) {
			expect(svg).toContain('data-select-type="articulation"');
			expect(svg).toContain('data-event-idx="0" data-attr="marcato"');
			expect(svg).toContain('data-event-idx="1" data-attr="fermata"');
			expect(svg).toContain('data-event-idx="3" data-attr="fermata"');
			const marcatoMatch =
				/data-event-idx="2" data-attr="marcato"[^>]*><rect[^>]*y="([\d.]+)"[^>]*fill="transparent"/.exec(svg);
			const fermataMatch =
				/data-event-idx="2" data-attr="fermata"[^>]*><rect[^>]*y="([\d.]+)"[^>]*fill="transparent"/.exec(svg);
			expect(marcatoMatch).not.toBeNull();
			expect(fermataMatch).not.toBeNull();
			expect(Number(fermataMatch![1])).toBeLessThan(Number(marcatoMatch![1]));
		}
	});
});
