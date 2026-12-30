import { beforeAll, describe, expect, it } from 'vitest';
import { extractEmbeddedProjectFromSvg, injectProjectMetadataIntoSvg } from './embedded-project';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, NoteEvent } from './types';

const PAYLOAD = '1"><img src=x onerror=alert(1)>';

const event = (over: Partial<NoteEvent> = {}): NoteEvent => ({
	type: 'note',
	pitches: [{ step: 'F', octave: 4, alter: 1 }],
	duration: '8',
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
	...over,
});

/** 每一種會畫在譜面上的欄位都有值的專案。 */
function fullProject(): JianpuProject {
	const tuplet = { actual: 3, normal: 2, id: 't1' };
	const offset = { dx: 1, dy: 2 };
	const measure = (no: number) => ({
		no,
		time: [no === 2 ? 3 : 4, 4] as [number, number],
		key: no === 2 ? 1 : 0,
		tempo: { beat: '4', bpm: 80 + no },
		barLeft: 'normal' as const,
		barRight: 'normal' as const,
		volta: '1',
		section: '甲段',
	});
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '曲', subtitle: '副', composer: '人', footerNote: '尾', source: 's', sourceApp: 'a' },
		global: { measures: [1, 2, 3, 4].map(measure) },
		parts: [
			{
				id: 'p1',
				name: '笛',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [
					{ from: 1, mode: 'follow' },
					{ from: 2, mode: 'fixed', key: 2 },
				],
				measures: [
					{
						no: 1,
						multiRest: null,
						voices: [
							{
								events: [
									event({ grace: true, duration: '16' }),
									event({
										tuplet,
										slurStart: ['s1'],
										articulations: ['accent'],
										ornaments: ['trill'],
										tremolo: 2,
										techniques: ['彈'],
										chordName: 'Am7',
										chordNameOffset: offset,
										lyrics: [
											{ verse: 1, text: '一', syllabic: 'single', offset },
											{ verse: 2, text: '二', syllabic: 'single', extend: true },
										],
									}),
									event({ tuplet, slurEnd: ['s1'], tieStart: true }),
									event({ tuplet }),
									event({ duration: '2', dots: 1 }),
								],
							},
						],
						dynamics: [{ at: 0, text: 'mf', size: 10, offset }],
						texts: [{ at: 0, text: 'dolce', size: 10 }],
						measureNoOffset: offset,
					},
					{
						no: 2,
						multiRest: null,
						voices: [{ events: [event({ duration: '2', dots: 1 })] }],
						dynamics: [],
						texts: [],
						sysBreak: true,
					},
					{
						no: 3,
						multiRest: 2,
						voices: [{ events: [event({ type: 'rest', pitches: [], duration: '1' })] }],
						dynamics: [],
						texts: [],
					},
					{
						no: 4,
						multiRest: null,
						voices: [{ events: [event({ type: 'rest', pitches: [], duration: '1' })] }],
						dynamics: [],
						texts: [],
					},
				],
				measureWidths: { 1: 1.2 },
			},
		],
		texts: [
			{ anchor: 'measure', part: 'p1', measure: 1, at: 0, dx: 1, dy: -8, text: '註', size: 9 },
			{ anchor: 'page', page: 1, x: 0.5, y: 0.5, text: '頁註', size: 9 },
		],
		styles: { noteSize: 16, lyric: { size: 9, font: 'serif', color: '#123456', bold: true, italic: false } },
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'fixed',
			barsPerLine: 2,
			margins: { top: 44, bottom: 44, left: 42, right: 42 },
			lineGap: 1,
			lyricSpacing: 4,
			measureNoPosition: 'lineStart',
			measureNoEnclosure: 'box',
			measureNoOffset: { lineStart: offset, lineEnd: offset },
			lyricOffsets: { 1: offset },
		},
	};
}

type Path = Array<string | number>;

/** 專案檔中每個值（不含物件、陣列本身）的路徑。 */
function leafPaths(value: unknown, path: Path = []): Path[] {
	if (value === null || typeof value !== 'object') return [path];
	const entries = Array.isArray(value)
		? value.map((item, i) => [i, item] as const)
		: Object.entries(value as Record<string, unknown>);
	return entries.flatMap(([key, item]) => leafPaths(item, [...path, key]));
}

function valueAt(root: unknown, path: Path): unknown {
	return path.reduce((node, key) => (node as Record<string | number, unknown>)[key], root);
}

function withValue(project: JianpuProject, path: Path, value: unknown): JianpuProject {
	const next = structuredClone(project);
	const parent = valueAt(next, path.slice(0, -1)) as Record<string | number, unknown>;
	parent[path.at(-1)!] = value;
	return next;
}

const VIEWS: Array<[string, (project: JianpuProject) => string[]]> = [
	['簡譜分譜', (p) => renderPartPagesSvg(p, 0)],
	[
		'五線譜分譜',
		(p) => renderPartPagesSvg({ ...p, parts: p.parts.map((x) => ({ ...x, notation: 'staff' })) }, 0),
	],
	['總譜', (p) => renderScorePagesSvg(p)],
	[
		'大譜表',
		(p) => {
			const staff = { ...p.parts[0]!, notation: 'staff' as const, grandStaffId: 'g' };
			return renderPartPagesSvg({ ...p, parts: [staff, { ...staff, id: 'p2' }] }, 0);
		},
	],
];

describe('來路不明的專案檔', () => {
	beforeAll(loadStaffBuilder);
	const project = fullProject();
	const paths = leafPaths(project);
	/** 後面的音符與小節欄位相同，只換前兩個就涵蓋每種欄位。 */
	const drawnPaths = paths.filter((path) => {
		const list = path.indexOf('events');
		return path[0] === 'global' ? Number(path[2]) < 2 : list < 0 || Number(path[list + 1]) < 2;
	});

	it.each(VIEWS)(
		'%s：任何欄位都不會變成標籤',
		(_, render) => {
			expect(render(project).join('')).toContain('<svg');
			const leaked = drawnPaths.filter((path) => {
				let svg: string;
				try {
					svg = render(withValue(project, path, PAYLOAD)).join('');
				} catch {
					return false;
				}
				return svg.includes('<img');
			});
			expect(leaked.map((path) => path.join('.'))).toEqual([]);
		},
		60_000,
	);

	it('正常內容讀入後不變', () => {
		expect(parseJianpuProjectJson(JSON.stringify(project))).toEqual(project);
	});

	const numericPaths = paths.filter(
		(path) =>
			typeof valueAt(project, path) === 'number' &&
			path[0] !== 'styles' &&
			path[0] !== 'layout' &&
			path[0] !== 'version' &&
			!path.includes('measureWidths'),
	);
	it('應為數字的欄位寫成文字時都拒絕開啟', () => {
		const accepted = numericPaths.filter((path) => {
			try {
				parseJianpuProjectJson(JSON.stringify(withValue(project, path, PAYLOAD)));
				return true;
			} catch (err) {
				return !/^無效的專案檔：.+應為/.test((err as Error).message);
			}
		});
		expect(numericPaths.length).toBeGreaterThan(50);
		expect(accepted.map((path) => path.join('.'))).toEqual([]);
	});

	it('錯誤訊息指出分部、小節與欄位', () => {
		const path = ['parts', 0, 'measures', 0, 'voices', 0, 'events', 1, 'tuplet', 'actual'];
		const text = JSON.stringify(withValue(project, path, PAYLOAD));
		expect(() => parseJianpuProjectJson(text)).toThrow('第 1 個分部第 1 小節的連音數字');
	});

	it.each([
		['拍號分母為 0', ['global', 'measures', 0, 'time', 1], 0],
		['拍數為 0', ['global', 'measures', 0, 'time', 0], 0],
		['速度為負', ['global', 'measures', 0, 'tempo', 'bpm'], -1],
		['歌詞段號為 0', ['parts', 0, 'measures', 0, 'voices', 0, 'events', 1, 'lyrics', 0, 'verse'], 0],
		['小節號有小數', ['parts', 0, 'measures', 0, 'no'], 1.5],
		['休止小節數過大', ['parts', 0, 'measures', 2, 'multiRest'], 1e9],
		['沒有這種時值', ['parts', 0, 'measures', 0, 'voices', 0, 'events', 1, 'duration'], '3'],
	] as Array<[string, Path, unknown]>)('%s 時拒絕開啟', (_, path, value) => {
		expect(() => parseJianpuProjectJson(JSON.stringify(withValue(project, path, value)))).toThrow(
			'無效的專案檔',
		);
	});

	it('SVG 內嵌的專案檔有同樣的檢查', () => {
		const bad = withValue(project, ['global', 'measures', 0, 'time', 0], PAYLOAD);
		const svg = injectProjectMetadataIntoSvg(
			'<svg xmlns="http://www.w3.org/2000/svg"></svg>',
			JSON.stringify(bad),
		);
		expect(() => extractEmbeddedProjectFromSvg(svg)).toThrow('拍號');
	});
});
