import { formatChordName } from './chord-name';
import type { EditorSelection } from './editor';
import {
	GRACE_SIZE_RATIO,
	buildJianpuElements,
	JianpuElement,
	resolveEventDigits,
	UNDERLINE_MAP,
	type JianpuSizes,
} from './elements/jianpu-builder';
import {
	layoutBeats,
	LINE_COMPRESSION,
	measureVoiceWeight,
	mergedBeatsWidth,
	naturalWidth,
	type SpacingScale,
} from './elements/spacing';
import { sameBeamGroup, ticksPerBeat, type BeamMeta } from './elements/beaming';
import type { BeatElement } from './elements/beat-element';
import { stackAbove, techniqueMetrics, textMarkWidth, type MarkBox } from './elements/marks';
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
	renderArcCurve,
	type ArcSide,
	type PlacedStaffArc,
	type StaffArc,
} from './elements/staff-arcs';
import { partViewIndices, partViewName } from './grand-staff';
import { isMultiRest, measureColumns, restLength } from './multi-rest';
import { layoutStaffHits, type StaffHit } from './elements/staff-hits';
import { placeStaffMarks, type PlacedStaffMarks, type StaffMarkInput } from './elements/staff-marks';
import { renderTempoMark, tempoMarkWidth } from './elements/tempo-mark';
import { estimateTextWidth, formatLyricDisplayText } from './elements/text-metrics';
import {
	layoutMeasureWidths,
	type LineWidths,
	type MeasureLine,
	type MeasureWidthFactors,
} from './measure-widths';
import type { LineStarts } from './line-starts';
import type { MeasureBox } from './measure-selection';
import { createRestEvent } from './project-builder';
import { escapeXmlAttr as escapeXml, wrapSelectableGroup } from './selection-codec';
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
import { getStaffBuilder, isStaffPart, type StaffBuilder } from './staff-loader';
import {
	eventDurationTicks,
	resolveClef,
	keyAlter,
	keySignatureLabel,
	pitchToJianpu,
	resolveJianpuKey,
} from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	Clef,
	ElementStyle,
	GlobalMeasure,
	JianpuProject,
	MetaField,
	NoteEvent,
	Part,
	PartMeasure,
} from './types';

export const DEFAULT_PAGE_TEXT_X = 0.1;
export const DEFAULT_PAGE_TEXT_Y = 0.92;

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

function formatSpacedTitle(title: string): string {
	const trimmed = title.trim();
	if (trimmed.length === 2) return `${trimmed[0]}\u3000${trimmed[1]}`;
	return trimmed || '（未命名）';
}

export function measureBeats(events: NoteEvent[]): number {
	return events.reduce((acc, ev) => acc + eventDurationTicks(ev, 192), 0) / 192;
}

interface MeasureSlot {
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
interface StaffContext {
	builder: StaffBuilder;
	clef: Clef;
	/** 相對於 abcjs 原尺寸的倍率。 */
	scale: number;
	arcs: StaffArc[];
	/** 各弧線彎曲的方向；跨行時各行一致，須由前往後排版。 */
	arcSides: Map<StaffArc, ArcSide>;
}

/** 五線譜大小相對於音符字級的倍率；未單獨調整時為 1。 */
const staffSizeRatio = (st: ResolvedStyles): number => st.staff.size / st.note.size;

/** 五線譜上的演奏記號樣式，隨五線譜大小縮放。 */
const staffArticulationStyle = (st: ResolvedStyles): ElementStyle => ({
	...st.articulation,
	size: st.articulation.size * staffSizeRatio(st),
});

/**
 * 決定間距所用的字級：只有五線譜時取五線譜大小，混排時取較大者，空隙才會跟著圖形放大。
 */
function spacingStyles(st: ResolvedStyles, rows: ReadonlyArray<StaffContext | null>): ResolvedStyles {
	const sizes = rows.map((staff) => (staff ? st.staff.size : st.note.size));
	return { ...st, note: { ...st.note, size: Math.max(...sizes) } };
}

/** 預設音符字級下的固定尺寸，換算成目前字級。 */
const scaled = (value: number, noteScale: number): number => Number((value * noteScale).toFixed(2));

/** 小節左上方換調與速度標示的字級。 */
const changeMarkSize = (noteScale: number): number => scaled(9.5, noteScale);
/** 跳房線高於音符頂端的距離。 */
const voltaRise = (noteScale: number): number => 14 * noteScale;
/** 數字左緣到中心的距離，相對於音符字級。 */
const DIGIT_HALF_WIDTH = 0.25;
/** 弧線最高點高於端點音符頂端的距離。 */
const ARC_RISE = 8;

/** 音符上方已被占用的範圍，供轉調標示避開。 */
interface TopMark {
	left: number;
	topY: number;
}

/** 同一行、同一分部上方的記號；和弦名稱、跳房線與調號須等整行音符畫完才能決定高度。 */
interface RowTop {
	/** 各聲部上方已占用的範圍，供指法錯開。 */
	occupied: MarkBox[][];
	marks: TopMark[];
	/** 和弦名稱列目前的右緣；名稱可能超出小節線，後面小節的跳房線與調號也要避開。 */
	chordRight: number;
	finish: Array<(chordNameY: number) => void>;
}

const createRowTop = (): RowTop => ({ occupied: [], marks: [], chordRight: 0, finish: [] });

/** 整行音符畫完後，把和弦名稱排在同一高度，再放置跳房線與調號。 */
function finishRowTop(row: RowTop, noteScale: number): void {
	const y = Math.min(...row.marks.map((mark) => mark.topY)) - 2.5 * noteScale;
	for (const finish of row.finish) finish(y);
}

/** 一行的水平位置；總譜中由所有分部共用，因此同一拍點上下對齊。 */
interface LineGeometry {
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

interface LineLayout {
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
interface StaffLineGraphic {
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

interface PlacedNoteMeta extends BeamMeta {
	centerX: number;
	underlineLevels: number;
	/** 連音括弧顯示的數字；不屬於連音時為 `null`。 */
	tupletActual: number | null;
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

/** 音符最小寬總和超過行寬的一行。 */
export interface CrowdedLine {
	firstMeasureNo: number;
	lastMeasureNo: number;
}

export interface RenderSvgOptions {
	selected?: EditorSelection | null;
	invalidMeasures?: Set<number>;
	/** 大譜表各分部拍數不符的小節，以分部索引為鍵。 */
	invalidMeasuresByPart?: Map<number, Set<number>>;
	/** 排版後回報放不下的行；沒有時傳入空陣列。 */
	onCrowdedLines?: (lines: CrowdedLine[]) => void;
	/** 排版後回報每一行各小節的寬度，供拖動小節線使用。 */
	onMeasureLines?: (lines: MeasureLine[]) => void;
	/** 排版後回報每個小節在頁面上的位置，供選取小節使用。 */
	onMeasureBox?: (box: MeasureBox) => void;
}

export interface RenderScoreOptions {
	selected?: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
	/** 排版後回報放不下的行；沒有時傳入空陣列。 */
	onCrowdedLines?: (lines: CrowdedLine[]) => void;
	/** 排版後回報每一行各小節的寬度，供拖動小節線使用。 */
	onMeasureLines?: (lines: MeasureLine[]) => void;
	/** 排版後回報每個小節在頁面上的位置，供選取小節使用。 */
	onMeasureBox?: (box: MeasureBox) => void;
}

interface SlotTrackerState {
	prevKey: number | null;
	prevTs: string | null;
	prevStaff: StaffMeasure | null;
}

/** 取出影響占寬的字級。 */
function jianpuSizes(st: ResolvedStyles): JianpuSizes {
	return {
		note: st.note.size,
		chord: st.chord.size,
		accidental: st.accidental.size,
		lyric: st.lyric.size,
	};
}

function createMeasureSlot(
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
	const staffContent = staff ? createStaffContent(globalMeasure, partMeasure, staff, tracker) : null;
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
function createStaffContent(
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

/** 建立單一分部分譜的小節列表，數小節休止合併為一欄。 */
function buildVisibleSlots(
	globalMeasures: GlobalMeasure[],
	part: Part,
	sizes: JianpuSizes,
	staff: StaffContext | null,
): MeasureSlot[] {
	const tracker: SlotTrackerState = { prevKey: null, prevTs: null, prevStaff: null };
	return measureColumns(globalMeasures, [part]).map(({ globalMeasure, measures }) =>
		createMeasureSlot(globalMeasure, measures[0]!, part, tracker, sizes, false, staff),
	);
}

/** 建立總譜專用展開小節列表：將各分部之 `multiRest` 自動展開為逐小節全休止，使縱向小節一對一對齊。 */
function buildExpandedScoreSlots(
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
function changeMarkStack(slot: MeasureSlot, noteScale: number): number {
	const count = (slot.keyChangeLabel ? 1 : 0) + (slot.tempoChange ? 1 : 0);
	return count * (changeMarkSize(noteScale) + 2.5);
}

/** 換調與速度標示在行上方需要的高度，含為跳房線、指法與弧線讓開的空間。 */
function changeMarkHeight(slot: MeasureSlot, noteScale: number): number {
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
function chordNameHeight(slots: readonly MeasureSlot[], size: number, noteScale: number): number {
	const events = slots.flatMap((slot) => slot.partMeasure.voices[0]?.events ?? []);
	if (!events.some((e) => e.chordName)) return 0;
	const maxTechniques = Math.max(0, ...events.map((e) => e.techniques.length));
	const hasArc = events.some((e) => e.tieStart || e.slurStart.length > 0 || e.slurEnd.length > 0);
	const hasVolta = slots.some((slot) => slot.globalMeasure.volta);
	return size + (2.5 + maxTechniques * 10 + (hasVolta ? 10 : 0)) * noteScale + (hasArc ? ARC_RISE : 0);
}

/** 指法往上錯開或頂高跳房線時，行上方需要多留的高度；依單位寬估計間距。 */
function techniqueStackHeight(slot: MeasureSlot, unit: number, noteSize: number): number {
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

function computeLineLayoutMetrics(
	lineSlots: MeasureSlot[],
	styles: ResolvedStyles,
	layout: ResolvedLayout,
	geometry: LineGeometry,
	suppressLyrics = false,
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
		: Math.max(0, ...allEvents.flatMap((e) => e.lyrics.map((ly) => ly.verse)));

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
function staffLead(slots: readonly MeasureSlot[], index: number, { builder, scale }: StaffContext): number {
	return builder.measureStaffLead(slots[index]!.staff!.measure, showsTime(slots, index)) * scale;
}

/** 以該小節為行首時是否顯示拍號。 */
function showsTime(slots: readonly MeasureSlot[], index: number): boolean {
	const time = slots[index]!.globalMeasure.time.join('/');
	return index === 0 || slots[index - 1]!.globalMeasure.time.join('/') !== time;
}

/** 以指定小節為行首時，所有五線譜分部中最寬的譜號、調號與拍號；沒有五線譜時為 0。 */
function maxStaffLead(rows: readonly LineSource[], index: number): number {
	return Math.max(0, ...rows.map(({ slots, staff }) => (staff ? staffLead(slots, index, staff) : 0)));
}

/**
 * 計算一行的水平位置，並把所有分部的拍點寫入各元素的 `x`。
 *
 * @param rows 這一行各分部的小節
 */
function layoutLineGeometry(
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
function pickLineSlots(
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
function layoutStaffLine(
	slots: MeasureSlot[],
	styles: ResolvedStyles,
	layout: ResolvedLayout,
	geometry: LineGeometry,
	context: StaffContext,
	{ staffX, showTime, suppressLyrics }: { staffX: number; showTime: boolean; suppressLyrics: boolean },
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
		Math.max(0, ...verses) * (styles.lyric.size + layout.lyricSpacing);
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
function staffChordNameHeight(slots: readonly MeasureSlot[], size: number, noteScale: number): number {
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
function layoutStaffMarks(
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
		articulationScale: articulationScale(articulation),
		measureHeight: (event) => -renderArticulationsAndTremolo(0, 0, event, articulation).topY,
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
interface MeasureMetric {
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

interface BrokenLine {
	indices: number[];
	measures: Array<{ weight: number; minWidth: number }>;
	crowded: boolean;
}

/** 小節開頭標示與右側留白在最緊時的單位寬，與行寬可壓縮的極限一致。 */
const minHeaderUnit = (noteScale: number): number => noteScale / LINE_COMPRESSION;

const REPEAT_START_UNITS = 8;
const MIN_CONTENT_WIDTH = 12;
const MEASURE_END_UNITS = 4;
const REPEAT_END_UNITS = 8;
/** 反覆結束的圓點左緣到小節線的距離，另加與音符的間隙。 */
const REPEAT_END_WIDTH = 9.2;

/** 小節右緣保留的寬度；反覆結束的圓點畫在小節線左側，須另外保留。 */
function measureEndWidth(slot: MeasureSlot, headerUnit: number): number {
	if (slot.globalMeasure.barRight !== 'repeatEnd') return MEASURE_END_UNITS * headerUnit;
	return Math.max((MEASURE_END_UNITS + REPEAT_END_UNITS) * headerUnit, REPEAT_END_WIDTH);
}

function spacingScale(st: ResolvedStyles, slots: readonly MeasureSlot[]): SpacingScale {
	return {
		noteScale: st.note.size / DEFAULT_NOTE_SIZE,
		lyricSize: st.lyric.size,
		// 數字的字寬含兩側空白，音符頭則會直接壓到小節線
		clearEnd: slots.some((slot) => slot.staff !== null || slot.globalMeasure.barRight === 'repeatEnd'),
	};
}

/** 一個小節的所有聲部不重疊所需的寬度，不含開頭標示。 */
function minContentWidth(slots: readonly MeasureSlot[], scale: SpacingScale): number {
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
const DASH_HALF_WIDTH = 3.5;
/** 數字筆畫的半寬與字級的比例。 */
const DIGIT_HALF_RATIO = 0.25;
/** 增時線與前後音符的最小間隙（預設字級）。 */
const DASH_GAP = 1;

/** 增時線與前後音符都不相碰的最小單位寬；沒有增時線時為 0。 */
function dashClearUnit(slots: readonly MeasureSlot[], noteScale: number): number {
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
function dashClearExtra(slots: readonly MeasureSlot[], scale: SpacingScale): number {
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
const startsLine = ({ firstNo, lastNo }: MeasureMetric, lineStarts: LineStarts): boolean =>
	lineStarts.some((no) => no >= firstNo && no <= lastNo);

/** 判斷下一個小節是否要換到新的一行。 */
function shouldBreakLine(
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
function sourceLineEnd(metrics: readonly MeasureMetric[], start: number, lineWidth: number): number {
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
function breakLines(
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
function layoutLineWidths(
	lines: readonly BrokenLine[],
	metrics: readonly MeasureMetric[],
	usableWidth: number,
	leadWidth: (index: number) => number,
	noteScale: number,
	factors: MeasureWidthFactors | undefined,
): LineWidths[] {
	return lines.map(({ indices, measures }) =>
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
			usableWidth - leadWidth(indices[0]!),
			factors,
		),
	);
}

/** 列出放不下的行，供介面提示。 */
function crowdedLines(lines: readonly BrokenLine[], metrics: readonly MeasureMetric[]): CrowdedLine[] {
	return lines
		.filter((line) => line.crowded)
		.map(({ indices }) => ({
			firstMeasureNo: metrics[indices[0]!]!.firstNo,
			lastMeasureNo: metrics[indices[indices.length - 1]!]!.lastNo,
		}));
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

/** 演奏記號相對於預設字級的倍率。 */
const articulationScale = (style: ElementStyle): number => Math.max(0.5, style.size / DEFAULT_NOTE_SIZE);

function renderArticulationsAndTremolo(
	centerX: number,
	startTopY: number,
	ev: NoteEvent,
	artStyle: ElementStyle,
	ctx?: SelectableNoteCtx,
): { svg: string; topY: number } {
	const parts: string[] = [];
	let topY = startTopY;
	const sc = articulationScale(artStyle);
	const stroke = svgColor(artStyle.color);
	const artFont = escapeXml(artStyle.font);
	const artItalic = artStyle.italic ? ' font-style="italic"' : '';
	const artBold = artStyle.bold ? ' font-weight="700"' : '';

	const strokeWidth09 = Number((0.9 * sc).toFixed(2));
	const strokeWidth10 = Number((1.0 * sc).toFixed(2));
	const strokeWidth08 = Number((0.8 * sc).toFixed(2));

	const wrapAttr = (inner: string, attr: string): string => {
		if (!ctx) return inner;
		return wrapSelectableGroup(
			inner,
			{
				kind: 'articulation',
				partIdx: ctx.partIdx,
				measureNo: ctx.measureNo,
				voiceIdx: ctx.voiceIdx,
				eventIdx: ctx.evIdx,
				attr,
			},
			ctx.selected,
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

	if (arts.includes('marcato')) {
		const mTop = topY - 8.5 * sc;
		const mBottom = topY - 2 * sc;
		const mHit = `<rect x="${(centerX - 5 * sc).toFixed(1)}" y="${(mTop - 1.5 * sc).toFixed(1)}" width="${(10 * sc).toFixed(1)}" height="${(9 * sc).toFixed(1)}" fill="transparent" />`;
		const mPath = `<path d="M ${(centerX - 3.5 * sc).toFixed(1)} ${mBottom.toFixed(1)} L ${centerX.toFixed(1)} ${mTop.toFixed(1)} L ${(centerX + 3.5 * sc).toFixed(1)} ${mBottom.toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth10}" stroke-linejoin="miter" />`;
		parts.push(wrapAttr(mHit + mPath, 'marcato'));
		topY -= 9.5 * sc;
	}

	if (arts.includes('fermata')) {
		const fHit = `<rect x="${(centerX - 6 * sc).toFixed(1)}" y="${(topY - 11 * sc).toFixed(1)}" width="${(12 * sc).toFixed(1)}" height="${(10 * sc).toFixed(1)}" fill="transparent" />`;
		const fParts =
			fHit +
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

/** 繪製連接上下兩行的反覆開始記號，只有粗細兩條直線。 */
function renderRepeatStartConnector(x: number, top: number, bottom: number): string {
	return renderLeftBarline(x, top, bottom, 'repeatStart').replace(/<circle[^>]*\/>/g, '');
}

/** 繪製連接上下兩行的小節線；反覆記號只延伸直線，圓點留在各行。 */
function renderBarlineConnector(x: number, top: number, bottom: number, kind: BarLineRight): string {
	return renderRightBarline(x, top, bottom, kind === 'repeatEnd' ? 'final' : kind);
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
	const hitX = side === 'left' ? x - 1.5 : x - 4;
	const hitRect = `<rect x="${hitX.toFixed(1)}" y="${top.toFixed(1)}" width="5.5" height="${Math.max(8, bottom - top).toFixed(1)}" fill="transparent" />`;
	return wrapSelectableGroup(`${hitRect}${barSvg}`, { kind: 'barline', partIdx, measureNo, side }, selected);
}

/** 為曲名、編曲、分部名、段落、速度或頁尾等欄位加上可雙擊改字外框標記。 */
function wrapMetaSvg(
	innerSvg: string,
	partIdx: number,
	field: MetaField,
	selected?: EditorSelection | null,
	measureNo?: number,
): string {
	return wrapSelectableGroup(innerSvg, { kind: 'meta', partIdx, field, measureNo }, selected);
}

/** 繪製一列指法文字並加上可點選外框標記。 */
function renderTechniqueText(
	centerX: number,
	bottom: number,
	text: string,
	index: number,
	noteSize: number,
	ctx: SelectableNoteCtx,
): string {
	const { size, gap } = techniqueMetrics(noteSize);
	return wrapSelectableGroup(
		`<text x="${centerX.toFixed(1)}" y="${(bottom - 2 * gap).toFixed(1)}" text-anchor="middle" font-family="'Microsoft JhengHei', sans-serif" font-size="${size}" fill="#333">${escapeXml(text)}</text>`,
		{
			kind: 'technique',
			partIdx: ctx.partIdx,
			measureNo: ctx.measureNo,
			voiceIdx: ctx.voiceIdx,
			eventIdx: ctx.evIdx,
			index,
		},
		ctx.selected,
	);
}

/** 由下往上堆疊指法文字；與鄰近音符的記號或指法重疊時再往上錯開。 */
function renderTechniquesSvg(
	centerX: number,
	startTopY: number,
	ev: NoteEvent,
	noteSize: number,
	occupied: MarkBox[],
	ctx: SelectableNoteCtx,
): { svg: string; topY: number } {
	const { size, rowHeight, gap } = techniqueMetrics(noteSize);
	const parts: string[] = [];
	let topY = startTopY;
	ev.techniques.forEach((tech, tIdx) => {
		const half = (estimateTextWidth(tech, size) + gap) / 2;
		const bottom = stackAbove(occupied, {
			left: centerX - half,
			right: centerX + half,
			bottom: topY,
			height: rowHeight,
		});
		parts.push(renderTechniqueText(centerX, bottom, tech, tIdx, noteSize, ctx));
		topY = bottom - rowHeight;
	});
	return { svg: parts.join(''), topY };
}

function renderGraceSvg(
	centerX: number,
	baselineY: number,
	fontSize: number,
	ev: NoteEvent,
	effectiveKey: number,
	part: Part,
	targetMainX: number,
	accStyle: ElementStyle,
): string {
	const graceSize = Number((fontSize * GRACE_SIZE_RATIO).toFixed(1));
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
	const multiSpan = position === 'lineEnd' ? restLength(slot.partMeasure) - 1 : 0;
	const displayNo = anchorMeasureNo + multiSpan;
	const enclosure = layout.measureNoEnclosure;
	const label = enclosure === 'paren' ? `(${displayNo})` : String(displayNo);

	const baseOffset =
		position === 'lineStart' ? layout.measureNoOffset.lineStart : layout.measureNoOffset.lineEnd;
	const anchorOffset = slot.partMeasure.measureNoOffset;
	const defaultY = slot.globalMeasure.volta
		? Math.min(barTop - 4, baselineY - noteSize - voltaRise(noteSize / DEFAULT_NOTE_SIZE) - 4)
		: barTop - 4;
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
	return wrapSelectableGroup(inner, { kind: 'measureNo', partIdx, measureNo: anchorMeasureNo }, selected);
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
	beats: MeasureBeatLayout;
	lineY: number;
	lineHeight: number;
	baselineY: number;
	barTop: number;
	barBottom: number;
	pageIdx: number;
	lineIdx: number;
	selected: EditorSelection | null;
	invalidMeasures?: Set<number>;
	onMeasureBox?: RenderScoreOptions['onMeasureBox'];
	suppressLyrics?: boolean;
	showSectionVolta?: boolean;
	isLineStart: boolean;
	rowTop: RowTop;
	/** 該行的五線譜圖形；簡譜為 `null`。 */
	staff: StaffLineGraphic | null;
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
	els: string[];
}

/** 一個小節的內容區與拍點，總譜中由所有分部共用。 */
interface MeasureBeatLayout {
	/** 小節開頭標示每單位的寬度。 */
	headerUnit: number;
	contentX: number;
	contentWidth: number;
	/** 每單位時值權重對應的寬度。 */
	beatUnit: number;
}

interface MeasureNoteScales {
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

/** 產生單一休止符 `0` 文字節點，供 `rest` 與二分／全休止符 `rest0` 共用。 */
function renderRestZeroText(centerX: number, baselineY: number, noteStyle: ElementStyle): string {
	return `<text x="${centerX.toFixed(1)}" y="${baselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(noteStyle)}>0</text>`;
}

/** 簡譜行中拍號變更占用的單位數。 */
const TIME_CHANGE_UNITS = 11;

/** 小節開頭標示占用的單位數，須與 `renderMeasureSlotHeader` 的繪製位置一致。 */
function measureHeaderUnits(slot: MeasureSlot, midLineRepeatStart: boolean): number {
	return 4 + (midLineRepeatStart ? REPEAT_START_UNITS : 0) + (slot.inlineTimeChange ? TIME_CHANGE_UNITS : 0);
}

/** 五線譜的調號與拍號變更超出簡譜拍號的寬度；兩者上下並排，只需補足差額。 */
function extraSignatureWidth(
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
function layoutMeasureBeats(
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

/**
 * 繪製單一小節左側標頭元素（段落標題、行中反覆線、拍號變更），
 * 並計算後續聲部音符群組的水平起始位移量。
 *
 * @param ctx 單小節渲染上下文
 * @param measureNo 目標小節號
 * @param noteScale 音符字級縮放比例
 * @returns 聲部音符區的起始 X 位移量（相對於 `measureX0`）
 */
function renderMeasureSlotHeader(ctx: RenderMeasureSlotContext, measureNo: number, noteScale: number): void {
	const {
		slot,
		partIndex,
		measureX0,
		beats: { headerUnit: unit },
		lineY,
		baselineY,
		barTop,
		barBottom,
		st,
		selected,
		showSectionVolta = true,
		els,
	} = ctx;
	const fontSize = st.note.size;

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
	let contentOffset = 4 * unit;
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
		contentOffset += REPEAT_START_UNITS * unit;
	}
	if (slot.inlineTimeChange) {
		const tsX = measureX0 + contentOffset;
		els.push(
			`<text x="${(tsX + 3.5 * noteScale).toFixed(1)}" y="${(baselineY - 5 * noteScale).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${scaled(7.5, noteScale)}" font-weight="700" fill="#111">${escapeXml(slot.globalMeasure.time[0])}</text>`,
		);
		els.push(
			`<line x1="${tsX.toFixed(1)}" y1="${(baselineY - 3.5 * noteScale).toFixed(1)}" x2="${(tsX + 7 * noteScale).toFixed(1)}" y2="${(baselineY - 3.5 * noteScale).toFixed(1)}" stroke="#111" stroke-width="0.6" />`,
		);
		els.push(
			`<text x="${(tsX + 3.5 * noteScale).toFixed(1)}" y="${(baselineY + 4 * noteScale).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${scaled(7.5, noteScale)}" font-weight="700" fill="#111">${escapeXml(slot.globalMeasure.time[1])}</text>`,
		);
	}
}

/**
 * 記錄並更新音符／和弦事件上的連結線（tie）與圓滑線（slur）端點座標。
 */
function trackEventTiesAndSlurs(params: {
	ev: NoteEvent;
	partIndex: number;
	voiceIdx: number;
	evIdx: number;
	measureNo: number;
	pageIdx: number;
	lineIdx: number;
	centerX: number;
	topY: number;
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
}): void {
	const {
		ev,
		partIndex,
		voiceIdx,
		evIdx,
		measureNo,
		pageIdx,
		lineIdx,
		centerX,
		topY,
		slurEndpoints,
		pendingTieByPartVoice,
		autoTieSeqRef,
	} = params;
	const tieKey = `${partIndex}:${voiceIdx}`;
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
		entry.start = { pageIdx, lineIdx, x: centerX, y: topY - 2, measureNo, voiceIdx, eventIdx: evIdx };
		slurEndpoints.set(scopedKey, entry);
	}
	for (const sid of ev.slurEnd) {
		const scopedKey = `${partIndex}:${sid}`;
		const entry = slurEndpoints.get(scopedKey) ?? { partIdx: partIndex, rawId: sid };
		entry.end = { pageIdx, lineIdx, x: centerX, y: topY - 2, measureNo, voiceIdx, eventIdx: evIdx };
		slurEndpoints.set(scopedKey, entry);
	}
}

/**
 * 繪製單一聲部的八分／十六分等減時線群組與三連音括弧，並回傳更新後的聲部底部 Y 座標。
 */
function renderVoiceUnderlinesAndTuplets(params: {
	placedNotes: PlacedNoteMeta[];
	rowBaselineY: number;
	initVoiceBottomY: number;
	underlineLevelsLimit: number;
	scales: MeasureNoteScales;
	els: string[];
}): number {
	const { placedNotes, rowBaselineY, initVoiceBottomY, underlineLevelsLimit, scales, els } = params;
	const { noteScale, noteColor, underlineWidth, halfDigit } = scales;
	let voiceBottomY = initVoiceBottomY;

	for (let lv = 0; lv < underlineLevelsLimit; lv += 1) {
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
				if (nextItem.underlineLevels <= lv || !sameBeamGroup(curItem, nextItem)) {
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

	// 同一小節的連音括弧排在同一高度
	const ty = voiceBottomY + 4 * noteScale;
	let tupletIdx = 0;
	while (tupletIdx < placedNotes.length) {
		const first = placedNotes[tupletIdx]!;
		if (first.tupletActual === null || !first.tupletKey) {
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
		const midX = (tx0 + tx1) / 2;
		els.push(
			`<path d="M ${tx0.toFixed(1)} ${(ty - 3 * noteScale).toFixed(1)} V ${ty.toFixed(1)} H ${(midX - 5 * noteScale).toFixed(1)} M ${(midX + 5 * noteScale).toFixed(1)} ${ty.toFixed(1)} H ${tx1.toFixed(1)} V ${(ty - 3 * noteScale).toFixed(1)}" fill="none" stroke="${noteColor}" stroke-width="0.7" />`,
		);
		els.push(
			`<text x="${midX.toFixed(1)}" y="${(ty + 2.5 * noteScale).toFixed(1)}" text-anchor="middle" font-family="'Times New Roman', serif" font-size="${scaled(8.5, noteScale)}" font-style="italic" font-weight="700" fill="${noteColor}">${escapeXml(first.tupletActual)}</text>`,
		);
		voiceBottomY = ty + 5 * noteScale;
		tupletIdx = endIdx + 1;
	}

	return voiceBottomY;
}

/**
 * 繪製音符與和弦事件的簡譜數字、升降記號、高音點與低音點，回傳事件上方 `topY` 與更新後的聲部底部高度。
 */
function renderVoiceMainNoteDigits(params: {
	ev: NoteEvent;
	part: Part;
	partIndex: number;
	measureNo: number;
	voiceIdx: number;
	evIdx: number;
	effectiveKey: number;
	prevAccByPitch: Map<string, number>;
	centerX: number;
	rowBaselineY: number;
	underlineLevels: number;
	voiceBottomY: number;
	st: ResolvedStyles;
	scales: MeasureNoteScales;
	selected: EditorSelection | null;
	els: string[];
}): { topY: number; voiceBottomY: number } {
	const {
		ev,
		part,
		partIndex,
		measureNo,
		voiceIdx,
		evIdx,
		effectiveKey,
		prevAccByPitch,
		centerX,
		rowBaselineY,
		underlineLevels,
		st,
		scales,
		selected,
		els,
	} = params;
	const { fontSize, noteScale, noteColor, dotRadius, keyScaleAlter } = scales;
	let topY = rowBaselineY - fontSize * 0.9;
	let voiceBottomY = params.voiceBottomY;

	if (ev.type === 'rest') {
		els.push(
			wrapSelectableGroup(
				renderRestZeroText(centerX, rowBaselineY, st.note),
				{ kind: 'pitch', partIdx: partIndex, measureNo, voiceIdx, eventIdx: evIdx, pitchIdx: 0 },
				selected,
			),
		);
		return { topY, voiceBottomY };
	}

	let curNoteY = rowBaselineY;
	let prevHighDots = 0;
	let bottomLowDots = 0;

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
				idx === 0 ? st.accidental.size : Number((st.accidental.size * (toneSize / fontSize)).toFixed(1));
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
		els.push(
			wrapSelectableGroup(
				pitchParts.join(''),
				{ kind: 'pitch', partIdx: partIndex, measureNo, voiceIdx, eventIdx: evIdx, pitchIdx: idx },
				selected,
			),
		);
		topY = curNoteY - toneSize * 0.88 - highDots * 2.8 * noteScale;
		prevHighDots = highDots;
		if (digit.octave < 0 && idx === 0) bottomLowDots = -digit.octave;
	});

	for (let d = 0; d < bottomLowDots; d += 1) {
		const dotY = rowBaselineY + 2.5 * noteScale + underlineLevels * 2.6 * noteScale + d * 2.8 * noteScale;
		els.push(
			`<circle cx="${centerX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="${dotRadius}" fill="${noteColor}" />`,
		);
		voiceBottomY = Math.max(voiceBottomY, dotY + 2 * noteScale);
	}
	return { topY, voiceBottomY };
}

/**
 * 繪製單一小節內指定聲部的完整音符／休止符／數小節休止／倚音／延音線、表情與演奏記號，並繪出減時線與三連音。
 *
 * @returns 該聲部完成繪製後的底部 Y 座標
 */
function renderMeasureVoiceRow(params: {
	elements: JianpuElement[];
	voiceIdx: number;
	part: Part;
	partIndex: number;
	measureNo: number;
	effectiveKey: number;
	contentX: number;
	contentWidth: number;
	beatUnit: number;
	rowBaselineY: number;
	pageIdx: number;
	lineIdx: number;
	st: ResolvedStyles;
	scales: MeasureNoteScales;
	selected: EditorSelection | null;
	eventCenterXByIdx: Map<number, number>;
	topMarks: TopMark[];
	/** 同一行、同一聲部上方已占用的範圍，供指法錯開。 */
	occupiedAbove: MarkBox[];
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
	els: string[];
}): number {
	const {
		elements,
		voiceIdx,
		part,
		partIndex,
		measureNo,
		effectiveKey,
		contentX,
		contentWidth,
		beatUnit,
		rowBaselineY,
		pageIdx,
		lineIdx,
		st,
		scales,
		selected,
		eventCenterXByIdx,
		topMarks,
		occupiedAbove,
		slurEndpoints,
		pendingTieByPartVoice,
		autoTieSeqRef,
		els,
	} = params;
	const { fontSize, noteScale, noteColor, augRadius, dashLen, dashStroke, ticksPerBeat } = scales;
	const prevAccByPitch = new Map<string, number>();
	let onsetTicks = 0;
	let tupletOrdinal = 0;
	const placedNotes: PlacedNoteMeta[] = [];
	let voiceBottomY = rowBaselineY + 8 * noteScale;
	/** 指法須等所有音符與演奏記號的高度確定後才能放置。 */
	const pendingTops: Array<{ ev: NoteEvent; centerX: number; topY: number; noteCtx: SelectableNoteCtx }> = [];
	const renderedRest0ArtEvents = new Set<number>();

	elements.forEach((element, elIdx) => {
		const centerX = element.x;
		if (element.kind === 'multi') {
			const barLeftX = contentX + 4;
			const barRightX = contentX + contentWidth - 4;
			els.push(
				`<rect x="${barLeftX.toFixed(1)}" y="${(rowBaselineY - 6 * noteScale).toFixed(1)}" width="${Math.max(4, barRightX - barLeftX).toFixed(1)}" height="${scaled(4, noteScale)}" fill="${noteColor}" />`,
			);
			els.push(
				`<line x1="${barLeftX.toFixed(1)}" y1="${(rowBaselineY - 9 * noteScale).toFixed(1)}" x2="${barLeftX.toFixed(1)}" y2="${(rowBaselineY + noteScale).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
			);
			els.push(
				`<line x1="${barRightX.toFixed(1)}" y1="${(rowBaselineY - 9 * noteScale).toFixed(1)}" x2="${barRightX.toFixed(1)}" y2="${(rowBaselineY + noteScale).toFixed(1)}" stroke="${noteColor}" stroke-width="0.9" />`,
			);
			els.push(
				`<text x="${centerX.toFixed(1)}" y="${(rowBaselineY - 10 * noteScale).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${scaled(10, noteScale)}" font-weight="700" fill="${noteColor}">${escapeXml(element.multiRest ?? '')}</text>`,
			);
		} else if (element.kind === 'grace' && element.event) {
			if (
				element.eventIndex !== undefined &&
				(voiceIdx === 0 || !eventCenterXByIdx.has(element.eventIndex))
			) {
				eventCenterXByIdx.set(element.eventIndex, centerX);
			}
			const nextMain = elements.slice(elIdx + 1).find((el) => el.kind === 'note');
			const nextMainX = nextMain ? nextMain.x : centerX + Math.max(8, naturalWidth(element, beatUnit));
			const graceSize = fontSize * GRACE_SIZE_RATIO;
			occupiedAbove.push({
				left: centerX - graceSize * 0.34,
				right: nextMainX,
				top: rowBaselineY - fontSize * 0.48 - graceSize * 1.15,
				bottom: rowBaselineY,
			});
			const graceSvg = renderGraceSvg(
				centerX,
				rowBaselineY,
				fontSize,
				element.event,
				effectiveKey,
				part,
				nextMainX,
				st.accidental,
			);
			topMarks.push({ left: centerX - fontSize * 0.5, topY: rowBaselineY - fontSize * 1.4 });
			if (element.eventIndex !== undefined) {
				els.push(
					wrapSelectableGroup(
						graceSvg,
						{
							kind: 'pitch',
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							eventIdx: element.eventIndex,
							pitchIdx: 0,
						},
						selected,
					),
				);
			} else {
				els.push(graceSvg);
			}
		} else if (element.kind === 'rest0') {
			const rest0Text = renderRestZeroText(centerX, rowBaselineY, st.note);
			if (element.eventIndex !== undefined) {
				if (voiceIdx === 0 && !eventCenterXByIdx.has(element.eventIndex)) {
					eventCenterXByIdx.set(element.eventIndex, centerX);
				}
				els.push(
					wrapSelectableGroup(
						rest0Text,
						{
							kind: 'pitch',
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							eventIdx: element.eventIndex,
							pitchIdx: 0,
						},
						selected,
					),
				);
				if (element.event && !renderedRest0ArtEvents.has(element.eventIndex)) {
					renderedRest0ArtEvents.add(element.eventIndex);
					const artRes = renderArticulationsAndTremolo(
						centerX,
						rowBaselineY - fontSize * 0.9,
						element.event,
						st.articulation,
						{
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							evIdx: element.eventIndex,
							selected,
						},
					);
					if (artRes.svg) els.push(artRes.svg);
					topMarks.push({ left: centerX - fontSize * 0.5, topY: artRes.topY });
				}
			} else {
				els.push(rest0Text);
			}
		} else if (element.kind === 'dash') {
			const dashY = rowBaselineY - fontSize * 0.35;
			const dashLine = `<line x1="${(centerX - dashLen).toFixed(1)}" y1="${dashY.toFixed(1)}" x2="${(centerX + dashLen).toFixed(1)}" y2="${dashY.toFixed(1)}" stroke="${noteColor}" stroke-width="${dashStroke}" />`;
			if (element.eventIndex !== undefined) {
				els.push(
					wrapSelectableGroup(
						dashLine,
						{
							kind: 'pitch',
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							eventIdx: element.eventIndex,
							pitchIdx: 0,
						},
						selected,
					),
				);
			} else {
				els.push(dashLine);
			}
		} else if (element.event) {
			const ev = element.event;
			const evIdx = element.eventIndex ?? 0;
			if (voiceIdx === 0 || !eventCenterXByIdx.has(evIdx)) eventCenterXByIdx.set(evIdx, centerX);
			const underlineLevels = UNDERLINE_MAP[ev.duration];
			const beatIndex = Math.floor(onsetTicks / ticksPerBeat);
			let tupletKey: string | null = null;
			if (ev.tuplet) {
				tupletKey = ev.tuplet.id || `auto-${Math.floor(tupletOrdinal / ev.tuplet.actual)}`;
				tupletOrdinal += 1;
			}
			onsetTicks += eventDurationTicks(ev, 192);

			const digitRes = renderVoiceMainNoteDigits({
				ev,
				part,
				partIndex,
				measureNo,
				voiceIdx,
				evIdx,
				effectiveKey,
				prevAccByPitch,
				centerX,
				rowBaselineY,
				underlineLevels,
				voiceBottomY,
				st,
				scales,
				selected,
				els,
			});
			let topY = digitRes.topY;
			voiceBottomY = digitRes.voiceBottomY;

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

			occupiedAbove.push({
				left: centerX - fontSize * 0.4,
				right: centerX + fontSize * 0.4,
				top: topY,
				bottom: rowBaselineY,
			});
			pendingTops.push({ ev, centerX, topY, noteCtx });

			placedNotes.push({
				centerX,
				underlineLevels,
				beatIndex,
				tupletActual: ev.tuplet?.actual ?? null,
				tupletKey,
				beam: ev.beam,
			});
		}
	});

	for (const { ev, centerX, topY: noteTopY, noteCtx } of pendingTops) {
		const { svg, topY } = renderTechniquesSvg(centerX, noteTopY, ev, fontSize, occupiedAbove, noteCtx);
		if (svg) els.push(svg);
		const { size } = techniqueMetrics(fontSize);
		const techniqueWidth = Math.max(0, ...ev.techniques.map((text) => estimateTextWidth(text, size)));
		const hasArc = ev.tieStart || ev.slurStart.length > 0 || ev.slurEnd.length > 0;
		topMarks.push({
			left: centerX - Math.max(fontSize * 0.5, techniqueWidth / 2),
			topY: hasArc ? topY - ARC_RISE : topY,
		});
		trackEventTiesAndSlurs({
			ev,
			partIndex,
			voiceIdx,
			evIdx: noteCtx.evIdx,
			measureNo,
			pageIdx,
			lineIdx,
			centerX,
			topY,
			slurEndpoints,
			pendingTieByPartVoice,
			autoTieSeqRef,
		});
	}

	const maxUnderlineLevels = Math.max(0, ...placedNotes.map((p) => p.underlineLevels));
	return renderVoiceUnderlinesAndTuplets({
		placedNotes,
		rowBaselineY,
		initVoiceBottomY: voiceBottomY,
		underlineLevelsLimit: maxUnderlineLevels,
		scales,
		els,
	});
}

/**
 * 繪製單一小節下方的力度、表情文字、小節錨定插入文字與多段歌詞。
 *
 * @param ctx 單小節渲染上下文
 * @param measureNo 目標小節號
 * @param maxSlotBottomY 音符與點線最底 Y 座標
 * @param eventCenterXByIdx 主聲部事件中心 X 對照表
 */
function renderMeasureAnnotationsAndLyrics(
	ctx: RenderMeasureSlotContext,
	measureNo: number,
	maxSlotBottomY: number,
	eventCenterXByIdx: ReadonlyMap<number, number>,
): void {
	const {
		project,
		part,
		partIndex,
		slot,
		measureX0,
		baselineY,
		st,
		lyCfg,
		suppressLyrics = false,
		selected,
		els,
	} = ctx;
	const lyricSize = st.lyric.size;
	let bottomTextY = maxSlotBottomY + 10;

	if (slot.partMeasure.dynamics.length > 0) {
		let rowDynMax = st.dynamics.size;
		slot.partMeasure.dynamics.forEach((dyn, dIdx) => {
			const x = (eventCenterXByIdx.get(dyn.at) ?? measureX0 + 8) + (dyn.offset?.dx ?? 0);
			const y = bottomTextY + (dyn.offset?.dy ?? 0);
			const size = dyn.size ?? st.dynamics.size;
			const width = Math.max(estimateTextWidth(dyn.text, size), 8);
			if (typeof dyn.size === 'number' && Number.isFinite(dyn.size) && dyn.size > rowDynMax) {
				rowDynMax = dyn.size;
			}
			els.push(
				wrapSelectableGroup(
					`<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.dynamics, dyn.size)}>${escapeXml(dyn.text)}</text>` +
						`<rect x="${(x - width / 2).toFixed(1)}" y="${(y - size * 0.9).toFixed(1)}" width="${width.toFixed(1)}" height="${(size * 1.2).toFixed(1)}" fill="transparent" />`,
					{ kind: 'text', partIdx: partIndex, measureNo, source: 'dynamics', index: dIdx },
					selected,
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
			els.push(
				wrapSelectableGroup(
					`<text x="${tx.toFixed(1)}" y="${bottomTextY.toFixed(1)}" ${styleAttrs(st.expression, txt.size)}>${escapeXml(txt.text)}</text>`,
					{ kind: 'text', partIdx: partIndex, measureNo, source: 'measureText', index: tIdx },
					selected,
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
		els.push(
			wrapSelectableGroup(
				`<text x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`,
				{ kind: 'text', partIdx: partIndex, measureNo, source: 'inserted', index: itIdx },
				selected,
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
				els.push(
					wrapSelectableGroup(
						`${hitRect}<text x="${lx.toFixed(1)}" y="${lyY.toFixed(1)}" text-anchor="middle" ${styleAttrs(st.lyric)}>${escapeXml(displayText)}</text>`,
						{ kind: 'lyric', partIdx: partIndex, measureNo, voiceIdx: 0, eventIdx: evIdx, verse: ly.verse },
						selected,
					),
				);
			}
		});
	}
}

/** 標示和弦名稱，左緣對齊數字左側且不推動音符；回傳占用的範圍供跳房線與調號避開，不含使用者拖動的偏移。 */
function renderChordNames(
	ctx: RenderMeasureSlotContext,
	measureNo: number,
	y: number,
	eventCenterXByIdx: ReadonlyMap<number, number>,
): TopMark[] {
	const { slot, partIndex, st, selected, els, rowTop, measureX0 } = ctx;
	const { size } = st.chordName;
	const topY = y - size * 0.8;
	const marks: TopMark[] = rowTop.chordRight > measureX0 ? [{ left: measureX0, topY }] : [];
	(slot.partMeasure.voices[0]?.events ?? []).forEach((ev, eventIdx) => {
		const centerX = eventCenterXByIdx.get(eventIdx);
		if (!ev.chordName || ev.grace || centerX === undefined) return;
		const label = formatChordName(ev.chordName);
		const left = centerX - (ctx.staff ? st.staff.size : st.note.size) * DIGIT_HALF_WIDTH;
		const width = textMarkWidth('chordName', label, size);
		const x = left + (ev.chordNameOffset?.dx ?? 0);
		const textY = y + (ev.chordNameOffset?.dy ?? 0);
		// SVG 會合併連續空白，改用不換行空白保留使用者輸入的間隔
		const text = escapeXml(label.replaceAll(' ', '\u00a0'));
		els.push(
			wrapSelectableGroup(
				`<text x="${x.toFixed(1)}" y="${textY.toFixed(1)}" text-anchor="start" ${styleAttrs(st.chordName)}>${text}</text>` +
					`<rect x="${x.toFixed(1)}" y="${(textY - size * 0.9).toFixed(1)}" width="${width.toFixed(1)}" height="${(size * 1.1).toFixed(1)}" fill="transparent" />`,
				{ kind: 'chordName', partIdx: partIndex, measureNo, voiceIdx: 0, eventIdx },
				selected,
			),
		);
		marks.push({ left, topY });
		rowTop.chordRight = Math.max(rowTop.chordRight, left + width);
	});
	return marks;
}

/** 繪製跳房線與數字，有較高的記號時往上讓開；回傳線的高度，沒有跳房時為 `null`。 */
function renderVolta(ctx: RenderMeasureSlotContext, topMarks: readonly TopMark[]): number | null {
	const { slot, measureX0, measureWidth, baselineY, st, showSectionVolta = true, els } = ctx;
	const { volta } = slot.globalMeasure;
	if (!showSectionVolta || !volta) return null;
	const noteScale = st.note.size / DEFAULT_NOTE_SIZE;
	const label = `${volta}.`;
	const size = scaled(8, noteScale);
	const labelRight = measureX0 + 4 + estimateTextWidth(label, size) + 2 * noteScale;
	const y = Math.min(
		baselineY - st.note.size - voltaRise(noteScale),
		// 數字寫在線的下方，開頭處要多留數字的高度
		...topMarks.map((mark) => mark.topY - (mark.left < labelRight ? 10 : 2) * noteScale),
	);
	els.push(
		`<path d="M ${(measureX0 + 1).toFixed(1)} ${(y + 6 * noteScale).toFixed(1)} V ${y.toFixed(1)} H ${(measureX0 + measureWidth - 3).toFixed(1)}" fill="none" stroke="#111" stroke-width="0.7" />`,
		`<text x="${(measureX0 + 4).toFixed(1)}" y="${(y + 8 * noteScale).toFixed(1)}" font-family="Arial, sans-serif" font-size="${size}" font-weight="700" fill="#111">${escapeXml(label)}</text>`,
	);
	return y;
}

/** 在小節左上方標示換調與速度變更，速度在換調上方；標示範圍內有較高的記號時往上讓開。 */
function renderChangeMarks(
	ctx: RenderMeasureSlotContext,
	measureNo: number,
	topMarks: readonly TopMark[],
	voltaY: number | null,
): void {
	const { slot, part, partIndex, measureX0, barTop, st, lyCfg, isLineStart, lineIdx, selected, els } = ctx;
	const label = slot.keyChangeLabel;
	// 每頁第一小節的速度已標示在頁首
	const tempo = lyCfg.showHeader && isLineStart && lineIdx === 0 ? null : slot.tempoChange;
	if (!label && !tempo) return;
	let x = measureX0 + 2;
	if (isLineStart && lyCfg.measureNoPosition === 'lineStart') {
		// 行首小節號以左側小節線為中心，標示從它的右邊開始
		x = Math.max(x, measureX0 - 4 + estimateTextWidth(`(${measureNo})`, st.measureNo.size) / 2 + 4);
	}
	const noteScale = st.note.size / DEFAULT_NOTE_SIZE;
	const size = changeMarkSize(noteScale);
	const yAbove = (width: number): number =>
		Math.min(
			barTop - 6,
			(voltaY ?? Infinity) - 3,
			...topMarks.filter((mark) => mark.left < x + width + 3 * noteScale).map((mark) => mark.topY - 3),
		);
	const keyY = label ? yAbove(estimateTextWidth(label, size)) : Infinity;
	if (tempo) {
		const tempoY = Math.min(yAbove(tempoMarkWidth(tempo, size)), keyY - size - 2.5);
		const textAttrs = `font-family="Arial, sans-serif" font-size="${size}" font-weight="700" fill="#111"`;
		const mark = renderTempoMark(tempo, x, tempoY, { textAttrs, size, color: '#111' });
		els.push(wrapMetaSvg(mark, partIndex, 'tempo', selected, measureNo));
	}
	if (!label) return;
	const text = `<text x="${x.toFixed(1)}" y="${keyY.toFixed(1)}" font-family="Arial, sans-serif" font-size="${size}" font-weight="700" fill="#111">${escapeXml(label)}</text>`;
	const canDeleteSeg = measureNo > 1 && part.jianpuKey.some((s) => s.from === measureNo);
	els.push(
		canDeleteSeg ? wrapSelectableGroup(text, { kind: 'key', partIdx: partIndex, measureNo }, selected) : text,
	);
}

/** 五線譜的數小節休止：橫跨小節的粗線，數字寫在譜表上方。 */
function renderStaffMultiRest(ctx: RenderMeasureSlotContext, count: number): string {
	const { beats, barTop, barBottom, st } = ctx;
	const noteScale = st.staff.size / DEFAULT_NOTE_SIZE;
	const midY = (barTop + barBottom) / 2;
	const left = beats.contentX + 4;
	const width = Math.max(4, beats.contentWidth - 8);
	const cap = (x: number): string =>
		`<line x1="${x.toFixed(1)}" y1="${(midY - 5.6 * noteScale).toFixed(1)}" x2="${x.toFixed(1)}" y2="${(midY + 5.6 * noteScale).toFixed(1)}" stroke="#111" stroke-width="0.9" />`;
	return (
		`<rect x="${left.toFixed(1)}" y="${(midY - 2 * noteScale).toFixed(1)}" width="${width.toFixed(1)}" height="${scaled(4, noteScale)}" fill="#111" />` +
		cap(left) +
		cap(left + width) +
		`<text x="${(left + width / 2).toFixed(1)}" y="${(barTop - 4 * noteScale).toFixed(1)}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${scaled(10, noteScale)}" font-weight="700" fill="#111">${escapeXml(count)}</text>`
	);
}

/** 繪製一行可點選的音符範圍；圖形由 abcjs 繪製，這裡只疊上透明矩形。須在弧線之後繪製，音符才不會被弧線的感應範圍蓋住。 */
function renderStaffHits(
	{ hits }: StaffLineGraphic,
	baselineY: number,
	partIdx: number,
	selected: EditorSelection | null,
): string {
	return hits
		.map(({ left, right, top, bottom, measureNo, voiceIndex, eventIndex, pitchIndex }) =>
			wrapSelectableGroup(
				`<rect class="staff-hit" x="${left.toFixed(1)}" y="${(baselineY + top).toFixed(1)}" width="${(right - left).toFixed(1)}" height="${(bottom - top).toFixed(1)}" fill="transparent" />`,
				{
					kind: 'pitch',
					partIdx,
					measureNo,
					voiceIdx: voiceIndex,
					eventIdx: eventIndex,
					pitchIdx: pitchIndex,
				},
				selected,
			),
		)
		.join('');
}

/** 繪製一個小節在五線譜上的演奏記號、裝飾記號與指法；位置已於排版時決定。 */
function renderStaffMarks(ctx: RenderMeasureSlotContext, marks: readonly PlacedStaffMarks[]): string {
	const { st, baselineY, partIndex, slot, selected } = ctx;
	const style = staffArticulationStyle(st);
	return marks
		.map(({ event, eventIndex, voiceIndex, centerX, articulationY, tremolo, techniqueYs }) => {
			const noteCtx: SelectableNoteCtx = {
				partIdx: partIndex,
				measureNo: slot.globalMeasure.no,
				voiceIdx: voiceIndex,
				evIdx: eventIndex,
				selected,
			};
			const draw = (x: number, y: number, ev: NoteEvent): string =>
				renderArticulationsAndTremolo(x, baselineY + y, ev, style, noteCtx).svg;
			const onStem = tremolo
				? draw(tremolo.x, tremolo.bottom, { ...event, articulations: [], ornaments: [] })
				: '';
			const others = draw(centerX, articulationY, tremolo ? { ...event, tremolo: 0 } : event);
			const techniques = event.techniques.map((text, i) =>
				renderTechniqueText(centerX, baselineY + techniqueYs[i]!, text, i, st.staff.size, noteCtx),
			);
			return onStem + others + techniques.join('');
		})
		.join('');
}

/** 繪製一行五線譜的連結線與圓滑線；選取方式與簡譜相同。 */
function renderStaffArcs(
	{ arcs, staffHeight }: StaffLineGraphic,
	baselineY: number,
	partIdx: number,
	selected: EditorSelection | null,
): string {
	return arcs
		.map(({ arc: { slurId, anchor }, curves }) => {
			const target: EditorSelection =
				slurId === null
					? {
							kind: 'tie',
							partIdx,
							measureNo: anchor.measureNo,
							voiceIdx: anchor.voiceIndex,
							eventIdx: anchor.eventIndex,
						}
					: { kind: 'slur', partIdx, slurId };
			const paths = curves.map((curve) => renderArcCurve(curve, baselineY, staffHeight / 4)).join('');
			return wrapSelectableGroup(paths, target, selected, { includePartAttr: true });
		})
		.join('');
}

/** 五線譜第一聲部各事件的中心；倚音沒有自己的拍點，取後面的主音。 */
function staffEventCenters(slot: MeasureSlot): Map<number, number> {
	const centers = new Map<number, number>();
	for (const el of slot.voiceElements[0]!) {
		if (el.eventIndex !== undefined && isStaffGlyph(el)) centers.set(el.eventIndex, el.x);
	}
	const events = slot.partMeasure.voices[0]?.events ?? [];
	for (let i = events.length - 2; i >= 0; i -= 1) {
		const next = centers.get(i + 1);
		if (events[i]!.grace && next !== undefined) centers.set(i, next);
	}
	return centers;
}

/**
 * 繪製單一小節外框、標頭（調拍／反覆／段落／跳房）、多聲部內容、底部附註歌詞與右側小節線，
 * 並回寫包含 `data-at0-x` 與 `data-baseline-y` 的底層透明感應矩形。
 *
 * @param ctx 單小節渲染所需座標與樣式上下文
 */
function renderMeasureSlotBody(ctx: RenderMeasureSlotContext): void {
	const {
		part,
		partIndex,
		slot,
		st,
		measureX0,
		measureWidth,
		beats,
		lineY,
		lineHeight,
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
	} = ctx;

	const fontSize = st.note.size;
	const noteScale = fontSize / DEFAULT_NOTE_SIZE;
	const chordSize = st.chord.size;
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);
	const measureNo = slot.globalMeasure.no;
	const effectiveKey = resolveJianpuKey(part, measureNo, slot.globalMeasure.key);
	const scales: MeasureNoteScales = {
		fontSize,
		noteScale,
		noteColor: svgColor(st.note.color),
		dotRadius: Number((1 * noteScale).toFixed(2)),
		augRadius: Number((1.1 * noteScale).toFixed(2)),
		underlineWidth: Number((0.9 * noteScale).toFixed(2)),
		dashLen: Number((3.5 * noteScale).toFixed(1)),
		dashStroke: Number((1.2 * noteScale).toFixed(2)),
		halfDigit: fontSize * 0.32,
		keyScaleAlter: keyAlter(effectiveKey),
		ticksPerBeat: ticksPerBeat(slot.globalMeasure.time),
	};

	const hitTop = Math.min(barTop, lineY);
	const hitHeight = Math.max(barBottom - hitTop, lineHeight);
	ctx.onMeasureBox?.({
		pageIdx,
		lineIdx,
		partIdx: partIndex,
		firstNo: measureNo,
		lastNo: measureNo + restLength(slot.partMeasure) - 1,
		x: measureX0,
		width: measureWidth,
		top: hitTop,
		height: hitHeight,
		barTop,
	});
	const isInvalid = Boolean(invalidMeasures?.has(measureNo));
	const rectFillAttr = isInvalid
		? 'fill="rgba(209, 36, 47, 0.08)" stroke="#d1242f" stroke-width="0.9" stroke-dasharray="3 2"'
		: 'fill="transparent"';
	els.push(
		`<g class="measure-group${isInvalid ? ' measure-invalid' : ''}" data-measure-no="${escapeXml(measureNo)}">`,
	);
	const hitRectIdx = els.length;
	els.push(
		`<rect x="${measureX0.toFixed(1)}" y="${hitTop.toFixed(1)}" width="${measureWidth.toFixed(1)}" height="${hitHeight.toFixed(1)}" ${rectFillAttr} />`,
	);

	renderMeasureSlotHeader(ctx, measureNo, noteScale);

	const eventCenterXByIdx = new Map<number, number>();
	// 從前面小節延伸過來的弧線會經過本小節開頭
	const topMarks: TopMark[] = [...slurEndpoints.values()]
		.filter((entry) => entry.partIdx === partIndex && entry.start && !entry.end)
		.map(({ start }) => {
			// 跨行的弧線在本行另起一段，不能沿用前一行的高度
			const sameLine = start!.pageIdx === pageIdx && start!.lineIdx === lineIdx;
			const noteTop = baselineY - fontSize * 0.9;
			return { left: measureX0, topY: (sameLine ? Math.min(start!.y, noteTop) : noteTop) - ARC_RISE };
		});
	let maxSlotBottomY = baselineY + 8 * noteScale;

	const jianpuVoices = ctx.staff ? [] : slot.voiceElements;
	jianpuVoices.forEach((elements, voiceIdx) => {
		const voiceBottomY = renderMeasureVoiceRow({
			elements,
			voiceIdx,
			part,
			partIndex,
			measureNo,
			effectiveKey,
			contentX: beats.contentX,
			contentWidth: beats.contentWidth,
			beatUnit: beats.beatUnit,
			rowBaselineY: baselineY + voiceIdx * voiceGap,
			pageIdx,
			lineIdx,
			st,
			scales,
			selected,
			eventCenterXByIdx,
			topMarks,
			occupiedAbove: (ctx.rowTop.occupied[voiceIdx] ??= []),
			slurEndpoints,
			pendingTieByPartVoice,
			autoTieSeqRef,
			els,
		});
		maxSlotBottomY = Math.max(maxSlotBottomY, voiceBottomY);
	});

	if (ctx.staff) {
		for (const [idx, x] of staffEventCenters(slot)) eventCenterXByIdx.set(idx, x);
		els.push(renderStaffMarks(ctx, ctx.staff.marks.get(measureNo) ?? []));
		if (isMultiRest(slot.partMeasure)) els.push(renderStaffMultiRest(ctx, restLength(slot.partMeasure)));
		topMarks.push({ left: measureX0, topY: barTop - ctx.staff.above });
		maxSlotBottomY = barBottom + ctx.staff.below;
	}

	ctx.rowTop.marks.push(...topMarks);
	const topIdx = els.length;
	els.push('');
	ctx.rowTop.finish.push((chordNameY) => {
		const topEls: string[] = [];
		const topCtx = { ...ctx, els: topEls };
		const chordNames = renderChordNames(topCtx, measureNo, chordNameY, eventCenterXByIdx);
		const marks = [...topMarks, ...chordNames];
		const voltaY = renderVolta(topCtx, marks);
		renderChangeMarks(topCtx, measureNo, marks, voltaY);
		els[topIdx] = topEls.join('');
	});
	renderMeasureAnnotationsAndLyrics(ctx, measureNo, maxSlotBottomY, eventCenterXByIdx);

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
	lineStartX: (pageIdx: number, lineIdx: number) => number,
	staffEndX: number,
	selected: EditorSelection | null,
): void {
	for (const entry of slurEndpoints.values()) {
		const { start, end, partIdx, rawId } = entry;
		if (!start && !end) continue;
		const isTie = rawId.startsWith('__tie_');
		const anchor = start ?? end!;
		const selTarget: EditorSelection = isTie
			? {
					kind: 'tie',
					partIdx,
					measureNo: anchor.measureNo,
					voiceIdx: anchor.voiceIdx,
					eventIdx: anchor.eventIdx,
				}
			: { kind: 'slur', partIdx, slurId: rawId };

		const pushArc = (pageIdx: number, x0: number, y0: number, x1: number, y1: number): void => {
			pageElements[pageIdx]!.push(
				wrapSelectableGroup(renderBezierSlur(x0, y0, x1, y1), selTarget, selected, { includePartAttr: true }),
			);
		};
		if (start && end && start.pageIdx === end.pageIdx && start.lineIdx === end.lineIdx) {
			pushArc(start.pageIdx, start.x, start.y, end.x, end.y);
			continue;
		}
		if (start) pushArc(start.pageIdx, start.x, start.y, staffEndX + 2, start.y);
		if (end) pushArc(end.pageIdx, lineStartX(end.pageIdx, end.lineIdx) - 4, end.y, end.x, end.y);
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
	/** `null` 表示調號與拍號已標示在五線譜上，頁首不再重複。 */
	keyForInfo: number | null;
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
		const infoPrefix = keyForInfo === null ? '' : `1 = ${keySignatureLabel(keyForInfo)}\u3000${curTs}`;
		const infoY = pageNo === 1 ? marginTop + 42 + subtitleExtraY : marginTop + 30;
		if (infoPrefix) {
			els.push(`<text x="${marginLeft}" y="${infoY}" ${styleAttrs(st.info)}>${escapeXml(infoPrefix)}</text>`);
		}
		if (firstMeasure.tempo) {
			const prefixWidth = infoPrefix ? estimateTextWidth(infoPrefix, st.info.size) + st.info.size * 0.8 : 0;
			els.push(
				wrapMetaSvg(
					renderTempoMark(firstMeasure.tempo, marginLeft + prefixWidth, infoY, {
						textAttrs: styleAttrs(st.info),
						size: st.info.size,
						color: svgColor(st.info.color),
					}),
					partIndexForMeta,
					'tempo',
					selected,
					firstMeasure.no,
				),
			);
		}
		els.push(
			`<text x="${pageWidth - marginRight}" y="${infoY}" text-anchor="end" font-family="Arial, sans-serif" font-size="8.5" fill="#666">mm. ${escapeXml(firstMeasure.no)} – ${escapeXml(lastMeasureNo)}</text>`,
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
	(project.texts ?? []).forEach((it, itIdx) => {
		if (it.anchor !== 'page' || (it.page ?? 1) !== pageNo) return;
		const px = (it.x ?? DEFAULT_PAGE_TEXT_X) * pageWidth;
		const py = (it.y ?? DEFAULT_PAGE_TEXT_Y) * pageHeight;
		els.push(
			wrapSelectableGroup(
				`<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" ${styleAttrs(st.inserted, it.size)}>${escapeXml(it.text)}</text>`,
				{ kind: 'text', partIdx: partIndexForMeta, measureNo: 0, source: 'inserted', index: itIdx },
				selected,
				{ includePartAttr },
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

interface PageRenderShell {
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

interface SlurTrackerState {
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
}

/** 一個分部全曲的小節，與繪製五線譜所需的工具；簡譜分部的 `staff` 為 `null`。 */
interface LineSource {
	slots: MeasureSlot[];
	staff: StaffContext | null;
}

interface ExpandedScorePart extends LineSource {
	part: Part;
	partIndex: number;
	suppressLyrics: boolean;
}

interface ScoreSystem {
	measureIndices: number[];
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
 * 解析單分部與總譜共用的紙張尺寸、邊界、字級與正文起始／頁尾保留高度配置。
 *
 * @param project 簡譜專案資料
 * @returns 共用的頁面繪製外殼參數
 */
function createPageRenderShell(project: JianpuProject): PageRenderShell {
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
	const hasSubtitle = Boolean(project.meta.subtitle?.trim());
	const subtitleExtraY = hasSubtitle ? Math.max(12, st.subtitle.size + 4) : 0;
	const pageTopBodyY = (pgNo: number): number => {
		if (!lyCfg.showHeader) return marginTop + 12;
		return pgNo === 1 ? marginTop + 64 + subtitleExtraY : marginTop + 48;
	};
	const footerReserve = lyCfg.showFooter ? Math.max(24, marginBottom) : Math.max(12, marginBottom - 16);
	const voiceGap = Math.max(fontSize * 2.55, chordSize * 2.2);
	return {
		st,
		lyCfg,
		pageWidth,
		pageHeight,
		marginLeft,
		marginRight,
		marginTop,
		marginBottom,
		fontSize,
		noteScale,
		chordSize,
		voiceGap,
		footerReserve,
		pageTopBodyY,
	};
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
function paginateByHeight<T>(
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

/**
 * 建立分部與總譜共用的跨行／跨頁連線追蹤容器。
 *
 * @returns 連線追蹤狀態物件
 */
function createSlurTrackerState(): SlurTrackerState {
	return {
		slurEndpoints: new Map<string, SlurTrackerEntry>(),
		pendingTieByPartVoice: new Map<string, string>(),
		autoTieSeqRef: { val: 0 },
	};
}

/**
 * 補齊所有跨頁／跨行連結線與圓滑線弧線後，將每頁 SVG 元素陣列封裝為完整 `<svg>` 文件字串。
 *
 * @param pageElements 各頁累積之 SVG 片段陣列
 * @param tracker 連線端點追蹤狀態
 * @param shell 共用頁面尺寸設定
 * @param lineStartX 取得指定頁、指定行第一個小節的左緣，供跨行弧線接續
 * @param staffEndX 樂譜主體右邊界 X
 * @param selected 目前選取狀態
 * @returns 完整 SVG 頁面字串陣列
 */
function finalizeSvgPages(
	pageElements: string[][],
	tracker: SlurTrackerState,
	shell: PageRenderShell,
	lineStartX: (pageIdx: number, lineIdx: number) => number,
	staffEndX: number,
	selected: EditorSelection | null,
): string[] {
	flushSlurEndpoints(tracker.slurEndpoints, pageElements, lineStartX, staffEndX, selected);
	return pageElements.map(
		(els) =>
			`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${shell.pageWidth} ${shell.pageHeight}" width="${shell.pageWidth}" height="${shell.pageHeight}" style="background:#fff">${els.join('')}</svg>`,
	);
}

/** 取得五線譜分部的繪圖工具；呼叫前須先以 `loadStaffBuilder()` 載入。 */
function createStaffContext(part: Part, st: ResolvedStyles): StaffContext {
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

/** 一行小節線的上下端：五線譜為第五線到第一線，簡譜涵蓋所有聲部。 */
function lineBarRange(
	line: LineLayout,
	baselineY: number,
	{ fontSize, noteScale, voiceGap }: PageRenderShell,
): { barTop: number; barBottom: number } {
	if (line.staff) return { barTop: baselineY - line.staff.staffHeight, barBottom: baselineY };
	return {
		barTop: baselineY - fontSize - 2,
		barBottom: baselineY + (line.maxVoices - 1) * voiceGap + 8 * noteScale,
	};
}

/**
 * 渲染單一分部的分頁 SVG 字串陣列，依分部的記譜方式繪製簡譜或五線譜；大譜表同時繪製兩行。
 *
 * @param project 簡譜專案資料
 * @param partIndex 目標分部索引（預設 `0`）
 * @param options 繪製選取高亮與拍數不符警示設定
 * @returns 每頁對應的完整 SVG 字串陣列
 */
export function renderPartPagesSvg(
	project: JianpuProject,
	partIndex = 0,
	options?: RenderSvgOptions,
): string[] {
	const part = project.parts[partIndex];
	if (!part) return [];
	const viewIndices = partViewIndices(project, partIndex);
	if (viewIndices.length > 1) return renderGrandStaffPagesSvg(project, viewIndices, options);
	const selected = options?.selected ?? null;
	const invalidMeasures = options?.invalidMeasures;

	const shell = createPageRenderShell(project);
	const { st, lyCfg, pageWidth, pageHeight, marginLeft, marginRight, fontSize, noteScale } = shell;
	const staffStartX = marginLeft + 18;
	const staffEndX = pageWidth - marginRight;
	const usableWidth = Math.max(80, staffEndX - staffStartX);

	const staff = isStaffPart(project, partIndex) ? createStaffContext(part, st) : null;
	const spacingSt = spacingStyles(st, [staff]);
	const slots = buildVisibleSlots(project.global.measures, part, jianpuSizes(spacingSt), staff);
	const leadWidth = (index: number): number => maxStaffLead([{ slots, staff }], index);
	const metrics = collectMeasureMetrics([slots], spacingSt);
	const spacingNoteScale = spacingSt.note.size / DEFAULT_NOTE_SIZE;
	const { lineStarts } = part;
	const brokenLines = breakLines(metrics, usableWidth, spacingNoteScale, lyCfg, leadWidth, lineStarts);
	options?.onCrowdedLines?.(crowdedLines(brokenLines, metrics));
	const lineWidths = layoutLineWidths(
		brokenLines,
		metrics,
		usableWidth,
		leadWidth,
		spacingNoteScale,
		part.measureWidths,
	);
	options?.onMeasureLines?.(lineWidths.map((line) => line.measures));
	const allLines = brokenLines.map(({ indices }, lineIdx) => {
		const lineSlots = pickLineSlots(slots, indices, staff !== null);
		const lead = leadWidth(indices[0]!);
		const geometry = layoutLineGeometry([lineSlots], staffStartX + lead, lineWidths[lineIdx]!, spacingSt);
		if (!staff) return computeLineLayoutMetrics(lineSlots, st, lyCfg, geometry);
		return layoutStaffLine(lineSlots, st, lyCfg, geometry, staff, {
			staffX: staffStartX - 4,
			showTime: showsTime(slots, indices[0]!),
			suppressLyrics: false,
		});
	});
	const pagesLines = paginateByHeight(
		allLines,
		shell,
		(line) => line.slots[0]?.partMeasure.pageBreak === true,
		(line) => line.lineHeight,
	);

	const totalPages = pagesLines.length;
	const pageElements: string[][] = pagesLines.map(() => []);
	const tracker = createSlurTrackerState();

	pagesLines.forEach((lines, pageIdx) => {
		const els = pageElements[pageIdx]!;
		const pageNo = pageIdx + 1;
		const firstSlot = lines[0]?.slots[0];
		const lastLine = lines[lines.length - 1];
		const lastSlot = lastLine?.slots[lastLine.slots.length - 1];
		const lastEndNo = (lastSlot?.globalMeasure.no ?? 1) + restLength(lastSlot?.partMeasure) - 1;
		const jianpuKey = firstSlot
			? resolveJianpuKey(part, firstSlot.globalMeasure.no, firstSlot.globalMeasure.key)
			: 0;
		const keyForInfo = staff ? null : jianpuKey;

		renderPageHeader({
			els,
			pageNo,
			project,
			partLabel: staff ? part.name : `${part.name}簡譜`,
			partIndexForMeta: partIndex,
			firstMeasure: firstSlot?.globalMeasure,
			lastMeasureNo: lastEndNo,
			keyForInfo,
			st,
			lyCfg,
			pageWidth,
			selected,
		});

		let lineY = shell.pageTopBodyY(pageNo);
		lines.forEach((line, lineIdx) => {
			const baselineY = lineY + line.topSpace;
			const { barTop, barBottom } = lineBarRange(line, baselineY, shell);
			if (line.staff) els.push(line.staff.render(baselineY));

			const firstMeasureNo = line.slots[0]?.globalMeasure.no ?? 1;
			const firstBarLeft = line.staff ? 'normal' : (line.slots[0]?.globalMeasure.barLeft ?? 'normal');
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

			let cursorX = line.geometry.contentX;
			const rowTop = createRowTop();
			for (const [slotIdx, slot] of line.slots.entries()) {
				const measureWidth = line.geometry.measureWidths[slotIdx]!;
				renderMeasureSlotBody({
					project,
					part,
					partIndex,
					slot,
					isLineStart: slotIdx === 0,
					rowTop,
					staff: line.staff,
					st,
					lyCfg,
					measureX0: cursorX,
					measureWidth,
					beats: line.geometry.beats[slotIdx]!,
					lineY,
					lineHeight: line.lineHeight,
					baselineY,
					barTop,
					barBottom,
					pageIdx,
					lineIdx,
					selected,
					invalidMeasures,
					onMeasureBox: options?.onMeasureBox,
					slurEndpoints: tracker.slurEndpoints,
					pendingTieByPartVoice: tracker.pendingTieByPartVoice,
					autoTieSeqRef: tracker.autoTieSeqRef,
					els,
				});
				cursorX += measureWidth;
			}
			finishRowTop(rowTop, noteScale);
			if (line.staff) {
				els.push(renderStaffArcs(line.staff, baselineY, partIndex, selected));
				els.push(renderStaffHits(line.staff, baselineY, partIndex, selected));
			}

			const measureNoSvg = renderMeasureNumberSvg({
				layout: lyCfg,
				firstSlot: line.slots[0],
				lastSlot: line.slots[line.slots.length - 1],
				leftBarX: staffStartX - 4,
				rightBarX: cursorX,
				// 五線譜的譜號高出第五線，小節號要排在它的上方
				barTop: barTop - (line.staff?.above ?? 0),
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
			footerLabel: project.meta.footerNote?.trim() || (staff ? '' : formatFooterOctaveText(part)),
			pageNo,
			totalPages,
			pageWidth,
			pageHeight,
			st,
			lyCfg,
			selected,
		});
	});

	return finalizeSvgPages(
		pageElements,
		tracker,
		shell,
		(p, l) => pagesLines[p]![l]!.geometry.contentX,
		staffEndX,
		selected,
	);
}

/**
 * 計算每個小節的斷行依據。分譜傳入單一分部；總譜傳入所有分部，取合併後的寬度與換行／換頁旗標。
 *
 * @param rows 各分部的小節，索引須一一對應
 */
function collectMeasureMetrics(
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
 * @param expandedByPart 已展開的總譜分部資料
 * @param lines 所有分部共用的斷行結果
 * @param metrics 各小節的斷行依據
 * @param staffStartX 樂譜主體左邊界
 * @param lineWidths 每一行各小節的寬度
 * @returns 總譜系統列表
 */
function buildScoreSystems(
	expandedByPart: ExpandedScorePart[],
	lines: readonly BrokenLine[],
	metrics: readonly MeasureMetric[],
	staffStartX: number,
	lineWidths: readonly LineWidths[],
	st: ResolvedStyles,
	lyCfg: ResolvedLayout,
): ScoreSystem[] {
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
					})
				: computeLineLayoutMetrics(rowSlots, st, lyCfg, geometry, entry.suppressLyrics);
			return {
				part: entry.part,
				partIndex: entry.partIndex,
				suppressLyrics: entry.suppressLyrics,
				line,
			};
		});
		const totalHeight = rows.reduce((sum, r) => sum + r.line.lineHeight, 0) + 10;
		return {
			measureIndices: indices,
			geometry,
			pageBreak: metrics[firstIdx]!.hasPageBreak,
			totalHeight,
			rows,
		};
	});
}

/**
 * 繪製總譜單一系統中的個別分部列（含分部名稱、`data-part-idx` 包裝、小節內容與頂部小節號）。
 */
function renderScorePartRow(params: {
	project: JianpuProject;
	rowPos: {
		row: ScoreSystem['rows'][number];
		rowY: number;
		baselineY: number;
		barTop: number;
		barBottom: number;
	};
	rIdx: number;
	pageIdx: number;
	sysIdx: number;
	/** 系統中是否有五線譜；有的話所有分部的行首反覆記號都排在譜號之後。 */
	hasStaff: boolean;
	staffStartX: number;
	marginLeft: number;
	/** 左側分部名稱的字級；`null` 表示不標示。 */
	labelSize: number | null;
	fontSize: number;
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	selected: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
	onMeasureBox?: RenderScoreOptions['onMeasureBox'];
	tracker: SlurTrackerState;
	els: string[];
}): void {
	const {
		project,
		rowPos,
		rIdx,
		pageIdx,
		sysIdx,
		hasStaff,
		staffStartX,
		marginLeft,
		labelSize,
		fontSize,
		st,
		lyCfg,
		selected,
		invalidMeasuresByPart,
		onMeasureBox,
		tracker,
		els,
	} = params;
	const { row, rowY: rY, baselineY, barTop, barBottom } = rowPos;
	const { part, partIndex, suppressLyrics, line } = row;
	els.push(`<g class="score-part-row" data-part-idx="${partIndex}">`);
	if (line.staff) els.push(line.staff.render(baselineY));
	// 左側分部名稱標籤；五線譜對齊譜表中央
	if (labelSize !== null) {
		const labelY = line.staff ? (barTop + barBottom) / 2 + labelSize * 0.35 : baselineY - 1;
		els.push(
			`<text x="${marginLeft}" y="${labelY.toFixed(1)}" font-family="${escapeXml(st.partName.font)}" font-size="${labelSize}" font-weight="${st.partName.bold ? '700' : '400'}" fill="${svgColor(st.partName.color)}">${escapeXml(part.name)}</text>`,
		);
	}

	const firstMeasureNo = line.slots[0]?.globalMeasure.no ?? 1;
	const firstBarLeft = hasStaff ? 'normal' : (line.slots[0]?.globalMeasure.barLeft ?? 'normal');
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

	let cursorX = line.geometry.contentX;
	const rowTop = createRowTop();
	for (const [slotIdx, slot] of line.slots.entries()) {
		const measureWidth = line.geometry.measureWidths[slotIdx]!;
		renderMeasureSlotBody({
			project,
			part,
			partIndex,
			slot,
			isLineStart: slotIdx === 0,
			rowTop,
			staff: line.staff,
			st,
			lyCfg,
			measureX0: cursorX,
			measureWidth,
			beats: line.geometry.beats[slotIdx]!,
			lineY: rY,
			lineHeight: line.lineHeight,
			baselineY,
			barTop,
			barBottom,
			pageIdx,
			lineIdx: sysIdx,
			selected,
			invalidMeasures: invalidMeasuresByPart?.get(partIndex),
			onMeasureBox,
			suppressLyrics,
			showSectionVolta: rIdx === 0,
			slurEndpoints: tracker.slurEndpoints,
			pendingTieByPartVoice: tracker.pendingTieByPartVoice,
			autoTieSeqRef: tracker.autoTieSeqRef,
			els,
		});
		cursorX += measureWidth;
	}
	finishRowTop(rowTop, st.note.size / DEFAULT_NOTE_SIZE);
	if (line.staff) {
		els.push(renderStaffArcs(line.staff, baselineY, partIndex, selected));
		els.push(renderStaffHits(line.staff, baselineY, partIndex, selected));
	}

	if (rIdx === 0) {
		const measureNoSvg = renderMeasureNumberSvg({
			layout: lyCfg,
			firstSlot: line.slots[0],
			lastSlot: line.slots[line.slots.length - 1],
			leftBarX: staffStartX - 4,
			rightBarX: cursorX,
			barTop: barTop - (line.staff?.above ?? 0),
			baselineY,
			noteSize: fontSize,
			style: st.measureNo,
			partIdx: partIndex,
			selected,
		});
		if (measureNoSvg) els.push(measureNoSvg);
	}
	els.push('</g>');
}

/** 大括號的寬度，與它右側到系統線的間隔。 */
const BRACE = { width: 8, gap: 1.5 };

/** 繪製大譜表左側的大括號；`right` 為上下兩端的 x，中央尖端朝左。 */
function renderBrace(right: number, top: number, bottom: number): string {
	const tip = right - BRACE.width;
	const mid = (top + bottom) / 2;
	const half = (bottom - top) / 2;
	const pt = (dx: number, dy: number): string => `${(right + dx).toFixed(1)} ${(mid + dy).toFixed(1)}`;
	/** 外緣與內緣的控制點不同，中段較粗、兩端與尖端收細。 */
	const outer = [pt(-9.5, -half * 0.8), pt(-0.5, -half * 0.22)];
	const inner = [pt(3, -half * 0.18), pt(-7, -half * 0.76)];
	const outerLow = [pt(-0.5, half * 0.22), pt(-9.5, half * 0.8)];
	const innerLow = [pt(-7, half * 0.76), pt(3, half * 0.18)];
	const tipPoint = `${tip.toFixed(1)} ${mid.toFixed(1)}`;
	const d =
		`M ${pt(0, -half)} C ${outer.join(' ')} ${tipPoint} C ${outerLow.join(' ')} ${pt(0, half)} ` +
		`C ${innerLow.join(' ')} ${tipPoint} C ${inner.join(' ')} ${pt(0, -half)} Z`;
	return `<path class="grand-staff-brace" d="${d}" fill="#111" />`;
}

/** 繪製系統中每組大譜表的大括號，以及兩行之間相連的小節線。 */
function renderGrandStaffFrames(
	rows: ReadonlyArray<{ row: ScoreSystem['rows'][number]; barTop: number; barBottom: number }>,
	startBarX: number,
	systemLineX: number,
): string {
	return rows
		.slice(1)
		.map((lower, i) => {
			const upper = rows[i]!;
			const { grandStaffId } = lower.row.part;
			if (!grandStaffId || upper.row.part.grandStaffId !== grandStaffId) return '';
			const { geometry, slots } = lower.row.line;
			const [top, bottom] = [upper.barBottom, lower.barTop];
			let barX = geometry.contentX;
			const bars = slots.map(({ globalMeasure }, slotIdx) => {
				barX += geometry.measureWidths[slotIdx]!;
				// 下一小節的反覆開始與這條小節線在同一處，拖動時一起移動
				const next = slots[slotIdx + 1]?.midLineRepeatStart
					? renderRepeatStartConnector(barX + 1, top, bottom)
					: '';
				const bar = renderBarlineConnector(barX, top, bottom, globalMeasure.barRight);
				return `<g class="grand-staff-bar" data-bar-no="${escapeXml(globalMeasure.no)}">${bar}${next}</g>`;
			});
			const first = slots[0];
			const startBar = first?.midLineRepeatStart
				? renderLeftBarline(startBarX, top, bottom, 'normal') +
					renderRepeatStartConnector(geometry.contentX + 1, top, bottom)
				: first?.globalMeasure.barLeft === 'repeatStart'
					? renderRepeatStartConnector(startBarX, top, bottom)
					: renderLeftBarline(startBarX, top, bottom, 'normal');
			return renderBrace(systemLineX - BRACE.gap, upper.barTop, lower.barBottom) + startBar + bars.join('');
		})
		.join('');
}

/**
 * 繪製總譜單一系統（左端系統連結線、跨分部縱向小節線與各分部列）。
 */
function renderScoreSystem(params: {
	project: JianpuProject;
	sys: ScoreSystem;
	sysIdx: number;
	sysY: number;
	pageIdx: number;
	staffStartX: number;
	labelSize: number | null;
	shell: PageRenderShell;
	selected: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
	onMeasureBox?: RenderScoreOptions['onMeasureBox'];
	tracker: SlurTrackerState;
	els: string[];
}): void {
	const {
		project,
		sys,
		sysIdx,
		sysY,
		pageIdx,
		staffStartX,
		labelSize,
		shell,
		selected,
		invalidMeasuresByPart,
		onMeasureBox,
		tracker,
		els,
	} = params;
	const { st, lyCfg, marginLeft, fontSize } = shell;

	let rowY = sysY;
	const rowPositions = sys.rows.map((row) => {
		const baselineY = rowY + row.line.topSpace;
		const pos = { row, rowY, baselineY, ...lineBarRange(row.line, baselineY, shell) };
		rowY += row.line.lineHeight;
		return pos;
	});

	const topBarTop = rowPositions[0]?.barTop ?? sysY;
	const bottomBarBottom = rowPositions[rowPositions.length - 1]?.barBottom ?? sysY + 20;
	// 總譜左側系統連結線與每條縱向貫穿小節線；大譜表的分譜直接由行首小節線相連
	const isScore = labelSize !== null;
	if (isScore)
		els.push(
			`<line x1="${(staffStartX - 6).toFixed(1)}" y1="${topBarTop.toFixed(1)}" x2="${(staffStartX - 6).toFixed(1)}" y2="${bottomBarBottom.toFixed(1)}" stroke="#111" stroke-width="1.4" />`,
		);
	const hasStaff = sys.rows.some((row) => row.line.staff !== null);
	let barCursorX = sys.geometry.contentX;
	for (const measureWidth of sys.geometry.measureWidths) {
		barCursorX += measureWidth;
		if (isScore && sys.rows.length > 1) {
			els.push(
				`<line x1="${barCursorX.toFixed(1)}" y1="${topBarTop.toFixed(1)}" x2="${barCursorX.toFixed(1)}" y2="${bottomBarBottom.toFixed(1)}" stroke="#999" stroke-width="0.45" />`,
			);
		}
	}

	const systemLineX = isScore ? staffStartX - 6 : staffStartX - 4;
	els.push(renderGrandStaffFrames(rowPositions, staffStartX - 4, systemLineX));

	rowPositions.forEach((rowPos, rIdx) => {
		renderScorePartRow({
			project,
			rowPos,
			rIdx,
			pageIdx,
			sysIdx,
			hasStaff,
			staffStartX,
			marginLeft,
			labelSize,
			fontSize,
			st,
			lyCfg,
			selected,
			invalidMeasuresByPart,
			onMeasureBox,
			tracker,
			els,
		});
	});
}

/**
 * 渲染多分部上下並排對齊之總譜 SVG 頁面，各分部依記譜方式繪製簡譜或五線譜（含五線譜時須先載入繪圖模組）：
 * 依全曲小節骨架同步各行小節寬度與折行、自動展開各分部數小節休止為逐小節休止，
 * 套用紙張尺寸與個別分部歌詞顯示開關，並於每個元素標記 `data-part-idx` 供直接編輯。
 *
 * @param project 簡譜專案資料
 * @param options 總譜選取高亮與各分部拍數警示設定
 * @returns 每頁對應的完整 SVG 字串陣列
 */
export function renderScorePagesSvg(project: JianpuProject, options?: RenderScoreOptions): string[] {
	const activeParts = project.parts
		.map((part, partIndex) => ({ part, partIndex }))
		.filter(({ part }) => part.showInScore !== false);
	if (activeParts.length === 0 || project.global.measures.length === 0) return [];

	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;

	const labelSize = Math.min(st.partName.size, 10);
	const maxLabelW = activeParts.reduce(
		(mx, { part }) => Math.max(mx, estimateTextWidth(part.name, labelSize)),
		0,
	);
	const partLabelColumnW = Math.min(72, Math.max(36, Math.ceil(maxLabelW + 10)));
	const hasBrace = activeParts.some(
		({ part }, i) => part.grandStaffId && part.grandStaffId === activeParts[i + 1]?.part.grandStaffId,
	);
	const braceColumnW = hasBrace ? BRACE.width + BRACE.gap : 0;
	const expandedByPart: ExpandedScorePart[] = activeParts.map(({ part, partIndex }) => {
		const staff = isStaffPart(project, partIndex) ? createStaffContext(part, st) : null;
		return {
			part,
			partIndex,
			suppressLyrics: part.showLyricsInScore === false,
			staff,
			slots: buildExpandedScoreSlots(
				project.global.measures,
				part,
				jianpuSizes(spacingStyles(st, [staff])),
				staff,
			),
		};
	});
	return renderSystemPagesSvg(
		project,
		shell,
		{
			rows: expandedByPart,
			staffStartX: marginLeft + partLabelColumnW + braceColumnW,
			labelSize,
			widthFactors: project.layout.scoreMeasureWidths,
			lineStarts: project.layout.scoreLineStarts,
			partLabel: '總譜',
			defaultFooter: expandedByPart.some((entry) => entry.staff !== null) ? '總譜' : '簡譜總譜',
		},
		options,
	);
}

/** 繪製大譜表的分譜：兩個分部共用拍點、換行與小節寬度，並以大括號相連。 */
function renderGrandStaffPagesSvg(
	project: JianpuProject,
	partIndices: readonly number[],
	options: RenderSvgOptions | undefined,
): string[] {
	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;
	const parts = partIndices.map((idx) => project.parts[idx]!);
	const shared = measureColumns(project.global.measures, parts);
	const rows: ExpandedScorePart[] = parts.map((part, rowIdx) => {
		const partIndex = partIndices[rowIdx]!;
		const staff = isStaffPart(project, partIndex) ? createStaffContext(part, st) : null;
		const sizes = jianpuSizes(spacingStyles(st, [staff]));
		const tracker: SlotTrackerState = { prevKey: null, prevTs: null, prevStaff: null };
		return {
			part,
			partIndex,
			suppressLyrics: false,
			staff,
			slots: shared.map(({ globalMeasure, measures }) =>
				createMeasureSlot(globalMeasure, measures[rowIdx]!, part, tracker, sizes, false, staff),
			),
		};
	});
	const isJianpu = rows.every((entry) => entry.staff === null);
	const name = partViewName(parts);
	return renderSystemPagesSvg(
		project,
		shell,
		{
			rows,
			staffStartX: marginLeft + 18,
			labelSize: null,
			widthFactors: parts[0]!.measureWidths,
			lineStarts: parts[0]!.lineStarts,
			partLabel: isJianpu ? `${name}簡譜` : name,
			defaultFooter: isJianpu ? formatFooterOctaveText(parts[0]!) : '',
		},
		options,
	);
}

interface SystemPagesConfig {
	rows: ExpandedScorePart[];
	/** 樂譜主體的左邊界。 */
	staffStartX: number;
	/** 左側分部名稱的字級；分譜為 `null`，不標示也不留欄位。 */
	labelSize: number | null;
	widthFactors: MeasureWidthFactors | undefined;
	lineStarts: LineStarts | undefined;
	/** 頁首左側的名稱。 */
	partLabel: string;
	defaultFooter: string;
}

/** 將上下對齊的多個分部排成系統並分頁；總譜與大譜表的分譜共用。 */
function renderSystemPagesSvg(
	project: JianpuProject,
	shell: PageRenderShell,
	config: SystemPagesConfig,
	options: RenderScoreOptions | undefined,
): string[] {
	const { staffStartX, labelSize, partLabel, defaultFooter } = config;
	// 速度為所有分部共用，只在最上方的分部標示
	const expandedByPart = config.rows.map((entry, rowIdx) =>
		rowIdx === 0 ? entry : { ...entry, slots: entry.slots.map((slot) => ({ ...slot, tempoChange: null })) },
	);
	const { widthFactors, lineStarts } = config;
	const selected = options?.selected ?? null;
	const invalidMeasuresByPart = options?.invalidMeasuresByPart;
	const { st, lyCfg, pageWidth, pageHeight, marginRight } = shell;
	const staffEndX = pageWidth - marginRight;
	const usableWidth = Math.max(80, staffEndX - staffStartX);
	const spacingSt = spacingStyles(
		st,
		expandedByPart.map((entry) => entry.staff),
	);
	// 頁首調號以簡譜的「1 = 」標示，取第一個簡譜分部
	const keyPart = expandedByPart.find((entry) => entry.staff === null)?.part;

	const metrics = collectMeasureMetrics(
		expandedByPart.map((entry) => entry.slots),
		spacingSt,
	);
	const spacingNoteScale = spacingSt.note.size / DEFAULT_NOTE_SIZE;
	const leadWidth = (index: number): number => maxStaffLead(expandedByPart, index);
	const brokenLines = breakLines(metrics, usableWidth, spacingNoteScale, lyCfg, leadWidth, lineStarts);
	options?.onCrowdedLines?.(crowdedLines(brokenLines, metrics));
	const lineWidths = layoutLineWidths(
		brokenLines,
		metrics,
		usableWidth,
		leadWidth,
		spacingNoteScale,
		widthFactors,
	);
	options?.onMeasureLines?.(lineWidths.map((line) => line.measures));
	const systems = buildScoreSystems(expandedByPart, brokenLines, metrics, staffStartX, lineWidths, st, lyCfg);
	const pagedSystems = paginateByHeight(
		systems,
		shell,
		(sys) => sys.pageBreak,
		(sys) => sys.totalHeight,
	);

	const totalPages = pagedSystems.length;
	const pageElements: string[][] = pagedSystems.map(() => []);
	const tracker = createSlurTrackerState();

	pagedSystems.forEach((sysList, pageIdx) => {
		const els = pageElements[pageIdx]!;
		const pageNo = pageIdx + 1;
		const firstSys = sysList[0];
		const lastSys = sysList[sysList.length - 1];
		const firstIdx = firstSys?.measureIndices[0] ?? 0;
		const lastIdx = lastSys?.measureIndices[lastSys.measureIndices.length - 1] ?? 0;
		const { slots } = expandedByPart[0]!;
		const firstMeasure = slots[firstIdx]?.globalMeasure;
		const lastSlot = slots[lastIdx];
		const lastMeasureNo = (lastSlot?.globalMeasure.no ?? 1) + restLength(lastSlot?.partMeasure) - 1;
		const topEntry = expandedByPart[0]!;
		const keyForInfo = keyPart
			? firstMeasure
				? resolveJianpuKey(keyPart, firstMeasure.no, firstMeasure.key)
				: 0
			: null;

		renderPageHeader({
			els,
			pageNo,
			project,
			partLabel,
			partIndexForMeta: topEntry.partIndex,
			firstMeasure,
			lastMeasureNo,
			keyForInfo,
			st,
			lyCfg,
			pageWidth,
			selected,
		});

		let sysY = shell.pageTopBodyY(pageNo);
		sysList.forEach((sys, sysIdx) => {
			renderScoreSystem({
				project,
				sys,
				sysIdx,
				sysY,
				pageIdx,
				staffStartX,
				labelSize,
				shell,
				selected,
				invalidMeasuresByPart,
				onMeasureBox: options?.onMeasureBox,
				tracker,
				els,
			});
			sysY += sys.totalHeight;
		});

		renderPageTextsAndFooter({
			els,
			project,
			partIndexForMeta: topEntry.partIndex,
			footerLabel: project.meta.footerNote?.trim() || defaultFooter,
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

	return finalizeSvgPages(
		pageElements,
		tracker,
		shell,
		(p, l) => pagedSystems[p]![l]!.geometry.contentX,
		staffEndX,
		selected,
	);
}
