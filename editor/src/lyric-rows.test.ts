import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg } from './jianpu';
import { addLyricRowCommand, partLyricRowCount, removeLyricRowCommand } from './lyric-rows';
import type { JianpuProject } from './types';

/** 十二小節、每小節一個音、只有第一節歌詞，足以換成多行系統。 */
const ABC =
	'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\n' +
	'C D E F|G A B c|C D E F|G A B c|C D E F|G A B c|C D E F|G A B c|C D E F|G A B c|C D E F|G A B c|]\n' +
	'w: a b c d|e f g a|a b c d|e f g a|a b c d|e f g a|a b c d|e f g a|a b c d|e f g a|a b c d|e f g a\n';

/** 依序取得本頁各行的基線 y（由小到大，去除重複）。 */
const baselines = (svg: string): number[] =>
	[...new Set([...svg.matchAll(/data-baseline-y="([^"]+)"/g)].map((m) => Number(m[1])))].sort(
		(a, b) => a - b,
	);

const withRows = (project: JianpuProject, rows: number | undefined): JianpuProject => {
	const copy = structuredClone(project);
	if (rows === undefined) delete copy.parts[0]!.lyricRowCount;
	else copy.parts[0]!.lyricRowCount = rows;
	return copy;
};

describe('分部歌詞行數（票 01）', () => {
	it('分部保存的歌詞行數會保留版面，使後續行往下移', async () => {
		const project = await abcToProject(ABC);
		const plain = baselines(renderPartPagesSvg(withRows(project, undefined), 0)[0]!);
		const padded = baselines(renderPartPagesSvg(withRows(project, 3), 0)[0]!);
		expect(plain.length).toBeGreaterThan(1);
		expect(padded[1]!).toBeGreaterThan(plain[1]!);
	});

	it('保存的行數不超過已用的節號時，版面與未設定時相同', async () => {
		const project = await abcToProject(ABC);
		const plain = renderPartPagesSvg(withRows(project, undefined), 0)[0];
		const same = renderPartPagesSvg(withRows(project, 1), 0)[0];
		expect(same).toBe(plain);
	});
});

describe('分部歌詞行增減（票 02）', () => {
	const SHORT =
		'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A B c|]\nw: a b c d|e f g a\nw: 1 2 3 4|5 6 7 1\n';

	it('分部的歌詞行數至少為已用的最大節號', async () => {
		const project = await abcToProject(SHORT);
		expect(partLyricRowCount(project.parts[0]!)).toBe(2);
		project.parts[0]!.lyricRowCount = 5;
		expect(partLyricRowCount(project.parts[0]!)).toBe(5);
	});

	it('增加一組空的歌詞行，只影響該分部', async () => {
		const project = await abcToProject(SHORT + 'V:2 name="乙"\nC2 D2|]\nw: p q\n');
		expect(addLyricRowCommand(project, 0)).toBe(true);
		expect(partLyricRowCount(project.parts[0]!)).toBe(3);
		expect(partLyricRowCount(project.parts[1]!)).toBe(1);
	});

	it('有歌詞的最後一組不能刪除', async () => {
		const project = await abcToProject(SHORT);
		expect(removeLyricRowCommand(project, 0)).toBe(false);
		expect(partLyricRowCount(project.parts[0]!)).toBe(2);
	});

	it('空的最後一組可以刪除', async () => {
		const project = await abcToProject(SHORT);
		addLyricRowCommand(project, 0);
		expect(removeLyricRowCommand(project, 0)).toBe(true);
		expect(partLyricRowCount(project.parts[0]!)).toBe(2);
	});
});

describe('匯出歌詞行（票 06）', () => {
	it('ABC 每組歌詞行一條 w: 行，包含分部保存的空白行', async () => {
		const { projectToFullAbc } = await import('./abc');
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\nw: 1 2 3 4\n',
		);
		project.parts[0]!.lyricRowCount = 3;
		const wLines = projectToFullAbc(project)
			.split('\n')
			.filter((l) => l.startsWith('w:'));
		expect(wLines).toEqual(['w: a b c d', 'w: 1 2 3 4', 'w: * * * *']);
	});

	it('MusicXML 歌詞的 number 對應其組號', async () => {
		const { projectToMusicXml } = await import('./musicxml');
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\nw: 1 2 3 4\n',
		);
		const xml = projectToMusicXml(project);
		expect(xml).toContain('<lyric number="1">');
		expect(xml).toContain('<lyric number="2">');
		expect(xml).not.toContain('<lyric number="3">');
	});
});

describe('匯入歌詞行（票 07）', () => {
	it('ABC 匯入後保留空白的歌詞行數', async () => {
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\nw: 1 2 3 4\nw: * * * *\n',
		);
		expect(project.parts[0]!.lyricRowCount).toBe(3);
		expect(partLyricRowCount(project.parts[0]!)).toBe(3);
	});

	it('ABC 匯出再匯入，歌詞文字與行數不變', async () => {
		const { projectToFullAbc } = await import('./abc');
		const first = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\nw: 1 2 3 4\nw: * * * *\n',
		);
		const again = await abcToProject(projectToFullAbc(first));
		expect(partLyricRowCount(again.parts[0]!)).toBe(3);
		const texts = (p: typeof first) =>
			p.parts[0]!.measures[0]!.voices[0]!.events.map((e) => e.lyrics.map((l) => [l.verse, l.text]));
		expect(texts(again)).toEqual(texts(first));
	});
});

describe('輸入框 ↑/↓ 切換歌詞組（票 02 補充）', () => {
	const SRC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: a b c d\n';
	const sel = {
		kind: 'lyric' as const,
		mode: 'anchor' as const,
		partIdx: 0,
		measureNo: 1,
		voiceIdx: 0,
		eventIdx: 0,
		verse: 1,
	};

	it('↓ 切到下一組、↑ 切回上一組，並先存入目前的文字', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(SRC);
		addLyricRowCommand(project, 0);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit(sel, 1);
		expect(ws.commitInlineEdit('甲字', 'verseDown')).toMatchObject({ kind: 'lyric', verse: 2 });
		expect(ws.getSnapshot().project!.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics).toContainEqual(
			expect.objectContaining({ verse: 1, text: '甲字' }),
		);
		expect(ws.commitInlineEdit('乙字', 'verseUp')).toMatchObject({ kind: 'lyric', verse: 1, value: '甲字' });
	});

	it('↓ 超過最後一組時停在最後一組並存入文字；↑ 不低於第 1 組', async () => {
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(SRC);
		addLyricRowCommand(project, 0);
		const ws = createWorkspace();
		ws.loadProject(project);
		ws.openInlineEdit({ ...sel, verse: 2 }, 2);
		expect(ws.commitInlineEdit('末組', 'verseDown')).toMatchObject({
			kind: 'lyric',
			verse: 2,
			value: '末組',
		});
		ws.openInlineEdit({ ...sel, verse: 1 }, 1);
		expect(ws.commitInlineEdit('首組', 'verseUp')).toMatchObject({ kind: 'lyric', verse: 1, value: '首組' });
	});
});
