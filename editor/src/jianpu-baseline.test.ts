import { describe, expect, it } from 'vitest';
import { renderPartPagesSvg, renderScorePagesSvg, type CrowdedLine } from './jianpu';
import type { DurationValue, GlobalMeasure, JianpuProject, NoteEvent, PartMeasure, PitchStep } from './types';

/**
 * 簡譜排版的 SVG 基準。
 *
 * 純重構時輸出必須逐字相同；刻意改變版面的 ticket 才可用 `vitest run -u` 更新，並在提交中說明原因。
 */

function note(step: PitchStep, duration: DurationValue, extra: Partial<NoteEvent> = {}): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave: 4, alter: 0 }],
		duration,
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
	};
}

const sharp = (step: PitchStep): Partial<NoteEvent> => ({ pitches: [{ step, octave: 4, alter: 1 }] });
const lyric = (text: string): Partial<NoteEvent> => ({ lyrics: [{ verse: 1, text, syllabic: 'single' }] });
const triplet = { tuplet: { actual: 3, normal: 2, id: 't1' } };
const rest = (duration: DurationValue, extra: Partial<NoteEvent> = {}): NoteEvent =>
	note('C', duration, { type: 'rest', pitches: [], ...extra });

function measure(no: number, voices: NoteEvent[][], extra: Partial<PartMeasure> = {}): PartMeasure {
	return {
		no,
		multiRest: null,
		voices: voices.map((events) => ({ events })),
		dynamics: [],
		texts: [],
		...extra,
	};
}

function makeProject(): JianpuProject {
	const measures: GlobalMeasure[] = [1, 2, 3, 4, 5, 6].map((no) => ({
		no,
		time: no >= 5 ? [3, 4] : [4, 4],
		key: no >= 4 ? 2 : 0,
		tempo: null,
		barLeft: no === 2 ? 'repeatStart' : 'normal',
		barRight: no === 3 ? 'repeatEnd' : no === 6 ? 'final' : 'normal',
		volta: null,
		section: null,
	}));
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '排版基準', composer: '', source: 'baseline', sourceApp: 'test' },
		global: { measures },
		parts: [
			{
				id: 'p1',
				name: '梆笛',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					measure(1, [
						[
							note('C', '4', { dots: 1, ...lyric('春') }),
							note('D', '8', sharp('D')),
							note('E', '2', lyric('風吹過來')),
						],
						[note('G', '8'), note('A', '8'), note('G', '4'), rest('2')],
					]),
					measure(2, [
						[
							note('E', '8', { ...triplet, ...lyric('一') }),
							note('F', '8', { ...triplet, ...sharp('F'), ...lyric('二') }),
							note('G', '8', { ...triplet, ...lyric('三') }),
							note('A', '16', { grace: true, ...sharp('A') }),
							note('B', '4', { techniques: ['輪指'] }),
							note('C', '2', { dots: 0, articulations: ['fermata'] }),
						],
					]),
					measure(3, [[note('C', '1', { ...sharp('C'), ...lyric('長') })]], {
						dynamics: [{ at: 0, text: 'mf' }],
					}),
					measure(4, [
						[
							note('C', '16', sharp('C')),
							note('D', '16', sharp('D')),
							note('C', '16'),
							note('D', '16'),
							note('E', '8', { dots: 1 }),
							note('F', '16', sharp('F')),
							note('G', '2', {
								type: 'chord',
								pitches: [
									{ step: 'G', octave: 4, alter: 1 },
									{ step: 'B', octave: 4, alter: 0 },
								],
							}),
						],
					]),
					measure(5, [], { multiRest: 2 }),
				],
			},
			{
				id: 'p2',
				name: '二胡',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					measure(1, [[rest('1', lyric('啊'))]]),
					measure(2, [[note('C', '2', { dots: 1 }), note('D', '4')]]),
					measure(3, [[note('E', '4'), note('F', '4'), note('G', '4'), note('A', '4')]]),
					measure(4, [[note('E', '2'), note('F', '2')]]),
					measure(5, [[note('C', '32'), note('D', '32'), note('E', '16'), note('F', '8'), note('G', '2')]]),
					measure(6, [[]]),
				],
			},
		],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'auto' },
	};
}

/** 每個標籤獨立一行，版面改變時才看得出差異。 */
const format = (pages: string[]): string => `${pages.join('\n').replaceAll('><', '>\n<')}\n`;

describe('簡譜排版 SVG 基準', () => {
	it('分譜：多聲部、連音、歌詞、倚音、反覆與數小節休止', async () => {
		await expect(format(renderPartPagesSvg(makeProject(), 0))).toMatchFileSnapshot(
			'./__baselines__/part-view.svg',
		);
	});

	it('總譜：不同節奏的分部、展開休止與隱藏歌詞', async () => {
		const project = makeProject();
		project.parts[1]!.showLyricsInScore = false;
		await expect(format(renderScorePagesSvg(project))).toMatchFileSnapshot('./__baselines__/score-view.svg');
	});

	it('放大音符且固定每行小節數時的擁擠版面', async () => {
		const project = makeProject();
		project.styles = { note: { size: 18 }, chord: { size: 24 }, lyric: { size: 14 } };
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 4 };
		await expect(format(renderPartPagesSvg(project, 0))).toMatchFileSnapshot('./__baselines__/crowded.svg');
	});
});

describe('分譜多聲部對齊', () => {
	it('同一起拍的音符對齊，力度、歌詞、連結線與選取位置跟著拍點', () => {
		const project = makeProject();
		const tied = note('E', '4', { tieStart: true, ...lyric('風') });
		const voices = [
			[note('C', '4', { dots: 1 }), note('D', '8', sharp('D')), tied, note('E', '4')],
			[note('G', '8'), note('A', '8'), note('G', '4'), note('F', '8'), note('E', '8'), note('D', '4')],
		];
		project.global.measures = [{ ...project.global.measures[0]!, no: 1, key: 0 }];
		project.parts = [
			{ ...project.parts[0]!, measures: [measure(1, voices, { dynamics: [{ at: 2, text: 'mf' }] })] },
		];
		const svg = renderPartPagesSvg(project, 0).join('');
		const xOf = (voice: number, event: number): number => {
			const tag = `data-select-type="pitch" data-measure-no="1" data-voice-idx="${voice}" data-event-idx="${event}"`;
			const at = svg.indexOf(tag);
			expect(at).toBeGreaterThan(-1);
			return Number(/<text x="([^"]+)"/.exec(svg.slice(at))![1]);
		};
		expect(Math.abs(xOf(0, 0) - xOf(1, 0))).toBeLessThanOrEqual(0.1);
		expect(Math.abs(xOf(0, 2) - xOf(1, 3))).toBeLessThanOrEqual(0.1);
		expect(Math.abs(xOf(0, 3) - xOf(1, 5))).toBeLessThanOrEqual(0.1);
		expect(xOf(0, 1)).toBeGreaterThan(xOf(1, 2));
		expect(xOf(0, 1)).toBeLessThan(xOf(1, 3));

		const textX = (text: string): number =>
			Number(new RegExp(`<text x="([^"]+)"[^>]*>${text}</text>`).exec(svg)![1]);
		expect(textX('風')).toBeCloseTo(xOf(0, 2), 1);
		expect(textX('mf')).toBeCloseTo(xOf(0, 2), 1);
		const curves = [...svg.matchAll(/<path d="M ?([\d.]+)[ ,][^"]*?([\d.]+)[ ,][\d.]+"/g)];
		const middle = (xOf(0, 2) + xOf(0, 3)) / 2;
		expect(curves.some((c) => Math.abs((Number(c[1]) + Number(c[2])) / 2 - middle) < 1)).toBe(true);
	});
});

describe('總譜拍點對齊', () => {
	/** 取出總譜中指定分部、小節、聲部、事件的第一個數字位置。 */
	const pitchX = (svg: string, part: number, no: number, voice: number, event: number): number => {
		const row = svg.indexOf(`<g class="score-part-row" data-part-idx="${part}"`);
		const body = svg.slice(row, svg.indexOf('<g class="score-part-row"', row + 1) >>> 0);
		const tag = new RegExp(
			`data-measure-no="${no}" data-voice-idx="${voice}" data-event-idx="${event}"[^>]*>\\s*<text x="([^"]+)"`,
		);
		return Number(tag.exec(body)?.[1]);
	};

	/** 建立只有指定小節內容的多分部專案。 */
	function scoreProject(parts: PartMeasure[][], measureCount: number): JianpuProject {
		const project = makeProject();
		const template = project.parts[0]!;
		project.global.measures = Array.from({ length: measureCount }, (_, i) => ({
			...project.global.measures[0]!,
			no: i + 1,
			key: 0,
		}));
		project.parts = parts.map((measures, i) => ({ ...template, id: `s${i}`, name: `分部${i}`, measures }));
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 3 };
		return project;
	}
	const quarters = (extra: Partial<NoteEvent> = {}): NoteEvent[] =>
		(['C', 'D', 'E', 'F'] as const).map((step) => note(step, '4', extra));

	it('節奏不同、多聲部與展開休止的分部，同一起拍對齊', () => {
		const eighths = (['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C'] as const).map((step) => note(step, '8'));
		const sixteenths = Array.from({ length: 4 }, () => note('G', '16'));
		const project = scoreProject(
			[
				[measure(1, [quarters()]), measure(2, [quarters()]), measure(3, [quarters()])],
				[measure(1, [eighths, quarters()]), measure(2, [[...sixteenths, note('G', '4'), note('G', '2')]])],
				[
					measure(1, [
						[
							note('E', '8', triplet),
							note('F', '8', triplet),
							note('G', '8', triplet),
							note('A', '2', { dots: 1 }),
						],
					]),
					measure(2, [[]], { multiRest: 2 }),
				],
			],
			3,
		);
		const svg = renderScorePagesSvg(project).join('');
		const aligned = (no: number, ...refs: [part: number, voice: number, event: number][]): void => {
			const xs = refs.map(([part, voice, event]) => pitchX(svg, part, no, voice, event));
			expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(0.1);
		};
		aligned(1, [0, 0, 0], [1, 0, 0], [1, 1, 0], [2, 0, 0]);
		aligned(1, [0, 0, 1], [1, 0, 2], [1, 1, 1], [2, 0, 3]);
		aligned(1, [0, 0, 3], [1, 0, 6], [1, 1, 3]);
		aligned(2, [0, 0, 0], [1, 0, 0], [2, 0, 0]);
		aligned(2, [0, 0, 1], [1, 0, 4]);
		aligned(3, [0, 0, 0], [2, 0, 0]);
	});

	it('只有部分分部有歌詞或升降記號時仍對齊，且音符不重疊', () => {
		const sung = quarters().map((event, i) => ({ ...event, ...lyric(['春天', '風', '吹過來', '了'][i]!) }));
		const project = scoreProject(
			[[measure(1, [sung])], [measure(1, [quarters(sharp('F'))])], [measure(1, [quarters()])]],
			1,
		);
		const svg = renderScorePagesSvg(project).join('');
		for (const event of [0, 1, 2, 3]) {
			const xs = [0, 1, 2].map((part) => pitchX(svg, part, 1, 0, event));
			expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(0.1);
			if (event > 0) expect(xs[0]! - pitchX(svg, 0, 1, 0, event - 1)).toBeGreaterThan(12);
		}
	});

	it('各分部節奏交錯時小節加寬，不把其他分部的音符擠到相碰', () => {
		// 取自《繁花》第 59 小節：上行前兩拍密集，下行後兩拍有降記號
		const flat = (step: PitchStep): Partial<NoteEvent> => ({ pitches: [{ step, octave: 4, alter: -1 }] });
		const upper = [
			...(['G', 'A', 'G', 'E'] as const).map((step) => note(step, '8')),
			note('E', '4', { dots: 1 }),
			note('D', '16'),
			note('C', '16'),
		];
		const lower = [
			note('A', '4', flat('A')),
			rest('4'),
			rest('8'),
			note('C', '16'),
			note('B', '16', flat('B')),
			note('A', '8', flat('A')),
			note('F', '8'),
		];
		const numbers = [1, 2, 3, 4, 5, 6];
		const project = scoreProject(
			[numbers.map((no) => measure(no, [upper])), numbers.map((no) => measure(no, [lower]))],
			numbers.length,
		);
		project.layout = { ...project.layout, lineBreakMode: 'auto' };
		const svg = renderScorePagesSvg(project).join('');
		// 數字寬約為字級的 0.55 倍
		for (const event of [1, 2, 3, 4]) {
			expect(pitchX(svg, 0, 1, 0, event) - pitchX(svg, 0, 1, 0, event - 1)).toBeGreaterThan(12.5 * 0.55 + 1);
		}
	});

	it('只有一個分部在小節中間轉調時，第一拍仍對齊', () => {
		const measures = (): PartMeasure[] => [measure(1, [quarters()]), measure(2, [quarters()])];
		const project = scoreProject([measures(), measures()], 2);
		const plain = renderScorePagesSvg(project).join('');
		project.parts[1]!.jianpuKey = [
			{ from: 1, mode: 'follow' },
			{ from: 2, mode: 'fixed', key: -1 },
		];
		const svg = renderScorePagesSvg(project).join('');
		expect(svg).toContain('>1 = F<');
		for (const event of [0, 3]) {
			expect(Math.abs(pitchX(svg, 0, 2, 0, event) - pitchX(svg, 1, 2, 0, event))).toBeLessThanOrEqual(0.1);
		}
		// 標示占用的寬度由整個小節分擔，不壓縮沒有標示的分部
		const span = (text: string): number => pitchX(text, 0, 2, 0, 3) - pitchX(text, 0, 2, 0, 0);
		const other = (text: string): number => pitchX(text, 0, 1, 0, 3) - pitchX(text, 0, 1, 0, 0);
		expect(span(svg) / other(svg)).toBeCloseTo(span(plain) / other(plain), 1);
	});
});

describe('最小寬斷行', () => {
	const dense = (count: number): NoteEvent[] =>
		Array.from({ length: count }, (_, i) => note((['C', 'D', 'E', 'F'] as const)[i % 4]!, '16', sharp('C')));

	/** 兩個相同分部，每小節都很密集。 */
	function denseProject(mode: 'auto' | 'source' | 'fixed', notesPerMeasure: number): JianpuProject {
		const project = makeProject();
		const template = project.parts[0]!;
		const numbers = [1, 2, 3, 4, 5, 6];
		project.global.measures = numbers.map((no) => ({ ...project.global.measures[0]!, no, key: 0 }));
		project.parts = [0, 1].map((i) => ({
			...template,
			id: `d${i}`,
			measures: numbers.map((no) => measure(no, [dense(notesPerMeasure)])),
		}));
		project.layout = { ...project.layout, lineBreakMode: mode, barsPerLine: 6 };
		return project;
	}
	const views = [
		{
			name: '分譜',
			render: (project: JianpuProject, onCrowdedLines: (lines: CrowdedLine[]) => void) =>
				renderPartPagesSvg(project, 0, { onCrowdedLines }),
		},
		{
			name: '總譜',
			render: (project: JianpuProject, onCrowdedLines: (lines: CrowdedLine[]) => void) =>
				renderScorePagesSvg(project, { onCrowdedLines }),
		},
	];
	const lineCount = (pages: string[]): number =>
		new Set(
			[...pages.join('').matchAll(/<rect x="[^"]+" y="([^"]+)"[^>]*data-at0-x/g)].map((match) => match[1]),
		).size;

	for (const { name, render } of views) {
		it(`${name}：auto 與 source 放不下時換行，不回報擁擠`, () => {
			for (const mode of ['auto', 'source'] as const) {
				let crowded: CrowdedLine[] | null = null;
				const pages = render(denseProject(mode, 12), (lines) => (crowded = lines));
				expect(crowded).toEqual([]);
				expect(lineCount(pages)).toBeGreaterThan(1);
			}
		});

		it(`${name}：fixed 放不下時回報，但不自動換行`, () => {
			let crowded: CrowdedLine[] = [];
			const project = denseProject('fixed', 12);
			render(project, (lines) => (crowded = lines));
			expect(crowded).toEqual([{ firstMeasureNo: 1, lastMeasureNo: 6 }]);
			project.layout = { ...project.layout, barsPerLine: 1 };
			render(project, (lines) => (crowded = lines));
			expect(crowded).toEqual([]);
		});

		it(`${name}：單一小節超過行寬時，每行一小節並完成排版`, () => {
			let crowded: CrowdedLine[] = [];
			const pages = render(denseProject('auto', 90), (lines) => (crowded = lines));
			expect(crowded.map((line) => line.firstMeasureNo)).toEqual([1, 2, 3, 4, 5, 6]);
			expect(crowded.every((line) => line.firstMeasureNo === line.lastMeasureNo)).toBe(true);
			for (const no of [1, 2, 3, 4, 5, 6]) expect(pages.join('')).toContain(`data-measure-no="${no}"`);
		});
	}
});

describe('轉調標示', () => {
	/** 第 2 小節起轉為 D 調的單一分部專案。 */
	function keyChangeProject(first: Partial<NoteEvent> = {}): JianpuProject {
		const project = makeProject();
		const template = project.parts[0]!;
		const events = (): NoteEvent[] => [note('D', '4', first), note('E', '4'), note('G', '4'), note('A', '4')];
		project.global.measures = [1, 2, 3].map((no) => ({
			...project.global.measures[0]!,
			no,
			key: no >= 2 ? 2 : 0,
		}));
		project.parts = [{ ...template, measures: [1, 2, 3].map((no) => measure(no, [events()])) }];
		return project;
	}
	const render = (project: JianpuProject): string => renderPartPagesSvg(project, 0).join('');
	const label = (svg: string): { x: number; y: number } => {
		const match = /<text x="([^"]+)" y="([^"]+)"[^>]*>1 = D<\/text>/.exec(svg)!;
		return { x: Number(match[1]), y: Number(match[2]) };
	};
	const measureBox = (svg: string, no: number): { x: number; width: number; baseline: number } => {
		const match = new RegExp(
			`data-measure-no="${no}"[^>]*>\\s*<rect x="([^"]+)"[^>]*? width="([^"]+)"[^>]*data-baseline-y="([^"]+)"`,
		).exec(svg)!;
		return { x: Number(match[1]), width: Number(match[2]), baseline: Number(match[3]) };
	};

	it('放在小節左上方，不含雙小節線，也不占用小節內的寬度', () => {
		const svg = render(keyChangeProject());
		const box = measureBox(svg, 2);
		expect(svg).not.toContain('‖');
		expect(label(svg).x).toBeCloseTo(box.x + 2, 0);
		// 小節線上緣為基線往上一個字級再加 2
		expect(label(svg).y).toBeLessThan(box.baseline - 12.5 - 2);
		expect(measureBox(svg, 3).width).toBeCloseTo(box.width, 1);
	});

	it('總譜中每個分部的小節上方各自標示', () => {
		const project = keyChangeProject();
		project.parts = [project.parts[0]!, { ...project.parts[0]!, id: 'k2', name: '第二分部' }];
		expect(
			renderScorePagesSvg(project)
				.join('')
				.match(/>1 = D</g),
		).toHaveLength(2);
	});

	it('避開和弦、演奏記號、指法、弧線與跳房線', () => {
		const plain = render(keyChangeProject());
		const plainGap = measureBox(plain, 2).baseline - label(plain).y;
		const pitches = (['D', 'F', 'A'] as const).map((step) => ({ step, octave: 4, alter: 0 }));
		const cases: Partial<NoteEvent>[] = [
			{ type: 'chord', pitches },
			{ articulations: ['fermata'] },
			{ techniques: ['輪指'] },
			{ tieStart: true },
		];
		for (const extra of cases) {
			const svg = render(keyChangeProject(extra));
			expect(measureBox(svg, 2).baseline - label(svg).y).toBeGreaterThan(plainGap);
		}
		const project = keyChangeProject();
		project.global.measures[1]!.volta = '1';
		const svg = render(project);
		expect(label(svg).y).toBeLessThan(measureBox(svg, 2).baseline - 12.5 - 14);
	});

	it('與段落標題上下錯開，在行首時避開小節號', () => {
		const project = keyChangeProject();
		project.global.measures[1]!.section = '二、慢板';
		const svg = render(project);
		const sectionY = Number(/y="([^"]+)"[^>]*>二、慢板</.exec(svg)![1]);
		expect(label(svg).y - sectionY).toBeGreaterThan(9);

		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 1 };
		const wrapped = render(project);
		expect(label(wrapped).x).toBeGreaterThan(measureBox(wrapped, 2).x + 2);
	});
});

describe('記號的占寬、錯層與縮放', () => {
	const project = (
		events: NoteEvent[],
		globalExtra: Partial<GlobalMeasure> = {},
		count = 3,
	): JianpuProject => {
		const base = makeProject();
		const numbers = Array.from({ length: count }, (_, i) => i + 1);
		base.global.measures = numbers.map((no) => ({
			...base.global.measures[0]!,
			no,
			...(no === 2 ? globalExtra : {}),
		}));
		base.parts = [
			{ ...base.parts[0]!, measures: numbers.map((no) => measure(no, [structuredClone(events)])) },
		];
		return base;
	};
	const withNoteSize = (target: JianpuProject, size: number): JianpuProject => ({
		...target,
		styles: { ...target.styles, note: { size } },
	});
	const quarters = (extra: Partial<NoteEvent> = {}): NoteEvent[] =>
		(['C', 'D', 'E', 'F'] as const).map((step) => note(step, '4', extra));
	const techniqueTexts = (svg: string, text: string): Array<{ x: number; y: number; size: number }> =>
		[
			...svg.matchAll(new RegExp(`<text x="([^"]+)" y="([^"]+)"[^>]*font-size="([^"]+)"[^>]*>${text}<`, 'g')),
		].map((m) => ({ x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) }));
	const digits = (svg: string): number[] =>
		[...svg.matchAll(/<text x="([^"]+)" y="[^"]+" text-anchor="middle"[^>]*>[1-7]<\/text>/g)].map((m) =>
			Number(m[1]),
		);

	it('反覆結束的圓點不壓到最後一個音符，放大或擁擠時亦然', () => {
		const eighths = [...quarters(), ...quarters()].map((ev) => ({ ...ev, duration: '8' as const }));
		for (const size of [9, 12.5, 18]) {
			for (const events of [quarters(), eighths, quarters({ dots: 1 })]) {
				const svg = renderPartPagesSvg(
					withNoteSize(project(events, { barRight: 'repeatEnd' }, 12), size),
					0,
				).join('');
				const group = svg.slice(svg.indexOf('data-measure-no="2"'), svg.indexOf('data-measure-no="3"'));
				const dotLeft =
					Math.max(
						...[...group.matchAll(/<circle cx="([^"]+)"[^>]*r="1.1" fill="#111"/g)].map((m) => Number(m[1])),
					) - 1.1;
				expect(Math.max(...digits(group)) + size * 0.34).toBeLessThan(dotLeft);
			}
		}
	});

	it('相鄰指法重疊時往上錯開一層，不推動音符', () => {
		const sixteenths = [...quarters(), ...quarters(), ...quarters(), ...quarters()].map((ev) => ({
			...ev,
			duration: '16' as const,
		}));
		const plain = renderPartPagesSvg(project(sixteenths), 0).join('');
		const marked = renderPartPagesSvg(
			project(sixteenths.map((ev) => ({ ...ev, techniques: ['輪指'] }))),
			0,
		).join('');
		expect(digits(marked)).toEqual(digits(plain));
		const texts = techniqueTexts(marked, '輪指').slice(0, 16);
		expect(new Set(texts.map((t) => t.y)).size).toBe(2);
		texts.forEach((a, i) =>
			texts.slice(i + 1).forEach((b) => {
				expect(Math.abs(a.x - b.x) >= 17 || Math.abs(a.y - b.y) >= 9.9).toBe(true);
			}),
		);
	});

	it('指法夠寬鬆時維持在同一層，並避開鄰音的延長記號', () => {
		const loose = techniqueTexts(
			renderPartPagesSvg(project(quarters({ techniques: ['挑'] })), 0).join(''),
			'挑',
		);
		expect(new Set(loose.map((t) => t.y)).size).toBe(1);

		const heightAboveBaseline = (neighbour: Partial<NoteEvent>): number => {
			const events = Array.from({ length: 16 }, (_, i) =>
				note('C', '16', i === 0 ? { techniques: ['輪指'] } : i === 1 ? neighbour : {}),
			);
			const svg = renderPartPagesSvg(project(events), 0).join('');
			return Number(/data-baseline-y="([^"]+)"/.exec(svg)![1]) - techniqueTexts(svg, '輪指')[0]!.y;
		};
		expect(heightAboveBaseline({ articulations: ['fermata'] })).toBeCloseTo(heightAboveBaseline({}) + 10, 0);
	});

	it('跳房線與數字往上讓開指法', () => {
		const events = [...quarters(), ...quarters()].map((ev) => ({
			...ev,
			duration: '16' as const,
			techniques: ['輪指'],
		}));
		const svg = renderPartPagesSvg(project(events, { volta: '1', time: [2, 4] }, 8), 0).join('');
		const lineY = Number(/<path d="M \S+ \S+ V (\S+) H/.exec(svg)![1]);
		const labelY = Number(/y="([^"]+)"[^>]*>1\.</.exec(svg)![1]);
		const start = svg.indexOf('class="measure-group', svg.indexOf('class="measure-group') + 1);
		const group = svg.slice(start, svg.indexOf('class="measure-group', start + 1));
		const texts = techniqueTexts(group, '輪指');
		expect(texts).toHaveLength(8);
		expect(Math.min(...texts.map((t) => t.y)) - 8.5).toBeGreaterThan(lineY);
		expect(texts[0]!.y - 8.5).toBeGreaterThanOrEqual(labelY);
	});

	it('指法、調號、拍號、跳房與連音數字隨音符字級縮放', () => {
		const events = [
			note('C', '8', { ...triplet, techniques: ['挑'] }),
			note('D', '8', triplet),
			note('E', '8', triplet),
			note('G', '4'),
		];
		const source = project(events, { key: 2, time: [2, 4], volta: '9' });
		const sizeOf = (svg: string, text: string, italic = false): number =>
			Number(
				new RegExp(`font-size="([^"]+)"${italic ? ' font-style="italic"' : ''}[^>]*>${text}<`).exec(svg)![1],
			);
		const base = renderPartPagesSvg(source, 0).join('');
		const large = renderPartPagesSvg(withNoteSize(source, 25), 0).join('');
		for (const [text, size, italic] of [
			['挑', 8.5],
			['1 = D', 9.5],
			['9\\.', 8],
			['3', 8.5, true],
		] as const) {
			expect(sizeOf(base, text, italic)).toBe(size);
			expect(sizeOf(large, text, italic)).toBe(size * 2);
		}
		const timeSize = (svg: string): number =>
			Number(/font-size="([^"]+)" font-weight="700" fill="#111">2<\/text>\s*<line/.exec(svg)![1]);
		expect(timeSize(base)).toBe(7.5);
		expect(timeSize(large)).toBe(15);
	});
});

describe('力度', () => {
	it('力度文字不影響音符間距與換行', () => {
		const layout = (withDynamics: boolean): string[] => {
			const project = makeProject();
			project.parts.forEach((part) =>
				part.measures.forEach((m) => {
					m.dynamics = withDynamics ? ['p', 'pp', 'fp', 'ffff'].map((text, at) => ({ at, text })) : [];
				}),
			);
			const svg = renderPartPagesSvg(project, 0).join('') + renderScorePagesSvg(project).join('');
			return [...svg.matchAll(/<text x="([^"]+)" y="[^"]+" text-anchor="middle"[^>]*>[0-7]<\/text>/g)].map(
				(m) => m[1]!,
			);
		};
		expect(layout(true).length).toBeGreaterThan(20);
		expect(layout(true)).toEqual(layout(false));
	});
});

describe('連音數字', () => {
	it('分譜與總譜的括弧顯示實際的連音數，同一小節排在同一高度', () => {
		const project = makeProject();
		const tuplet = (actual: number, normal: number): NoteEvent[] =>
			Array.from({ length: actual }, () => note('C', '16', { tuplet: { actual, normal, id: `t${actual}` } }));
		project.parts = [project.parts[0]!];
		project.parts[0]!.measures.forEach((m) => {
			m.multiRest = null;
			m.voices = [{ events: [note('C', '4')] }];
		});
		project.parts[0]!.measures[0]!.voices[0]!.events = [
			...tuplet(5, 4),
			...tuplet(6, 4),
			...tuplet(3, 2),
			...tuplet(12, 8),
		];
		for (const pages of [renderPartPagesSvg(project, 0), renderScorePagesSvg(project)]) {
			const numbers = [
				...pages
					.join('')
					.matchAll(/y="([^"]+)" [^>]*font-style="italic" font-weight="700"[^>]*>(\d+)<\/text>/g),
			];
			expect(numbers.map((m) => m[2])).toEqual(['5', '6', '3', '12']);
			expect(new Set(numbers.map((m) => m[1])).size).toBe(1);
		}
	});
});

describe('曲中的速度變更', () => {
	/** 第 2 小節變更速度的專案，每行兩小節。 */
	function tempoProject(beat = '4', first: Partial<NoteEvent> = {}): JianpuProject {
		const project = makeProject();
		const template = project.parts[0]!;
		const events = (): NoteEvent[] => [note('D', '4', first), note('E', '4'), note('G', '4'), note('A', '4')];
		project.global.measures = [1, 2, 3].map((no) => ({
			...project.global.measures[0]!,
			no,
			tempo: no === 1 ? { beat: '4', bpm: 100 } : no === 2 ? { beat, bpm: 63 } : null,
		}));
		project.parts = [{ ...template, measures: [1, 2, 3].map((no) => measure(no, [events()])) }];
		return project;
	}
	const render = (project: JianpuProject): string => renderPartPagesSvg(project, 0).join('');
	const yOf = (svg: string, text: RegExp): number =>
		Number(new RegExp(`y="([^"]+)"[^>]*>${text.source}<`).exec(svg)![1]);
	const TEMPO = /♩ = 63/;

	it('標在小節左上方並可點選編輯，頁首的速度不重複', () => {
		const svg = render(tempoProject());
		expect(svg.match(/= 63</g)).toHaveLength(1);
		expect(svg.match(/♩ = 100</g)).toHaveLength(1);
		const x = Number(/<text x="([^"]+)"[^>]*>♩ = 63</.exec(svg)![1]);
		const boxX = Number(/data-measure-no="2"[^>]*>\s*<rect x="([^"]+)"/.exec(svg)![1]);
		expect(x).toBeCloseTo(boxX + 2, 0);
		expect(svg).toMatch(/data-select-type="meta"[^>]*data-measure-no="2"/);
	});

	it('換頁後第一小節的速度只在頁首標示', () => {
		const project = tempoProject();
		project.parts[0]!.measures[1]!.pageBreak = true;
		const pages = renderPartPagesSvg(project, 0);
		expect(pages).toHaveLength(2);
		expect(pages.join('').match(/= 63</g)).toHaveLength(1);
	});

	it('不顯示頁首時，換頁後第一小節的速度標在小節上', () => {
		const project = tempoProject();
		project.parts[0]!.measures[1]!.pageBreak = true;
		project.layout = { ...project.layout, showHeader: false };
		expect(render(project).match(/= 63</g)).toHaveLength(1);
	});

	it('專案檔中的拍數不是數字時，不會變成網頁標籤', () => {
		const project = tempoProject();
		project.global.measures[1]!.tempo = { beat: '4', bpm: '<img src=x>' as unknown as number };
		expect(render(project)).not.toContain('<img');
	});

	it('總譜只在最上方的分部標一次', () => {
		const project = tempoProject();
		project.parts = [project.parts[0]!, { ...project.parts[0]!, id: 'k2', name: '第二分部' }];
		const svg = renderScorePagesSvg(project).join('');
		expect(svg.match(/= 63</g)).toHaveLength(1);
	});

	it.each([
		['4.', '♩. = 63'],
		['8', '♪ = 63'],
		['quarter', '♩ = 63'],
	])('拍子單位 %s 寫成 %s', (beat, text) => {
		expect(render(tempoProject(beat))).toContain(`>${text}<`);
	});

	it('二分與十六分音符的拍子單位畫出音符圖形', () => {
		for (const beat of ['2', '16.']) {
			const svg = render(tempoProject(beat));
			expect(svg).not.toContain('♩ = 63');
			expect(svg).toContain(`class="tempo-note" data-beat="${beat.replace('.', '')}"`);
			expect(svg).toMatch(beat === '2' ? /> = 63</ : />\. = 63</);
		}
	});

	it('頁首的速度也依拍子單位標示', () => {
		const project = tempoProject();
		project.global.measures[0]!.tempo = { beat: '4.', bpm: 72 };
		expect(render(project)).toContain('>♩. = 72<');
	});

	it('與換調、段落標題、跳房、和弦名稱和指法重疊時往上讓開', () => {
		const project = tempoProject('4', { chordName: 'Am7', techniques: ['輪指'] });
		Object.assign(project.global.measures[1]!, { section: '二、慢板', volta: '1', key: 2 });
		project.global.measures[2]!.key = 2;
		const svg = render(project);
		const [section, tempo, key, volta, chord] = [/二、慢板/, TEMPO, /1 = D/, /1\./, /Am7/].map((t) =>
			yOf(svg, t),
		);
		expect(tempo! - section!).toBeGreaterThan(9);
		expect(key! - tempo!).toBeGreaterThan(9);
		expect(volta! - key!).toBeGreaterThan(9);
		expect(chord! - volta!).toBeGreaterThan(0);
	});

	it('數小節休止在速度變更處斷開，並標出新的速度', () => {
		const project = tempoProject();
		project.global.measures = [1, 2, 3, 4, 5].map((no) => ({
			...project.global.measures[0]!,
			no,
			tempo: no === 1 ? { beat: '4', bpm: 100 } : no === 4 ? { beat: '4', bpm: 63 } : null,
		}));
		project.parts[0]!.measures = [
			measure(1, [[note('D', '4'), note('E', '4'), note('G', '4'), note('A', '4')]]),
			{ ...measure(2, []), multiRest: 4 },
		];
		expect(render(project).match(/♩ = 63</g)).toHaveLength(1);
	});
});
