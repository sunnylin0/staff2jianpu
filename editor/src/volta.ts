/** 跳房：涵蓋哪些小節，以及第幾遍演奏。 */
import type { GlobalMeasure } from './types';

/** 單一範圍最多涵蓋的遍數，避免誤植的數字展開過多。 */
const MAX_RANGE = 16;

/** 讀出跳房在第幾遍演奏，由小到大；`1-3` 為第 1 到 3 遍，沒有數字時為空。 */
export function voltaPasses(volta: string | null): number[] {
	const passes = new Set<number>();
	for (const [, first, last] of (volta ?? '').matchAll(/(\d+)(?:\s*-\s*(\d+))?/g)) {
		const [from, to] = [Number(first), Number(last ?? first)];
		const isRange = to >= from && to - from < MAX_RANGE;
		const values = isRange ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [from, to];
		for (const value of values) if (value > 0) passes.add(value);
	}
	return [...passes].sort((a, b) => a - b);
}

/** 一個跳房涵蓋的小節，以索引表示，`end` 包含在內。 */
export interface VoltaSpan {
	volta: string;
	start: number;
	end: number;
	/** 有明確的結束位置；否則括弧不封口。 */
	closed: boolean;
}

/**
 * 找出各跳房涵蓋的小節；專案檔只記錄跳房從哪裡開始。
 *
 * 在右反覆結束，否則在下一個跳房之前結束；都沒有，或先遇到另一段左反覆、後面小節的
 * 終止線時，只涵蓋開始的那一小節，並標成不封口。開始的那一小節就有終止線時則封口。
 */
export function voltaSpans(measures: readonly GlobalMeasure[]): VoltaSpan[] {
	return measures.flatMap(({ volta }, start): VoltaSpan[] => {
		if (!volta) return [];
		for (let i = start; i < measures.length; i++) {
			const gm = measures[i]!;
			if (i > start && gm.volta) return [{ volta, start, end: i - 1, closed: true }];
			if (i > start && (gm.barLeft === 'repeatStart' || gm.barRight === 'final')) break;
			if (gm.barRight === 'repeatEnd' || gm.barRight === 'final') {
				return [{ volta, start, end: i, closed: true }];
			}
		}
		return [{ volta, start, end: start, closed: false }];
	});
}
