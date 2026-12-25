import { describe, expect, it } from 'vitest';
import {
	UnsupportedScoreError,
	normalizeMusicCode,
	parseEncorePdfExtractToProject,
	type PdfDocumentExtract,
	type PdfDrawingExtract,
	type PdfPageExtract,
} from './encore-pdf';
import { extractPdfDocumentWithMupdf, parseEncorePdfBytesWithMupdf } from './encore-pdf-mupdf';

interface NodeFsSubset {
	existsSync(path: string | URL): boolean;
	readFileSync(path: string | URL): Uint8Array;
	readFileSync(path: string | URL, enc: 'utf8'): string;
}

async function getNodeFs(): Promise<NodeFsSubset> {
	// @ts-expect-error Vitest 在 Node 環境讀取 musicnote/ 測試譜，專案未依賴 @types/node
	return (await import('node:fs')) as NodeFsSubset;
}

describe('encore-pdf unit helpers', () => {
	it('normalizes Print-to-PDF U+F0xx private-use codes via MacRoman and leaves normal codes unchanged', () => {
		expect(normalizeMusicCode(0xf03d)).toBe(0x3d);
		expect(normalizeMusicCode(0xf0cf)).toBe(0x153); // 0xCF MacRoman -> œ (U+0153, HEAD_DOWN)
		expect(normalizeMusicCode(0xf0f6)).toBe(0x2c6); // 0xF6 MacRoman -> ˆ (U+02C6, HEAD_UP)
		expect(normalizeMusicCode(0xf0fa)).toBe(0x2d9); // 0xFA MacRoman -> ˙ (U+02D9, HEAD_HALF)
		expect(normalizeMusicCode(0x153)).toBe(0x153);
	});

	it('throws UnsupportedScoreError for empty, scanned-image, Finale, or non-Encore PDF extracts', () => {
		const emptyDoc: PdfDocumentExtract = { creator: '', pages: [] };
		expect(() => parseEncorePdfExtractToProject(emptyDoc)).toThrow(UnsupportedScoreError);

		const scannedDoc: PdfDocumentExtract = {
			creator: '',
			pages: [{ width: 595, height: 842, hasImages: true, chars: [], drawings: [] }],
		};
		expect(() => parseEncorePdfExtractToProject(scannedDoc)).toThrow('掃描／圖片檔');

		const finaleDoc: PdfDocumentExtract = {
			creator: 'Finale 27',
			pages: [
				{
					width: 595,
					height: 842,
					hasImages: false,
					chars: [
						{
							c: 'A',
							x: 50,
							y: 50,
							font: 'Maestro',
							size: 20,
							bbox: [50, 40, 60, 50],
							lineId: 1,
						},
					],
					drawings: [],
				},
			],
		};
		expect(() => parseEncorePdfExtractToProject(finaleDoc)).toThrow('Finale');
	});
});

describe('parseEncorePdfBytesWithMupdf integration', () => {
	it('parses single-part Encore PDFs (繁花五分部) cleanly with 347 measures and matches 12.繁花琵琶.jianpu.json', async () => {
		const fs = await getNodeFs();
		const refJsonPath = new URL('../../musicnote/12.繁花琵琶.jianpu.json', import.meta.url);
		const pipaPdfPath = new URL('../../musicnote/12.繁花琵琶.pdf', import.meta.url);
		if (!fs.existsSync(pipaPdfPath) || !fs.existsSync(refJsonPath)) return;

		const refProj = JSON.parse(fs.readFileSync(refJsonPath, 'utf8')) as {
			meta: { title: string; composer: string };
			global: {
				measures: Array<{
					no: number;
					time: [number, number];
					key: number;
					barLeft: string;
					barRight: string;
					volta: string | null;
				}>;
			};
			parts: Array<{
				name: string;
				measures: Array<{
					no: number;
					multiRest: number | null;
					sysBreak?: boolean;
					voices: Array<{
						events: Array<{
							type: string;
							pitches: unknown[];
							duration: string;
							dots: number;
							tremolo: number;
							grace: boolean;
						}>;
					}>;
				}>;
			}>;
		};
		const parsed = parseEncorePdfBytesWithMupdf(fs.readFileSync(pipaPdfPath), '12.繁花琵琶.pdf');
		expect(parsed.format).toBe('jianpu-project');
		expect(parsed.meta.title).toBe(refProj.meta.title);
		expect(parsed.meta.composer).toBe(refProj.meta.composer);
		expect(parsed.global.measures).toHaveLength(347);
		expect(parsed.parts).toHaveLength(1);
		expect(parsed.parts[0]!.name).toBe('琵琶');
		expect(parsed.parts[0]!.measures).toHaveLength(347);

		// 逐小節比對骨架（time/key/barlines/volta）與全部音符（音高/時值/附點/輪指/倚音/換行）
		expect(
			parsed.global.measures.map(({ no, time, key, barLeft, barRight, volta }) => ({
				no,
				time,
				key,
				barLeft,
				barRight,
				volta,
			})),
		).toEqual(
			refProj.global.measures.map(({ no, time, key, barLeft, barRight, volta }) => ({
				no,
				time,
				key,
				barLeft,
				barRight,
				volta,
			})),
		);
		expect(parsed.global.measures[5]!.section).toBe('(一) 桃花開');
		expect(parsed.global.measures[326]!.section).toBe('(六) 茉莉花');

		const summarizePart = (measures: (typeof refProj.parts)[0]['measures']) =>
			measures.map((m) => ({
				no: m.no,
				multiRest: m.multiRest,
				sysBreak: m.sysBreak,
				events: m.voices[0]!.events.map((e) => ({
					type: e.type,
					pitches: e.pitches,
					duration: e.duration,
					dots: e.dots,
					tremolo: e.tremolo,
					grace: e.grace,
				})),
			}));
		expect(summarizePart(parsed.parts[0]!.measures)).toEqual(summarizePart(refProj.parts[0]!.measures));

		const m338 = parsed.parts[0]!.measures.find((m) => m.no === 338)!;
		expect(m338.voices[0]!.events[0]!.slurStart).toHaveLength(1);
		expect(m338.voices[0]!.events[1]!.slurEnd).toEqual(m338.voices[0]!.events[0]!.slurStart);

		for (const [fname, partName] of [
			['01.繁花梆笛.pdf', '梆笛'],
			['02.繁花曲笛.pdf', '曲笛'],
			['03.繁花新笛.pdf', '新笛'],
			['17.繁花二胡.pdf', '二胡'],
		] as const) {
			const url = new URL(`../../musicnote/${fname}`, import.meta.url);
			if (!fs.existsSync(url)) continue;
			const proj = parseEncorePdfBytesWithMupdf(fs.readFileSync(url), fname);
			expect(proj.meta.title).toBe('繁花');
			expect(proj.meta.composer).toBe('盧亮輝編曲');
			expect(proj.global.measures).toHaveLength(347);
			expect(proj.parts[0]!.name).toBe(partName);
			expect(proj.parts[0]!.measures).toHaveLength(347);
			if (fname === '01.繁花梆笛.pdf') {
				const m187 = proj.parts[0]!.measures.find((m) => m.no === 187)!;
				expect(m187.voices[0]!.events[0]!.ornaments).toEqual(['trill']);
			}
		}
	}, 15_000);

	it('parses multi-staff Print-to-PDF Encore score (小星星.pdf) with bass clef, key change, and lyrics', async () => {
		const fs = await getNodeFs();
		const starPdfPath = new URL('../../musicnote/小星星/小星星.pdf', import.meta.url);
		if (!fs.existsSync(starPdfPath)) return;

		const proj = parseEncorePdfBytesWithMupdf(fs.readFileSync(starPdfPath), '小星星.pdf');
		expect(proj.meta.title).toBe('小星星');
		expect(proj.meta.composer).toBe('民謠');
		expect(proj.global.measures).toHaveLength(26);
		expect(proj.parts.map((p) => p.name)).toEqual(['人聲', '鋼琴（上）', '鋼琴（下）']);
		expect(proj.parts.map((p) => [p.grandStaffId, p.notation])).toEqual([
			[undefined, undefined],
			['grand-1', 'staff'],
			['grand-1', 'staff'],
		]);
		expect(proj.parts.map((p) => p.clef)).toEqual(['treble', 'treble', 'bass']);
		expect(proj.global.measures[0]!.key).toBe(0);
		expect(proj.global.measures[14]!.key).toBe(2);
		expect(proj.global.measures[0]!.tempo).toEqual({ beat: 'quarter', bpm: 80 });
		// 驗證人聲歌詞與鋼琴低音譜號音高
		const vocalM1 = proj.parts[0]!.measures[0]!;
		expect(vocalM1.voices[0]!.events.map((e) => e.lyrics[0]?.text)).toEqual(['一', '閃', '一', '閃']);
		const vocalM13 = proj.parts[0]!.measures[12]!;
		expect(vocalM13.voices[0]!.events.map((e) => e.lyrics[0]?.text)).toEqual(['a', 'b', 'c', 'd', 'e', 'f']);
		const bassM1 = proj.parts[2]!.measures[0]!;
		expect(bassM1.voices[0]!.events[0]!.pitches[0]!.octave).toBe(3);
	});
});

describe('Encore PDF 的跳房括弧', () => {
	/** 琵琶譜第 4 頁有第 126 小節的第 1 個、第 127 小節的第 2 個跳房；改動括弧後列出讀到的跳房。 */
	const voltasAfter = async (
		change: (page: PdfPageExtract, first: PdfDrawingExtract, second: PdfDrawingExtract) => void,
	): Promise<string[] | null> => {
		const fs = await getNodeFs();
		const url = new URL('../../musicnote/12.繁花琵琶.pdf', import.meta.url);
		if (!fs.existsSync(url)) return null;
		const doc = extractPdfDocumentWithMupdf(fs.readFileSync(url));
		const page = doc.pages[3]!;
		const [first, second] = page.drawings.filter((d) => ['ll', 'lll'].includes(d.kind) && d.width > 0.3);
		change(page, first!, second!);
		return parseEncorePdfExtractToProject(doc)
			.global.measures.filter((gm) => gm.volta && gm.no < 200)
			.map((gm) => `${gm.no}:${gm.volta}`);
	};
	const expectVoltas = (actual: string[] | null, expected: string[]): void => {
		if (actual) expect(actual).toEqual(expected);
	};
	const removeLabels = (page: PdfPageExtract, bracket: PdfDrawingExtract): void => {
		page.chars = page.chars.filter(
			(ch) => !/\d/.test(ch.c) || Math.abs(ch.y - bracket.rect[3]) >= 6 || ch.x < 195 || ch.x > 447,
		);
	};

	it('涵蓋多小節時只記在開始的小節', async () => {
		const actual = await voltasAfter((_, first, second) => {
			first.rect[0] = 55;
			second.rect[2] = 560;
		});
		expectVoltas(actual, ['125:1', '127:2']);
	});

	it('讀不到編號時，依括弧而不是依小節補上編號', async () => {
		const actual = await voltasAfter((page, first) => {
			first.rect[0] = 55;
			removeLabels(page, first);
		});
		expectVoltas(actual, ['125:1', '127:2']);
	});

	it('跨到下一行時不會多算一個', async () => {
		const actual = await voltasAfter((page, _, second) => {
			second.rect[2] = 560;
			const [, top, , bottom] = second.rect;
			page.drawings.push({ ...second, kind: 'll', rect: [50, top + 67, 180, bottom + 67] });
		});
		expectVoltas(actual, ['126:1', '127:2']);
	});
});

describe('《繁花》頁面文字的位置', () => {
	it.each(['01.繁花梆笛', '02.繁花曲笛', '03.繁花新笛', '12.繁花琵琶', '17.繁花二胡'])(
		'%s 的段落標題在第 6 小節，開頭速度為 132',
		async (name) => {
			const fs = await getNodeFs();
			const path = new URL(`../../musicnote/${name}.pdf`, import.meta.url);
			if (!fs.existsSync(path)) return;
			const project = parseEncorePdfBytesWithMupdf(new Uint8Array(fs.readFileSync(path)), `${name}.pdf`);
			const { measures } = project.global;
			expect(measures[0]!.tempo?.bpm).toBe(132);
			const where = [
				...measures.filter((m) => m.section?.includes('桃花開')).map((m) => m.no),
				...project.parts[0]!.measures.filter((m) => m.texts.some((t) => t.text.includes('桃花開'))).map(
					(m) => m.no,
				),
			];
			expect([...new Set(where)]).toEqual([6]);
		},
		20_000,
	);
});
