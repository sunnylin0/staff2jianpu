import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { clearLineStartsOnModeChange } from './editor';
import { renderScorePagesSvg } from './jianpu';
import type { JianpuProject } from './types';

const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|G A B c|c B A G|C D E F|G A B c|c B A G|]\n';

/** 總譜的行數（每行第一個小節會帶 data-first-measure）。 */
function rowCount(project: JianpuProject): number {
	return (
		renderScorePagesSvg(project)
			.join('')
			.match(/data-first-measure=/g) ?? []
	).length;
}

describe('斷行模式改變時清除手動行首', () => {
	it('有手動行首時，固定每行小節數不生效；改模式後清除行首，固定模式生效', async () => {
		const project = await abcToProject(ABC);
		project.layout.barsPerLine = 2;
		project.layout.lineBreakMode = 'fixed';
		project.layout.scoreLineStarts = [1, 5];
		const withManual = rowCount(project);
		expect(clearLineStartsOnModeChange(project, 'score', 'source', 'fixed')).toBe(true);
		expect(project.layout.scoreLineStarts).toBeUndefined();
		expect(rowCount(project)).toBe(3);
		expect(withManual).not.toBe(3);
	});

	it('模式不變時不清除手動行首', async () => {
		const project = await abcToProject(ABC);
		project.layout.scoreLineStarts = [1, 5];
		expect(clearLineStartsOnModeChange(project, 'score', 'fixed', 'fixed')).toBe(false);
		expect(project.layout.scoreLineStarts).toEqual([1, 5]);
	});
});
