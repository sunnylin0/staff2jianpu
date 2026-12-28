import { storedLyricRows } from './lyric-rows';

import { buildJianpuElements, JianpuElement, type JianpuSizes } from './elements/jianpu-builder';
import {
	layoutBeats,
	LINE_COMPRESSION,
	measureVoiceWeight,
	mergedBeatsWidth,
	type SpacingScale,
} from './elements/spacing';

import type { BeatElement } from './elements/beat-element';
import { techniqueMetrics } from './elements/marks';
import {
	isFullMeasureRest,
	isStaffGlyph,
	STAFF_BASE_SCALE,
	toStaffElements,
	type StaffBox,
	type StaffMeasure,
} from './elements/staff-elements';
import {
	collectStaffArcs,
	placeStaffArcs,
	type ArcSide,
	type PlacedStaffArc,
	type StaffArc,
} from './elements/staff-arcs';

import { isMultiRest, restLength } from './multi-rest';
import { layoutStaffHits, type StaffHit } from './elements/staff-hits';
import { placeStaffMarks, type PlacedStaffMarks, type StaffMarkInput } from './elements/staff-marks';
import { tempoMarkWidth } from './elements/tempo-mark';
import { estimateTextWidth } from './elements/text-metrics';
import { layoutMeasureWidths, type LineWidths, type MeasureWidthFactors } from './measure-widths';
import type { LineStarts } from './line-starts';

import { createRestEvent } from './project-builder';

import { DEFAULT_NOTE_SIZE, type ResolvedLayout, type ResolvedStyles } from './styles';
import { getStaffBuilder, type StaffBuilder } from './staff-loader';
import { eventDurationTicks, resolveClef, keyAlter, keySignatureLabel, resolveJianpuKey } from './theory';
import type { Clef, ElementStyle, GlobalMeasure, NoteEvent, Part, PartMeasure } from './types';

export function measureBeats(events: NoteEvent[]): number {
	return events.reduce((acc, ev) => acc + eventDurationTicks(ev, 192), 0) / 192;
}

export interface MeasureSlot {
	globalMeasure: GlobalMeasure;
	partMeasure: PartMeasure;
	voiceElements: JianpuElement[][];
	weight: number;
	rhythmWeight: number;
	lyricWeight: number;
	/** `weight` 中屬於小節首尾標示（拍號、反覆記號）的部分。 */
	headerWeight: number;
	keyChangeLabel: string | null;
	/** 曲中的速度變更；第一小節與總譜最上方以外的分部為 `null`。 */
	tempoChange: GlobalMeasure['tempo'];
	inlineTimeChange: boolean;
	midLineRepeatStart: boolean;
	/** 小節開頭調號與拍號變更占用的寬度；只用於不在行首的五線譜小節。 */
	signatureWidth: number;
	/** 以五線譜顯示時的內容；簡譜為 `null`。 */
	staff: { measure: StaffMeasure; signatureWidth: number } | null;
}

/** 以五線譜繪製一個分部所需的工具與大小。 */
export interface StaffContext {
	builder: StaffBuilder;
	clef: Clef;
	/** 相對於 abcjs 原尺寸的倍率。 */
	scale: number;
	arcs: StaffArc[];
	/** 各弧線彎曲的方向；跨行時各行一致，須由前往後排版。 */
	arcSides: Map<StaffArc, ArcSide>;
}

/** 五線譜大小相對於音符字級的倍率；未單獨調整時為 1。 */
export const staffSizeRatio = (st: ResolvedStyles): number => st.staff.size / st.note.size;

/** 五線譜上的演奏記號樣式，隨五線譜大小縮放。 */
export const staffArticulationStyle = (st: ResolvedStyles): ElementStyle => ({
	...st.articulation,
	size: st.articulation.size * staffSizeRatio(st),
});

/**
 * 決定間距所用的字級：只有五線譜時取五線譜大小，混排時取較大者，空隙才會跟著圖形放大。
 */
export function spacingStyles(st: ResolvedStyles, rows: ReadonlyArray<StaffContext | null>): ResolvedStyles {
	const sizes = rows.map((staff) => (staff ? st.staff.size : st.note.size));
	return { ...st, note: { ...st.note, size: Math.max(...sizes) } };
}

/** 預設音符字級下的固定尺寸，換算成目前字級。 */
export const scaled = (value: number, noteScale: number): number => Number((value * noteScale).toFixed(2));

/** 小節左上方換調與速度標示的字級。 */
export const changeMarkSize = (noteScale: number): number => scaled(9.5, noteScale);

/** 跳房線高於音符頂端的距離。 */
export const voltaRise = (noteScale: number): number => 14 * noteScale;

/** 數字左緣到中心的距離，相對於音符字級。 */
export const DIGIT_HALF_WIDTH = 0.25;

/** 弧線最高點高於端點音符頂端的距離。 */
export const ARC_RISE = 8;

/** 音符上方已被占用的範圍，供轉調標示避開。 */
export interface TopMark {
	left: number;
	topY: number;
}

/** 一行的水平位置；總譜中由所有分部共用，因此同一拍點上下對齊。 */
export interface LineGeometry {
	/** 第一個小節的左緣，已扣除五線譜的譜號與調號。 */
	contentX: number;
	measureWidths: number[];
	/** 每單位線權重對應的寬度。 */
	unit: number;
	/** 各小節被倍率縮窄的比例；沒有縮窄時為 1。 */
	narrowing: number[];
	/** 每個小節一份。 */
	beats: MeasureBeatLayout[];
}

export interface LineLayout {
	slots: MeasureSlot[];
	geometry: LineGeometry;
	maxChord: number;
	maxVoices: number;
	topSpace: number;
	bottomSpace: number;
	lineHeight: number;
	/** 五線譜圖形；簡譜為 `null`。 */
	staff: StaffLineGraphic | null;
}

/** 一行五線譜的圖形；高度相對於最下面一線。 */
export interface StaffLineGraphic {
	/** 左右位置已固定，只差垂直位置。 */
	render: (bottomLineY: number) => string;
	staffHeight: number;
	/** 內容最高處與第五線的距離。 */
	above: number;
	/** 內容最低處與第一線的距離。 */
	below: number;
	/** 各小節的共用記號，以小節號為鍵；高度相對於最下面一線。 */
	marks: ReadonlyMap<number, PlacedStaffMarks[]>;
	/** 連結線與圓滑線；高度相對於最下面一線。 */
	arcs: PlacedStaffArc[];
	/** 音符、休止符與倚音的點選範圍；高度相對於最下面一線。 */
	hits: StaffHit[];
}

/** 音符最小寬總和超過行寬的一行。 */
export interface CrowdedLine {
	firstMeasureNo: number;
	lastMeasureNo: number;
}

export interface SlotTrackerState {
	prevKey: number | null;
	prevTs: string | null;
	prevStaff: StaffMeasure | null;
}

/** 取出影響占寬的字級。 */
export function jianpuSizes(st: ResolvedStyles): JianpuSizes {
	return {
		note: st.note.size,
		chord: st.chord.size,
		accidental: st.accidental.size,
		lyric: st.lyric.size,
	};
}

export function createMeasureSlot(
	globalMeasure: GlobalMeasure,
	partMeasure: PartMeasure,
	part: Part,
	tracker: SlotTrackerState,
	sizes: JianpuSizes,
	suppressLyrics = false,
	staff: StaffContext | null = null,
): MeasureSlot {
	const effectiveKey = resolveJianpuKey(part, globalMeasure.no, globalMeasure.key);
	const tsLabel = `${globalMeasure.time[0]}/${globalMeasure.time[1]}`;
	const keyChangeLabel =
		!staff && tracker.prevKey !== null && effectiveKey !== tracker.prevKey
			? `1 = ${keySignatureLabel(effectiveKey)}`
			: null;
	const inlineTimeChange = !staff && tracker.prevTs !== null && tsLabel !== tracker.prevTs;
	const tempoChange = tracker.prevTs === null ? null : globalMeasure.tempo;
	tracker.prevKey = effectiveKey;
	tracker.prevTs = tsLabel;

	const keyScaleAlter = keyAlter(effectiveKey);
	const jianpuElements = isMultiRest(partMeasure)
		? [[new JianpuElement({ kind: 'multi', onset: 0, weight: 64, multiRest: restLength(partMeasure) })]]
		: (partMeasure.voices.length > 0 ? partMeasure.voices : [{ events: [] }]).map((v, vIdx) =>
				buildJianpuElements(
					v.events,
					effectiveKey,
					part,
					keyScaleAlter,
					sizes,
					vIdx === 0 && !suppressLyrics,
				),
			);
	// 五線譜調號跟隨該段的 1=（簡譜調性），音符的原譜音高不變
	const staffContent = staff
		? createStaffContent({ ...globalMeasure, key: effectiveKey }, partMeasure, staff, tracker)
		: null;
	const voiceElements = staffContent
		? jianpuElements.map((elements, v) =>
				toStaffElements(elements, staffContent.boxes[v] ?? [], staff!.scale),
			)
		: jianpuElements;
	const voiceWeights = voiceElements.map((elements) =>
		measureVoiceWeight(elements, { noteScale: sizes.note / DEFAULT_NOTE_SIZE, lyricSize: sizes.lyric }),
	);
	const totalWeight = Math.max(...voiceWeights.map((w) => w.total));
	const lyricWeight = Math.max(...voiceWeights.map((w) => w.lyric));
	const headerWeight =
		(inlineTimeChange ? 12 : 0) +
		(globalMeasure.barLeft === 'repeatStart' ? REPEAT_START_UNITS : 0) +
		(globalMeasure.barRight === 'repeatEnd' ? REPEAT_END_UNITS : 0);
	const weight = 8 + headerWeight + totalWeight;
	const rhythmWeight = Math.max(8, weight - lyricWeight);
	return {
		globalMeasure,
		partMeasure,
		voiceElements,
		weight,
		rhythmWeight,
		lyricWeight,
		headerWeight,
		keyChangeLabel,
		tempoChange,
		inlineTimeChange,
		midLineRepeatStart: false,
		signatureWidth: 0,
		staff: staffContent,
	};
}

/** 建立五線譜小節並量測占寬；數小節休止由簡譜的記號繪製，因此沒有音符。 */
export function createStaffContent(
	{ key, time }: GlobalMeasure,
	partMeasure: PartMeasure,
	{ builder, clef, scale }: StaffContext,
	tracker: SlotTrackerState,
): { measure: StaffMeasure; signatureWidth: number; boxes: StaffBox[][] } {
	const isBlank = isMultiRest(partMeasure);
	const measure: StaffMeasure = {
		voices: isBlank || partMeasure.voices.length === 0 ? [[]] : partMeasure.voices.map((v) => v.events),
		isBlank,
		key,
		time,
		clef,
	};
	const { boxes, signatureWidth } = builder.measureStaffMeasure(measure, tracker.prevStaff ?? undefined);
	tracker.prevStaff = measure;
	return { measure, signatureWidth: signatureWidth * scale, boxes };
}

/** 建立總譜專用展開小節列表：將各分部之 `multiRest` 自動展開為逐小節全休止，使縱向小節一對一對齊。 */
export function buildExpandedScoreSlots(
	globalMeasures: GlobalMeasure[],
	part: Part,
	sizes: JianpuSizes,
	staff: StaffContext | null,
): MeasureSlot[] {
	const byNo = new Map<number, PartMeasure>();
	for (const m of part.measures) byNo.set(m.no, m);
	const suppressLyrics = part.showLyricsInScore === false;
	const slots: MeasureSlot[] = [];
	const tracker: SlotTrackerState = { prevKey: null, prevTs: null, prevStaff: null };
	let activeMultiSpan = 0;

	for (const globalMeasure of globalMeasures) {
		const rawPm = byNo.get(globalMeasure.no);
		if (isMultiRest(rawPm)) activeMultiSpan = restLength(rawPm);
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
		slots.push(createMeasureSlot(globalMeasure, effectivePm, part, tracker, sizes, suppressLyrics, staff));
	}
	return slots;
}

/** 換調與速度標示疊起來的高度，不含讓開其他記號的空間。 */
export function changeMarkStack(slot: MeasureSlot, noteScale: number): number {
	const count = (slot.keyChangeLabel ? 1 : 0) + (slot.tempoChange ? 1 : 0);
	return count * (changeMarkSize(noteScale) + 2.5);
}

/** 換調與速度標示在行上方需要的高度，含為跳房線、指法與弧線讓開的空間。 */
export function changeMarkHeight(slot: MeasureSlot, noteScale: number): number {
	const stack = changeMarkStack(slot, noteScale);
	if (stack === 0) return 0;
	const events = slot.partMeasure.voices[0]?.events ?? [];
	const maxTechniques = Math.max(0, ...events.map((e) => e.techniques.length));
	const hasArc = events.some((e) => e.tieStart || e.slurStart.length > 0 || e.slurEnd.length > 0);
	return (
		stack +
		(slot.globalMeasure.volta ? 9 * noteScale : 0) +
		maxTechniques * 10 * noteScale +
		(hasArc ? ARC_RISE : 0)
	);
}

/** 和弦名稱列在行上方需要的高度，含整行為指法與弧線讓開的空間。 */
export function chordNameHeight(slots: readonly MeasureSlot[], size: number, noteScale: number): number {
	const events = slots.flatMap((slot) => slot.partMeasure.voices[0]?.events ?? []);
	if (!events.some((e) => e.chordName)) return 0;
	const maxTechniques = Math.max(0, ...events.map((e) => e.techniques.length));
	const hasArc = events.some((e) => e.tieStart || e.slurStart.length > 0 || e.slurEnd.length > 0);
	const hasVolta = slots.some((slot) => slot.globalMeasure.volta);
	return size + (2.5 + maxTechniques * 10 + (hasVolta ? 10 : 0)) * noteScale + (hasArc ? ARC_RISE : 0);
}

/** 指法往上錯開或頂高跳房線時，行上方需要多留的高度；依單位寬估計間距。 */
export function techniqueStackHeight(slot: MeasureSlot, unit: number, noteSize: number): number {
	const { rowHeight } = techniqueMetrics(noteSize);
	// 跳房線要再往上讓開指法
	const hasTechnique = slot.partMeasure.voices[0]?.events.some((e) => e.techniques.length > 0);
	const voltaSpace = slot.globalMeasure.volta && hasTechnique ? rowHeight : 0;
	let distance = Infinity;
	let prevHalf = 0;
	let prevWeight = 0;
	for (const el of slot.voiceElements[0] ?? []) {
		distance += ((prevWeight + el.weight) / 2) * unit;
		prevWeight = el.weight;
		const half = (el.parts.find((part) => part.kind === 'technique')?.width ?? 0) / 2;
		if (half === 0) continue;
		if (prevHalf + half > distance) return voltaSpace + rowHeight;
		prevHalf = half;
		distance = 0;
	}
	return voltaSpace;
}

export function computeLineLayoutMetrics(
	lineSlots: MeasureSlot[],
	styles: ResolvedStyles,
	layout: ResolvedLayout,
	geometry: LineGeometry,
	suppressLyrics = false,
	minLyricRows = 0,
): LineLayout {
	const fontSize = styles.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const lyricSize = styles.lyric.size;
	const chordSize = styles.chord.size;
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);

	const allEvents = lineSlots.flatMap((s) => s.partMeasure.voices.flatMap((v) => v.events));
	const maxChord = Math.max(1, ...allEvents.map((e) => Math.max(1, e.pitches.length)));
	const maxVoices = Math.max(1, ...lineSlots.map((s) => s.voiceElements.length));
	const hasSectionOrVolta = lineSlots.some((s) => s.globalMeasure.section || s.globalMeasure.volta);
	const hasTuplet = allEvents.some((e) => Boolean(e.tuplet));
	const hasTallTopMark = allEvents.some(
		(e) =>
			e.grace ||
			e.tremolo > 0 ||
			Boolean(e.ornaments?.length) ||
			e.articulations.some(
				(a) => a === 'trill' || a === 'mordent' || a === 'turn' || a === 'marcato' || a === 'fermata',
			),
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
		: Math.max(minLyricRows, 0, ...allEvents.flatMap((e) => e.lyrics.map((ly) => ly.verse)));

	const changeMarkSpace = Math.max(0, ...lineSlots.map((s) => changeMarkHeight(s, noteScale)));
	const techniqueSpace = Math.max(
		0,
		...lineSlots.map((s, i) => techniqueStackHeight(s, geometry.unit * geometry.narrowing[i]!, fontSize)),
	);

	const topSpace =
		20 * noteScale +
		changeMarkSpace +
		techniqueSpace +
		chordNameHeight(lineSlots, styles.chordName.size, noteScale) +
		(maxChord - 1) * (chordSize * 1.08 + 4) +
		(hasSectionOrVolta ? Math.max(16, styles.section.size + 6) : 4) +
		(hasTallTopMark ? 10 : 0);
	const bottomSpace =
		22 +
		(maxVoices - 1) * voiceGap +
		(hasTuplet ? 12 * noteScale : 0) +
		(maxDynamicsSize > 0 ? maxDynamicsSize + 3.5 : 0) +
		(maxExprSize > 0 ? maxExprSize + 4 : 0) +
		maxVerses * (lyricSize + layout.lyricSpacing);
	const lineHeight = Math.max(topSpace + fontSize + 8, topSpace + fontSize + bottomSpace + layout.lineGap);
	return {
		slots: lineSlots,
		geometry,
		maxChord,
		maxVoices,
		topSpace,
		bottomSpace,
		lineHeight,
		staff: null,
	};
}

/** 五線譜行首的譜號、調號與拍號寬度；拍號只在第一行與拍號改變時顯示。 */
export function staffLead(
	slots: readonly MeasureSlot[],
	index: number,
	{ builder, scale }: StaffContext,
): number {
	return builder.measureStaffLead(slots[index]!.staff!.measure, showsTime(slots, index)) * scale;
}

/** 以該小節為行首時是否顯示拍號。 */
export function showsTime(slots: readonly MeasureSlot[], index: number): boolean {
	const time = slots[index]!.globalMeasure.time.join('/');
	return index === 0 || slots[index - 1]!.globalMeasure.time.join('/') !== time;
}

/** 以指定小節為行首時，所有五線譜分部中最寬的譜號、調號與拍號；沒有五線譜時為 0。 */
export function maxStaffLead(rows: readonly LineSource[], index: number): number {
	return Math.max(0, ...rows.map(({ slots, staff }) => (staff ? staffLead(slots, index, staff) : 0)));
}

/**
 * 計算一行的水平位置，並把所有分部的拍點寫入各元素的 `x`。
 *
 * @param rows 這一行各分部的小節
 */
export function layoutLineGeometry(
	rows: ReadonlyArray<readonly MeasureSlot[]>,
	contentX: number,
	{ measures, unit }: LineWidths,
	st: ResolvedStyles,
): LineGeometry {
	let cursorX = contentX;
	const beats = measures.map(({ width }, i) => {
		const measureX0 = cursorX;
		cursorX += width;
		const slots = rows.map((row) => row[i]!);
		return layoutMeasureBeats(slots, measureX0, width, unit, st);
	});
	return {
		contentX,
		measureWidths: measures.map(({ width }) => width),
		unit,
		narrowing: measures.map(({ base, width }) => Math.min(1, width / base)),
		beats,
	};
}

/**
 * 取出一行的小節，並標記行中才有的反覆記號與調號、拍號變更。
 *
 * @param hasStaff 這一行（總譜為整個系統）是否有五線譜；有的話行首的反覆記號要排在譜號之後，與行中的畫法相同
 */
export function pickLineSlots(
	slots: readonly MeasureSlot[],
	indices: readonly number[],
	hasStaff: boolean,
): MeasureSlot[] {
	return indices.map((index, posInLine) => {
		const slot = slots[index]!;
		return {
			...slot,
			midLineRepeatStart: (posInLine > 0 || hasStaff) && slot.globalMeasure.barLeft === 'repeatStart',
			signatureWidth: posInLine > 0 ? (slot.staff?.signatureWidth ?? 0) : 0,
		};
	});
}

/**
 * 依已決定的拍點計算一行五線譜的圖形與高度。
 *
 * @param staffX 五線譜左緣
 */
export function layoutStaffLine(
	slots: MeasureSlot[],
	styles: ResolvedStyles,
	layout: ResolvedLayout,
	geometry: LineGeometry,
	context: StaffContext,
	{
		staffX,
		showTime,
		suppressLyrics,
		minLyricRows = 0,
	}: { staffX: number; showTime: boolean; suppressLyrics: boolean; minLyricRows?: number },
): LineLayout {
	const { builder, scale } = context;
	const noteScale = styles.note.size / DEFAULT_NOTE_SIZE;
	const toLocal = (x: number): number => (x - staffX) / scale;
	let cursorX = geometry.contentX;
	const placed = slots.map((slot, i) => {
		cursorX += geometry.measureWidths[i]!;
		const beats = geometry.beats[i]!;
		const { measure } = slot.staff!;
		const noteXs = measure.voices.map((events, v) => {
			// 占滿整小節的休止符置中
			if (isFullMeasureRest(events, measure.time)) return [toLocal(beats.contentX + beats.contentWidth / 2)];
			return slot.voiceElements[v]!.filter(isStaffGlyph).map((el) => toLocal(el.x));
		});
		return {
			...measure,
			signatureX: toLocal(beats.contentX - slot.signatureWidth),
			noteXs,
			barX: toLocal(cursorX),
		};
	});
	const drawn = builder.drawStaffLine(placed, toLocal(cursorX), showTime);
	const staffHeight = (drawn.bottomLineY - drawn.topLineY) * scale;
	const line = { left: geometry.contentX, right: cursorX, staffHeight };
	const { marks, arcs, hits, extent } = layoutStaffMarks(
		slots,
		styles,
		line,
		context,
		placed,
		(voice, index) => {
			const { left, right, top, bottom, stem, heads, graces } = drawn.noteExtents[voice]![index]!;
			const toY = (y: number): number => (y - drawn.bottomLineY) * scale;
			const toHead = (h: (typeof heads)[number]): typeof h => ({
				left: staffX + h.left * scale,
				right: staffX + h.right * scale,
				y: toY(h.y),
			});
			return {
				left: staffX + left * scale,
				right: staffX + right * scale,
				top: toY(top),
				bottom: toY(bottom),
				stem: stem && { x: staffX + stem.x * scale, top: toY(stem.top), bottom: toY(stem.bottom) },
				heads: heads.map(toHead),
				graces: graces.map((group) => group.map(toHead)),
			};
		},
	);
	const staff: StaffLineGraphic = {
		render: (bottomLineY) =>
			`<g class="staff-line" transform="translate(${staffX.toFixed(2)} ${(bottomLineY - drawn.bottomLineY * scale).toFixed(2)}) scale(${scale.toFixed(4)})">${drawn.content}</g>`,
		staffHeight,
		above: Math.max(drawn.topLineY * scale, extent ? -extent.top - staffHeight : 0),
		below: Math.max((drawn.height - drawn.bottomLineY) * scale, extent?.bottom ?? 0),
		marks,
		arcs,
		hits,
	};

	const textHeight = (sizes: number[], gap: number): number =>
		sizes.length > 0 ? Math.max(...sizes) + gap : 0;
	const dynamics = slots.flatMap((s) => s.partMeasure.dynamics.map((d) => d.size ?? styles.dynamics.size));
	const texts = slots.flatMap((s) => s.partMeasure.texts.map((t) => t.size ?? styles.expression.size));
	const hasSection = slots.some((s) => s.globalMeasure.section);
	const hasVolta = slots.some((s) => s.globalMeasure.volta);
	const topSpace =
		8 +
		styles.measureNo.size +
		(hasSection ? styles.section.size + 6 : 0) +
		(hasVolta ? 14 * noteScale : 0) +
		Math.max(0, ...slots.map((s) => changeMarkStack(s, noteScale))) +
		staffChordNameHeight(slots, styles.chordName.size, noteScale) +
		staff.above +
		staff.staffHeight;
	const verses = suppressLyrics
		? []
		: slots.flatMap((s) =>
				(s.partMeasure.voices[0]?.events ?? []).flatMap((e) => e.lyrics.map((l) => l.verse)),
			);
	const bottomSpace =
		staff.below +
		12 +
		textHeight(dynamics, 3.5) +
		textHeight(texts, 4) +
		(suppressLyrics ? 0 : Math.max(minLyricRows, 0, ...verses)) * (styles.lyric.size + layout.lyricSpacing);
	return {
		slots,
		geometry,
		maxChord: 1,
		maxVoices: 1,
		topSpace,
		bottomSpace,
		lineHeight: topSpace + bottomSpace + layout.lineGap,
		staff,
	};
}

/** 和弦名稱列在五線譜上方需要的高度；指法與其他記號的高度已另外計入。 */
export function staffChordNameHeight(slots: readonly MeasureSlot[], size: number, noteScale: number): number {
	const hasChordName = slots.some((s) => s.partMeasure.voices[0]?.events.some((e) => e.chordName));
	if (!hasChordName) return 0;
	const hasVolta = slots.some((s) => s.globalMeasure.volta);
	return size + (2.5 + (hasVolta ? 10 : 0)) * noteScale;
}

/**
 * 決定一行五線譜的弧線與各音符共用記號的位置；弧線貼近音符，記號再往外讓開。
 *
 * @param line 小節內容的左右緣與譜表高度
 * @param placed 各小節交給繪圖模組的位置，用來對應音符順序
 * @param boxOf 取得指定聲部第幾個音符在頁面上的範圍
 */
export function layoutStaffMarks(
	slots: readonly MeasureSlot[],
	st: ResolvedStyles,
	line: { left: number; right: number; staffHeight: number },
	{ arcs, arcSides }: StaffContext,
	placed: ReadonlyArray<{ noteXs: number[][] }>,
	boxOf: (voice: number, index: number) => StaffMarkInput['box'],
): {
	marks: Map<number, PlacedStaffMarks[]>;
	arcs: PlacedStaffArc[];
	hits: StaffHit[];
	extent: { top: number; bottom: number } | null;
} {
	const notes: StaffMarkInput[] = [];
	/** 沒有內容的小節，點選後可填入第一個音。 */
	const emptyMeasures: StaffMarkInput[] = [];
	/** 各聲部目前的音符索引；沒有內容的聲部仍占一個看不見的休止符。 */
	const cursors: number[] = [];
	const voiceCount = Math.max(1, ...slots.map((slot) => slot.staff!.measure.voices.length));
	slots.forEach((slot, slotIdx) => {
		for (let v = 0; v < voiceCount; v += 1) {
			const start = cursors[v] ?? 0;
			const count = placed[slotIdx]!.noteXs[v]?.length || 1;
			cursors[v] = start + count;
			if (slot.staff!.measure.isBlank) continue;
			const glyphs = (slot.voiceElements[v] ?? []).filter(isStaffGlyph).slice(0, count);
			glyphs.forEach(({ event, eventIndex, x }, i) => {
				if (eventIndex === undefined) return;
				const box = boxOf(v, start + i);
				const measureNo = slot.globalMeasure.no;
				if (!event) {
					if (v === 0) {
						const placeholder = createRestEvent('1');
						emptyMeasures.push({ event: placeholder, eventIndex, measureNo, voiceIndex: v, centerX: x, box });
					}
					return;
				}
				// 音符的左右寬可能不對稱，中心以拍點為準
				const centerX = isFullMeasureRest(slot.staff!.measure.voices[v]!, slot.staff!.measure.time)
					? (box.left + box.right) / 2
					: x;
				notes.push({ event, eventIndex, measureNo, voiceIndex: v, centerX, box });
			});
		}
	});
	const polyphonic = new Set(
		slots
			.filter((slot) => slot.staff!.measure.voices.filter((events) => events.length > 0).length > 1)
			.map((slot) => slot.globalMeasure.no),
	);
	const { placed: placedArcs, occupied } = placeStaffArcs(arcs, notes, {
		...line,
		firstNo: slots[0]!.globalMeasure.no,
		lastNo: slots[slots.length - 1]!.globalMeasure.no,
		isPolyphonic: (measureNo) => polyphonic.has(measureNo),
		sides: arcSides,
	});
	const articulation = staffArticulationStyle(st);
	const { marks, extent } = placeStaffMarks(notes, {
		staffHeight: line.staffHeight,
		arcs: occupied,
		noteSize: st.staff.size,
		articulation,
	});
	const byMeasure = new Map<number, PlacedStaffMarks[]>();
	for (const mark of marks) {
		const list = byMeasure.get(mark.measureNo);
		if (list) list.push(mark);
		else byMeasure.set(mark.measureNo, [mark]);
	}
	const voicesByNo = new Map(slots.map((slot) => [slot.globalMeasure.no, slot.partMeasure.voices]));
	const hits = layoutStaffHits(
		[...notes, ...emptyMeasures],
		line.staffHeight / 4,
		(measureNo, voiceIndex) => voicesByNo.get(measureNo)?.[voiceIndex]?.events ?? [],
	);
	return { marks: byMeasure, arcs: placedArcs, hits, extent };
}

/** 一個小節（總譜為所有分部合併後）的斷行依據。 */
export interface MeasureMetric {
	firstNo: number;
	lastNo: number;
	/** 分配小節寬度用的線權重。 */
	weight: number;
	rhythmWeight: number;
	lyricWeight: number;
	/** 音符不重疊所需的最小寬，不含行中反覆記號。 */
	minWidth: number;
	/** 增時線不碰到音符時，內容要比最小寬多出的寬度；沒有增時線時為 0。 */
	dashExtra: number;
	/** 開頭標示與結尾留白最多占用的單位數。 */
	markUnits: number;
	/** 不在行首時，反覆記號另外占用的寬度。 */
	midLineExtra: number;
	/** 不在行首時另外增加的線權重，用於五線譜的調號與拍號變更。 */
	midLineWeight: number;
	hasPageBreak: boolean;
	hasManualTrue: boolean;
	/** 有任一分部保留原譜換行，未被使用者取消。 */
	hasSourceBreak: boolean;
}

export interface BrokenLine {
	indices: number[];
	measures: Array<{ weight: number; minWidth: number }>;
	crowded: boolean;
}

/** 小節開頭標示與右側留白在最緊時的單位寬，與行寬可壓縮的極限一致。 */
export const minHeaderUnit = (noteScale: number): number => noteScale / LINE_COMPRESSION;

export const REPEAT_START_UNITS = 8;

export const MIN_CONTENT_WIDTH = 12;

export const MEASURE_END_UNITS = 4;

export const REPEAT_END_UNITS = 8;

/** 反覆結束的圓點左緣到小節線的距離，另加與音符的間隙。 */
export const REPEAT_END_WIDTH = 9.2;

/** 小節右緣保留的寬度；反覆結束的圓點畫在小節線左側，須另外保留。 */
export function measureEndWidth(slot: MeasureSlot, headerUnit: number): number {
	if (slot.globalMeasure.barRight !== 'repeatEnd') return MEASURE_END_UNITS * headerUnit;
	return Math.max((MEASURE_END_UNITS + REPEAT_END_UNITS) * headerUnit, REPEAT_END_WIDTH);
}

export function spacingScale(st: ResolvedStyles, slots: readonly MeasureSlot[]): SpacingScale {
	return {
		noteScale: st.note.size / DEFAULT_NOTE_SIZE,
		lyricSize: st.lyric.size,
		// 數字的字寬含兩側空白，音符頭則會直接壓到小節線
		clearEnd: slots.some((slot) => slot.staff !== null || slot.globalMeasure.barRight === 'repeatEnd'),
	};
}

/** 一個小節的所有聲部不重疊所需的寬度，不含開頭標示。 */
export function minContentWidth(slots: readonly MeasureSlot[], scale: SpacingScale): number {
	return Math.max(
		MIN_CONTENT_WIDTH,
		mergedBeatsWidth(
			slots.flatMap((slot) => slot.voiceElements),
			0,
			scale,
		),
	);
}

/** 增時線畫出來的半寬（預設字級）。 */
export const DASH_HALF_WIDTH = 3.5;

/** 數字筆畫的半寬與字級的比例。 */
export const DIGIT_HALF_RATIO = 0.25;

/** 增時線與前後音符的最小間隙（預設字級）。 */
export const DASH_GAP = 1;

/** 增時線與前後音符都不相碰的最小單位寬；沒有增時線時為 0。 */
export function dashClearUnit(slots: readonly MeasureSlot[], noteScale: number): number {
	const isDash = (el: BeatElement): boolean => el.parts.some((part) => part.kind === 'dash');
	const half = (el: BeatElement, side: 'left' | 'right'): number =>
		isDash(el)
			? DASH_HALF_WIDTH * noteScale
			: Math.max(DIGIT_HALF_RATIO * DEFAULT_NOTE_SIZE * noteScale, el.extent('note')[side]);
	return Math.max(
		0,
		...slots.flatMap((slot) =>
			slot.voiceElements.flatMap((voice) =>
				voice.slice(1).map((el, i) => {
					const prev = voice[i]!;
					if (!isDash(prev) && !isDash(el)) return 0;
					const distance = half(prev, 'right') + half(el, 'left') + DASH_GAP * noteScale;
					return distance / ((prev.weight + el.weight) / 2);
				}),
			),
		),
	);
}

/** 增時線不碰到音符時，內容要比最小寬多出的寬度。 */
export function dashClearExtra(slots: readonly MeasureSlot[], scale: SpacingScale): number {
	const unit = dashClearUnit(slots, scale.noteScale);
	if (unit === 0) return 0;
	const width = mergedBeatsWidth(
		slots.flatMap((slot) => slot.voiceElements),
		unit,
		scale,
	);
	return Math.max(0, width - minContentWidth(slots, scale));
}

/** 使用者安排的行首是否在這一欄；數小節休止不拆開。 */
export const startsLine = ({ firstNo, lastNo }: MeasureMetric, lineStarts: LineStarts): boolean =>
	lineStarts.some((no) => no >= firstNo && no <= lastNo);

/** 判斷下一個小節是否要換到新的一行。 */
export function shouldBreakLine(
	metric: MeasureMetric,
	lineLength: number,
	overflows: boolean,
	layout: ResolvedLayout,
): boolean {
	if (lineLength === 0) return false;
	if (metric.hasPageBreak) return true;
	if (layout.lineBreakMode === 'fixed') return lineLength >= layout.barsPerLine || metric.hasManualTrue;
	if (layout.lineBreakMode === 'auto') return metric.hasManualTrue || overflows;
	return metric.hasManualTrue || metric.hasSourceBreak || overflows;
}

/**
 * 找出從 `start` 開始的原譜行在哪裡結束；最小寬放不下整行時回傳 `start`。
 *
 * @returns 下一個原譜行、手動換行或換頁的索引
 */
export function sourceLineEnd(metrics: readonly MeasureMetric[], start: number, lineWidth: number): number {
	let minWidth = metrics[start]!.minWidth;
	let end = start + 1;
	for (; end < metrics.length; end += 1) {
		const metric = metrics[end]!;
		if (metric.hasPageBreak || metric.hasManualTrue || metric.hasSourceBreak) break;
		minWidth += metric.minWidth + metric.midLineExtra;
	}
	return minWidth <= lineWidth ? end : start;
}

/**
 * 依換行模式把小節分成多行，分譜與總譜共用。
 *
 * `auto` 與 `source` 模式在音符太密或最小寬放不下時換行；`fixed` 模式只標記放不下的行。
 * `source` 模式中，原譜的一行只要最小寬放得下就不拆開。
 * 指定 `lineStarts` 時只依各行起始小節與手動換頁換行，不看換行模式，只標記放不下的行。
 * 每行至少一個小節，因此單一小節超過行寬時仍會完成排版。
 *
 * @param leadWidth 以指定小節為行首時，譜號與調號占用的寬度
 */
export function breakLines(
	metrics: readonly MeasureMetric[],
	usableWidth: number,
	noteScale: number,
	layout: ResolvedLayout,
	leadWidth: (index: number) => number,
	lineStarts: LineStarts | undefined,
): BrokenLine[] {
	const lines: BrokenLine[] = [];
	let line: BrokenLine = { indices: [], measures: [], crowded: false };
	let lineWeight = 0;
	let lineMinWidth = 0;
	let lineWidth = usableWidth;
	const followsSource = layout.lineBreakMode === 'source' && metrics.some((m) => m.hasSourceBreak);
	/** 在此索引之前的小節屬於放得下的原譜行，不因太密而換行。 */
	let keepUntil = 0;
	metrics.forEach((metric, index) => {
		const scaledWeight = metric.rhythmWeight * noteScale + metric.lyricWeight;
		const overflows =
			index >= keepUntil &&
			(lineWeight + scaledWeight > lineWidth * LINE_COMPRESSION ||
				lineMinWidth + metric.minWidth + metric.midLineExtra > lineWidth);
		const breaks = lineStarts
			? line.indices.length > 0 && (metric.hasPageBreak || startsLine(metric, lineStarts))
			: shouldBreakLine(metric, line.indices.length, overflows, layout);
		if (breaks) {
			lines.push(line);
			line = { indices: [], measures: [], crowded: false };
			lineWeight = 0;
			lineMinWidth = 0;
		}
		const isMidLine = line.indices.length > 0;
		if (!isMidLine) {
			lineWidth = usableWidth - leadWidth(index);
			const startsSourceLine =
				index === 0 || metric.hasPageBreak || metric.hasManualTrue || metric.hasSourceBreak;
			if (followsSource && startsSourceLine) keepUntil = sourceLineEnd(metrics, index, lineWidth);
		}
		const minWidth = metric.minWidth + (isMidLine ? metric.midLineExtra : 0);
		line.indices.push(index);
		line.measures.push({ weight: metric.weight + (isMidLine ? metric.midLineWeight : 0), minWidth });
		lineWeight += scaledWeight;
		lineMinWidth += minWidth;
		line.crowded = lineMinWidth > lineWidth;
	});
	if (line.indices.length > 0) lines.push(line);
	return lines;
}

/** 分配每一行的小節寬度，並套用使用者調整過的倍率。 */
export function layoutLineWidths(
	lines: readonly BrokenLine[],
	metrics: readonly MeasureMetric[],
	usableWidth: number,
	leadWidth: (index: number) => number,
	noteScale: number,
	factors: MeasureWidthFactors | undefined,
	ends: MeasureWidthFactors,
	/** 第一組以外向左移動的量：這些組的可用寬度加大相同的量，右端才會與第一組對齊。 */
	laterShift = 0,
): LineWidths[] {
	return lines.map(({ indices, measures }, lineIdx) =>
		layoutMeasureWidths(
			measures.map((measure, i) => {
				const { firstNo, dashExtra, markUnits } = metrics[indices[i]!]!;
				return {
					...measure,
					no: firstNo,
					// 小節開頭與結尾的留白會先放寬到單位寬，剩下的才分給音符
					clearWidth: (unit) =>
						dashExtra === 0
							? 0
							: measure.minWidth + dashExtra + markUnits * Math.max(0, unit - minHeaderUnit(noteScale)),
				};
			}),
			(lineIdx > 0 ? usableWidth + laterShift : usableWidth) - leadWidth(indices[0]!),
			factors,
			ends,
		),
	);
}

/** 列出放不下的行，供介面提示。 */
export function crowdedLines(lines: readonly BrokenLine[], metrics: readonly MeasureMetric[]): CrowdedLine[] {
	return lines
		.filter((line) => line.crowded)
		.map(({ indices }) => ({
			firstMeasureNo: metrics[indices[0]!]!.firstNo,
			lastMeasureNo: metrics[indices[indices.length - 1]!]!.lastNo,
		}));
}

/** 一個小節的內容區與拍點，總譜中由所有分部共用。 */
export interface MeasureBeatLayout {
	/** 小節開頭標示每單位的寬度。 */
	headerUnit: number;
	contentX: number;
	contentWidth: number;
	/** 每單位時值權重對應的寬度。 */
	beatUnit: number;
}

export interface MeasureNoteScales {
	fontSize: number;
	noteScale: number;
	noteColor: string;
	dotRadius: number;
	augRadius: number;
	underlineWidth: number;
	dashLen: number;
	dashStroke: number;
	halfDigit: number;
	keyScaleAlter: number[];
	ticksPerBeat: number;
}

/** 簡譜行中拍號變更占用的單位數。 */
export const TIME_CHANGE_UNITS = 11;

/** 小節開頭標示占用的單位數，須與 `renderMeasureSlotHeader` 的繪製位置一致。 */
export function measureHeaderUnits(slot: MeasureSlot, midLineRepeatStart: boolean): number {
	return 4 + (midLineRepeatStart ? REPEAT_START_UNITS : 0) + (slot.inlineTimeChange ? TIME_CHANGE_UNITS : 0);
}

/** 五線譜的調號與拍號變更超出簡譜拍號的寬度；兩者上下並排，只需補足差額。 */
export function extraSignatureWidth(
	slots: readonly MeasureSlot[],
	signatureWidth: number,
	headerUnit: number,
): number {
	const timeUnits = slots.some((slot) => slot.inlineTimeChange) ? TIME_CHANGE_UNITS : 0;
	return Math.max(0, signatureWidth - timeUnits * headerUnit);
}

/**
 * 計算一個小節的拍點，並寫入各元素的 `x`。
 *
 * @param slots 同一小節的所有分部；分譜只傳一個，總譜傳入全部分部才會上下對齊
 */
export function layoutMeasureBeats(
	slots: readonly MeasureSlot[],
	measureX0: number,
	measureWidth: number,
	unit: number,
	st: ResolvedStyles,
): MeasureBeatLayout {
	const scale = spacingScale(st, slots);
	const headerUnits = Math.max(...slots.map((slot) => measureHeaderUnits(slot, slot.midLineRepeatStart)));
	const totalUnits =
		headerUnits +
		MEASURE_END_UNITS +
		(slots[0]!.globalMeasure.barRight === 'repeatEnd' ? REPEAT_END_UNITS : 0);
	// 寬度吃緊時先縮小標示的留白，把空間留給音符
	const minUnit = minHeaderUnit(scale.noteScale);
	const maxSignature = Math.max(...slots.map((slot) => slot.signatureWidth));
	const spareWidth =
		measureWidth - extraSignatureWidth(slots, maxSignature, minUnit) - minContentWidth(slots, scale);
	const headerUnit = Math.min(unit, Math.max(minUnit, spareWidth / totalUnits));
	const signatureWidth = extraSignatureWidth(slots, maxSignature, headerUnit);
	const contentX = measureX0 + headerUnits * headerUnit + signatureWidth;
	const contentWidth = Math.max(
		MIN_CONTENT_WIDTH,
		measureWidth - headerUnits * headerUnit - signatureWidth - measureEndWidth(slots[0]!, headerUnit),
	);
	const beatUnit = layoutBeats(
		slots.flatMap((slot) => slot.voiceElements),
		contentX,
		contentWidth,
		scale,
	);
	return { headerUnit, contentX, contentWidth, beatUnit };
}

export interface PageRenderShell {
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	pageWidth: number;
	pageHeight: number;
	marginLeft: number;
	marginRight: number;
	marginTop: number;
	marginBottom: number;
	fontSize: number;
	noteScale: number;
	chordSize: number;
	voiceGap: number;
	footerReserve: number;
	pageTopBodyY: (pageNo: number) => number;
}

/** 一個分部全曲的小節，與繪製五線譜所需的工具；簡譜分部的 `staff` 為 `null`。 */
export interface LineSource {
	slots: MeasureSlot[];
	staff: StaffContext | null;
}

export interface ExpandedPart extends LineSource {
	part: Part;
	partIndex: number;
	suppressLyrics: boolean;
}

export interface SystemLayout {
	measureIndices: number[];
	/** 本組第一小節的小節號；組譜表行距以此為鍵。 */
	firstMeasureNo: number;
	/** 本組上方的行距（第一組則為上邊界）；已包含在 `totalHeight` 內。 */
	gapAbove: number;
	geometry: LineGeometry;
	pageBreak: boolean;
	totalHeight: number;
	rows: Array<{
		part: Part;
		partIndex: number;
		suppressLyrics: boolean;
		line: LineLayout;
	}>;
}

/**
 * 依每行／每系統高度與強迫換頁旗標將版面項目切分為多頁群組。
 *
 * @param items 待分頁之行或總譜系統陣列
 * @param shell 共用頁面高度與保留邊距設定
 * @param getPageBreak 判斷該項目是否強迫換頁
 * @param getHeight 取得該項目之垂直高度
 * @returns 依頁碼分組的二維陣列
 */
export function paginateByHeight<T>(
	items: T[],
	shell: PageRenderShell,
	getPageBreak: (item: T) => boolean,
	getHeight: (item: T) => number,
): T[][] {
	const pages: T[][] = [];
	let curPage: T[] = [];
	let cursorY = shell.pageTopBodyY(1);
	for (const item of items) {
		const height = getHeight(item);
		if (
			curPage.length > 0 &&
			(getPageBreak(item) || cursorY + height > shell.pageHeight - shell.footerReserve)
		) {
			pages.push(curPage);
			curPage = [];
			cursorY = shell.pageTopBodyY(pages.length + 1);
		}
		curPage.push(item);
		cursorY += height;
	}
	if (curPage.length > 0 || pages.length === 0) pages.push(curPage);
	return pages;
}

/** 取得五線譜分部的繪圖工具；呼叫前須先以 `loadStaffBuilder()` 載入。 */
export function createStaffContext(part: Part, st: ResolvedStyles): StaffContext {
	const builder = getStaffBuilder();
	if (!builder) throw new Error('五線譜繪圖模組尚未載入');
	return {
		builder,
		clef: resolveClef(part),
		scale: (STAFF_BASE_SCALE * st.staff.size) / DEFAULT_NOTE_SIZE,
		arcs: collectStaffArcs(part.measures),
		arcSides: new Map(),
	};
}

/**
 * 計算每個小節的斷行依據。分譜傳入單一分部；總譜傳入所有分部，取合併後的寬度與換行／換頁旗標。
 *
 * @param rows 各分部的小節，索引須一一對應
 */
export function collectMeasureMetrics(
	rows: ReadonlyArray<readonly MeasureSlot[]>,
	st: ResolvedStyles,
): MeasureMetric[] {
	const noteScale = st.note.size / DEFAULT_NOTE_SIZE;
	const headerUnit = minHeaderUnit(noteScale);
	return (rows[0] ?? []).map((first, mIdx) => {
		const slots = rows.map((row) => row[mIdx]!);
		const scale = spacingScale(st, slots);
		// 小節開頭標示由所有分部共用寬度，與內容分開取最大值再相加
		const maxHeader = Math.max(...slots.map((s) => s.headerWeight));
		const lyricWeight = Math.max(...slots.map((s) => s.lyricWeight));
		let weight = Math.max(...slots.map((s) => s.weight + maxHeader - s.headerWeight));
		let rhythmWeight = Math.max(...slots.map((s) => s.rhythmWeight + maxHeader - s.headerWeight));
		if (rows.length > 1) {
			// 各分部節奏交錯時，合併後的拍點需要比任一分部單獨更寬
			const mergedWidth = mergedBeatsWidth(
				slots.flatMap((s) => s.voiceElements),
				noteScale,
				scale,
			);
			weight = Math.max(16, weight, 8 + maxHeader + mergedWidth / noteScale);
			rhythmWeight = Math.max(16, rhythmWeight, 8 + maxHeader + (mergedWidth - lyricWeight) / noteScale);
		}
		const headerUnits = Math.max(...slots.map((s) => measureHeaderUnits(s, false)));
		const { no, barLeft } = first.globalMeasure;
		const signatureWidth = Math.max(...slots.map((s) => s.staff?.signatureWidth ?? 0));
		const repeatStartWidth = barLeft === 'repeatStart' ? REPEAT_START_UNITS * headerUnit : 0;
		const hasLeadingRepeat = slots.some((s) => s.staff !== null);
		const signatureExtra = (unit: number): number => extraSignatureWidth(slots, signatureWidth, unit);
		return {
			firstNo: no,
			lastNo: no + restLength(first.partMeasure) - 1,
			weight,
			rhythmWeight,
			lyricWeight,
			minWidth: Math.max(
				headerUnits * headerUnit +
					(hasLeadingRepeat ? repeatStartWidth : 0) +
					measureEndWidth(first, headerUnit) +
					minContentWidth(slots, scale),
				...slots.map((s) => {
					const size = changeMarkSize(noteScale);
					const tempoWidth = s.tempoChange ? tempoMarkWidth(s.tempoChange, size) : 0;
					return Math.max(estimateTextWidth(s.keyChangeLabel ?? '', size), tempoWidth) + 4;
				}),
			),
			dashExtra: dashClearExtra(slots, scale),
			markUnits:
				headerUnits +
				MEASURE_END_UNITS +
				(barLeft === 'repeatStart' ? REPEAT_START_UNITS : 0) +
				(first.globalMeasure.barRight === 'repeatEnd' ? REPEAT_END_UNITS : 0),
			midLineExtra: (hasLeadingRepeat ? 0 : repeatStartWidth) + signatureExtra(headerUnit),
			midLineWeight: signatureExtra(noteScale) / noteScale,
			hasPageBreak: slots.some((s) => Boolean(s.partMeasure.pageBreak)),
			hasManualTrue: slots.some((s) => s.partMeasure.manualBreak === true),
			hasSourceBreak: slots.some(
				(s) => Boolean(s.partMeasure.sysBreak) && s.partMeasure.manualBreak !== false,
			),
		};
	});
}

/**
 * 依斷行結果組成總譜系統，並計算所有分部共用的拍點、各分部列高度與系統總高度。
 *
 * @param config 樂譜主體左邊界與是否只有一個分部
 * @param expandedByPart 各分部的小節
 * @param lines 所有分部共用的斷行結果
 * @param metrics 各小節的斷行依據
 * @param lineWidths 每一行各小節的寬度
 * @returns 總譜系統列表
 */
export function buildSystems(
	{ isSinglePart, staffStartX, rowGapAt, innerGapAt }: SystemPagesConfig,
	expandedByPart: ExpandedPart[],
	lines: readonly BrokenLine[],
	metrics: readonly MeasureMetric[],
	lineWidths: readonly LineWidths[],
	st: ResolvedStyles,
	lyCfg: ResolvedLayout,
): SystemLayout[] {
	const hasStaff = expandedByPart.some((entry) => entry.staff !== null);
	return lines.map(({ indices }, lineIdx) => {
		const firstIdx = indices[0]!;
		const lead = maxStaffLead(expandedByPart, firstIdx);
		const slotRows = expandedByPart.map((entry) => pickLineSlots(entry.slots, indices, hasStaff));
		// 所有分部的拍點要先一起算好，五線譜才能依此畫出圖形
		const geometry = layoutLineGeometry(
			slotRows,
			staffStartX + lead,
			lineWidths[lineIdx]!,
			spacingStyles(
				st,
				expandedByPart.map((entry) => entry.staff),
			),
		);
		const rows = expandedByPart.map((entry, rowIdx) => {
			const rowSlots = slotRows[rowIdx]!;
			const line = entry.staff
				? layoutStaffLine(rowSlots, st, lyCfg, geometry, entry.staff, {
						staffX: staffStartX - 4,
						showTime: showsTime(entry.slots, firstIdx),
						suppressLyrics: entry.suppressLyrics,
						minLyricRows: storedLyricRows(entry.part),
					})
				: computeLineLayoutMetrics(
						rowSlots,
						st,
						lyCfg,
						geometry,
						entry.suppressLyrics,
						storedLyricRows(entry.part),
					);
			return {
				part: entry.part,
				partIndex: entry.partIndex,
				suppressLyrics: entry.suppressLyrics,
				line,
			};
		});
		const firstMeasureNo = expandedByPart[0]?.slots[firstIdx]?.globalMeasure.no ?? firstIdx + 1;
		// 組內行距加在該分部行的上方，即上一行的下方
		const innerAbove = rows.map((row, r) => (r === 0 ? 0 : innerGapAt(row.partIndex, firstMeasureNo)));
		const spaced = rows.map((row, r) => {
			const below = innerAbove[r + 1] ?? 0;
			return below === 0 ? row : { ...row, line: { ...row.line, lineHeight: row.line.lineHeight + below } };
		});
		const gapAbove = rowGapAt(firstMeasureNo);
		const totalHeight =
			spaced.reduce((sum, r) => sum + r.line.lineHeight, 0) + (isSinglePart ? 0 : 10) + gapAbove;
		return {
			measureIndices: indices,
			firstMeasureNo,
			gapAbove,
			geometry,
			pageBreak: metrics[firstIdx]!.hasPageBreak,
			totalHeight,
			rows: spaced,
		};
	});
}

export interface SystemPagesConfig {
	rows: ExpandedPart[];
	/** 只有一個分部的分譜：沒有分部的外層群組，行距也不加寬。 */
	isSinglePart: boolean;
	/** 是否為總譜；總譜才會以群組標示，供拖動行距時整組移動。 */
	scoreView: boolean;
	/** 組行距（依組的第一小節號）與組內行距（依分部與小節號）。 */
	rowGapAt: (measureNo: number) => number;
	innerGapAt: (partIdx: number, measureNo: number) => number;
	/** 第一組以外的組向左移動的量（沒有子名稱時等於標籤欄寬）。 */
	laterSystemShift?: number;
	/** 樂譜主體的左邊界。 */
	staffStartX: number;
	/** 左側分部名稱的字級；分譜為 `null`，不標示也不留欄位。 */
	labelSize: number | null;
	widthFactors: MeasureWidthFactors | undefined;
	/** 行尾小節縮短的量（見 `layoutMeasureWidths`）。 */
	widthEnds: MeasureWidthFactors;
	lineStarts: LineStarts | undefined;
	/** 頁首左側的名稱。 */
	partLabel: string;
	defaultFooter: string;
}

/** 頁面文字（頁首頁尾）未指定位置時的預設 x 比例。 */
export const DEFAULT_PAGE_TEXT_X = 0.1;

/** 頁面文字（頁首頁尾）未指定位置時的預設 y 比例。 */
export const DEFAULT_PAGE_TEXT_Y = 0.92;
