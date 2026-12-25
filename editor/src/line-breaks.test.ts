import { beforeAll, describe, expect, it } from 'vitest';
import { setPartNotationCommand } from './editor';
import { groupGrandStaffCommand } from './grand-staff';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject } from './types';
import { createWorkspace, type Workspace } from './workspace';

let sampleJson = '';
/** 小星星：26 小節，原譜每 4 小節換行，三個分部都有換行標記。 */
const littleStar = (): JianpuProject => parseJianpuProjectJson(sampleJson);

/** 每行的小節數；`partIdx` 為 `null` 時取總譜。 */
function lineCounts(project: JianpuProject, partIdx: number | null = null): number[] {
	const counts: number[] = [];
	const onMeasureLines = (lines: ReadonlyArray<readonly unknown[]>): void => {
		counts.push(...lines.map((line) => line.length));
	};
	if (partIdx === null) renderScorePagesSvg(project, { onMeasureLines });
	else renderPartPagesSvg(project, partIdx, { onMeasureLines });
	return counts;
}

const setAllBreaks = (project: JianpuProject, sysBreak: (no: number) => boolean): void => {
	for (const part of project.parts) for (const m of part.measures) m.sysBreak = sysBreak(m.no);
};

beforeAll(async () => {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，前端專案本身未依賴 @types/node
	const fs = (await import('node:fs')) as { readFileSync(path: URL, encoding: 'utf-8'): string };
	sampleJson = fs.readFileSync(
		new URL('../public/samples/little-star.jianpu.json', import.meta.url),
		'utf-8',
	);
	await loadStaffBuilder();
});

describe('照原譜換行', () => {
	it('改成五線譜後，放得下的原譜行不拆開', () => {
		const project = littleStar();
		expect(lineCounts(project)).toEqual([4, 4, 4, 4, 4, 4, 2]);
		setPartNotationCommand(project, 0, { notation: 'staff' });
		expect(lineCounts(project)).toEqual([4, 4, 4, 4, 4, 4, 2]);
	});

	it('原譜的一行真的放不下時仍會換行', () => {
		const project = littleStar();
		setPartNotationCommand(project, 0, { notation: 'staff' });
		setAllBreaks(project, (no) => no === 13);
		const crowded: unknown[] = [];
		renderScorePagesSvg(project, { onCrowdedLines: (lines) => crowded.push(...lines) });
		const counts = lineCounts(project);
		expect(counts[0]).toBeLessThan(12);
		// 第 13 小節仍是行首
		expect(counts.some((_, i) => counts.slice(0, i).reduce((a, b) => a + b, 0) === 12)).toBe(true);
		expect(crowded).toEqual([]);
	});

	it('沒有原譜換行標記時，照舊依密度換行', () => {
		const project = littleStar();
		setPartNotationCommand(project, 0, { notation: 'staff' });
		setAllBreaks(project, () => false);
		const source = lineCounts(project);
		project.layout = { ...project.layout!, lineBreakMode: 'auto' };
		expect(source).toEqual(lineCounts(project));
	});
});

describe('取消手動換行', () => {
	const open = (project: JianpuProject, viewMode: 'part' | 'score'): Workspace => {
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.setViewMode(viewMode);
		return ws;
	};
	const toggle = (ws: Workspace, partIdx: number, measureNo: number): string => {
		const label = ws.openContextMenu({ partIdx, measureNo })!.sysBreakLabel;
		expect(ws.executeContextAction({ type: 'toggleSysBreak' })).toBe(true);
		return label;
	};

	it('在總譜取消原譜換行，復原一次即還原', () => {
		const ws = open(littleStar(), 'score');
		expect(toggle(ws, 0, 25)).toBe('取消手動換行');
		const project = (): JianpuProject => ws.getSnapshot().project!;
		expect(lineCounts(project())).toEqual([4, 4, 4, 4, 4, 6]);
		expect(project().parts.every((p) => p.measures[24]!.sysBreak)).toBe(true);
		expect(toggle(ws, 0, 25)).toBe('設定手動換行');
		expect(lineCounts(project())).toEqual([4, 4, 4, 4, 4, 4, 2]);
		ws.undo();
		ws.undo();
		expect(project().parts.every((p) => p.measures[24]!.manualBreak === undefined)).toBe(true);
		expect(lineCounts(project())).toEqual([4, 4, 4, 4, 4, 4, 2]);
	});

	it('從其他分部也能取消手動換行', () => {
		const ws = open(littleStar(), 'score');
		toggle(ws, 0, 3);
		expect(lineCounts(ws.getSnapshot().project!).slice(0, 2)).toEqual([2, 2]);
		expect(toggle(ws, 2, 3)).toBe('取消手動換行');
		expect(lineCounts(ws.getSnapshot().project!)[0]).toBe(4);
	});

	it('在分譜取消只影響該分部', () => {
		const ws = open(littleStar(), 'part');
		toggle(ws, 0, 25);
		const project = ws.getSnapshot().project!;
		expect(project.parts.map((p) => p.measures[24]!.manualBreak)).toEqual([false, undefined, undefined]);
		expect(lineCounts(project, 0).at(-1)).toBe(6);
		expect(lineCounts(project, 1).at(-1)).toBe(2);
	});

	it('大譜表的分譜一次取消兩行', () => {
		const project = littleStar();
		groupGrandStaffCommand(project, 1);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.setActivePart(1);
		toggle(ws, 2, 25);
		const after = ws.getSnapshot().project!;
		expect(lineCounts(after, 1).at(-1)).toBe(6);
		expect(after.parts[0]!.measures[24]!.manualBreak).toBeUndefined();
	});
});
