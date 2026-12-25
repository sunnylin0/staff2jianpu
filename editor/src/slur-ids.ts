/** 圓滑線的配對、編號與移除，以及切斷跨小節的連結線。 */
import type { NoteEvent, Part, PartMeasure } from './types';

interface SlurPair {
	id: string;
	start: NoteEvent;
	end: NoteEvent;
}

/**
 * 依先後順序配對圓滑線的兩端。
 *
 * MusicXML 與 ABC 的多條圓滑線會共用編號，不能只靠編號判斷是否為同一條。
 */
export function pairSlurs(measures: ReadonlyArray<Pick<PartMeasure, 'voices'>>): SlurPair[] {
	const pairs: SlurPair[] = [];
	let open: Array<{ id: string; voice: number; ev: NoteEvent }> = [];
	for (const { voices } of measures) {
		/** 同一小節內，結尾在上方聲部、起點在下方聲部的圓滑線。 */
		const strayEnds = new Map<string, NoteEvent>();
		voices.forEach(({ events }, voice) => {
			for (const ev of events) {
				for (const id of ev.slurEnd) {
					const candidates = open.filter((o) => o.id === id);
					const start = candidates.filter((o) => o.voice === voice).at(-1) ?? candidates.at(-1);
					if (start) {
						open = open.filter((o) => o !== start);
						pairs.push({ id, start: start.ev, end: ev });
					} else strayEnds.set(id, ev);
				}
				for (const id of ev.slurStart) {
					const end = strayEnds.get(id);
					// 結尾在同一聲部較早的位置，是另一條線留下的
					if (end && !events.includes(end)) {
						strayEnds.delete(id);
						pairs.push({ id, start: ev, end });
					} else open.push({ id, voice, ev });
				}
			}
		});
	}
	return pairs;
}

/**
 * 多條圓滑線共用編號時重新編號；繪製、選取與刪除都以編號識別一條線。
 *
 * 沒有共用的編號維持不變。
 */
export function separateSlurIds(part: Part): void {
	const events = part.measures.flatMap((m) => m.voices.flatMap((v) => v.events));
	const used = new Set(events.flatMap((ev) => [...ev.slurStart, ...ev.slurEnd]));
	const repeated = (ids: string[]): string[] => ids.filter((id, i) => ids.indexOf(id) !== i);
	const shared = new Set([
		...repeated(events.flatMap((ev) => ev.slurStart)),
		...repeated(events.flatMap((ev) => ev.slurEnd)),
	]);
	if (shared.size === 0) return;

	let seq = 0;
	const nextId = (id: string): string => {
		let next: string;
		do {
			seq += 1;
			next = `${id}-${seq}`;
		} while (used.has(next));
		return next;
	};
	for (const { id, start, end } of pairSlurs(part.measures)) {
		if (!shared.has(id)) continue;
		const next = nextId(id);
		start.slurStart[start.slurStart.indexOf(id)] = next;
		end.slurEnd[end.slurEnd.indexOf(id)] = next;
	}
	// 找不到另一端的線也各自編號，才不會被當成同一條
	const renameRest = (id: string): string => (shared.has(id) ? nextId(id) : id);
	for (const ev of events) {
		ev.slurStart = ev.slurStart.map(renameRest);
		ev.slurEnd = ev.slurEnd.map(renameRest);
	}
}

/** 移除連進指定小節（以索引表示）的連結線。 */
export function breakTiesInto(part: Part, index: number): void {
	for (const { events } of part.measures[index - 1]?.voices ?? []) {
		const last = events[events.length - 1];
		if (last) last.tieStart = false;
	}
}

/** 移除分部中指定編號的圓滑線兩端。 */
export function removeSlurs(part: Part, ids: ReadonlySet<string>): void {
	if (ids.size === 0) return;
	for (const { events } of part.measures.flatMap((m) => m.voices)) {
		for (const ev of events) {
			ev.slurStart = ev.slurStart.filter((id) => !ids.has(id));
			ev.slurEnd = ev.slurEnd.filter((id) => !ids.has(id));
		}
	}
}
