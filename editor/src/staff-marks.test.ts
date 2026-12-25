import { describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { buildJianpuElements } from './elements/jianpu-builder';
import { STAFF_BASE_SCALE, toStaffElements } from './elements/staff-elements';
import { exportBundleWithMupdf } from './export-mupdf';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart, createRestEvent } from './project-builder';
import { buildExportPayload } from './score-export';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import { resolveStyles, setCategoryStyle } from './styles';
import { keyAlter } from './theory';
import type { JianpuProject, LyricEntry, NoteEvent, PartMeasure } from './types';

type Step = NoteEvent['pitches'][number]['step'];

const note = (step: Step, extra: Partial<NoteEvent> = {}, octave = 4): NoteEvent =>
	createNoteEvent({ type: 'note', pitches: [{ step, octave, alter: 0 }], duration: '4', ...extra });
const lyric = (text: string, verse = 1): LyricEntry => ({ verse, text, syllabic: 'single' });

/** 單一分部專案，每個元素是一個小節的各聲部。 */
function staffProject(measures: NoteEvent[][][], extra: Partial<PartMeasure> = {}): JianpuProject {
	const project = buildJianpuProject({
		meta: { title: '記號測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: measures.map((_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: 'normal' as const,
			volta: null,
			section: null,
		})),
		parts: [
			createPart({
				name: '二胡',
				measures: measures.map((voices, i) => ({
					no: i + 1,
					multiRest: null,
					voices: voices.map((events) => ({ events })),
					dynamics: [],
					texts: [],
					...extra,
				})),
			}),
		],
	});
	setPartNotationCommand(project, 0, { notation: 'staff', clef: 'treble' });
	return project;
}

const render = async (project: JianpuProject): Promise<string> => {
	await loadStaffBuilder();
	return renderPartPagesSvg(project, 0).join('');
};

/** 指定文字的位置與字級。 */
function textAt(svg: string, text: string): { x: number; y: number; size: number } {
	const m = [
		...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g),
	].find((item) => item[4] === text);
	if (!m) throw new Error(`找不到文字「${text}」`);
	return { x: Number(m[1]), y: Number(m[2]), size: Number(m[3]) };
}

/** 第一行五線譜的倍率與第一線、第五線高度。 */
function staffFrame(svg: string): { scale: number; top: number; bottom: number } {
	const scale = Number(/class="staff-line" transform="[^"]*scale\(([\d.]+)\)"/.exec(svg)![1]);
	const bar = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="\1" y2="([\d.]+)"/g)]
		.map((m) => [Number(m[2]), Number(m[3])] as const)
		.find(([a, b]) => b - a > 10)!;
	return { scale, top: bar[0], bottom: bar[1] };
}

const noteheads = (svg: string): number => svg.match(/class="abcjs-notehead/g)?.length ?? 0;

describe('Ticket 11 五線譜的附屬記號', () => {
	it('歌詞與指法沿用共用登記表，占寬與簡譜相同', () => {
		const events = [note('C', { lyrics: [lyric('春天')], techniques: ['輪指'] }), note('D')];
		const sizes = { note: 12.5, chord: 12.5, accidental: 10.5, lyric: 9.5 };
		const jianpu = buildJianpuElements(events, 0, { octaveBase: 'C4', octaveShift: 0 }, keyAlter(0), sizes);
		const box = { left: 5, right: 5, halfHead: 5 };
		const staff = toStaffElements(jianpu, [box, box], STAFF_BASE_SCALE);
		const shared = (parts: (typeof jianpu)[number]['parts']) => parts.filter((p) => p.layer !== 'note');
		expect(shared(staff[0]!.parts)).toEqual(shared(jianpu[0]!.parts));
		expect(shared(staff[0]!.parts).map((p) => p.kind)).toEqual(['lyric', 'technique']);
	});

	it('歌詞在譜表下方、指法與和弦名稱在上方，各只畫一次', async () => {
		const events = [
			note('C', { lyrics: [lyric('春'), lyric('秋', 2)], techniques: ['輪指'], chordName: 'Am7' }),
			note('D'),
			note('E'),
			note('F'),
		];
		const svg = await render(staffProject([[events]]));
		const { top, bottom } = staffFrame(svg);
		expect(textAt(svg, '春').y).toBeGreaterThan(bottom);
		expect(textAt(svg, '秋').y).toBeGreaterThan(textAt(svg, '春').y);
		expect(textAt(svg, '輪指').y).toBeLessThan(top);
		expect(textAt(svg, 'Am7').y).toBeLessThan(textAt(svg, '輪指').y);
		for (const text of ['春', '輪指', 'Am7']) expect(svg.split(`>${text}<`)).toHaveLength(2);
	});

	it('總譜關閉歌詞時，五線譜分部也不顯示', async () => {
		const project = staffProject([[[note('C', { lyrics: [lyric('春')] })]]]);
		await loadStaffBuilder();
		expect(renderScorePagesSvg(project).join('')).toContain('>春<');
		project.parts[0]!.showLyricsInScore = false;
		expect(renderScorePagesSvg(project).join('')).not.toContain('>春<');
	});

	it('前倚音畫成小音符並加寬主音左側，不建立拍點', async () => {
		const graces = [note('G', { grace: true, duration: '16' }), note('A', { grace: true, duration: '16' })];
		const plain = await render(staffProject([[[note('C'), note('D'), note('E'), note('F')]]]));
		const svg = await render(staffProject([[[note('C'), ...graces, note('D'), note('E'), note('F')]]]));
		expect(noteheads(svg)).toBe(noteheads(plain) + 2);
		expect(svg).not.toMatch(/NaN|undefined|Infinity/);

		const { measureStaffMeasure } = await loadStaffBuilder();
		const base = { isBlank: false, key: 0, time: [4, 4] as [number, number], clef: 'treble' as const };
		const [row] = measureStaffMeasure({ ...base, voices: [[note('C'), ...graces, note('D')]] }).boxes;
		expect(row).toHaveLength(2);
		expect(row![1]!.left).toBeGreaterThan(row![0]!.left + 15);
	});

	it('倚音和弦畫出每個音與各自的升降記號', async () => {
		const pitches = [
			{ step: 'D' as const, octave: 5, alter: 1 },
			{ step: 'A' as const, octave: 5, alter: -1 },
		];
		const chord = createNoteEvent({ type: 'note', pitches, duration: '16', grace: true });
		const { measureStaffMeasure, drawStaffLine } = await loadStaffBuilder();
		const measure = {
			isBlank: false,
			key: 0,
			time: [4, 4] as [number, number],
			clef: 'treble' as const,
			voices: [[chord, note('C')]],
		};
		const [row] = measureStaffMeasure(measure).boxes;
		expect(row).toHaveLength(1);
		const drawn = drawStaffLine([{ ...measure, signatureX: 0, noteXs: [[60]], barX: 90 }], 90, false);
		const [low, high] = drawn.noteExtents[0]![0]!.graces[0]!;
		expect(low!.left).toBeCloseTo(high!.left, 5);
		expect(low!.y).toBeGreaterThan(high!.y);
		const count = (name: string): number => drawn.content.split(`data-name="${name}"`).length - 1;
		expect([count('accidentals.sharp'), count('accidentals.flat')]).toEqual([1, 1]);
	});

	it.each([
		['升降記號', ['C#5', 'E#5', 'G#5']],
		['二度', ['G5', 'A5']],
		['同音級', ['C5', 'C#5']],
	])('倚音和弦的%s不壓到前一個倚音，各音符頭不重疊', async (_, names) => {
		const pitchOf = (name: string): NoteEvent['pitches'][number] => ({
			step: name[0] as Step,
			octave: Number(name.at(-1)),
			alter: name.includes('#') ? 1 : 0,
		});
		const graceOf = (...list: string[]): NoteEvent =>
			createNoteEvent({ type: 'note', pitches: list.map(pitchOf), duration: '16', grace: true });
		const { drawStaffLine } = await loadStaffBuilder();
		const drawn = drawStaffLine(
			[
				{
					isBlank: false,
					key: 0,
					time: [4, 4],
					clef: 'treble',
					voices: [[graceOf('A5'), graceOf(...names), note('G')]],
					signatureX: 0,
					noteXs: [[100]],
					barX: 130,
				},
			],
			130,
			false,
		);
		const [first, chord] = drawn.noteExtents[0]![0]!.graces;
		const signs = [...drawn.content.matchAll(/data-name="accidentals\.sharp"[^>]*/g)];
		expect(signs).toHaveLength(names.filter((name) => name.includes('#')).length);
		const xs = [...drawn.content.matchAll(/<path[^>]*data-name="accidentals\.sharp"[^>]*>/g)].map(([tag]) =>
			Number(/ d="M\s*(-?[\d.]+)/.exec(tag)![1]),
		);
		const left = Math.min(...chord!.map((head) => head.left), ...xs);
		expect(left).toBeGreaterThan(first![0]!.right);
		if (names.length === 2) expect(chord![0]!.right).toBeLessThanOrEqual(chord![1]!.left + 0.5);
	});

	it('曲中的速度變更標在譜線上方', async () => {
		const project = staffProject([[[note('C')]], [[note('C', {}, 6)]]]);
		project.global.measures[1]!.tempo = { beat: '4.', bpm: 63 };
		await loadStaffBuilder();
		for (const svg of [renderPartPagesSvg(project, 0).join(''), renderScorePagesSvg(project).join('')]) {
			expect(svg.split('>♩. = 63<')).toHaveLength(2);
			const hits = [...svg.matchAll(/class="staff-hit"[^>]* y="([^"]+)"/g)].map((m) => Number(m[1]));
			expect(textAt(svg, '♩. = 63').y).toBeLessThan(Math.min(...hits));
		}
	});

	it('三連音中間的倚音不影響連音括弧', async () => {
		const tuplet = { actual: 3, normal: 2, id: 't' };
		const third = (step: Step) => note(step, { duration: '8', tuplet });
		const grace = note('G', { grace: true, duration: '16' });
		const svg = await render(
			staffProject([[[grace, third('C'), grace, third('D'), third('E'), note('F'), note('G'), note('A')]]]),
		);
		expect(noteheads(svg)).toBe(8);
		expect(svg).toContain('>3</tspan>');
	});

	it.each([
		['accent'],
		['staccato'],
		['tenuto'],
		['marcato'],
		['fermata'],
		['trill'],
		['mordent'],
		['turn'],
		['tremolo'],
	])('%s 可在五線譜上顯示', async (attr) => {
		const isOrnament = ['trill', 'mordent', 'turn'].includes(attr);
		const marked = note('C', {
			tremolo: attr === 'tremolo' ? 3 : 0,
			ornaments: isOrnament ? [attr] : [],
			articulations: isOrnament || attr === 'tremolo' ? [] : [attr],
		});
		const svg = await render(staffProject([[[marked, note('D'), note('E'), note('F')]]]));
		expect(svg.split(`data-select-type="articulation"`)).toHaveLength(2);
		expect(svg).toContain(`data-attr="${attr}"`);
	});

	it('高音的記號往上讓開，行高跟著增加；第二聲部的記號放在譜表下方', async () => {
		const mk = (octave: number) => [
			note('C', { techniques: ['滑'] }, octave),
			note('D'),
			note('E'),
			note('F'),
		];
		const low = await render(staffProject([[mk(4)]]));
		const high = await render(staffProject([[mk(7)]]));
		const gap = (svg: string) => staffFrame(svg).top - textAt(svg, '滑').y;
		expect(gap(high)).toBeGreaterThan(gap(low) + 15);
		expect(staffFrame(high).top).toBeGreaterThan(staffFrame(low).top + 15);

		const lower = [note('C', { techniques: ['挑'] }, 4), note('D'), note('E'), note('F')];
		const two = await render(staffProject([[mk(5), lower]]));
		expect(textAt(two, '挑').y).toBeGreaterThan(staffFrame(two).bottom);
	});

	it('相鄰指法重疊時往上錯開，不推動音符', async () => {
		const mk = (text: string) =>
			Array.from({ length: 8 }, (_, i) =>
				note('G', { duration: '8', techniques: [i % 2 ? `${text}乙` : `${text}甲`] }),
			);
		const long = '很長的指法說明';
		const project = staffProject(Array.from({ length: 4 }, () => [mk(long)]));
		const svg = await render(project);
		expect(textAt(svg, `${long}甲`).y).not.toBe(textAt(svg, `${long}乙`).y);
		const short = await render(staffProject(Array.from({ length: 4 }, () => [mk('')])));
		const at0 = (s: string) => /data-at0-x="([\d.]+)"/.exec(s)![1];
		expect(at0(svg)).toBe(at0(short));
	});

	it('占滿小節的休止符置中，延長記號跟著置中', async () => {
		const svg = await render(staffProject([[[createRestEvent('1', 0, { articulations: ['fermata'] })]]]));
		const cx = Number(/<circle cx="([\d.]+)"/.exec(svg)![1]);
		const m = /data-measure-no="1"><rect x="([\d.]+)"[^>]*? width="([\d.]+)"/.exec(svg)!;
		expect(Math.abs(cx - (Number(m[1]) + Number(m[2]) / 2))).toBeLessThan(5);
	});
});

describe('Ticket 11 五線譜大小', () => {
	it('預設跟著音符字級，單獨調整後不再連動，並隨專案檔保存', async () => {
		const project = staffProject([[[note('C'), note('D'), note('E'), note('F')]]]);
		setCategoryStyle(project, 'note', { size: 15 });
		expect(resolveStyles(project.styles).staff.size).toBe(15);
		expect(staffFrame(await render(project)).scale).toBeCloseTo((STAFF_BASE_SCALE * 15) / 12.5, 3);

		setCategoryStyle(project, 'staff', { size: 20 });
		setCategoryStyle(project, 'note', { size: 10 });
		expect(staffFrame(await render(project)).scale).toBeCloseTo((STAFF_BASE_SCALE * 20) / 12.5, 3);

		const reopened = parseJianpuProjectJson(JSON.stringify(project));
		expect(resolveStyles(reopened.styles).staff.size).toBe(20);
	});

	it('放大後記號、譜表與占寬一起放大，輸出不含無效值', async () => {
		const events = [
			note('C', { techniques: ['滑'], articulations: ['fermata'] }),
			note('D', { lyrics: [lyric('春')] }),
			note('E'),
			note('F'),
		];
		const project = staffProject([[events], [events]]);
		const normal = await render(project);
		setCategoryStyle(project, 'staff', { size: 25 });
		const large = await render(project);
		expect(large).not.toMatch(/NaN|undefined|Infinity/);
		expect(textAt(large, '滑').size).toBeCloseTo(textAt(normal, '滑').size * 2, 1);
		const height = (svg: string) => staffFrame(svg).bottom - staffFrame(svg).top;
		expect(height(large)).toBeCloseTo(height(normal) * 2, 0);
		expect(textAt(large, '春').y).toBeGreaterThan(staffFrame(large).bottom);

		const out = exportBundleWithMupdf(
			buildExportPayload(project, 0, {
				format: 'pdf',
				dpi: 150,
				svgOutline: false,
				scope: 'current',
			}),
		);
		expect(new TextDecoder('latin1').decode(out.data.slice(0, 5))).toBe('%PDF-');
	});
});
