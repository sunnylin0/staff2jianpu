/**
 * 行距（列首小節線拖動）的保存與讀取。
 *
 * - 組行距：每一組的第一個小節號為鍵，總譜存在 `layout.scoreRowGaps`，分譜存在各分部的 `partRowGaps`。
 * - 組內行距：組譜表內分部行與上一行之間的距離；總譜以「小節號:分部編號」為鍵存在 `layout.scoreInnerRowGaps`，
 *   分譜存在該分部的 `partInnerRowGaps`（以小節號為鍵）。
 *
 * 重新換行後仍保留；數值夾在允許範圍內，設回 0 時移除設定。
 */
import { clampFinite } from './numeric';
import type { JianpuProject, Part } from './types';

/** 允許的範圍（單位與版面的行距相同，pt）。 */
const MIN_ROW_GAP = -40;
const MAX_ROW_GAP = 200;

/** 組行距或組內行距的數值；沒有設定或數值無效時為 0。 */
const readGap = (value: unknown): number => clampFinite(value, MIN_ROW_GAP, MAX_ROW_GAP, 0);

/**
 * 寫入一個行距；回傳新的表，沒有實際變動時回傳 `null`。
 * 非有限數值不寫入；設回 0 時移除該鍵。
 */
function writeGap<K extends string | number>(
	table: Record<K, number> | undefined,
	key: K,
	gap: number,
): Record<K, number> | null {
	if (!Number.isFinite(gap)) return null;
	const gaps = { ...(table ?? {}) } as Record<K, number>;
	const before = gaps[key];
	const next = clampFinite(gap, MIN_ROW_GAP, MAX_ROW_GAP, 0);
	if (next === 0) {
		if (before === undefined) return null;
		delete gaps[key];
	} else {
		if (before === next) return null;
		gaps[key] = next;
	}
	return gaps;
}

// ---- 總譜 ----

/** 指定小節號所在組的行距；沒有設定或數值無效時為 0。 */
export function scoreRowGapAt(gaps: Record<number, number> | undefined, measureNo: number): number {
	return readGap(gaps?.[measureNo]);
}

/**
 * 設定第 measureNo 小節所在組的行距；設回 0 時移除該設定。
 *
 * 非有限數值不改動；回傳是否有變動。
 */
export function setScoreRowGapCommand(project: JianpuProject, measureNo: number, gap: number): boolean {
	const gaps = writeGap(project.layout.scoreRowGaps, measureNo, gap);
	if (!gaps) return false;
	project.layout.scoreRowGaps = gaps;
	return true;
}

/** 總譜組內行距的鍵：小節號與分部編號。 */
export const innerRowKey = (measureNo: number, partIdx: number): string => `${measureNo}:${partIdx}`;

/** 總譜中指定小節與分部的組內行距。 */
export function scoreInnerRowGapAt(
	gaps: Record<string, number> | undefined,
	measureNo: number,
	partIdx: number,
): number {
	return readGap(gaps?.[innerRowKey(measureNo, partIdx)]);
}

/** 設定總譜中指定分部行（與上一行之間）的組內行距；回傳是否有變動。 */
export function setScoreInnerRowGapCommand(
	project: JianpuProject,
	measureNo: number,
	partIdx: number,
	gap: number,
): boolean {
	const gaps = writeGap(project.layout.scoreInnerRowGaps, innerRowKey(measureNo, partIdx), gap);
	if (!gaps) return false;
	project.layout.scoreInnerRowGaps = gaps;
	return true;
}

// ---- 分譜（每個分部各自保存） ----

/** 分譜中指定小節所在行的行距（由該分部保存）。 */
export function partRowGapAt(part: Part | undefined, measureNo: number): number {
	return readGap(part?.partRowGaps?.[measureNo]);
}

/** 設定分譜中第 measureNo 小節所在行的行距；只改動該分部。回傳是否有變動。 */
export function setPartRowGapCommand(
	project: JianpuProject,
	partIdx: number,
	measureNo: number,
	gap: number,
): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	const gaps = writeGap(part.partRowGaps, measureNo, gap);
	if (!gaps) return false;
	part.partRowGaps = gaps;
	return true;
}

/** 分譜大譜表中，該分部行與上一行之間的組內行距（由該分部保存）。 */
export function partInnerRowGapAt(part: Part | undefined, measureNo: number): number {
	return readGap(part?.partInnerRowGaps?.[measureNo]);
}

/** 設定分譜中該分部行與上一行之間的組內行距；只改動該分部。回傳是否有變動。 */
export function setPartInnerRowGapCommand(
	project: JianpuProject,
	partIdx: number,
	measureNo: number,
	gap: number,
): boolean {
	const part = project.parts[partIdx];
	if (!part) return false;
	const gaps = writeGap(part.partInnerRowGaps, measureNo, gap);
	if (!gaps) return false;
	part.partInnerRowGaps = gaps;
	return true;
}
