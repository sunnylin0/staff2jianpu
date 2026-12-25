/** 五線譜音符的點選範圍：每個音符頭、休止符與倚音各一塊，對應到專案檔中的音。 */
import { STEPS } from '../theory';
import type { NoteEvent } from '../types';
import type { StaffMarkInput } from './staff-marks';

/** 一塊點選範圍；高度以第一線為 0，Y 軸向下。 */
export interface StaffHit {
	measureNo: number;
	voiceIndex: number;
	eventIndex: number;
	/** 在 `pitches` 中的索引；休止符為 0。 */
	pitchIndex: number;
	left: number;
	right: number;
	top: number;
	bottom: number;
	/** 圖形中心的高度，與其他聲部重疊時以此劃分。 */
	centerY: number;
}

/** 各尺寸以譜線間距為單位。 */
const HIT = {
	/** 音符頭左右各加寬的範圍。 */
	side: 0.15,
	/** 音符頭中心到相鄰音的界線。 */
	half: 0.5,
	/** 和弦最外側（或單音上下）再加高的範圍。 */
	outer: 0.25,
	/** 休止符的最小高度。 */
	restHeight: 1.5,
};

/** 由低到高排列的音在 `pitches` 中的索引；同一音級維持原順序，與 abcjs 相同。 */
function pitchOrder(event: NoteEvent): number[] {
	const stepOf = (i: number): number => {
		const { octave, step } = event.pitches[i]!;
		return octave * 7 + STEPS.indexOf(step);
	};
	return event.pitches.map((_, i) => i).sort((a, b) => stepOf(a) - stepOf(b));
}

/** 緊接在主音前面、會畫成小音符的倚音索引。 */
function graceIndices(events: readonly NoteEvent[], mainIndex: number): number[] {
	const out: number[] = [];
	for (let i = mainIndex - 1; i >= 0 && events[i]!.grace; i -= 1) {
		if (events[i]!.pitches.length > 0) out.unshift(i);
	}
	return out;
}

/** 不同聲部的範圍重疊時，以兩者中心的中點為界；中心相同時第一聲部取上半。 */
function separateVoices(hits: StaffHit[]): void {
	hits.forEach((a, i) => {
		for (const b of hits.slice(i + 1)) {
			if (a.voiceIndex === b.voiceIndex || a.measureNo !== b.measureNo) continue;
			if (a.left >= b.right || b.left >= a.right || a.top >= b.bottom || b.top >= a.bottom) continue;
			const aFirst = a.centerY === b.centerY ? a.voiceIndex < b.voiceIndex : a.centerY < b.centerY;
			const [upper, lower] = aFirst ? [a, b] : [b, a];
			const border = (a.centerY + b.centerY) / 2;
			upper.bottom = Math.min(upper.bottom, border);
			lower.top = Math.max(lower.top, border);
		}
	});
}

/**
 * 列出一行五線譜的點選範圍。
 *
 * @param notes 整行的音符與休止符
 * @param space 譜線間距
 * @param eventsOf 回傳指定小節與聲部的所有事件，用來找出主音前的倚音
 */
export function layoutStaffHits(
	notes: readonly StaffMarkInput[],
	space: number,
	eventsOf: (measureNo: number, voiceIndex: number) => readonly NoteEvent[],
): StaffHit[] {
	const hits = notes.flatMap(({ event, eventIndex, measureNo, voiceIndex, box }): StaffHit[] => {
		const base = { measureNo, voiceIndex };
		const headHit = (
			{ left, right, y }: { left: number; right: number; y: number },
			target: { eventIndex: number; pitchIndex: number },
			[isLowest, isHighest]: [boolean, boolean],
		): StaffHit => ({
			...base,
			...target,
			left: left - HIT.side * space,
			right: right + HIT.side * space,
			top: y - (HIT.half + (isHighest ? HIT.outer : 0)) * space,
			bottom: y + (HIT.half + (isLowest ? HIT.outer : 0)) * space,
			centerY: y,
		});
		const chordHits = (
			heads: ReadonlyArray<{ left: number; right: number; y: number }>,
			target: NoteEvent,
			targetIndex: number,
		): StaffHit[] => {
			const order = pitchOrder(target);
			return heads.map((head, i) =>
				headHit(head, { eventIndex: targetIndex, pitchIndex: order[i] ?? 0 }, [
					i === 0,
					i === heads.length - 1,
				]),
			);
		};
		const events = eventsOf(measureNo, voiceIndex);
		const graces = graceIndices(events, eventIndex);
		const graceHits = box.graces
			.slice(0, graces.length)
			.flatMap((heads, i) => chordHits(heads, events[graces[i]!]!, graces[i]!));
		if (box.heads.length === 0) {
			const centerY = (box.top + box.bottom) / 2;
			const half = Math.max(box.bottom - box.top, HIT.restHeight * space) / 2;
			const left = Math.max(box.left, ...graceHits.map((hit) => hit.right));
			const rest = { left, right: box.right, top: centerY - half, bottom: centerY + half, centerY };
			return [...graceHits, { ...base, eventIndex, pitchIndex: 0, ...rest }];
		}
		return [...graceHits, ...chordHits(box.heads, event, eventIndex)];
	});
	separateVoices(hits);
	return hits;
}
