/** 小節內水平間距計算：純函式，只讀取元素的占寬資料，不認識個別記號，也不產生 SVG。 */
import type { BeatElement, ElementPart } from './beat-element';

/** 行寬容許壓縮到 1/1.15，換算線權重時要先補回。 */
const LINE_COMPRESSION = 1.15;
const LYRIC_WEIGHT_RATIO = 1.35;

export interface SpacingScale {
	/** 音符字級相對於預設值的倍率。 */
	noteScale: number;
	lyricSize: number;
}

const sum = (values: readonly number[]): number => values.reduce((a, b) => a + b, 0);

const lyricWordGap = (lyricSize: number): number => Math.max(2.5, lyricSize * 0.34);

/** 目前只有含「左側占寬」圖形（如升降記號）的元素，才會要求與前一個元素保持距離。 */
function pushesLeft(el: BeatElement): boolean {
	return el.parts.some((part) => part.layer === 'note' && part.widthMode === 'left');
}

/** 加總元素單側的固定留白。 */
function marginOf(el: BeatElement, side: 'left' | 'right', unit: 'width' | 'weight'): number {
	return el.parts.reduce(
		(acc: number, { margin }: ElementPart) => (margin?.side === side ? acc + margin[unit] : acc),
		0,
	);
}

/** 音符圖層與前一個元素（或小節起點）不重疊所需的最小中心距離。 */
function minNoteDistance(prevRight: number | null, left: number, noteScale: number): number {
	return prevRight === null ? 0.8 * noteScale + left : prevRight + 1.0 * noteScale + left;
}

/**
 * 計算單一聲部供斷行使用的線權重。
 *
 * @returns `total` 為總權重，`lyric` 為其中因歌詞額外增加的部分
 */
export function measureVoiceWeight(
	elements: readonly BeatElement[],
	{ noteScale, lyricSize }: SpacingScale,
): { total: number; lyric: number } {
	const weights: number[] = [];
	elements.forEach((el, i) => {
		const prev = elements[i - 1];
		const baseWeight = el.weight + marginOf(el, 'right', 'weight');
		let leftWeight = marginOf(el, 'left', 'weight');
		if (pushesLeft(el)) {
			const prevRight = prev ? prev.extent('note', true).right : null;
			const minDist = minNoteDistance(prevRight, el.extent('note', true).left, noteScale);
			const naturalDist = (prev ? weights[i - 1]! / 2 : 0) + baseWeight / 2;
			// 只補不足的寬度，二分、全音符等寬音符自然足夠
			leftWeight += Math.max(0, (minDist * LINE_COMPRESSION) / noteScale - naturalDist);
		}
		weights.push(baseWeight + leftWeight);
	});

	const halves = elements.map((el) => el.extent('lyric').left);
	const lyricIdxs = halves.flatMap((half, i) => (half > 0 ? [i] : []));
	const lastIdx = lyricIdxs[lyricIdxs.length - 1];
	if (lastIdx === undefined) return { total: sum(weights), lyric: 0 };

	const wordGap = lyricWordGap(lyricSize);
	const lyricPads = new Array<number>(elements.length).fill(0);
	const widen = (i: number, extra: number): void => {
		if (extra <= 0) return;
		lyricPads[i] = lyricPads[i]! + extra;
		weights[i] = weights[i]! + extra;
	};
	const centerOf = (i: number): number => sum(weights.slice(0, i)) + weights[i]! / 2;

	lyricIdxs.forEach((idx, order) => {
		const half = halves[idx]! * LYRIC_WEIGHT_RATIO;
		const prevIdx = lyricIdxs[order - 1];
		if (prevIdx === undefined) {
			widen(idx, half + 1 - centerOf(idx));
		} else {
			const needed = halves[prevIdx]! * LYRIC_WEIGHT_RATIO + wordGap * LYRIC_WEIGHT_RATIO + half;
			widen(idx, needed - (centerOf(idx) - centerOf(prevIdx)));
		}
	});
	const trailing = weights[lastIdx]! / 2 + sum(weights.slice(lastIdx + 1));
	widen(lastIdx, halves[lastIdx]! * LYRIC_WEIGHT_RATIO + 1 - trailing);

	// 整小節至少要能容納全部歌詞與詞間距，避免自動斷行過度壓縮
	const totalLyricWidth = halves.reduce((acc, half) => acc + half * 2, 0);
	const minSpan = (totalLyricWidth + (lyricIdxs.length - 1) * wordGap + 24) * 1.25;
	widen(lastIdx, minSpan - sum(weights));

	return { total: sum(weights), lyric: sum(lyricPads) };
}

/**
 * 將單一聲部的元素排進指定寬度，並把拍點中心寫入各元素的 `x`。
 *
 * @param startX 可用區域左緣
 * @param width 可用寬度
 * @returns 各元素分配到的寬度
 */
export function layoutVoiceElements(
	elements: readonly BeatElement[],
	startX: number,
	width: number,
	{ noteScale, lyricSize }: SpacingScale,
): number[] {
	const wordGap = lyricWordGap(lyricSize);
	const leftMargins = elements.map((el) => marginOf(el, 'left', 'width'));
	const rightMargins = elements.map((el) => marginOf(el, 'right', 'width'));
	const totalWeight = sum(elements.map((el) => el.weight));
	const extraPads = new Array<number>(elements.length).fill(0);
	let endPad = 0;

	const place = (): number[] => {
		const fixedSum = sum(leftMargins) + sum(rightMargins) + sum(extraPads) + endPad;
		const maxFixed = width * 0.94;
		const fixedScale = fixedSum > maxFixed && fixedSum > 0 ? maxFixed / fixedSum : 1;
		const unit = Math.max(0, width - fixedSum * fixedScale) / Math.max(totalWeight, 1);
		let x = startX;
		return elements.map((el, i) => {
			const left = (leftMargins[i]! + extraPads[i]!) * fixedScale;
			const body = el.weight * unit;
			const elWidth = left + body + rightMargins[i]! * fixedScale;
			el.setX(x + left + body / 2);
			x += elWidth;
			return elWidth;
		});
	};

	// 只在確實重疊時補足不夠的寬度，寬鬆的小節不多佔空間
	for (let iter = 0; iter < 5; iter += 1) {
		place();
		let prevNote: { x: number; right: number } | null = null;
		let prevLyric: { x: number; half: number } | null = null;
		let shift = 0;
		let changed = false;

		elements.forEach((el, i) => {
			let x = el.x + shift;
			const pushTo = (minX: number): void => {
				if (x >= minX) return;
				const delta = minX - x;
				extraPads[i] = extraPads[i]! + delta;
				shift += delta;
				x += delta;
				changed = true;
			};
			const note = el.extent('note');
			if (pushesLeft(el)) {
				pushTo((prevNote?.x ?? startX) + minNoteDistance(prevNote?.right ?? null, note.left, noteScale));
			}
			const half = el.extent('lyric').left;
			if (half > 0) {
				pushTo(prevLyric ? prevLyric.x + prevLyric.half + wordGap + half : startX + half + 1);
				prevLyric = { x, half };
			}
			prevNote = { x, right: note.right };
		});

		const lastLyric = prevLyric as { x: number; half: number } | null;
		const overflow = lastLyric ? lastLyric.x + lastLyric.half + 1 - (startX + width) : 0;
		if (overflow > 0) {
			endPad += overflow;
			changed = true;
		}
		if (!changed) break;
	}
	return place();
}
