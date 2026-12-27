import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { addLyricRowCommand } from './lyric-rows';

/** 沒有歌詞的四個音。 */
const EMPTY_SRC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\n';
/** 四個音都有歌詞（第 1 組）。 */
const LYRIC_SRC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\n';

const firstNoteSel = {
	kind: 'lyric' as const,
	mode: 'anchor' as const,
	partIdx: 0,
	measureNo: 1,
	voiceIdx: 0,
	eventIdx: 0,
	verse: 1,
};

describe('輸入框：對齊按鈕、↑/↓ 與 Shift+Enter 的修正', () => {
	it('尚無歌詞的音符上設定對齊，文字存入時一併套用', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(EMPTY_SRC);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit(firstNoteSel, 1);
		expect(ws.setInlineLyricPlacement({ align: 'right' })).toBe(true);
		expect(ws.getSnapshot().inlineEdit).toMatchObject({ kind: 'lyric', placement: { align: 'right' } });
		ws.commitInlineEdit('甲字', 'close');
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toContainEqual(
			expect.objectContaining({ verse: 1, text: '甲字', placement: { align: 'right' } }),
		);
	});

	it('從歌詞選取開始按 Shift+Enter，切到下一組', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(LYRIC_SRC);
		addLyricRowCommand(project, 0);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit(firstNoteSel, 1);
		expect(ws.commitInlineEdit('甲字', 'nextVerse')).toMatchObject({ kind: 'lyric', verse: 2 });
	});

	it('↓ 遇到 `/` 時第一段存入目前組，其餘帶到下一組，不批次填入後面的音符', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(LYRIC_SRC);
		addLyricRowCommand(project, 0);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit(firstNoteSel, 1);
		expect(ws.commitInlineEdit('甲/乙', 'verseDown')).toMatchObject({ kind: 'lyric', verse: 2, value: '乙' });
		const events = ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events;
		expect(events[0]!.lyrics).toContainEqual(expect.objectContaining({ verse: 1, text: '甲' }));
		expect(events[1]!.lyrics).toContainEqual(expect.objectContaining({ verse: 1, text: 'b' }));
	});
});

describe('歌詞批次填入：連續 / 跳過音符', () => {
	/** 六個音、每個音一個歌詞（a–f），跨兩小節。 */
	const SIX_SRC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A|]\nw: a b c d e f\n';

	it('每個 / 前進一個音符，連續的 / 會跳過中間的音符（被跳過的音符保留原歌詞）', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(SIX_SRC);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit(firstNoteSel, 1);
		ws.commitInlineEdit('甲////丙', 'close');
		const texts = ws
			.getSnapshot()
			.project!.parts[0]!.measures.flatMap((m) => m.voices[0]!.events)
			.map((ev) => ev.lyrics.find((l) => l.verse === 1)?.text ?? '');
		expect(texts).toEqual(['甲', 'b', 'c', 'd', '丙', 'f']);
	});
});
