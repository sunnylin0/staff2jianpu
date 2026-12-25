import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import { validatePartBeats } from './editor';
import { deleteMeasureCommand, insertMeasureCommand } from './skeleton-edit';
import { clearMeasuresCommand, copyMeasures, pasteMeasuresCommand } from './measure-clipboard';
import { mergeIncomingPartsIntoProject, mergeLengthNote, compareProjectSkeletons } from './multipart';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import type { JianpuProject } from './types';

const HEAD = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\n';
const WITH_REST = `${HEAD}V:1\nV:2\n[V:1] C D E F | Z3 | G A B c | c B A G |]\n[V:2] E4 | F4 | G4 | A4 | B4 | c4 |]\n`;

const viaXml = (project: JianpuProject): JianpuProject =>
	musicXmlBytesToProject(new TextEncoder().encode(projectToMusicXml(project)));

/** 每小節的音名，`r` 為休止、空字串為沒有內容；合併的休止加上 `(n)`。 */
const content = (project: JianpuProject, partIdx = 0): string[] =>
	project.parts[partIdx]!.measures.map(
		(m) =>
			`${m.multiRest ? `(${m.multiRest})` : ''}${m.voices.map((v) => v.events.map((ev) => ev.pitches[0]?.step ?? 'r').join('')).join('|')}`,
	);
const expectAligned = (project: JianpuProject): void => {
	const nos = project.global.measures.map((m) => m.no);
	for (const part of project.parts) expect(part.measures.map((m) => m.no)).toEqual(nos);
};
const issues = (project: JianpuProject): string[] =>
	project.parts.flatMap((p, i) =>
		validatePartBeats(project.global.measures, p).map((b) => `${i}:${b.measureNo}`),
	);

describe.each([
	['ABC', () => abcToProject(WITH_REST)],
	['MusicXML', async () => viaXml(await abcToProject(WITH_REST))],
] as const)('%s 匯入數小節休止', (_, load) => {
	it('休止蓋住的小節也保存，並填整小節休止', async () => {
		const project = await load();
		expectAligned(project);
		expect(content(project)).toEqual(['CDEF', '(3)r', 'r', 'r', 'GABC', 'CBAG']);
		expect(issues(project)).toEqual([]);
	});

	it('增刪、貼上、清空後內容都在正確的小節，匯出再匯回一致', async () => {
		const cases: Array<[(p: JianpuProject) => boolean, string[]]> = [
			[(p) => insertMeasureCommand(p, 5), ['CDEF', '(3)r', 'r', 'r', 'GABC', '', 'CBAG']],
			[(p) => insertMeasureCommand(p, 2), ['CDEF', '(4)r', 'r', 'r', 'r', 'GABC', 'CBAG']],
			[(p) => deleteMeasureCommand(p, 5), ['CDEF', '(3)r', 'r', 'r', 'CBAG']],
			[(p) => deleteMeasureCommand(p, 3), ['CDEF', '(2)r', 'r', 'GABC', 'CBAG']],
			[
				(p) => clearMeasuresCommand(p, { partIdxs: [0], fromNo: 5, toNo: 5 }),
				['CDEF', '(3)r', 'r', 'r', '', 'CBAG'],
			],
			[
				(p) => {
					const clip = copyMeasures(p, { partIdxs: [0], fromNo: 5, toNo: 5 });
					return pasteMeasuresCommand(p, clip, [0], 3);
				},
				['CDEF', 'r', 'GABC', 'r', 'GABC', 'CBAG'],
			],
		];
		for (const [edit, expected] of cases) {
			const project = await load();
			expect(edit(project)).toBe(true);
			expectAligned(project);
			expect(content(project)).toEqual(expected);
			const notes = (p: JianpuProject): string[] => content(p).map((m) => m.replace(/[^A-G]/g, ''));
			expect(notes(viaXml(project))).toEqual(notes(project));
			expect(notes(await abcToProject(projectToFullAbc(project)))).toEqual(notes(project));
		}
	});
});

describe('休止蓋住的小節', () => {
	it('複製其中一小節貼上，或貼音符到中間，都不會少拍', async () => {
		const project = await abcToProject(WITH_REST);
		const rest = copyMeasures(project, { partIdxs: [0], fromNo: 3, toNo: 3 });
		pasteMeasuresCommand(project, rest, [0], 6);
		const notes = copyMeasures(project, { partIdxs: [0], fromNo: 1, toNo: 1 });
		pasteMeasuresCommand(project, notes, [0], 3);
		expect(content(project)).toEqual(['CDEF', 'r', 'CDEF', 'r', 'GABC', 'r']);
		expect(issues(project)).toEqual([]);
	});

	it('依各小節拍號填休止，無法以單一時值表示時分成多個', async () => {
		const project = await abcToProject(`${HEAD}C D E F | [M:5/4] Z2 | [M:3/4] Z2 |]`);
		const durations = project.parts[0]!.measures.map((m) =>
			m.voices[0]!.events.map((ev) => `${ev.duration}${'.'.repeat(ev.dots)}`).join(' '),
		);
		expect(durations.slice(1)).toEqual(['1 4', '1 4', '2.', '2.']);
		expect(issues(project)).toEqual([]);
	});

	it('同一譜表的其他聲部有音符時不合併，音符不會遺失', async () => {
		const project = await abcToProject(
			`${HEAD}%%score (1 2)\nV:1\nV:2\n[V:1] C4 | Z3 | c4 |]\n[V:2] C4 | D4 | E4 | F4 | G4 |]\n`,
		);
		expectAligned(project);
		expect(content(project)).toEqual(['C|C', 'r|D', 'r|E', 'r|F', 'C|G']);
	});
});

describe('合併小節數不同的分部', () => {
	const melody = (count: number): Promise<JianpuProject> =>
		abcToProject(`${HEAD}${Array.from({ length: count }, () => 'C D E F').join(' | ')} |]`);

	it('較短的分部補整小節休止到曲尾', async () => {
		const project = await melody(4);
		const incoming = await melody(2);
		const report = compareProjectSkeletons(project, incoming);
		expect(mergeLengthNote(report)).toBe('合併後較短的分部會在後面補 2 小節休止。');
		mergeIncomingPartsIntoProject(project, incoming);
		expectAligned(project);
		expect(content(project, 1)).toEqual(['CDEF', 'CDEF', 'r', 'r']);
		expect(issues(project)).toEqual([]);
		insertMeasureCommand(project, 1);
		expect(content(project, 1)).toEqual(['CDEF', '', 'CDEF', 'r', 'r']);
	});

	it('較長的分部使全曲延長，其他分部補休止，終止線移到新的曲尾', async () => {
		const project = await melody(2);
		project.layout.scoreLineStarts = [1, 2];
		const incoming = await abcToProject(`${HEAD}c4 | c4 | [K:G] [M:3/4] G3 | A3 |]`);
		expect(mergeLengthNote(compareProjectSkeletons(project, incoming))).toBe(
			'合併後全曲會延長為 4 小節，原有的分部在後面補休止。',
		);
		mergeIncomingPartsIntoProject(project, incoming);
		expectAligned(project);
		expect(content(project)).toEqual(['CDEF', 'CDEF', 'r', 'r']);
		expect(content(project, 1)).toEqual(['C', 'C', 'G', 'A']);
		expect(project.global.measures.map((m) => [m.time[0], m.key, m.barRight])).toEqual([
			[4, 0, 'normal'],
			[4, 0, 'normal'],
			[3, 1, 'normal'],
			[3, 1, 'final'],
		]);
		expect(issues(project)).toEqual([]);
		// 來源專案不受影響
		expect(incoming.global.measures).toHaveLength(4);
	});

	it('小節數相同時不提示', async () => {
		expect(mergeLengthNote(compareProjectSkeletons(await melody(2), await melody(2)))).toBeNull();
	});
});
