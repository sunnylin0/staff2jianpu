/**
 * 實體鍵盤快捷鍵回歸（票 14）：方向鍵、Enter、Delete 的行為與改動前一致。
 * 測試只經由 `pressKey` 這個公開接縫，不依賴 DOM 或觸控事件。
 */
import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { createWorkspace, type Workspace } from './workspace';

const ABC = 'X:1\nM:4/4\nL:1/4\nK:C\nCDEF | GABc |]\n';

async function workspaceWithNoteAt(eventIdx: number): Promise<Workspace> {
	const ws = createWorkspace();
	ws.loadProject(await abcToProject(ABC));
	ws.setSelection({ kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx, pitchIdx: 0 });
	return ws;
}

describe('實體鍵盤快捷鍵回歸（票 14）', () => {
	it('方向鍵左右移動所選音符', async () => {
		const ws = await workspaceWithNoteAt(1);
		expect(ws.pressKey('ArrowRight').handled).toBe(true);
		expect(ws.getSnapshot().selection).toMatchObject({ kind: 'pitch', measureNo: 1, eventIdx: 2 });
		expect(ws.pressKey('ArrowLeft').handled).toBe(true);
		expect(ws.getSnapshot().selection).toMatchObject({ kind: 'pitch', measureNo: 1, eventIdx: 1 });
	});

	it('方向鍵上下改變所選音符的音高', async () => {
		const ws = await workspaceWithNoteAt(1);
		const pitchOf = (): number => {
			const p = ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[1]!.pitches[0]!;
			return p.octave * 7 + ['C', 'D', 'E', 'F', 'G', 'A', 'B'].indexOf(p.step) + (p.alter ?? 0);
		};
		const start = pitchOf();
		expect(ws.pressKey('ArrowUp').handled).toBe(true);
		expect(pitchOf()).toBeGreaterThan(start);
		expect(ws.pressKey('ArrowDown').handled).toBe(true);
		expect(pitchOf()).toBe(start);
	});

	it('Delete 刪除所選音符，並減少該小節的音符數', async () => {
		const ws = await workspaceWithNoteAt(1);
		const before = ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events.length;
		expect(ws.pressKey('Delete').handled).toBe(true);
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events.length).toBe(before - 1);
	});

	it('Enter 在選取小節時切換手動換行', async () => {
		const ws = createWorkspace();
		ws.loadProject(await abcToProject(ABC));
		ws.setMeasureSelection({ partIdxs: [0], fromNo: 2, toNo: 2, anchorNo: 2, focusNo: 2 });
		const manualBreakOf = (): boolean | undefined =>
			ws.getSnapshot().project!.parts[0]!.measures.find((m) => m.no === 2)!.manualBreak;
		expect(manualBreakOf()).toBeFalsy();
		expect(ws.pressKey('Enter').handled).toBe(true);
		expect(manualBreakOf()).toBe(true);
		expect(ws.pressKey('Enter').handled).toBe(true);
		expect(manualBreakOf()).toBeFalsy();
	});

	it('Enter 在選取音符時不處理（與改動前相同）', async () => {
		const ws = await workspaceWithNoteAt(1);
		expect(ws.pressKey('Enter').handled).toBe(false);
	});
});
