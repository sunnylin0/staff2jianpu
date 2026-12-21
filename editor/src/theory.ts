import type { CanonicalPitch, JianpuKeySegment, Part } from './types';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F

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
