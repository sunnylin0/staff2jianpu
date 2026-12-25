/** 五線譜的拍點元素與共用資料；不依賴 abcjs，可由主程式直接引用。 */
import { measureQuarterBeats, eventQuarterBeats } from '../theory';
import type { Clef, NoteEvent } from '../types';
import type { ElementPart } from './beat-element';
import { JianpuElement } from './jianpu-builder';

/** 預設音符字級下，五線譜相對於 abcjs 原尺寸的倍率。 */
export const STAFF_BASE_SCALE = 0.72;

/** 音符頭左右各留的空隙，隨五線譜大小縮放；間距計算允許數字的字寬略為重疊，音符頭則不行。 */
const HEAD_PADDING = 1.2;

/** 一個五線譜小節的內容，與版面無關。 */
export interface StaffMeasure {
	/** 各聲部的事件；沒有內容的第一聲部顯示全休止符。 */
	voices: NoteEvent[][];
	/** 不畫任何音符與休止符，用於另行繪製的數小節休止。 */
	isBlank: boolean;
	key: number;
	time: [number, number];
	clef: Clef;
}

/** 音符或休止符以拍點中心為準的占寬，單位為 abcjs 原尺寸。 */
export interface StaffBox {
	left: number;
	right: number;
	/** 音符頭（或休止符）寬度的一半。 */
	halfHead: number;
}

/** 該聲部是否只有一個占滿整小節的休止符，或完全沒有內容。 */
export function isFullMeasureRest(events: readonly NoteEvent[], time: readonly [number, number]): boolean {
	const visible = events.filter((ev) => !ev.grace);
	if (visible.length === 0) return true;
	const only = visible[0]!;
	return (
		visible.length === 1 &&
		(only.type === 'rest' || only.pitches.length === 0) &&
		eventQuarterBeats(only) >= measureQuarterBeats({ time })
	);
}

/** 有圖形的元素；其餘元素只保留長音後面的拍點。 */
export const isStaffGlyph = (el: JianpuElement): boolean => el.kind === 'note' || el.kind === 'rest0';

function boxParts(box: StaffBox, scale: number): ElementPart[] {
	const half = box.halfHead * scale + (HEAD_PADDING * scale) / STAFF_BASE_SCALE;
	const parts: ElementPart[] = [
		{ kind: 'notehead', dx: -half, width: half * 2, widthMode: 'both', layer: 'note' },
	];
	const left = box.left * scale;
	if (left > half) {
		parts.push({ kind: 'accidental', dx: -left, width: left - half, widthMode: 'left', layer: 'note' });
	}
	const right = box.right * scale;
	if (right > half) {
		parts.push({ kind: 'flagOrDot', dx: half, width: right - half, widthMode: 'right', layer: 'note' });
	}
	return parts;
}

/**
 * 將簡譜元素改成五線譜的占寬。拍點與時值權重不變，兩種記譜方式因此使用相同的節奏間距；
 * 長音與長休止只在起拍有圖形，後面各拍留白。歌詞與指法沿用簡譜的占寬。
 * 倚音由 abcjs 畫在主音左側，已含在主音的左寬內，因此不另建拍點。
 *
 * @param boxes 該聲部依序的音符與休止符占寬
 */
export function toStaffElements(
	elements: readonly JianpuElement[],
	boxes: readonly StaffBox[],
	scale: number,
): JianpuElement[] {
	let prevEventIndex: number | undefined;
	let glyphs = 0;
	return elements.flatMap((el) => {
		if (el.kind === 'grace') return [];
		if (el.kind === 'multi') return [el];
		const isStart = el.kind !== 'dash' && el.eventIndex !== prevEventIndex;
		prevEventIndex = el.eventIndex;
		const { onset, weight, event, eventIndex } = el;
		if (!isStart) return [new JianpuElement({ kind: 'dash', onset, weight, event, eventIndex })];
		const box = boxes[glyphs++];
		if (!box) throw new Error('五線譜音符數量與簡譜元素不一致');
		return [
			new JianpuElement({
				kind: el.kind,
				onset,
				weight,
				parts: [...boxParts(box, scale), ...el.parts.filter((part) => part.layer !== 'note')],
				event,
				eventIndex,
			}),
		];
	});
}
