import type { EditorSelection } from './editor';
import {
	DEFAULT_ACCIDENTAL_SIZE,
	DEFAULT_NOTE_SIZE,
	resolveLayout,
	resolvePaperDimensions,
	resolveStyles,
	sanitizeColor,
	type ResolvedLayout,
	type ResolvedStyles,
} from './styles';
import { keyAlter, keySignatureLabel, pitchToJianpu, resolveJianpuKey } from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	DurationValue,
	ElementStyle,
	GlobalMeasure,
	JianpuProject,
	LyricEntry,
	MetaField,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';

export const DEFAULT_PAGE_TEXT_X = 0.1;
export const DEFAULT_PAGE_TEXT_Y = 0.92;

/** 依歌詞音節與延音狀態格式化譜面顯示字串。 */
export function formatLyricDisplayText(ly: LyricEntry): string {
	if (ly.extend) return '_';
	return ly.syllabic === 'begin' || ly.syllabic === 'middle' ? `${ly.text}-` : ly.text;
}

function svgColor(color: string): string {
	const safe = sanitizeColor(color);
	return escapeXml(safe.toLowerCase() === '#111111' ? '#111' : safe);
}

function styleAttrs(style: ElementStyle, overrideSize?: number | null): string {
	const size =
		typeof overrideSize === 'number' && Number.isFinite(overrideSize) && overrideSize > 0
			? Math.max(4, Math.min(72, overrideSize))
			: style.size;
	const weightAttr = style.bold ? ' font-weight="700"' : '';
	const italicAttr = style.italic ? ' font-style="italic"' : '';
	return `font-family="${escapeXml(style.font)}" font-size="${size}"${italicAttr}${weightAttr} fill="${svgColor(style.color)}"`;
}

function stylesLineAdvance(sz: number): number {
	return Math.max(10, sz + 3);
}

export {
	getSortedJianpuKeySegments,
	keyAlter,
	keySignatureLabel,
	pitchToJianpu,
	removePartJianpuKeySegment,
	resolveJianpuKey,
	setPartJianpuKeySegment,
} from './theory';
export type { JianpuDigit } from './theory';

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const;

const UNDERLINE_MAP: Record<DurationValue, number> = {
	'1': 0,
	'2': 0,
	'4': 0,
	'8': 1,
	'16': 2,
	'32': 3,
	'64': 4,
};

const DURATION_TICKS: Record<DurationValue, number> = {
	'1': 768,
	'2': 384,
	'4': 192,
	'8': 96,
	'16': 48,
	'32': 24,
	'64': 12,
};

function escapeXml(text: string): string {
	return text
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function formatSpacedTitle(title: string): string {
	const trimmed = title.trim();
	if (trimmed.length === 2) return `${trimmed[0]}\u3000${trimmed[1]}`;
	return trimmed || '（未命名）';
}

function dashCount(duration: DurationValue, dots: number): number {
	if (duration === '1') return dots > 0 ? 5 : 3;
	if (duration === '2') return dots > 0 ? 2 : 1;
	return 0;
}

export function measureBeats(events: NoteEvent[]): number {
	return events.reduce((acc, ev) => acc + eventDurationTicks(ev), 0) / 192;
}

function eventDurationTicks(ev: NoteEvent): number {
	if (ev.grace) return 0;
	let ticks = DURATION_TICKS[ev.duration] ?? 192;
	if (ev.dots === 1) ticks = Math.round(ticks * 1.5);
	else if (ev.dots >= 2) ticks = Math.round(ticks * 1.75);
	if (ev.tuplet && ev.tuplet.actual > 0) {
		ticks = Math.round((ticks * ev.tuplet.normal) / ev.tuplet.actual);
	}
	return ticks;
}

interface Token {
	kind: 'note' | 'dash' | 'rest0' | 'multi' | 'grace';
	weight: number;
	leftPadWeight?: number;
	rightPadWeight?: number;
	lyricPadWeight?: number;
	hasAccidental?: boolean;
	hasTrailingDot?: boolean;
	lyricHalfWidth?: number;
	event?: NoteEvent;
	eventIndex?: number;
	multiRest?: number;
}

interface ResolvedPitchDigit {
	pitch: NoteEvent['pitches'][number];
	digit: ReturnType<typeof pitchToJianpu>;
	accidentalText: string;
}

const NARROW_GLYPHS = new Set("iIl1|!.,;:'`- ");
const WIDE_GLYPHS = new Set('mwMW@#%&');
const ACCIDENTAL_WIDTH_RATIO = 0.5;

/** 依字型大小確定性估算文字像素寬度（供前置/歌詞剛體排版使用）。 */
export function estimateTextWidth(text: string, fontSize: number): number {
	let units = 0;
	for (const ch of text) {
		const cp = ch.codePointAt(0) ?? 0;
		if (cp > 0xff) {
			units += 1.0;
		} else if (NARROW_GLYPHS.has(ch)) {
			units += 0.36;
		} else if (WIDE_GLYPHS.has(ch)) {
			units += 0.82;
		} else {
			units += 0.56;
		}
	}
	return units * fontSize;
}

function accidentalLeftExtent(kind: Token['kind'], noteSize: number, accSize: number): number {
	if (kind === 'grace') {
		const graceSize = noteSize * 0.68;
		const graceAccSize = accSize * (8.0 / DEFAULT_ACCIDENTAL_SIZE);
		return graceSize * 0.36 + graceAccSize * ACCIDENTAL_WIDTH_RATIO;
	}
	return noteSize * 0.36 + accSize * ACCIDENTAL_WIDTH_RATIO;
}

function tokenRightExtent(
	hasTrailingDot: boolean,
	kind: Token['kind'],
	fontSize: number,
	chordSize: number,
): number {
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	if (hasTrailingDot) return fontSize * 0.45 + 1.1 * noteScale;
	if (kind === 'dash') return 1.5 * noteScale;
	if (kind === 'grace') return fontSize * 0.68 * 0.34;
	return Math.max(fontSize, chordSize) * 0.34;
}

function eventMaxLyricWidth(ev: NoteEvent, lyricSize: number): number {
	if (ev.lyrics.length === 0) return 0;
	let maxW = 0;
	for (const ly of ev.lyrics) {
		const displayText = formatLyricDisplayText(ly);
		const w = estimateTextWidth(displayText, lyricSize);
		if (w > maxW) maxW = w;
	}
	return maxW;
}

function resolveEventDigits(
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

function buildTokensForEvents(
	events: NoteEvent[],
	effectiveKey: number,
	part: Part,
	keyScaleAlter: number[],
	lyricSize = 9.5,
	noteSize = DEFAULT_NOTE_SIZE,
	accidentalSize = DEFAULT_ACCIDENTAL_SIZE,
	includeLyrics = true,
): Token[] {
	const tokens: Token[] = [];
	const prevAccByPitch = new Map<string, number>();
	const lyricWordGap = Math.max(2.5, lyricSize * 0.34);
	const noteScale = noteSize / DEFAULT_NOTE_SIZE;

	const leftDeficitWeight = (kind: Token['kind'], baseW: number, hasAcc: boolean): number => {
		if (!hasAcc) return 0;
		const leftExt = accidentalLeftExtent(kind, noteSize, accidentalSize);
		const prev = tokens[tokens.length - 1];
		const minDist = prev
			? tokenRightExtent(Boolean(prev.hasTrailingDot), prev.kind, noteSize, noteSize) +
				1.0 * noteScale +
				leftExt
			: 0.8 * noteScale + leftExt;
		const naturalDist = (prev ? prev.weight / 2 : 0) + baseW / 2;
		// 以行寬壓縮比 1.15 換算缺少的像素寬度，寬音符（如二分／全音符）自然足夠則不額外撐寬
		return Math.max(0, (minDist * 1.15) / noteScale - naturalDist);
	};

	events.forEach((ev, eventIndex) => {
		if (ev.grace) {
			const digits = resolveEventDigits(
				ev,
				effectiveKey,
				part.octaveBase,
				part.octaveShift,
				keyScaleAlter,
				null,
			);
			const hasAcc = digits.some((d) => d.accidentalText !== '');
			const leftPadWeight = 3.5 + leftDeficitWeight('grace', 7.5, hasAcc);
			tokens.push({
				kind: 'grace',
				weight: 7.5 + leftPadWeight,
				leftPadWeight,
				hasAccidental: hasAcc,
				lyricHalfWidth: 0,
				event: ev,
				eventIndex,
			});
			return;
		}
		if (ev.type === 'rest' && (ev.duration === '1' || ev.duration === '2')) {
			const baseBeats = ev.duration === '1' ? 4 : 2;
			const zeroCount = ev.dots > 0 ? Math.round(baseBeats * 1.5) : baseBeats;
			const firstLyricHalf = includeLyrics ? eventMaxLyricWidth(ev, lyricSize) / 2 : 0;
			for (let i = 0; i < zeroCount; i += 1) {
				tokens.push({
					kind: 'rest0',
					weight: 15,
					lyricHalfWidth: i === 0 ? firstLyricHalf : 0,
					event: ev,
					eventIndex,
				});
			}
			return;
		}
		const digits = resolveEventDigits(
			ev,
			effectiveKey,
			part.octaveBase,
			part.octaveShift,
			keyScaleAlter,
			prevAccByPitch,
		);
		const hasAcc = digits.some((d) => d.accidentalText !== '');
		const hasTrailingDot = ev.dots > 0 && ev.duration !== '1' && ev.duration !== '2';
		const rightPadWeight = hasTrailingDot ? 3.5 : 0;
		const lyricHalfWidth = includeLyrics ? eventMaxLyricWidth(ev, lyricSize) / 2 : 0;
		const underlineLevels = UNDERLINE_MAP[ev.duration];
		const baseWeight =
			underlineLevels === 0
				? ev.dots > 0
					? 19
					: 15
				: underlineLevels === 1
					? 11.5
					: underlineLevels === 2
						? 9.8
						: 8.6;
		const leftPadWeight = leftDeficitWeight('note', baseWeight + rightPadWeight, hasAcc);
		tokens.push({
			kind: 'note',
			weight: baseWeight + rightPadWeight + leftPadWeight,
			leftPadWeight,
			rightPadWeight,
			hasAccidental: hasAcc,
			hasTrailingDot,
			lyricHalfWidth,
			event: ev,
			eventIndex,
		});
		const dashes = dashCount(ev.duration, ev.dots);
		for (let i = 0; i < dashes; i += 1) {
			tokens.push({ kind: 'dash', weight: 14, lyricHalfWidth: 0, event: ev, eventIndex });
		}
	});

	if (tokens.length === 0) return [{ kind: 'rest0', weight: 16, lyricHalfWidth: 0, eventIndex: 0 }];

	// 將歌詞雙向剛體所需的超額間距換算為線權重（補償 1.15 行寬壓縮係數），供 auto 自動斷行與小節配置使用
	if (includeLyrics) {
		const lineWeightRatio = 1.35;
		let simX = 0;
		let lastLyricIdx = -1;
		tokens.forEach((tk, idx) => {
			const center = simX + tk.weight / 2;
			const lHalf = (tk.lyricHalfWidth ?? 0) * lineWeightRatio;
			if (lHalf > 0) {
				let extra = 0;
				if (lastLyricIdx === -1) {
					if (center < lHalf + 1) extra = lHalf + 1 - center;
				} else {
					const prevCenter =
						tokens.slice(0, lastLyricIdx).reduce((acc, t) => acc + t.weight, 0) +
						tokens[lastLyricIdx]!.weight / 2;
					const prevHalf = (tokens[lastLyricIdx]!.lyricHalfWidth ?? 0) * lineWeightRatio;
					const needed = prevHalf + lyricWordGap * lineWeightRatio + lHalf;
					if (center - prevCenter < needed) extra = needed - (center - prevCenter);
				}
				if (extra > 0) {
					tk.lyricPadWeight = extra;
					tk.weight += extra;
				}
				lastLyricIdx = idx;
			}
			simX += tk.weight;
		});
		if (lastLyricIdx >= 0) {
			const lastTk = tokens[lastLyricIdx]!;
			const trailingAfter = tokens.slice(lastLyricIdx + 1).reduce((acc, t) => acc + t.weight, 0);
			const rightNeed =
				(lastTk.lyricHalfWidth ?? 0) * lineWeightRatio + 1 - (lastTk.weight / 2 + trailingAfter);
			if (rightNeed > 0) {
				lastTk.lyricPadWeight = (lastTk.lyricPadWeight ?? 0) + rightNeed;
				lastTk.weight += rightNeed;
			}
			// 確保整小節最小總寬至少能容納全部歌詞＋詞間距＋剛體，避免自動斷行過度壓縮
			const lyricCount = tokens.filter((t) => (t.lyricHalfWidth ?? 0) > 0).length;
			const totalLyricWidth = tokens.reduce((acc, t) => acc + (t.lyricHalfWidth ?? 0) * 2, 0);
			const minSpanWeight = (totalLyricWidth + Math.max(0, lyricCount - 1) * lyricWordGap + 24) * 1.25;
			const curWeightSum = tokens.reduce((acc, t) => acc + t.weight, 0);
			if (curWeightSum < minSpanWeight) {
				const deficit = minSpanWeight - curWeightSum;
				lastTk.lyricPadWeight = (lastTk.lyricPadWeight ?? 0) + deficit;
				lastTk.weight += deficit;
			}
		}
	}

	return tokens;
}

interface MeasureSlot {
	globalMeasure: GlobalMeasure;
	partMeasure: PartMeasure;
	voiceTokens: Token[][];
	weight: number;
	rhythmWeight: number;
	lyricWeight: number;
	inlineKeyLabel: string | null;
	inlineTimeChange: boolean;
	midLineRepeatStart: boolean;
}

interface LineLayout {
	slots: MeasureSlot[];
	maxChord: number;
	maxVoices: number;
	topSpace: number;
	bottomSpace: number;
	lineHeight: number;
}

interface PlacedNoteMeta {
	centerX: number;
	underlineLevels: number;
	beatIndex: number;
	isTuplet: boolean;
	tupletKey: string | null;
	beam?: 'auto' | 'break' | 'join';
}

interface SlurAnchor {
	pageIdx: number;
	lineIdx: number;
	x: number;
	y: number;
	measureNo: number;
	voiceIdx: number;
	eventIdx: number;
}

export interface RenderSvgOptions {
	selected?: EditorSelection | null;
	invalidMeasures?: Set<number>;
}

export interface RenderScoreOptions {
	selected?: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
}

function sameUnderlineGroup(a: PlacedNoteMeta, b: PlacedNoteMeta): boolean {
	if (b.beam === 'break') return false;
	if (b.beam === 'join') return true;
	if (a.isTuplet || b.isTuplet) {
		return a.tupletKey !== null && a.tupletKey === b.tupletKey;
	}
	return a.beatIndex === b.beatIndex;
}

function isSelectionActive(sel: EditorSelection | null | undefined, check: EditorSelection): boolean {
	if (!sel || sel.kind !== check.kind || sel.partIdx !== check.partIdx) return false;
	if (sel.kind === 'pitch' && check.kind === 'pitch') {
		if (sel.measureNo !== check.measureNo || sel.voiceIdx !== check.voiceIdx) return false;
		if (sel.wholeEvent)
			return sel.eventIdx === check.eventIdx || Boolean(sel.range?.includes(check.eventIdx));
		if (sel.range && sel.range.length > 1) return sel.range.includes(check.eventIdx);
		return sel.eventIdx === check.eventIdx && sel.pitchIdx === check.pitchIdx;
	}
	if (sel.kind === 'key' && check.kind === 'key') return sel.measureNo === check.measureNo;
	if (sel.kind === 'technique' && check.kind === 'technique') {
		return (
			sel.measureNo === check.measureNo &&
			sel.voiceIdx === check.voiceIdx &&
			sel.eventIdx === check.eventIdx &&
			sel.index === check.index
		);
	}
	if (sel.kind === 'articulation' && check.kind === 'articulation') {
		return (
			sel.measureNo === check.measureNo &&
			sel.voiceIdx === check.voiceIdx &&
			sel.eventIdx === check.eventIdx &&
			sel.attr === check.attr
		);
	}
	if (sel.kind === 'tie' && check.kind === 'tie') {
		return (
			sel.measureNo === check.measureNo && sel.voiceIdx === check.voiceIdx && sel.eventIdx === check.eventIdx
		);
	}
	if (sel.kind === 'slur' && check.kind === 'slur') return sel.slurId === check.slurId;
	if (sel.kind === 'barline' && check.kind === 'barline') {
		return sel.measureNo === check.measureNo && sel.side === check.side;
	}
	if (sel.kind === 'measureNo' && check.kind === 'measureNo') {
		return sel.measureNo === check.measureNo;
	}
	if (sel.kind === 'lyric' && check.kind === 'lyric') {
		return (
			sel.measureNo === check.measureNo &&
			sel.voiceIdx === check.voiceIdx &&
			sel.eventIdx === check.eventIdx &&
			sel.verse === check.verse
		);
	}
	if (sel.kind === 'meta' && check.kind === 'meta') {
		return sel.field === check.field && (sel.measureNo ?? 0) === (check.measureNo ?? 0);
	}
	if (sel.kind === 'text' && check.kind === 'text') {
		if (sel.source === 'inserted') return sel.source === check.source && sel.index === check.index;
		return sel.measureNo === check.measureNo && sel.source === check.source && sel.index === check.index;
	}
	return false;
}

/** 以 <g class="selectable"> 包裝可互動元素並附上目標定位屬性與選取框狀態。 */
function wrapSelectable(inner: string, attrs: string, active = false): string {
	return `<g class="selectable${active ? ' is-selected' : ''}" ${attrs}>${inner}</g>`;
}

interface SlotTrackerState {
	prevKey: number | null;
	prevTs: string | null;
}

function createMeasureSlot(
	globalMeasure: GlobalMeasure,
	partMeasure: PartMeasure,
	part: Part,
	tracker: SlotTrackerState,
	lyricSize: number,
	noteSize: number,
	accidentalSize: number,
	suppressLyrics = false,
): MeasureSlot {
	const effectiveKey = resolveJianpuKey(part, globalMeasure.no, globalMeasure.key);
	const tsLabel = `${globalMeasure.time[0]}/${globalMeasure.time[1]}`;
	const inlineKeyLabel =
		tracker.prevKey !== null && effectiveKey !== tracker.prevKey
			? `‖ 1 = ${keySignatureLabel(effectiveKey)}`
			: null;
	const inlineTimeChange = tracker.prevTs !== null && tsLabel !== tracker.prevTs;
	tracker.prevKey = effectiveKey;
	tracker.prevTs = tsLabel;

	const keyScaleAlter = keyAlter(effectiveKey);
	const voiceTokens =
		partMeasure.multiRest && partMeasure.multiRest > 1
			? [[{ kind: 'multi' as const, weight: 64, multiRest: partMeasure.multiRest }]]
			: (partMeasure.voices.length > 0 ? partMeasure.voices : [{ events: [] }]).map((v, vIdx) =>
					buildTokensForEvents(
						v.events,
						effectiveKey,
						part,
						keyScaleAlter,
						lyricSize,
						noteSize,
						accidentalSize,
						vIdx === 0 && !suppressLyrics,
					),
				);
	const tokenTotalWeight = Math.max(
		...voiceTokens.map((vt) => vt.reduce((acc, token) => acc + token.weight, 0)),
	);
	const lyricWeight = suppressLyrics
		? 0
		: Math.max(
				0,
				...voiceTokens.map((vt) => vt.reduce((acc, token) => acc + (token.lyricPadWeight ?? 0), 0)),
			);
	const extraWeight =
		(inlineKeyLabel ? 36 : 0) +
		(inlineTimeChange ? 12 : 0) +
		(globalMeasure.barLeft === 'repeatStart' ? 8 : 0);
	const weight = 8 + extraWeight + tokenTotalWeight;
	const rhythmWeight = Math.max(8, weight - lyricWeight);
	return {
		globalMeasure,
		partMeasure,
		voiceTokens,
		weight,
		rhythmWeight,
		lyricWeight,
		inlineKeyLabel,
		inlineTimeChange,
		midLineRepeatStart: false,
	};
}

function buildVisibleSlots(
	globalMeasures: GlobalMeasure[],
	part: Part,
	lyricSize = 9.5,
	noteSize = DEFAULT_NOTE_SIZE,
	accidentalSize = DEFAULT_ACCIDENTAL_SIZE,
): MeasureSlot[] {
	const byNo = new Map<number, PartMeasure>();
	for (const m of part.measures) byNo.set(m.no, m);

	const slots: MeasureSlot[] = [];
	const tracker: SlotTrackerState = { prevKey: null, prevTs: null };
	for (let i = 0; i < globalMeasures.length;) {
		const globalMeasure = globalMeasures[i]!;
		const partMeasure = byNo.get(globalMeasure.no) ?? {
			no: globalMeasure.no,
			multiRest: null,
			voices: [{ events: [] }],
			dynamics: [],
			texts: [],
		};
		slots.push(
			createMeasureSlot(
				globalMeasure,
				partMeasure,
				part,
				tracker,
				lyricSize,
				noteSize,
				accidentalSize,
				false,
			),
		);
		i += partMeasure.multiRest && partMeasure.multiRest > 1 ? partMeasure.multiRest : 1;
	}
	return slots;
}

/** 建立總譜專用展開小節列表：將各分部之 `multiRest` 自動展開為逐小節全休止，使縱向小節一對一對齊。 */
function buildExpandedScoreSlots(
	globalMeasures: GlobalMeasure[],
	part: Part,
	lyricSize: number,
	noteSize: number,
	accidentalSize: number,
): MeasureSlot[] {
	const byNo = new Map<number, PartMeasure>();
	for (const m of part.measures) byNo.set(m.no, m);
	const suppressLyrics = part.showLyricsInScore === false;
	const slots: MeasureSlot[] = [];
	const tracker: SlotTrackerState = { prevKey: null, prevTs: null };
	let activeMultiSpan = 0;

	for (const globalMeasure of globalMeasures) {
		const rawPm = byNo.get(globalMeasure.no);
		if (rawPm?.multiRest && rawPm.multiRest > 1) {
			activeMultiSpan = rawPm.multiRest;
		}
		let effectivePm: PartMeasure;
		if (activeMultiSpan > 0) {
			effectivePm = {
				no: globalMeasure.no,
				multiRest: null,
				voices: [{ events: [] }],
				dynamics: [],
				texts: [],
				sysBreak: rawPm?.sysBreak,
				manualBreak: rawPm?.manualBreak,
				pageBreak: rawPm?.pageBreak,
			};
			activeMultiSpan -= 1;
		} else {
			effectivePm = rawPm ?? {
				no: globalMeasure.no,
				multiRest: null,
				voices: [{ events: [] }],
				dynamics: [],
				texts: [],
			};
		}
		slots.push(
			createMeasureSlot(
				globalMeasure,
				effectivePm,
				part,
				tracker,
				lyricSize,
				noteSize,
				accidentalSize,
				suppressLyrics,
			),
		);
	}
	return slots;
}

function computeLineLayoutMetrics(
	lineSlots: MeasureSlot[],
	styles: ResolvedStyles,
	layout: ResolvedLayout,
	suppressLyrics = false,
): LineLayout {
	const fontSize = styles.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const lyricSize = styles.lyric.size;
	const chordSize = styles.chord.size;
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);

	const allEvents = lineSlots.flatMap((s) => s.partMeasure.voices.flatMap((v) => v.events));
	const maxChord = Math.max(1, ...allEvents.map((e) => Math.max(1, e.pitches.length)));
	const maxVoices = Math.max(1, ...lineSlots.map((s) => s.voiceTokens.length));
	const hasSectionOrVolta = lineSlots.some((s) => s.globalMeasure.section || s.globalMeasure.volta);
	const hasTuplet = allEvents.some((e) => Boolean(e.tuplet));
	const hasOrnamentOrGrace = allEvents.some(
		(e) =>
			e.grace ||
			e.tremolo > 0 ||
			Boolean(e.ornaments?.length) ||
			e.articulations.some((a) => a === 'trill' || a === 'mordent' || a === 'turn'),
	);
	const maxDynamicsSize = lineSlots.reduce(
		(acc, s) =>
			s.partMeasure.dynamics.reduce(
				(m, d) => Math.max(m, d.size ?? styles.dynamics.size),
				s.partMeasure.dynamics.length > 0 ? Math.max(acc, styles.dynamics.size) : acc,
			),
		0,
	);
	const maxExprSize = lineSlots.reduce(
		(acc, s) =>
			s.partMeasure.texts.reduce(
				(m, t) => Math.max(m, t.size ?? styles.expression.size),
				s.partMeasure.texts.length > 0 ? Math.max(acc, styles.expression.size) : acc,
			),
		0,
	);
	const maxVerses = suppressLyrics
		? 0
		: Math.max(0, ...allEvents.flatMap((e) => e.lyrics.map((ly) => ly.verse)));

	const topSpace =
		20 * noteScale +
		(maxChord - 1) * (chordSize * 1.08 + 4) +
		(hasSectionOrVolta ? Math.max(16, styles.section.size + 6) : 4) +
		(hasOrnamentOrGrace ? 10 : 0);
	const bottomSpace =
		22 +
		(maxVoices - 1) * voiceGap +
		(hasTuplet ? 12 : 0) +
		(maxDynamicsSize > 0 ? maxDynamicsSize + 3.5 : 0) +
		(maxExprSize > 0 ? maxExprSize + 4 : 0) +
		maxVerses * (lyricSize + layout.lyricSpacing);
	const lineHeight = Math.max(topSpace + fontSize + 8, topSpace + fontSize + bottomSpace + layout.lineGap);
	return { slots: lineSlots, maxChord, maxVoices, topSpace, bottomSpace, lineHeight };
}

function shouldBreakSystemLine(params: {
	curLen: number;
	curWeight: number;
	scaledWeight: number;
	maxLineWeight: number;
	layout: ResolvedLayout;
	hasPageBreak: boolean;
	hasManualTrue: boolean;
	allManualFalse: boolean;
	hasSysBreak: boolean;
}): boolean {
	const {
		curLen,
		curWeight,
		scaledWeight,
		maxLineWeight,
		layout,
		hasPageBreak,
		hasManualTrue,
		allManualFalse,
		hasSysBreak,
	} = params;
	if (curLen === 0) return false;
	if (hasPageBreak) return true;
	if (layout.lineBreakMode === 'fixed') {
		return curLen >= layout.barsPerLine || hasManualTrue;
	}
	if (layout.lineBreakMode === 'auto') {
		return hasManualTrue || curWeight + scaledWeight > maxLineWeight;
	}
	const sourceBreak = hasManualTrue || (!allManualFalse && hasSysBreak);
	return sourceBreak || curWeight + scaledWeight > maxLineWeight;
}

function buildLines(
	slots: MeasureSlot[],
	usableWidth: number,
	styles: ResolvedStyles,
	layout: ResolvedLayout,
): LineLayout[] {
	const fontSize = styles.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const rawLines: MeasureSlot[][] = [];
	let cur: MeasureSlot[] = [];
	let curWeight = 0;
	const maxLineWeight = usableWidth * 1.15;

	for (const slot of slots) {
		const scaledWeight = slot.rhythmWeight * noteScale + slot.lyricWeight;
		if (
			shouldBreakSystemLine({
				curLen: cur.length,
				curWeight,
				scaledWeight,
				maxLineWeight,
				layout,
				hasPageBreak: Boolean(slot.partMeasure.pageBreak),
				hasManualTrue: slot.partMeasure.manualBreak === true,
				allManualFalse: slot.partMeasure.manualBreak === false,
				hasSysBreak: Boolean(slot.partMeasure.sysBreak),
			})
		) {
			rawLines.push(cur);
			cur = [];
			curWeight = 0;
		}
		slot.midLineRepeatStart = cur.length > 0 && slot.globalMeasure.barLeft === 'repeatStart';
		cur.push(slot);
		curWeight += scaledWeight;
	}
	if (cur.length > 0) rawLines.push(cur);

	return rawLines.map((lineSlots) => computeLineLayoutMetrics(lineSlots, styles, layout));
}

function renderLeftBarline(x: number, top: number, bottom: number, kind: BarLineLeft): string {
	if (kind === 'repeatStart') {
		const mid = (top + bottom) / 2;
		return (
			`<line x1="${(x - 1.5).toFixed(1)}" y1="${top}" x2="${(x - 1.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />` +
			`<line x1="${(x + 2).toFixed(1)}" y1="${top}" x2="${(x + 2).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
			`<circle cx="${(x + 5.5).toFixed(1)}" cy="${(mid - 3).toFixed(1)}" r="1.1" fill="#111" />` +
			`<circle cx="${(x + 5.5).toFixed(1)}" cy="${(mid + 3).toFixed(1)}" r="1.1" fill="#111" />`
		);
	}
	return `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`;
}

function renderRightBarline(x: number, top: number, bottom: number, kind: BarLineRight): string {
	if (kind === 'final') {
		return (
			`<line x1="${(x - 3.5).toFixed(1)}" y1="${top}" x2="${(x - 3.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
			`<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />`
		);
	}
	if (kind === 'double') {
		return (
			`<line x1="${(x - 3).toFixed(1)}" y1="${top}" x2="${(x - 3).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
			`<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`
		);
	}
	if (kind === 'repeatEnd') {
		const mid = (top + bottom) / 2;
		return (
			`<circle cx="${(x - 7).toFixed(1)}" cy="${(mid - 3).toFixed(1)}" r="1.1" fill="#111" />` +
			`<circle cx="${(x - 7).toFixed(1)}" cy="${(mid + 3).toFixed(1)}" r="1.1" fill="#111" />` +
			`<line x1="${(x - 3.5).toFixed(1)}" y1="${top}" x2="${(x - 3.5).toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />` +
			`<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="2.2" />`
		);
	}
	return `<line x1="${x.toFixed(1)}" y1="${top}" x2="${x.toFixed(1)}" y2="${bottom}" stroke="#111" stroke-width="0.7" />`;
}

interface SelectableNoteCtx {
	partIdx: number;
	measureNo: number;
	voiceIdx: number;
	evIdx: number;
	selected?: EditorSelection | null;
}

function renderArticulationsAndTremolo(
	centerX: number,
	startTopY: number,
	ev: NoteEvent,
	artStyle: ElementStyle,
	ctx?: SelectableNoteCtx,
): { svg: string; topY: number } {
	const parts: string[] = [];
	let topY = startTopY;
	const sc = Math.max(0.5, artStyle.size / DEFAULT_NOTE_SIZE);
	const stroke = svgColor(artStyle.color);
	const artFont = escapeXml(artStyle.font);
	const artItalic = artStyle.italic ? ' font-style="italic"' : '';
	const artBold = artStyle.bold ? ' font-weight="700"' : '';

	const strokeWidth09 = Number((0.9 * sc).toFixed(2));
	const strokeWidth10 = Number((1.0 * sc).toFixed(2));
	const strokeWidth08 = Number((0.8 * sc).toFixed(2));

	const wrapAttr = (inner: string, attr: string): string => {
		if (!ctx) return inner;
		const active = isSelectionActive(ctx.selected, {
			kind: 'articulation',
			partIdx: ctx.partIdx,
			measureNo: ctx.measureNo,
			voiceIdx: ctx.voiceIdx,
			eventIdx: ctx.evIdx,
			attr,
		});
		return wrapSelectable(
			inner,
			`data-select-type="articulation" data-measure-no="${ctx.measureNo}" data-voice-idx="${ctx.voiceIdx}" data-event-idx="${ctx.evIdx}" data-attr="${escapeXml(attr)}"`,
			active,
		);
	};

	if (ev.tremolo > 0) {
		const strokesCount = Math.min(4, Math.max(1, ev.tremolo));
		const tremParts: string[] = [];
		for (let j = 0; j < strokesCount; j += 1) {
			const y0 = topY - (4 + j * 2.4) * sc;
			tremParts.push(
				`<line x1="${(centerX - 3 * sc).toFixed(1)}" y1="${y0.toFixed(1)}" x2="${(centerX + 3 * sc).toFixed(1)}" y2="${(y0 - 2 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth09}" />`,
			);
		}
		parts.push(wrapAttr(tremParts.join(''), 'tremolo'));
		topY -= (4 + strokesCount * 2.4) * sc;
	}

	const arts = ev.articulations;
	const orns = ev.ornaments ?? [];
	if (arts.includes('staccato')) {
		const p1 = `${(centerX - 1.8 * sc).toFixed(1)},${(topY - 5.5 * sc).toFixed(1)}`;
		const p2 = `${(centerX + 1.8 * sc).toFixed(1)},${(topY - 5.5 * sc).toFixed(1)}`;
		const p3 = `${centerX.toFixed(1)},${(topY - 1.5 * sc).toFixed(1)}`;
		parts.push(wrapAttr(`<polygon points="${p1} ${p2} ${p3}" fill="${stroke}" />`, 'staccato'));
		topY -= 7 * sc;
	}

	const hasAccent = arts.includes('accent');
	const hasTenuto = arts.includes('tenuto');
	if (hasAccent && hasTenuto) {
		parts.push(
			wrapAttr(
				`<text x="${centerX.toFixed(1)}" y="${(topY - 1.5 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9 * sc).toFixed(1)}"${artItalic}${artBold || ' font-weight="700"'} fill="${stroke}">&gt;</text>`,
				'accent',
			),
		);
		parts.push(
			wrapAttr(
				`<line x1="${(centerX - 3.2 * sc).toFixed(1)}" y1="${(topY - 8.5 * sc).toFixed(1)}" x2="${(centerX + 3.2 * sc).toFixed(1)}" y2="${(topY - 8.5 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth10}" />`,
				'tenuto',
			),
		);
		topY -= 10.5 * sc;
	} else if (hasTenuto) {
		parts.push(
			wrapAttr(
				`<line x1="${(centerX - 3.2 * sc).toFixed(1)}" y1="${(topY - 2.5 * sc).toFixed(1)}" x2="${(centerX + 3.2 * sc).toFixed(1)}" y2="${(topY - 2.5 * sc).toFixed(1)}" stroke="${stroke}" stroke-width="${strokeWidth10}" />`,
				'tenuto',
			),
		);
		topY -= 5 * sc;
	} else if (hasAccent) {
		parts.push(
			wrapAttr(
				`<text x="${centerX.toFixed(1)}" y="${(topY - 1.5 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9 * sc).toFixed(1)}"${artItalic}${artBold || ' font-weight="700"'} fill="${stroke}">&gt;</text>`,
				'accent',
			),
		);
		topY -= 7.5 * sc;
	}

	if (arts.includes('fermata')) {
		const fParts =
			`<path d="M ${(centerX - 5 * sc).toFixed(1)} ${(topY - 2.5 * sc).toFixed(1)} Q ${centerX.toFixed(1)} ${(topY - 10 * sc).toFixed(1)} ${(centerX + 5 * sc).toFixed(1)} ${(topY - 2.5 * sc).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth09}" />` +
			`<circle cx="${centerX.toFixed(1)}" cy="${(topY - 3.5 * sc).toFixed(1)}" r="${strokeWidth09}" fill="${stroke}" />`;
		parts.push(wrapAttr(fParts, 'fermata'));
		topY -= 10 * sc;
	}

	if (orns.includes('trill') || arts.includes('trill')) {
		parts.push(
			wrapAttr(
				`<text x="${centerX.toFixed(1)}" y="${(topY - 2 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(10 * sc).toFixed(1)}" font-style="italic"${artBold || ' font-weight="700"'} fill="${stroke}">tr</text>`,
				'trill',
			),
		);
		topY -= 10 * sc;
	}
	if (orns.includes('mordent') || arts.includes('mordent')) {
		parts.push(
			wrapAttr(
				`<path d="M ${(centerX - 4 * sc).toFixed(1)} ${(topY - 4 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(-2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(-2 * sc).toFixed(1)} l ${(2 * sc).toFixed(1)} ${(2 * sc).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth08}" />`,
				'mordent',
			),
		);
		topY -= 8 * sc;
	}
	if (orns.includes('turn') || arts.includes('turn')) {
		parts.push(
			wrapAttr(
				`<text x="${centerX.toFixed(1)}" y="${(topY - 2 * sc).toFixed(1)}" text-anchor="middle" font-family="${artFont}" font-size="${(9.5 * sc).toFixed(1)}" font-style="italic"${artBold} fill="${stroke}">~</text>`,
				'turn',
			),
		);
		topY -= 8 * sc;
	}

	return { svg: parts.join(''), topY };
}

/** 為左右小節線加上寬版透明點擊熱區與選取外框標記。 */
function wrapBarlineSvg(
	barSvg: string,
	measureNo: number,
	side: 'left' | 'right',
	x: number,
	top: number,
	bottom: number,
	selected?: EditorSelection | null,
	partIdx = 0,
): string {
	const active = isSelectionActive(selected, { kind: 'barline', partIdx, measureNo, side });
	const hitX = side === 'left' ? x - 1.5 : x - 4;
	const hitRect = `<rect x="${hitX.toFixed(1)}" y="${top.toFixed(1)}" width="5.5" height="${Math.max(8, bottom - top).toFixed(1)}" fill="transparent" />`;
	return wrapSelectable(
		`${hitRect}${barSvg}`,
		`data-select-type="barline" data-measure-no="${measureNo}" data-barline-side="${side}"`,
		active,
	);
}

/** 為曲名、編曲、分部名、段落、速度或頁尾等欄位加上可雙擊改字外框標記。 */
function wrapMetaSvg(
	innerSvg: string,
	partIdx: number,
	field: MetaField,
	selected?: EditorSelection | null,
	measureNo?: number,
): string {
	const active = isSelectionActive(selected, { kind: 'meta', partIdx, field, measureNo });
	const mAttr = measureNo !== undefined ? ` data-measure-no="${measureNo}"` : '';
	return wrapSelectable(innerSvg, `data-select-type="meta" data-meta-field="${field}"${mAttr}`, active);
}

/** 繪製音符上方指法／技巧記號並加上可點選外框標記。 */
function renderTechniquesSvg(
	centerX: number,
	startTopY: number,
	ev: NoteEvent,
	ctx: SelectableNoteCtx,
): { svg: string; topY: number } {
	if (ev.techniques.length === 0) return { svg: '', topY: startTopY };
	const parts: string[] = [];
	let topY = startTopY;
	ev.techniques.forEach((tech, tIdx) => {
		const y = topY - 2;
		const active = isSelectionActive(ctx.selected, {
			kind: 'technique',
			partIdx: ctx.partIdx,
			measureNo: ctx.measureNo,
			voiceIdx: ctx.voiceIdx,
			eventIdx: ctx.evIdx,
			index: tIdx,
		});
		const inner = `<text x="${centerX.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" font-family="'Microsoft JhengHei', sans-serif" font-size="8.5" fill="#333">${escapeXml(tech)}</text>`;
		parts.push(
			wrapSelectable(
				inner,
				`data-select-type="technique" data-measure-no="${ctx.measureNo}" data-voice-idx="${ctx.voiceIdx}" data-event-idx="${ctx.evIdx}" data-index="${tIdx}"`,
				active,
			),
		);
		topY -= 10;
	});
	return { svg: parts.join(''), topY };
}

function renderGraceTokenSvg(
	centerX: number,
	baselineY: number,
	fontSize: number,
	ev: NoteEvent,
	effectiveKey: number,
	part: Part,
	targetMainX: number,
	accStyle: ElementStyle,
): string {
	const graceSize = Number((fontSize * 0.68).toFixed(1));
	const graceY = baselineY - fontSize * 0.48;
	const parts: string[] = [];
	if (ev.type === 'rest' || ev.pitches.length === 0) {
		parts.push(
			`<text x="${centerX.toFixed(1)}" y="${graceY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${graceSize}" font-weight="700" fill="#111">0</text>`,
		);
	} else {
		const pitch = ev.pitches[0]!;
		const digit = pitchToJianpu(pitch, effectiveKey, part.octaveBase, part.octaveShift);
		parts.push(
			`<text x="${centerX.toFixed(1)}" y="${graceY.toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${graceSize}" font-weight="700" fill="#111">${digit.degree}</text>`,
		);
		if (digit.accidental) {
			const graceAccSize = Number((accStyle.size * (8.0 / DEFAULT_ACCIDENTAL_SIZE)).toFixed(1));
			parts.push(
				`<text x="${(centerX - graceSize * 0.36).toFixed(1)}" y="${(graceY - graceSize * 0.24).toFixed(1)}" text-anchor="end" ${styleAttrs(accStyle, graceAccSize)}>${digit.accidental}</text>`,
			);
		}
		const highDots = Math.max(0, digit.octave);
		for (let d = 0; d < highDots; d += 1) {
			parts.push(
				`<circle cx="${centerX.toFixed(1)}" cy="${(graceY - graceSize * 0.85 - d * 2.2).toFixed(1)}" r="0.8" fill="#111" />`,
			);
		}
		const lowDots = Math.max(0, -digit.octave);
		for (let d = 0; d < lowDots; d += 1) {
			parts.push(
				`<circle cx="${centerX.toFixed(1)}" cy="${(graceY + 4.5 + d * 2.2).toFixed(1)}" r="0.8" fill="#111" />`,
			);
		}
	}
	const halfW = graceSize * 0.42;
	for (let lv = 0; lv < 2; lv += 1) {
		const ly = graceY + 1.8 + lv * 2.0;
		parts.push(
			`<line x1="${(centerX - halfW).toFixed(1)}" y1="${ly.toFixed(1)}" x2="${(centerX + halfW).toFixed(1)}" y2="${(ly - 1.2).toFixed(1)}" stroke="#111" stroke-width="0.7" />`,
		);
	}
	const startX = centerX + 1.5;
	const endX = Math.max(startX + 4, targetMainX - 1.5);
	const midX = (startX + endX) / 2;
	parts.push(
		`<path d="M ${startX.toFixed(1)} ${(graceY - graceSize * 0.9).toFixed(1)} Q ${midX.toFixed(1)} ${(graceY - graceSize * 1.35).toFixed(1)} ${endX.toFixed(1)} ${(baselineY - fontSize * 0.85).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.65" />`,
	);
	return parts.join('');
}

function renderBezierSlur(x0: number, y0: number, x1: number, y1: number): string {
	const ay = Math.min(y0, y1) - 2;
	const mx = (x0 + x1) / 2;
	const cy = ay - Math.min(12, Math.max(6, (x1 - x0) * 0.14));
	const d = `M ${x0.toFixed(1)} ${ay.toFixed(1)} Q ${mx.toFixed(1)} ${cy.toFixed(1)} ${x1.toFixed(1)} ${ay.toFixed(1)}`;
	return `<path d="${d}" fill="none" stroke="transparent" stroke-width="9" /><path d="${d}" fill="none" stroke="#111" stroke-width="0.8" />`;
}

function formatFooterOctaveText(part: Part): string {
	const base = `不加點的 1 = ${part.octaveBase}`;
	const shift =
		part.octaveShift !== 0
			? ` · 移八度顯示 ${part.octaveShift > 0 ? `+${part.octaveShift}` : part.octaveShift}`
			: '';
	const fixedSegs = part.jianpuKey
		.filter((s) => s.mode === 'fixed')
		.map((s) => `m.${s.from} 起固定 1=${keySignatureLabel(s.key ?? 0)}`);
	return fixedSegs.length > 0 ? `${base}${shift} · ${fixedSegs.join('、')}` : `${base}${shift}`;
}

/** 整合前置（升降／倚音）、後置（附點）與置中雙向（多段歌詞）剛體計算音符中心與寬度。 */
function computeVoiceTokenLayout(
	voiceToks: Token[],
	tokenX: number,
	availVoiceWidth: number,
	fontSize: number,
	chordSize: number,
	lyricSize: number,
	accidentalSize: number,
): { centers: number[]; widths: number[] } {
	const n = voiceToks.length;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const lyricWordGap = Math.max(2.5, lyricSize * 0.34);

	const baseLeftRods = voiceToks.map((tk) => (tk.kind === 'grace' ? 3.5 * noteScale : 0));
	const rightRods = voiceToks.map((tk) => (tk.hasTrailingDot ? 2.8 * noteScale : 0));
	const bodyWeights = voiceToks.map((tk) =>
		Math.max(1, tk.weight - (tk.leftPadWeight ?? 0) - (tk.rightPadWeight ?? 0) - (tk.lyricPadWeight ?? 0)),
	);
	const totalBodyWeight = bodyWeights.reduce((a, b) => a + b, 0);

	const opticalPads = new Array<number>(n).fill(0);
	let rightBarPad = 0;

	const solvePass = (): { centers: number[]; widths: number[] } => {
		const fixedSum =
			baseLeftRods.reduce((a, b) => a + b, 0) +
			rightRods.reduce((a, b) => a + b, 0) +
			opticalPads.reduce((a, b) => a + b, 0) +
			rightBarPad;
		const maxRods = availVoiceWidth * 0.94;
		const rodScale = fixedSum > maxRods && fixedSum > 0 ? maxRods / fixedSum : 1;
		const bodyUnit = Math.max(0, availVoiceWidth - fixedSum * rodScale) / Math.max(totalBodyWeight, 1);

		const centers: number[] = [];
		const widths: number[] = [];
		let simX = tokenX;
		for (let i = 0; i < n; i += 1) {
			const lPad = (baseLeftRods[i]! + opticalPads[i]!) * rodScale;
			const rPad = rightRods[i]! * rodScale;
			const bW = bodyWeights[i]! * bodyUnit;
			const w = lPad + bW + rPad;
			widths.push(w);
			centers.push(simX + lPad + bW / 2);
			simX += w;
		}
		return { centers, widths };
	};

	// 僅在相鄰字寬確實重疊時依實算字距補齊短缺寬度，寬鬆小節不額外多佔空間
	for (let iter = 0; iter < 5; iter += 1) {
		const { centers } = solvePass();
		let prevNoteCx: number | null = null;
		let prevRightExt = 0;
		let lastLyricHalf = 0;
		let lastLyricCx: number | null = null;
		let accumShift = 0;
		let changed = false;

		for (let i = 0; i < n; i += 1) {
			const tk = voiceToks[i]!;
			let cx: number = centers[i]! + accumShift;

			if (tk.hasAccidental) {
				const leftExt = accidentalLeftExtent(tk.kind, fontSize, accidentalSize);
				const minCx: number =
					prevNoteCx === null
						? tokenX + 0.8 * noteScale + leftExt
						: prevNoteCx + prevRightExt + 1.0 * noteScale + leftExt;
				if (cx < minCx) {
					const delta: number = minCx - cx;
					opticalPads[i] = (opticalPads[i] ?? 0) + delta;
					accumShift += delta;
					cx += delta;
					changed = true;
				}
			}

			const lHalf = tk.lyricHalfWidth ?? 0;
			if (lHalf > 0) {
				const minLyricCx: number =
					lastLyricCx === null ? tokenX + lHalf + 1 : lastLyricCx + lastLyricHalf + lyricWordGap + lHalf;
				if (cx < minLyricCx) {
					const delta: number = minLyricCx - cx;
					opticalPads[i] = (opticalPads[i] ?? 0) + delta;
					accumShift += delta;
					cx += delta;
					changed = true;
				}
				lastLyricCx = cx;
				lastLyricHalf = lHalf;
			}

			prevNoteCx = cx;
			prevRightExt = tokenRightExtent(Boolean(tk.hasTrailingDot), tk.kind, fontSize, chordSize);
		}
		if (lastLyricCx !== null) {
			const overflow = lastLyricCx + lastLyricHalf + 1 - (tokenX + availVoiceWidth);
			if (overflow > 0) {
				rightBarPad += overflow;
				changed = true;
			}
		}
		if (!changed) break;
	}

	return solvePass();
}

/** 依版面設定、兩層偏移向量與外框樣式繪製每行行首或行尾之小節號 SVG 群組（含透明互動熱區）。 */
function renderMeasureNumberSvg(params: {
	layout: ResolvedLayout;
	firstSlot: MeasureSlot | undefined;
	lastSlot: MeasureSlot | undefined;
	leftBarX: number;
	rightBarX: number;
	barTop: number;
	baselineY: number;
	noteSize: number;
	style: ElementStyle;
	partIdx: number;
	selected: EditorSelection | null;
}): string {
	const {
		layout,
		firstSlot,
		lastSlot,
		leftBarX,
		rightBarX,
		barTop,
		baselineY,
		noteSize,
		style,
		partIdx,
		selected,
	} = params;
	const position = layout.measureNoPosition;
	if (position === 'none') return '';
	const slot = position === 'lineStart' ? firstSlot : lastSlot;
	if (!slot) return '';

	const anchorMeasureNo = slot.globalMeasure.no;
	const multiSpan =
		position === 'lineEnd' && slot.partMeasure.multiRest && slot.partMeasure.multiRest > 1
			? slot.partMeasure.multiRest - 1
			: 0;
	const displayNo = anchorMeasureNo + multiSpan;
	const enclosure = layout.measureNoEnclosure;
	const label = enclosure === 'paren' ? `(${displayNo})` : String(displayNo);

	const baseOffset =
		position === 'lineStart' ? layout.measureNoOffset.lineStart : layout.measureNoOffset.lineEnd;
	const anchorOffset = slot.partMeasure.measureNoOffset;
	const defaultY = slot.globalMeasure.volta ? Math.min(barTop - 4, baselineY - noteSize - 18) : barTop - 4;
	const x = (position === 'lineStart' ? leftBarX : rightBarX) + baseOffset.dx + (anchorOffset?.dx ?? 0);
	const y = defaultY + baseOffset.dy + (anchorOffset?.dy ?? 0);

	const textW = estimateTextWidth(label, style.size);
	const padX = Math.max(2.2, style.size * 0.35);
	const padY = Math.max(1.4, style.size * 0.2);
	const boxW = textW + padX * 2;
	const boxH = style.size * 1.15 + padY * 2;
	const boxX = x - boxW / 2;
	const boxY = y - style.size * 0.85 - padY;

	const hitRect = `<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="transparent" />`;
	const textSvg = `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" ${styleAttrs(style)}>${escapeXml(label)}</text>`;
	let borderSvg = '';
	if (enclosure === 'box') {
		const strokeW = Math.max(0.5, style.size * 0.08).toFixed(2);
		borderSvg = `<rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="none" stroke="${svgColor(style.color)}" stroke-width="${strokeW}" />`;
	}
	const inner = `${hitRect}${borderSvg}${textSvg}`;
	const active = isSelectionActive(selected, {
		kind: 'measureNo',
		partIdx,
		measureNo: anchorMeasureNo,
	});
	return wrapSelectable(inner, `data-select-type="measureNo" data-measure-no="${anchorMeasureNo}"`, active);
}

interface SlurTrackerEntry {
	start?: SlurAnchor;
	end?: SlurAnchor;
	partIdx: number;
	rawId: string;
}

interface RenderMeasureSlotContext {
	project: JianpuProject;
	part: Part;
	partIndex: number;
	slot: MeasureSlot;
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	measureX0: number;
	measureWidth: number;
	unit: number;
	lineY: number;
	lineHeight: number;
	baselineY: number;
	barTop: number;
	barBottom: number;
	pageIdx: number;
	lineIdx: number;
	selected: EditorSelection | null;
	invalidMeasures?: Set<number>;
	suppressLyrics?: boolean;
	showSectionVolta?: boolean;
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
	els: string[];
}

function renderMeasureSlotBody(ctx: RenderMeasureSlotContext): void {
	const {
		project,
		part,
		partIndex,
		slot,
		st,
		lyCfg,
		measureX0,
		measureWidth,
		unit,
		lineY,
		lineHeight,
		baselineY,
		barTop,
		barBottom,
		pageIdx,
		lineIdx,
		selected,
		invalidMeasures,
		suppressLyrics = false,
		showSectionVolta = true,
		slurEndpoints,
		pendingTieByPartVoice,
		autoTieSeqRef,
		els,
	} = ctx;

	const fontSize = st.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const chordSize = st.chord.size;
	const lyricSize = st.lyric.size;
	const noteColor = svgColor(st.note.color);
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);
	const dotRadius = Number((1 * noteScale).toFixed(2));
	const augRadius = Number((1.1 * noteScale).toFixed(2));
	const underlineWidth = Number((0.9 * noteScale).toFixed(2));
	const dashLen = Number((3.5 * noteScale).toFixed(1));
	const dashStroke = Number((1.2 * noteScale).toFixed(2));

	const measureNo = slot.globalMeasure.no;
	const effectiveKey = resolveJianpuKey(part, measureNo, slot.globalMeasure.key);
	const hitTop = Math.min(barTop, lineY);
	const hitHeight = Math.max(barBottom - hitTop, lineHeight);
	const isInvalid = Boolean(invalidMeasures?.has(measureNo));
	const rectFillAttr = isInvalid
		? 'fill="rgba(209, 36, 47, 0.08)" stroke="#d1242f" stroke-width="0.9" stroke-dasharray="3 2"'
		: 'fill="transparent"';
	els.push(`<g class="measure-group${isInvalid ? ' measure-invalid' : ''}" data-measure-no="${measureNo}">`);
	const hitRectIdx = els.length;
	els.push(
		`<rect x="${measureX0.toFixed(1)}" y="${hitTop.toFixed(1)}" width="${measureWidth.toFixed(1)}" height="${hitHeight.toFixed(1)}" ${rectFillAttr} />`,
	);

	if (showSectionVolta && slot.globalMeasure.section) {
		const sectionY = Math.min(baselineY - fontSize - 20 * noteScale, lineY + st.section.size + 2);
		els.push(
			wrapMetaSvg(
				`<text x="${(measureX0 + 2).toFixed(1)}" y="${sectionY.toFixed(1)}" ${styleAttrs(st.section)}>${escapeXml(slot.globalMeasure.section)}</text>`,
				partIndex,
				'section',
				selected,
				measureNo,
			),
		);
	}
	if (showSectionVolta && slot.globalMeasure.volta) {
		const vy = baselineY - fontSize - 14;
		els.push(
			`<path d="M ${(measureX0 + 1).toFixed(1)} ${(vy + 6).toFixed(1)} V ${vy.toFixed(1)} H ${(measureX0 + measureWidth - 3).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.7" />`,
		);
		els.push(
			`<text x="${(measureX0 + 4).toFixed(1)}" y="${(vy + 8).toFixed(1)}" font-family="Arial, sans-serif" font-size="8" font-weight="700" fill="#111">${escapeXml(slot.globalMeasure.volta)}.</text>`,
		);
	}

	let tokenOffset = 4 * unit;
	if (slot.midLineRepeatStart) {
		els.push(
			wrapBarlineSvg(
				renderLeftBarline(measureX0 + 1, barTop, barBottom, 'repeatStart'),
				measureNo,
				'left',
				measureX0 + 1,
				barTop,
				barBottom,
				selected,
				partIndex,
			),
		);
		tokenOffset += 8 * unit;
	}
	if (slot.inlineKeyLabel) {
		const kx = measureX0 + tokenOffset;
		const keyText = `<text x="${kx.toFixed(1)}" y="${(baselineY - 1).toFixed(1)}" font-family="Arial, sans-serif" font-size="9.5" font-weight="700" fill="#111">${escapeXml(slot.inlineKeyLabel)}</text>`;
		const canDeleteSeg = measureNo > 1 && part.jianpuKey.some((s) => s.from === measureNo);
		if (canDeleteSeg) {
			const keyActive = isSelectionActive(selected, { kind: 'key', partIdx: partIndex, measureNo });
			els.push(wrapSelectable(keyText, `data-select-type="key" data-measure-no="${measureNo}"`, keyActive));
		} else {
			els.push(keyText);
		}
		tokenOffset += 34 * unit;
	}
	if (slot.inlineTimeChange) {
		const tsX = measureX0 + tokenOffset;
		els.push(
			`<text x="${(tsX + 3.5).toFixed(1)}" y="${(baselineY - 5).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.5" font-weight="700" fill="#111">${slot.globalMeasure.time[0]}</text>`,
		);
		els.push(
			`<line x1="${tsX.toFixed(1)}" y1="${(baselineY - 3.5).toFixed(1)}" x2="${(tsX + 7).toFixed(1)}" y2="${(baselineY - 3.5).toFixed(1)}" stroke="#111" stroke-width="0.6" />`,
		);
		els.push(
			`<text x="${(tsX + 3.5).toFixed(1)}" y="${(baselineY + 4).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="7.5" font-weight="700" fill="#111">${slot.globalMeasure.time[1]}</text>`,
		);
		tokenOffset += 11 * unit;
	}

	const keyScaleAlter = keyAlter(effectiveKey);
	const [tsBeats, tsBeatType] = slot.globalMeasure.time;
	const ticksPerBeat = tsBeatType === 8 && tsBeats % 3 === 0 ? 288 : 192;
	const halfDigit = fontSize * 0.32;
	const availVoiceWidth = Math.max(12, measureWidth - tokenOffset - 4 * unit);
	const eventCenterXByIdx = new Map<number, number>();
	let maxSlotBottomY = baselineY + 8 * noteScale;

	slot.voiceTokens.forEach((voiceToks, voiceIdx) => {
		const rowBaselineY = baselineY + voiceIdx * voiceGap;
		let tokenX = measureX0 + tokenOffset;
		const prevAccByPitch = new Map<string, number>();
		let onsetTicks = 0;
		let tupletOrdinal = 0;
		const placedNotes: PlacedNoteMeta[] = [];
		let voiceBottomY = rowBaselineY + 8 * noteScale;
		const tieKey = `${partIndex}:${voiceIdx}`;

		const { centers: tokenCenters, widths: tokenWidths } = computeVoiceTokenLayout(
			voiceToks,
			tokenX,
			availVoiceWidth,
			fontSize,
			chordSize,
			lyricSize,
			st.accidental.size,
		);

		voiceToks.forEach((token, tkIdx) => {
			const tokenWidth = tokenWidths[tkIdx]!;
			const centerX = tokenCenters[tkIdx]!;
			if (token.kind === 'multi') {
				const barLeftX = tokenX + 4;
				const barRightX = tokenX + tokenWidth - 4;
				els.push(
					`<rect x="${barLeftX.toFixed(1)}" y="${(rowBaselineY - 6).toFixed(1)}" width="${Math.max(4, barRightX - barLeftX).toFixed(1)}" height="4" fill="${noteColor}" />`,
				);
				els.push(
					`<line x1="${barLeftX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barLeftX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
				);
				els.push(
					`<line x1="${barRightX.toFixed(1)}" y1="${(rowBaselineY - 9).toFixed(1)}" x2="${barRightX.toFixed(1)}" y2="${(rowBaselineY + 1).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
				);
				els.push(
					`<text x="${centerX.toFixed(1)}" y="${(rowBaselineY - 10).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="10" font-weight="700" fill="${noteColor}">${token.multiRest}</text>`,
				);
			} else if (token.kind === 'grace' && token.event) {
				if (token.eventIndex !== undefined && (voiceIdx === 0 || !eventCenterXByIdx.has(token.eventIndex))) {
					eventCenterXByIdx.set(token.eventIndex, centerX);
				}
				let nextMainX = centerX + Math.max(8, tokenWidth);
				for (let j = tkIdx + 1; j < voiceToks.length; j += 1) {
					if (voiceToks[j]?.kind === 'note') {
						nextMainX = tokenCenters[j]!;
						break;
					}
				}
				const graceSvg = renderGraceTokenSvg(
					centerX,
					rowBaselineY,
					fontSize,
					token.event,
					effectiveKey,
					part,
					nextMainX,
					st.accidental,
				);
				if (token.eventIndex !== undefined) {
					const graceActive = isSelectionActive(selected, {
						kind: 'pitch',
						partIdx: partIndex,
						measureNo,
						voiceIdx,
						eventIdx: token.eventIndex,
						pitchIdx: 0,
					});
					els.push(
						wrapSelectable(
							graceSvg,
							`data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${voiceIdx}" data-event-idx="${token.eventIndex}" data-pitch-idx="0"`,
							graceActive,
						),
					);
				} else {
					els.push(graceSvg);
				}
			} else if (token.kind === 'rest0') {
				const rest0Text = `<text x="${centerX.toFixed(1)}" y="${rowBaselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.note)}>0</text>`;
				if (token.eventIndex !== undefined) {
					if (voiceIdx === 0 && !eventCenterXByIdx.has(token.eventIndex)) {
						eventCenterXByIdx.set(token.eventIndex, centerX);
					}
					const restActive = isSelectionActive(selected, {
						kind: 'pitch',
						partIdx: partIndex,
						measureNo,
						voiceIdx,
						eventIdx: token.eventIndex,
						pitchIdx: 0,
					});
					els.push(
						wrapSelectable(
							rest0Text,
							`data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${voiceIdx}" data-event-idx="${token.eventIndex}" data-pitch-idx="0"`,
							restActive,
						),
					);
				} else {
					els.push(rest0Text);
				}
			} else if (token.kind === 'dash') {
				const dashY = rowBaselineY - fontSize * 0.35;
				const dashLine = `<line x1="${(centerX - dashLen).toFixed(1)}" y1="${dashY.toFixed(1)}" x2="${(centerX + dashLen).toFixed(1)}" y2="${dashY.toFixed(1)}" stroke="${noteColor}" stroke-width="${dashStroke}" />`;
				if (token.eventIndex !== undefined) {
					const dashActive = isSelectionActive(selected, {
						kind: 'pitch',
						partIdx: partIndex,
						measureNo,
						voiceIdx,
						eventIdx: token.eventIndex,
						pitchIdx: 0,
					});
					els.push(
						wrapSelectable(
							dashLine,
							`data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${voiceIdx}" data-event-idx="${token.eventIndex}" data-pitch-idx="0"`,
							dashActive,
						),
					);
				} else {
					els.push(dashLine);
				}
			} else if (token.event) {
				const ev = token.event;
				const evIdx = token.eventIndex ?? 0;
				if (voiceIdx === 0 || !eventCenterXByIdx.has(evIdx)) eventCenterXByIdx.set(evIdx, centerX);
				const underlineLevels = UNDERLINE_MAP[ev.duration];
				const beatIndex = Math.floor(onsetTicks / ticksPerBeat);
				let tupletKey: string | null = null;
				if (ev.tuplet) {
					tupletKey = ev.tuplet.id || `auto-${Math.floor(tupletOrdinal / ev.tuplet.actual)}`;
					tupletOrdinal += 1;
				}
				onsetTicks += eventDurationTicks(ev);

				let topY = rowBaselineY - fontSize * 0.9;
				let bottomLowDots = 0;

				if (ev.type === 'rest') {
					const restActive = isSelectionActive(selected, {
						kind: 'pitch',
						partIdx: partIndex,
						measureNo,
						voiceIdx,
						eventIdx: evIdx,
						pitchIdx: 0,
					});
					els.push(
						wrapSelectable(
							`<text x="${centerX.toFixed(1)}" y="${rowBaselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.note)}>0</text>`,
							`data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${voiceIdx}" data-event-idx="${evIdx}" data-pitch-idx="0"`,
							restActive,
						),
					);
				} else {
					let curNoteY = rowBaselineY;
					let prevHighDots = 0;

					const resolved = resolveEventDigits(
						ev,
						effectiveKey,
						part.octaveBase,
						part.octaveShift,
						keyScaleAlter,
						prevAccByPitch,
					);
					resolved.forEach(({ digit, accidentalText }, idx) => {
						const toneStyle = idx === 0 ? st.note : st.chord;
						const toneSize = toneStyle.size;
						const toneColor = svgColor(toneStyle.color);

						if (idx > 0) {
							const extraGap = prevHighDots > 0 ? prevHighDots * 3.0 * noteScale + 1.5 : 0;
							curNoteY -= toneSize * 1.08 + extraGap;
						}

						const pitchParts: string[] = [];
						pitchParts.push(
							`<text x="${centerX.toFixed(1)}" y="${curNoteY.toFixed(1)}" text-anchor="middle" ${styleAttrs(toneStyle)}>${digit.degree}</text>`,
						);
						if (accidentalText) {
							const accSize =
								idx === 0
									? st.accidental.size
									: Number((st.accidental.size * (toneSize / fontSize)).toFixed(1));
							pitchParts.push(
								`<text x="${(centerX - toneSize * 0.36).toFixed(1)}" y="${(curNoteY - toneSize * 0.24).toFixed(1)}" text-anchor="end" ${styleAttrs(st.accidental, accSize)}>${accidentalText}</text>`,
							);
						}
						const highDots = Math.max(0, digit.octave);
						for (let d = 0; d < highDots; d += 1) {
							pitchParts.push(
								`<circle cx="${centerX.toFixed(1)}" cy="${(curNoteY - toneSize * 0.88 - d * 2.8 * noteScale).toFixed(1)}" r="${dotRadius}" fill="${toneColor}" />`,
							);
						}
						const pitchActive = isSelectionActive(selected, {
							kind: 'pitch',
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							eventIdx: evIdx,
							pitchIdx: idx,
						});
						els.push(
							wrapSelectable(
								pitchParts.join(''),
								`data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${voiceIdx}" data-event-idx="${evIdx}" data-pitch-idx="${idx}"`,
								pitchActive,
							),
						);
						topY = curNoteY - toneSize * 0.88 - highDots * 2.8 * noteScale;
						prevHighDots = highDots;
						if (digit.octave < 0 && idx === 0) bottomLowDots = -digit.octave;
					});

					for (let d = 0; d < bottomLowDots; d += 1) {
						const dotY =
							rowBaselineY + 2.5 * noteScale + underlineLevels * 2.6 * noteScale + d * 2.8 * noteScale;
						els.push(
							`<circle cx="${centerX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="${dotRadius}" fill="${noteColor}" />`,
						);
						voiceBottomY = Math.max(voiceBottomY, dotY + 2 * noteScale);
					}
				}

				if (ev.dots > 0 && ev.duration !== '1' && ev.duration !== '2') {
					els.push(
						`<circle cx="${(centerX + fontSize * 0.45).toFixed(1)}" cy="${(rowBaselineY - fontSize * 0.32).toFixed(1)}" r="${augRadius}" fill="${noteColor}" />`,
					);
				}

				const noteCtx: SelectableNoteCtx = {
					partIdx: partIndex,
					measureNo,
					voiceIdx,
					evIdx,
					selected,
				};
				const artRes = renderArticulationsAndTremolo(centerX, topY, ev, st.articulation, noteCtx);
				if (artRes.svg) els.push(artRes.svg);
				topY = artRes.topY;

				const techRes = renderTechniquesSvg(centerX, topY, ev, noteCtx);
				if (techRes.svg) els.push(techRes.svg);
				topY = techRes.topY;

				const pendingKey = pendingTieByPartVoice.get(tieKey);
				if (pendingKey && ev.type !== 'rest') {
					const entry = slurEndpoints.get(pendingKey);
					if (entry) {
						entry.end = { pageIdx, lineIdx, x: centerX, y: topY, measureNo, voiceIdx, eventIdx: evIdx };
					}
					pendingTieByPartVoice.delete(tieKey);
				}
				if (ev.tieStart && ev.type !== 'rest') {
					autoTieSeqRef.val += 1;
					const rawId = `__tie_${autoTieSeqRef.val}`;
					const scopedKey = `${partIndex}:${rawId}`;
					slurEndpoints.set(scopedKey, {
						partIdx: partIndex,
						rawId,
						start: { pageIdx, lineIdx, x: centerX, y: topY, measureNo, voiceIdx, eventIdx: evIdx },
					});
					pendingTieByPartVoice.set(tieKey, scopedKey);
				}

				for (const sid of ev.slurStart) {
					const scopedKey = `${partIndex}:${sid}`;
					const entry = slurEndpoints.get(scopedKey) ?? { partIdx: partIndex, rawId: sid };
					entry.start = {
						pageIdx,
						lineIdx,
						x: centerX,
						y: topY - 2,
						measureNo,
						voiceIdx,
						eventIdx: evIdx,
					};
					slurEndpoints.set(scopedKey, entry);
				}
				for (const sid of ev.slurEnd) {
					const scopedKey = `${partIndex}:${sid}`;
					const entry = slurEndpoints.get(scopedKey) ?? { partIdx: partIndex, rawId: sid };
					entry.end = {
						pageIdx,
						lineIdx,
						x: centerX,
						y: topY - 2,
						measureNo,
						voiceIdx,
						eventIdx: evIdx,
					};
					slurEndpoints.set(scopedKey, entry);
				}

				placedNotes.push({
					centerX,
					underlineLevels,
					beatIndex,
					isTuplet: Boolean(ev.tuplet),
					tupletKey,
					beam: ev.beam,
				});
			}
			tokenX += tokenWidth;
		});

		const maxUnderlineLevels = Math.max(0, ...placedNotes.map((p) => p.underlineLevels));
		for (let lv = 0; lv < maxUnderlineLevels; lv += 1) {
			const uy = rowBaselineY + 2.5 * noteScale + lv * 2.6 * noteScale;
			voiceBottomY = Math.max(voiceBottomY, uy + 2 * noteScale);
			let idx = 0;
			while (idx < placedNotes.length) {
				const start = placedNotes[idx]!;
				if (start.underlineLevels <= lv) {
					idx += 1;
					continue;
				}
				let endIdx = idx;
				while (endIdx + 1 < placedNotes.length) {
					const curItem = placedNotes[endIdx]!;
					const nextItem = placedNotes[endIdx + 1]!;
					if (nextItem.underlineLevels <= lv || !sameUnderlineGroup(curItem, nextItem)) {
						break;
					}
					endIdx += 1;
				}
				const end = placedNotes[endIdx]!;
				els.push(
					`<line x1="${(start.centerX - halfDigit).toFixed(1)}" y1="${uy.toFixed(1)}" x2="${(end.centerX + halfDigit).toFixed(1)}" y2="${uy.toFixed(1)}" stroke="${noteColor}" stroke-width="${underlineWidth}" />`,
				);
				idx = endIdx + 1;
			}
		}

		let tupletIdx = 0;
		while (tupletIdx < placedNotes.length) {
			const first = placedNotes[tupletIdx]!;
			if (!first.isTuplet || !first.tupletKey) {
				tupletIdx += 1;
				continue;
			}
			let endIdx = tupletIdx;
			while (endIdx + 1 < placedNotes.length && placedNotes[endIdx + 1]!.tupletKey === first.tupletKey) {
				endIdx += 1;
			}
			const last = placedNotes[endIdx]!;
			const tx0 = first.centerX - halfDigit;
			const tx1 = last.centerX + halfDigit;
			const ty = voiceBottomY + 4;
			const midX = (tx0 + tx1) / 2;
			els.push(
				`<path d="M ${tx0.toFixed(1)} ${(ty - 3).toFixed(1)} V ${ty.toFixed(1)} H ${(midX - 5).toFixed(1)} M ${(midX + 5).toFixed(1)} ${ty.toFixed(1)} H ${tx1.toFixed(1)} V ${(ty - 3).toFixed(1)}" fill="none" stroke="${noteColor}" stroke-width="0.7" />`,
			);
			els.push(
				`<text x="${midX.toFixed(1)}" y="${(ty + 2.5).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="8.5" font-style="italic" font-weight="700" fill="${noteColor}">3</text>`,
			);
			voiceBottomY = ty + 5;
			tupletIdx = endIdx + 1;
		}

		maxSlotBottomY = Math.max(maxSlotBottomY, voiceBottomY);
	});

	let bottomTextY = maxSlotBottomY + 10;
	if (slot.partMeasure.dynamics.length > 0) {
		let rowDynMax = st.dynamics.size;
		slot.partMeasure.dynamics.forEach((dyn, dIdx) => {
			const dx = eventCenterXByIdx.get(dyn.at) ?? measureX0 + 8;
			if (typeof dyn.size === 'number' && Number.isFinite(dyn.size) && dyn.size > rowDynMax) {
				rowDynMax = dyn.size;
			}
			const active = isSelectionActive(selected, {
				kind: 'text',
				partIdx: partIndex,
				measureNo,
				source: 'dynamics',
				index: dIdx,
			});
			els.push(
				wrapSelectable(
					`<text x="${dx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.dynamics, dyn.size)}>${escapeXml(dyn.text)}</text>`,
					`data-select-type="text" data-measure-no="${measureNo}" data-text-source="dynamics" data-index="${dIdx}"`,
					active,
				),
			);
		});
		bottomTextY += stylesLineAdvance(rowDynMax);
	}
	if (slot.partMeasure.texts.length > 0) {
		let rowTextMax = st.expression.size;
		slot.partMeasure.texts.forEach((txt, tIdx) => {
			const tx = eventCenterXByIdx.get(txt.at) ?? measureX0 + 8;
			if (typeof txt.size === 'number' && Number.isFinite(txt.size) && txt.size > rowTextMax) {
				rowTextMax = txt.size;
			}
			const active = isSelectionActive(selected, {
				kind: 'text',
				partIdx: partIndex,
				measureNo,
				source: 'measureText',
				index: tIdx,
			});
			els.push(
				wrapSelectable(
					`<text x="${tx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" ${styleAttrs(st.expression, txt.size)}>${escapeXml(txt.text)}</text>`,
					`data-select-type="text" data-measure-no="${measureNo}" data-text-source="measureText" data-index="${tIdx}"`,
					active,
				),
			);
		});
		bottomTextY += stylesLineAdvance(rowTextMax);
	}

	(project.texts ?? []).forEach((it, itIdx) => {
		if (it.anchor !== 'measure' || it.measure !== measureNo) return;
		if (it.part && it.part !== part.id) return;
		const ix = (eventCenterXByIdx.get(it.at ?? 0) ?? measureX0 + 8) + (it.dx ?? 0);
		const iy = baselineY + (it.dy ?? -16);
		const active = isSelectionActive(selected, {
			kind: 'text',
			partIdx: partIndex,
			measureNo,
			source: 'inserted',
			index: itIdx,
		});
		els.push(
			wrapSelectable(
				`<text x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`,
				`data-select-type="text" data-measure-no="${measureNo}" data-text-source="inserted" data-index="${itIdx}"`,
				active,
			),
		);
	});

	if (!suppressLyrics) {
		const lyricEvents = slot.partMeasure.voices[0]?.events ?? [];
		lyricEvents.forEach((ev, evIdx) => {
			if (ev.lyrics.length === 0) return;
			const baseLx = eventCenterXByIdx.get(evIdx);
			if (baseLx === undefined) return;
			for (const ly of ev.lyrics) {
				const verseOff = lyCfg.lyricOffsets[String(ly.verse)];
				const anchorDx = ly.offset && Number.isFinite(ly.offset.dx) ? ly.offset.dx : 0;
				const anchorDy = ly.offset && Number.isFinite(ly.offset.dy) ? ly.offset.dy : 0;
				const lx = baseLx + (verseOff?.dx ?? 0) + anchorDx;
				const lyY =
					bottomTextY + (ly.verse - 1) * (lyricSize + lyCfg.lyricSpacing) + (verseOff?.dy ?? 0) + anchorDy;
				const displayText = formatLyricDisplayText(ly);
				const lyW = Math.max(8, estimateTextWidth(displayText, lyricSize) + 4);
				const lyH = lyricSize + 4;
				const hitRect = `<rect x="${(lx - lyW / 2).toFixed(1)}" y="${(lyY - lyricSize * 0.9 - 1).toFixed(1)}" width="${lyW.toFixed(1)}" height="${lyH.toFixed(1)}" fill="transparent" />`;
				const lyActive = isSelectionActive(selected, {
					kind: 'lyric',
					partIdx: partIndex,
					measureNo,
					voiceIdx: 0,
					eventIdx: evIdx,
					verse: ly.verse,
				});
				els.push(
					wrapSelectable(
						`${hitRect}<text x="${lx.toFixed(1)}" y="${lyY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.lyric)}>${escapeXml(displayText)}</text>`,
						`data-select-type="lyric" data-measure-no="${measureNo}" data-voice-idx="0" data-event-idx="${evIdx}" data-verse="${ly.verse}"`,
						lyActive,
					),
				);
			}
		});
	}

	const rightBarX = measureX0 + measureWidth;
	els.push(
		wrapBarlineSvg(
			renderRightBarline(rightBarX, barTop, barBottom, slot.globalMeasure.barRight),
			measureNo,
			'right',
			rightBarX,
			barTop,
			barBottom,
			selected,
			partIndex,
		),
	);
	const at0X = eventCenterXByIdx.get(0) ?? measureX0 + 8;
	els[hitRectIdx] =
		`<rect x="${measureX0.toFixed(1)}" y="${hitTop.toFixed(1)}" width="${measureWidth.toFixed(1)}" height="${hitHeight.toFixed(1)}" data-at0-x="${at0X.toFixed(1)}" data-baseline-y="${baselineY.toFixed(1)}" ${rectFillAttr} />`;
	els.push('</g>');
}

function flushSlurEndpoints(
	slurEndpoints: Map<string, SlurTrackerEntry>,
	pageElements: string[][],
	staffStartX: number,
	staffEndX: number,
	selected: EditorSelection | null,
): void {
	for (const entry of slurEndpoints.values()) {
		const { start, end, partIdx, rawId } = entry;
		if (!start && !end) continue;
		const isTie = rawId.startsWith('__tie_');
		const anchor = start ?? end!;
		const selAttrs = isTie
			? `data-part-idx="${partIdx}" data-select-type="tie" data-measure-no="${anchor.measureNo}" data-voice-idx="${anchor.voiceIdx}" data-event-idx="${anchor.eventIdx}"`
			: `data-part-idx="${partIdx}" data-select-type="slur" data-slur-id="${escapeXml(rawId)}"`;
		const active = isTie
			? isSelectionActive(selected, {
					kind: 'tie',
					partIdx,
					measureNo: anchor.measureNo,
					voiceIdx: anchor.voiceIdx,
					eventIdx: anchor.eventIdx,
				})
			: isSelectionActive(selected, { kind: 'slur', partIdx, slurId: rawId });

		const pushArc = (pageIdx: number, x0: number, y0: number, x1: number, y1: number): void => {
			pageElements[pageIdx]!.push(wrapSelectable(renderBezierSlur(x0, y0, x1, y1), selAttrs, active));
		};
		if (start && end && start.pageIdx === end.pageIdx && start.lineIdx === end.lineIdx) {
			pushArc(start.pageIdx, start.x, start.y, end.x, end.y);
			continue;
		}
		if (start) pushArc(start.pageIdx, start.x, start.y, staffEndX + 2, start.y);
		if (end) pushArc(end.pageIdx, staffStartX - 4, end.y, end.x, end.y);
	}
}

function renderPageHeader(params: {
	els: string[];
	pageNo: number;
	project: JianpuProject;
	partLabel: string;
	partIndexForMeta: number;
	firstMeasure: GlobalMeasure | undefined;
	lastMeasureNo: number;
	keyForInfo: number;
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	pageWidth: number;
	selected: EditorSelection | null;
}): void {
	const {
		els,
		pageNo,
		project,
		partLabel,
		partIndexForMeta,
		firstMeasure,
		lastMeasureNo,
		keyForInfo,
		st,
		lyCfg,
		pageWidth,
		selected,
	} = params;
	if (!lyCfg.showHeader) return;
	const marginLeft = lyCfg.margins.left;
	const marginRight = lyCfg.margins.right;
	const marginTop = lyCfg.margins.top;
	const hasSubtitle = Boolean(project.meta.subtitle?.trim());
	const subtitleExtraY = hasSubtitle ? Math.max(12, st.subtitle.size + 4) : 0;
	const titleText = formatSpacedTitle(project.meta.title);

	if (pageNo === 1) {
		const hdrY = marginTop + 14;
		els.push(
			wrapMetaSvg(
				`<text x="${marginLeft}" y="${hdrY}" ${styleAttrs(st.partName)}>${escapeXml(partLabel)}</text>`,
				partIndexForMeta,
				'partName',
				selected,
			),
		);
		els.push(
			wrapMetaSvg(
				`<text x="${pageWidth / 2}" y="${hdrY}" text-anchor="middle" ${styleAttrs(st.title)}>${escapeXml(titleText)}</text>`,
				partIndexForMeta,
				'title',
				selected,
			),
		);
		if (hasSubtitle) {
			els.push(
				wrapMetaSvg(
					`<text x="${pageWidth / 2}" y="${hdrY + subtitleExtraY}" text-anchor="middle" ${styleAttrs(st.subtitle)}>${escapeXml(project.meta.subtitle!.trim())}</text>`,
					partIndexForMeta,
					'subtitle',
					selected,
				),
			);
		}
		if (project.meta.composer) {
			els.push(
				wrapMetaSvg(
					`<text x="${pageWidth - marginRight}" y="${hdrY}" text-anchor="end" ${styleAttrs(st.composer)}>${escapeXml(project.meta.composer)}</text>`,
					partIndexForMeta,
					'composer',
					selected,
				),
			);
		}
		const ruleY = hdrY + 10 + subtitleExtraY;
		els.push(
			`<line x1="${marginLeft}" y1="${ruleY}" x2="${pageWidth - marginRight}" y2="${ruleY}" stroke="#666" stroke-width="0.7" />`,
		);
	} else {
		const hdrY = marginTop + 6;
		const compactTitleBold = st.title.bold ? ' font-weight="700"' : '';
		const compactTitleItalic = st.title.italic ? ' font-style="italic"' : '';
		const compactPartBold = st.partName.bold ? ' font-weight="700"' : '';
		const compactPartItalic = st.partName.italic ? ' font-style="italic"' : '';
		els.push(
			wrapMetaSvg(
				`<text x="${marginLeft}" y="${hdrY}" font-family="${escapeXml(st.title.font)}" font-size="12"${compactTitleItalic}${compactTitleBold} fill="${svgColor(st.title.color)}">${escapeXml(titleText)}  <tspan font-family="${escapeXml(st.partName.font)}" font-size="9.5"${compactPartItalic}${compactPartBold} fill="${svgColor(st.partName.color)}">${escapeXml(partLabel)}</tspan></text>`,
				partIndexForMeta,
				'title',
				selected,
			),
		);
		els.push(
			`<line x1="${marginLeft}" y1="${hdrY + 8}" x2="${pageWidth - marginRight}" y2="${hdrY + 8}" stroke="#666" stroke-width="0.7" />`,
		);
	}

	if (firstMeasure) {
		const curTs = `${firstMeasure.time[0]}/${firstMeasure.time[1]}`;
		const infoPrefix = `1 = ${keySignatureLabel(keyForInfo)}\u3000${curTs}`;
		const infoY = pageNo === 1 ? marginTop + 42 + subtitleExtraY : marginTop + 30;
		els.push(`<text x="${marginLeft}" y="${infoY}" ${styleAttrs(st.info)}>${escapeXml(infoPrefix)}</text>`);
		if (firstMeasure.tempo) {
			const prefixWidth = estimateTextWidth(infoPrefix, st.info.size) + st.info.size * 0.8;
			els.push(
				wrapMetaSvg(
					`<text x="${(marginLeft + prefixWidth).toFixed(1)}" y="${infoY}" ${styleAttrs(st.info)}>♩ = ${firstMeasure.tempo.bpm}</text>`,
					partIndexForMeta,
					'tempo',
					selected,
					firstMeasure.no,
				),
			);
		}
		els.push(
			`<text x="${pageWidth - marginRight}" y="${infoY}" text-anchor="end" font-family="Arial, sans-serif" font-size="8.5" fill="#666">mm. ${firstMeasure.no} – ${lastMeasureNo}</text>`,
		);
	}
}

function renderPageTextsAndFooter(params: {
	els: string[];
	project: JianpuProject;
	partIndexForMeta: number;
	footerLabel: string;
	pageNo: number;
	totalPages: number;
	pageWidth: number;
	pageHeight: number;
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	selected: EditorSelection | null;
	includePartAttr?: boolean;
}): void {
	const {
		els,
		project,
		partIndexForMeta,
		footerLabel,
		pageNo,
		totalPages,
		pageWidth,
		pageHeight,
		st,
		lyCfg,
		selected,
		includePartAttr = false,
	} = params;
	const marginLeft = lyCfg.margins.left;
	const marginRight = lyCfg.margins.right;
	const marginBottom = lyCfg.margins.bottom;
	const partAttr = includePartAttr ? `data-part-idx="${partIndexForMeta}" ` : '';

	(project.texts ?? []).forEach((it, itIdx) => {
		if (it.anchor !== 'page' || (it.page ?? 1) !== pageNo) return;
		const px = (it.x ?? DEFAULT_PAGE_TEXT_X) * pageWidth;
		const py = (it.y ?? DEFAULT_PAGE_TEXT_Y) * pageHeight;
		const active = isSelectionActive(selected, {
			kind: 'text',
			partIdx: partIndexForMeta,
			measureNo: 0,
			source: 'inserted',
			index: itIdx,
		});
		els.push(
			wrapSelectable(
				`<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`,
				`${partAttr}data-select-type="text" data-measure-no="0" data-text-source="inserted" data-index="${itIdx}"`,
				active,
			),
		);
	});

	if (lyCfg.showFooter) {
		const footerY = pageHeight - Math.max(10, Math.min(marginBottom - 6, 24));
		els.push(
			wrapMetaSvg(
				`<text x="${marginLeft}" y="${footerY}" ${styleAttrs(st.footer)}>${escapeXml(footerLabel)}</text>`,
				partIndexForMeta,
				'footerNote',
				selected,
			),
		);
		els.push(
			`<text x="${pageWidth - marginRight}" y="${footerY}" text-anchor="end" ${styleAttrs(st.footer)}>${pageNo} / ${totalPages}</text>`,
		);
	}
}

export function renderPartPagesSvg(
	project: JianpuProject,
	partIndex = 0,
	options?: RenderSvgOptions,
): string[] {
	const part = project.parts[partIndex];
	if (!part) return [];
	const selected = options?.selected ?? null;
	const invalidMeasures = options?.invalidMeasures;

	const st = resolveStyles(project.styles);
	const lyCfg = resolveLayout(project.layout);
	const { width: pageWidth, height: pageHeight } = resolvePaperDimensions(lyCfg.paper, lyCfg.orientation);
	const marginLeft = lyCfg.margins.left;
	const marginRight = lyCfg.margins.right;
	const marginTop = lyCfg.margins.top;
	const marginBottom = lyCfg.margins.bottom;
	const fontSize = st.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const chordSize = st.chord.size;
	const lyricSize = st.lyric.size;
	const staffStartX = marginLeft + 18;
	const staffEndX = pageWidth - marginRight;
	const usableWidth = Math.max(80, staffEndX - staffStartX);

	const slots = buildVisibleSlots(project.global.measures, part, lyricSize, fontSize, st.accidental.size);
	const allLines = buildLines(slots, usableWidth, st, lyCfg);

	const hasSubtitle = Boolean(project.meta.subtitle?.trim());
	const subtitleExtraY = hasSubtitle ? Math.max(12, st.subtitle.size + 4) : 0;
	const pageTopBodyY = (pgNo: number): number => {
		if (!lyCfg.showHeader) return marginTop + 12;
		return pgNo === 1 ? marginTop + 64 + subtitleExtraY : marginTop + 48;
	};

	const pagesLines: LineLayout[][] = [];
	let curPage: LineLayout[] = [];
	let cursorY = pageTopBodyY(1);
	const footerReserve = lyCfg.showFooter ? Math.max(24, marginBottom) : Math.max(12, marginBottom - 16);
	for (const line of allLines) {
		const firstSlotHasPageBreak = line.slots[0]?.partMeasure.pageBreak === true;
		if (
			curPage.length > 0 &&
			(firstSlotHasPageBreak || cursorY + line.lineHeight > pageHeight - footerReserve)
		) {
			pagesLines.push(curPage);
			curPage = [];
			cursorY = pageTopBodyY(pagesLines.length + 1);
		}
		curPage.push(line);
		cursorY += line.lineHeight;
	}
	if (curPage.length > 0 || pagesLines.length === 0) pagesLines.push(curPage);

	const totalPages = pagesLines.length;
	const pageElements: string[][] = pagesLines.map(() => []);
	const slurEndpoints = new Map<string, SlurTrackerEntry>();
	const pendingTieByPartVoice = new Map<string, string>();
	const autoTieSeqRef = { val: 0 };

	pagesLines.forEach((lines, pageIdx) => {
		const els = pageElements[pageIdx]!;
		const pageNo = pageIdx + 1;
		const firstSlot = lines[0]?.slots[0];
		const lastLine = lines[lines.length - 1];
		const lastSlot = lastLine?.slots[lastLine.slots.length - 1];
		const restSpan =
			lastSlot?.partMeasure.multiRest && lastSlot.partMeasure.multiRest > 1
				? lastSlot.partMeasure.multiRest - 1
				: 0;
		const lastEndNo = (lastSlot?.globalMeasure.no ?? 1) + restSpan;
		const keyForInfo = firstSlot
			? resolveJianpuKey(part, firstSlot.globalMeasure.no, firstSlot.globalMeasure.key)
			: 0;

		renderPageHeader({
			els,
			pageNo,
			project,
			partLabel: `${part.name}簡譜`,
			partIndexForMeta: partIndex,
			firstMeasure: firstSlot?.globalMeasure,
			lastMeasureNo: lastEndNo,
			keyForInfo,
			st,
			lyCfg,
			pageWidth,
			selected,
		});

		let lineY = pageTopBodyY(pageNo);
		const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);
		lines.forEach((line, lineIdx) => {
			const baselineY = lineY + line.topSpace;
			const barTop = baselineY - fontSize - 2;
			const barBottom = baselineY + (line.maxVoices - 1) * voiceGap + 8 * noteScale;
			const totalWeight = line.slots.reduce((acc, slot) => acc + slot.weight, 0);
			const unit = usableWidth / Math.max(totalWeight, 1);

			const firstMeasureNo = line.slots[0]?.globalMeasure.no ?? 1;
			const firstBarLeft = line.slots[0]?.globalMeasure.barLeft ?? 'normal';
			els.push(
				wrapBarlineSvg(
					renderLeftBarline(staffStartX - 4, barTop, barBottom, firstBarLeft),
					firstMeasureNo,
					'left',
					staffStartX - 4,
					barTop,
					barBottom,
					selected,
					partIndex,
				),
			);

			let cursorX = staffStartX;
			for (const slot of line.slots) {
				const measureWidth = slot.weight * unit;
				renderMeasureSlotBody({
					project,
					part,
					partIndex,
					slot,
					st,
					lyCfg,
					measureX0: cursorX,
					measureWidth,
					unit,
					lineY,
					lineHeight: line.lineHeight,
					baselineY,
					barTop,
					barBottom,
					pageIdx,
					lineIdx,
					selected,
					invalidMeasures,
					slurEndpoints,
					pendingTieByPartVoice,
					autoTieSeqRef,
					els,
				});
				cursorX += measureWidth;
			}

			const measureNoSvg = renderMeasureNumberSvg({
				layout: lyCfg,
				firstSlot: line.slots[0],
				lastSlot: line.slots[line.slots.length - 1],
				leftBarX: staffStartX - 4,
				rightBarX: cursorX,
				barTop,
				baselineY,
				noteSize: fontSize,
				style: st.measureNo,
				partIdx: partIndex,
				selected,
			});
			if (measureNoSvg) els.push(measureNoSvg);

			lineY += line.lineHeight;
		});

		renderPageTextsAndFooter({
			els,
			project,
			partIndexForMeta: partIndex,
			footerLabel: project.meta.footerNote?.trim() || formatFooterOctaveText(part),
			pageNo,
			totalPages,
			pageWidth,
			pageHeight,
			st,
			lyCfg,
			selected,
		});
	});

	flushSlurEndpoints(slurEndpoints, pageElements, staffStartX, staffEndX, selected);

	return pageElements.map(
		(els) =>
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageWidth} ${pageHeight}" width="${pageWidth}" height="${pageHeight}" style="background:#fff">${els.join('')}</svg>`,
	);
}

/**
 * 渲染多分部上下並排對齊之簡譜總譜 SVG 頁面：
 * 依全曲小節骨架同步各行小節寬度與折行、自動展開各分部數小節休止為逐小節休止，
 * 套用紙張尺寸與個別分部歌詞顯示開關，並於每個元素標記 `data-part-idx` 供直接編輯。
 */
export function renderScorePagesSvg(project: JianpuProject, options?: RenderScoreOptions): string[] {
	const activeParts = project.parts
		.map((part, partIndex) => ({ part, partIndex }))
		.filter(({ part }) => part.showInScore !== false);
	if (activeParts.length === 0 || project.global.measures.length === 0) return [];

	const selected = options?.selected ?? null;
	const invalidMeasuresByPart = options?.invalidMeasuresByPart;

	const st = resolveStyles(project.styles);
	const lyCfg = resolveLayout(project.layout);
	const { width: pageWidth, height: pageHeight } = resolvePaperDimensions(lyCfg.paper, lyCfg.orientation);
	const marginLeft = lyCfg.margins.left;
	const marginRight = lyCfg.margins.right;
	const marginTop = lyCfg.margins.top;
	const marginBottom = lyCfg.margins.bottom;
	const fontSize = st.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const chordSize = st.chord.size;
	const lyricSize = st.lyric.size;

	const labelSize = Math.min(st.partName.size, 10);
	const maxLabelW = activeParts.reduce(
		(mx, { part }) => Math.max(mx, estimateTextWidth(part.name, labelSize)),
		0,
	);
	const partLabelColumnW = Math.min(72, Math.max(36, Math.ceil(maxLabelW + 10)));
	const staffStartX = marginLeft + partLabelColumnW;
	const staffEndX = pageWidth - marginRight;
	const usableWidth = Math.max(80, staffEndX - staffStartX);

	const expandedByPart = activeParts.map(({ part, partIndex }) => ({
		part,
		partIndex,
		suppressLyrics: part.showLyricsInScore === false,
		slots: buildExpandedScoreSlots(project.global.measures, part, lyricSize, fontSize, st.accidental.size),
	}));

	const measureCount = project.global.measures.length;
	const syncMeasureMetrics = Array.from({ length: measureCount }, (_, mIdx) => {
		let maxWeight = 16;
		let maxRhythm = 16;
		let maxLyric = 0;
		let hasPageBreak = false;
		let hasManualTrue = false;
		let allManualFalse = true;
		let hasSysBreak = false;
		for (const row of expandedByPart) {
			const s = row.slots[mIdx]!;
			if (s.weight > maxWeight) maxWeight = s.weight;
			if (s.rhythmWeight > maxRhythm) maxRhythm = s.rhythmWeight;
			if (s.lyricWeight > maxLyric) maxLyric = s.lyricWeight;
			if (s.partMeasure.pageBreak) hasPageBreak = true;
			if (s.partMeasure.manualBreak === true) hasManualTrue = true;
			if (s.partMeasure.manualBreak !== false) allManualFalse = false;
			if (s.partMeasure.sysBreak) hasSysBreak = true;
		}
		return {
			mIdx,
			weight: maxWeight,
			rhythmWeight: maxRhythm,
			lyricWeight: maxLyric,
			hasPageBreak,
			hasManualTrue,
			allManualFalse,
			hasSysBreak,
		};
	});

	const rawSystemSlices: number[][] = [];
	let curSlice: number[] = [];
	let curWeight = 0;
	const maxLineWeight = usableWidth * 1.15;
	for (const metric of syncMeasureMetrics) {
		const scaledWeight = metric.rhythmWeight * noteScale + metric.lyricWeight;
		if (
			shouldBreakSystemLine({
				curLen: curSlice.length,
				curWeight,
				scaledWeight,
				maxLineWeight,
				layout: lyCfg,
				hasPageBreak: metric.hasPageBreak,
				hasManualTrue: metric.hasManualTrue,
				allManualFalse: metric.allManualFalse,
				hasSysBreak: metric.hasSysBreak,
			})
		) {
			rawSystemSlices.push(curSlice);
			curSlice = [];
			curWeight = 0;
		}
		curSlice.push(metric.mIdx);
		curWeight += scaledWeight;
	}
	if (curSlice.length > 0) rawSystemSlices.push(curSlice);

	interface ScoreSystem {
		measureIndices: number[];
		columnWeights: number[];
		pageBreak: boolean;
		totalHeight: number;
		rows: Array<{
			part: Part;
			partIndex: number;
			suppressLyrics: boolean;
			line: LineLayout;
		}>;
	}

	const systems: ScoreSystem[] = rawSystemSlices.map((indices) => {
		const columnWeights = indices.map((mIdx) => syncMeasureMetrics[mIdx]!.weight);
		const pageBreak = syncMeasureMetrics[indices[0]!]!.hasPageBreak;
		const rows = expandedByPart.map((entry) => {
			const rowSlots = indices.map((mIdx, posInLine) => {
				const baseSlot = entry.slots[mIdx]!;
				return {
					...baseSlot,
					weight: columnWeights[posInLine]!,
					midLineRepeatStart: posInLine > 0 && baseSlot.globalMeasure.barLeft === 'repeatStart',
				};
			});
			const line = computeLineLayoutMetrics(rowSlots, st, lyCfg, entry.suppressLyrics);
			return {
				part: entry.part,
				partIndex: entry.partIndex,
				suppressLyrics: entry.suppressLyrics,
				line,
			};
		});
		const totalHeight = rows.reduce((sum, r) => sum + r.line.lineHeight, 0) + 10;
		return { measureIndices: indices, columnWeights, pageBreak, totalHeight, rows };
	});

	const hasSubtitle = Boolean(project.meta.subtitle?.trim());
	const subtitleExtraY = hasSubtitle ? Math.max(12, st.subtitle.size + 4) : 0;
	const pageTopBodyY = (pgNo: number): number => {
		if (!lyCfg.showHeader) return marginTop + 12;
		return pgNo === 1 ? marginTop + 64 + subtitleExtraY : marginTop + 48;
	};
	const footerReserve = lyCfg.showFooter ? Math.max(24, marginBottom) : Math.max(12, marginBottom - 16);

	const pagedSystems: ScoreSystem[][] = [];
	let curPageSystems: ScoreSystem[] = [];
	let cursorY = pageTopBodyY(1);
	for (const sys of systems) {
		if (
			curPageSystems.length > 0 &&
			(sys.pageBreak || cursorY + sys.totalHeight > pageHeight - footerReserve)
		) {
			pagedSystems.push(curPageSystems);
			curPageSystems = [];
			cursorY = pageTopBodyY(pagedSystems.length + 1);
		}
		curPageSystems.push(sys);
		cursorY += sys.totalHeight;
	}
	if (curPageSystems.length > 0 || pagedSystems.length === 0) pagedSystems.push(curPageSystems);

	const totalPages = pagedSystems.length;
	const pageElements: string[][] = pagedSystems.map(() => []);
	const slurEndpoints = new Map<string, SlurTrackerEntry>();
	const pendingTieByPartVoice = new Map<string, string>();
	const autoTieSeqRef = { val: 0 };
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);

	pagedSystems.forEach((sysList, pageIdx) => {
		const els = pageElements[pageIdx]!;
		const pageNo = pageIdx + 1;
		const firstSys = sysList[0];
		const lastSys = sysList[sysList.length - 1];
		const firstIdx = firstSys?.measureIndices[0] ?? 0;
		const lastIdx = lastSys?.measureIndices[lastSys.measureIndices.length - 1] ?? 0;
		const firstMeasure = project.global.measures[firstIdx];
		const lastMeasureNo = project.global.measures[lastIdx]?.no ?? 1;
		const topEntry = activeParts[0]!;
		const keyForInfo = firstMeasure ? resolveJianpuKey(topEntry.part, firstMeasure.no, firstMeasure.key) : 0;

		renderPageHeader({
			els,
			pageNo,
			project,
			partLabel: '總譜',
			partIndexForMeta: topEntry.partIndex,
			firstMeasure,
			lastMeasureNo,
			keyForInfo,
			st,
			lyCfg,
			pageWidth,
			selected,
		});

		let sysY = pageTopBodyY(pageNo);
		sysList.forEach((sys, sysIdx) => {
			const totalWeight = sys.columnWeights.reduce((a, b) => a + b, 0);
			const unit = usableWidth / Math.max(totalWeight, 1);

			let rowY = sysY;
			const rowPositions = sys.rows.map((row) => {
				const baselineY = rowY + row.line.topSpace;
				const barTop = baselineY - fontSize - 2;
				const barBottom = baselineY + (row.line.maxVoices - 1) * voiceGap + 8 * noteScale;
				const pos = { row, rowY, baselineY, barTop, barBottom };
				rowY += row.line.lineHeight;
				return pos;
			});

			const topBarTop = rowPositions[0]?.barTop ?? sysY;
			const bottomBarBottom = rowPositions[rowPositions.length - 1]?.barBottom ?? sysY + 20;
			// 總譜左側系統連結線與每條縱向貫穿小節線
			els.push(
				`<line x1="${(staffStartX - 6).toFixed(1)}" y1="${topBarTop.toFixed(1)}" x2="${(staffStartX - 6).toFixed(1)}" y2="${bottomBarBottom.toFixed(1)}" stroke="#111" stroke-width="1.4" />`,
			);
			let barCursorX = staffStartX;
			for (let cIdx = 0; cIdx < sys.columnWeights.length; cIdx++) {
				barCursorX += sys.columnWeights[cIdx]! * unit;
				if (sys.rows.length > 1) {
					els.push(
						`<line x1="${barCursorX.toFixed(1)}" y1="${topBarTop.toFixed(1)}" x2="${barCursorX.toFixed(1)}" y2="${bottomBarBottom.toFixed(1)}" stroke="#999" stroke-width="0.45" />`,
					);
				}
			}

			rowPositions.forEach(({ row, rowY: rY, baselineY, barTop, barBottom }, rIdx) => {
				const { part, partIndex, suppressLyrics, line } = row;
				els.push(`<g class="score-part-row" data-part-idx="${partIndex}">`);
				// 左側分部名稱標籤
				els.push(
					`<text x="${marginLeft}" y="${(baselineY - 1).toFixed(1)}" font-family="${escapeXml(st.partName.font)}" font-size="${labelSize}" font-weight="${st.partName.bold ? '700' : '400'}" fill="${svgColor(st.partName.color)}">${escapeXml(part.name)}</text>`,
				);

				const firstMeasureNo = line.slots[0]?.globalMeasure.no ?? 1;
				const firstBarLeft = line.slots[0]?.globalMeasure.barLeft ?? 'normal';
				els.push(
					wrapBarlineSvg(
						renderLeftBarline(staffStartX - 4, barTop, barBottom, firstBarLeft),
						firstMeasureNo,
						'left',
						staffStartX - 4,
						barTop,
						barBottom,
						selected,
						partIndex,
					),
				);

				let cursorX = staffStartX;
				for (const slot of line.slots) {
					const measureWidth = slot.weight * unit;
					renderMeasureSlotBody({
						project,
						part,
						partIndex,
						slot,
						st,
						lyCfg,
						measureX0: cursorX,
						measureWidth,
						unit,
						lineY: rY,
						lineHeight: line.lineHeight,
						baselineY,
						barTop,
						barBottom,
						pageIdx,
						lineIdx: sysIdx,
						selected,
						invalidMeasures: invalidMeasuresByPart?.get(partIndex),
						suppressLyrics,
						showSectionVolta: rIdx === 0,
						slurEndpoints,
						pendingTieByPartVoice,
						autoTieSeqRef,
						els,
					});
					cursorX += measureWidth;
				}

				if (rIdx === 0) {
					const measureNoSvg = renderMeasureNumberSvg({
						layout: lyCfg,
						firstSlot: line.slots[0],
						lastSlot: line.slots[line.slots.length - 1],
						leftBarX: staffStartX - 4,
						rightBarX: cursorX,
						barTop,
						baselineY,
						noteSize: fontSize,
						style: st.measureNo,
						partIdx: partIndex,
						selected,
					});
					if (measureNoSvg) els.push(measureNoSvg);
				}
				els.push('</g>');
			});

			sysY += sys.totalHeight;
		});

		renderPageTextsAndFooter({
			els,
			project,
			partIndexForMeta: topEntry.partIndex,
			footerLabel: project.meta.footerNote?.trim() || '簡譜總譜',
			pageNo,
			totalPages,
			pageWidth,
			pageHeight,
			st,
			lyCfg,
			selected,
			includePartAttr: true,
		});
	});

	flushSlurEndpoints(slurEndpoints, pageElements, staffStartX, staffEndX, selected);

	return pageElements.map(
		(els) =>
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${pageWidth} ${pageHeight}" width="${pageWidth}" height="${pageHeight}" style="background:#fff">${els.join('')}</svg>`,
	);
}
