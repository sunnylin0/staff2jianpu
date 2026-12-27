import {
	getSortedJianpuKeySegments,
	resolveJianpuKey,
	setPartJianpuKeySegment,
	transposePitch,
} from './theory';
import type { JianpuProject } from './types';

/** 調號範圍：-7（Cb）到 7（C#）。 */
const KEY_MIN = -7;
const KEY_MAX = 7;

/** 寫入 `fromMeasure` 起的段落調（1=X）；只改簡譜讀法與該段調號顯示，不改動音高。 */
export function setKeyLabelCommand(
	project: JianpuProject,
	partIdx: number,
	fromMeasure: number,
	key: number,
): boolean {
	const part = project.parts[partIdx];
	if (!part || !Number.isInteger(key) || key < KEY_MIN || key > KEY_MAX) return false;
	setPartJianpuKeySegment(part, fromMeasure, 'fixed', key);
	return true;
}

/**
 * 將 `fromMeasure` 段落內（到下一段前）所有音高升降 `semitones` 個半音；
 * 1= 與段落調號不變，拼寫依各小節的調號音階決定。
 */
export function transposePartSegmentCommand(
	project: JianpuProject,
	partIdx: number,
	fromMeasure: number,
	semitones: number,
): boolean {
	const part = project.parts[partIdx];
	if (!part || !Number.isInteger(semitones) || semitones === 0) return false;
	const nextFrom = getSortedJianpuKeySegments(part).find((seg) => seg.from > fromMeasure)?.from ?? Infinity;
	for (const measure of part.measures) {
		if (measure.no < fromMeasure || measure.no >= nextFrom) continue;
		const globalKey = project.global.measures.find((gm) => gm.no === measure.no)?.key ?? 0;
		const key = resolveJianpuKey(part, measure.no, globalKey);
		for (const voice of measure.voices) {
			for (const event of voice.events) {
				event.pitches = event.pitches.map((p) => transposePitch(p, semitones, key));
			}
		}
	}
	return true;
}
