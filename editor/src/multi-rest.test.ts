import { describe, expect, it } from 'vitest';
import { projectToFullAbc } from './abc';
import { abcToProject } from './abc-import';
import { moveNoteSelection, type EditorSelection } from './editor';
import { groupGrandStaffCommand } from './grand-staff';
import { renderPartPagesSvg } from './jianpu';
import { isMultiRest, measureColumns, restLength } from './multi-rest';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import { buildPlaybackTimeline } from './playback';
import type { GlobalMeasure, JianpuProject, PartMeasure } from './types';
import { createWorkspace } from './workspace';

const HEAD = 'X:1\nT:t\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\nV:1\nV:2\n';
/** 六小節；第二分部的第 2 到 5 小節為數小節休止。 */
const sample = (
	upper = 'C4 | C4 | C4 | C4 | C4 | C4 |]',
	lower = 'C4 | Z4 | C4 |]',
	time = '4/4',
): Promise<JianpuProject> =>
	abcToProject(`${HEAD.replace('4/4', time)}[V:1] ${upper}
[V:2] ${lower}
`);
const RESTING = 1;

/** 分譜各欄的起始小節號；數小節休止加上 `x長度`。 */
const columns = (project: JianpuProject, partIdxs = [RESTING]): string[] =>
	measureColumns(
		project.global.measures,
		partIdxs.map((idx) => project.parts[idx]!),
	).map(({ globalMeasure, measures }) => {
		const length = restLength(measures[0]);
		return `${globalMeasure.no}${length > 1 ? `x${length}` : ''}`;
	});

describe('數小節休止在標記處斷開', () => {
	it.each<[string, Partial<GlobalMeasure>]>([
		['拍號', { time: [3, 4] }],
		['調號', { key: 2 }],
	])('%s改變時，前後都斷開', async (_, patch) => {
		const project = await sample();
		Object.assign(project.global.measures[3]!, patch);
		expect(columns(project)).toEqual(['1', '2x2', '4', '5', '6']);
	});

	it.each<[string, number, Partial<GlobalMeasure>]>([
		['速度', 4, { tempo: { beat: '4', bpm: 60 } }],
		['段落標題', 4, { section: 'A' }],
		['跳房', 4, { volta: '1' }],
		['左反覆', 4, { barLeft: 'repeatStart' }],
		['右反覆', 3, { barRight: 'repeatEnd' }],
		['雙小節線', 3, { barRight: 'double' }],
	])('%s', async (_, no, patch) => {
		const project = await sample();
		const measure = project.global.measures[no - 1]!;
		const original = { ...measure };
		Object.assign(measure, patch);
		expect(columns(project)).toEqual(['1', '2x2', '4x2', '6']);
		// 只影響顯示，移除標記後合併回來
		Object.assign(measure, original);
		expect(columns(project)).toEqual(['1', '2x4', '6']);
	});

	it.each<[string, Partial<PartMeasure>]>([
		['手動換行', { manualBreak: true }],
		['手動換頁', { pageBreak: true }],
	])('%s只影響該分部', async (_, patch) => {
		const project = await sample('C4 | Z4 | C4 |]');
		Object.assign(project.parts[RESTING]!.measures[3]!, patch);
		expect(columns(project)).toEqual(['1', '2x2', '4x2', '6']);
		expect(columns(project, [0])).toEqual(['1', '2x4', '6']);
	});

	it('分部自訂的簡譜調性改變時斷開', async () => {
		const project = await sample();
		project.parts[RESTING]!.jianpuKey.push({ from: 4, mode: 'fixed', key: 2 });
		expect(columns(project)).toEqual(['1', '2x2', '4x2', '6']);
	});

	it('分譜顯示休止中間的段落標題，並在換頁處換頁', async () => {
		const project = await sample();
		project.global.measures[3]!.section = '尾聲';
		expect(renderPartPagesSvg(project, RESTING).join('')).toContain('尾聲');
		project.parts[RESTING]!.measures[3]!.pageBreak = true;
		expect(renderPartPagesSvg(project, RESTING)).toHaveLength(2);
	});

	it('合併的休止使用最後一小節的右側小節線，修改時也改在那裡', async () => {
		const project = await sample('C4 | C4 | C4 | C4 | C4 |]', 'C4 | Z4 |]');
		const rest = measureColumns(project.global.measures, [project.parts[RESTING]!])[1]!;
		expect(rest.globalMeasure).toMatchObject({ no: 2, barRight: 'final' });

		const ws = createWorkspace();
		ws.loadProject(project);
		ws.setActivePart(RESTING);
		const bars = (): string[] => ws.getSnapshot().project!.global.measures.map((m) => m.barRight);
		const hit: EditorSelection = { kind: 'barline', partIdx: RESTING, measureNo: 2, side: 'right' };
		ws.openContextMenu({ partIdx: RESTING, measureNo: 2, hit });
		ws.executeContextAction({ type: 'barline', side: 'right', kind: 'double' });
		expect(bars()).toEqual(['normal', 'normal', 'normal', 'normal', 'double']);
		ws.setSelection(hit);
		ws.executeContextAction({ type: 'deleteSelection' });
		expect(bars()).toEqual(['normal', 'normal', 'normal', 'normal', 'normal']);
	});
});

describe('以方向鍵移動選取', () => {
	const walk = (project: JianpuProject, dir: 1 | -1, inScore: boolean): number[] => {
		const from = dir > 0 ? 1 : 6;
		let sel: EditorSelection = {
			kind: 'pitch',
			partIdx: RESTING,
			measureNo: from,
			voiceIdx: 0,
			eventIdx: 0,
			pitchIdx: 0,
		};
		const visited = [from];
		for (let i = 0; i < 8; i += 1) {
			const next: EditorSelection | null = moveNoteSelection(project, sel, dir, false, inScore);
			if (!next || next === sel || next.kind !== 'pitch') break;
			visited.push(next.measureNo);
			sel = next;
		}
		return visited;
	};

	it('分譜跳過合併的休止，總譜逐小節停', async () => {
		const project = await sample();
		expect(walk(project, 1, false)).toEqual([1, 6]);
		expect(walk(project, -1, false)).toEqual([6, 1]);
		expect(walk(project, 1, true)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(walk(project, -1, true)).toEqual([6, 5, 4, 3, 2, 1]);
	});

	it('大譜表只停在展開的休止', async () => {
		const project = await sample('C4 | C4 | Z3 | C4 |]');
		groupGrandStaffCommand(project, 0);
		expect(columns(project, [0, 1])).toEqual(['1', '2', '3x3', '6']);
		expect(walk(project, 1, false)).toEqual([1, 2, 6]);
	});

	it('總譜中以多個休止符填滿的小節只停一次', async () => {
		const project = await sample(undefined, undefined, '5/4');
		expect(project.parts[RESTING]!.measures[2]!.voices[0]!.events).toHaveLength(2);
		expect(walk(project, 1, true)).toEqual([1, 2, 3, 4, 5, 6]);
		expect(walk(project, -1, true)).toEqual([6, 5, 4, 3, 2, 1]);
	});

	it('工作區依目前的檢視移動', async () => {
		const ws = createWorkspace();
		ws.loadProject(await sample());
		const press = (measureNo: number): number | null => {
			ws.setSelection({ kind: 'pitch', partIdx: RESTING, measureNo, voiceIdx: 0, eventIdx: 0, pitchIdx: 0 });
			ws.pressKey('ArrowRight');
			const { selection } = ws.getSnapshot();
			return selection?.kind === 'pitch' ? selection.measureNo : null;
		};
		ws.setActivePart(RESTING);
		expect(press(1)).toBe(6);
		ws.setViewMode('score');
		expect(press(1)).toBe(2);
	});
});

it('播放游標涵蓋休止的每一小節', async () => {
	const { cursors, sounds } = buildPlaybackTimeline(await sample(), { partIdx: RESTING });
	expect(cursors.map((c) => c.measureNo)).toEqual([1, 2, 3, 4, 5, 6]);
	expect(sounds).toHaveLength(2);
});

describe('匯出休止中間的標記', () => {
	const marked = async (): Promise<JianpuProject> => {
		const project = await sample();
		const { measures } = project.global;
		measures[3]!.time = [2, 4];
		measures[4]!.time = [2, 4];
		measures[3]!.barLeft = 'repeatStart';
		measures[4]!.barRight = 'repeatEnd';
		return project;
	};
	const skeleton = (project: JianpuProject): unknown =>
		project.global.measures.map(({ time, barLeft, barRight }) => ({ time, barLeft, barRight }));

	it('ABC 在標記處分段，兩個分部的反覆與拍號一致', async () => {
		const project = await marked();
		expect(projectToFullAbc(project)).toContain('Z2 |: [M:2/4] Z2 :|');
		// 只匯出休止的分部，標記也不會遺失
		project.parts.shift();
		const back = await abcToProject(projectToFullAbc(project));
		expect(skeleton(back)).toEqual(skeleton(project));
	});

	it('MusicXML 的休止小節數在標記處分段', async () => {
		const project = await marked();
		const xml = projectToMusicXml(project);
		expect([...xml.matchAll(/<multiple-rest>(\d+)</g)].map((m) => m[1])).toEqual(['2', '2']);
		const back = musicXmlBytesToProject(new TextEncoder().encode(xml));
		expect(skeleton(back)).toEqual(skeleton(project));
	});

	it('換行與換頁不影響匯出', async () => {
		const project = await sample();
		project.parts[RESTING]!.measures[3]!.pageBreak = true;
		expect(projectToFullAbc(project)).toContain('Z4');
		expect(projectToMusicXml(project)).toContain('<multiple-rest>4<');
		expect(project.parts[RESTING]!.measures.filter(isMultiRest)).toHaveLength(1);
	});
});
