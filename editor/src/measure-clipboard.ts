/** 小節內容的複製、清空與貼上；拍號、小節線、換行與小節寬度不屬於內容。規則見規格 0004 第 4、5 節。 */
import { findGlobalMeasureIndex } from './measure-lookup';
import { extendLineStarts } from './line-starts';
import { restSpans, splitRestsAround } from './multi-rest';
import { fillRestSpans } from './skeleton-align';
import { appendMeasures } from './skeleton-edit';
import { breakTiesInto, pairSlurs } from './slur-ids';
import { measureQuarterBeats, eventQuarterBeats } from './theory';
import type { JianpuProject, NoteEvent, Part, PartMeasure } from './types';

export type MeasureContent = Pick<PartMeasure, 'multiRest' | 'voices' | 'dynamics' | 'texts'>;

/** 複製的內容：每個分部各有相同數量的小節。 */
export interface MeasureClip {
	parts: MeasureContent[][];
	/** 複製時各小節依拍號應有的四分音符拍數。 */
	beats: number[];
}

/** 連續小節與分部的範圍。 */
export interface MeasureRange {
	partIdxs: readonly number[];
	fromNo: number;
	toNo: number;
}

export const emptyContent = (multiRest: number | null = null): MeasureContent => ({
	multiRest,
	voices: [{ events: [] }],
	dynamics: [],
	texts: [],
});

const eventsOf = (measures: readonly MeasureContent[]): NoteEvent[] =>
	measures.flatMap((m) => m.voices.flatMap((v) => v.events));

/** 一組連音：來源的編號、新編號與已寫出的音符。 */
interface TupletGroup {
	source: string;
	next: string;
	events: NoteEvent[];
}

/**
 * 連音已寫出的音符是否剛好補滿整組；例如三連音要三個相同時值，或長度相當的組合。
 *
 * 六連音的一半也能平分成六份，但每份比寫出的音符都短，不算補滿。
 */
function isWholeTuplet(events: readonly NoteEvent[], actual: number): boolean {
	const beatsOf = (ev: NoteEvent): number => eventQuarterBeats({ ...ev, tuplet: null });
	const unit = events.reduce((sum, ev) => sum + beatsOf(ev), 0) / actual;
	const shortest = Math.min(...events.map((ev) => beatsOf({ ...ev, dots: 0 })));
	return Number.isInteger(Math.log2(unit)) && unit >= shortest;
}

/**
 * 讓每組連音各有自己的編號；MusicXML 匯入時各小節從頭編號，相鄰小節會重複。
 *
 * 前一小節結尾的連音還沒補滿時，才與下一小節開頭相同編號的視為同一組。
 */
function separateTuplets(measures: readonly MeasureContent[]): void {
	const voiceCount = Math.max(0, ...measures.map((m) => m.voices.length));
	let seq = 0;
	for (let v = 0; v < voiceCount; v += 1) {
		let open: TupletGroup | null = null;
		for (const measure of measures) {
			const events = (measure.voices[v]?.events ?? []).filter((ev) => !ev.grace);
			const groups = new Map<string, TupletGroup>();
			const [first] = events;
			if (open && first?.tuplet?.id === open.source) groups.set(open.source, open);
			for (const { tuplet, ...ev } of events) {
				if (!tuplet) continue;
				let group = groups.get(tuplet.id);
				if (!group) {
					seq += 1;
					group = { source: tuplet.id, next: `group-${seq}`, events: [] };
					groups.set(tuplet.id, group);
				}
				group.events.push({ ...ev, tuplet });
				tuplet.id = group.next;
			}
			const last = events.at(-1)?.tuplet;
			const tail: TupletGroup | undefined = last
				? [...groups.values()].find(({ next }) => next === last.id)
				: undefined;
			open = tail && last && !isWholeTuplet(tail.events, last.actual) ? tail : null;
		}
	}
}

/** 取出一段小節的副本；休止裁切到範圍內，只有一端在範圍內的連結線與圓滑線不保留。 */
function extractMeasures(source: readonly MeasureContent[], start: number, count: number): MeasureContent[] {
	const rests = restSpans(source);
	const copies = new Map<NoteEvent, NoteEvent>();
	const out = Array.from({ length: count }, (_, i): MeasureContent => {
		const at = start + i;
		const rest = rests.find((span) => at >= span.start && at < span.end);
		if (rest) {
			const span = Math.min(rest.end, start + count) - at;
			const multiRest = at === Math.max(rest.start, start) && span > 1 ? span : null;
			return { ...emptyContent(multiRest), voices: structuredClone(source[at]!.voices) };
		}
		const measure = source[at];
		if (!measure) return emptyContent();
		const voices = measure.voices.map(({ events }) => ({
			events: events.map((ev) => {
				const copy: NoteEvent = { ...structuredClone(ev), slurStart: [], slurEnd: [] };
				copies.set(ev, copy);
				return copy;
			}),
		}));
		const { dynamics, texts } = structuredClone({ dynamics: measure.dynamics, texts: measure.texts });
		return { multiRest: null, voices, dynamics, texts };
	});
	for (const { events } of out[count - 1]?.voices ?? []) {
		const last = events[events.length - 1];
		if (last) last.tieStart = false;
	}
	separateTuplets(out);
	pairSlurs(source).forEach((pair, i) => {
		const [from, to] = [copies.get(pair.start), copies.get(pair.end)];
		if (!from || !to) return;
		from.slurStart.push(`${i}`);
		to.slurEnd.push(`${i}`);
	});
	return out;
}

/** 移除有一端在範圍內的圓滑線，以及從前一小節連進來的連結線。 */
function detachLines(part: Part, from: number, to: number): void {
	const inside = new Set(eventsOf(part.measures.slice(from, to + 1)));
	const without = (ids: string[], id: string): string[] => {
		const at = ids.indexOf(id);
		return ids.filter((_, i) => i !== at);
	};
	for (const { id, start, end } of pairSlurs(part.measures)) {
		if (!inside.has(start) && !inside.has(end)) continue;
		start.slurStart = without(start.slurStart, id);
		end.slurEnd = without(end.slurEnd, id);
	}
	breakTiesInto(part, from);
}

/** 重新編號圓滑線與連音，避免與分部既有的混在一起。 */
function renewIds(measures: readonly MeasureContent[], part: Part): void {
	const used = new Set(
		eventsOf(part.measures).flatMap((ev) => [...ev.slurStart, ...ev.slurEnd, ev.tuplet?.id ?? '']),
	);
	const renamed = new Map<string, string>();
	let seq = 0;
	const rename = (kind: 'slur' | 'tup', id: string): string => {
		const key = `${kind}:${id}`;
		let next = renamed.get(key);
		if (next === undefined) {
			do {
				seq += 1;
				next = `${kind}-paste-${seq}`;
			} while (used.has(next));
			renamed.set(key, next);
		}
		return next;
	};
	for (const ev of eventsOf(measures)) {
		ev.slurStart = ev.slurStart.map((id) => rename('slur', id));
		ev.slurEnd = ev.slurEnd.map((id) => rename('slur', id));
		if (ev.tuplet?.id) ev.tuplet.id = rename('tup', ev.tuplet.id);
	}
}

const indexOfMeasure = (project: JianpuProject, no: number): number => findGlobalMeasureIndex(project, no);

/** 複製範圍內各分部的小節內容。 */
export function copyMeasures(project: JianpuProject, { partIdxs, fromNo, toNo }: MeasureRange): MeasureClip {
	const from = indexOfMeasure(project, fromNo);
	const count = indexOfMeasure(project, toNo) - from + 1;
	return {
		parts: partIdxs.map((idx) => extractMeasures(project.parts[idx]!.measures, from, count)),
		beats: project.global.measures.slice(from, from + count).map(measureQuarterBeats),
	};
}

/** 清空範圍內的小節內容，數小節休止維持原樣；原本就沒有內容時回傳 `false`。 */
export function clearMeasuresCommand(
	project: JianpuProject,
	{ partIdxs, fromNo, toNo }: MeasureRange,
): boolean {
	const from = indexOfMeasure(project, fromNo);
	const to = indexOfMeasure(project, toNo);
	let changed = false;
	for (const partIdx of partIdxs) {
		const part = project.parts[partIdx]!;
		const rests = restSpans(part.measures);
		const filled = part.measures.filter(
			(m, i) =>
				i >= from &&
				i <= to &&
				!rests.some(({ start, end }) => i >= start && i < end) &&
				(eventsOf([m]).length > 0 || m.dynamics.length > 0 || m.texts.length > 0),
		);
		if (filled.length === 0) continue;
		detachLines(part, from, to);
		for (const measure of filled) Object.assign(measure, emptyContent());
		changed = true;
	}
	return changed;
}

/** 從指定小節起貼上時，曲尾還缺少的小節數。 */
export function missingMeasures(project: JianpuProject, clip: MeasureClip, fromNo: number): number {
	const needed = indexOfMeasure(project, fromNo) + (clip.parts[0]?.length ?? 0);
	return Math.max(0, needed - project.global.measures.length);
}

/** 以小節貼上：從指定小節起逐小節取代內容，曲尾放不下時補小節；`partIdxs` 依順序對應複製的分部。 */
export function pasteMeasuresCommand(
	project: JianpuProject,
	clip: MeasureClip,
	partIdxs: readonly number[],
	fromNo: number,
): boolean {
	const from = indexOfMeasure(project, fromNo);
	const count = clip.parts[0]?.length ?? 0;
	if (from < 0 || count <= 0 || partIdxs.length !== clip.parts.length) return false;
	const lastNo = project.global.measures.at(-1)!.no;
	const missing = missingMeasures(project, clip, fromNo);
	appendMeasures(project, missing);
	partIdxs.forEach((partIdx, i) => {
		const part = project.parts[partIdx]!;
		const contents = extractMeasures(clip.parts[i]!, 0, count);
		splitRestsAround(part, from, from + count - 1);
		detachLines(part, from, from + count - 1);
		renewIds(contents, part);
		contents.forEach((content, k) => {
			const measure = part.measures[from + k];
			if (measure) Object.assign(measure, content);
		});
	});
	for (const part of project.parts) fillRestSpans(part, project.global.measures);
	if (missing > 0) extendLineStarts(project, lastNo);
	return true;
}
