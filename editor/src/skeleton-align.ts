/** 讓分部的小節與全曲小節骨架一一對應：第 n 筆就是第 n 小節，數小節休止蓋住的小節也保存。 */
import { isMultiRest, isSilent, restLength } from './multi-rest';
import { createEmptyMeasure, createRestEvent } from './project-builder';
import { measureQuarterBeats, BEAT_EPSILON, eventQuarterBeats, notateBeats } from './theory';
import type { GlobalMeasure, NoteEvent, Part, PartMeasure } from './types';

const isRest = (ev: NoteEvent): boolean => ev.type === 'rest';

/** 依拍號填滿一小節的休止符。 */
export function fullMeasureRests(measure: GlobalMeasure): NoteEvent[] {
	return (notateBeats(measureQuarterBeats(measure)) ?? []).map(({ duration, dots }) =>
		createRestEvent(duration, dots),
	);
}

/**
 * 讓數小節休止涵蓋的每一小節都有整小節休止，拆開後拍數仍正確。
 *
 * 範圍不超過曲尾；其中任一小節有音符時不合併，以免音符被遮住。分部須已與骨架對齊。
 */
export function fillRestSpans(part: Part, measures: readonly GlobalMeasure[]): void {
	for (let start = 0; start < part.measures.length; start += 1) {
		const head = part.measures[start]!;
		if (!isMultiRest(head)) continue;
		const covered = part.measures.slice(start, start + restLength(head));
		const hasNotes = covered.some((m) => m.voices.some((v) => !v.events.every(isRest)));
		head.multiRest = hasNotes || covered.length < 2 ? null : covered.length;
		covered.forEach((measure, i) => {
			const target = measures[start + i]!;
			if (hasNotes) {
				for (const voice of measure.voices) {
					if (voice.events.length === 0) voice.events = fullMeasureRests(target);
				}
				return;
			}
			const beats = measure.voices[0]?.events.reduce((sum, ev) => sum + eventQuarterBeats(ev), 0) ?? 0;
			const isFull = Math.abs(beats - measureQuarterBeats(target)) <= BEAT_EPSILON;
			if (!isFull) measure.voices = [{ events: fullMeasureRests(target) }];
		});
		start += covered.length - 1;
	}
}

/**
 * 拍號改變後，把原本滿拍的整小節休止換成新的長度；有音符、記號或原本就不足拍的小節不更動。
 *
 * @param previous 各小節改變前的拍號，以小節號為鍵；只含有改變的小節
 */
export function refillRests(
	part: Part,
	measures: readonly GlobalMeasure[],
	previous: ReadonlyMap<number, GlobalMeasure['time']>,
): void {
	part.measures.forEach((measure, i) => {
		const time = previous.get(measure.no);
		if (!time || !isSilent(measure)) return;
		const full = measureQuarterBeats({ time });
		const isFull = measure.voices.every(
			({ events }) =>
				Math.abs(events.reduce((sum, ev) => sum + eventQuarterBeats(ev), 0) - full) <= BEAT_EPSILON,
		);
		if (isFull) for (const voice of measure.voices) voice.events = fullMeasureRests(measures[i]!);
	});
	fillRestSpans(part, measures);
}

/** 依骨架補齊分部缺少的小節，填整小節休止。 */
export function alignPartToSkeleton(part: Part, measures: readonly GlobalMeasure[]): void {
	const byNo = new Map(part.measures.map((m) => [m.no, m]));
	part.measures = measures.map((target): PartMeasure => {
		const existing = byNo.get(target.no);
		if (existing) return existing;
		return { ...createEmptyMeasure(target.no), voices: [{ events: fullMeasureRests(target) }] };
	});
	fillRestSpans(part, measures);
}
