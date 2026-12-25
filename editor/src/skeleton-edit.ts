/** 全曲小節骨架的增刪：所有分部同步，並重編以小節號記錄的資料。 */
import { renumberLineStarts, type LineStarts } from './line-starts';
import { renumberFactors, setPartWidths, setScoreWidths } from './measure-widths';
import { createEmptyMeasure } from './project-builder';
import { fillRestSpans } from './skeleton-align';
import { breakTiesInto, removeSlurs } from './slur-ids';
import type { GlobalMeasure, JianpuKeySegment, JianpuProject, PartMeasure } from './types';

/** 沒有標記的新小節，沿用參考小節的拍號與調號。 */
const blankMeasure = (no: number, ref: GlobalMeasure | undefined): GlobalMeasure => ({
	no,
	time: ref ? [...ref.time] : [4, 4],
	key: ref?.key ?? 0,
	tempo: null,
	barLeft: 'normal',
	barRight: 'normal',
	volta: null,
	section: null,
});

/** 曲尾延長後，把原曲尾的終止線移到新的曲尾；新曲尾已有其他小節線時保留。 */
function moveFinalBar(measures: readonly GlobalMeasure[], oldLast: GlobalMeasure | undefined): void {
	const last = measures[measures.length - 1];
	if (!last || !oldLast || last === oldLast || oldLast.barRight !== 'final') return;
	oldLast.barRight = 'normal';
	if (last.barRight === 'normal') last.barRight = 'final';
}

/** 刪除小節時，仍有效的換行與換頁由下一小節接手。 */
function passBreaksOn(removed: PartMeasure, next: PartMeasure): void {
	if (removed.pageBreak) next.pageBreak = true;
	if (removed.manualBreak) next.manualBreak = true;
	if (removed.sysBreak && removed.manualBreak !== false) {
		next.sysBreak = true;
		// 下一小節取消過的是它自己的換行，不應擋住接手的換行
		if (next.manualBreak === false) delete next.manualBreak;
	}
}

/** 增刪小節後重新編號全曲小節號，並依映射函式順移各分部調號分段與小節錨定文字。 */
function renumberMeasuresAndShiftRefs(
	project: JianpuProject,
	shiftFrom: (fromNo: number) => number | null,
	fallbackM1Seg?: JianpuKeySegment,
): void {
	project.global.measures.forEach((gm, idx) => {
		gm.no = idx + 1;
	});
	for (const part of project.parts) {
		part.measures.forEach((pm, idx) => {
			pm.no = idx + 1;
		});
		const nextSegs: JianpuKeySegment[] = [];
		for (const seg of part.jianpuKey) {
			const mapped = shiftFrom(seg.from);
			if (mapped !== null) nextSegs.push({ ...seg, from: mapped });
		}
		if (!nextSegs.some((s) => s.from === 1)) {
			nextSegs.unshift(fallbackM1Seg ? { ...fallbackM1Seg, from: 1 } : { from: 1, mode: 'follow' });
		}
		nextSegs.sort((a, b) => a.from - b.from);
		part.jianpuKey = nextSegs;
	}
	setScoreWidths(project, renumberFactors(project.layout.scoreMeasureWidths, shiftFrom));
	for (const part of project.parts) setPartWidths(part, renumberFactors(part.measureWidths, shiftFrom));
	const { layout, global } = project;
	const moveStarts = (starts: LineStarts | undefined): LineStarts | undefined =>
		renumberLineStarts(starts, shiftFrom, global.measures.length);
	if (layout.scoreLineStarts) layout.scoreLineStarts = moveStarts(layout.scoreLineStarts);
	for (const part of project.parts) if (part.lineStarts) part.lineStarts = moveStarts(part.lineStarts);

	const nextTexts: JianpuProject['texts'] = [];
	for (const t of project.texts ?? []) {
		if (t.anchor !== 'measure') {
			nextTexts.push(t);
			continue;
		}
		const mapped = shiftFrom(t.measure ?? 1);
		if (mapped !== null) nextTexts.push({ ...t, measure: mapped });
	}
	project.texts = nextTexts;
}

/** 在指定小節後方插入空白小節，所有分部同步；終止線留在曲尾，被切斷的連結線移除。 */
export function insertMeasureCommand(project: JianpuProject, afterMeasureNo: number): boolean {
	const afterIdx =
		afterMeasureNo <= 0 ? -1 : project.global.measures.findIndex((m) => m.no === afterMeasureNo);
	if (afterMeasureNo > 0 && afterIdx < 0) return false;
	const insertIdx = afterIdx + 1;
	const refGm = project.global.measures[Math.max(0, afterIdx)] ?? project.global.measures[0];
	const oldLast = project.global.measures.at(-1);
	project.global.measures.splice(insertIdx, 0, blankMeasure(insertIdx + 1, refGm));
	moveFinalBar(project.global.measures, oldLast);
	for (const part of project.parts) {
		for (let k = 0; k < Math.min(insertIdx, part.measures.length); k += 1) {
			const mr = part.measures[k]!.multiRest;
			if (mr && mr > 1 && k + mr > insertIdx) {
				part.measures[k]!.multiRest = mr + 1;
				break;
			}
		}
		breakTiesInto(part, insertIdx);
		part.measures.splice(insertIdx, 0, createEmptyMeasure(insertIdx + 1));
	}
	renumberMeasuresAndShiftRefs(project, (no) => (no > afterMeasureNo ? no + 1 : no));
	for (const part of project.parts) fillRestSpans(part, project.global.measures);
	return true;
}

/**
 * 刪除指定小節，所有分部同步，並移除有一端在該小節的圓滑線與連結線。
 *
 * 速度、換行與換頁移到下一小節，終止線移到新的曲尾；段落標題、反覆與跳房隨小節刪除。
 */
export function deleteMeasureCommand(project: JianpuProject, measureNo: number): boolean {
	if (project.global.measures.length <= 1) return false;
	const mIdx = project.global.measures.findIndex((m) => m.no === measureNo);
	if (mIdx < 0) return false;
	const { measures } = project.global;
	const [removedGm] = measures.splice(mIdx, 1);
	const nextGm = measures[mIdx];
	if (nextGm) nextGm.tempo ??= removedGm!.tempo;
	else {
		const last = measures[mIdx - 1]!;
		if (removedGm!.barRight === 'final' && last.barRight !== 'repeatEnd') last.barRight = 'final';
	}

	let fallbackM1: JianpuKeySegment | undefined;
	if (measureNo === 1 && project.parts[0]) {
		const m1Seg = project.parts[0].jianpuKey.find((s) => s.from === 1);
		if (m1Seg) fallbackM1 = { ...m1Seg };
	}

	for (const part of project.parts) {
		const pIdx = part.measures.findIndex((pm) => pm.no === measureNo);
		const rmIdx = pIdx >= 0 ? pIdx : mIdx < part.measures.length ? mIdx : -1;
		if (rmIdx < 0) continue;

		const removedPm = part.measures[rmIdx]!;
		const removedSlurs = new Set<string>();
		for (const v of removedPm.voices) {
			for (const ev of v.events) {
				ev.slurStart.forEach((id) => removedSlurs.add(id));
				ev.slurEnd.forEach((id) => removedSlurs.add(id));
			}
		}

		// 若為連續休止起點或區間內刪除，調整或順移 multiRest
		if (removedPm.multiRest && removedPm.multiRest > 1 && rmIdx + 1 < part.measures.length) {
			const nextSpan = removedPm.multiRest - 1;
			part.measures[rmIdx + 1]!.multiRest = nextSpan > 1 ? nextSpan : null;
			// 剩下的休止仍是同一欄，寬度跟著移到下一小節
			const factor = part.measureWidths?.[measureNo];
			if (factor !== undefined) part.measureWidths = { ...part.measureWidths, [measureNo + 1]: factor };
		} else {
			for (let k = 0; k < rmIdx; k += 1) {
				const mr = part.measures[k]!.multiRest;
				if (mr && mr > 1 && k + mr > rmIdx) {
					const nextSpan = mr - 1;
					part.measures[k]!.multiRest = nextSpan > 1 ? nextSpan : null;
					break;
				}
			}
		}

		if (measureNo === 1) {
			const m1Seg = part.jianpuKey.find((s) => s.from === 1);
			const m2Seg = part.jianpuKey.find((s) => s.from === 2);
			if (m1Seg && !m2Seg) {
				part.jianpuKey.push({ ...m1Seg, from: 2 });
			}
		}

		breakTiesInto(part, rmIdx);
		part.measures.splice(rmIdx, 1);
		const nextPm = part.measures[rmIdx];
		if (nextPm && rmIdx > 0) passBreaksOn(removedPm, nextPm);
		removeSlurs(part, removedSlurs);
	}
	renumberMeasuresAndShiftRefs(
		project,
		(no) => (no === measureNo ? null : no > measureNo ? no - 1 : no),
		fallbackM1,
	);
	return true;
}

/** 只延長全曲小節骨架，終止線移到新的曲尾；分部缺少的小節由呼叫端補齊。 */
export function extendSkeleton(project: JianpuProject, added: readonly GlobalMeasure[]): void {
	const { measures } = project.global;
	const oldLast = measures.at(-1);
	measures.push(...structuredClone(added));
	moveFinalBar(measures, oldLast);
}

/** 在曲尾補空白小節，沿用最後一小節的拍號與調號；終止線移到新的曲尾。 */
export function appendMeasures(project: JianpuProject, count: number): void {
	const { measures } = project.global;
	const last = measures[measures.length - 1];
	if (!last || count <= 0) return;
	const oldLength = measures.length;
	extendSkeleton(
		project,
		Array.from({ length: count }, (_, i) => blankMeasure(last.no + i + 1, last)),
	);
	for (const part of project.parts) {
		// 曲尾是數小節休止時，補上的小節接著休止
		const tail = part.measures.findIndex(
			({ multiRest }, start) =>
				multiRest && multiRest > 1 && start < oldLength && start + multiRest >= oldLength,
		);
		if (tail >= 0) part.measures[tail]!.multiRest = measures.length - tail;
		for (const { no } of measures.slice(part.measures.length)) part.measures.push(createEmptyMeasure(no));
	}
}
