import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { setMeasureSkeletonCommand, validatePartBeats } from './editor';
import { measureColumns, restLength } from './multi-rest';
import type { JianpuProject } from './types';

const load = (body: string): Promise<JianpuProject> =>
	abcToProject(`X:1\nT:t\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\n${body}\n`);
const times = (project: JianpuProject): string[] => project.global.measures.map((m) => m.time.join('/'));
const keys = (project: JianpuProject): number[] => project.global.measures.map((m) => m.key);
const issues = (project: JianpuProject, partIdx = 0): number[] =>
	validatePartBeats(project.global.measures, project.parts[partIdx]!).map((issue) => issue.measureNo);
/** 每小節第一聲部的內容，如 `C1 r2.`。 */
const content = (project: JianpuProject, partIdx = 0): string[] =>
	project.parts[partIdx]!.measures.map((m) =>
		m.voices[0]!.events.map((ev) => `${ev.pitches[0]?.step ?? 'r'}${ev.duration}${'.'.repeat(ev.dots)}`).join(
			' ',
		),
	);

describe('改拍號', () => {
	it('數小節休止中間改拍號：4/4 休 4 小節變成 4/4 休 2、2/4 休 2', async () => {
		const project = await load('Z4 |]');
		expect(setMeasureSkeletonCommand(project, 3, { time: [2, 4] })).toBe(true);
		expect(times(project)).toEqual(['4/4', '4/4', '2/4', '2/4']);
		const columns = measureColumns(project.global.measures, [project.parts[0]!]);
		expect(columns.map((c) => [c.globalMeasure.no, restLength(c.measures[0])])).toEqual([
			[1, 2],
			[3, 2],
		]);
		expect(content(project)).toEqual(['r1', 'r1', 'r2', 'r2']);
		expect(issues(project)).toEqual([]);
	});

	it('延續到下一個原有的拍號變更之前，再改回來只影響後面', async () => {
		const project = await load('C4 | C4 | C4 | C4 | [M:3/4] C3 | C3 |]');
		setMeasureSkeletonCommand(project, 2, { time: [6, 8] });
		expect(times(project)).toEqual(['4/4', '6/8', '6/8', '6/8', '3/4', '3/4']);
		setMeasureSkeletonCommand(project, 3, { time: [4, 4] });
		expect(times(project)).toEqual(['4/4', '6/8', '4/4', '4/4', '3/4', '3/4']);
		expect(setMeasureSkeletonCommand(project, 3, { time: [4, 4] })).toBe(false);
	});

	it('有音符的小節不更動，拍數不合時標示；單獨的整小節休止換成新長度', async () => {
		const project = await load(
			'V:1\nV:2\n[V:1] C4 | C4 | z4 | z2 z2 | z3 |]\n[V:2] C4 | z4 | C4 | C4 | C4 |]',
		);
		setMeasureSkeletonCommand(project, 2, { time: [3, 4] });
		expect(content(project)).toEqual(['C1', 'C1', 'r2.', 'r2.', 'r2.']);
		expect(issues(project)).toEqual([2]);
		expect(content(project, 1)).toEqual(['C1', 'r2.', 'C1', 'C1', 'C1']);
		expect(issues(project, 1)).toEqual([3, 4, 5]);
	});

	it('原本不足拍、空白，或帶有力度與和弦名稱的休止小節不更動', async () => {
		const project = await load('C4 | z2 | z4 | z4 | C4 |]');
		const { measures } = project.parts[0]!;
		measures[2]!.dynamics = [{ at: 0, text: 'p' }];
		measures[3]!.voices[0]!.events[0]!.chordName = 'Am';
		measures[4]!.voices = [{ events: [] }];
		setMeasureSkeletonCommand(project, 2, { time: [3, 4] });
		expect(content(project)).toEqual(['C1', 'r2', 'r1', 'r1', '']);
	});
});

describe('改調號', () => {
	it('延續到下一個原有的調號變更之前，音高不變', async () => {
		const project = await load('C4 | C4 | C4 | [K:F] C4 | C4 |]');
		const parts = structuredClone(project.parts);
		expect(setMeasureSkeletonCommand(project, 2, { key: 2 })).toBe(true);
		expect(keys(project)).toEqual([0, 2, 2, -1, -1]);
		expect(project.parts).toEqual(parts);
	});
});

it('速度、小節線、段落標題與跳房只改該小節', async () => {
	const project = await load('C4 | C4 | C4 |]');
	setMeasureSkeletonCommand(project, 2, {
		tempo: { beat: '4', bpm: 60 },
		barRight: 'double',
		section: 'A',
		volta: '1',
	});
	expect(project.global.measures[2]).toMatchObject({
		tempo: null,
		barRight: 'final',
		section: null,
		volta: null,
	});
});
