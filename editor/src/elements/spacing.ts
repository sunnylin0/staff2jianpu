/** 小節內水平間距計算：純函式，只讀取元素的占寬資料，不認識個別記號，也不產生 SVG。 */
import type { BeatElement, ElementLayer, ElementPart } from './beat-element';

/** 行寬容許壓縮到 1/1.15，換算線權重時要先補回。 */
export const LINE_COMPRESSION = 1.15;
const LYRIC_WEIGHT_RATIO = 1.35;

export interface SpacingScale {
	/** 音符字級相對於預設值的倍率。 */
	noteScale: number;
	lyricSize: number;
	/** 小節右緣是否要完整容納最後一個音符，用於右側緊接反覆圓點的小節。 */
	clearEnd?: boolean;
}

/** 搜尋單位寬時最多把上限倍增的次數；2^60 遠大於任何實際的版面寬度，超過即視為無法拉伸。 */
const MAX_UNIT_DOUBLINGS = 60;

/** 文字可能跨過中間拍點的圖層，直接限制前後兩個有文字的拍點。 */
const TEXT_LAYERS: readonly ElementLayer[] = ['lyric'];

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
			const prevRight = prev ? prev.extent('note').right : null;
			const minDist = minNoteDistance(prevRight, el.extent('note').left, noteScale);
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

/** 相鄰數字的字寬含兩側空白，可互相重疊這麼多像素（預設字級）仍不會碰到筆畫。 */
const SIDE_BEARING_OVERLAP = 1.5;

/** 不同聲部相鄰拍點之間，每個四分音符的理想距離權重；取延長線的權重，不超過單一聲部自然的間距。 */
const CROSS_VOICE_WEIGHT_PER_TICK = 14 / 192;

/** 不同聲部相鄰拍點之間的最小距離（預設字級），再窄也看得出先後（紙上約 0.9 mm）。 */
const CROSS_VOICE_MIN_GAP = 2.5;

const ONSET_TOLERANCE = 0.01;

/** 兩個拍點之間的距離限制：`max(fixed + weight × 單位寬, min)`。 */
interface DistanceRule {
	/** 前一個拍點的索引；`-1` 為小節左緣。 */
	from: number;
	fixed: number;
	weight: number;
	min: number;
}

/** 一個拍點：同一起拍的所有元素，以及它與前面拍點的距離限制。 */
interface BeatColumn {
	onset: number;
	elements: BeatElement[];
	rules: DistanceRule[];
}

/** 合併所有聲部的起拍，依時間排序；前倚音各自成欄，排在同一起拍的主音之前。 */
function mergeColumns(voices: ReadonlyArray<readonly BeatElement[]>): BeatColumn[] {
	const sorted = voices
		.flat()
		.map((el, order) => ({ el, order }))
		.sort((a, b) => {
			const diff = a.el.onset - b.el.onset;
			if (Math.abs(diff) > ONSET_TOLERANCE) return diff;
			return Number(b.el.isLeading) - Number(a.el.isLeading) || a.order - b.order;
		});
	const columns: BeatColumn[] = [];
	for (const { el } of sorted) {
		const last = columns[columns.length - 1];
		const sameBeat =
			last &&
			!el.isLeading &&
			!last.elements[0]!.isLeading &&
			Math.abs(el.onset - last.onset) <= ONSET_TOLERANCE;
		if (sameBeat) last.elements.push(el);
		else columns.push({ onset: el.onset, elements: [el], rules: [] });
	}
	return columns;
}

/** 音符圖層相鄰兩元素不重疊的最小距離；含左側記號者另留間隙。 */
function minElementDistance(prev: BeatElement | undefined, el: BeatElement, noteScale: number): number {
	const left = el.extent('note').left;
	if (pushesLeft(el)) return minNoteDistance(prev ? prev.extent('note').right : null, left, noteScale);
	if (!prev) return 0;
	return Math.max(0, prev.extent('note').right + left - SIDE_BEARING_OVERLAP * noteScale);
}

/** 建立單一聲部內的距離限制，並回傳各聲部到小節右緣的限制。 */
function addVoiceRules(
	voice: readonly BeatElement[],
	columns: BeatColumn[],
	columnOf: ReadonlyMap<BeatElement, number>,
	{ noteScale, lyricSize, clearEnd = false }: SpacingScale,
): DistanceRule[] {
	const wordGap = lyricWordGap(lyricSize);
	const endRules: DistanceRule[] = [];
	const prevText = new Map<ElementLayer, { column: number; half: number }>();
	voice.forEach((el, i) => {
		const column = columnOf.get(el)!;
		const prev = voice[i - 1];
		const rules = columns[column]!.rules;
		rules.push({
			from: prev ? columnOf.get(prev)! : -1,
			fixed: marginOf(el, 'left', 'width') + (prev ? marginOf(prev, 'right', 'width') : 0),
			weight: ((prev?.weight ?? 0) + el.weight) / 2,
			min: minElementDistance(prev, el, noteScale),
		});
		for (const layer of TEXT_LAYERS) {
			const half = el.extent(layer).left;
			if (half === 0) continue;
			const before = prevText.get(layer);
			rules.push({
				from: before ? before.column : -1,
				fixed: 0,
				weight: 0,
				min: before ? before.half + wordGap + half : half + 1,
			});
			prevText.set(layer, { column, half });
			endRules.push({ from: column, fixed: 0, weight: 0, min: half + 1 });
		}
		if (i === voice.length - 1) {
			endRules.push({
				from: column,
				fixed: marginOf(el, 'right', 'width'),
				weight: el.weight / 2,
				min: clearEnd ? el.extent('note').right : 0,
			});
		}
	});
	return endRules;
}

/** 相鄰拍點若不是同一聲部的前後音，依時間差補上距離，避免重疊或順序顛倒。 */
function addCrossVoiceRules(
	voices: ReadonlyArray<readonly BeatElement[]>,
	columns: BeatColumn[],
	columnOf: ReadonlyMap<BeatElement, number>,
	{ noteScale }: SpacingScale,
): void {
	// 同一聲部的前後音即使隔著前倚音，距離也已由該聲部決定
	const linked = new Set<string>();
	for (const voice of voices) {
		const beats = voice.filter((el) => !el.isLeading).map((el) => columnOf.get(el)!);
		beats.slice(1).forEach((column, i) => linked.add(`${beats[i]}-${column}`));
	}
	let prev = -1;
	columns.forEach((column, i) => {
		if (column.elements[0]!.isLeading) return;
		if (prev >= 0 && !linked.has(`${prev}-${i}`)) {
			const ticks = column.onset - columns[prev]!.onset;
			column.rules.push({
				from: prev,
				fixed: 0,
				weight: ticks * CROSS_VOICE_WEIGHT_PER_TICK,
				min: CROSS_VOICE_MIN_GAP * noteScale,
			});
		}
		prev = i;
	});
}

/** 元素在單位寬下自然分配到的寬度，含固定留白。 */
export function naturalWidth(el: BeatElement, unit: number): number {
	return marginOf(el, 'left', 'width') + el.weight * unit + marginOf(el, 'right', 'width');
}

/** 建立拍點與距離限制，回傳指定單位寬下的位置與總寬。 */
function createBeatSolver(
	voices: ReadonlyArray<readonly BeatElement[]>,
	scale: SpacingScale,
): { columns: BeatColumn[]; solve: (unit: number) => { xs: number[]; end: number } } {
	const columns = mergeColumns(voices);
	const columnOf = new Map(columns.flatMap((column, i) => column.elements.map((el) => [el, i] as const)));
	const endRules = voices.flatMap((voice) => addVoiceRules(voice, columns, columnOf, scale));
	addCrossVoiceRules(voices, columns, columnOf, scale);

	const farthest = (rules: DistanceRule[], xs: number[], unit: number): number =>
		Math.max(
			...rules.map((r) => (r.from < 0 ? 0 : xs[r.from]!) + Math.max(r.fixed + r.weight * unit, r.min)),
		);
	const solve = (unit: number): { xs: number[]; end: number } => {
		const xs: number[] = [];
		for (const column of columns) xs.push(farthest(column.rules, xs, unit));
		return { xs, end: columns.length > 0 ? farthest(endRules, xs, unit) : 0 };
	};
	return { columns, solve };
}

/** 所有聲部的拍點合併後，以指定單位寬排開所需的總寬；節奏互相交錯時會大於任一聲部單獨所需。 */
export function mergedBeatsWidth(
	voices: ReadonlyArray<readonly BeatElement[]>,
	unit: number,
	scale: SpacingScale,
): number {
	return createBeatSolver(voices, scale).solve(unit).end;
}

/**
 * 計算小節內所有聲部共用的拍點，並把中心位置寫入各元素的 `x`；同一起拍的 `x` 必定相同。
 *
 * 每個拍點取所有距離限制的最大值，再以二分搜尋求出剛好填滿寬度的單位寬。
 * 連最小距離都放不下時，等比例壓縮到指定寬度內。
 *
 * @param voices 各聲部依時間排序的元素
 * @param startX 可用區域左緣
 * @param width 可用寬度
 * @returns 每單位時值權重對應的寬度
 */
export function layoutBeats(
	voices: ReadonlyArray<readonly BeatElement[]>,
	startX: number,
	width: number,
	scale: SpacingScale,
): number {
	const { columns, solve } = createBeatSolver(voices, scale);
	if (columns.length === 0) return 0;

	let unit = 0;
	let result = solve(0);
	if (result.end < width) {
		let high = 1;
		let doublings = 0;
		while (solve(high).end < width && doublings < MAX_UNIT_DOUBLINGS) {
			high *= 2;
			doublings += 1;
		}
		// 放大到上限仍放不滿（權重為 0 或寬度不是有限值）：無法再拉伸，保持自然寬度
		if (solve(high).end >= width) {
			for (let i = 0; i < 50; i += 1) {
				const mid = (unit + high) / 2;
				if (solve(mid).end <= width) unit = mid;
				else high = mid;
			}
			result = solve(unit);
		}
	}
	const compression = result.end > width ? width / result.end : 1;
	columns.forEach((column, i) => {
		for (const el of column.elements) el.setX(startX + result.xs[i]! * compression);
	});
	return unit;
}

/**
 * 依權重分配一行中各小節的寬度，並保證每個小節不小於最小寬。
 *
 * 所有小節都夠寬時就是單純的等比例分配；連最小寬總和都放不下時，依最小寬等比例壓縮。
 *
 * @returns `unit` 為未被最小寬撐開的小節，每單位權重分到的寬度
 */
export function distributeWidths(
	columns: ReadonlyArray<{ weight: number; minWidth: number }>,
	totalWidth: number,
): { widths: number[]; unit: number } {
	const minTotal = sum(columns.map((column) => column.minWidth));
	const unitOf = (weight: number, width: number): number => width / Math.max(weight, 1);
	if (minTotal >= totalWidth) {
		const widths = columns.map((column) => (column.minWidth / minTotal) * totalWidth);
		return { widths, unit: unitOf(sum(columns.map((column) => column.weight)), totalWidth) };
	}
	const pinned = new Set<number>();
	for (;;) {
		const free = columns.filter((_, i) => !pinned.has(i));
		const pinnedWidth = sum(columns.filter((_, i) => pinned.has(i)).map((column) => column.minWidth));
		const unit = unitOf(sum(free.map((column) => column.weight)), totalWidth - pinnedWidth);
		const tooNarrow = columns.flatMap((column, i) =>
			!pinned.has(i) && column.weight * unit < column.minWidth ? [i] : [],
		);
		if (tooNarrow.length === 0) {
			const widths = columns.map((column, i) => (pinned.has(i) ? column.minWidth : column.weight * unit));
			return { widths, unit };
		}
		for (const i of tooNarrow) pinned.add(i);
	}
}
