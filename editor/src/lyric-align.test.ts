import { describe, expect, it } from 'vitest';
import { autoLyricPlacement, lyricAnchorX } from './lyric-align';

describe('歌詞自動對齊（票 03）', () => {
	it('單字置中且占寬', () => {
		expect(autoLyricPlacement('裡')).toEqual({ align: 'center', takesWidth: true });
		expect(autoLyricPlacement('a')).toEqual({ align: 'center', takesWidth: true });
	});

	it('多字左對齊且不占寬', () => {
		expect(autoLyricPlacement('來迎')).toEqual({ align: 'left', takesWidth: false });
		expect(autoLyricPlacement('pi-a')).toEqual({ align: 'left', takesWidth: false });
	});

	it('置中時以音符中心為基準，左對齊時以欄位左邊界為基準', () => {
		const center = lyricAnchorX({ centerX: 100, columnHalf: 6 }, autoLyricPlacement('裡'));
		expect(center).toEqual({ x: 100, anchor: 'middle' });
		const left = lyricAnchorX({ centerX: 100, columnHalf: 6 }, autoLyricPlacement('來迎'));
		expect(left).toEqual({ x: 94, anchor: 'start' });
	});
});

describe('歌詞自動對齊（渲染）', () => {
	it('單字歌詞置中、多字歌詞左對齊，且在版面上實際生效', async () => {
		const { abcToProject } = await import('./abc-import');
		const { renderPartPagesSvg } = await import('./jianpu');
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: 裡 來迎 春 花\n',
		);
		const svg = renderPartPagesSvg(project, 0)[0]!;
		const anchorOf = (text: string) =>
			new RegExp(`text-anchor="([a-z]+)"[^>]*>${text}</text>`).exec(svg)?.[1];
		expect(anchorOf('裡')).toBe('middle');
		expect(anchorOf('來迎')).toBe('start');
		expect(anchorOf('春')).toBe('middle');
	});
});

describe('歌詞手動對齊（票 04）', () => {
	it('手動設定只覆蓋指定的項目，其餘仍用自動規則', async () => {
		const { abcToProject } = await import('./abc-import');
		const { setLyricPlacementCommand } = await import('./editor');
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: 來迎 春 花 草\n',
		);
		const sel = {
			kind: 'lyric' as const,
			mode: 'anchor' as const,
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			verse: 1,
		};
		const other = { ...sel, eventIdx: 1 };
		expect(setLyricPlacementCommand(project, sel, 1, { align: 'right' })).toBe(true);
		const ev = (idx: number) => project.parts[0]!.measures[0]!.voices[0]!.events[idx]!;
		expect(ev(0).lyrics[0]!.placement).toEqual({ align: 'right' });
		expect(ev(1).lyrics[0]!.placement).toBeUndefined();
		expect(setLyricPlacementCommand(project, sel, 1, 'auto')).toBe(true);
		expect(ev(0).lyrics[0]!.placement).toBeUndefined();
		expect(setLyricPlacementCommand(project, other, 1, 'auto')).toBe(false);
	});

	it('手動設定的對齊與占寬覆蓋自動規則', async () => {
		const { effectiveLyricPlacement } = await import('./lyric-align');
		const lyric = { verse: 1, text: '來迎', syllabic: 'single' as const };
		expect(effectiveLyricPlacement(lyric, '來迎')).toEqual({ align: 'left', takesWidth: false });
		expect(effectiveLyricPlacement({ ...lyric, placement: { align: 'center' } }, '來迎')).toEqual({
			align: 'center',
			takesWidth: false,
		});
		expect(effectiveLyricPlacement({ ...lyric, placement: { takesWidth: true } }, '來迎')).toEqual({
			align: 'left',
			takesWidth: true,
		});
	});
});

describe('歌詞手動對齊（輸入框狀態）', () => {
	it('輸入框顯示生效值，設定後即時更新，自動清除覆蓋', async () => {
		const { abcToProject } = await import('./abc-import');
		const { createWorkspace } = await import('./workspace');
		const project = await abcToProject(
			'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: 來迎 春 花 草\n',
		);
		const ws = createWorkspace();
		ws.loadProject(project);
		const sel = {
			kind: 'lyric' as const,
			mode: 'anchor' as const,
			partIdx: 0,
			measureNo: 1,
			voiceIdx: 0,
			eventIdx: 0,
			verse: 1,
		};
		expect(ws.openInlineEdit(sel, 1)).toMatchObject({
			kind: 'lyric',
			placement: { align: 'left', takesWidth: false },
		});
		expect(ws.setInlineLyricPlacement({ align: 'right' })).toBe(true);
		expect(ws.getSnapshot().inlineEdit).toMatchObject({
			kind: 'lyric',
			placement: { align: 'right', takesWidth: false },
		});
		expect(ws.setInlineLyricPlacement('auto')).toBe(true);
		expect(ws.getSnapshot().inlineEdit).toMatchObject({
			kind: 'lyric',
			placement: { align: 'left', takesWidth: false },
		});
	});
});

describe('占寬方式影響欄寬（票 05）', () => {
	it('不占寬的歌詞不改變任何音符的位置；占寬的歌詞會改變版面', async () => {
		const { abcToProject } = await import('./abc-import');
		const { renderPartPagesSvg } = await import('./jianpu');
		const { setLyricPlacementCommand } = await import('./editor');
		const base = await abcToProject('X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\n');
		const noteXs = (project: typeof base): number[] => {
			const svg = renderPartPagesSvg(project, 0)[0]!;
			return ['1', '2', '3', '4'].map((d) =>
				Number(new RegExp(`<text x="([^"]+)" y="[^"]+" text-anchor="middle"[^>]*>${d}</text>`).exec(svg)![1]),
			);
		};
		const withLyric = (text: string, takesWidth?: boolean) => {
			const project = structuredClone(base);
			project.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics = [{ verse: 1, text, syllabic: 'single' }];
			if (takesWidth !== undefined) {
				setLyricPlacementCommand(
					project,
					{
						partIdx: 0,
						measureNo: 1,
						voiceIdx: 0,
						eventIdx: 0,
						kind: 'pitch',
						mode: 'anchor',
						pitchIdx: 0,
					} as never,
					1,
					{ takesWidth },
				);
			}
			return project;
		};
		const plain = noteXs(base);
		expect(noteXs(withLyric('abcdefgh'))).toEqual(plain);
		expect(noteXs(withLyric('abcdefgh', true))).not.toEqual(plain);
	});
});
