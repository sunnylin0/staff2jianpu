/** 全曲小節骨架的增刪：所有分部同步，並重編以小節號記錄的資料。 */
import { setOptional } from './optional-field';
import { partViewColumns, partViewIndices } from './grand-staff';
import { renumberLineStarts, type LineStarts } from './line-starts';
import { renumberFactors } from './measure-widths';
import { isMultiRest, restLength, restSpans } from './multi-rest';
import { createEmptyMeasure } from './project-builder';
import { fillRestSpans } from './skeleton-align';
import { breakTiesInto, removeSlurs } from './slur-ids';
import type { GlobalMeasure, JianpuKeySegment, JianpuProject, Part, PartMeasure } from './types';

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

/** 刪除簡譜調號分段起點的小節時，由下一小節接手；下一小節有自己的設定時以它為準。 */
function passJianpuKeyOn(part: Part, removedNo: number): void {
	const segment = part.jianpuKey.find(({ from }) => from === removedNo);
	if (!segment || part.jianpuKey.some(({ from }) => from === removedNo + 1)) return;
	part.jianpuKey.push({ ...segment, from: removedNo + 1 });
}

/** 刪除分譜中數小節休止的第一小節前，把寬度交給下一小節；剩下的休止仍是同一欄。 */
function passRestWidthsOn(project: JianpuProject, removedNo: number): void {
	project.parts.forEach((part, idx) => {
		const factor = part.measureWidths?.[removedNo];
		if (factor === undefined || partViewIndices(project, idx)[0] !== idx) return;
		const startsRest = part.measures.some((m) => m.no === removedNo && isMultiRest(m));
		// 大譜表共用第一個分部的寬度，由另一行開始休止時，兩行合併成一欄才沿用
		const column = partViewColumns(project, idx).find((c) => c.globalMeasure.no === removedNo);
		if (!startsRest && restLength(column?.measures[0]) < 2) return;
		part.measureWidths = { ...part.measureWidths, [removedNo + 1]: factor };
	});
}

/** 增刪小節後重新編號全曲小節號，並依映射函式順移各分部調號分段與小節錨定文字。 */
function renumberMeasuresAndShiftRefs(
	project: JianpuProject,
	shiftFrom: (fromNo: number) => number | null,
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
			nextSegs.unshift({ from: 1, mode: 'follow' });
		}
		nextSegs.sort((a, b) => a.from - b.from);
		part.jianpuKey = nextSegs;
	}
	const { layout, global } = project;
	setOptional(layout, 'scoreMeasureWidths', renumberFactors(layout.scoreMeasureWidths, shiftFrom));
	for (const part of project.parts) {
		setOptional(part, 'measureWidths', renumberFactors(part.measureWidths, shiftFrom));
	}
	const moveStarts = (starts: LineStarts | undefined): LineStarts | undefined =>
		renumberLineStarts(starts, shiftFrom, global.measures.length);
	setOptional(layout, 'scoreLineStarts', moveStarts(layout.scoreLineStarts));
	for (const part of project.parts) setOptional(part, 'lineStarts', moveStarts(part.lineStarts));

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
		const rest = restSpans(part.measures).find(({ start, end }) => start < insertIdx && end > insertIdx);
		if (rest) part.measures[rest.start]!.multiRest = rest.end - rest.start + 1;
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
 * 速度、簡譜調號、換行與換頁移到下一小節，終止線移到新的曲尾；段落標題、反覆與跳房隨小節刪除。
 */
export function deleteMeasureCommand(project: JianpuProject, measureNo: number): boolean {
	if (project.global.measures.length <= 1) return false;
	const mIdx = project.global.measures.findIndex((m) => m.no === measureNo);
	if (mIdx < 0) return false;
	passRestWidthsOn(project, measureNo);
	const { measures } = project.global;
	const [removedGm] = measures.splice(mIdx, 1);
	const nextGm = measures[mIdx];
	if (nextGm) nextGm.tempo ??= removedGm!.tempo;
	else {
		const last = measures[mIdx - 1]!;
		if (removedGm!.barRight === 'final' && last.barRight !== 'repeatEnd') last.barRight = 'final';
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
		const rest = restSpans(part.measures).find(({ start, end }) => start <= rmIdx && end > rmIdx);
		const remaining = rest && rest.end - rest.start > 2 ? rest.end - rest.start - 1 : null;
		if (rest?.start === rmIdx && rmIdx + 1 < part.measures.length) {
			part.measures[rmIdx + 1]!.multiRest = remaining;
		} else if (rest) part.measures[rest.start]!.multiRest = remaining;

		if (nextGm) passJianpuKeyOn(part, measureNo);

		breakTiesInto(part, rmIdx);
		part.measures.splice(rmIdx, 1);
		const nextPm = part.measures[rmIdx];
		if (nextPm && rmIdx > 0) passBreaksOn(removedPm, nextPm);
		removeSlurs(part, removedSlurs);
	}
	renumberMeasuresAndShiftRefs(project, (no) => (no === measureNo ? null : no > measureNo ? no - 1 : no));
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
		const tail = restSpans(part.measures).find(({ start, end }) => start < oldLength && end >= oldLength);
		if (tail) part.measures[tail.start]!.multiRest = measures.length - tail.start;
		for (const { no } of measures.slice(part.measures.length)) part.measures.push(createEmptyMeasure(no));
	}
}
