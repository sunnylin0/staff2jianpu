import { describe, expect, it } from 'vitest';
import { buildExportPayload, parseDownloadFilename } from './export';
import type { JianpuProject } from './types';

function makeMultiPartProject(): JianpuProject {
	const mkNote = (step: 'C' | 'D' | 'E' | 'G') => ({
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
		lyrics: [{ verse: 1, text: '春', syllabic: 'single' as const }],
		grace: false,
	});
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '繁花', composer: '盧亮輝', source: 'sample.pdf', sourceApp: 'Encore' },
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
				name: '梆笛',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					{
						no: 1,
						multiRest: null,
						voices: [{ events: [mkNote('C'), mkNote('D'), mkNote('E'), mkNote('G')] }],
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
						voices: [{ events: [mkNote('G'), mkNote('E')] }], // 刻意缺拍，驗證輸出不含拍數紅底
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

describe('buildExportPayload', () => {
	it('builds clean print SVGs for current part without selection or beat-error highlights', () => {
		const proj = makeMultiPartProject();
		const payload = buildExportPayload(proj, 1, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'current',
			includeStaff: false,
		});
		expect(payload.format).toBe('pdf');
		expect(payload.archiveName).toBe('繁花');
		expect(payload.items).toHaveLength(1);
		expect(payload.items[0]!.name).toBe('琵琶');
		const svg = payload.items[0]!.svgs[0]!;
		expect(svg).toContain('琵琶簡譜');
		expect(svg).not.toContain('is-selected');
		expect(svg).not.toContain('rgba(220, 38, 38');
	});

	it('collects all parts and optional staff SVGs when scope=all and includeStaff=true', () => {
		const proj = makeMultiPartProject();
		const payload = buildExportPayload(
			proj,
			0,
			{
				format: 'svg',
				dpi: 600,
				svgOutline: true,
				scope: 'all',
				includeStaff: true,
			},
			(idx) => [`<svg><text>staff-${idx}</text></svg>`],
		);
		expect(payload.svgOutline).toBe(true);
		expect(payload.dpi).toBe(600);
		expect(payload.items.map((i) => i.name)).toEqual(['梆笛', '琵琶']);
		expect(payload.items[0]!.staffSvgs).toEqual(['<svg><text>staff-0</text></svg>']);
		expect(payload.items[1]!.staffSvgs).toEqual(['<svg><text>staff-1</text></svg>']);
	});

	it('collects combined aligned score SVG when scope=score', () => {
		const proj = makeMultiPartProject();
		proj.layout.paper = 'A3';
		proj.layout.orientation = 'landscape';
		const payload = buildExportPayload(proj, 0, {
			format: 'pdf',
			dpi: 300,
			svgOutline: false,
			scope: 'score',
			includeStaff: false,
		});
		expect(payload.items).toHaveLength(1);
		expect(payload.items[0]!.name).toContain('總譜');
		const svg = payload.items[0]!.svgs[0]!;
		expect(svg).toContain('梆笛');
		expect(svg).toContain('琵琶');
		expect(svg).toContain('viewBox="0 0 1191 842"');
	});

	it('parses UTF-8 and ASCII filenames from Content-Disposition', () => {
		expect(
			parseDownloadFilename(
				'attachment; filename="____.pdf"; filename*=UTF-8\'\'%E7%B9%81%E8%8A%B1.pdf',
				'fallback.pdf',
			),
		).toBe('繁花.pdf');
		expect(parseDownloadFilename('attachment; filename="score.zip"', 'fallback.zip')).toBe('score.zip');
		expect(parseDownloadFilename(null, 'fallback.png')).toBe('fallback.png');
	});
});
