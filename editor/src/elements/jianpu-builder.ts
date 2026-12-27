/** 將簡譜事件轉成共用的拍點元素；各圖形的占寬都在這裡以資料登記。 */
import { DEFAULT_ACCIDENTAL_SIZE, DEFAULT_NOTE_SIZE } from '../styles';
import { eventQuarterBeats, pitchToJianpu } from '../theory';
import type { DurationValue, NoteEvent, Part } from '../types';
import { BeatElement, type ElementPart } from './beat-element';
import { effectiveLyricPlacement } from '../lyric-align';
import { techniqueMetrics, textMarkParts, textMarkWidth } from './marks';
import { formatLyricDisplayText } from './text-metrics';

const TICKS_PER_QUARTER = 192;
const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;
const ACCIDENTAL_WIDTH_RATIO = 0.5;
/** 倚音相對於主音的字級比例。 */
export const GRACE_SIZE_RATIO = 0.68;

export const UNDERLINE_MAP: Record<DurationValue, number> = {
	'1': 0,
	'2': 0,
	'4': 0,
	'8': 1,
	'16': 2,
	'32': 3,
	'64': 4,
};

export type JianpuElementKind = 'note' | 'dash' | 'rest0' | 'multi' | 'grace';

/** 影響占寬的各類字級。 */
export interface JianpuSizes {
	note: number;
	chord: number;
	accidental: number;
	lyric: number;
}

/** 簡譜的拍點元素：數字、延長線、休止 `0`、倚音或數小節休止。 */
export class JianpuElement extends BeatElement {
	readonly kind: JianpuElementKind;
	readonly event?: NoteEvent;
	readonly eventIndex?: number;
	readonly multiRest?: number;

	constructor(init: {
		kind: JianpuElementKind;
		onset: number;
		weight: number;
		parts?: ElementPart[];
		event?: NoteEvent;
		eventIndex?: number;
		multiRest?: number;
	}) {
		super(init.onset, init.weight, init.parts ?? [], init.kind === 'grace');
		this.kind = init.kind;
		this.event = init.event;
		this.eventIndex = init.eventIndex;
		this.multiRest = init.multiRest;
	}
}

export interface ResolvedPitchDigit {
	pitch: NoteEvent['pitches'][number];
	digit: ReturnType<typeof pitchToJianpu>;
	accidentalText: string;
}

/**
 * 解析事件各音的簡譜數字與應顯示的升降記號。
 *
 * @param prevAccByPitch 小節內先前的變化音，會就地更新；傳入 `null` 時不補還原記號
 */
export function resolveEventDigits(
	ev: NoteEvent,
	effectiveKey: number,
	octaveBase: string,
	octaveShift: number,
	keyScaleAlter: number[],
	prevAccByPitch: Map<string, number> | null,
): ResolvedPitchDigit[] {
	if (ev.type === 'rest' || ev.pitches.length === 0) return [];
	return ev.pitches.map((pitch) => {
		const digit = pitchToJianpu(pitch, effectiveKey, octaveBase, octaveShift);
		let accidentalText = digit.accidental;
		if (prevAccByPitch !== null) {
			const letterIdx = LETTERS.indexOf(pitch.step);
			const pitchKey = `${pitch.step}${pitch.octave}`;
			const prevAlter = prevAccByPitch.get(pitchKey);
			if (
				accidentalText === '' &&
				prevAlter !== undefined &&
				prevAlter !== pitch.alter &&
				pitch.alter === (keyScaleAlter[letterIdx] ?? 0)
			) {
				accidentalText = '♮';
			}
			prevAccByPitch.set(pitchKey, pitch.alter);
		}
		return { pitch, digit, accidentalText };
	});
}

/**
 * 歌詞的占寬圖形：占寬的歌詞以音符中心撐開欄位；不占寬的歌詞不參與間距計算（仍會畫出）。
 * 每段歌詞各自判斷，同一音符多段歌詞取寬度最大者的影響。
 */
function lyricMarkParts(event: NoteEvent, size: number): ElementPart[] {
	return event.lyrics.flatMap((ly) => {
		const text = formatLyricDisplayText(ly);
		const width = textMarkWidth('lyric', text, size);
		if (width === 0) return [];
		const { takesWidth } = effectiveLyricPlacement(ly, text);
		return [
			{ kind: 'lyric', dx: -width / 2, width, widthMode: takesWidth ? 'both' : 'none', layer: 'lyric' },
		];
	});
}

function dashCount(duration: DurationValue, dots: number): number {
	if (duration === '1') return dots > 0 ? 5 : 3;
	if (duration === '2') return dots > 0 ? 2 : 1;
	return 0;
}

/** 四分以上（含附點）與各級減時線音符的時值權重。 */
function noteWeight(ev: NoteEvent): number {
	const underlines = UNDERLINE_MAP[ev.duration];
	if (underlines === 0) return ev.dots > 0 ? 19 : 15;
	if (underlines === 1) return 11.5;
	return underlines === 2 ? 9.8 : 8.6;
}

/** 各時值（四分音符拍數）的權重，與 `noteWeight` 一致；超過一拍的部分含延長線。 */
const WEIGHT_BY_BEATS: ReadonlyArray<readonly [beats: number, weight: number]> = [
	[0.125, 8.6],
	[0.25, 9.8],
	[0.5, 11.5],
	[1, 15],
	[1.5, 19],
	[2, 29],
];

/** 以時值的對數內插權重；短於三十二分者不再縮小，否則容不下數字。 */
function weightForBeats(beats: number): number {
	const upper = WEIGHT_BY_BEATS.findIndex(([limit]) => beats <= limit);
	if (upper === 0) return WEIGHT_BY_BEATS[0]![1];
	const [b1, w1] = WEIGHT_BY_BEATS.at(upper === -1 ? -1 : upper)!;
	if (upper === -1) return w1;
	const [b0, w0] = WEIGHT_BY_BEATS[upper - 1]!;
	return w0 + (w1 - w0) * (Math.log2(beats / b0) / Math.log2(b1 / b0));
}

/** 連音相對於記譜時值的權重倍率；非連音固定為 1。 */
function tupletWeightScale(ev: NoteEvent, cells: number): number {
	if (!ev.tuplet) return 1;
	const notated = eventQuarterBeats({ ...ev, tuplet: null }) / cells;
	return weightForBeats(eventQuarterBeats(ev) / cells) / weightForBeats(notated);
}

/** 以拍點為中心、左右對稱的圖形。 */
function centeredPart(kind: string, half: number, layer: ElementPart['layer'] = 'note'): ElementPart {
	return { kind, dx: -half, width: half * 2, widthMode: 'both', layer };
}

function accidentalPart(digitSize: number, accidentalSize: number): ElementPart {
	const width = accidentalSize * ACCIDENTAL_WIDTH_RATIO;
	return { kind: 'accidental', dx: -(digitSize * 0.36 + width), width, widthMode: 'left', layer: 'note' };
}

function trailingDotPart(noteSize: number): ElementPart {
	const noteScale = noteSize / DEFAULT_NOTE_SIZE;
	const radius = 1.1 * noteScale;
	return {
		kind: 'dot',
		dx: noteSize * 0.45 - radius,
		width: radius * 2,
		widthMode: 'right',
		layer: 'note',
		margin: { side: 'right', width: 2.8 * noteScale, weight: 3.5 },
	};
}

/**
 * 將單一聲部的事件轉成依序排列的簡譜元素；延長線與長休止的 `0` 每拍各為一個元素。
 *
 * @param sizes 各類字級；`lyric` 圖形只在 `includeLyrics` 時建立
 */
export function buildJianpuElements(
	events: NoteEvent[],
	effectiveKey: number,
	part: Pick<Part, 'octaveBase' | 'octaveShift'>,
	keyScaleAlter: number[],
	sizes: JianpuSizes,
	includeLyrics = true,
): JianpuElement[] {
	const elements: JianpuElement[] = [];
	const prevAccByPitch = new Map<string, number>();
	const noteScale = sizes.note / DEFAULT_NOTE_SIZE;
	const digitParts = [centeredPart('digit', sizes.note * 0.34)];
	const chordParts =
		sizes.chord > sizes.note ? [...digitParts, centeredPart('chordDigit', sizes.chord * 0.34)] : digitParts;
	let onset = 0;

	events.forEach((event, eventIndex) => {
		const digits = resolveEventDigits(
			event,
			effectiveKey,
			part.octaveBase,
			part.octaveShift,
			keyScaleAlter,
			event.grace ? null : prevAccByPitch,
		);
		const hasAccidental = digits.some((d) => d.accidentalText !== '');

		if (event.grace) {
			const graceSize = sizes.note * GRACE_SIZE_RATIO;
			const digit = centeredPart('graceDigit', graceSize * 0.34);
			digit.margin = { side: 'left', width: 3.5 * noteScale, weight: 3.5 };
			const parts = [digit];
			if (hasAccidental) {
				parts.push(accidentalPart(graceSize, sizes.accidental * (8.0 / DEFAULT_ACCIDENTAL_SIZE)));
			}
			elements.push(new JianpuElement({ kind: 'grace', onset, weight: 7.5, parts, event, eventIndex }));
			return;
		}

		// 不取整數，避免五連音等累加後與其他聲部錯開
		const ticks = eventQuarterBeats(event) * TICKS_PER_QUARTER;
		const dashes = dashCount(event.duration, event.dots);
		// 每拍一格；連音或複附點不足整拍時平均分配，不超過下一個音的起拍
		const cellTicks = Math.min(TICKS_PER_QUARTER, ticks / (dashes + 1));
		const weightScale = tupletWeightScale(event, dashes + 1);
		const lyrics = includeLyrics ? lyricMarkParts(event, sizes.lyric) : [];
		if (event.type === 'rest' && (event.duration === '1' || event.duration === '2')) {
			for (let i = 0; i <= dashes; i += 1) {
				elements.push(
					new JianpuElement({
						kind: 'rest0',
						onset: onset + i * cellTicks,
						weight: 15 * weightScale,
						parts: i === 0 ? [...digitParts, ...lyrics] : digitParts,
						event,
						eventIndex,
					}),
				);
			}
		} else {
			const isLong = event.duration === '1' || event.duration === '2';
			const parts = [...(event.pitches.length > 1 ? chordParts : digitParts), ...lyrics];
			parts.push(...textMarkParts('technique', event.techniques, techniqueMetrics(sizes.note).size));
			if (event.dots > 0 && !isLong) parts.push(trailingDotPart(sizes.note));
			if (hasAccidental) parts.push(accidentalPart(sizes.note, sizes.accidental));
			elements.push(
				new JianpuElement({
					kind: 'note',
					onset,
					weight: noteWeight(event) * weightScale,
					parts,
					event,
					eventIndex,
				}),
			);
			for (let i = 1; i <= dashes; i += 1) {
				elements.push(
					new JianpuElement({
						kind: 'dash',
						onset: onset + i * cellTicks,
						weight: 14 * weightScale,
						parts: [centeredPart('dash', 1.5 * noteScale)],
						event,
						eventIndex,
					}),
				);
			}
		}
		onset += ticks;
	});

	if (elements.length > 0) return elements;
	return [new JianpuElement({ kind: 'rest0', onset: 0, weight: 16, parts: digitParts, eventIndex: 0 })];
}
