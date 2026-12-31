import { findMeasureIn } from './measure-lookup';
import type {
	CanonicalPitch,
	Clef,
	DurationValue,
	GlobalMeasure,
	JianpuKeySegment,
	NoteEvent,
	Part,
} from './types';

export const STEPS: ReadonlyArray<CanonicalPitch['step']> = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
export const STEP_SEMITONES: Record<CanonicalPitch['step'], number> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

/** 音高的 MIDI 編號，中央 C 為 60；拼法不同但同音高的音編號相同。 */
export function pitchToMidi(pitch: CanonicalPitch): number {
	return (pitch.octave + 1) * 12 + STEP_SEMITONES[pitch.step] + pitch.alter;
}

export const DURATION_QUARTER_BEATS: Record<DurationValue, number> = {
	'1': 4,
	'2': 2,
	'4': 1,
	'8': 0.5,
	'16': 0.25,
	'32': 0.125,
	'64': 0.0625,
};

/** 拆開速度記號的拍子單位（例如 `'4'`、`'4.'`、`'8..'`）；無法辨識的時值當作四分音符。 */
export function parseTempoBeat(beat: string): { base: DurationValue; dots: 0 | 1 | 2 } {
	const raw = beat.trim();
	const name = raw.replace(/\.+$/, '');
	return {
		base: name in DURATION_QUARTER_BEATS ? (name as DurationValue) : '4',
		dots: raw.endsWith('..') ? 2 : raw.endsWith('.') ? 1 : 0,
	};
}

/** 速度記號的拍子單位相當於幾個四分音符。 */
export function tempoBeatQuarters(beat: string): number {
	const { base, dots } = parseTempoBeat(beat);
	return DURATION_QUARTER_BEATS[base] * (2 - 0.5 ** dots);
}

/** 一小節依拍號應有的四分音符拍數。 */
export const measureQuarterBeats = ({ time }: { time: readonly [number, number] }): number =>
	(time[0] * 4) / time[1];

/** 計算單一音符或休止事件換算成四分音符的拍數（含附點與連音比例）。 */
export function eventQuarterBeats(
	ev: Pick<NoteEvent, 'duration' | 'dots' | 'tuplet' | 'grace'>,
	includeGrace = false,
): number {
	if (ev.grace && !includeGrace) return 0;
	const baseQ = DURATION_QUARTER_BEATS[ev.duration] ?? 1;
	const dotMult = ev.dots === 1 ? 1.5 : ev.dots === 2 ? 1.75 : 1;
	const tupletMult =
		ev.tuplet && ev.tuplet.actual > 0 && ev.tuplet.normal > 0 ? ev.tuplet.normal / ev.tuplet.actual : 1;
	return baseQ * dotMult * tupletMult;
}

/** 依指定 PPQ（每四分音符刻度數）將單一事件轉換為整數 tick 長度。 */
export function eventDurationTicks(
	ev: Pick<NoteEvent, 'duration' | 'dots' | 'tuplet' | 'grace'>,
	ppq: number,
	options?: { includeGrace?: boolean; minNonZeroTicks?: number },
): number {
	const includeGrace = options?.includeGrace ?? false;
	if (ev.grace && !includeGrace) return 0;
	const ticks = Math.round(eventQuarterBeats(ev, includeGrace) * ppq);
	const minTicks = options?.minNonZeroTicks ?? 0;
	return minTicks > 0 ? Math.max(minTicks, ticks) : ticks;
}

/** 連音換算成拍數的誤差容許值，與拍數檢查一致。 */
export const BEAT_EPSILON = 0.02;

export interface NotatedPiece {
	duration: DurationValue;
	dots: number;
	beats: number;
}

const NOTATED_PIECES: readonly NotatedPiece[] = (
	Object.entries(DURATION_QUARTER_BEATS) as Array<[DurationValue, number]>
)
	.flatMap(([duration, beats]) => [
		{ duration, dots: 0, beats },
		{ duration, dots: 1, beats: beats * 1.5 },
	])
	.sort((a, b) => b.beats - a.beats);

/**
 * 將拍數拆成可記譜的時值；`start` 為小節內的起點，從非整拍開始時由短到長，讓後面的音落在拍上。
 * 無法表示時回傳 `null`。
 */
export function notateBeats(beats: number, start = 0): NotatedPiece[] | null {
	const pieces: NotatedPiece[] = [];
	let left = beats;
	while (left > BEAT_EPSILON) {
		const piece = NOTATED_PIECES.find((p) => p.beats <= left + BEAT_EPSILON);
		if (!piece) return null;
		pieces.push(piece);
		left -= piece.beats;
	}
	const offBeat = Math.abs(start - Math.round(start)) > BEAT_EPSILON;
	return offBeat ? pieces.reverse() : pieces;
}

const LETTERS = STEPS;
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

const WHOLE_DURATION_TABLE: ReadonlyArray<{ frac: number; duration: DurationValue; dots: 0 | 1 | 2 }> = [
	{ frac: 1.75, duration: '1', dots: 2 },
	{ frac: 1.5, duration: '1', dots: 1 },
	{ frac: 1, duration: '1', dots: 0 },
	{ frac: 0.875, duration: '2', dots: 2 },
	{ frac: 0.75, duration: '2', dots: 1 },
	{ frac: 0.5, duration: '2', dots: 0 },
	{ frac: 0.4375, duration: '4', dots: 2 },
	{ frac: 0.375, duration: '4', dots: 1 },
	{ frac: 0.25, duration: '4', dots: 0 },
	{ frac: 0.21875, duration: '8', dots: 2 },
	{ frac: 0.1875, duration: '8', dots: 1 },
	{ frac: 0.125, duration: '8', dots: 0 },
	{ frac: 0.109375, duration: '16', dots: 2 },
	{ frac: 0.09375, duration: '16', dots: 1 },
	{ frac: 0.0625, duration: '16', dots: 0 },
	{ frac: 0.046875, duration: '32', dots: 1 },
	{ frac: 0.03125, duration: '32', dots: 0 },
	{ frac: 0.015625, duration: '64', dots: 0 },
];

/** 將相對於全音符的時值比例（如 `0.25` = 四分音符）對應至最接近的 `DurationValue` 與附點數。 */
export function wholeFractionToDuration(frac: number): { duration: DurationValue; dots: 0 | 1 | 2 } {
	if (!Number.isFinite(frac) || frac <= 0) {
		return { duration: '8', dots: 0 };
	}
	let best = WHOLE_DURATION_TABLE[0]!;
	let bestDiff = Infinity;
	for (const item of WHOLE_DURATION_TABLE) {
		const diff = Math.abs(item.frac - frac);
		if (diff < bestDiff) {
			bestDiff = diff;
			best = item;
		}
	}
	return { duration: best.duration, dots: best.dots };
}

export const KEY_TONICS: Record<number, { letter: number; label: string }> = {
	0: { letter: 0, label: 'C' },
	1: { letter: 4, label: 'G' },
	2: { letter: 1, label: 'D' },
	3: { letter: 5, label: 'A' },
	4: { letter: 2, label: 'E' },
	5: { letter: 6, label: 'B' },
	6: { letter: 3, label: '♯F' },
	7: { letter: 0, label: '♯C' },
	[-1]: { letter: 3, label: 'F' },
	[-2]: { letter: 6, label: '♭B' },
	[-3]: { letter: 2, label: '♭E' },
	[-4]: { letter: 5, label: '♭A' },
	[-5]: { letter: 1, label: '♭D' },
	[-6]: { letter: 4, label: '♭G' },
	[-7]: { letter: 0, label: '♭C' },
};

export interface JianpuDigit {
	degree: number;
	octave: number;
	accidental: string;
}

export function keySignatureLabel(key: number): string {
	return KEY_TONICS[key]?.label ?? 'C';
}

export function keyAlter(key: number): number[] {
	const alt = [0, 0, 0, 0, 0, 0, 0];
	if (key > 0) {
		for (const idx of SHARP_ORDER.slice(0, key)) alt[idx] = 1;
	} else if (key < 0) {
		for (const idx of FLAT_ORDER.slice(0, -key)) alt[idx] = -1;
	}
	return alt;
}

export function resolveJianpuKey(part: Part, measureNo: number, globalKey: number): number {
	const sorted = [...part.jianpuKey].sort((a, b) => a.from - b.from);
	let active = sorted[0];
	for (const seg of sorted) {
		if (seg.from <= measureNo) active = seg;
	}
	if (!active || active.mode === 'follow') return globalKey;
	return active.key ?? 0;
}

/**
 * 查詢分部在指定小節的有效簡譜調；小節的全曲調號由 `globalMeasures` 查得，找不到時視為 0。
 *
 * @param part 分部
 * @param globalMeasures 全曲小節列表（`project.global.measures`）
 * @param measureNo 小節號
 */
export function effectiveJianpuKeyAt(
	part: Part,
	globalMeasures: readonly GlobalMeasure[],
	measureNo: number,
): number {
	const globalKey = findMeasureIn(globalMeasures, measureNo)?.key ?? 0;
	return resolveJianpuKey(part, measureNo, globalKey);
}

export function getSortedJianpuKeySegments(part: Part): JianpuKeySegment[] {
	return [...part.jianpuKey].sort((a, b) => a.from - b.from);
}

export function setPartJianpuKeySegment(
	part: Part,
	fromMeasure: number,
	mode: 'follow' | 'fixed',
	fixedKey = 0,
): void {
	const rest = part.jianpuKey.filter((s) => s.from !== fromMeasure);
	rest.push(mode === 'fixed' ? { from: fromMeasure, mode, key: fixedKey } : { from: fromMeasure, mode });
	rest.sort((a, b) => a.from - b.from);
	part.jianpuKey = rest;
}

export function removePartJianpuKeySegment(part: Part, fromMeasure: number): void {
	if (fromMeasure <= 1) return;
	part.jianpuKey = part.jianpuKey.filter((s) => s.from !== fromMeasure);
}

function parseOctaveBase(octaveBase: string): number {
	const match = /(\d+)$/.exec(octaveBase);
	return match ? Number(match[1]) : 4;
}

export function pitchToJianpu(
	pitch: CanonicalPitch,
	key: number,
	octaveBase = 'C4',
	octaveShift = 0,
): JianpuDigit {
	const letterIdx = LETTERS.indexOf(pitch.step);
	const tonic = KEY_TONICS[key] ?? { letter: 0, label: 'C' };
	const baseOctave = parseOctaveBase(octaveBase);
	const tonicStep = baseOctave * 7 + tonic.letter;
	const pitchStep = pitch.octave * 7 + letterIdx;

	const degree = ((((letterIdx - tonic.letter) % 7) + 7) % 7) + 1;
	const octave = Math.floor((pitchStep - tonicStep) / 7) + octaveShift;

	const keyScaleAlter = keyAlter(key);
	const diff = pitch.alter - (keyScaleAlter[letterIdx] ?? 0);
	const accidental = diff === 1 ? '♯' : diff === -1 ? '♭' : diff >= 2 ? '𝄪' : diff <= -2 ? '𝄫' : '';

	return { degree, octave, accidental };
}

/**
 * 將音高升降 `semitones` 個半音，拼寫依 `key` 的音階決定：
 * 音在音階內用調號拼寫；音在音階外，升用 #、降用 b；都不符合時用自然音。
 */
export function transposePitch(pitch: CanonicalPitch, semitones: number, key: number): CanonicalPitch {
	const target = pitchToMidi(pitch) + semitones;
	const keyAlters = keyAlter(key);
	const candidates: Array<{ step: CanonicalPitch['step']; octave: number; alter: number; idx: number }> = [];
	STEPS.forEach((step, idx) => {
		const octave = Math.round((target - STEP_SEMITONES[step]) / 12) - 1;
		const alter = target - ((octave + 1) * 12 + STEP_SEMITONES[step]);
		if (Math.abs(alter) <= 1) candidates.push({ step, octave, alter, idx });
	});
	const wanted = (c: { idx: number; alter: number }): boolean => c.alter === (keyAlters[c.idx] ?? 0);
	const pick =
		candidates.find(wanted) ??
		candidates.find((c) => c.alter === (semitones > 0 ? 1 : semitones < 0 ? -1 : 0)) ??
		candidates.find((c) => c.alter === 0) ??
		candidates[0]!;
	return { step: pick.step, octave: pick.octave, alter: pick.alter };
}

/** 依目前調性、八度基準與移八度設定，將簡譜級數／高低音點／臨時升降反算為原譜音高。 */
export function jianpuToCanonicalPitch(
	degree: number,
	octave: number,
	key: number,
	accidentalOffset = 0,
	octaveBase = 'C4',
	octaveShift = 0,
): CanonicalPitch {
	const clampedDeg = Math.max(1, Math.min(7, Math.trunc(degree)));
	const tonic = KEY_TONICS[key] ?? { letter: 0, label: 'C' };
	const baseOctave = parseOctaveBase(octaveBase);
	const tonicStep = baseOctave * 7 + tonic.letter;
	const pitchStep = tonicStep + (octave - octaveShift) * 7 + (clampedDeg - 1);
	const letterIdx = ((pitchStep % 7) + 7) % 7;
	const keyScaleAlter = keyAlter(key);
	const rawAlter = (keyScaleAlter[letterIdx] ?? 0) + accidentalOffset;
	return {
		step: LETTERS[letterIdx]!,
		octave: Math.floor(pitchStep / 7),
		alter: Math.max(-2, Math.min(2, rawAlter)),
	};
}

/** 依分部所有音符的平均音高選擇高音或低音譜號。 */
export function inferClef(part: Part): 'treble' | 'bass' {
	let sum = 0;
	let count = 0;
	for (const m of part.measures) {
		for (const v of m.voices) {
			for (const ev of v.events) {
				if (ev.type === 'rest') continue;
				for (const p of ev.pitches) {
					sum += pitchToMidi(p);
					count += 1;
				}
			}
		}
	}
	if (count === 0) return 'treble';
	return sum / count < 58 ? 'bass' : 'treble';
}

/** 取分部的譜號：優先用專案檔所存的譜號，沒有時才依音高判斷。 */
export function resolveClef(part: Part): Clef {
	return part.clef ?? inferClef(part);
}
