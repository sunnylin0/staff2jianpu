import { describe, expect, it } from 'vitest';
import { injectProjectMetadataIntoSvg } from './embedded-project';
import { projectToMidiBytes } from './midi';
import {
	detectScoreFileKind,
	fetchBackendProject,
	importScoreBytes,
	isBackendProjectsPayload,
	parseJianpuProjectJson,
} from './score-import';
import type { JianpuProject } from './types';

function makeMinimalValidProject(): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: {
			title: '測試樂曲',
			composer: '',
			source: 'test.enc',
			sourceApp: 'Encore',
		},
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
				name: '主旋律',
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
										duration: '1',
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

describe('detectScoreFileKind', () => {
	it('recognizes .enc, .pdf, .svg, .zip, .json, .abc, .musicxml/.xml/.mxl, and .mid/.midi case-insensitively', () => {
		expect(detectScoreFileKind('song.enc')).toBe('enc');
		expect(detectScoreFileKind('SONG.ENC')).toBe('enc');
		expect(detectScoreFileKind('score.pdf')).toBe('pdf');
		expect(detectScoreFileKind('SCORE.PDF')).toBe('pdf');
		expect(detectScoreFileKind('score.svg')).toBe('svg');
		expect(detectScoreFileKind('SCORE.SVG')).toBe('svg');
		expect(detectScoreFileKind('export.zip')).toBe('zip');
		expect(detectScoreFileKind('EXPORT.ZIP')).toBe('zip');
		expect(detectScoreFileKind('score.jianpu.json')).toBe('json');
		expect(detectScoreFileKind('score.JSON')).toBe('json');
		expect(detectScoreFileKind('tune.abc')).toBe('abc');
		expect(detectScoreFileKind('TUNE.ABC')).toBe('abc');
		expect(detectScoreFileKind('star.musicxml')).toBe('musicxml');
		expect(detectScoreFileKind('star.XML')).toBe('musicxml');
		expect(detectScoreFileKind('star.MXL')).toBe('musicxml');
		expect(detectScoreFileKind('star.mid')).toBe('midi');
		expect(detectScoreFileKind('STAR.MIDI')).toBe('midi');
		expect(detectScoreFileKind('notes.txt')).toBeNull();
		expect(detectScoreFileKind('')).toBeNull();
	});
});

describe('parseJianpuProjectJson & fetchBackendProject', () => {
	it('parses valid jianpu-project JSON and fills optional top-level containers', () => {
		const rawObj = {
			...makeMinimalValidProject(),
			texts: undefined,
			styles: undefined,
			layout: undefined,
		};
		const project = parseJianpuProjectJson(JSON.stringify(rawObj));
		expect(project.format).toBe('jianpu-project');
		expect(project.meta.title).toBe('測試樂曲');
		expect(project.texts).toEqual([]);
		expect(project.styles).toEqual({});
		expect(project.layout.lineBreakMode).toBe('source');
	});

	it('preserves existing styles, layout, and texts without overwriting 0 values', () => {
		const base: Record<string, unknown> = {
			...makeMinimalValidProject(),
			styles: { note: { size: 14 } },
			layout: {
				paper: 'A4',
				orientation: 'portrait',
				lineBreakMode: 'fixed',
				barsPerLine: 4,
				lineGap: 0,
			},
			texts: [{ anchor: 'page', page: 1, x: 50, y: 80, text: '附註' }],
		};
		const project = parseJianpuProjectJson(JSON.stringify(base));
		expect(project.layout.lineBreakMode).toBe('fixed');
		expect(project.layout.lineGap).toBe(0);
		expect(project.texts).toHaveLength(1);
		expect(project.styles['note']).toEqual({ size: 14 });
	});

	it('rejects malformed JSON, wrong format, unsupported version, or missing parts', () => {
		expect(() => parseJianpuProjectJson('{bad')).toThrow('JSON 解析失敗');
		expect(() => parseJianpuProjectJson('[]')).toThrow('根節點必須為 JSON 物件');
		expect(() =>
			parseJianpuProjectJson(JSON.stringify({ ...makeMinimalValidProject(), format: 'other' })),
		).toThrow('不支援的 JSON 格式');
		expect(() =>
			parseJianpuProjectJson(JSON.stringify({ ...makeMinimalValidProject(), version: 2 })),
		).toThrow('不支援的專案版本');
		expect(() => parseJianpuProjectJson(JSON.stringify({ ...makeMinimalValidProject(), parts: [] }))).toThrow(
			'parts 必須為非空陣列',
		);
	});

	it('validates /api/project payloads through parseJianpuProjectJson and rejects invalid HTTP or JSON responses', async () => {
		const validJson = JSON.stringify(makeMinimalValidProject());
		const okFetch = async () => new Response(validJson, { status: 200 });
		const loaded = await fetchBackendProject('demo.jianpu.json', okFetch as typeof fetch);
		expect(loaded.meta.title).toBe('測試樂曲');

		const invalidPayloadFetch = async () => new Response('{"format":"other"}', { status: 200 });
		await expect(fetchBackendProject('bad.json', invalidPayloadFetch as typeof fetch)).rejects.toThrow(
			'不支援的 JSON 格式',
		);

		const notFoundFetch = async () => new Response('Not found', { status: 404 });
		await expect(fetchBackendProject('missing.json', notFoundFetch as typeof fetch)).rejects.toThrow(
			'開啟失敗（HTTP 404）',
		);
	});
});

describe('isBackendProjectsPayload', () => {
	it('accepts valid backend project list and rejects invalid shapes', () => {
		expect(
			isBackendProjectsPayload({
				projects: [{ name: 'a.jianpu.json', path: 'musicnote/a.jianpu.json', title: '測試' }],
			}),
		).toBe(true);
		expect(isBackendProjectsPayload({ projects: [] })).toBe(true);
		expect(isBackendProjectsPayload(null)).toBe(false);
		expect(isBackendProjectsPayload({})).toBe(false);
		expect(isBackendProjectsPayload({ projects: [{ name: 'a' }] })).toBe(false);
	});
});

describe('importScoreBytes unified dispatcher', () => {
	it('imports JSON, embedded SVG, PDF via injected parser, and MIDI with cancel/override prompt seam', async () => {
		const proj = makeMinimalValidProject();
		const enc = new TextEncoder();
		const statuses: string[] = [];

		// JSON
		const jsonRes = await importScoreBytes('demo.jianpu.json', enc.encode(JSON.stringify(proj)), {
			onStatus: (m) => statuses.push(m),
		});
		expect(jsonRes?.project.meta.title).toBe('測試樂曲');
		expect(statuses[0]).toContain('demo.jianpu.json');

		// Embedded SVG
		const svgWithMeta = injectProjectMetadataIntoSvg(
			'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>',
			JSON.stringify(proj),
		);
		const svgRes = await importScoreBytes('page.svg', enc.encode(svgWithMeta));
		expect(svgRes?.project.parts[0]!.name).toBe('主旋律');

		// PDF seam
		const pdfRes = await importScoreBytes('score.pdf', new Uint8Array([1, 2]), {
			parsePdfBytes: async () => proj,
		});
		expect(pdfRes?.project.meta.title).toBe('測試樂曲');

		// MIDI prompt seam: cancel returns null, confirm overrides key
		const midiBytes = projectToMidiBytes(proj);
		const cancelled = await importScoreBytes('tune.mid', midiBytes, {
			promptMidiOptions: async () => null,
			onStatus: (m) => statuses.push(m),
		});
		expect(cancelled).toBeNull();
		expect(statuses[statuses.length - 1]).toContain('已取消匯入');

		const confirmed = await importScoreBytes('tune.mid', midiBytes, {
			promptMidiOptions: async () => ({ quantize: '8', keyOverride: 2 }),
		});
		expect(confirmed?.project.global.measures[0]!.key).toBe(2);

		// Unsupported extension
		await expect(importScoreBytes('bad.txt', new Uint8Array())).rejects.toThrow('不支援的檔案格式');
	});
});
