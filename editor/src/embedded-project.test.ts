import { zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
	extractEmbeddedProjectFromSvg,
	extractProjectsFromZipBytes,
	injectProjectMetadataIntoSvg,
	parseEmbeddedProjectFromSvg,
	sliceProjectForParts,
} from './embedded-project';
import {
	extractEmbeddedProjectFromPdfBytesWithMupdf,
	parseEncorePdfBytesWithMupdf,
} from './encore-pdf-mupdf';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { compareProjectSkeletons, mergeIncomingPartsIntoProject } from './multipart';
import { buildExportPayload } from './score-export';
import { exportBundleWithMupdf } from './export-mupdf';
import { importScoreBytes } from './score-import';
import type { JianpuProject } from './types';

function makeMultiPartTestProject(): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: {
			title: '雙向測試曲',
			subtitle: '副標題',
			composer: '測試編曲',
			source: 'test.enc',
			sourceApp: 'Encore',
		},
		global: {
			measures: [
				{
					no: 1,
					time: [4, 4],
					key: 2,
					tempo: { beat: 'quarter', bpm: 108 },
					barLeft: 'normal',
					barRight: 'normal',
					volta: null,
					section: '一 引子',
				},
				{
					no: 2,
					time: [4, 4],
					key: 2,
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
				id: 'bangdi',
				name: '梆笛',
				octaveBase: 'C5',
				octaveShift: 1,
				showInScore: true,
				showLyricsInScore: true,
				jianpuKey: [{ from: 1, mode: 'fixed', key: 0 }],
				measures: [
					{
						no: 1,
						multiRest: null,
						manualBreak: true,
						measureNoOffset: { dx: 3, dy: -2 },
						voices: [
							{
								events: [
									{
										type: 'note',
										pitches: [{ step: 'F', octave: 5, alter: 1 }],
										duration: '4',
										dots: 1,
										tuplet: null,
										tieStart: false,
										slurStart: [],
										slurEnd: [],
										articulations: ['accent'],
										ornaments: ['trill'],
										tremolo: 0,
										techniques: [],
										lyrics: [{ verse: 1, text: '春', syllabic: 'single', offset: { dx: 0, dy: 4 } }],
										grace: false,
									},
								],
							},
						],
						dynamics: [{ at: 0, text: 'f' }],
						texts: [],
					},
					{
						no: 2,
						multiRest: null,
						voices: [{ events: [] }],
						dynamics: [],
						texts: [],
					},
				],
			},
			{
				id: 'pipa',
				name: '琵琶',
				octaveBase: 'C4',
				octaveShift: 0,
				showInScore: false,
				showLyricsInScore: false,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					{
						no: 1,
						multiRest: 2,
						voices: [{ events: [] }],
						dynamics: [],
						texts: [],
					},
					{
						no: 2,
						multiRest: null,
						voices: [{ events: [] }],
						dynamics: [],
						texts: [],
					},
				],
			},
			{
				id: 'erhu',
				name: '二胡',
				octaveBase: 'C4',
				octaveShift: 0,
				showInScore: true,
				showLyricsInScore: true,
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
										tremolo: 3,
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
						voices: [{ events: [] }],
						dynamics: [],
						texts: [],
					},
				],
			},
		],
		texts: [
			{
				anchor: 'measure',
				part: 'bangdi',
				measure: 1,
				at: 0,
				dy: -16,
				text: '花舌',
				class: 'inserted',
				size: null,
			},
			{
				anchor: 'measure',
				part: 'pipa',
				measure: 1,
				at: 0,
				dy: -16,
				text: '輪指',
				class: 'inserted',
				size: null,
			},
			{ anchor: 'page', page: 1, x: 0.15, y: 0.92, text: '排練版', class: 'inserted', size: 10 },
		],
		styles: { note: { size: 14, color: '#111111', bold: true, italic: false } },
		layout: { paper: 'A4', orientation: 'landscape', lineBreakMode: 'fixed', barsPerLine: 2 },
	};
}

describe('embedded-project round-trip', () => {
	it('slices project WYSIWYG by part indices and keeps matching anchored texts only', () => {
		const proj = makeMultiPartTestProject();
		const sliced = sliceProjectForParts(proj, [0]);
		expect(sliced.parts.map((p) => p.id)).toEqual(['bangdi']);
		expect(sliced.texts.map((t) => t.text)).toEqual(['花舌', '排練版']);
		expect(sliced.parts[0]!.octaveBase).toBe('C5');
		expect(sliced.parts[0]!.jianpuKey).toEqual([{ from: 1, mode: 'fixed', key: 0 }]);
	});

	it('injects and extracts SVG metadata cleanly without duplicating on re-injection', () => {
		const proj = makeMultiPartTestProject();
		const rawJson = JSON.stringify(sliceProjectForParts(proj, [0]));
		const baseSvg =
			'<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect x="0" y="0" width="10" height="10"/></svg>';

		const once = injectProjectMetadataIntoSvg(baseSvg, rawJson);
		const twice = injectProjectMetadataIntoSvg(once, rawJson);
		expect(twice.match(/<jianpu:project\b/g)?.length).toBe(1);

		const extracted = parseEmbeddedProjectFromSvg(twice, 'part.svg');
		expect(extracted).toEqual(sliceProjectForParts(proj, [0]));

		expect(extractEmbeddedProjectFromSvg(baseSvg)).toBeNull();
		expect(() => parseEmbeddedProjectFromSvg(baseSvg, 'external.svg')).toThrow('未包含本專案可編輯曲譜資料');
	});

	it('round-trips PDF, normal SVG, and outline SVG with full lossless fidelity', () => {
		const proj = makeMultiPartTestProject();

		// 1. 單分部 PDF（含 F#5 原譜音高、fixed 1=C、C5、歌詞與文字微調）
		const pdfPayload = buildExportPayload(proj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'current',
			includeStaff: false,
			embedProject: true,
		});
		const pdfRes = exportBundleWithMupdf(pdfPayload);
		expect(pdfRes.mime).toBe('application/pdf');
		const restoredPdf = parseEncorePdfBytesWithMupdf(pdfRes.data, pdfRes.filename);
		expect(restoredPdf).toEqual(sliceProjectForParts(proj, [0]));

		// 2. 單分部外框 SVG（svgOutline: true，無任何 <text> 節點仍可 100% 還原）
		const outlinePayload = buildExportPayload(proj, 0, {
			format: 'svg',
			dpi: 300,
			svgOutline: true,
			scope: 'current',
			includeStaff: false,
			embedProject: true,
		});
		const outlineRes = exportBundleWithMupdf(outlinePayload);
		expect(outlineRes.mime).toBe('image/svg+xml');
		const outlineText = new TextDecoder().decode(outlineRes.data);
		expect(outlineText).not.toContain('<text');
		expect(parseEmbeddedProjectFromSvg(outlineText, outlineRes.filename)).toEqual(
			sliceProjectForParts(proj, [0]),
		);

		// 3. 合併總譜 SVG（僅含 showInScore !== false 的 bangdi 與 erhu，排除隱藏的 pipa）
		const scoreSvgPayload = buildExportPayload(proj, 0, {
			format: 'svg',
			dpi: 300,
			svgOutline: false,
			scope: 'score',
			includeStaff: false,
			embedProject: true,
		});
		const scoreSvgRes = exportBundleWithMupdf(scoreSvgPayload);
		const scoreRestored = parseEmbeddedProjectFromSvg(
			new TextDecoder().decode(scoreSvgRes.data),
			scoreSvgRes.filename,
		);
		expect(scoreRestored.parts.map((p) => p.id)).toEqual(['bangdi', 'erhu']);
		expect(scoreRestored.texts.map((t) => t.text)).toEqual(['花舌', '排練版']);
	});

	it('respects embedProject=false opt-out for both PDF and SVG', () => {
		const proj = makeMultiPartTestProject();
		const pdfNoEmbed = exportBundleWithMupdf(
			buildExportPayload(proj, 0, {
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				scope: 'current',
				includeStaff: false,
				embedProject: false,
			}),
		);
		expect(extractEmbeddedProjectFromPdfBytesWithMupdf(pdfNoEmbed.data)).toBeNull();

		const svgNoEmbed = exportBundleWithMupdf(
			buildExportPayload(proj, 0, {
				format: 'svg',
				dpi: 300,
				svgOutline: false,
				scope: 'current',
				includeStaff: false,
				embedProject: false,
			}),
		);
		expect(extractEmbeddedProjectFromSvg(new TextDecoder().decode(svgNoEmbed.data))).toBeNull();
	});

	it('reconstructs full multi-part project from scope=all PDF ZIP and deduplicates multi-page SVG ZIP', async () => {
		const proj = makeMultiPartTestProject();

		// scope=all 匯出 3 個分部各自一份 PDF 打包成 ZIP
		const allPdfBundle = exportBundleWithMupdf(
			buildExportPayload(proj, 0, {
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				scope: 'all',
				includeStaff: false,
				embedProject: true,
			}),
		);
		expect(allPdfBundle.mime).toBe('application/zip');

		const restoredAll = await extractProjectsFromZipBytes(
			allPdfBundle.data,
			async (bytes) => extractEmbeddedProjectFromPdfBytesWithMupdf(bytes),
			allPdfBundle.filename,
		);
		expect(restoredAll.skipped).toEqual([]);
		expect(restoredAll.project.parts.map((p) => p.id)).toEqual(['bangdi', 'pipa', 'erhu']);
		expect(restoredAll.project.texts.map((t) => t.text).sort()).toEqual(['排練版', '花舌', '輪指']);

		// 模擬多頁 SVG 打包（兩頁同一分部去重 + 一個無內嵌資料外部 SVG 被略過並警示）
		const partSvg = new TextDecoder().decode(
			exportBundleWithMupdf(
				buildExportPayload(proj, 0, {
					format: 'svg',
					dpi: 300,
					svgOutline: false,
					scope: 'current',
					includeStaff: false,
					embedProject: true,
				}),
			).data,
		);
		const multiPageZip = zipSync({
			'bangdi_p01.svg': new TextEncoder().encode(partSvg),
			'bangdi_p02.svg': new TextEncoder().encode(partSvg),
			'external.svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
		});
		const deduped = await extractProjectsFromZipBytes(
			multiPageZip,
			async (bytes) => extractEmbeddedProjectFromPdfBytesWithMupdf(bytes),
			'multi.zip',
		);
		expect(deduped.project.parts).toHaveLength(1);
		expect(deduped.skipped).toHaveLength(1);
		expect(deduped.skipped[0]!.filename).toBe('external.svg');

		const emptyZip = zipSync({
			'external.svg': new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
		});
		await expect(
			extractProjectsFromZipBytes(
				emptyZip,
				async (bytes) => extractEmbeddedProjectFromPdfBytesWithMupdf(bytes),
				'empty.zip',
			),
		).rejects.toThrow('找不到可還原的本專案 PDF 或 SVG 資料');
	});

	it('可逆 PDF / SVG / ZIP 透過「匯入分部」合併至衝突識別碼專案時同步搬移與重映射小節錨定文字', async () => {
		const sourceProj = makeMultiPartTestProject();
		const makeConflictBase = (): JianpuProject => {
			const base = sliceProjectForParts(sourceProj, [0]);
			base.parts[0]!.name = '原梆笛';
			base.texts = [
				{
					anchor: 'measure',
					part: 'bangdi',
					measure: 1,
					at: 0,
					dy: -16,
					text: '原分部標記',
					class: 'inserted',
					size: null,
				},
				{ anchor: 'page', page: 1, x: 0.15, y: 0.92, text: '排練版', class: 'inserted', size: 10 },
			];
			return base;
		};

		// 1. 單分部可逆 PDF（bangdi 與目標衝突，攜帶「花舌」與頁面文字「排練版」）
		const partPdf = exportBundleWithMupdf(
			buildExportPayload(sourceProj, 0, {
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				scope: 'current',
				includeStaff: false,
				embedProject: true,
			}),
		);
		const parsedPdf = await importScoreBytes(partPdf.filename, partPdf.data, {
			parsePdfBytes: async (b, fn) => parseEncorePdfBytesWithMupdf(b, fn),
		});
		const baseAfterPdf = makeConflictBase();
		expect(compareProjectSkeletons(baseAfterPdf, parsedPdf!.project).matches).toBe(true);
		const addedPdf = mergeIncomingPartsIntoProject(baseAfterPdf, parsedPdf!.project);
		expect(addedPdf).toEqual([1]);
		const remappedPdfId = baseAfterPdf.parts[1]!.id;
		expect(remappedPdfId).not.toBe('bangdi');
		expect(baseAfterPdf.texts.filter((t) => t.anchor === 'page')).toHaveLength(1);
		expect(baseAfterPdf.texts.filter((t) => t.text === '花舌')).toMatchObject([
			{ anchor: 'measure', part: remappedPdfId, measure: 1, text: '花舌' },
		]);
		expect(renderPartPagesSvg(baseAfterPdf, 1)[0]!).toContain('花舌');
		expect(renderPartPagesSvg(baseAfterPdf, 0)[0]!).not.toContain('花舌');
		expect(renderScorePagesSvg(baseAfterPdf)[0]!).toContain('花舌');

		// 2. 單分部可逆外框 SVG
		const partSvg = exportBundleWithMupdf(
			buildExportPayload(sourceProj, 0, {
				format: 'svg',
				dpi: 300,
				svgOutline: true,
				scope: 'current',
				includeStaff: false,
				embedProject: true,
			}),
		);
		const parsedSvg = await importScoreBytes(partSvg.filename, partSvg.data);
		const baseAfterSvg = makeConflictBase();
		const addedSvg = mergeIncomingPartsIntoProject(baseAfterSvg, parsedSvg!.project);
		expect(addedSvg).toEqual([1]);
		expect(baseAfterSvg.texts.filter((t) => t.text === '花舌')).toMatchObject([
			{ anchor: 'measure', part: baseAfterSvg.parts[1]!.id, text: '花舌' },
		]);
		expect(baseAfterSvg.texts.filter((t) => t.anchor === 'page')).toHaveLength(1);

		// 3. 多分部可逆 ZIP（scope=all）併入衝突基地
		const allZip = exportBundleWithMupdf(
			buildExportPayload(sourceProj, 0, {
				format: 'pdf',
				dpi: 300,
				svgOutline: false,
				scope: 'all',
				includeStaff: false,
				embedProject: true,
			}),
		);
		const parsedZip = await importScoreBytes(allZip.filename, allZip.data, {
			parseEmbeddedPdfBytes: async (b) => extractEmbeddedProjectFromPdfBytesWithMupdf(b),
		});
		const baseAfterZip = makeConflictBase();
		const addedZip = mergeIncomingPartsIntoProject(baseAfterZip, parsedZip!.project);
		expect(addedZip).toEqual([1, 2, 3]);
		expect(baseAfterZip.texts.filter((t) => t.text === '花舌')).toMatchObject([
			{ anchor: 'measure', part: baseAfterZip.parts[1]!.id, text: '花舌' },
		]);
		expect(baseAfterZip.texts.filter((t) => t.text === '輪指')).toMatchObject([
			{ anchor: 'measure', part: 'pipa', text: '輪指' },
		]);
		expect(baseAfterZip.texts.filter((t) => t.anchor === 'page')).toHaveLength(1);
	});
});
