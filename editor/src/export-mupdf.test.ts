import { unzipSync } from 'fflate';
import mupdf from 'mupdf';
import { describe, expect, it } from 'vitest';
import { parseEncorePdfBytesWithMupdf } from './encore-pdf-mupdf';
import { buildExportPayload } from './score-export';
import { exportBundleWithMupdf } from './export-mupdf';
import { compareProjectSkeletons, mergeIncomingPartsIntoProject } from './multipart';
import { parseJianpuProjectJson } from './score-import';
import type { JianpuProject } from './types';

function makeSampleProject(): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '繁花測試', composer: '盧亮輝', source: 'sample.enc', sourceApp: 'Encore' },
		global: {
			measures: [
				{
					no: 1,
					time: [4, 4],
					key: 2,
					tempo: { beat: 'quarter', bpm: 96 },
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
					{
						no: 1,
						multiRest: null,
						voices: [
							{
								events: [
									{
										type: 'note',
										pitches: [{ step: 'D', octave: 4, alter: 1 }],
										duration: '4',
										dots: 0,
										tuplet: null,
										tieStart: false,
										slurStart: [],
										slurEnd: [],
										articulations: ['accent'],
										ornaments: [],
										tremolo: 0,
										techniques: [],
										lyrics: [{ verse: 1, text: '春', syllabic: 'single' }],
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
										ornaments: [],
										tremolo: 0,
										techniques: [],
										lyrics: [{ verse: 1, text: '花', syllabic: 'single' }],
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
			{
				id: 'p2',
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
										pitches: [{ step: 'A', octave: 4, alter: 0 }],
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
}

describe('exportBundleWithMupdf', () => {
	it('exports subset-font PDF from rendered jianpu SVG with CJK text and vector natural fallback', () => {
		const proj = makeSampleProject();
		const payload = buildExportPayload(proj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'current',
			includeStaff: false,
		});
		const res = exportBundleWithMupdf(payload);
		expect(res.mime).toBe('application/pdf');
		expect(res.filename).toBe('梆笛.pdf');
		expect(new TextDecoder().decode(res.data.slice(0, 5))).toBe('%PDF-');
		expect(res.data.byteLength).toBeLessThan(120 * 1024);

		const doc = mupdf.Document.openDocument(res.data, 'application/pdf');
		expect(doc.countPages()).toBe(1);
		const page = doc.loadPage(0);
		const text = page.toStructuredText('').asText();
		expect(text).toContain('繁花測試');
		expect(text).toContain('梆笛簡譜');
		expect(text).toContain('春');
		page.destroy();
		doc.destroy();
	});

	it('exports 150/300/600 dpi PNG and white-background JPG rasters with expected dimensions', () => {
		const proj = makeSampleProject();
		for (const [dpi, expectedW] of [
			[150, 1240],
			[300, 2480],
			[600, 4959],
		] as const) {
			const pngRes = exportBundleWithMupdf(
				buildExportPayload(proj, 0, {
					format: 'png',
					dpi,
					svgOutline: false,
					scope: 'current',
					includeStaff: false,
				}),
			);
			expect(pngRes.mime).toBe('image/png');
			expect(Array.from(pngRes.data.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
			const pngImg = new mupdf.Image(pngRes.data);
			expect(Math.abs(pngImg.getWidth() - expectedW)).toBeLessThanOrEqual(2);
			pngImg.destroy();

			const jpgRes = exportBundleWithMupdf(
				buildExportPayload(proj, 0, {
					format: 'jpg',
					dpi,
					svgOutline: false,
					scope: 'current',
					includeStaff: false,
				}),
			);
			expect(jpgRes.mime).toBe('image/jpeg');
			expect(Array.from(jpgRes.data.slice(0, 2))).toEqual([0xff, 0xd8]);
			const jpgImg = new mupdf.Image(jpgRes.data);
			expect(Math.abs(jpgImg.getWidth() - expectedW)).toBeLessThanOrEqual(2);
			const jpgPix = jpgImg.toPixmap();
			const jpgPixels = jpgPix.getPixels();
			expect([jpgPixels[0], jpgPixels[1], jpgPixels[2]]).toEqual([255, 255, 255]);
			jpgPix.destroy();
			jpgImg.destroy();
		}
	}, 20_000);

	it('renders compound paths, elliptical arcs, inline styles, and rgba opacity', () => {
		const svgComplex = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="200" height="200">
<rect x="0" y="0" width="200" height="200" style="fill:rgba(220,38,38,0.12);stroke:none" />
<path d="M 10 10 L 40 10 L 40 40 Z M 60 60 A 20 20 0 0 1 100 60" style="fill:none;stroke:#111;stroke-width:1.2" />
</svg>`;
		const res = exportBundleWithMupdf({
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			archiveName: 'complex',
			items: [{ name: 'complex', svgs: [svgComplex] }],
		});
		const doc = mupdf.Document.openDocument(res.data, 'application/pdf');
		expect(doc.countPages()).toBe(1);
		const pix = doc.loadPage(0).toPixmap(mupdf.Matrix.identity, mupdf.ColorSpace.DeviceRGB, false);
		const pixels = pix.getPixels();
		const off = 5 * pix.getStride() + 5 * pix.getNumberOfComponents();
		expect(pixels[off]!).toBeGreaterThan(240);
		expect(pixels[off + 1]!).toBeLessThan(240);
		pix.destroy();
		doc.destroy();
	});

	it('rejects empty items, empty svgs, invalid format/dpi, and malformed SVG', () => {
		expect(() =>
			exportBundleWithMupdf({
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				archiveName: 'empty',
				items: [],
			}),
		).toThrow();
		expect(() =>
			exportBundleWithMupdf({
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				archiveName: 'empty-pages',
				items: [{ name: 'p1', svgs: [] }],
			}),
		).toThrow();
		expect(() =>
			exportBundleWithMupdf({
				format: 'webp' as 'pdf',
				dpi: 300,
				svgOutline: false,
				archiveName: 'bad-fmt',
				items: [{ name: 'p1', svgs: ['<svg viewBox="0 0 10 10"></svg>'] }],
			}),
		).toThrow();
		expect(() =>
			exportBundleWithMupdf({
				format: 'png',
				dpi: 96 as 300,
				svgOutline: false,
				archiveName: 'bad-dpi',
				items: [{ name: 'p1', svgs: ['<svg viewBox="0 0 10 10"></svg>'] }],
			}),
		).toThrow();
		expect(() =>
			exportBundleWithMupdf({
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				archiveName: 'bad-svg',
				items: [{ name: 'p1', svgs: ['<!DOCTYPE svg><not-svg></not-svg>'] }],
			}),
		).toThrow();
	});

	it('exports outlined SVG (no <text> elements) and plain SVG zip for scope=all', () => {
		const proj = makeSampleProject();
		const outlinedPayload = buildExportPayload(proj, 0, {
			format: 'svg',
			dpi: 300,
			svgOutline: true,
			scope: 'current',
			includeStaff: false,
		});
		const outlinedRes = exportBundleWithMupdf(outlinedPayload);
		expect(outlinedRes.mime).toBe('image/svg+xml');
		const svgText = new TextDecoder().decode(outlinedRes.data);
		expect(svgText).toContain('<path');
		expect(svgText).not.toContain('<text');

		const zipPayload = buildExportPayload(proj, 0, {
			format: 'svg',
			dpi: 300,
			svgOutline: false,
			scope: 'all',
			includeStaff: false,
		});
		const zipRes = exportBundleWithMupdf(zipPayload);
		expect(zipRes.mime).toBe('application/zip');
		expect(zipRes.filename).toBe('繁花測試.zip');
		const files = unzipSync(zipRes.data);
		expect(Object.keys(files).sort()).toEqual(['梆笛.svg', '琵琶.svg']);
	});

	it('embeds and subsets optional open-source Kai font (Iansui) when provided', async () => {
		// @ts-expect-error Vitest 在 Node 環境讀取 public/fonts 測試字型子集化
		const fs = (await import('node:fs')) as {
			existsSync(p: string): boolean;
			readFileSync(p: string): Uint8Array;
		};
		const fontPath = 'editor/public/fonts/Iansui-Regular.ttf';
		if (!fs.existsSync(fontPath)) return;
		const kaiBytes = fs.readFileSync(fontPath);
		const proj = makeSampleProject();
		const payload = buildExportPayload(proj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'current',
			includeStaff: false,
		});
		const res = exportBundleWithMupdf(payload, { kai: kaiBytes });
		expect(res.data.byteLength).toBeLessThan(180 * 1024);
		const doc = mupdf.Document.openDocument(res.data, 'application/pdf');
		const text = doc.loadPage(0).toStructuredText('').asText();
		expect(text).toContain('繁花測試');
		doc.destroy();
	});

	it('exports A3 landscape score PDF and merges 繁花 multi-instrument parts into 347-measure PDF with subset font', async () => {
		const a3Proj = makeSampleProject();
		a3Proj.layout.paper = 'A3';
		a3Proj.layout.orientation = 'landscape';
		const a3Payload = buildExportPayload(a3Proj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'score',
			includeStaff: false,
		});
		const a3Res = exportBundleWithMupdf(a3Payload);
		const a3Doc = mupdf.Document.openDocument(a3Res.data, 'application/pdf');
		const bounds = a3Doc.loadPage(0).getBounds();
		expect(Math.round(bounds[2] - bounds[0])).toBe(1191);
		expect(Math.round(bounds[3] - bounds[1])).toBe(842);
		a3Doc.destroy();

		// @ts-expect-error Vitest 在 Node 環境讀取 musicnote/ 與字型測試檔
		const fs = (await import('node:fs')) as {
			existsSync(p: string | URL): boolean;
			readFileSync(p: string | URL): Uint8Array;
			readFileSync(p: string | URL, enc: 'utf-8'): string;
		};
		const pipaJsonUrl = new URL('../../musicnote/12.繁花琵琶.jianpu.json', import.meta.url);
		const bangdiPdfUrl = new URL('../../musicnote/01.繁花梆笛.pdf', import.meta.url);
		const qudiPdfUrl = new URL('../../musicnote/02.繁花曲笛.pdf', import.meta.url);
		const erhuPdfUrl = new URL('../../musicnote/17.繁花二胡.pdf', import.meta.url);
		const kaiUrl = new URL('../public/fonts/Iansui-Regular.ttf', import.meta.url);
		if (!fs.existsSync(pipaJsonUrl) || !fs.existsSync(bangdiPdfUrl)) return;

		const baseProj = parseJianpuProjectJson(fs.readFileSync(pipaJsonUrl, 'utf-8'));
		baseProj.parts[0]!.name = '琵琶';
		for (const [label, url] of [
			['梆笛', bangdiPdfUrl],
			['曲笛', qudiPdfUrl],
			['二胡', erhuPdfUrl],
		] as const) {
			if (!fs.existsSync(url)) continue;
			const incProj = parseEncorePdfBytesWithMupdf(fs.readFileSync(url), `${label}.pdf`);
			incProj.parts[0]!.name = label;
			expect(compareProjectSkeletons(baseProj, incProj).matches).toBe(true);
			mergeIncomingPartsIntoProject(baseProj, incProj);
		}
		expect(baseProj.global.measures).toHaveLength(347);
		expect(baseProj.parts.length).toBeGreaterThanOrEqual(4);

		const kaiBytes = fs.existsSync(kaiUrl) ? fs.readFileSync(kaiUrl) : undefined;
		const fullPayload = buildExportPayload(baseProj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'score',
			includeStaff: false,
		});
		const fullPdf = exportBundleWithMupdf(fullPayload, kaiBytes ? { kai: kaiBytes } : undefined);
		const fullDoc = mupdf.Document.openDocument(fullPdf.data, 'application/pdf');
		expect(fullDoc.countPages()).toBeGreaterThan(10);
		const firstPageText = fullDoc.loadPage(0).toStructuredText('').asText();
		expect(firstPageText).toContain('琵琶');
		expect(firstPageText).toContain('梆笛');
		expect(firstPageText).toContain('總譜');
		fullDoc.destroy();
	}, 15_000);
});
