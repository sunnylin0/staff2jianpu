import { nextGrandStaffId, normalizeGrandStaves, partViewIndices, usedGrandStaffIds } from './grand-staff';
import { extendLineStarts } from './line-starts';
import { createEmptyMeasure, createPart, ensureUniquePartId, slugPartId } from './project-builder';
import { alignPartToSkeleton } from './skeleton-align';
import { keySignatureLabel } from './theory';
import type { JianpuProject, Part } from './types';

export type SkeletonDifferenceKind = 'measureCount' | 'time' | 'key' | 'repeat';

export interface SkeletonDifference {
	kind: SkeletonDifferenceKind;
	measureNo: number;
	baseValue: string;
	incomingValue: string;
	description: string;
}

export interface SkeletonDiffReport {
	matches: boolean;
	baseMeasureCount: number;
	incomingMeasureCount: number;
	differences: SkeletonDifference[];
}

/** 建立與目前專案全曲小節骨架對齊的空白分部。 */
export function createBlankPart(project: JianpuProject, name?: string): Part {
	const existingIds = new Set(project.parts.map((p) => p.id));
	const id = slugPartId(`part-${project.parts.length + 1}`, project.parts.length, existingIds);
	const partName = name?.trim() || `新分部 ${project.parts.length + 1}`;
	return createPart({
		id,
		name: partName,
		showInScore: true,
		showLyricsInScore: true,
		measures: project.global.measures.map((gm) => createEmptyMeasure(gm.no)),
	});
}

/**
 * 調整分部順序，將索引 `fromIdx` 移動至 `toIdx`；若索引無效或未變動則回傳 `false`。
 *
 * 大譜表整組一起移動，不會被其他分部插入；在同一組內移動則上下對調。
 */
export function reorderPart(project: JianpuProject, fromIdx: number, toIdx: number): boolean {
	const count = project.parts.length;
	if (fromIdx < 0 || fromIdx >= count || toIdx < 0 || toIdx >= count || fromIdx === toIdx) {
		return false;
	}
	const units = project.parts.flatMap((_, idx) => {
		const indices = partViewIndices(project, idx);
		return indices[0] === idx ? [indices] : [];
	});
	const fromUnit = units.findIndex((unit) => unit.includes(fromIdx));
	const toUnit = units.findIndex((unit) => unit.includes(toIdx));
	if (fromUnit === toUnit) {
		units[fromUnit]!.reverse();
		// 分譜共用的寬度倍率與逐行小節數存在第一個分部，對調後仍留在上面
		const [upper, lower] = [project.parts[fromIdx]!, project.parts[toIdx]!];
		const [upperWidths, lowerWidths] = [upper.measureWidths, lower.measureWidths];
		setMeasureWidths(upper, lowerWidths);
		setMeasureWidths(lower, upperWidths);
		const [upperStarts, lowerStarts] = [upper.lineStarts, lower.lineStarts];
		setLineStarts(upper, lowerStarts);
		setLineStarts(lower, upperStarts);
	} else {
		units.splice(toUnit, 0, ...units.splice(fromUnit, 1));
	}
	const { parts } = project;
	project.parts = units.flat().map((idx) => parts[idx]!);
	return true;
}

function setLineStarts(part: Part, starts: Part['lineStarts']): void {
	if (starts) part.lineStarts = starts;
	else delete part.lineStarts;
}

function setMeasureWidths(part: Part, widths: Part['measureWidths']): void {
	if (widths) part.measureWidths = widths;
	else delete part.measureWidths;
}

/** 刪除指定分部，至少保留最後一個分部；屬於大譜表時另一個分部改為獨立。若無法刪除則回傳 `false`。 */
export function deletePart(project: JianpuProject, partIdx: number): boolean {
	if (project.parts.length <= 1 || partIdx < 0 || partIdx >= project.parts.length) {
		return false;
	}
	project.parts.splice(partIdx, 1);
	normalizeGrandStaves(project);
	return true;
}

function formatRepeatSignature(barLeft: string, barRight: string, volta: string | null): string {
	const parts: string[] = [];
	if (barLeft === 'repeatStart') parts.push('左反覆|:');
	if (barRight === 'repeatEnd') parts.push('右反覆:|');
	else if (barRight === 'double') parts.push('雙縱線||');
	else if (barRight === 'final') parts.push('終止線||');
	if (volta) parts.push(`跳房[${volta}]`);
	return parts.join(' ') || '一般小節線';
}

/**
 * 比對既有專案與待匯入專案的全曲小節骨架（總小節數、拍號、原譜調號、反覆與跳房）。
 */
export function compareProjectSkeletons(base: JianpuProject, incoming: JianpuProject): SkeletonDiffReport {
	const baseMeasures = base.global.measures;
	const incMeasures = incoming.global.measures;
	const differences: SkeletonDifference[] = [];

	if (baseMeasures.length !== incMeasures.length) {
		differences.push({
			kind: 'measureCount',
			measureNo: Math.min(baseMeasures.length, incMeasures.length) + 1,
			baseValue: `${baseMeasures.length} 小節`,
			incomingValue: `${incMeasures.length} 小節`,
			description: `總小節數不同：目前 ${baseMeasures.length} 小節 vs 匯入 ${incMeasures.length} 小節`,
		});
	}

	const sharedCount = Math.min(baseMeasures.length, incMeasures.length);
	for (let i = 0; i < sharedCount; i++) {
		const b = baseMeasures[i]!;
		const inc = incMeasures[i]!;
		const mNo = b.no;
		if (b.time[0] !== inc.time[0] || b.time[1] !== inc.time[1]) {
			const bv = `${b.time[0]}/${b.time[1]}`;
			const iv = `${inc.time[0]}/${inc.time[1]}`;
			differences.push({
				kind: 'time',
				measureNo: mNo,
				baseValue: bv,
				incomingValue: iv,
				description: `第 ${mNo} 小節拍號不同：目前 ${bv} vs 匯入 ${iv}`,
			});
		}
		if (b.key !== inc.key) {
			const bk = `1=${keySignatureLabel(b.key)}`;
			const ik = `1=${keySignatureLabel(inc.key)}`;
			differences.push({
				kind: 'key',
				measureNo: mNo,
				baseValue: bk,
				incomingValue: ik,
				description: `第 ${mNo} 小節原譜調號不同：目前 ${bk} vs 匯入 ${ik}`,
			});
		}
		const bRep = formatRepeatSignature(b.barLeft, b.barRight, b.volta);
		const incRep = formatRepeatSignature(inc.barLeft, inc.barRight, inc.volta);
		// 忽略末端小節僅終止線差異導致的雜訊（若任一方為反覆或跳房或中段雙線則列出）
		const hasRepeatOrVolta =
			b.barLeft === 'repeatStart' ||
			inc.barLeft === 'repeatStart' ||
			b.barRight === 'repeatEnd' ||
			inc.barRight === 'repeatEnd' ||
			Boolean(b.volta) ||
			Boolean(inc.volta);
		if (hasRepeatOrVolta && bRep !== incRep) {
			differences.push({
				kind: 'repeat',
				measureNo: mNo,
				baseValue: bRep,
				incomingValue: incRep,
				description: `第 ${mNo} 小節反覆／跳房不同：目前 ${bRep} vs 匯入 ${incRep}`,
			});
		}
	}

	return {
		matches: differences.length === 0,
		baseMeasureCount: baseMeasures.length,
		incomingMeasureCount: incMeasures.length,
		differences,
	};
}

/** 合併小節數不同的分部前，說明會補幾小節或延長到幾小節；小節數相同時回傳 `null`。 */
export function mergeLengthNote({
	baseMeasureCount,
	incomingMeasureCount,
}: SkeletonDiffReport): string | null {
	if (incomingMeasureCount > baseMeasureCount) {
		return `合併後全曲會延長為 ${incomingMeasureCount} 小節，原有的分部在後面補休止。`;
	}
	if (incomingMeasureCount < baseMeasureCount) {
		return `合併後較短的分部會在後面補 ${baseMeasureCount - incomingMeasureCount} 小節休止。`;
	}
	return null;
}

/** 待匯入樂譜較長時延長全曲小節骨架，沿用其拍號、調號與小節線；終止線移到新的曲尾。 */
function extendSkeleton(target: JianpuProject, incoming: JianpuProject): void {
	const { measures } = target.global;
	const last = measures[measures.length - 1];
	const added = incoming.global.measures.slice(measures.length);
	if (added.length === 0) return;
	if (last?.barRight === 'final') last.barRight = 'normal';
	measures.push(...structuredClone(added));
	if (last) extendLineStarts(target, last.no);
}

/**
 * 建立小節錨定文字的標準化去重指紋（不受 JSON 屬性鍵順序影響）。
 *
 * @param text 小節錨定文字物件
 * @returns 標準化指紋字串
 */
function measureTextFingerprint(text: JianpuProject['texts'][number]): string {
	return JSON.stringify([
		text.part ?? '',
		text.measure ?? 1,
		text.at ?? 0,
		text.dx ?? 0,
		text.dy ?? -16,
		text.text,
		text.class ?? 'inserted',
		text.size ?? null,
	]);
}

/**
 * 將匯入來源中屬於已合併分部的小節錨定文字深拷貝至目標專案，並重映射碰撞的分部識別碼與去除重複項。
 *
 * @param target 目標專案
 * @param incomingTexts 來源專案的錨定文字陣列
 * @param remappedPartIds 來源分部 ID 對應目標分部新 ID 的映射表
 */
function copyMeasureAnchoredTexts(
	target: JianpuProject,
	incomingTexts: JianpuProject['texts'] | undefined,
	remappedPartIds: ReadonlyMap<string, string>,
): void {
	if (!incomingTexts?.length || remappedPartIds.size === 0) return;
	if (!target.texts) target.texts = [];
	const seenMeasureTextKeys = new Set<string>(
		target.texts.filter((t) => t.anchor === 'measure').map((t) => measureTextFingerprint(t)),
	);
	for (const t of incomingTexts) {
		if (t.anchor !== 'measure' || !t.part) continue;
		const mappedPartId = remappedPartIds.get(t.part);
		if (!mappedPartId) continue;
		const clonedText = structuredClone(t);
		clonedText.part = mappedPartId;
		const key = measureTextFingerprint(clonedText);
		if (seenMeasureTextKeys.has(key)) continue;
		seenMeasureTextKeys.add(key);
		target.texts.push(clonedText);
	}
}

/**
 * 將匯入專案的分部與對應小節錨定文字深拷貝並附加至目標專案，
 * 小節數不同時延長全曲或補休止，讓所有分部對齊全曲小節骨架；自動避免分部 ID 與大譜表分組碰撞並同步重映射小節錨定文字的 `part` 參照，回傳新增分部索引陣列。
 *
 * @param target 目標專案
 * @param incoming 待匯入的來源專案
 * @returns 新增至 `target.parts` 的分部索引陣列
 */
export function mergeIncomingPartsIntoProject(target: JianpuProject, incoming: JianpuProject): number[] {
	const existingIds = new Set(target.parts.map((p) => p.id));
	const addedIndices: number[] = [];
	const remappedPartIds = new Map<string, string>();
	const usedGroupIds = usedGrandStaffIds(target);
	const remappedGroupIds = new Map<string, string>();

	for (const srcPart of incoming.parts) {
		const rawOldId = srcPart.id;
		const cloned = structuredClone(srcPart);
		cloned.id = ensureUniquePartId(cloned.id || `part-${target.parts.length + 1}`, existingIds);
		cloned.name = cloned.name.trim() || `分部 ${target.parts.length + 1}`;
		cloned.showInScore ??= true;
		cloned.showLyricsInScore ??= true;
		if (cloned.grandStaffId) {
			let groupId = remappedGroupIds.get(cloned.grandStaffId);
			if (!groupId) {
				groupId = usedGroupIds.has(cloned.grandStaffId)
					? nextGrandStaffId(usedGroupIds)
					: cloned.grandStaffId;
				usedGroupIds.add(groupId);
				remappedGroupIds.set(cloned.grandStaffId, groupId);
			}
			cloned.grandStaffId = groupId;
		}
		addedIndices.push(target.parts.length);
		target.parts.push(cloned);
		if (rawOldId && !remappedPartIds.has(rawOldId)) {
			remappedPartIds.set(rawOldId, cloned.id);
		}
	}

	extendSkeleton(target, incoming);
	for (const part of target.parts) alignPartToSkeleton(part, target.global.measures);
	normalizeGrandStaves(target);
	copyMeasureAnchoredTexts(target, incoming.texts, remappedPartIds);
	return addedIndices;
}
