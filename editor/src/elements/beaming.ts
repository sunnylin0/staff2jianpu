/** 減時線與符槓共用的分組規則。 */

/** 判斷分組所需的音符資訊。 */
export interface BeamMeta {
	beatIndex: number;
	/** 不屬於連音時為 `null`。 */
	tupletKey: string | null;
	beam?: 'auto' | 'break' | 'join';
}

/** 一個分組拍的長度；八分音符為單位的複拍子以附點四分為一拍。 */
export function ticksPerBeat([beats, beatType]: readonly [number, number]): number {
	return beatType === 8 && beats % 3 === 0 ? 288 : 192;
}

/** 相鄰兩音是否連在同一組減時線或符槓。 */
export function sameBeamGroup(a: BeamMeta, b: BeamMeta): boolean {
	if (b.beam === 'break') return false;
	if (b.beam === 'join') return true;
	if (a.tupletKey !== null || b.tupletKey !== null) return a.tupletKey === b.tupletKey;
	return a.beatIndex === b.beatIndex;
}
