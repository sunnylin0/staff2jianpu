/** 以音符貼上：依目標拍號把複製的音符重新分配到各小節。規則見規格 0004 第 5.3 節。 */
import { createRestEvent } from './project-builder';
import { DURATION_QUARTER_BEATS, eventQuarterBeats } from './theory';
import type { DurationValue, GlobalMeasure, NoteEvent } from './types';
import { emptyContent, type MeasureClip, type MeasureContent } from './measure-clipboard';

/** 連音換算成拍數的誤差容許值，與拍數檢查一致。 */
const EPSILON = 0.02;

const PIECES = (Object.entries(DURATION_QUARTER_BEATS) as Array<[DurationValue, number]>)
	.flatMap(([duration, beats]) => [
		{ duration, dots: 0, beats },
		{ duration, dots: 1, beats: beats * 1.5 },
	])
	.sort((a, b) => b.beats - a.beats);

const beatsPerMeasure = ({ time }: Pick<GlobalMeasure, 'time'>): number => (time[0] * 4) / time[1];

/** 將拍數拆成可記譜的時值；從非整拍開始時由短到長，讓後面的音落在拍上。無法表示時回傳 `null`。 */
function notatePieces(beats: number, start: number): typeof PIECES | null {
	const pieces: typeof PIECES = [];
	let left = beats;
	while (left > EPSILON) {
		const piece = PIECES.find((p) => p.beats <= left + EPSILON);
		if (!piece) return null;
		pieces.push(piece);
		left -= piece.beats;
	}
	const offBeat = Math.abs(start - Math.round(start)) > EPSILON;
	return offBeat ? pieces.reverse() : pieces;
}

/** 一起移動的音符：單一音符、休止，或一整組連音；前後可帶倚音。 */
interface Unit {
	start: number;
	beats: number;
	events: NoteEvent[];
	before: NoteEvent[];
	after: NoteEvent[];
	/** 來源沒有音符處補上的休止。 */
	filler?: 'gap' | 'multiRest';
}

const unitAt = (start: number, events: NoteEvent[], filler?: Unit['filler'], beats = 0): Unit => ({
	start,
	beats,
	events,
	before: [],
	after: [],
	...(filler ? { filler } : {}),
});

const voiceBeats = (events: readonly NoteEvent[]): number =>
	events.reduce((sum, ev) => sum + eventQuarterBeats(ev), 0);

/** 來源各小節的拍數：所有分部與聲部中最長者；全部沒有內容時依原拍號。 */
function sourceLengths(clip: MeasureClip): number[] {
	return clip.beats.map((nominal, i) => {
		const longest = Math.max(
			0,
			...clip.parts.flatMap((part) => part[i]!.voices.map((v) => voiceBeats(v.events))),
		);
		return longest === 0 || Math.abs(longest - nominal) <= EPSILON ? nominal : longest;
	});
}

/** 將一個聲部排成依序的單位，沒有音符處以休止補齊，讓各聲部與分部保持對齊。 */
function readVoice(
	part: readonly MeasureContent[],
	voiceIdx: number,
	lengths: readonly number[],
	anchors: NoteEvent[][],
): Unit[] {
	const units: Unit[] = [];
	let measureStart = 0;
	let restUntil = 0;
	part.forEach((measure, i) => {
		const length = lengths[i]!;
		const end = measureStart + length;
		const events = measure.voices[voiceIdx]?.events ?? [];
		const anchor: NoteEvent[] = [...events];
		let pos = measureStart;
		if (measure.multiRest && measure.multiRest > 1) restUntil = i + measure.multiRest;
		const inRest = i < restUntil;
		const last = units.at(-1);
		if (inRest && last?.filler === 'multiRest') last.beats += length;
		else {
			let graces: NoteEvent[] = [];
			let group: Unit | null = null;
			for (const ev of events) {
				if (ev.grace) {
					graces.push(ev);
					continue;
				}
				const previous = group?.events.at(-1)?.tuplet;
				const { tuplet } = ev;
				const joins =
					group && tuplet && previous && tuplet.id === previous.id && tuplet.actual === previous.actual;
				if (group && joins) group.events.push(...graces, ev);
				else {
					group = unitAt(pos, [ev]);
					group.before = graces;
					units.push(group);
				}
				graces = [];
				const beats = eventQuarterBeats(ev);
				group.beats += beats;
				pos += beats;
			}
			if (group) group.after = graces;
			if (end - pos > EPSILON) {
				const rest = createRestEvent();
				anchor.push(rest);
				const gap = unitAt(pos, [rest], inRest ? 'multiRest' : 'gap', end - pos);
				if (!group) gap.before = graces;
				units.push(gap);
			}
		}
		if (voiceIdx === 0) anchors.push(anchor);
		measureStart = end;
	});
	return units;
}

/** 音符拆開後的其中一段；歌詞與記號留在第一段，圓滑線結束在最後一段。 */
function splitEvent(
	ev: NoteEvent,
	piece: (typeof PIECES)[number],
	isFirst: boolean,
	isLast: boolean,
): NoteEvent {
	const { duration, dots } = piece;
	const copy = structuredClone(ev);
	const tied = ev.type !== 'rest';
	const base: NoteEvent = isFirst
		? copy
		: {
				...createRestEvent(),
				type: ev.type,
				pitches: copy.pitches,
				articulations: [],
				techniques: [],
				lyrics: [],
				tremolo: 0,
				slurStart: [],
			};
	return {
		...base,
		duration,
		dots,
		tieStart: isLast ? ev.tieStart : tied,
		slurEnd: isLast ? copy.slurEnd : [],
	};
}

/**
 * 依目標拍號重新分配複製的內容；`targets` 為目標小節起到曲尾的小節，超過時沿用最後一小節的拍號。
 *
 * 來源與目標的小節拍數完全相同時原樣回傳，結果與以小節貼上相同。連音跨過小節線時整組留在前一小節，
 * 後面的音仍在原本的拍點，因此各聲部與分部保持對齊。
 */
export function reflowClip(clip: MeasureClip, targets: readonly GlobalMeasure[]): MeasureClip {
	const capacity = (i: number): number => beatsPerMeasure(targets[Math.min(i, targets.length - 1)]!);
	const lengths = sourceLengths(clip);
	if (lengths.every((length, i) => Math.abs(length - capacity(i)) <= EPSILON)) return clip;

	const barStarts = [0];
	const barAt = (pos: number): number => {
		while (barStarts.at(-1)! <= pos + EPSILON) {
			barStarts.push(barStarts.at(-1)! + capacity(barStarts.length - 1));
		}
		let bar = barStarts.length - 1;
		while (bar > 0 && barStarts[bar]! > pos + EPSILON) bar -= 1;
		return bar;
	};

	const placedParts = clip.parts.map((part) => {
		const voiceCount = Math.max(1, ...part.map((m) => m.voices.length));
		const anchors: NoteEvent[][] = [];
		const placed = new Map<NoteEvent, { bar: number; event: NoteEvent }>();
		const fillers = new Map<NoteEvent, Unit['filler']>();
		const voices = Array.from({ length: voiceCount }, (_, voiceIdx) => {
			const bars: NoteEvent[][] = [];
			const put = (bar: number, event: NoteEvent, source: NoteEvent, filler?: Unit['filler']): void => {
				(bars[bar] ??= []).push(event);
				if (!placed.has(source)) placed.set(source, { bar, event });
				if (filler) fillers.set(event, filler);
			};
			for (const unit of readVoice(part, voiceIdx, lengths, anchors)) {
				const { start, beats, filler } = unit;
				const [source] = unit.events;
				const end = start + beats;
				const firstBar = barAt(start);
				const segments: Array<{ bar: number; pieces: typeof PIECES | null }> = [];
				for (let bar = firstBar, pos = start; end - pos > EPSILON; bar += 1) {
					barAt(pos);
					const next = Math.min(end, barStarts[bar + 1]!);
					segments.push({ bar, pieces: notatePieces(next - pos, pos - barStarts[bar]!) });
					pos = next;
				}
				const isSplit = !source!.tuplet && (filler || segments.length > 1);
				for (const ev of unit.before) put(firstBar, structuredClone(ev), ev);
				let lastBar = firstBar;
				if (isSplit && segments.every(({ pieces }) => pieces)) {
					const pieces = segments.flatMap((s) => s.pieces!.map((piece) => ({ bar: s.bar, piece })));
					pieces.forEach(({ bar, piece }, i) => {
						put(bar, splitEvent(source!, piece, i === 0, i === pieces.length - 1), source!, filler);
					});
					lastBar = pieces.at(-1)!.bar;
				} else if (!filler) {
					for (const ev of unit.events) put(firstBar, structuredClone(ev), ev);
				}
				for (const ev of unit.after) put(lastBar, structuredClone(ev), ev);
			}
			return bars;
		});
		return { part, voices, anchors, placed, fillers };
	});

	const count = Math.max(1, ...placedParts.flatMap(({ voices }) => voices.map((bars) => bars.length)));
	const parts = placedParts.map(({ part, voices, anchors, placed, fillers }) => {
		const contents = Array.from({ length: count }, (_, bar): MeasureContent => {
			const filled = voices.map((bars) => {
				const events = bars[bar] ?? [];
				if (bar === count - 1) {
					const used = voiceBeats(events);
					for (const { duration, dots } of notatePieces(capacity(bar) - used, used) ?? []) {
						const rest = createRestEvent(duration, dots);
						fillers.set(rest, 'gap');
						events.push(rest);
					}
				}
				return { events };
			});
			// 其他聲部只剩補上的休止時不保留
			while (filled.length > 1 && filled.at(-1)!.events.every((ev) => fillers.has(ev))) filled.pop();
			return { ...emptyContent(), voices: filled };
		});
		const locate = (measureIdx: number, at: number): { bar: number; at: number } => {
			const anchor = anchors[measureIdx]!;
			const target = placed.get(anchor[Math.min(at, anchor.length - 1)]!);
			if (!target) return { bar: 0, at: 0 };
			return { bar: target.bar, at: contents[target.bar]!.voices[0]!.events.indexOf(target.event) };
		};
		part.forEach((measure, i) => {
			for (const item of measure.dynamics) {
				const { bar, at } = locate(i, item.at);
				contents[bar]!.dynamics.push({ ...structuredClone(item), at });
			}
			for (const item of measure.texts) {
				const { bar, at } = locate(i, item.at);
				contents[bar]!.texts.push({ ...structuredClone(item), at });
			}
		});
		// 整小節都來自數小節休止時，維持合併顯示
		const isMultiRest = contents.map(
			({ voices: [first, ...others], dynamics, texts }) =>
				others.length === 0 &&
				dynamics.length + texts.length === 0 &&
				first!.events.length > 0 &&
				first!.events.every((ev) => fillers.get(ev) === 'multiRest'),
		);
		for (let from = 0; from < count; from += 1) {
			let to = from;
			while (isMultiRest[to]) to += 1;
			if (to - from < 2) continue;
			for (let i = from; i < to; i += 1) contents[i] = emptyContent(i === from ? to - from : null);
			from = to - 1;
		}
		return contents;
	});
	return { parts, beats: Array.from({ length: count }, (_, i) => capacity(i)) };
}
