import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { groupGrandStaffCommand } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart } from './project-builder';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject, NoteEvent, PartMeasure } from './types';

/**
 * 五線譜與大譜表的排版基準（票 00）。
 *
 * 在搬移 `jianpu.ts` 之前建立，用來保護搬移過程：這裡記錄的是搬移前的輸出，
 * 不代表版面要改變。`__baselines__/` 的既有檔案不在此變動。
 */

const note = (
	step: 'C' | 'D' | 'E' | 'G',
	octave: number,
	duration: NoteEvent['duration'] = '4',
): NoteEvent => createNoteEvent({ type: 'note', pitches: [{ step, octave, alter: 0 }], duration });
const quarters = (octave: number): NoteEvent[] => [0, 1, 2, 3].map(() => note('C', octave));
const halves = (octave: number): NoteEvent[] => [note('E', octave, '2'), note('G', octave, '2')];
const sharpHalf = (octave: number): NoteEvent[] => [
	createNoteEvent({ type: 'note', pitches: [{ step: 'F', octave, alter: 1 }], duration: '2' }),
	note('D', octave, '2'),
];

/** 依列建立專案；每列為一個分部，每欄為一小節的音符。 */
function project(rows: NoteEvent[][][]): JianpuProject {
	const count = rows[0]!.length;
	return buildJianpuProject({
		meta: { title: '五線譜基準', composer: '', source: '', sourceApp: '' },
		globalMeasures: Array.from({ length: count }, (_, i) => ({
			no: i + 1,
			time: [4, 4] as [number, number],
			key: 0,
			tempo: null,
			barLeft: 'normal' as const,
			barRight: i === count - 1 ? ('final' as const) : ('normal' as const),
			volta: null,
			section: null,
		})),
		parts: rows.map((row, p) =>
			createPart({
				id: `p${p + 1}`,
				name: `分部${p + 1}`,
				measures: row.map((events, i): PartMeasure => ({
					no: i + 1,
					multiRest: null,
					voices: [{ events: structuredClone(events) }],
					dynamics: [],
					texts: [],
				})),
			}),
		),
	});
}

/** 單一五線譜分部（高音譜號）加上一個簡譜分部。 */
function singleStaffProject(): JianpuProject {
	const proj = project([
		[quarters(5), halves(5), sharpHalf(5)],
		[halves(4), quarters(4), halves(4)],
	]);
	setPartNotationCommand(proj, 0, { notation: 'staff', clef: 'treble' });
	return proj;
}

/** 大譜表（高音與低音兩個五線譜分部）加上一個簡譜分部。 */
function grandStaffProject(): JianpuProject {
	const proj = project([
		[quarters(5), halves(5), sharpHalf(5)],
		[halves(3), quarters(3), halves(3)],
		[halves(4), quarters(4), halves(4)],
	]);
	setPartNotationCommand(proj, 0, { notation: 'staff', clef: 'treble' });
	setPartNotationCommand(proj, 1, { notation: 'staff', clef: 'bass' });
	groupGrandStaffCommand(proj, 0);
	return proj;
}

/** 每個標籤獨立一行，版面改變時才看得出差異。 */
const format = (pages: string[]): string => `${pages.join('\n').replaceAll('><', '>\n<')}\n`;

describe('五線譜排版基準（票 00）', () => {
	beforeAll(async () => {
		await loadStaffBuilder();
	});

	it('分譜：單一五線譜分部與簡譜分部並存', async () => {
		const proj = singleStaffProject();
		await expect(format(renderPartPagesSvg(proj, 0))).toMatchFileSnapshot(
			'./__baselines__/staff-part-view.svg',
		);
	});

	it('總譜：單一五線譜分部與簡譜分部並存', async () => {
		const proj = singleStaffProject();
		await expect(format(renderScorePagesSvg(proj))).toMatchFileSnapshot(
			'./__baselines__/staff-score-view.svg',
		);
	});

	it('分譜：大譜表（兩個五線譜分部）', async () => {
		const proj = grandStaffProject();
		await expect(format(renderPartPagesSvg(proj, 0))).toMatchFileSnapshot(
			'./__baselines__/grand-staff-part-view.svg',
		);
	});

	it('總譜：大譜表（兩個五線譜分部）加上簡譜分部', async () => {
		const proj = grandStaffProject();
		await expect(format(renderScorePagesSvg(proj))).toMatchFileSnapshot(
			'./__baselines__/grand-staff-score-view.svg',
		);
	});
});
