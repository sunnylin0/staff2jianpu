import { describe, expect, it } from 'vitest';
import { detectScoreFileKind, isBackendProjectsPayload, parseJianpuProjectJson } from './project-io';

function makeMinimalValidProject(): Record<string, unknown> {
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
						voices: [{ events: [] }],
						dynamics: [],
						texts: [],
					},
				],
			},
		],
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

describe('parseJianpuProjectJson', () => {
	it('parses valid jianpu-project JSON and fills optional top-level containers', () => {
		const raw = JSON.stringify(makeMinimalValidProject());
		const project = parseJianpuProjectJson(raw);
		expect(project.format).toBe('jianpu-project');
		expect(project.meta.title).toBe('測試樂曲');
		expect(project.texts).toEqual([]);
		expect(project.styles).toEqual({});
		expect(project.layout.lineBreakMode).toBe('source');
	});

	it('preserves existing styles, layout, and texts without overwriting 0 values', () => {
		const base = makeMinimalValidProject();
		base['styles'] = { note: { size: 14 } };
		base['layout'] = {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'fixed',
			barsPerLine: 4,
			lineGap: 0,
		};
		base['texts'] = [{ anchor: 'page', page: 1, x: 50, y: 80, text: '附註' }];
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
