import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import {
	deleteSelectionCommand,
	insertNoteAfterCommand,
	setDynamicCommand,
	type EditorSelection,
} from './editor';
import { renderPartPagesSvg } from './jianpu';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';
import type { JianpuProject, PartMeasure } from './types';
import { createWorkspace } from './workspace';

const example = (): Promise<JianpuProject> => abcToProject('X:1\nM:4/4\nL:1/4\nK:C\nC2 D E | F G A z |]');
const first = (project: JianpuProject): PartMeasure => project.parts[0]!.measures[0]!;
const noteAt = (eventIdx: number, measureNo = 1): Extract<EditorSelection, { kind: 'pitch' }> => ({
	kind: 'pitch',
	partIdx: 0,
	measureNo,
	voiceIdx: 0,
	eventIdx,
	pitchIdx: 0,
});

describe('力度編輯', () => {
	it('在音符下方新增；點不同的更換並保留位置，點相同的移除', async () => {
		const project = await example();
		expect(setDynamicCommand(project, noteAt(1), 'fp')).toBe(true);
		expect(first(project).dynamics).toEqual([{ at: 1, text: 'fp' }]);
		const svg = renderPartPagesSvg(project, 0)[0]!;
		const xOf = (text: string): string =>
			new RegExp(`<text x="([^"]+)" y="[^"]+" text-anchor="middle"[^>]*>${text}</text>`).exec(svg)![1]!;
		expect(xOf('fp')).toBe(xOf('2'));

		first(project).dynamics[0]!.offset = { dx: 3, dy: 4 };
		expect(setDynamicCommand(project, noteAt(1), 'ff')).toBe(true);
		expect(first(project).dynamics).toEqual([{ at: 1, text: 'ff', offset: { dx: 3, dy: 4 } }]);
		expect(setDynamicCommand(project, noteAt(1), 'ff')).toBe(true);
		expect(first(project).dynamics).toEqual([]);

		// 休止符也可以標示
		expect(setDynamicCommand(project, noteAt(3, 2), 'pp')).toBe(true);
	});

	it('插入或刪除音符後，力度仍跟著原本的音', async () => {
		const project = await example();
		setDynamicCommand(project, noteAt(0), 'p');
		setDynamicCommand(project, noteAt(2), 'f');
		insertNoteAfterCommand(project, noteAt(0));
		expect(first(project).dynamics.map((d) => d.at)).toEqual([0, 3]);
		deleteSelectionCommand(project, noteAt(1));
		expect(first(project).dynamics.map((d) => d.at)).toEqual([0, 2]);
		// 所屬的音被刪除時改屬相鄰的音，不會掉到小節開頭
		deleteSelectionCommand(project, noteAt(2));
		expect(first(project).dynamics.map((d) => d.at)).toEqual([0, 1]);
	});

	it('MusicXML 匯出後再匯入，力度留在原本的音', async () => {
		const project = await example();
		setDynamicCommand(project, noteAt(0), 'p');
		setDynamicCommand(project, noteAt(1), 'fp');
		setDynamicCommand(project, noteAt(2), 'ff');
		setDynamicCommand(project, noteAt(3, 2), 'pp');
		const xml = new TextEncoder().encode(projectToMusicXml(project));
		const again = musicXmlBytesToProject(xml).parts[0]!.measures.map((m) => m.dynamics);
		expect(again).toEqual(project.parts[0]!.measures.map((m) => m.dynamics));
	});

	it('右鍵選單可新增、更換選取的力度，並支援復原', async () => {
		const ws = createWorkspace();
		ws.loadProject(await example());
		const dynamics = () => first(ws.getSnapshot().project!).dynamics;
		const open = (hit: EditorSelection) => ws.openContextMenu({ partIdx: 0, measureNo: 1, hit })!;
		const dynamicSel: EditorSelection = {
			kind: 'text',
			partIdx: 0,
			measureNo: 1,
			source: 'dynamics',
			index: 0,
		};

		expect(open(noteAt(0)).availability.dynamic).toBe(true);
		expect(ws.executeContextAction({ type: 'dynamic', text: 'p' })).toBe(true);
		expect(open(dynamicSel).availability.dynamic).toBe(true);
		expect(ws.executeContextAction({ type: 'dynamic', text: 'ff' })).toBe(true);
		expect(dynamics()).toEqual([{ at: 0, text: 'ff' }]);
		ws.undo();
		expect(dynamics()).toEqual([{ at: 0, text: 'p' }]);
		ws.undo();
		expect(dynamics()).toEqual([]);
		expect(open({ kind: 'measureNo', partIdx: 0, measureNo: 1 }).availability.dynamic).toBe(false);
	});
});
