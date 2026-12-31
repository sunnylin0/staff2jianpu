import { describe, expect, it } from 'vitest';
import { renderPartPagesSvg } from './jianpu';
import { clampFinite, parseFiniteInt, parseFiniteNumber } from './numeric';
import {
	STYLE_CATEGORIES,
	applyStyleTemplate,
	createStyleTemplate,
	deleteStyleTemplateFromStorage,
	listStyleTemplates,
	resolveLayout,
	resolveStyles,
	saveStyleTemplateToStorage,
	setCategoryStyle,
} from './styles';
import { toggleMeasureBreak } from './workspace-measures';
import type { JianpuProject, NoteEvent, PartMeasure } from './types';

function makeQuarterNote(step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B' = 'C'): NoteEvent {
	return {
		type: 'note',
		pitches: [{ step, octave: 4, alter: 0 }],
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
		lyrics: [{ verse: 1, text: '哈', syllabic: 'single' }],
		grace: false,
	};
}

function makeSampleProject(measureCount = 16): JianpuProject {
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '繁花', composer: '盧亮輝 編曲', source: 'sample.pdf', sourceApp: 'Encore' },
		global: {
			measures: Array.from({ length: measureCount }, (_, i) => ({
				no: i + 1,
				time: [4, 4] as [number, number],
				key: 0,
				tempo: i === 0 ? { beat: 'quarter', bpm: 120 } : null,
				barLeft: 'normal' as const,
				barRight: (i === measureCount - 1 ? 'final' : 'normal') as 'final' | 'normal',
				volta: null,
				section: i === 0 ? '（一）序' : null,
			})),
		},
		parts: [
			{
				id: 'pipa',
				name: '琵琶',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: Array.from({ length: measureCount }, (_, i): PartMeasure => ({
					no: i + 1,
					multiRest: null,
					voices: [
						{
							events: [
								makeQuarterNote('C'),
								makeQuarterNote('D'),
								makeQuarterNote('E'),
								makeQuarterNote('G'),
							],
						},
					],
					dynamics: i === 0 ? [{ at: 0, text: 'f' }] : [],
					texts: i === 0 ? [{ at: 1, text: '漸慢', class: 'expression' }] : [],
					sysBreak: i > 0 && i % 4 === 0,
				})),
			},
		],
		texts: [
			{
				anchor: 'measure',
				part: 'pipa',
				measure: 2,
				at: 0,
				dy: -16,
				text: '指法說明',
				class: 'inserted',
				size: null,
			},
		],
		styles: {
			noteSize: 12.5,
			measureNoSize: 7.5,
			titleSize: 22.0,
			partNameSize: 11.0,
			composerSize: 10.0,
			infoSize: 10.0,
			lyricSize: 9.5,
			footerSize: 8.0,
		},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'source',
		},
	};
}

describe('Ticket 03 styles and layout domain', () => {
	it('supports all 23 element categories (含插入文字格 1～5) with backward-compatible size keys', () => {
		expect(STYLE_CATEGORIES.map((c) => c.key)).toEqual([
			'note',
			'accidental',
			'chord',
			'staff',
			'measureNo',
			'title',
			'subtitle',
			'partName',
			'composer',
			'info',
			'section',
			'expression',
			'dynamics',
			'lyric',
			'chordName',
			'articulation',
			'inserted',
			'inserted1',
			'inserted2',
			'inserted3',
			'inserted4',
			'inserted5',
			'footer',
		]);

		const proj = makeSampleProject(4);
		setCategoryStyle(proj, 'note', { size: 18, color: '#0b3d91', bold: true });
		setCategoryStyle(proj, 'chord', { size: 14 });
		setCategoryStyle(proj, 'lyric', { size: 12, italic: true, font: 'serif' });

		const resolved = resolveStyles(proj.styles);
		expect(resolved.note).toMatchObject({ size: 18, color: '#0b3d91', bold: true });
		expect(resolved.chord.size).toBe(14);
		expect(resolved.lyric).toMatchObject({ size: 12, italic: true, font: 'serif' });
		// Accidental follows note size proportionally until explicitly overridden
		expect(resolved.accidental.size).toBeCloseTo(15.12, 2);
		setCategoryStyle(proj, 'accidental', { color: '#aa0000' });
		expect(resolveStyles(proj.styles).accidental).toMatchObject({ size: 15.12, color: '#aa0000' });
		setCategoryStyle(proj, 'accidental', { size: 16 });
		expect(resolveStyles(proj.styles).accidental.size).toBe(16);
		setCategoryStyle(proj, 'subtitle', { size: 13, italic: true });
		setCategoryStyle(proj, 'partName', { size: 10, color: '#222222' });
		expect(resolveStyles(proj.styles).subtitle).toMatchObject({ size: 13, italic: true });
		expect(resolveStyles(proj.styles).partName).toMatchObject({ size: 10, color: '#222222' });
		// Legacy numeric keys kept in sync for compatibility
		expect(proj.styles.noteSize).toBe(18);
		expect(proj.styles.lyricSize).toBe(12);
	});

	it('reflows measures and pages when changing note size, barsPerLine, lineGap, margins, and header/footer toggles', () => {
		const proj = makeSampleProject(16);
		const defaultPages = renderPartPagesSvg(proj, 0);
		expect(defaultPages).toHaveLength(1);
		expect(defaultPages[0]).toContain('data-measure-no="1"');
		expect(defaultPages[0]).toContain('琵琶簡譜');
		expect(defaultPages[0]).toContain('不加點的 1 = C4');

		// Enlarge note & lyric sizes + narrow margins + large lineGap -> forces multi-page reflow
		setCategoryStyle(proj, 'note', { size: 22 });
		setCategoryStyle(proj, 'lyric', { size: 14 });
		proj.layout = {
			...resolveLayout(proj.layout),
			lineBreakMode: 'fixed',
			barsPerLine: 2,
			margins: { top: 80, bottom: 80, left: 60, right: 60 },
			lineGap: 24,
			showHeader: false,
			showFooter: false,
		};

		const reflowedPages = renderPartPagesSvg(proj, 0);
		expect(reflowedPages.length).toBeGreaterThan(1);
		// Page 1 header & footer suppressed
		expect(reflowedPages[0]).not.toContain('琵琶簡譜');
		expect(reflowedPages[0]).not.toContain('不加點的 1 = C4');
		// Second page starts from later measures (barsPerLine=2 moves m.11+ onto page 2)
		expect(reflowedPages[1]).toContain('data-measure-no="11"');
		expect(reflowedPages[0]).not.toContain('data-measure-no="11"');
		// Enlarged note size reflected on note text
		expect(reflowedPages[0]).toContain('font-size="22"');

		// Re-enable header & check page 2 info range updates dynamically
		proj.layout.showHeader = true;
		const withHeaderPages = renderPartPagesSvg(proj, 0);
		expect(withHeaderPages.length).toBeGreaterThan(1);
		expect(withHeaderPages[1]).toContain('mm. ');

		// Changing only note.size in auto mode wraps measures onto more lines and pages
		const autoProj = makeSampleProject(16);
		autoProj.parts[0]!.measures.forEach((m) => {
			m.sysBreak = false;
		});
		autoProj.layout = { ...resolveLayout(autoProj.layout), lineBreakMode: 'auto' };
		const smallAutoPages = renderPartPagesSvg(autoProj, 0);
		expect(smallAutoPages).toHaveLength(1);
		const lineCountOf = (svg: string): number =>
			new Set(
				[...svg.matchAll(/<g class="measure-group" data-measure-no="\d+"><rect x="[^"]+" y="([^"]+)"/g)].map(
					(m) => m[1],
				),
			).size;
		const smallAutoLines = lineCountOf(smallAutoPages[0]!);

		setCategoryStyle(autoProj, 'note', { size: 32 });
		const bigAutoPages = renderPartPagesSvg(autoProj, 0);
		expect(bigAutoPages.length).toBeGreaterThan(1);
		expect(lineCountOf(bigAutoPages[0]!)).toBeGreaterThan(smallAutoLines);
	});

	it('respects manual line break and manual page break toggles, hit rect, and single-text size override', () => {
		const proj = makeSampleProject(6);
		proj.layout = { ...resolveLayout(proj.layout), lineBreakMode: 'auto' };
		// Even in 'auto' mode, manualBreak splits line at m.2 and pageBreak forces new page at m.4
		toggleMeasureBreak(proj.parts[0]!, 2, 'sysBreak', true);
		toggleMeasureBreak(proj.parts[0]!, 4, 'pageBreak', true);
		// Toggling manualBreak preserves source sysBreak untouched
		expect(proj.parts[0]!.measures[1]!.sysBreak).toBe(false);
		// Override size on m.1 expression text and m.2 inserted anchor text
		proj.parts[0]!.measures[0]!.texts[0]!.size = 15;
		proj.texts[0]!.size = 13.5;

		const pages = renderPartPagesSvg(proj, 0);
		expect(pages).toHaveLength(2);
		// Each measure-group includes a transparent hit rect for easy right-clicking
		expect(pages[0]).toContain('<g class="measure-group" data-measure-no="1"><rect ');
		expect(pages[0]).toContain('fill="transparent"');
		expect(pages[0]).toContain('data-measure-no="3"');
		expect(pages[0]).not.toContain('data-measure-no="4"');
		expect(pages[1]).toContain('data-measure-no="4"');
		// m.1 and m.2 are on different Y baselines due to manual sysBreak at m.2
		const y1 = /data-measure-no="1"[^>]*>.*?<text[^>]*y="([\d.]+)"[^>]*>1<\/text>/.exec(pages[0]!);
		const y2 = /data-measure-no="2"[^>]*>.*?<text[^>]*y="([\d.]+)"[^>]*>1<\/text>/.exec(pages[0]!);
		expect(y1 && y2 && Number(y2[1]) > Number(y1[1]) + 20).toBe(true);
		expect(pages[0]).toContain('font-size="15"');
		expect(pages[0]).toContain('font-size="13.5"');

		// Toggle breaks back off -> returns to 1 page and preserves m.5 original sysBreak=true
		toggleMeasureBreak(proj.parts[0]!, 4, 'pageBreak', false);
		toggleMeasureBreak(proj.parts[0]!, 2, 'sysBreak', false);
		expect(proj.parts[0]!.measures[4]!.sysBreak).toBe(true);
		expect(renderPartPagesSvg(proj, 0)).toHaveLength(1);
	});

	it('scales octave dots, beam lines, dashes, augmentation dots, articulation, and keeps lyricSpacing=0', () => {
		const proj = makeSampleProject(1);
		const ev = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		ev.duration = '8';
		ev.dots = 1;
		ev.articulations = ['accent'];
		ev.pitches = [
			{ step: 'C', octave: 3, alter: 0 },
			{ step: 'E', octave: 5, alter: 0 },
		];
		const halfEv = proj.parts[0]!.measures[0]!.voices[0]!.events[1]!;
		halfEv.duration = '2';
		ev.lyrics = [
			{ verse: 1, text: '一', syllabic: 'single' },
			{ verse: 2, text: '二', syllabic: 'single' },
		];

		setCategoryStyle(proj, 'note', { size: 12.5 });
		setCategoryStyle(proj, 'chord', { size: 9, color: '#444444' });
		// Editing articulation color without size keeps articulation size linked to note.size
		setCategoryStyle(proj, 'articulation', { color: '#991111' });
		proj.layout = { ...resolveLayout(proj.layout), lyricSpacing: 0 };
		expect(proj.layout.lyricSpacing).toBe(0);
		expect(clampFinite(Number.NaN, 0, 24, 3.5)).toBe(3.5);

		const smallSvg = renderPartPagesSvg(proj, 0)[0]!;
		expect(smallSvg).toContain('font-size="9"');
		expect(smallSvg).toContain('fill="#444444"');
		expect(smallSvg).toContain('fill="#991111"');

		setCategoryStyle(proj, 'note', { size: 25 }); // 2x note scale
		const largeSvg = renderPartPagesSvg(proj, 0)[0]!;

		// Large note doubles dot radius, augmentation dot radius, underline & dash strokes, and accent size
		expect(largeSvg).toContain('r="2" fill="');
		expect(largeSvg).toContain('r="2.2" fill="');
		expect(largeSvg).toContain('stroke-width="1.8"');
		expect(largeSvg).toContain('stroke-width="2.4"');
		expect(resolveStyles(proj.styles).articulation.size).toBe(25);
	});

	it('saves, lists, deletes templates safely in storage, guards unsafe colors, and round-trips JSON', () => {
		const srcProj = makeSampleProject(8);
		setCategoryStyle(srcProj, 'note', { size: 16, color: '#222222' });
		setCategoryStyle(srcProj, 'title', { size: 26, font: 'serif', bold: true, italic: true });
		srcProj.layout = {
			...resolveLayout(srcProj.layout),
			lineBreakMode: 'fixed',
			barsPerLine: 3,
			margins: { top: 50, bottom: 52, left: 36, right: 36 },
			lineGap: 10,
			lyricSpacing: 5,
			showHeader: true,
			showFooter: false,
		};

		const mem = new Map<string, string>();
		const storage = {
			getItem: (k: string) => mem.get(k) ?? null,
			setItem: (k: string, v: string) => {
				mem.set(k, v);
			},
		};

		const tpl = createStyleTemplate('大字版', srcProj.styles, srcProj.layout);
		saveStyleTemplateToStorage(storage, tpl);
		expect(listStyleTemplates(storage).map((t) => t.name)).toEqual(['大字版']);

		const targetProj = makeSampleProject(8);
		applyStyleTemplate(targetProj, listStyleTemplates(storage)[0]!);

		// Serialize -> parse round-trip & XSS color guard
		const reloaded = JSON.parse(JSON.stringify(targetProj)) as JianpuProject;
		reloaded.styles.note = { size: 16, color: '" onload="alert(1)' };
		expect(resolveStyles(reloaded.styles).note).toMatchObject({ size: 16, color: '#111111' });
		expect(resolveStyles(reloaded.styles).title).toMatchObject({
			size: 26,
			font: 'serif',
			bold: true,
			italic: true,
		});
		expect(resolveLayout(reloaded.layout)).toMatchObject({
			lineBreakMode: 'fixed',
			barsPerLine: 3,
			margins: { top: 50, bottom: 52, left: 36, right: 36 },
			lineGap: 10,
			lyricSpacing: 5,
			showHeader: true,
			showFooter: false,
		});

		deleteStyleTemplateFromStorage(storage, '大字版');
		expect(listStyleTemplates(storage)).toEqual([]);

		// Corrupt storage / null entries are filtered gracefully
		storage.setItem('jianpu_editor_style_templates_v1', '[{"name":"bad","styles":null}]');
		expect(listStyleTemplates(storage)).toEqual([]);
	});

	it('resolves measureNoPosition and measureNoEnclosure with defaults and template round-trip', () => {
		expect(resolveLayout(undefined)).toMatchObject({
			measureNoPosition: 'lineStart',
			measureNoEnclosure: 'none',
		});

		const srcProj = makeSampleProject(4);
		srcProj.layout = {
			...resolveLayout(srcProj.layout),
			measureNoPosition: 'lineEnd',
			measureNoEnclosure: 'box',
		};
		const tpl = createStyleTemplate('行尾方框', srcProj.styles, srcProj.layout);
		const targetProj = makeSampleProject(4);
		applyStyleTemplate(targetProj, tpl);

		expect(resolveLayout(targetProj.layout)).toMatchObject({
			measureNoPosition: 'lineEnd',
			measureNoEnclosure: 'box',
			measureNoOffset: {
				lineStart: { dx: 0, dy: 0 },
				lineEnd: { dx: 0, dy: 0 },
			},
		});

		srcProj.layout.measureNoOffset = {
			lineStart: { dx: -4, dy: 0 },
			lineEnd: { dx: 6, dy: -3 },
		};
		const offsetTpl = createStyleTemplate('偏移範本', srcProj.styles, srcProj.layout);
		applyStyleTemplate(targetProj, offsetTpl);
		expect(resolveLayout(targetProj.layout).measureNoOffset).toEqual({
			lineStart: { dx: -4, dy: 0 },
			lineEnd: { dx: 6, dy: -3 },
		});
		// 樣式範本與專案應為獨立複本，不共用 reference
		srcProj.layout.measureNoOffset.lineEnd!.dx = 99;
		expect(resolveLayout(targetProj.layout).measureNoOffset.lineEnd.dx).toBe(6);

		// 多段歌詞整段基礎向量偏移亦支援獨立保存與還原
		srcProj.layout.lyricOffsets = { '1': { dx: 0, dy: -4 }, '2': { dx: 8, dy: 6 } };
		const lyricTpl = createStyleTemplate('歌詞偏移範本', srcProj.styles, srcProj.layout);
		applyStyleTemplate(targetProj, lyricTpl);
		expect(resolveLayout(targetProj.layout).lyricOffsets).toEqual({
			'1': { dx: 0, dy: -4 },
			'2': { dx: 8, dy: 6 },
		});
		srcProj.layout.lyricOffsets['1']!.dy = -99;
		expect(resolveLayout(targetProj.layout).lyricOffsets['1']?.dy).toBe(-4);
	});

	it('parseFiniteNumber rejects empty or non-finite values while preserving explicit zero', () => {
		expect(parseFiniteNumber('')).toBeNull();
		expect(parseFiniteNumber('   ')).toBeNull();
		expect(parseFiniteNumber('abc')).toBeNull();
		expect(parseFiniteNumber(null)).toBeNull();
		expect(parseFiniteNumber(undefined)).toBeNull();
		expect(parseFiniteNumber(Number.NaN)).toBeNull();
		expect(parseFiniteNumber(Number.POSITIVE_INFINITY)).toBeNull();
		expect(parseFiniteNumber('0')).toBe(0);
		expect(parseFiniteNumber(0)).toBe(0);
		expect(parseFiniteNumber('-4')).toBe(-4);
		expect(parseFiniteNumber(' 14.5 ')).toBe(14.5);
		expect(resolveLayout({ lineGap: 0, lyricSpacing: 0 })).toMatchObject({
			lineGap: 0,
			lyricSpacing: 0,
		});
		expect(resolveLayout({ lineGap: -3.5, lyricSpacing: 2.25 })).toMatchObject({
			lineGap: -3.5,
			lyricSpacing: 2.25,
		});
	});

	it('parseFiniteInt 解析有限值並截斷小數，空值與非有限值回傳 null', () => {
		expect(parseFiniteInt('0')).toBe(0);
		expect(parseFiniteInt(' 14.9 ')).toBe(14);
		expect(parseFiniteInt(-3.8)).toBe(-3);
		expect(parseFiniteInt('')).toBeNull();
		expect(parseFiniteInt('  ')).toBeNull();
		expect(parseFiniteInt(Number.NaN)).toBeNull();
	});
});
