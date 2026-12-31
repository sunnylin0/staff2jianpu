/** 小節寬度倍率：套用到一行、拖動小節線的範圍限制、倍率換算與存檔格式。 */
import { indexOfMeasureIn } from './measure-lookup';
import { distributeWidths } from './elements/spacing';

/** 以小節號為鍵的寬度倍率；沒有列出的小節視為 1。 */
export type MeasureWidthFactors = Record<number, number>;

/** 一行中單一小節的寬度，單位為頁面座標。 */
export interface MeasureWidth {
	/** 小節號；數小節休止為第一個小節。 */
	no: number;
	/** 倍率為 1 時的寬度。 */
	base: number;
	width: number;
	/** 拖動時可縮到的最小寬；原本就更窄的小節為 `base`。 */
	min: number;
	/** 行尾小節最多能拉到的寬度（整行不超過可用寬度）；其他小節沒有。 */
	max?: number;
}

export type MeasureLine = MeasureWidth[];

/** 同一行中相鄰兩個小節之間的小節線。 */
export interface InnerBarline {
	line: MeasureLine;
	/** 左側小節在行中的索引。 */
	left: number;
	/** 行尾的小節線（最後一個小節的右側）：只改它自己的寬度。 */
	end?: boolean;
}

/** 位數要夠多，換算誤差才不會讓其他小節的座標跳動。 */
const FACTOR_DECIMALS = 9;

function measureWidthFactor(factors: MeasureWidthFactors | undefined, no: number): number {
	const factor = factors?.[no];
	return typeof factor === 'number' && Number.isFinite(factor) && factor > 0 ? factor : 1;
}

/** 分配寬度前的單一小節。 */
export interface WidthColumn {
	no: number;
	weight: number;
	/** 音符不重疊所需的最小寬，也是換行的依據。 */
	minWidth: number;
	/** 在指定單位寬下，連增時線都不碰到音符所需的寬度；只限制調整過的寬度，不影響換行。 */
	clearWidth: (unit: number) => number;
}

export interface LineWidths {
	measures: MeasureLine;
	/** 未被最小寬撐開的小節，每單位權重分到的寬度；不受倍率影響。 */
	unit: number;
}

/**
 * 分配一行中各小節的寬度並套用倍率；整行總寬不變，每個小節不小於最小寬。
 */
function fillLineWidths(
	columns: readonly WidthColumn[],
	totalWidth: number,
	factors: MeasureWidthFactors | undefined,
): LineWidths {
	const { widths: bases, unit } = distributeWidths(columns, totalWidth);
	const mins = columns.map(({ minWidth, clearWidth }, i) =>
		Math.min(bases[i]!, Math.max(minWidth, clearWidth(unit))),
	);
	const factorOf = columns.map(({ no }) => measureWidthFactor(factors, no));
	// 沒有調整過的行直接沿用原本的分配結果
	const widths = factorOf.every((factor) => factor === 1)
		? bases
		: distributeWidths(
				bases.map((base, i) => ({ weight: base * factorOf[i]!, minWidth: mins[i]! })),
				totalWidth,
			).widths;
	return {
		measures: columns.map(({ no }, i) => ({
			no,
			base: bases[i]!,
			width: widths[i]!,
			min: mins[i]!,
		})),
		unit,
	};
}

/**
 * 分配一行中各小節的寬度並套用倍率；整行總寬由各小節的寬度加總決定，每個小節不小於最小寬。
 *
 * 行尾小節（最後一個）可另外縮短（`ends`，單位為寬度）：其他小節不受影響，行長因此比可用寬度短，
 * 不會超過整行的可用寬度。
 */
export function layoutMeasureWidths(
	columns: readonly WidthColumn[],
	totalWidth: number,
	factors: MeasureWidthFactors | undefined,
	ends?: MeasureWidthFactors,
): LineWidths {
	const fill = fillLineWidths(columns, totalWidth, factors);
	const last = fill.measures.length - 1;
	const lastNo = columns[last]?.no;
	const raw = lastNo === undefined ? undefined : ends?.[lastNo];
	// 非有限的數值視為 0，避免寬度變成 NaN
	const shorten =
		lastNo === undefined || typeof raw !== 'number' || !Number.isFinite(raw) ? 0 : Math.min(0, raw);
	if (last < 0 || shorten === 0) return fill;
	const tail = fill.measures[last]!;
	// 最大寬即原本填滿時的寬度，拉長不會超過整行的可用寬度
	const width = Math.max(tail.min, Math.min(tail.width, tail.width + shorten));
	return {
		unit: fill.unit,
		measures: [...fill.measures.slice(0, last), { ...tail, width, max: tail.width }],
	};
}

/** 找出可拖動的小節線；行首的小節線回傳 `null`，行尾的右側小節線為 `end`。 */
export function findInnerBarline(
	lines: readonly MeasureLine[],
	{ measureNo, side }: { measureNo: number; side: 'left' | 'right' },
): InnerBarline | null {
	for (const line of lines) {
		const index = indexOfMeasureIn(line, measureNo);
		if (index < 0) continue;
		const last = line.length - 1;
		if (side === 'right' && index === last) return { line, left: index, end: true };
		const left = side === 'left' ? index - 1 : index;
		return left >= 0 && left < last ? { line, left } : null;
	}
	return null;
}

/** 將水平位移限制在左右兩個小節都不小於最小寬的範圍內。 */
export function clampBarlineShift({ line, left, end }: InnerBarline, dx: number): number {
	const shrinkable = (m: MeasureWidth): number => Math.max(0, m.width - m.min);
	if (end) {
		// 行尾小節只能拉到整行的可用寬度，縮小則不低於最小寬
		const tail = line[left]!;
		return Math.min((tail.max ?? tail.width) - tail.width, Math.max(-shrinkable(tail), dx));
	}
	return Math.min(shrinkable(line[left + 1]!), Math.max(-shrinkable(line[left]!), dx));
}

/**
 * 移動小節線後整行的倍率。
 *
 * 重新換行後，寬度會為了填滿整行而再次縮放，因此整行都換算成目前的寬度，其他小節才不會跟著移動。
 */
export function shiftedFactors({ line, left }: InnerBarline, dx: number): Map<number, number> {
	return new Map(
		line.map(({ no, base, width }, i) => {
			const shift = i === left ? dx : i === left + 1 ? -dx : 0;
			return [no, Number(((width + shift) / base).toFixed(FACTOR_DECIMALS))];
		}),
	);
}

/** 合併新的倍率；等於 1 的不保存，全部為 1 時回傳 `undefined`。 */
export function mergeFactors(
	prev: MeasureWidthFactors | undefined,
	next: ReadonlyMap<number, number>,
): MeasureWidthFactors | undefined {
	const merged: MeasureWidthFactors = { ...prev };
	for (const [no, factor] of next) {
		if (factor === 1) delete merged[no];
		else merged[no] = factor;
	}
	return Object.keys(merged).length > 0 ? merged : undefined;
}

/** 還原指定小節的倍率，未指定時全部還原；沒有剩下任何倍率時回傳 `undefined`。 */
export function resetFactors(
	factors: MeasureWidthFactors | undefined,
	measureNo?: number,
): MeasureWidthFactors | undefined {
	return measureNo === undefined ? undefined : mergeFactors(factors, new Map([[measureNo, 1]]));
}

/** 增刪小節後依新的小節號搬移倍率；`mapNo` 回傳 `null` 表示該小節已刪除。 */
export function renumberFactors(
	factors: MeasureWidthFactors | undefined,
	mapNo: (no: number) => number | null,
): MeasureWidthFactors | undefined {
	const moved = Object.entries(factors ?? {}).flatMap(([no, factor]): Array<[number, number]> => {
		const next = mapNo(Number(no));
		return next === null ? [] : [[next, factor]];
	});
	return mergeFactors(undefined, new Map(moved));
}

/** 驗證專案檔中的倍率，移除無效的小節號與數值。 */
export function normalizeFactors(raw: unknown): MeasureWidthFactors | undefined {
	if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
	const valid = Object.entries(raw).filter(
		([no, factor]) =>
			/^[1-9]\d*$/.test(no) && typeof factor === 'number' && Number.isFinite(factor) && factor > 0,
	);
	return valid.length > 0 ? (Object.fromEntries(valid) as MeasureWidthFactors) : undefined;
}
