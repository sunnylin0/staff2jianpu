import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { staffNames, type GlyphItem } from './encore-pdf';
import { mergeIncomingPartsIntoProject } from './multipart';
import { musicXmlBytesToProject } from './musicxml';
import type { JianpuProject } from './types';

const note = (step: string, octave: number, staff: number, lyric = ''): string =>
	`<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>4</duration><voice>${staff}</voice><type>whole</type><staff>${staff}</staff>${lyric && `<lyric><text>${lyric}</text></lyric>`}</note>`;

/** 每個樂器一小節；`clefs` 的數量即譜表行數，音高刻意與譜號相反。 */
function xmlProject(instruments: Array<{ name: string; clefs: string[] }>): JianpuProject {
	const list = instruments.map(
		({ name }, i) => `<score-part id="P${i + 1}"><part-name>${name}</part-name></score-part>`,
	);
	const body = instruments.map(({ clefs }, i) => {
		const signs = clefs.map((sign, k) => `<clef number="${k + 1}"><sign>${sign}</sign></clef>`);
		const rows = clefs.map((_, k) => note('C', k === 0 ? 3 : 5, k + 1, `詞${k + 1}`));
		return `<part id="P${i + 1}"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>${clefs.length}</staves>${signs.join('')}</attributes>${rows.join('<backup><duration>4</duration></backup>')}</measure></part>`;
	});
	const xml = `<score-partwise><part-list>${list.join('')}</part-list>${body.join('')}</score-partwise>`;
	return musicXmlBytesToProject(new TextEncoder().encode(xml));
}
const groupsOf = (p: JianpuProject): Array<string | undefined> => p.parts.map((part) => part.grandStaffId);
const PIANO = { name: '鋼琴', clefs: ['G', 'F'] };

describe('匯入兩行譜表時自動成組', () => {
	it('MusicXML 的兩行譜表成為一組，各自保留譜號、音符與歌詞', () => {
		const project = xmlProject([{ name: '笛', clefs: ['G'] }, PIANO, PIANO]);
		expect(groupsOf(project)).toEqual([undefined, 'grand-1', 'grand-1', 'grand-2', 'grand-2']);
		expect(project.parts.map((p) => p.notation)).toEqual([undefined, 'staff', 'staff', 'staff', 'staff']);
		expect(project.parts.slice(1, 3).map((p) => p.clef)).toEqual(['treble', 'bass']);
		const events = project.parts.slice(1, 3).map((p) => p.measures[0]!.voices[0]!.events[0]!);
		expect(events.map((e) => [e.pitches[0]!.octave, e.lyrics[0]!.text])).toEqual([
			[3, '詞1'],
			[5, '詞2'],
		]);
	});

	it('來源沒有譜號時依音高判斷並保存', () => {
		expect(xmlProject([{ name: '鋼琴', clefs: ['', ''] }]).parts.map((p) => p.clef)).toEqual([
			'bass',
			'treble',
		]);
	});

	it.each([
		['兩個獨立樂器', [PIANO, PIANO].map(({ name }) => ({ name, clefs: ['G'] }))],
		['三行譜表', [{ name: '管風琴', clefs: ['G', 'F', 'F'] }]],
		['吉他加六線譜', [{ name: '吉他', clefs: ['G', 'TAB'] }]],
	])('MusicXML 的%s不成組', (_, instruments) => {
		const project = xmlProject(instruments);
		expect(groupsOf(project).every((id) => id === undefined)).toBe(true);
		expect(project.parts.every((p) => p.notation === undefined)).toBe(true);
	});

	it.each([
		['{1 2} 3', ['grand-1', 'grand-1', undefined]],
		['1 {2 3}', [undefined, 'grand-1', 'grand-1']],
		['{(1 2) 3}', ['grand-1', 'grand-1']],
		['{1 2 3}', [undefined, undefined, undefined]],
		['[1 2] 3', [undefined, undefined, undefined]],
		['1 2 3', [undefined, undefined, undefined]],
	])('ABC 只在大括號剛好涵蓋兩行時成組：%%%%score %s', async (score, expected) => {
		const project = await abcToProject(
			`X:1\n%%score ${score}\nM:4/4\nL:1/4\nK:C\nV:1\nCDEF|\nV:2 clef=bass\nC,D,E,F,|\nV:3\nCDEF|]`,
		);
		expect(groupsOf(project)).toEqual(expected);
	});

	it('併入既有專案時，分組識別碼不與既有分組衝突', () => {
		const target = xmlProject([PIANO]);
		mergeIncomingPartsIntoProject(target, xmlProject([PIANO, PIANO]));
		const ids = groupsOf(target);
		expect(ids.every((id, i) => id !== undefined && id === ids[i - (i % 2)])).toBe(true);
		expect(new Set(ids).size).toBe(3);
	});

	it('Encore PDF 的大括號連接兩個不同名稱的樂器時不成組', () => {
		type Staves = Parameters<typeof staffNames>[1];
		const staves = [100, 160].map((B) => ({ B, x0: 80 })) as unknown as Staves;
		const glyph = (ch: string, c: number, y: number, font: string): GlyphItem =>
			({ ch, c, x: 40, y, font, size: 10, bbox: [40, y - 10, 50, y] }) as unknown as GlyphItem;
		const brace = [glyph('ß', 0xdf, 85, 'Anastasia'), glyph('Í', 0xcd, 150, 'Anastasia')];
		const name = (ch: string, y: number): GlyphItem => glyph(ch, ch.codePointAt(0)!, y, 'Song');
		expect(staffNames([...brace, name('琴', 124)], staves)).toEqual({
			names: ['琴（上）', '琴（下）'],
			grandStaves: [0],
		});
		expect(staffNames([...brace, name('笛', 94), name('簫', 154)], staves)).toEqual({
			names: ['笛', '簫'],
			grandStaves: [],
		});
		expect(staffNames([name('笛', 94), name('簫', 154)], staves).grandStaves).toEqual([]);
	});
});
