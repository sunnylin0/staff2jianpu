import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { EditorHistory } from './editor';
import { mergeIncomingPartsIntoProject } from './multipart';
import { deleteMeasureCommand, insertMeasureCommand } from './skeleton-edit';
import type { JianpuKeySegment, JianpuProject } from './types';

const HEAD = 'X:1\nT:t\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\n';
const load = (body: string): Promise<JianpuProject> => abcToProject(`${HEAD}${body}\n`);
const rightBars = (project: JianpuProject): string[] => project.global.measures.map((m) => m.barRight);
const tempos = (project: JianpuProject): Array<number | undefined> =>
	project.global.measures.map((m) => m.tempo?.bpm);
/** 每小節的音名，連結線以 `-` 表示。 */
const notes = (project: JianpuProject, partIdx = 0): string[] =>
	project.parts[partIdx]!.measures.map((m) =>
		m.voices
			.map((v) => v.events.map((ev) => (ev.pitches[0]?.step ?? 'r') + (ev.tieStart ? '-' : '')).join(''))
			.join('|'),
	);

describe('曲尾的小節線', () => {
	it.each([
		['|]', ['normal', 'normal', 'final']],
		[':|', ['normal', 'repeatEnd', 'normal']],
		['||', ['normal', 'double', 'normal']],
	])('曲尾為 %s 時在後方插入小節', async (bar, expected) => {
		const project = await load(`C4 | D4 ${bar}`);
		insertMeasureCommand(project, 2);
		expect(rightBars(project)).toEqual(expected);
	});

	it('在中間插入小節時終止線不動', async () => {
		const project = await load('C4 | D4 |]');
		insertMeasureCommand(project, 1);
		expect(rightBars(project)).toEqual(['normal', 'normal', 'final']);
	});

	it.each([
		['C4 | D4 | E4 |]', ['normal', 'final']],
		['C4 | D4 || E4 |]', ['normal', 'final']],
		['|: C4 | D4 :| E4 |]', ['normal', 'repeatEnd']],
		['C4 | D4 | E4 |', ['normal', 'normal']],
	])('刪除最後一小節：%s', async (body, expected) => {
		const project = await load(body);
		deleteMeasureCommand(project, 3);
		expect(rightBars(project)).toEqual(expected);
	});

	it.each([
		['C4 | D4 | E4 |', 'final'],
		['C4 | D4 | E4 |]', 'final'],
		['|: C4 | D4 | E4 :|', 'repeatEnd'],
	])('合併較長的分部後，曲尾有終止線或沿用反覆：%s', async (body, last) => {
		const project = await load('C4 |]');
		mergeIncomingPartsIntoProject(project, await load(body));
		expect(rightBars(project)).toEqual(['normal', 'normal', last]);
	});

	it('原曲尾沒有終止線時，合併後不會多出終止線', async () => {
		const project = await load('C4 |');
		mergeIncomingPartsIntoProject(project, await load('C4 | D4 |'));
		expect(rightBars(project)).toEqual(['normal', 'normal']);
	});
});

describe('刪除有標記的小節', () => {
	it('速度移到下一小節，下一小節已有速度時不變', async () => {
		const project = await load('C4 | D4 | [Q:1/4=60] E4 | F4 |]');
		expect(tempos(project)).toEqual([100, undefined, 60, undefined]);
		deleteMeasureCommand(project, 1);
		expect(tempos(project)).toEqual([100, 60, undefined]);
		deleteMeasureCommand(project, 1);
		expect(tempos(project)).toEqual([60, undefined]);
	});

	it('手動換行、換頁與原譜換行移到下一小節，只影響原本設定的分部', async () => {
		const project = await load('V:1\nV:2\n[V:1] C4 | D4 | E4 |]\n[V:2] C4 | D4 | E4 |]');
		Object.assign(project.parts[0]!.measures[1]!, { sysBreak: true, manualBreak: true, pageBreak: true });
		deleteMeasureCommand(project, 2);
		expect(project.parts[0]!.measures[1]).toMatchObject({
			sysBreak: true,
			manualBreak: true,
			pageBreak: true,
		});
		const other = project.parts[1]!.measures[1]!;
		expect([other.sysBreak, other.manualBreak, other.pageBreak].some(Boolean)).toBe(false);
	});

	it('已取消的原譜換行不會移到下一小節；仍有效時，下一小節一定換行', async () => {
		const cancelled = await load('C4 | D4 | E4 |]');
		Object.assign(cancelled.parts[0]!.measures[1]!, { sysBreak: true, manualBreak: false });
		deleteMeasureCommand(cancelled, 2);
		const kept = cancelled.parts[0]!.measures[1]!;
		expect(Boolean(kept.manualBreak ?? kept.sysBreak)).toBe(false);

		const active = await load('C4 | D4 | E4 |]');
		active.parts[0]!.measures[1]!.sysBreak = true;
		Object.assign(active.parts[0]!.measures[2]!, { sysBreak: true, manualBreak: false });
		deleteMeasureCommand(active, 2);
		const next = active.parts[0]!.measures[1]!;
		expect(Boolean(next.manualBreak ?? next.sysBreak)).toBe(true);
	});

	it('段落標題、反覆與跳房隨小節刪除，並能一次復原', async () => {
		const project = await load('C4 | |: D4 :| E4 |]');
		Object.assign(project.global.measures[1]!, { section: 'A', volta: '1' });
		const history = new EditorHistory();
		const before = structuredClone(project);
		history.record(project);
		deleteMeasureCommand(project, 2);
		expect(project.global.measures[1]).toMatchObject({
			section: null,
			volta: null,
			barLeft: 'normal',
			barRight: 'final',
		});
		expect(history.undo(project)).toEqual(before);
	});
});

describe('刪除簡譜調號起點的小節', () => {
	const FIXED: JianpuKeySegment = { from: 3, mode: 'fixed', key: 2 };
	const withKeys = async (extra: JianpuKeySegment[] = [FIXED]): Promise<JianpuProject> => {
		const project = await load('C4 | D4 | E4 | F4 | G4 |]');
		project.parts[0]!.jianpuKey.push(...extra);
		return project;
	};
	const segs = (project: JianpuProject): JianpuKeySegment[] => project.parts[0]!.jianpuKey;

	it('固定調改從下一小節開始，並能復原與重做', async () => {
		const project = await withKeys();
		const history = new EditorHistory();
		history.record(project);
		deleteMeasureCommand(project, 3);
		const expected = [{ from: 1, mode: 'follow' }, FIXED];
		expect(segs(project)).toEqual(expected);
		const undone = history.undo(project)!;
		expect(undone.global.measures).toHaveLength(5);
		expect(segs(undone)).toEqual(expected);
		const redone = history.redo(undone)!;
		expect(redone.global.measures).toHaveLength(4);
		expect(segs(redone)).toEqual(expected);
	});

	it('下一小節有自己的設定時以它為準', async () => {
		const project = await withKeys([FIXED, { from: 4, mode: 'follow' }]);
		deleteMeasureCommand(project, 3);
		expect(segs(project)).toEqual([
			{ from: 1, mode: 'follow' },
			{ from: 3, mode: 'follow' },
		]);
	});

	it('刪除最後一小節時，設定隨小節刪除', async () => {
		const project = await withKeys([{ ...FIXED, from: 5 }]);
		deleteMeasureCommand(project, 5);
		expect(segs(project)).toEqual([{ from: 1, mode: 'follow' }]);
	});

	it('刪除其他小節時只跟著小節號移動', async () => {
		const project = await withKeys();
		deleteMeasureCommand(project, 1);
		expect(segs(project)).toEqual([
			{ from: 1, mode: 'follow' },
			{ ...FIXED, from: 2 },
		]);
	});
});

describe('被切斷的連結線', () => {
	it('在連結線中間插入小節時移除，其他連結線與跨過的圓滑線保留', async () => {
		const project = await load('V:1\nV:2\n[V:1] (C2 D2- | D2) E2 |]\n[V:2] C2- C2- | C4 |]');
		insertMeasureCommand(project, 1);
		expect(notes(project)).toEqual(['CD', '', 'DE']);
		expect(notes(project, 1)).toEqual(['C-C', '', 'C']);
		const events = project.parts[0]!.measures.map((m) => m.voices[0]!.events);
		expect(events[0]![0]!.slurStart).toEqual(events[2]![0]!.slurEnd);
		expect(events[0]![0]!.slurStart).toHaveLength(1);
	});

	it('刪除連結線後面的小節時移除前一音的連結線', async () => {
		const project = await load('C4- | C4- | C4 |]');
		deleteMeasureCommand(project, 2);
		expect(notes(project)).toEqual(['C', 'C']);
	});
});
