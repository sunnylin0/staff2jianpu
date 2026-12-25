import { describe, expect, it } from 'vitest';
import { projectToFullAbc, projectToAbc } from './abc';
import { abcToProject } from './abc-import';
import { setPartNotationCommand } from './editor';
import { findStaves, type GlyphItem } from './encore-pdf';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import { parseJianpuProjectJson } from './score-import';
import type { JianpuProject } from './types';

const note = (step: string, octave: number, staff = 1): string =>
	`<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>4</duration><voice>${staff}</voice><type>whole</type><staff>${staff}</staff></note>`;
const clef = (sign: string, line: number, num = 1): string =>
	`<clef number="${num}"><sign>${sign}</sign><line>${line}</line></clef>`;

function xmlOf(parts: string[][]): string {
	const list = parts.map(
		(_, i) => `<score-part id="P${i + 1}"><part-name>分部${i + 1}</part-name></score-part>`,
	);
	const body = parts.map(
		(ms, i) =>
			`<part id="P${i + 1}">${ms.map((m, k) => `<measure number="${k + 1}">${m}</measure>`).join('')}</part>`,
	);
	return `<score-partwise version="3.1"><part-list>${list.join('')}</part-list>${body.join('')}</score-partwise>`;
}
const attrs = (inner: string): string =>
	`<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>${inner}</attributes>`;

const musicXmlToProject = (xml: string): JianpuProject =>
	musicXmlBytesToProject(new TextEncoder().encode(xml));
const clefsOf = (p: JianpuProject): Array<string | undefined> => p.parts.map((part) => part.clef);
const reopen = (p: JianpuProject): JianpuProject => parseJianpuProjectJson(JSON.stringify(p));
const pitchesOf = (p: JianpuProject): unknown =>
	p.parts.map((part) => part.measures.map((m) => m.voices.map((v) => v.events.map((e) => e.pitches))));

/** 音高刻意與譜號相反：靠音高或八度基準猜測時一定會錯。 */
const TRICKY_XML = xmlOf([
	[attrs(clef('G', 2)) + note('C', 2)],
	[attrs(clef('C', 3)) + note('C', 6)],
	[attrs(clef('F', 4)) + note('C', 6)],
]);

describe('譜號匯入與匯出', () => {
	it('MusicXML 的三種譜號存入專案檔，存檔重開再匯出仍一致', () => {
		const first = musicXmlToProject(TRICKY_XML);
		expect(clefsOf(first)).toEqual(['treble', 'alto', 'bass']);
		const exported = projectToMusicXml(reopen(first));
		expect(exported).toContain('<sign>C</sign><line>3</line>');
		const again = musicXmlToProject(exported);
		expect(clefsOf(again)).toEqual(['treble', 'alto', 'bass']);
		expect(pitchesOf(again)).toEqual(pitchesOf(first));
	});

	it('ABC 的三種譜號存入專案檔，存檔重開再匯出仍一致', async () => {
		const src = musicXmlToProject(TRICKY_XML);
		const first = await abcToProject(projectToFullAbc(src));
		expect(clefsOf(first)).toEqual(['treble', 'alto', 'bass']);
		expect(pitchesOf(first)).toEqual(pitchesOf(src));
		const again = await abcToProject(projectToFullAbc(reopen(first)));
		expect(clefsOf(again)).toEqual(['treble', 'alto', 'bass']);
		expect(projectToAbc(first, 1).abc).toContain('clef=alto');
	});

	it('多行譜表各自保存譜號，中途換譜號以最先出現的為準', () => {
		const project = musicXmlToProject(
			xmlOf([
				[
					attrs(`<staves>2</staves>${clef('G', 2, 1)}${clef('F', 4, 2)}`) +
						note('C', 5) +
						'<backup><duration>4</duration></backup>' +
						note('C', 3, 2),
					`<attributes>${clef('G', 2, 2)}</attributes>` + note('C', 5),
				],
			]),
		);
		expect(clefsOf(project)).toEqual(['treble', 'bass']);
	});

	it('來源沒有譜號、或是打擊譜號時不保存，匯出時依音高判斷', async () => {
		for (const extra of ['', clef('percussion', 2)]) {
			const project = musicXmlToProject(
				xmlOf([[attrs(extra) + note('C', 2)], [attrs(extra) + note('C', 5)]]),
			);
			expect(clefsOf(project)).toEqual([undefined, undefined]);
			expect(projectToMusicXml(project).match(/<sign>.<\/sign>/g)).toEqual([
				'<sign>F</sign>',
				'<sign>G</sign>',
			]);
		}
		const perc = await abcToProject('X:1\nM:4/4\nL:1/4\nK:C clef=perc\nCDEF|]');
		expect(perc.parts[0]!.clef).toBeUndefined();
	});

	it('ABC 的次中音與移八度譜號歸為三種譜號之一', async () => {
		for (const [name, expected] of [
			['tenor', 'alto'],
			['treble-8', 'treble'],
			['bass', 'bass'],
		] as const) {
			const project = await abcToProject(`X:1\nM:4/4\nL:1/4\nK:C clef=${name}\nCDEF|]`);
			expect(project.parts[0]!.clef, name).toBe(expected);
		}
	});

	it('匯出的譜號不受簡譜八度基準影響', () => {
		const project = musicXmlToProject(TRICKY_XML);
		project.parts[0]!.octaveBase = 'C3';
		project.parts[2]!.octaveBase = 'C5';
		expect(projectToMusicXml(project).match(/<sign>.<\/sign>/g)).toEqual([
			'<sign>G</sign>',
			'<sign>C</sign>',
			'<sign>F</sign>',
		]);
	});

	it('匯入後仍以簡譜顯示，切換成五線譜時沿用來源的譜號', () => {
		const project = musicXmlToProject(TRICKY_XML);
		expect(project.parts.every((p) => p.notation === undefined)).toBe(true);
		setPartNotationCommand(project, 2, { notation: 'staff' });
		expect(project.parts[2]).toMatchObject({ notation: 'staff', clef: 'bass' });
	});

	it('Encore PDF 辨識高音、中音、低音譜號，找不到譜號時不猜', () => {
		const glyph = (c: number, x: number, y: number): GlyphItem =>
			({ c, ch: String.fromCodePoint(c), x, y, font: 'Anastasia', size: 20 }) as unknown as GlyphItem;
		const glyphs = [0x26, 0x42, 0x3f, 0].flatMap((c, row) => {
			const y = 100 + row * 100;
			const lines = [40, 60, 80].map((x) => glyph(0x3d, x, y));
			return c ? [...lines, glyph(c, 42, y)] : lines;
		});
		expect(findStaves(glyphs).map((s) => s.clef)).toEqual(['treble', 'alto', 'bass', undefined]);
	});
});
