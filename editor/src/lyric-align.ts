import type { LyricEntry } from './types';

/** 歌詞的水平對齊方式。 */
export type LyricAlign = 'left' | 'center' | 'right';

/** 歌詞的對齊與占寬設定；占寬時會撐開所屬音符的欄位。 */
export interface LyricPlacement {
	align: LyricAlign;
	takesWidth: boolean;
}

/** 音符欄位的水平範圍：中心與半寬（從中心到欄位左邊界的距離）。 */
export interface LyricColumn {
	centerX: number;
	columnHalf: number;
}

/**
 * 未手動設定時的自動規則：單字置中並占寬，多字左對齊且不占寬。
 * 「單字」以 Unicode 字元計，不是音節。
 */
export function autoLyricPlacement(text: string): LyricPlacement {
	const single = [...text].length === 1;
	return single ? { align: 'center', takesWidth: true } : { align: 'left', takesWidth: false };
}

/** 歌詞實際生效的對齊與占寬：手動覆蓋優先，未設定的欄位沿用自動規則。 */
export function effectiveLyricPlacement(ly: LyricEntry, text: string): LyricPlacement {
	const auto = autoLyricPlacement(text);
	return {
		align: ly.placement?.align ?? auto.align,
		takesWidth: ly.placement?.takesWidth ?? auto.takesWidth,
	};
}

/**
 * 依對齊方式算出歌詞的 SVG `x` 與 `text-anchor`。
 * 置中以音符中心為基準；左對齊以欄位左邊界為基準；右對齊以欄位右邊界為基準。
 */
export function lyricAnchorX(
	column: LyricColumn,
	placement: LyricPlacement,
): { x: number; anchor: 'start' | 'middle' | 'end' } {
	const { centerX, columnHalf } = column;
	switch (placement.align) {
		case 'left':
			return { x: centerX - columnHalf, anchor: 'start' };
		case 'right':
			return { x: centerX + columnHalf, anchor: 'end' };
		case 'center':
			return { x: centerX, anchor: 'middle' };
	}
}
