import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { isMultiRest } from './multi-rest';
import { projectToMusicXml } from './musicxml';
import { parseJianpuProjectJson } from './score-import';
import type { JianpuProject } from './types';
import { createWorkspace, type Workspace } from './workspace';

const RESTING = 1;
/** 六小節；第二分部的第 2 到 5 小節為數小節休止。 */
const sample = (): Promise<JianpuProject> =>
	abcToProject(
		'X:1\nT:t\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\nV:1\nV:2\n[V:1] C4 | C4 | C4 | C4 | C4 | C4 |]\n[V:2] C4 | Z4 | C4 |]\n',
	);

async function openScore(measureNo: number): Promise<Workspace> {
	const ws = createWorkspace();
	ws.loadProject(await sample());
	ws.setViewMode('score');
	ws.setSelection({ kind: 'pitch', partIdx: RESTING, measureNo, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
	return ws;
}
const projectOf = (ws: Workspace): JianpuProject => ws.getSnapshot().project!;
/** 各段數小節休止：開頭小節號與長度。 */
const rests = (project: JianpuProject): string[] =>
	project.parts[RESTING]!.measures.filter(isMultiRest).map((m) => `${m.no}x${m.multiRest}`);

describe('在總譜的數小節休止上編輯', () => {
	it.each([
		[2, ['3x3']],
		[3, ['4x2']],
		[5, ['2x3']],
	])('第 %i 小節加上和弦名稱後，畫面與匯出都看得到', async (no, left) => {
		const ws = await openScore(no);
		expect(ws.executeContextAction({ type: 'editChordName', value: 'Am7' })).toBe(true);
		const project = projectOf(ws);
		expect(rests(project)).toEqual(left);
		expect(renderScorePagesSvg(project).join('')).toContain('>Am7<');
		expect(renderPartPagesSvg(project, RESTING).join('')).toContain('>Am7<');
		expect(projectToFullAbc(project)).toContain('"Am7"');
		expect(projectToMusicXml(project)).toContain('<root-step>A</root-step>');
		expect(ws.getSnapshot().beatIssues).toEqual([]);
	});

	it('力度在畫面與匯出都看得到', async () => {
		const ws = await openScore(3);
		ws.executeContextAction({ type: 'dynamic', text: 'mf' });
		const project = projectOf(ws);
		expect(renderScorePagesSvg(project).join('')).toContain('>mf<');
		expect(renderPartPagesSvg(project, RESTING).join('')).toContain('>mf<');
		expect(projectToMusicXml(project)).toContain('<mf/>');
	});

	it.each([
		['縮短時值', 2, '-'],
		['縮短時值', 3, '-'],
		['加附點', 3, '.'],
		['插入音符（插入模式後按 1）', 3, ['Insert', '1']],
		['刪除休止符', 3, 'Delete'],
	])('%s（第 %i 小節）時拆開休止，拍數不合照常標示', async (_, no, keys) => {
		const ws = await openScore(no);
		const pressed = (Array.isArray(keys) ? keys : [keys]).map((k) => ws.pressKey(k));
		expect(pressed.at(-1)!.mutated).toBe(true);
		expect(ws.getSnapshot().beatIssues.map(({ issue }) => issue.measureNo)).toEqual([no]);
		expect(rests(projectOf(ws))).toEqual(no === 2 ? ['3x3'] : ['4x2']);
	});

	it('延長記號與歌詞也會拆開休止', async () => {
		const fermata = await openScore(3);
		fermata.pressKey({ key: 'f', code: 'KeyF' });
		expect(rests(projectOf(fermata))).toEqual(['4x2']);
		const lyric = await openScore(3);
		lyric.openInlineEdit(lyric.getSnapshot().selection!);
		lyric.commitInlineEdit('啊');
		expect(rests(projectOf(lyric))).toEqual(['4x2']);
		expect(renderScorePagesSvg(projectOf(lyric)).join('')).toContain('>啊<');
	});

	it('只選取或沒有改變時不拆開', async () => {
		const ws = await openScore(3);
		const before = structuredClone(projectOf(ws));
		expect(ws.executeContextAction({ type: 'editChordName', value: '' })).toBe(false);
		expect(ws.pressKey('0').mutated).toBe(false);
		ws.pressKey('ArrowRight');
		expect(projectOf(ws)).toEqual(before);
	});

	it('復原與重做一次還原整個動作', async () => {
		const ws = await openScore(3);
		const before = structuredClone(projectOf(ws));
		ws.executeContextAction({ type: 'editChordName', value: 'Am7' });
		const after = structuredClone(projectOf(ws));
		ws.undo();
		expect(projectOf(ws)).toEqual(before);
		ws.redo();
		expect(projectOf(ws)).toEqual(after);
	});
});

it('開啟舊存檔時，休止中看不到的記號會顯示出來', async () => {
	const project = await sample();
	project.parts[RESTING]!.measures[2]!.voices[0]!.events[0]!.chordName = 'Am7';
	project.parts[RESTING]!.measures[4]!.dynamics.push({ at: 0, text: 'mf' });
	const opened = parseJianpuProjectJson(JSON.stringify(project));
	expect(opened.parts[RESTING]!.measures.map((m) => m.multiRest)).toEqual([
		null,
		null,
		null,
		null,
		null,
		null,
	]);
	const svg = renderScorePagesSvg(opened).join('');
	expect(svg).toContain('>Am7<');
	expect(svg).toContain('>mf<');
});
