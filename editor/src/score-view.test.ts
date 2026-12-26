import { describe, expect, it } from 'vitest';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { resolvePaperDimensions } from './styles';
import type { GlobalMeasure, JianpuProject, NoteEvent, Part } from './types';

function evNote(
	step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
	duration: NoteEvent['duration'],
	lyricText?: string,
): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave: 4, alter: 0 }],
		duration,
		dots: 0,
		tuplet: null,
		tieStart: false,
		slurStart: [],
		slurEnd: [],
		articulations: [],
		tremolo: 0,
		techniques: [],
		lyrics: lyricText ? [{ verse: 1, text: lyricText, syllabic: 'single' }] : [],
		grace: false,
	};
}

function makeScoreTestProject(): JianpuProject {
	const gms: GlobalMeasure[] = [1, 2, 3].map((no) => ({
		no,
		time: [4, 4],
		key: 0,
		tempo: no === 1 ? { beat: '4', bpm: 96 } : null,
		barLeft: 'normal',
		barRight: no === 3 ? 'final' : 'normal',
		volta: null,
		section: null,
	}));
	const part1: Part = {
		id: 'dizi',
		name: '梆笛',
		octaveBase: 'C4',
		octaveShift: 0,
		jianpuKey: [{ from: 1, mode: 'follow' }],
		showInScore: true,
		showLyricsInScore: true,
		measures: gms.map((m) => ({
			no: m.no,
			multiRest: null,
			voices: [{ events: [evNote('C', '2', '春'), evNote('E', '2', '風')] }],
			dynamics: [],
			texts: [],
		})),
	};
	const part2: Part = {
		id: 'pipa',
		name: '琵琶',
		octaveBase: 'C4',
		octaveShift: 0,
		jianpuKey: [{ from: 1, mode: 'follow' }],
		showInScore: true,
		showLyricsInScore: true,
		measures: [
			{
				no: 1,
				multiRest: 2, // 總譜檢視應自動展開為 m.1 與 m.2 兩小節休止並對齊第 3 小節
				voices: [{ events: [] }],
				dynamics: [],
				texts: [],
			},
			{
				no: 3,
				multiRest: null,
				voices: [{ events: [evNote('G', '1', '花')] }],
				dynamics: [],
				texts: [],
			},
		],
	};
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '總譜測試', composer: '', source: 'score.test', sourceApp: 'test' },
		global: { measures: gms },
		parts: [part1, part2],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	};
}

describe('分部子名稱在總譜第二組譜表以後的左側', () => {
	it('第一組印名稱，第二組以後每行印子名稱，留空則不印', () => {
		const proj = makeScoreTestProject();
		proj.layout.lineBreakMode = 'fixed';
		proj.layout.barsPerLine = 1; // 三個小節 → 三組譜表
		proj.parts[0]!.subName = '笛';
		proj.parts[1]!.subName = '';
		const svg = renderScorePagesSvg(proj)[0]!;

		const count = (text: string): number => svg.split(`>${text}</text>`).length - 1;
		expect(count('梆笛')).toBe(1);
		expect(count('笛')).toBe(2);
		expect(count('琵琶')).toBe(1);
	});

	it('分譜不顯示子名稱', () => {
		const proj = makeScoreTestProject();
		proj.parts[0]!.subName = '笛';
		const svg = renderPartPagesSvg(proj, 0)[0]!;
		expect(svg).not.toContain('>笛</text>');
	});
});

describe('分部名稱留空時的總譜左側版面', () => {
	it('名稱留空時不印左側標籤，也不保留標籤欄寬', () => {
		const named = renderScorePagesSvg(makeScoreTestProject())[0]!;
		const blank = makeScoreTestProject();
		blank.parts.forEach((part) => (part.name = ''));
		const blankSvg = renderScorePagesSvg(blank)[0]!;

		expect(blankSvg).not.toContain('梆笛');
		expect(blankSvg).not.toContain('琵琶');

		// 第二個小節的 x：有名稱時會被標籤欄推右，留空時應左移
		const measureTwoX = (svg: string): number =>
			Number(svg.match(/data-measure-no="2"><rect x="([\d.]+)"/)?.[1]);
		expect(measureTwoX(blankSvg)).toBeLessThan(measureTwoX(named));
	});
});

describe('Ticket 09 Seam 2 — 紙張選項與總譜縱向對齊渲染', () => {
	it('resolvePaperDimensions 支援 A4/A3 直橫向，且 renderPartPagesSvg 套用頁面尺寸', () => {
		expect(resolvePaperDimensions('A4', 'portrait')).toEqual({ width: 595, height: 842 });
		expect(resolvePaperDimensions('A4', 'landscape')).toEqual({ width: 842, height: 595 });
		expect(resolvePaperDimensions('A3', 'portrait')).toEqual({ width: 842, height: 1191 });
		expect(resolvePaperDimensions('A3', 'landscape')).toEqual({ width: 1191, height: 842 });

		const proj = makeScoreTestProject();
		proj.layout.paper = 'A3';
		proj.layout.orientation = 'landscape';
		const svgs = renderPartPagesSvg(proj, 0);
		expect(svgs[0]).toContain('width="1191" height="842"');
		expect(svgs[0]).toContain('viewBox="0 0 1191 842"');
	});

	it('renderScorePagesSvg 縱向對齊所有勾選分部、展開數小節休止、獨立開關歌詞並標註 data-part-idx', () => {
		const proj = makeScoreTestProject();
		const svgs = renderScorePagesSvg(proj, {
			selected: {
				kind: 'pitch',
				partIdx: 1,
				measureNo: 3,
				voiceIdx: 0,
				eventIdx: 0,
				pitchIdx: 0,
			},
		});
		expect(svgs.length).toBeGreaterThan(0);
		const svg = svgs[0]!;

		// 確認兩分部名稱皆出現且包含 data-part-idx
		expect(svg).toContain('梆笛');
		expect(svg).toContain('琵琶');
		expect(svg).toContain('data-part-idx="0"');
		expect(svg).toContain('data-part-idx="1"');

		// 琵琶 m.1-m.2 數小節休止已展開，各分部第 1、2、3 小節皆具獨立 hit rect 且同小節 X 座標對齊
		const part0Block =
			svg.match(
				/<g class="score-part-row" data-part-idx="0">([\s\S]*?)<\/g>\s*<g class="score-part-row" data-part-idx="1">/,
			)?.[1] ?? '';
		const part1Block = svg.split('<g class="score-part-row" data-part-idx="1">')[1] ?? '';
		const rectsPart0 = [
			...part0Block.matchAll(
				/class="measure-group[^"]*" data-measure-no="(\d+)"><rect x="([\d.]+)"[^>]*width="([\d.]+)"/g,
			),
		];
		const rectsPart1 = [
			...part1Block.matchAll(
				/class="measure-group[^"]*" data-measure-no="(\d+)"><rect x="([\d.]+)"[^>]*width="([\d.]+)"/g,
			),
		];
		expect(rectsPart0).toHaveLength(3);
		expect(rectsPart1).toHaveLength(3);
		for (let i = 0; i < 3; i++) {
			expect(rectsPart1[i]![2]).toBe(rectsPart0[i]![2]);
			expect(rectsPart1[i]![3]).toBe(rectsPart0[i]![3]);
		}

		// 僅選取第 2 分部第 3 小節，第 1 分部同位置不應亮起 is-selected
		expect(svg).toContain('is-selected');

		// 關閉第 2 分部歌詞顯示
		proj.parts[1]!.showLyricsInScore = false;
		const noPipaLyricSvg = renderScorePagesSvg(proj)[0]!;
		expect(noPipaLyricSvg).toContain('>春<');
		expect(noPipaLyricSvg).not.toContain('>花<');

		// 隱藏第 2 分部顯示
		proj.parts[1]!.showInScore = false;
		const onlyDiziSvg = renderScorePagesSvg(proj)[0]!;
		expect(onlyDiziSvg).toContain('梆笛');
		expect(onlyDiziSvg).not.toContain('data-part-idx="1"');
	});
});

describe('插入文字格的字級', () => {
	it('格的插入文字使用該格的樣式字級，既有插入文字仍用 inserted', () => {
		const proj = makeScoreTestProject();
		proj.texts = [
			{ anchor: 'page', page: 1, x: 0.3, y: 0.9, text: '格二', class: 'inserted2' },
			{ anchor: 'page', page: 1, x: 0.6, y: 0.9, text: '舊文字', class: 'inserted' },
		];
		proj.styles = { inserted2: { size: 14 }, inserted: { size: 7 } };
		const svg = renderScorePagesSvg(proj)[0]!;
		expect(svg).toMatch(/font-size="14"[^>]*>格二<\/text>/);
		expect(svg).toMatch(/font-size="7"[^>]*>舊文字<\/text>/);
	});
});

describe('總譜組譜表行距', () => {
	it('指定組的行距加在該組上方，之後的組一起下移；前面的組不變', () => {
		const withGap = makeScoreTestProject();
		withGap.layout.lineBreakMode = 'fixed';
		withGap.layout.barsPerLine = 1; // 三個小節 → 三組譜表
		withGap.layout.scoreRowGaps = { 2: 20 };
		const plain = makeScoreTestProject();
		plain.layout.lineBreakMode = 'fixed';
		plain.layout.barsPerLine = 1;

		const rectY = (svg: string, no: number): number =>
			Number(svg.match(new RegExp(`data-measure-no="${no}"><rect x="[\\d.]+" y="([\\d.]+)"`))?.[1]);
		const a = renderScorePagesSvg(plain)[0]!;
		const b = renderScorePagesSvg(withGap)[0]!;

		expect(rectY(b, 1)).toBeCloseTo(rectY(a, 1), 1);
		expect(rectY(b, 2) - rectY(a, 2)).toBeCloseTo(20, 1);
		expect(rectY(b, 3) - rectY(a, 3)).toBeCloseTo(20, 1);
		expect(b).toContain('class="score-system" data-first-measure="2"');
	});

	it('第一組的行距為上邊界，整體下移', () => {
		const proj = makeScoreTestProject();
		proj.layout.lineBreakMode = 'fixed';
		proj.layout.barsPerLine = 1;
		const plain = renderScorePagesSvg(makeScoreTestProject())[0]!;
		proj.layout.scoreRowGaps = { 1: 30 };
		const shifted = renderScorePagesSvg(proj)[0]!;
		// 限定在第一組的群組內取值，避免抓到表頭的同號元素
		const first = (svg: string): number =>
			Number(
				svg.match(/data-first-measure="1">[\s\S]*?data-measure-no="1"><rect x="[\d.]+" y="([\d.]+)"/)?.[1],
			);
		expect(first(shifted) - first(plain)).toBeCloseTo(30, 1);
	});
});

describe('總譜第二組起的左側對齊與分部名稱字級', () => {
	const threeSystems = (): JianpuProject => {
		const proj = makeScoreTestProject();
		proj.layout.lineBreakMode = 'fixed';
		proj.layout.barsPerLine = 1;
		return proj;
	};

	it('只有名稱、沒有子名稱時，第二組起整組左移到標籤欄的位置', () => {
		const svg = renderScorePagesSvg(threeSystems())[0]!;
		expect(svg).toMatch(/<g transform="translate\(-[\d.]+, 0\)">/);
	});

	it('有子名稱時標籤欄保留，不左移', () => {
		const proj = threeSystems();
		proj.parts[0]!.subName = '笛';
		expect(renderScorePagesSvg(proj)[0]!).not.toMatch(/<g transform="translate\(-/);
	});

	it('總譜的分部名稱使用樣式設定的字級', () => {
		const proj = threeSystems();
		proj.styles = { partName: { size: 14 } };
		expect(renderScorePagesSvg(proj)[0]!).toMatch(/font-size="14"[^>]*>梆笛<\/text>/);
	});
});

describe('總譜左移後行尾仍對齊', () => {
	it('沒有子名稱時，第二組以後左移，但右端仍與第一組對齊', () => {
		const proj = makeScoreTestProject();
		proj.layout.lineBreakMode = 'fixed';
		proj.layout.barsPerLine = 1;
		const svg = renderScorePagesSvg(proj)[0]!;
		// 每組最後小節的右緣（扣掉該組的左移量後的實際位置）
		const rightEdge = (no: number): number => {
			const from = svg.indexOf(`data-first-measure="${no}">`);
			const next = svg.indexOf('data-first-measure=', from + 1);
			const seg = svg.slice(from, next < 0 ? undefined : next);
			const rect = seg.match(
				new RegExp(`data-measure-no="${no}"><rect x="([\\d.]+)"[^>]*? width="([\\d.]+)"`),
			);
			const shift = Number(seg.match(/translate\(-([\d.]+), 0\)/)?.[1] ?? 0);
			return Number(rect![1]) + Number(rect![2]) - shift;
		};
		expect(rightEdge(3)).toBeCloseTo(rightEdge(1), 0);
		expect(rightEdge(2)).toBeCloseTo(rightEdge(1), 0);
	});
});
