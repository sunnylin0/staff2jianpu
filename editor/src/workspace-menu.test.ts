import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { createWorkspace, type Workspace } from './workspace';
import type { ContextMenuItem, ContextMenuModel } from './workspace-menu-items';

async function openOnNote(): Promise<{ ws: Workspace; menu: ContextMenuModel }> {
	const ws = createWorkspace();
	ws.loadProject(await abcToProject('X:1\nM:4/4\nL:1/4\nK:C\nCDEF | GABc |]\n'));
	const hit = { kind: 'pitch', partIdx: 0, measureNo: 1, voiceIdx: 0, eventIdx: 1, pitchIdx: 0 } as const;
	return { ws, menu: ws.openContextMenu({ partIdx: 0, measureNo: 1, hit })! };
}

const itemsOf = (menu: ContextMenuModel): ContextMenuItem[] =>
	menu.entries.flatMap((entry) =>
		entry.kind === 'separator' ? [] : entry.kind === 'item' ? [entry.item] : entry.items,
	);

const itemOf = (menu: ContextMenuModel, id: string): ContextMenuItem =>
	itemsOf(menu).find((item) => item.id === id)!;

describe('右鍵選單項目', () => {
	it('識別字不重複，名稱不留空', async () => {
		const items = itemsOf((await openOnNote()).menu);
		expect(new Set(items.map(({ id }) => id)).size).toBe(items.length);
		expect(items.filter(({ label }) => label.trim() === '')).toEqual([]);
	});

	it('依選取決定各項目能否使用', async () => {
		const { ws, menu } = await openOnNote();
		expect(itemOf(menu, 'art:fermata').enabled).toBe(true);
		expect(itemOf(menu, 'editTextSize').enabled).toBe(false);
		expect(itemOf(menu, 'measureContent:paste').enabled).toBe(false);

		ws.closeContextMenu();
		ws.setSelection(null);
		const onMeasure = ws.openContextMenu({ partIdx: 0, measureNo: 2 })!;
		expect(itemOf(onMeasure, 'art:fermata').enabled).toBe(false);
		expect(itemOf(onMeasure, 'measureOp:insertAfter').enabled).toBe(true);
	});

	it('設定換行後，項目名稱改為取消', async () => {
		const { ws } = await openOnNote();
		const labelOf = (): string =>
			itemOf(ws.openContextMenu({ partIdx: 0, measureNo: 2 })!, 'toggleSysBreak').label;
		expect(labelOf()).toBe('設定手動換行');
		ws.executeContextAction({ type: 'toggleSysBreak' });
		expect(labelOf()).toBe('取消手動換行');
	});

	it('選單項目的動作會修改所選的音符', async () => {
		const { ws, menu } = await openOnNote();
		expect(ws.executeContextAction(itemOf(menu, 'art:fermata').action)).toBe(true);
		expect(ws.getSelectedEvent()?.articulations).toContain('fermata');
		expect(ws.getSnapshot().contextMenu).toBeNull();
	});
});

describe('右鍵選單的升降音（票 04）', () => {
	async function openOnKeyLabel(): Promise<{ ws: Workspace; menu: ContextMenuModel }> {
		const ws = createWorkspace();
		const project = await abcToProject('X:1\nT:t\nM:4/4\nL:1/4\nK:D\nV:1 name="甲"\nD E ^F G|D E ^F G|]\n');
		project.parts[0]!.jianpuKey = [
			{ from: 1, mode: 'follow' },
			{ from: 2, mode: 'fixed', key: 1 },
		];
		ws.loadProject(project);
		const hit = { kind: 'key', partIdx: 0, measureNo: 2 } as const;
		return { ws, menu: ws.openContextMenu({ partIdx: 0, measureNo: 2, hit })! };
	}

	it('在調性標籤上右鍵，出現四個升降項目，且只有在標籤上可用', async () => {
		const { ws, menu } = await openOnKeyLabel();
		expect(itemOf(menu, 'keyTranspose:1').enabled).toBe(true);
		expect(itemOf(menu, 'keyTranspose:-2').label).toBe('下降全音');
		ws.closeContextMenu();
		ws.setSelection(null);
		expect(itemOf(ws.openContextMenu({ partIdx: 0, measureNo: 1 })!, 'keyTranspose:1').enabled).toBe(false);
	});

	it('選擇「上升半音」後，該段音高升半音，1= 不變', async () => {
		const { ws, menu } = await openOnKeyLabel();
		expect(ws.executeContextAction(itemOf(menu, 'keyTranspose:1').action)).toBe(true);
		const part = ws.getSnapshot().project!.parts[0]!;
		const first = part.measures[1]!.voices[0]!.events[0]!.pitches[0];
		expect(first).toEqual({ step: 'D', octave: 4, alter: 1 });
		expect(part.jianpuKey.find((s) => s.from === 2)).toEqual({ from: 2, mode: 'fixed', key: 1 });
	});
});
