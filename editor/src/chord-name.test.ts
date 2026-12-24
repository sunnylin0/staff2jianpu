import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import {
	formatChordName,
	joinChordNames,
	normalizeChordName,
	parseChordName,
	splitChordNames,
} from './chord-name';
import { deleteSelectionCommand, moveMarkCommand, setEventChordNameCommand } from './editor';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import type { JianpuProject } from './types';

/** `|1 - 2 - | 3 4 5 - | 6 - 7 - |`，和弦依序為 D、G、Am、D、E、C。 */
const EXAMPLE = 'X:1\nT:和弦\nM:4/4\nL:1/4\nK:C\n"D"C2 "G"D2 | "Am"E F "D"G2 | "E"A2 "C"B2 |]';

const example = (): Promise<JianpuProject> => abcToProject(EXAMPLE);
const names = (project: JianpuProject): Array<Array<string | undefined>> =>
	project.parts[0]!.measures.map((m) => m.voices[0]!.events.map((ev) => ev.chordName));

interface Placed {
	x: number;
	y: number;
	text: string;
}
const chordTexts = (svg: string): Placed[] =>
	[...svg.matchAll(/data-select-type="chordName"[^>]*><text x="([^"]+)" y="([^"]+)"[^>]*>([^<]*)</g)].map(
		(m) => ({ x: Number(m[1]), y: Number(m[2]), text: m[3]!.replaceAll('\u00a0', ' ') }),
	);
const digitX = (svg: string, digit: string): number =>
	Number(new RegExp(`<text x="([^"]+)" y="[^"]+" text-anchor="middle"[^>]*>${digit}</text>`).exec(svg)![1]);

const EXPECTED = [
	['D', 'G'],
	['Am', undefined, 'D'],
	['E', 'C'],
];

describe('和弦名稱', () => {
	it('左緣對齊音符左側，整行同一高度', async () => {
		const project = await example();
		for (const svg of [renderPartPagesSvg(project, 0)[0]!, renderScorePagesSvg(project)[0]!]) {
			const placed = chordTexts(svg);
			expect(placed.map((p) => p.text)).toEqual(['D', 'G', 'Am', 'D', 'E', 'C']);
			['1', '2', '3', '5', '6', '7'].forEach((digit, i) => {
				expect(placed[i]!.x).toBeCloseTo(digitX(svg, digit) - 12.5 * 0.25, 0);
			});
			expect(new Set(placed.map((p) => p.y)).size).toBe(1);
			const baseline = Number(/data-baseline-y="([^"]+)"/.exec(svg)![1]);
			expect(placed[0]!.y).toBeLessThan(baseline - 12.5);
		}
	});

	it('名稱再長也不影響音符前後的空白與換行', async () => {
		const project = await example();
		const plain = await example();
		plain.parts[0]!.measures.forEach((m) => m.voices[0]!.events.forEach((ev) => delete ev.chordName));
		project.parts[0]!.measures.forEach((m) =>
			m.voices[0]!.events.forEach((ev) => (ev.chordName = 'C#m7b5/G#   F#maj7')),
		);
		for (const lineBreakMode of ['auto', 'fixed'] as const) {
			const xs = [project, plain].map((p) => {
				p.layout = { ...p.layout, lineBreakMode, barsPerLine: 2 };
				const svg = renderPartPagesSvg(p, 0).join('');
				return ['1', '2', '3', '4', '5', '6', '7'].map((digit) => digitX(svg, digit));
			});
			expect(xs[0]).toEqual(xs[1]);
		}
	});

	it('長音中途換和弦：多個空白原樣保留，並可匯出再匯入', async () => {
		const project = await example();
		const ev = project.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		const target = {
			kind: 'pitch',
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		} as const;
		setEventChordNameCommand(project, target, ' Am7           Bb/D   N.C. ');
		expect(ev.chordName).toBe('Am7           Bb/D   N.C.');
		const svg = renderPartPagesSvg(project, 0)[0]!;
		expect(chordTexts(svg)[0]!.text).toBe('Am7           B♭/D   N.C.');
		// SVG 會合併一般空白，必須以不換行空白輸出
		expect(svg).toContain('Am7' + '\u00a0'.repeat(11) + 'B♭/D');

		const expected = names(project);
		expect(names(await abcToProject(projectToFullAbc(project)))).toEqual(expected);
		const xml = projectToMusicXml(project);
		expect(names(musicXmlBytesToProject(new TextEncoder().encode(xml)))).toEqual(expected);
		// 其他軟體看到的是三個和弦，後兩個有時間差
		const first = xml.slice(0, xml.indexOf('<note>'));
		expect(first.match(/<harmony>/g)).toHaveLength(3);
		expect(first.match(/<offset>/g)).toHaveLength(2);
	});

	it('來源在同一音符上有多個和弦名稱時全部保留', () => {
		expect(joinChordNames(['Am', 'D'])).toBe('Am        D');
		expect(joinChordNames(['Am   ', 'D'])).toBe('Am   D');
		expect(splitChordNames('Am   D/F# G')).toEqual(['Am   ', 'D/F# G']);
	});

	it('名稱超出小節線時，後面小節的跳房線往上讓開', async () => {
		const project = await example();
		project.parts[0]!.measures.forEach((m) => m.voices[0]!.events.forEach((ev) => delete ev.chordName));
		project.parts[0]!.measures[0]!.voices[0]!.events[1]!.chordName = `G${' '.repeat(60)}C`;
		project.global.measures[1]!.volta = '1';
		const svg = renderPartPagesSvg(project, 0)[0]!;
		const voltaY = Number(/<path d="M \S+ \S+ V (\S+) H/.exec(svg)![1]);
		expect(voltaY).toBeLessThan(chordTexts(svg)[0]!.y - 8);
	});

	it('位移只移動和弦名稱本身', async () => {
		const project = await example();
		const before = renderPartPagesSvg(project, 0)[0]!;
		const sel = { kind: 'chordName', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 0 } as const;
		expect(moveMarkCommand(project, sel, { dx: 12, dy: -5 })).toBe(true);
		const after = renderPartPagesSvg(project, 0)[0]!;
		const [a, b] = [chordTexts(before), chordTexts(after)];
		expect(b[0]!.x - a[0]!.x).toBeCloseTo(12, 5);
		expect(b[0]!.y - a[0]!.y).toBeCloseTo(-5, 5);
		expect(b.slice(1)).toEqual(a.slice(1));
		expect(digitX(after, '1')).toBe(digitX(before, '1'));
		// 清除名稱時一併清除位移
		setEventChordNameCommand(project, { ...sel, kind: 'pitch', pitchIdx: 0 }, '');
		expect('chordNameOffset' in project.parts[0]!.measures[0]!.voices[0]!.events[0]!).toBe(false);
	});

	it('有指法、延長記號、跳房與轉調時依序往上排列', async () => {
		const project = await example();
		const events = project.parts[0]!.measures[1]!.voices[0]!.events;
		events[0]!.techniques = ['輪指'];
		events[1]!.articulations = ['fermata'];
		project.global.measures[1]!.volta = '1';
		project.global.measures.slice(1).forEach((m) => (m.key = 2));
		const svg = renderPartPagesSvg(project, 0)[0]!;
		const yOf = (text: string): number => Number(new RegExp(`y="([^"]+)"[^>]*>${text}<`).exec(svg)![1]);
		const chordY = chordTexts(svg)[0]!.y;
		const voltaY = Number(/<path d="M \S+ \S+ V (\S+) H/.exec(svg)![1]);
		expect(chordY).toBeLessThan(yOf('輪指') - 8);
		expect(voltaY).toBeLessThan(chordY - 8);
		expect(yOf('1 = D')).toBeLessThan(voltaY);
	});

	it('圓滑線跨行時，和弦名稱與調號仍留在自己那一行', async () => {
		const project = await example();
		const measures = project.parts[0]!.measures;
		measures[0]!.voices[0]!.events[1]!.slurStart = ['s1'];
		measures[2]!.voices[0]!.events[1]!.slurEnd = ['s1'];
		project.global.measures.slice(1).forEach((m) => (m.key = 2));
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 1 };
		const svg = renderPartPagesSvg(project, 0)[0]!;
		const baselines = [...svg.matchAll(/data-baseline-y="([^"]+)"/g)].map((m) => Number(m[1]));
		const placed = chordTexts(svg);
		[0, 2, 4].forEach((first, line) => {
			expect(baselines[line]! - placed[first]!.y).toBeLessThan(30);
		});
		const keyY = Number(/y="([^"]+)"[^>]*>1 = D</.exec(svg)![1]);
		expect(baselines[1]! - keyY).toBeLessThan(45);
	});

	it('沒有和弦名稱時不影響版面', async () => {
		const project = await example();
		const plain = await abcToProject(EXAMPLE.replace(/"[^"]*"/g, ''));
		project.parts[0]!.measures.forEach((m) => m.voices[0]!.events.forEach((ev) => delete ev.chordName));
		expect(renderPartPagesSvg(project, 0)).toEqual(renderPartPagesSvg(plain, 0));
	});

	it('ABC 與 MusicXML 匯出後再匯入，和弦名稱不變', async () => {
		const project = await example();
		expect(names(project)).toEqual([[...EXPECTED[0]!], [...EXPECTED[1]!], [...EXPECTED[2]!]]);
		const special = ['F#m7', 'Bb/D', 'N.C.', 'Cadd9', 'Gm(maj7)', 'E&'];
		const events = project.parts[0]!.measures.flatMap((m) => m.voices[0]!.events);
		events.filter((ev) => ev.chordName).forEach((ev, i) => (ev.chordName = special[i]));
		const expected = names(project);
		expect(names(await abcToProject(projectToFullAbc(project)))).toEqual(expected);
		const xml = new TextEncoder().encode(projectToMusicXml(project));
		expect(names(musicXmlBytesToProject(xml))).toEqual(expected);
	});

	it('MusicXML 只有性質代碼時換成常用寫法，休止符也可標示', () => {
		const xml = `<score-partwise><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
			<harmony><root><root-step>B</root-step><root-alter>-1</root-alter></root><kind>minor-seventh</kind><bass><bass-step>F</bass-step></bass></harmony><note><rest/><duration>1</duration><type>quarter</type></note>
			<harmony><root><root-step>C</root-step></root><kind>major</kind></harmony><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>`;
		expect(names(musicXmlBytesToProject(new TextEncoder().encode(xml)))).toEqual([['Bbm7/F', 'C']]);
	});

	it('ABC 指定位置的註記不當成和弦名稱', async () => {
		expect(names(await abcToProject('X:1\nM:2/4\nL:1/4\nK:C\n"^慢"C "_x""Am"D |]'))).toEqual([
			[undefined, 'Am'],
		]);
	});

	it('可設定、修改、清除與刪除', async () => {
		const project = await example();
		const target = { partIdx: 0, measureNo: 2, voiceIdx: 0, eventIdx: 1 };
		const ev = project.parts[0]!.measures[1]!.voices[0]!.events[1]!;
		const set = (value: string): boolean =>
			setEventChordNameCommand(project, { kind: 'pitch', pitchIdx: 0, ...target }, value);
		expect(set(' B♭7 ')).toBe(true);
		expect(ev.chordName).toBe('Bb7');
		expect(set('Bb7')).toBe(false);
		expect(set('')).toBe(true);
		expect('chordName' in ev).toBe(false);
		set('Dm');
		expect(deleteSelectionCommand(project, { kind: 'chordName', ...target })).toBe(true);
		expect(ev.chordName).toBeUndefined();
		expect(ev.pitches).toHaveLength(1);
	});

	it('正規化與顯示升降記號', () => {
		expect(normalizeChordName('  F♯m  ')).toBe('F#m');
		expect(normalizeChordName('  ')).toBeNull();
		expect(formatChordName('Bbm7b5/Eb')).toBe('B♭m7♭5/E♭');
		expect(formatChordName('F#dim')).toBe('F♯dim');
		expect(parseChordName('N.C.')).toBeNull();
	});
});
