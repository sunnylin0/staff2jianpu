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

function makeUniquePartId(existingIds: Set<string>, preferredId: string): string {
	const clean = preferredId.trim() || 'part';
	if (!existingIds.has(clean)) {
		existingIds.add(clean);
		return clean;
	}
	let suffix = existingIds.size + 1;
	while (existingIds.has(`${clean}-${suffix}`)) {
		suffix += 1;
	}
	const unique = `${clean}-${suffix}`;
	existingIds.add(unique);
	return unique;
}

/** 建立與目前專案全曲小節骨架對齊的空白分部。 */
export function createBlankPart(project: JianpuProject, name?: string): Part {
	const existingIds = new Set(project.parts.map((p) => p.id));
	const id = makeUniquePartId(existingIds, `part-${project.parts.length + 1}`);
	const partName = name?.trim() || `新分部 ${project.parts.length + 1}`;
	return {
		id,
		name: partName,
		octaveBase: 'C4',
		octaveShift: 0,
		jianpuKey: [{ from: 1, mode: 'follow' }],
		showInScore: true,
		showLyricsInScore: true,
		measures: project.global.measures.map((gm) => ({
			no: gm.no,
			multiRest: null,
			voices: [{ events: [] }],
			dynamics: [],
			texts: [],
		})),
	};
}

/** 調整分部順序，將索引 `fromIdx` 移動至 `toIdx`；若索引無效或未變動則回傳 `false`。 */
export function reorderPart(project: JianpuProject, fromIdx: number, toIdx: number): boolean {
	const count = project.parts.length;
	if (fromIdx < 0 || fromIdx >= count || toIdx < 0 || toIdx >= count || fromIdx === toIdx) {
		return false;
	}
	const [moved] = project.parts.splice(fromIdx, 1);
	if (!moved) return false;
	project.parts.splice(toIdx, 0, moved);
	return true;
}

/** 刪除指定分部，至少保留最後一個分部；若無法刪除則回傳 `false`。 */
export function deletePart(project: JianpuProject, partIdx: number): boolean {
	if (project.parts.length <= 1 || partIdx < 0 || partIdx >= project.parts.length) {
		return false;
	}
	project.parts.splice(partIdx, 1);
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

/**
 * 將匯入專案的分部深拷貝並附加至目標專案的 `parts`，自動避免分部 ID 衝突並回傳新增索引陣列。
 */
export function mergeIncomingPartsIntoProject(target: JianpuProject, incoming: JianpuProject): number[] {
	const existingIds = new Set(target.parts.map((p) => p.id));
	const addedIndices: number[] = [];

	for (const srcPart of incoming.parts) {
		const cloned = structuredClone(srcPart);
		cloned.id = makeUniquePartId(existingIds, cloned.id || `part-${target.parts.length + 1}`);
		cloned.name = cloned.name.trim() || `分部 ${target.parts.length + 1}`;
		cloned.showInScore ??= true;
		cloned.showLyricsInScore ??= true;
		addedIndices.push(target.parts.length);
		target.parts.push(cloned);
	}

	return addedIndices;
}
