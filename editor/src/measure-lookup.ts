/** 小節號查找的共用入口：全曲小節、分部小節與任何帶 `no` 的小節列表都用同一套規則。 */
import type { GlobalMeasure, JianpuProject, PartMeasure } from './types';

/** 依小節號在列表中找第一個符合的小節；找不到時為 `undefined`。 */
export function findMeasureIn<T extends { no: number }>(
	measures: readonly T[],
	measureNo: number,
): T | undefined {
	return measures.find((m) => m.no === measureNo);
}

/** 依小節號在列表中找索引；找不到時為 `-1`。 */
export function indexOfMeasureIn<T extends { no: number }>(
	measures: readonly T[],
	measureNo: number,
): number {
	return measures.findIndex((m) => m.no === measureNo);
}

/** 依小節號找全曲小節（調號、拍號等全曲資料）。 */
export function findGlobalMeasure(project: JianpuProject, measureNo: number): GlobalMeasure | undefined {
	return findMeasureIn(project.global.measures, measureNo);
}

/** 依小節號找全曲小節的索引；找不到時為 `-1`。 */
export function findGlobalMeasureIndex(project: JianpuProject, measureNo: number): number {
	return indexOfMeasureIn(project.global.measures, measureNo);
}

/** 選取所在的分部小節；小節已不存在時為 `undefined`。 */
export const findPartMeasure = (
	proj: JianpuProject,
	{ partIdx, measureNo }: { partIdx: number; measureNo: number },
): PartMeasure | undefined => {
	const part = proj.parts[partIdx];
	return part ? findMeasureIn(part.measures, measureNo) : undefined;
};
