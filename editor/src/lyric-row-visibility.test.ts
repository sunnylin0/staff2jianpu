import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { isLyricRowVisible, setLyricRowVisibleCommand } from './lyric-rows';

/** 三組歌詞：第 1 組「哈嘿呀嗎」、第 2 組「一二三四」、第 3 組「子丑寅卯」。 */
const SRC =
	'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: 哈 嘿 呀 嗎\nw: 一 二 三 四\nw: 子 丑 寅 卯\n';

const countOf = (svgs: string[], text: string): number => svgs.join('').split(text).length - 1;

describe('每組歌詞行的顯示勾選', () => {
	it('預設三組歌詞都顯示於總譜與分部檢視', async () => {
		const project = await abcToProject(SRC);
		expect(countOf(renderScorePagesSvg(project), '哈')).toBeGreaterThan(0);
		expect(countOf(renderScorePagesSvg(project), '一')).toBeGreaterThan(0);
		expect(countOf(renderScorePagesSvg(project), '子')).toBeGreaterThan(0);
		expect(countOf(renderPartPagesSvg(project, 0), '一')).toBeGreaterThan(0);
	});

	it('取消勾選第 2 組後，總譜與分部檢視都不顯示第 2 組，其他組照常', async () => {
		const project = await abcToProject(SRC);
		expect(setLyricRowVisibleCommand(project, 0, 2, false)).toBe(true);
		expect(isLyricRowVisible(project.parts[0]!, 2)).toBe(false);
		expect(countOf(renderScorePagesSvg(project), '一')).toBe(0);
		expect(countOf(renderPartPagesSvg(project, 0), '一')).toBe(0);
		expect(countOf(renderScorePagesSvg(project), '哈')).toBeGreaterThan(0);
		expect(countOf(renderScorePagesSvg(project), '子')).toBeGreaterThan(0);
	});

	it('重新勾選後該組恢復顯示；重複設定同樣的值回傳 false', async () => {
		const project = await abcToProject(SRC);
		setLyricRowVisibleCommand(project, 0, 2, false);
		expect(setLyricRowVisibleCommand(project, 0, 2, true)).toBe(true);
		expect(countOf(renderScorePagesSvg(project), '一')).toBeGreaterThan(0);
		expect(setLyricRowVisibleCommand(project, 0, 2, true)).toBe(false);
	});

	it('不存在的組號回傳 false', async () => {
		const project = await abcToProject(SRC);
		expect(setLyricRowVisibleCommand(project, 0, 4, false)).toBe(false);
		expect(setLyricRowVisibleCommand(project, 0, 0, false)).toBe(false);
	});

	it('舊的整體關閉「詞」時，分部檢視也不顯示歌詞', async () => {
		const project = await abcToProject(SRC);
		project.parts[0]!.showLyricsInScore = false;
		expect(countOf(renderPartPagesSvg(project, 0), '哈')).toBe(0);
		expect(countOf(renderScorePagesSvg(project), '哈')).toBe(0);
	});

	it('整體關閉後勾選第 1 組，只有第 1 組恢復顯示', async () => {
		const project = await abcToProject(SRC);
		project.parts[0]!.showLyricsInScore = false;
		expect(setLyricRowVisibleCommand(project, 0, 1, true)).toBe(true);
		expect(countOf(renderScorePagesSvg(project), '哈')).toBeGreaterThan(0);
		expect(countOf(renderScorePagesSvg(project), '一')).toBe(0);
		expect(countOf(renderScorePagesSvg(project), '子')).toBe(0);
	});
});
