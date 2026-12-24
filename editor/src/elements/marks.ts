/** 記號登記表：五線譜與簡譜共用的記號在這裡登記占寬方式與位置，新增記號不需修改間距計算。 */
import { DEFAULT_NOTE_SIZE } from '../styles';
import type { ElementLayer, ElementPart, WidthMode } from './beat-element';
import { estimateTextWidth } from './text-metrics';

interface MarkDefinition {
	layer: ElementLayer;
	widthMode: WidthMode;
	side: 'above' | 'below';
	/** 實際字寬相對於估計值的倍率。 */
	widthRatio: number;
}

export const MARKS = {
	lyric: { layer: 'lyric', widthMode: 'both', side: 'below', widthRatio: 1 },
	// 粗體大寫字母比估計值寬；不推動音符，重疊時由使用者拖開
	chordName: { layer: 'above', widthMode: 'none', side: 'above', widthRatio: 1.2 },
	technique: { layer: 'above', widthMode: 'none', side: 'above', widthRatio: 1 },
} as const satisfies Record<string, MarkDefinition>;

export type MarkKind = keyof typeof MARKS;

export function textMarkWidth(kind: MarkKind, text: string, size: number): number {
	return estimateTextWidth(text, size) * MARKS[kind].widthRatio;
}

/** 以拍點為中心的文字記號；多行文字取最寬的一行，沒有內容時不建立圖形。 */
export function textMarkParts(kind: MarkKind, texts: readonly string[], size: number): ElementPart[] {
	const width = Math.max(0, ...texts.map((text) => textMarkWidth(kind, text, size)));
	if (width === 0) return [];
	const { layer, widthMode } = MARKS[kind];
	return [{ kind, dx: -width / 2, width, widthMode, layer }];
}

/** 指法文字的字級與每層高度，隨音符字級縮放。 */
export function techniqueMetrics(noteSize: number): { size: number; rowHeight: number; gap: number } {
	const noteScale = noteSize / DEFAULT_NOTE_SIZE;
	return { size: Number((8.5 * noteScale).toFixed(2)), rowHeight: 10 * noteScale, gap: noteScale };
}

/** 已被占用的矩形範圍；Y 軸向下。 */
export interface MarkBox {
	left: number;
	right: number;
	top: number;
	bottom: number;
}

const OVERLAP_TOLERANCE = 0.01;

/**
 * 在指定高度放置記號；與已占用的範圍重疊時往上錯開，只改變高度，不影響水平位置。
 *
 * @param occupied 已占用的範圍，會加入這次放置的結果
 * @param bottom 沒有重疊時的下緣
 * @returns 實際的下緣
 */
export function stackAbove(
	occupied: MarkBox[],
	{ left, right, bottom, height }: { left: number; right: number; bottom: number; height: number },
): number {
	let y = bottom;
	for (;;) {
		const hits = occupied.filter(
			(box) =>
				box.left < right &&
				box.right > left &&
				box.top < y - OVERLAP_TOLERANCE &&
				box.bottom > y - height + OVERLAP_TOLERANCE,
		);
		if (hits.length === 0) break;
		y = Math.min(...hits.map((box) => box.top));
	}
	occupied.push({ left, right, top: y - height, bottom: y });
	return y;
}
