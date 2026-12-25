/** 五線譜共用記號的垂直位置：由音符上下緣往外堆疊，與已占用的範圍重疊時再往外錯開。 */
import type { NoteEvent } from '../types';
import { DEFAULT_NOTE_SIZE } from '../styles';
import { stackAbove, techniqueMetrics, textMarkWidth, type MarkBox } from './marks';

/** 一個音符頭的左右緣與中心高度。 */
export interface HeadBox {
	left: number;
	right: number;
	y: number;
}

/** 音符在頁面上的範圍；高度以第一線為 0，Y 軸向下。 */
export interface StaffNoteBox extends MarkBox {
	/** 可以畫震音斜線的符桿區段；沒有符桿時為 `null`。 */
	stem: { x: number; top: number; bottom: number } | null;
	/** 各音符頭，由低音到高音；休止符為空陣列。 */
	heads: readonly HeadBox[];
	/** 主音左側的倚音音符頭，每個倚音一組，由左到右；各組由低音到高音。 */
	graces: ReadonlyArray<readonly HeadBox[]>;
}

export interface StaffMarkInput {
	event: NoteEvent;
	eventIndex: number;
	measureNo: number;
	voiceIndex: number;
	centerX: number;
	box: StaffNoteBox;
}

/** 一個音符的記號位置，高度以第一線為 0。 */
export interface PlacedStaffMarks extends Omit<StaffMarkInput, 'box'> {
	/** 演奏與裝飾記號的下緣，由此往上畫。 */
	articulationY: number;
	/** 畫在符桿上的震音；沒有符桿時併入演奏記號。 */
	tremolo: { x: number; bottom: number } | null;
	/** 各指法文字列的下緣。 */
	techniqueYs: number[];
}

/** 各記號由中心到邊緣的寬度，為預設字級下的像素。 */
const MARK_HALF_WIDTHS: Record<string, number> = {
	staccato: 1.8,
	tenuto: 3.2,
	accent: 3.2,
	marcato: 3.5,
	fermata: 5,
	trill: 5,
	mordent: 4,
	turn: 3.5,
};
const TREMOLO_HALF_WIDTH = 3;
/** 記號與音符、譜線的間隙。 */
const MARK_GAP = 1.5;

/** 震音斜線組的下緣，使整組落在符桿區段中央；尺寸與 `renderArticulationsAndTremolo` 一致。 */
function tremoloBottom(stem: { top: number; bottom: number }, strokes: number, scale: number): number {
	return (stem.top + stem.bottom) / 2 + (5 + (strokes - 1) * 1.2) * scale;
}

function marksHalfWidth(ev: NoteEvent, hasTremolo: boolean, scale: number): number {
	const names = [...ev.articulations, ...(ev.ornaments ?? [])];
	return Math.max(hasTremolo ? TREMOLO_HALF_WIDTH : 0, ...names.map((n) => MARK_HALF_WIDTHS[n] ?? 0)) * scale;
}

const flip = ({ left, right, top, bottom }: MarkBox): MarkBox => ({
	left,
	right,
	top: -bottom,
	bottom: -top,
});

/**
 * 決定一行五線譜所有共用記號的高度。第一聲部放在譜表上方，其餘聲部放在下方。
 *
 * @param notes 整行的音符與休止符
 * @param noteSize 記號依此字級縮放
 * @param articulationScale 演奏記號相對於預設字級的倍率
 * @param measureHeight 傳回指定音符演奏記號的總高度
 * @returns 各音符的記號位置，以及所有記號的上下緣（沒有記號時為 `null`）
 */
export function placeStaffMarks(
	notes: readonly StaffMarkInput[],
	{
		staffHeight,
		noteSize,
		articulationScale,
		measureHeight,
		arcs,
	}: {
		staffHeight: number;
		noteSize: number;
		articulationScale: number;
		measureHeight: (event: NoteEvent) => number;
		/** 弧線在譜表上下兩側占用的範圍，記號要往外讓開。 */
		arcs: { above: readonly MarkBox[]; below: readonly MarkBox[] };
	},
): { marks: PlacedStaffMarks[]; extent: { top: number; bottom: number } | null } {
	const { size, rowHeight, gap } = techniqueMetrics(noteSize);
	const markGap = (MARK_GAP * noteSize) / DEFAULT_NOTE_SIZE;
	// 下方的記號以上下翻轉的座標計算，沿用同一套往上錯開的規則
	const occupiedAbove: MarkBox[] = [...notes.map(({ box }) => ({ ...box })), ...arcs.above];
	const occupiedBelow = [...notes.map(({ box }) => box), ...arcs.below].map(flip);
	let top = Math.min(...arcs.above.map((box) => box.top));
	let bottom = Math.max(...arcs.below.map((box) => box.bottom));

	const marks = notes.map(({ box, ...note }): PlacedStaffMarks => {
		const { event, centerX, voiceIndex } = note;
		const isAbove = voiceIndex === 0;
		const occupied = isAbove ? occupiedAbove : occupiedBelow;
		// 記號一律放在譜線之外
		let edge = isAbove ? Math.min(box.top, -staffHeight) - markGap : -Math.max(box.bottom, 0) - markGap;
		const place = (half: number, height: number): number => {
			const near = stackAbove(occupied, {
				left: centerX - half,
				right: centerX + half,
				bottom: edge,
				height,
			});
			edge = near - height;
			const lower = isAbove ? near : height - near;
			top = Math.min(top, lower - height);
			bottom = Math.max(bottom, lower);
			return lower;
		};

		const onStem = event.tremolo > 0 && box.stem !== null;
		const height = measureHeight(onStem ? { ...event, tremolo: 0 } : event);
		const half = marksHalfWidth(event, event.tremolo > 0 && !onStem, articulationScale);
		const strokes = Math.min(4, Math.max(1, event.tremolo));
		return {
			...note,
			articulationY: height > 0 ? place(half, height) : 0,
			tremolo: onStem
				? { x: box.stem!.x, bottom: tremoloBottom(box.stem!, strokes, articulationScale) }
				: null,
			techniqueYs: event.techniques.map((text) =>
				place((textMarkWidth('technique', text, size) + gap) / 2, rowHeight),
			),
		};
	});
	const hasExtent = Number.isFinite(top) || Number.isFinite(bottom);
	return { marks, extent: hasExtent ? { top: Math.min(top, 0), bottom: Math.max(bottom, 0) } : null };
}
