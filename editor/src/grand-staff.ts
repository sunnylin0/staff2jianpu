/** 大譜表：兩個相鄰分部的分組規則，以及分譜的檢視範圍。 */
import { measureColumns, type MeasureColumn } from './multi-rest';
import { resolveClef } from './theory';
import type { JianpuProject, Part } from './types';

/** 分譜一起顯示的分部索引，由上到下；沒有成組時只有該分部。 */
export function partViewIndices(project: JianpuProject, partIdx: number): number[] {
	const id = project.parts[partIdx]?.grandStaffId;
	if (!id) return [partIdx];
	const members = project.parts.flatMap((part, idx) => (part.grandStaffId === id ? [idx] : []));
	return members.length === 2 && members[1] === members[0]! + 1 ? members : [partIdx];
}

/** 分譜顯示的各欄；合併的數小節休止為一欄。 */
export const partViewColumns = (project: JianpuProject, partIdx: number): MeasureColumn[] =>
	measureColumns(
		project.global.measures,
		partViewIndices(project, partIdx).map((idx) => project.parts[idx]!),
	);

/** 分譜的名稱；大譜表列出兩個分部，同名時只寫一次，留空的名稱略過。 */
export function partViewName(parts: readonly Part[]): string {
	return [...new Set(parts.map((part) => part.name.trim()).filter(Boolean))].join('、');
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
