/** 總譜組譜表行距：每一組的第一個小節號為鍵，記在專案的版面設定中，重新換行後仍保留。 */
import { clampFinite } from './styles';
import type { JianpuProject } from './types';

/** 允許的範圍（單位與版面的行距相同，pt）。 */
const MIN_ROW_GAP = -40;
const MAX_ROW_GAP = 200;

/** 指定小節號所在組的行距；沒有設定或數值無效時為 0。 */
export function scoreRowGapAt(gaps: Record<number, number> | undefined, measureNo: number): number {
	return clampFinite(gaps?.[measureNo], MIN_ROW_GAP, MAX_ROW_GAP, 0);
}

/**
 * 設定第 measureNo 小節所在組的行距；設回 0 時移除該設定。
 *
 * 非有限數值不改動；回傳是否有變動。
 */
export function setScoreRowGapCommand(project: JianpuProject, measureNo: number, gap: number): boolean {
	if (!Number.isFinite(gap)) return false;
	const gaps = { ...(project.layout.scoreRowGaps ?? {}) };
	const before = gaps[measureNo];
	const next = clampFinite(gap, MIN_ROW_GAP, MAX_ROW_GAP, 0);
	if (next === 0) {
		if (before === undefined) return false;
		delete gaps[measureNo];
	} else {
		if (before === next) return false;
		gaps[measureNo] = next;
	}
	project.layout.scoreRowGaps = gaps;
	return true;
}
