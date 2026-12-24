import { describe, expect, it } from 'vitest';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import type { DurationValue, GlobalMeasure, JianpuProject, NoteEvent, PartMeasure, PitchStep } from './types';

/**
 * 簡譜排版的 SVG 基準。
 *
 * 純重構時輸出必須逐字相同；刻意改變版面的 ticket 才可用 `vitest run -u` 更新，並在提交中說明原因。
 */

function note(step: PitchStep, duration: DurationValue, extra: Partial<NoteEvent> = {}): NoteEvent {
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
		lyrics: [],
		grace: false,
		...extra,
	};
}

const sharp = (step: PitchStep): Partial<NoteEvent> => ({ pitches: [{ step, octave: 4, alter: 1 }] });
const lyric = (text: string): Partial<NoteEvent> => ({ lyrics: [{ verse: 1, text, syllabic: 'single' }] });
const triplet = { tuplet: { actual: 3, normal: 2, id: 't1' } };
const rest = (duration: DurationValue, extra: Partial<NoteEvent> = {}): NoteEvent =>
	note('C', duration, { type: 'rest', pitches: [], ...extra });

function measure(no: number, voices: NoteEvent[][], extra: Partial<PartMeasure> = {}): PartMeasure {
	return {
		no,
		multiRest: null,
		voices: voices.map((events) => ({ events })),
		dynamics: [],
		texts: [],
		...extra,
	};
}

function makeProject(): JianpuProject {
	const measures: GlobalMeasure[] = [1, 2, 3, 4, 5, 6].map((no) => ({
		no,
		time: no >= 5 ? [3, 4] : [4, 4],
		key: no >= 4 ? 2 : 0,
		tempo: null,
		barLeft: no === 2 ? 'repeatStart' : 'normal',
		barRight: no === 3 ? 'repeatEnd' : no === 6 ? 'final' : 'normal',
		volta: null,
		section: null,
	}));
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '排版基準', composer: '', source: 'baseline', sourceApp: 'test' },
		global: { measures },
		parts: [
			{
				id: 'p1',
				name: '梆笛',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					measure(1, [
						[
							note('C', '4', { dots: 1, ...lyric('春') }),
							note('D', '8', sharp('D')),
							note('E', '2', lyric('風吹過來')),
						],
						[note('G', '8'), note('A', '8'), note('G', '4'), rest('2')],
					]),
					measure(2, [
						[
							note('E', '8', { ...triplet, ...lyric('一') }),
							note('F', '8', { ...triplet, ...sharp('F'), ...lyric('二') }),
							note('G', '8', { ...triplet, ...lyric('三') }),
							note('A', '16', { grace: true, ...sharp('A') }),
							note('B', '4', { techniques: ['輪指'] }),
							note('C', '2', { dots: 0, articulations: ['fermata'] }),
						],
					]),
					measure(3, [[note('C', '1', { ...sharp('C'), ...lyric('長') })]], {
						dynamics: [{ at: 0, text: 'mf' }],
					}),
					measure(4, [
						[
							note('C', '16', sharp('C')),
							note('D', '16', sharp('D')),
							note('C', '16'),
							note('D', '16'),
							note('E', '8', { dots: 1 }),
							note('F', '16', sharp('F')),
							note('G', '2', {
								type: 'chord',
								pitches: [
									{ step: 'G', octave: 4, alter: 1 },
									{ step: 'B', octave: 4, alter: 0 },
								],
							}),
						],
					]),
					measure(5, [], { multiRest: 2 }),
				],
			},
			{
				id: 'p2',
				name: '二胡',
				octaveBase: 'C4',
				octaveShift: 0,
				jianpuKey: [{ from: 1, mode: 'follow' }],
				measures: [
					measure(1, [[rest('1', lyric('啊'))]]),
					measure(2, [[note('C', '2', { dots: 1 }), note('D', '4')]]),
					measure(3, [[note('E', '4'), note('F', '4'), note('G', '4'), note('A', '4')]]),
					measure(4, [[note('E', '2'), note('F', '2')]]),
					measure(5, [[note('C', '32'), note('D', '32'), note('E', '16'), note('F', '8'), note('G', '2')]]),
					measure(6, [[]]),
				],
			},
		],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'auto' },
	};
}

/** 每個標籤獨立一行，版面改變時才看得出差異。 */
const format = (pages: string[]): string => `${pages.join('\n').replaceAll('><', '>\n<')}\n`;

describe('簡譜排版 SVG 基準', () => {
	it('分譜：多聲部、連音、歌詞、倚音、反覆與數小節休止', async () => {
		await expect(format(renderPartPagesSvg(makeProject(), 0))).toMatchFileSnapshot(
			'./__baselines__/part-view.svg',
		);
	});

	it('總譜：不同節奏的分部、展開休止與隱藏歌詞', async () => {
		const project = makeProject();
		project.parts[1]!.showLyricsInScore = false;
		await expect(format(renderScorePagesSvg(project))).toMatchFileSnapshot('./__baselines__/score-view.svg');
	});

	it('放大音符且固定每行小節數時的擁擠版面', async () => {
		const project = makeProject();
		project.styles = { note: { size: 18 }, chord: { size: 24 }, lyric: { size: 14 } };
		project.layout = { ...project.layout, lineBreakMode: 'fixed', barsPerLine: 4 };
		await expect(format(renderPartPagesSvg(project, 0))).toMatchFileSnapshot('./__baselines__/crowded.svg');
	});
});
