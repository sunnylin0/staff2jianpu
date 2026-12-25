import { zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import { parseJianpuProjectJson } from './score-import';
import { buildPlaybackTimeline } from './playback';
import { pairSlurs } from './slur-ids';
import type { GlobalMeasure, JianpuProject, NoteEvent, PartMeasure } from './types';

interface NodeFsSubset {
	existsSync(path: string | URL): boolean;
	readFileSync(path: string | URL): Uint8Array;
	readFileSync(path: string | URL, enc: 'utf-8'): string;
}

async function getNodeFs(): Promise<NodeFsSubset> {
	// @ts-expect-error Vitest 在 Node 環境讀取 musicnote/ 測試譜，專案未依賴 @types/node
	return (await import('node:fs')) as NodeFsSubset;
}

function evNote(
	step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
	octave: number,
	alter: number,
	duration: NoteEvent['duration'],
	extra: Partial<NoteEvent> = {},
): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave, alter }],
		duration,
		dots: 0,
		tuplet: null,
		grace: false,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		tremolo: 0,
		techniques: [],
		lyrics: [],
		...extra,
	};
}

function makeTestProject(): JianpuProject {
	const gms: GlobalMeasure[] = [
		{
			no: 1,
			time: [4, 4],
			key: 0,
			tempo: { beat: '4', bpm: 88 },
			barLeft: 'normal',
			barRight: 'normal',
			volta: null,
			section: null,
		},
		{
			no: 2,
			time: [3, 4],
			key: 2,
			tempo: null,
			barLeft: 'normal',
			barRight: 'final',
			volta: null,
			section: null,
		},
	];
	const p1Measures: PartMeasure[] = [
		{
			no: 1,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('C', 4, 0, '4', {
							tremolo: 3,
							lyrics: [
								{ verse: 1, text: '一', syllabic: 'single' },
								{ verse: 2, text: 'twink', syllabic: 'begin' },
							],
						}),
						evNote('G', 4, 0, '4', {
							lyrics: [{ verse: 2, text: 'le', syllabic: 'end' }],
						}),
						evNote('A', 4, 0, '2', { slurStart: ['s1'] }),
					],
				},
			],
			dynamics: [{ at: 0, text: 'mf' }],
			texts: [],
		},
		{
			no: 2,
			multiRest: null,
			voices: [
				{
					events: [
						evNote('F', 4, 1, '4', { slurEnd: ['s1'], tieStart: true }),
						evNote('F', 4, 1, '4'),
						{
							type: 'rest',
							pitches: [],
							duration: '4',
							dots: 0,
							tuplet: null,
							grace: false,
							tieStart: false,
							slurStart: [],
							slurEnd: [],
							articulations: [],
							tremolo: 0,
							techniques: [],
							lyrics: [],
						},
					],
				},
			],
			dynamics: [],
			texts: [],
		},
	];
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: 'MusicXML測試曲', composer: '測試作者', source: 'mxml.test', sourceApp: 'test' },
		global: { measures: gms },
		parts: [
			{
				id: 'pipa',
				name: '琵琶',
				octaveBase: 'C4',
				octaveShift: -1, // 僅影響簡譜顯示，不應影響匯出原譜音高
				jianpuKey: [{ from: 1, mode: 'fixed', key: 3 }],
				measures: p1Measures,
			},
		],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	};
}

describe('Ticket 08 — MusicXML 雙向匯出與匯入 (Seam 2)', () => {
	it('匯出標準 MusicXML：保留原譜音高（不受 fixed/octaveShift 影響）、三斜線震音與多段歌詞，並通過 .mxl 壓縮 Round-trip', () => {
		const proj = makeTestProject();
		const xml = projectToMusicXml(proj);
		expect(xml).toContain('<score-partwise');
		expect(xml).toContain('<tremolo type="single">3</tremolo>');
		expect(xml).toContain('<step>C</step>');
		expect(xml).toContain('<octave>4</octave>');
		expect(xml).toContain('<lyric number="2">');

		const containerXml =
			'<?xml version="1.0" encoding="UTF-8"?><container><rootfiles><rootfile full-path="score.musicxml"/></rootfiles></container>';
		const mxlBytes = zipSync({
			'META-INF/container.xml': strToU8(containerXml),
			'score.musicxml': strToU8(xml),
		});

		const imported = musicXmlBytesToProject(mxlBytes, 'test.mxl');
		expect(imported.meta.title).toBe('MusicXML測試曲');
		expect(imported.global.measures).toHaveLength(2);
		expect(imported.global.measures[1]!.key).toBe(2);
		expect(imported.global.measures[1]!.time).toEqual([3, 4]);
		expect(imported.global.measures[1]!.barRight).toBe('final');
		expect(imported.parts[0]!.measures[0]!.voices[0]!.events[0]!.tremolo).toBe(3);
		expect(imported.parts[0]!.measures[0]!.voices[0]!.events[0]!.pitches[0]).toEqual({
			step: 'C',
			octave: 4,
			alter: 0,
		});
		expect(imported.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toEqual([
			{ verse: 1, text: '一', syllabic: 'single' },
			{ verse: 2, text: 'twink', syllabic: 'begin' },
		]);
		expect(imported.parts[0]!.measures[1]!.voices[0]!.events[0]!.tieStart).toBe(true);
	});

	it('容錯忽略亂碼字型屬性與 DTD 宣告', () => {
		const rawXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 1.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work><work-title>亂碼容錯</work-title></work>
  <part-list><score-part id="P1"><part-name>主旋律</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <direction><direction-type><words font-family="湵湫睯&#xFFFF; font">TestDir</words></direction-type></direction>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>16</duration><type>whole</type></note>
    </measure>
  </part>
</score-partwise>`;
		const parsed = musicXmlBytesToProject(new TextEncoder().encode(rawXml), 'garbled.xml');
		expect(parsed.parts).toHaveLength(1);
		expect(parsed.parts[0]!.measures[0]!.voices[0]!.events[0]!.pitches[0]).toEqual({
			step: 'G',
			octave: 4,
			alter: 0,
		});
	});

	it('解析真實《小星星.musicxml》(UTF-16LE 無 BOM)：第 15 小節第二組 <attributes> 轉 D 大調、速度 90，並拆解鋼琴雙 <staff>', async () => {
		const fs = await getNodeFs();
		const starUrl = new URL('../../musicnote/小星星/小星星.musicxml', import.meta.url);
		if (!fs.existsSync(starUrl)) return;
		const bytes = new Uint8Array(fs.readFileSync(starUrl));
		const parsed = musicXmlBytesToProject(bytes, '小星星.musicxml');

		expect(parsed.global.measures).toHaveLength(26);
		expect(parsed.global.measures[0]!.key).toBe(0);
		expect(parsed.global.measures[0]!.tempo?.bpm).toBe(80);
		// 第 15 小節（索引 14）必須讀到第二組 <attributes> 的 <fifths>2</fifths> 與 <per-minute>90</per-minute>
		expect(parsed.global.measures[14]!.key).toBe(2);
		expect(parsed.global.measures[14]!.tempo?.bpm).toBe(90);

		// 人聲 + 鋼琴 Staff 1 + 鋼琴 Staff 2 => 共 3 個獨立分部
		expect(parsed.parts).toHaveLength(3);
		expect(parsed.parts[0]!.name).toContain('人聲');
		expect(parsed.parts[1]!.name).toContain('鋼琴');
		expect(parsed.parts[2]!.name).toContain('鋼琴');
		// 鋼琴第 15 小節 Staff 2 第一個音為 G3 全音符
		const pianoBassM15 = parsed.parts[2]!.measures[14]!.voices[0]!.events[0]!;
		expect(pianoBassM15.pitches[0]).toEqual({ step: 'G', octave: 3, alter: 0 });
		expect(pianoBassM15.duration).toBe('1');

		// 小星星 MusicXML Round-trip
		const exportedXml = projectToMusicXml(parsed);
		const rtXml = musicXmlBytesToProject(strToU8(exportedXml), 'star-rt.musicxml');
		expect(rtXml.global.measures).toHaveLength(26);
		expect(rtXml.global.measures[14]!.key).toBe(2);
		expect(rtXml.parts).toHaveLength(3);
		expect(rtXml.parts[2]!.measures[14]!.voices[0]!.events[0]!.pitches[0]).toEqual({
			step: 'G',
			octave: 3,
			alter: 0,
		});
	});

	it('真實《繁花》專案檔（347 小節）：MusicXML 與 ABC 雙向 Round-trip 保持小節數、音高、時值與調號一致', async () => {
		const fs = await getNodeFs();
		const pipaUrl = new URL('../../musicnote/12.繁花琵琶.jianpu.json', import.meta.url);
		if (!fs.existsSync(pipaUrl)) return;
		const proj = parseJianpuProjectJson(fs.readFileSync(pipaUrl, 'utf-8'));

		const summarizeEvents = (measures: PartMeasure[]) =>
			measures
				.filter((m) => (m.multiRest ?? 0) <= 1 && (m.voices[0]?.events.length ?? 0) > 0)
				.slice(0, 12)
				.map((m) => ({
					no: m.no,
					events: m.voices[0]!.events.filter((e) => !e.grace).map((e) => ({
						type: e.type,
						duration: e.duration,
						dots: e.dots,
						pitches: e.pitches,
					})),
				}));
		const origSummary = summarizeEvents(proj.parts[0]!.measures);

		const xmlOut = projectToMusicXml(proj);
		const fromXml = musicXmlBytesToProject(strToU8(xmlOut), '12.繁花琵琶.musicxml');
		expect(fromXml.global.measures).toHaveLength(proj.global.measures.length);
		expect(fromXml.global.measures.map((m) => m.key)).toEqual(proj.global.measures.map((m) => m.key));
		expect(summarizeEvents(fromXml.parts[0]!.measures)).toEqual(origSummary);

		const abcOut = projectToFullAbc(proj);
		const fromAbc = await abcToProject(abcOut, '12.繁花琵琶.abc');
		expect(fromAbc.global.measures).toHaveLength(proj.global.measures.length);
		expect(fromAbc.global.measures.map((m) => m.key)).toEqual(proj.global.measures.map((m) => m.key));
		expect(summarizeEvents(fromAbc.parts[0]!.measures)).toEqual(origSummary);
	}, 15_000);

	it('preserves marcato, fermata (including on rests), accent, staccato, and tenuto across MusicXML round-trip', () => {
		const proj: JianpuProject = {
			format: 'jianpu-project',
			version: 1,
			meta: { title: '記號往返', composer: '', source: '', sourceApp: 'Test' },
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
											articulations: ['marcato', 'staccato'],
											ornaments: [],
											tremolo: 0,
											techniques: [],
											lyrics: [],
											grace: false,
										},
										{
											type: 'note',
											pitches: [{ step: 'D', octave: 4, alter: 0 }],
											duration: '4',
											dots: 0,
											tuplet: null,
											tieStart: false,
											slurStart: [],
											slurEnd: [],
											articulations: ['accent', 'tenuto'],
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

		const xml = projectToMusicXml(proj);
		expect(xml).toContain('<strong-accent');
		expect(xml).toContain('<fermata');

		const restored = musicXmlBytesToProject(strToU8(xml), 'marks.musicxml');
		const events = restored.parts[0]!.measures[0]!.voices[0]!.events;
		expect(events[0]!.articulations).toEqual(['marcato', 'staccato']);
		expect(events[1]!.articulations).toEqual(['accent', 'tenuto']);
		expect(events[2]!.articulations).toEqual(['fermata']);
	});
});

describe('MusicXML 連結線的開始與結束標記', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/4\nK:C\n${body}\n`);
	const tags = (note: string, tag: 'tie' | 'tied'): string =>
		(/type="stop"/.test((note.match(new RegExp(`<${tag} [^>]*>`, 'g')) ?? []).join()) ? '<' : '') +
		(/type="start"/.test((note.match(new RegExp(`<${tag} [^>]*>`, 'g')) ?? []).join()) ? '>' : '');
	/** 匯出檔中各分部每個音的標記：`<` 結束、`>` 開始；和弦的音以 `+` 相連，小節以 `|` 分隔。 */
	const marks = (xml: string): string[] =>
		[...xml.matchAll(/<part id[\s\S]*?<\/part>/g)].map(([part]) =>
			[...part.matchAll(/<measure [\s\S]*?<\/measure>/g)]
				.map(([measure]) =>
					[...measure.matchAll(/<note>[\s\S]*?<\/note>/g)]
						.map(([note]) => {
							const tie = tags(note, 'tie');
							expect(tags(note, 'tied')).toBe(tie);
							const name = (/<step>(.)/.exec(note)?.[1] ?? 'r') + tie;
							return note.includes('<chord/>') ? `+${name}` : ` ${name}`;
						})
						.join('')
						.trim(),
				)
				.join(' | '),
		);
	const ties = (project: JianpuProject): boolean[] =>
		project.parts.flatMap((part) =>
			part.measures.flatMap((m) => m.voices.flatMap((v) => v.events.map((ev) => ev.tieStart))),
		);

	it.each([
		['同一小節', 'C- C D2 |]', ['C> C< D']],
		['跨小節', 'D3 C- | C D3 |]', ['D C> | C< D']],
		['連續跨多個小節', 'C4- | C4- | C4 |]', ['C> | C<> | C<']],
		['和弦的每個音', '[CEG]4- | [CEG]4 |]', ['C>+E>+G> | C<+E<+G<']],
		['和弦中只有部分音高相同', '[CE]4- | [DE]4 |]', ['C+E> | D+E<']],
		['和弦與單音', '[CE]2- E2- | [EG]4 |]', ['C+E> E<> | E<+G']],
		['升降不同的音不相連', '[C^E]4- | [C=E]4 |]', ['C>+E | C<+E']],
		['和弦內有兩個同音高的音', '[CC]4- | [CC]4 |]', ['C>+C> | C<+C<']],
		['兩個同音高的音接到單音', '[CC]4- | C4 |]', ['C>+C | C<']],
		['中間隔著倚音', 'C4- | {d}C4 |]', ['C> | D C<']],
		['多分部', '%%score 1 2\nV:1\nV:2\n[V:1] C4- | C4 |]\n[V:2] E4 | E4 |]', ['C> | C<', 'E | E']],
		[
			'多聲部',
			'%%score (1 2)\nV:1\nV:2\n[V:1] c4- | c4 | z4 |]\n[V:2] C4 | C4- | C4 |]',
			['C> C | C< C> | r C<'],
		],
	])('%s', async (_, body, expected) => {
		const project = await load(body);
		const xml = projectToMusicXml(project);
		expect(marks(xml)).toEqual(expected);
		const back = musicXmlBytesToProject(strToU8(xml));
		expect(ties(back)).toEqual(ties(project));
		expect(marks(projectToMusicXml(back))).toEqual(expected);
	});

	it.each([
		['後面是休止', 'C2- z2 | C4 |]', ['C r | C']],
		['後面是數小節休止', 'C4- | Z2 | C4 |]', ['C | r | r | C']],
		['後面的音高不同', 'C4- | D4 |]', ['C | D']],
		['已到曲尾', 'C4- |]', ['C']],
	])('%s時不留下沒有配對的標記', async (_, body, expected) => {
		const project = await load(body);
		project.parts[0]!.measures[0]!.voices[0]!.events[0]!.tieStart = true;
		expect(marks(projectToMusicXml(project))).toEqual(expected);
	});
});

describe('MusicXML 圓滑線的編號', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/4\nK:C\n${body}\n`);
	/** 匯出檔中各分部每個音的圓滑線編號，依檔案順序列出：`(1` 開始、`1)` 結束；沒有的音為 `-`。 */
	const marks = (xml: string): string[] =>
		[...xml.matchAll(/<part id[\s\S]*?<\/part>/g)].map(([part]) =>
			[...part.matchAll(/<note>[\s\S]*?<\/note>/g)]
				.map(
					([note]) =>
						[...note.matchAll(/<slur type="(\w+)" number="(\d+)"\/>/g)]
							.map(([, type, number]) => (type === 'start' ? `(${number}` : `${number})`))
							.join('') || '-',
				)
				.join(' '),
		);
	/** 每條圓滑線的起訖音在分部中的位置。 */
	const slurs = (project: JianpuProject): string[][] =>
		project.parts.map((part) => {
			const events = part.measures.flatMap((m) => m.voices.flatMap((v) => v.events));
			return pairSlurs(part.measures)
				.map(({ start, end }) => `${events.indexOf(start)}-${events.indexOf(end)}`)
				.sort();
		});

	it.each([
		['單獨一條', '(C D E F) |]', ['(1 - - 1)']],
		['巢狀', '(C (D E) F) |]', ['(1 (2 2) 1)']],
		['同一個音開始兩條', '((C D) E F) |]', ['(1(2 2) - 1)']],
		['先後兩條重複使用編號', '(C D) (E F) |]', ['(1 1) (1 1)']],
		['跨小節並包含內層', '(C (D E) F | G A) (B c) |]', ['(1 (2 2) - - 1) (1 1)']],
		[
			'多分部',
			'%%score 1 2\nV:1\nV:2\n[V:1] (C D E F |G4) |]\n[V:2] (C D) E F | G4 |]',
			['(1 - - - 1)', '(1 1) - - -'],
		],
		[
			'同時進行的兩個聲部',
			'%%score (1 2)\nV:1\nV:2\n[V:1] (c d e f | g4) |]\n[V:2] (C D) (E F) | G4 |]',
			['(1 - - - (2 2) (2 2) 1) -'],
		],
		[
			'下方聲部結束的同一拍，上方聲部開始另一條',
			'%%score (1 2)\nV:1\nV:2\n[V:1] c d (e f) |]\n[V:2] (C D E) F |]',
			['- - (1 1) (2 - 2) -'],
		],
	])('%s', async (_, body, expected) => {
		const project = await load(body);
		const xml = projectToMusicXml(project);
		expect(marks(xml)).toEqual(expected);
		expect(slurs(musicXmlBytesToProject(strToU8(xml)))).toEqual(slurs(project));
	});

	/** 在指定的音上放圓滑線，每條以起訖音在檔案中的順序表示。 */
	const withSlurs = async (pairs: Array<[number, number]>, body = 'C D E F |]'): Promise<JianpuProject> => {
		const project = await load(body);
		const events = project.parts[0]!.measures.flatMap((m) => m.voices.flatMap((v) => v.events));
		pairs.forEach(([from, to], i) => {
			events[from]!.slurStart.push(`x${i}`);
			events[to]!.slurEnd.push(`x${i}`);
		});
		return project;
	};

	it.each<[string, Array<[number, number]>, string, string?]>([
		[
			'交錯',
			[
				[0, 2],
				[1, 3],
			],
			'(1 (2 1) 2)',
		],
		[
			'前一條結束的音同時開始後一條',
			[
				[0, 1],
				[1, 3],
			],
			'(1 1)(1 - 1)',
		],
		[
			'內層結束後編號再度使用',
			[
				[0, 3],
				[0, 1],
				[2, 3],
			],
			'(1(2 2) (2 1)2)',
		],
		[
			'倚音開始的線結束在主音，主音再開始一條',
			[
				[0, 1],
				[1, 2],
			],
			'(1 1)(1 1) - -',
			'{d}C D E F |]',
		],
		[
			'從下方聲部連到上方聲部',
			[
				[0, 1],
				[4, 3],
			],
			'(1 1) - 2) (2 - - -',
			'%%score (1 2)\nV:1\nV:2\n[V:1] c d e f |]\n[V:2] C D E F |]',
		],
	])('%s', async (_, pairs, expected, body) => {
		const project = await withSlurs(pairs, body);
		const xml = projectToMusicXml(project);
		expect(marks(xml)).toEqual([expected]);
		expect(slurs(musicXmlBytesToProject(strToU8(xml)))).toEqual(slurs(project));
	});

	it('先後很多條時編號維持在 1 到 6，只有一端的圓滑線不輸出', async () => {
		const body = `${'C D E F | '.repeat(5)}C D E F |]`;
		const project = await withSlurs(
			Array.from({ length: 10 }, (_, i): [number, number] => [i * 2, i * 2 + 3]),
			body,
		);
		const numbers = [...projectToMusicXml(project).matchAll(/<slur [^>]*number="(\d+)"/g)].map((m) =>
			Number(m[1]),
		);
		expect(numbers).toHaveLength(20);
		expect(Math.max(...numbers)).toBeLessThanOrEqual(6);

		const dangling = await withSlurs([[0, 1]]);
		dangling.parts[0]!.measures[0]!.voices[0]!.events[2]!.slurStart.push('y');
		expect(marks(projectToMusicXml(dangling))).toEqual(['(1 1) - -']);
	});

	it('同時超過六條時，多的那條兩端都不輸出', async () => {
		const project = await withSlurs(
			Array.from({ length: 7 }, (_, i): [number, number] => [i, 13 - i]),
			`${'C D E F | '.repeat(3)}C D E F |]`,
		);
		expect(marks(projectToMusicXml(project))).toEqual(['(1 (2 (3 (4 (5 (6 - - 6) 5) 4) 3) 2) 1) - -']);
	});
});

describe('MusicXML 跳房的開始與結束', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/1\nK:C\n${body}\n`);
	/** 匯出檔中各分部每小節的小節線內容，依檔案順序列出；沒有的小節為 `-`。 */
	const barlines = (xml: string): string[][] =>
		[...xml.matchAll(/<part id[\s\S]*?<\/part>/g)].map(([part]) =>
			[...part.matchAll(/<measure [\s\S]*?<\/measure>/g)].map(
				([measure]) =>
					[...measure.matchAll(/<barline location="(\w+)">([\s\S]*?)<\/barline>/g)]
						.map(([, location, content]) => {
							const items = [...content!.matchAll(/<(bar-style|ending|repeat)\b([^>]*)>([^<]*)/g)].map(
								([, tag, attrs, text]) =>
									tag === 'bar-style'
										? text!.trim()
										: [...attrs!.matchAll(/(?:type|number|direction)="([^"]*)"/g)].map((m) => m[1]).join(' '),
							);
							return `${location}: ${items.join(', ')}`;
						})
						.join(' / ') || '-',
			),
		);
	const skeleton = (project: JianpuProject): string[] =>
		project.global.measures.map((gm) => `${gm.barLeft} ${gm.barRight} ${gm.volta ?? '-'}`);

	const repeatEnd = (number: string): string => `right: light-heavy, stop ${number}, backward`;
	it.each([
		[
			'各一小節，最後在終止線結束',
			'|: C |[1 D :|[2 E |]',
			['left: forward', `left: start 1 / ${repeatEnd('1')}`, 'left: start 2 / right: light-heavy, stop 2'],
		],
		[
			'涵蓋多小節，最後一個不延伸到終止線',
			'|: C |[1 D | E :|[2 F | G |]',
			[
				'left: forward',
				'left: start 1',
				repeatEnd('1'),
				'left: start 2 / right: discontinue 2',
				'right: light-heavy',
			],
		],
		[
			'合併跳房',
			'|: C |[1,2 D :|[3 E |]',
			[
				'left: forward',
				`left: start 1,2 / ${repeatEnd('1,2')}`,
				'left: start 3 / right: light-heavy, stop 3',
			],
		],
		[
			'沒有反覆記號時在下一個跳房之前結束',
			'C |[1 D | E |[2 F |]',
			['-', 'left: start 1', 'right: stop 1', 'left: start 2 / right: light-heavy, stop 2'],
		],
		[
			'後面沒有可以結束的位置時不封口',
			'|: C |[1 D :|[2 E | F | G |',
			[
				'left: forward',
				`left: start 1 / ${repeatEnd('1')}`,
				'left: start 2 / right: discontinue 2',
				'-',
				'-',
			],
		],
		[
			'後面接另一段反覆時不延伸到那一段',
			'|: C |[1 D :|[2 E | F |: G |[1 A :|[2 B |]',
			[
				'left: forward',
				`left: start 1 / ${repeatEnd('1')}`,
				'left: start 2 / right: discontinue 2',
				'-',
				'left: forward',
				`left: start 1 / ${repeatEnd('1')}`,
				'left: start 2 / right: light-heavy, stop 2',
			],
		],
		[
			'多分部標記一致',
			'%%score 1 2\nV:1\nV:2\n[V:1] |: C |[1 D :|[2 E |]\n[V:2] |: C |[1 D :|[2 E |]',
			['left: forward', `left: start 1 / ${repeatEnd('1')}`, 'left: start 2 / right: light-heavy, stop 2'],
		],
	])('%s', async (_, body, expected) => {
		const project = await load(body);
		const xml = projectToMusicXml(project);
		expect(barlines(xml)).toEqual(project.parts.map(() => expected));
		expect(skeleton(musicXmlBytesToProject(strToU8(xml)))).toEqual(skeleton(project));
	});

	it('跳房與左反覆在同一小節時，先寫跳房再寫反覆', async () => {
		const project = await load('C | D :|');
		Object.assign(project.global.measures[1]!, { barLeft: 'repeatStart', volta: '1' });
		const xml = projectToMusicXml(project);
		expect(barlines(xml)).toEqual([['-', `left: start 1, forward / ${repeatEnd('1')}`]]);
		expect(skeleton(musicXmlBytesToProject(strToU8(xml)))).toEqual(skeleton(project));
	});
});

describe('MusicXML 跳房的編號與數小節休止', () => {
	const load = (body: string): Promise<JianpuProject> =>
		abcToProject(`X:1\nT:t\nM:4/4\nL:1/1\nK:C\n${body}\n`);
	const endings = (xml: string): string[] =>
		[...xml.matchAll(/<measure number="(\d+)"[\s\S]*?<\/measure>/g)].flatMap(([measure, no]) =>
			[...measure.matchAll(/<ending type="(\w+)" number="([^"]*)"(?:\/>|>([^<]*)<)/g)].map(
				([, type, number, text]) => `${no} ${type} "${number}"${text ? ` ${text}` : ''}`,
			),
		);

	it.each([
		['1', '1', '1', ''],
		['1,2', '1,2', '1,2', ''],
		['1-3', '1,2,3', '1,2,3', ''],
		['1.', '1', '1', ''],
		['1-2, 4', '1,2,4', '1,2,4', ''],
		['結尾', '', '結尾', ' 結尾'],
	])('%s', async (volta, number, imported, text) => {
		const project = await load('C | D :| E |]');
		project.global.measures[1]!.volta = volta;
		const xml = projectToMusicXml(project);
		expect(endings(xml)).toEqual([`2 start "${number}"${text}`, `2 stop "${number}"`]);
		const back = musicXmlBytesToProject(strToU8(xml));
		expect(back.global.measures[1]!.volta).toBe(imported);
		expect(buildPlaybackTimeline(back).measurePassOrder).toEqual(
			buildPlaybackTimeline(project).measurePassOrder,
		);
	});

	it.each([
		['不封口時在休止的最後一小節結束', '|: C |[1 D :|[2 Z4 | F |', ['3 start "2"', '6 discontinue "2"']],
		['遇到右反覆時在該小節結束', '|: C |[1 Z3 :|[2 F | G |', ['5 start "2"', '5 discontinue "2"']],
	])('%s', async (_, body, last) => {
		expect(endings(projectToMusicXml(await load(body))).slice(-2)).toEqual(last);
	});

	it('各分部休止長度不同時，結束標記仍一致', async () => {
		const project = await load(
			'%%score 1 2\nV:1\nV:2\n[V:1] |: C |[1 D :|[2 Z4 | F |\n[V:2] |: C |[1 D :|[2 E | F | G | A | B |',
		);
		const last = ['3 start "2"', '6 discontinue "2"'];
		const parts = projectToMusicXml(project).match(/<part id[\s\S]*?<\/part>/g)!;
		expect(parts.map((part) => endings(part).slice(-2))).toEqual([last, last]);
	});

	it('各分部的休止前後交錯時，結束標記不落在任何休止中間', async () => {
		const project = await load(
			'%%score 1 2\nV:1\nV:2\n[V:1] C |[1 Z3 | D | E | F |\n[V:2] C |[1 D | Z4 | E |',
		);
		expect(endings(projectToMusicXml(project)).slice(0, 2)).toEqual(['2 start "1"', '6 discontinue "1"']);
	});
});
