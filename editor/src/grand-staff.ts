/** 大譜表：兩個相鄰分部的分組規則，以及分譜兩行共用的小節與休止。 */
import { resolveClef } from './theory';
import type { GlobalMeasure, JianpuProject, NoteEvent, Part, PartMeasure } from './types';

/** 分譜一起顯示的分部索引，由上到下；沒有成組時只有該分部。 */
export function partViewIndices(project: JianpuProject, partIdx: number): number[] {
	const id = project.parts[partIdx]?.grandStaffId;
	if (!id) return [partIdx];
	const members = project.parts.flatMap((part, idx) => (part.grandStaffId === id ? [idx] : []));
	return members.length === 2 && members[1] === members[0]! + 1 ? members : [partIdx];
}

/** 分譜的名稱；大譜表列出兩個分部，同名時只寫一次。 */
export function partViewName(parts: readonly Part[]): string {
	return [...new Set(parts.map((part) => part.name))].join('、');
}

/** 兩個分部的記譜方式不同時，一律改為五線譜。 */
function alignNotation(parts: readonly Part[]): void {
	if (new Set(parts.map((part) => part.notation ?? 'jianpu')).size === 1) return;
	for (const part of parts) {
		part.notation = 'staff';
		part.clef ??= resolveClef(part);
	}
}

/** 移除不完整的分組（不是剛好兩個相鄰分部），並讓同組的記譜方式一致。 */
export function normalizeGrandStaves(project: JianpuProject): void {
	const paired = project.parts.map((_, idx) => partViewIndices(project, idx));
	project.parts.forEach((part, idx) => {
		if (part.grandStaffId === undefined) return;
		const indices = paired[idx]!;
		if (indices.length < 2 || typeof part.grandStaffId !== 'string') delete part.grandStaffId;
		else if (indices[0] === idx) alignNotation(indices.map((i) => project.parts[i]!));
	});
}

/** 產生未使用過的分組識別碼。 */
export function nextGrandStaffId(used: ReadonlySet<string>): string {
	let seq = 1;
	while (used.has(`grand-${seq}`)) seq += 1;
	return `grand-${seq}`;
}

export function usedGrandStaffIds(project: JianpuProject): Set<string> {
	return new Set(project.parts.flatMap((part) => (part.grandStaffId ? [part.grandStaffId] : [])));
}

/** 指定分部能否與下一個分部組成大譜表。 */
export function canGroupWithNext(project: JianpuProject, upperIdx: number): boolean {
	const pair = [project.parts[upperIdx], project.parts[upperIdx + 1]];
	return pair.every((part) => part !== undefined && !part.grandStaffId);
}

/** 將指定分部與下一個分部組成大譜表；任一分部已在其他組時回傳 `false`。 */
export function groupGrandStaffCommand(project: JianpuProject, upperIdx: number): boolean {
	if (!canGroupWithNext(project, upperIdx)) return false;
	const parts = project.parts.slice(upperIdx, upperIdx + 2);
	const id = nextGrandStaffId(usedGrandStaffIds(project));
	for (const part of parts) part.grandStaffId = id;
	alignNotation(parts);
	return true;
}

/** 匯入時將同一樂器的兩行譜表（上行與緊接的下一個分部）組成大譜表，並以五線譜顯示。 */
export function groupImportedStaves(parts: readonly Part[], upperIdx: number): void {
	const pair = parts.slice(upperIdx, upperIdx + 2);
	if (upperIdx < 0 || pair.length < 2 || pair.some((part) => part.grandStaffId)) return;
	const id = nextGrandStaffId(new Set(parts.flatMap((part) => part.grandStaffId ?? [])));
	for (const part of pair) {
		part.grandStaffId = id;
		part.notation = 'staff';
		part.clef ??= resolveClef(part);
	}
}

/** 解散指定分部所屬的大譜表，兩個分部都保留。 */
export function ungroupGrandStaffCommand(project: JianpuProject, partIdx: number): boolean {
	const id = project.parts[partIdx]?.grandStaffId;
	if (!id) return false;
	for (const part of project.parts) {
		if (part.grandStaffId === id) delete part.grandStaffId;
	}
	return true;
}

const isPlainRest = (event: NoteEvent): boolean =>
	event.type === 'rest' && !event.chordName && event.lyrics.length === 0 && event.articulations.length === 0;

/** 小節沒有任何需要顯示的內容。 */
const isSilent = (measure: PartMeasure): boolean =>
	measure.voices.every((voice) => voice.events.every(isPlainRest)) &&
	measure.dynamics.length === 0 &&
	measure.texts.length === 0;

interface RestCoverage {
	measure: PartMeasure;
	/** 位於數小節休止的範圍內。 */
	covered: boolean;
	starts: boolean;
	ends: boolean;
}

function emptyMeasure(no: number): PartMeasure {
	return { no, multiRest: null, voices: [{ events: [] }], dynamics: [], texts: [] };
}

function restCoverage(globalMeasures: readonly GlobalMeasure[], part: Part): RestCoverage[] {
	const byNo = new Map(part.measures.map((m) => [m.no, m]));
	let remaining = 0;
	return globalMeasures.map(({ no }) => {
		const measure = byNo.get(no) ?? emptyMeasure(no);
		const starts = (measure.multiRest ?? 1) > 1;
		if (starts) remaining = measure.multiRest!;
		const covered = remaining > 0;
		if (covered) remaining -= 1;
		return { measure, covered, starts, ends: covered && remaining === 0 };
	});
}

/** 分譜的一欄：一個小節，或所有分部共同的數小節休止。 */
export interface SharedMeasure {
	globalMeasure: GlobalMeasure;
	/** 各分部的小節，順序與傳入的分部相同。 */
	measures: PartMeasure[];
}

/**
 * 對齊兩個分部的小節。只有兩行都休止時才保留數小節休止，其餘逐小節展開。
 *
 * 休止長度不同時，在任一行開始或結束休止的地方分段；手動換行與換頁處也分段。
 */
export function shareMeasures(
	globalMeasures: readonly GlobalMeasure[],
	parts: readonly Part[],
): SharedMeasure[] {
	const rows = parts.map((part) => restCoverage(globalMeasures, part));
	const at = (i: number): RestCoverage[] => rows.map((row) => row[i]!);
	const canMerge = (i: number): boolean =>
		at(i).some((c) => c.covered) && at(i).every((c) => c.covered || isSilent(c.measure));
	const breaksBefore = (i: number): boolean =>
		at(i).some((c) => c.starts || c.measure.manualBreak === true || c.measure.pageBreak === true) ||
		at(i - 1).some((c) => c.ends);

	const out: SharedMeasure[] = [];
	for (let i = 0; i < globalMeasures.length;) {
		let end = i + 1;
		if (canMerge(i)) while (end < globalMeasures.length && canMerge(end) && !breaksBefore(end)) end += 1;
		const span = end - i;
		out.push({
			globalMeasure: globalMeasures[i]!,
			measures: at(i).map(({ measure, covered }) => {
				if (span > 1) return { ...measure, multiRest: span };
				return covered ? { ...measure, multiRest: null, voices: [{ events: [] }] } : measure;
			}),
		});
		i = end;
	}
	return out;
}
