import { formatChordName } from './chord-name';
import { effectiveLyricPlacement, lyricAnchorX } from './lyric-align';
import { projectWithLyricVisibility } from './lyric-rows';
import { scoreRowLabel } from './part-name';
import { insertedStyleKey } from './text-slots';
import { partInnerRowGapAt, partRowGapAt, scoreInnerRowGapAt, scoreRowGapAt } from './score-row-gap';
import type { EditorSelection } from './editor';
import {
	GRACE_SIZE_RATIO,
	type JianpuElement,
	resolveEventDigits,
	UNDERLINE_MAP,
} from './elements/jianpu-builder';
import { naturalWidth } from './elements/spacing';
import { renderArticulations } from './elements/articulations';
import { sameBeamGroup, ticksPerBeat, type BeamMeta } from './elements/beaming';

import { stackAbove, techniqueMetrics, textMarkWidth, type MarkBox } from './elements/marks';
import { isStaffGlyph } from './elements/staff-elements';
import { renderArcCurve } from './elements/staff-arcs';
import { partViewIndices, partViewName } from './grand-staff';
import { isMultiRest, measureColumns, restLength } from './multi-rest';

import { type PlacedStaffMarks } from './elements/staff-marks';
import { renderTempoMark, tempoMarkWidth } from './elements/tempo-mark';
import { estimateTextWidth, formatLyricDisplayText } from './elements/text-metrics';
import { type MeasureLine } from './measure-widths';

import type { MeasureBox } from './measure-selection';

import { escapeXmlAttr as escapeXml, wrapSelectableGroup } from './selection-codec';
import {
	DEFAULT_ACCIDENTAL_SIZE,
	DEFAULT_NOTE_SIZE,
	resolveLayout,
	resolvePaperDimensions,
	resolveStyles,
	type ResolvedLayout,
	type ResolvedStyles,
	svgColor,
	clampFinite,
} from './styles';
import { isStaffPart } from './staff-loader';
import { eventDurationTicks, keyAlter, keySignatureLabel, pitchToJianpu, resolveJianpuKey } from './theory';
import type {
	BarLineLeft,
	BarLineRight,
	ElementStyle,
	GlobalMeasure,
	JianpuProject,
	MetaField,
	NoteEvent,
	Part,
} from './types';
import {
	ARC_RISE,
	DIGIT_HALF_WIDTH,
	REPEAT_START_UNITS,
	breakLines,
	buildExpandedScoreSlots,
	buildSystems,
	changeMarkSize,
	collectMeasureMetrics,
	createMeasureSlot,
	createStaffContext,
	crowdedLines,
	jianpuSizes,
	layoutLineWidths,
	maxStaffLead,
	paginateByHeight,
	scaled,
	spacingStyles,
	staffArticulationStyle,
	voltaRise,
} from './jianpu-layout';
import type {
	CrowdedLine,
	ExpandedPart,
	LineLayout,
	MeasureBeatLayout,
	MeasureNoteScales,
	MeasureSlot,
	PageRenderShell,
	SlotTrackerState,
	StaffLineGraphic,
	SystemLayout,
	SystemPagesConfig,
	TopMark,
} from './jianpu-layout';

export const DEFAULT_PAGE_TEXT_X = 0.1;

export const DEFAULT_PAGE_TEXT_Y = 0.92;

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

export interface RenderOptions {
	selected?: EditorSelection | null;
	/** 各分部拍數不符的小節，以分部索引為鍵。 */
	invalidMeasuresByPart?: Map<number, Set<number>>;
	/** 排版後回報放不下的行；沒有時傳入空陣列。 */
	onCrowdedLines?: (lines: CrowdedLine[]) => void;
	/** 排版後回報每一行各小節的寬度，供拖動小節線使用。 */
	onMeasureLines?: (lines: MeasureLine[]) => void;
	/** 排版後回報每個小節在頁面上的位置，供選取小節使用。 */
	onMeasureBox?: (box: MeasureBox) => void;
}

/** 小節線的水平位置與上下緣。 */
interface BarlineSpan {
	x: number;
	top: number;
	bottom: number;
}

function renderLeftBarline({ x, top, bottom }: BarlineSpan, kind: BarLineLeft): string {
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

function renderRightBarline({ x, top, bottom }: BarlineSpan, kind: BarLineRight): string {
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

/** 將演奏記號包成可點選的群組。 */
const wrapArticulation =
	(ctx: SelectableNoteCtx) =>
	(inner: string, attr: string): string =>
		wrapSelectableGroup(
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

/** 繪製連接上下兩行的反覆開始記號，只有粗細兩條直線。 */
function renderRepeatStartConnector(span: BarlineSpan): string {
	return renderLeftBarline(span, 'repeatStart').replace(/<circle[^>]*\/>/g, '');
}

/** 繪製連接上下兩行的小節線；反覆記號只延伸直線，圓點留在各行。 */
function renderBarlineConnector(span: BarlineSpan, kind: BarLineRight): string {
	return renderRightBarline(span, kind === 'repeatEnd' ? 'final' : kind);
}

/** 為左右小節線加上寬版透明點擊熱區與選取外框標記。 */
function wrapBarlineSvg(
	barSvg: string,
	measureNo: number,
	side: 'left' | 'right',
	{ x, top, bottom }: BarlineSpan,
	selected?: EditorSelection | null,
	partIdx = 0,
): string {
	const hitX = side === 'left' ? x - 1.5 : x - 4;
	const hitRect = `<rect x="${hitX.toFixed(1)}" y="${top.toFixed(1)}" width="5.5" height="${Math.max(8, bottom - top).toFixed(1)}" fill="transparent" />`;
	return wrapSelectableGroup(`${hitRect}${barSvg}`, { kind: 'barline', partIdx, measureNo, side }, selected);
}

/** 涵蓋一行文字的透明點選範圍；`y` 為文字的基線。 */
function textHitRect(x: number, y: number, width: number, size: number): string {
	return `<rect x="${x.toFixed(1)}" y="${(y - size * 0.9).toFixed(1)}" width="${width.toFixed(1)}" height="${(size * 1.1).toFixed(1)}" fill="transparent" />`;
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
	/** 圓滑線的 ID；連結線為 `null`。 */
	slurId: string | null;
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
	onMeasureBox?: RenderOptions['onMeasureBox'];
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

/** 產生單一休止符 `0` 文字節點，供 `rest` 與二分／全休止符 `rest0` 共用。 */
function renderRestZeroText(centerX: number, baselineY: number, noteStyle: ElementStyle): string {
	return `<text x="${centerX.toFixed(1)}" y="${baselineY.toFixed(1)}" text-anchor="middle" ${styleAttrs(noteStyle)}>0</text>`;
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
		const sectionWidth = estimateTextWidth(slot.globalMeasure.section, st.section.size);
		els.push(
			wrapMetaSvg(
				textHitRect(measureX0 + 2, sectionY, sectionWidth, st.section.size) +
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
		const leftBar = { x: measureX0 + 1, top: barTop, bottom: barBottom };
		els.push(
			wrapBarlineSvg(
				renderLeftBarline(leftBar, 'repeatStart'),
				measureNo,
				'left',
				leftBar,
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
		const scopedKey = `tie:${partIndex}:${autoTieSeqRef.val}`;
		slurEndpoints.set(scopedKey, {
			partIdx: partIndex,
			slurId: null,
			start: { pageIdx, lineIdx, x: centerX, y: topY, measureNo, voiceIdx, eventIdx: evIdx },
		});
		pendingTieByPartVoice.set(tieKey, scopedKey);
	}

	for (const sid of ev.slurStart) {
		const scopedKey = `slur:${partIndex}:${sid}`;
		const entry = slurEndpoints.get(scopedKey) ?? { partIdx: partIndex, slurId: sid };
		entry.start = { pageIdx, lineIdx, x: centerX, y: topY - 2, measureNo, voiceIdx, eventIdx: evIdx };
		slurEndpoints.set(scopedKey, entry);
	}
	for (const sid of ev.slurEnd) {
		const scopedKey = `slur:${partIndex}:${sid}`;
		const entry = slurEndpoints.get(scopedKey) ?? { partIdx: partIndex, slurId: sid };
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
					const artRes = renderArticulations(
						centerX,
						rowBaselineY - fontSize * 0.9,
						element.event,
						st.articulation,
						wrapArticulation({
							partIdx: partIndex,
							measureNo,
							voiceIdx,
							evIdx: element.eventIndex,
							selected,
						}),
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
			const artRes = renderArticulations(centerX, topY, ev, st.articulation, wrapArticulation(noteCtx));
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
				`<text x="${ix.toFixed(1)}" y="${iy.toFixed(1)}" ${styleAttrs(st[insertedStyleKey(it.class)], it.size)}>${escapeXml(it.text)}</text>`,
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
				// 自動對齊：單字置中占寬，多字左對齊不占寬（見 GLOSSARY 歌詞對齊）
				const displayText = formatLyricDisplayText(ly);
				const columnHalf = (ctx.staff ? st.staff.size : st.note.size) * DIGIT_HALF_WIDTH;
				const placed = lyricAnchorX(
					{ centerX: baseLx, columnHalf },
					effectiveLyricPlacement(ly, displayText),
				);
				const lx = placed.x + (verseOff?.dx ?? 0) + anchorDx;
				const lyY =
					bottomTextY + (ly.verse - 1) * (lyricSize + lyCfg.lyricSpacing) + (verseOff?.dy ?? 0) + anchorDy;
				const lyW = Math.max(8, estimateTextWidth(displayText, lyricSize) + 4);
				const lyH = lyricSize + 4;
				const hitX = placed.anchor === 'start' ? lx : placed.anchor === 'end' ? lx - lyW : lx - lyW / 2;
				const hitRect = `<rect x="${hitX.toFixed(1)}" y="${(lyY - lyricSize * 0.9 - 1).toFixed(1)}" width="${lyW.toFixed(1)}" height="${lyH.toFixed(1)}" fill="transparent" />`;
				els.push(
					wrapSelectableGroup(
						`${hitRect}<text x="${lx.toFixed(1)}" y="${lyY.toFixed(1)}" text-anchor="${placed.anchor}" ${styleAttrs(st.lyric)}>${escapeXml(displayText)}</text>`,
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
					textHitRect(x, textY, width, size),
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
		const tempoWidth = tempoMarkWidth(tempo, size);
		const tempoY = Math.min(yAbove(tempoWidth), keyY - size - 2.5);
		const textAttrs = `font-family="Arial, sans-serif" font-size="${size}" font-weight="700" fill="#111"`;
		const mark = renderTempoMark(tempo, x, tempoY, { textAttrs, size, color: '#111' });
		const hit = textHitRect(x, tempoY, tempoWidth, size);
		els.push(wrapMetaSvg(hit + mark, partIndex, 'tempo', selected, measureNo));
	}
	if (!label) return;
	// 1= 標籤的拖動偏移；讀入的數值經有限檢查，避免 NaN 寫進 SVG
	const rawOffset = part.jianpuKey.find((s) => s.from === measureNo)?.offset;
	const keyOffset = {
		dx: clampFinite(rawOffset?.dx, -2000, 2000, 0),
		dy: clampFinite(rawOffset?.dy, -2000, 2000, 0),
	};
	const labelX = x + keyOffset.dx;
	const labelY = keyY + keyOffset.dy;
	const text = `<text x="${labelX.toFixed(1)}" y="${labelY.toFixed(1)}" font-family="Arial, sans-serif" font-size="${size}" font-weight="700" fill="#111">${escapeXml(label)}</text>`;
	const canDeleteSeg = measureNo > 1 && part.jianpuKey.some((s) => s.from === measureNo);
	const hit = textHitRect(labelX, labelY, estimateTextWidth(label, size), size);
	els.push(
		canDeleteSeg
			? wrapSelectableGroup(hit + text, { kind: 'key', partIdx: partIndex, measureNo }, selected)
			: text,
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
				renderArticulations(x, baselineY + y, ev, style, wrapArticulation(noteCtx)).svg;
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

	const rightBar = { x: measureX0 + measureWidth, top: barTop, bottom: barBottom };
	els.push(
		wrapBarlineSvg(
			renderRightBarline(rightBar, slot.globalMeasure.barRight),
			measureNo,
			'right',
			rightBar,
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
		const { start, end, partIdx, slurId } = entry;
		if (!start && !end) continue;
		const anchor = start ?? end!;
		const selTarget: EditorSelection =
			slurId === null
				? {
						kind: 'tie',
						partIdx,
						measureNo: anchor.measureNo,
						voiceIdx: anchor.voiceIdx,
						eventIdx: anchor.eventIdx,
					}
				: { kind: 'slur', partIdx, slurId };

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
			const text = `<text x="${marginLeft}" y="${infoY}" ${styleAttrs(st.info)}>${escapeXml(infoPrefix)}</text>`;
			// 頁首的 1=X 可點選：改的是該頁第一小節起的段落調
			if (keyForInfo !== null) {
				const keyText = `1 = ${keySignatureLabel(keyForInfo)}`;
				const keyHit = textHitRect(marginLeft, infoY, estimateTextWidth(keyText, st.info.size), st.info.size);
				els.push(
					wrapSelectableGroup(
						keyHit + text,
						{ kind: 'key', partIdx: partIndexForMeta, measureNo: firstMeasure.no },
						selected,
						{ includePartAttr: true },
					),
				);
			} else {
				els.push(text);
			}
		}
		if (firstMeasure.tempo) {
			const prefixWidth = infoPrefix ? estimateTextWidth(infoPrefix, st.info.size) + st.info.size * 0.8 : 0;
			const { size } = st.info;
			const tempoX = marginLeft + prefixWidth;
			els.push(
				wrapMetaSvg(
					textHitRect(tempoX, infoY, tempoMarkWidth(firstMeasure.tempo, size), size) +
						renderTempoMark(firstMeasure.tempo, tempoX, infoY, {
							textAttrs: styleAttrs(st.info),
							size,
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
				`<text x="${px.toFixed(1)}" y="${py.toFixed(1)}" ${styleAttrs(st[insertedStyleKey(it.class)], it.size)}>${escapeXml(it.text)}</text>`,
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

interface SlurTrackerState {
	slurEndpoints: Map<string, SlurTrackerEntry>;
	pendingTieByPartVoice: Map<string, string>;
	autoTieSeqRef: { val: number };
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

/** 總譜左側標籤欄所需的最大文字寬度；名稱與子名稱都計入，留空者不計。 */
function maxPartLabelWidth(parts: readonly Part[], labelSize: number): number {
	return parts.reduce(
		(mx, part) =>
			Math.max(
				mx,
				estimateTextWidth(part.name.trim(), labelSize),
				estimateTextWidth((part.subName ?? '').trim(), labelSize),
			),
		0,
	);
}

/**
 * 繪製一行中的個別分部，分譜與總譜共用（含分部名稱、`data-part-idx` 包裝、小節內容與頂部小節號）。
 */
function renderPartRow(params: {
	project: JianpuProject;
	rowPos: {
		row: SystemLayout['rows'][number];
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
	/** 只有一個分部的分譜不加外層群組。 */
	isSinglePart: boolean;
	staffStartX: number;
	marginLeft: number;
	/** 左側分部名稱的字級；`null` 表示不標示。 */
	labelSize: number | null;
	fontSize: number;
	st: ResolvedStyles;
	lyCfg: ResolvedLayout;
	selected: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
	onMeasureBox?: RenderOptions['onMeasureBox'];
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
	// 名稱留空時不印字（欄寬也不保留，見 renderScorePagesSvg）
	// 第一組譜表印名稱，之後印子名稱（見 scoreRowLabel）
	const labelText = scoreRowLabel(part, pageIdx === 0 && sysIdx === 0);
	if (labelSize !== null && labelText) {
		const labelY = line.staff ? (barTop + barBottom) / 2 + labelSize * 0.35 : baselineY - 1;
		els.push(
			`<text x="${marginLeft}" y="${labelY.toFixed(1)}" font-family="${escapeXml(st.partName.font)}" font-size="${labelSize}" font-weight="${st.partName.bold ? '700' : '400'}" fill="${svgColor(st.partName.color)}">${escapeXml(labelText)}</text>`,
		);
	}

	const firstMeasureNo = line.slots[0]?.globalMeasure.no ?? 1;
	const firstBarLeft = hasStaff ? 'normal' : (line.slots[0]?.globalMeasure.barLeft ?? 'normal');
	const leftBar = { x: staffStartX - 4, top: barTop, bottom: barBottom };
	els.push(
		wrapBarlineSvg(
			renderLeftBarline(leftBar, firstBarLeft),
			firstMeasureNo,
			'left',
			leftBar,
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
			// 五線譜的譜號高出第五線，小節號要排在它的上方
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
	rows: ReadonlyArray<{ row: SystemLayout['rows'][number]; barTop: number; barBottom: number }>,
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
			const spanAt = (x: number): BarlineSpan => ({ x, top: upper.barBottom, bottom: lower.barTop });
			let barX = geometry.contentX;
			const bars = slots.map(({ globalMeasure }, slotIdx) => {
				barX += geometry.measureWidths[slotIdx]!;
				// 下一小節的反覆開始與這條小節線在同一處，拖動時一起移動
				const next = slots[slotIdx + 1]?.midLineRepeatStart
					? renderRepeatStartConnector(spanAt(barX + 1))
					: '';
				const bar = renderBarlineConnector(spanAt(barX), globalMeasure.barRight);
				return `<g class="grand-staff-bar" data-bar-no="${escapeXml(globalMeasure.no)}">${bar}${next}</g>`;
			});
			const first = slots[0];
			const startBar = first?.midLineRepeatStart
				? renderLeftBarline(spanAt(startBarX), 'normal') +
					renderRepeatStartConnector(spanAt(geometry.contentX + 1))
				: first?.globalMeasure.barLeft === 'repeatStart'
					? renderRepeatStartConnector(spanAt(startBarX))
					: renderLeftBarline(spanAt(startBarX), 'normal');
			return renderBrace(systemLineX - BRACE.gap, upper.barTop, lower.barBottom) + startBar + bars.join('');
		})
		.join('');
}

/**
 * 繪製總譜單一系統（左端系統連結線、跨分部縱向小節線與各分部列）。
 */
function renderSystem(params: {
	project: JianpuProject;
	sys: SystemLayout;
	sysIdx: number;
	sysY: number;
	pageIdx: number;
	isSinglePart: boolean;
	staffStartX: number;
	labelSize: number | null;
	shell: PageRenderShell;
	selected: EditorSelection | null;
	invalidMeasuresByPart?: Map<number, Set<number>>;
	onMeasureBox?: RenderOptions['onMeasureBox'];
	tracker: SlurTrackerState;
	els: string[];
}): void {
	const {
		project,
		sys,
		sysIdx,
		sysY,
		pageIdx,
		isSinglePart,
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
		renderPartRow({
			project,
			rowPos,
			rIdx,
			pageIdx,
			sysIdx,
			hasStaff,
			isSinglePart,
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
export function renderScorePagesSvg(sourceProject: JianpuProject, options?: RenderOptions): string[] {
	const project = projectWithLyricVisibility(sourceProject);
	const activeParts = project.parts
		.map((part, partIndex) => ({ part, partIndex }))
		.filter(({ part }) => part.showInScore !== false);
	if (activeParts.length === 0 || project.global.measures.length === 0) return [];

	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;

	// 字級直接使用樣式設定（分部名稱），不再上限 10
	const labelSize = st.partName.size;
	const maxLabelW = maxPartLabelWidth(
		activeParts.map(({ part }) => part),
		labelSize,
	);
	// 所有分部名稱都留空時不保留左側欄寬
	const partLabelColumnW = maxLabelW > 0 ? Math.min(72, Math.max(36, Math.ceil(maxLabelW + 10))) : 0;
	const hasBrace = activeParts.some(
		({ part }, i) => part.grandStaffId && part.grandStaffId === activeParts[i + 1]?.part.grandStaffId,
	);
	const braceColumnW = hasBrace ? BRACE.width + BRACE.gap : 0;
	const expandedByPart: ExpandedPart[] = activeParts.map(({ part, partIndex }) => {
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
			isSinglePart: false,
			staffStartX: marginLeft + partLabelColumnW + braceColumnW,
			labelSize,
			// 第二組起沒有名稱，若也沒有子名稱，整組左移到標籤欄的位置
			laterSystemShift: activeParts.some(({ part }) => (part.subName ?? '').trim()) ? 0 : partLabelColumnW,
			widthFactors: project.layout.scoreMeasureWidths,
			widthEnds: project.layout.scoreLineEnds ?? {},
			lineStarts: project.layout.scoreLineStarts,
			scoreView: true,
			rowGapAt: (measureNo) => scoreRowGapAt(project.layout.scoreRowGaps, measureNo),
			innerGapAt: (partIdx, measureNo) =>
				scoreInnerRowGapAt(project.layout.scoreInnerRowGaps, measureNo, partIdx),
			partLabel: '總譜',
			defaultFooter: expandedByPart.some((entry) => entry.staff !== null) ? '總譜' : '簡譜總譜',
		},
		options,
	);
}

/**
 * 渲染分譜的分頁 SVG 字串陣列，依記譜方式繪製簡譜或五線譜。
 *
 * 大譜表的兩個分部共用拍點、換行與小節寬度，並以大括號相連；一般分譜是只有一個分部的系統。
 *
 * @param project 簡譜專案資料
 * @param partIndex 目標分部索引（預設 `0`）
 * @param options 選取高亮、拍數不符警示與排版回報
 * @returns 每頁對應的完整 SVG 字串陣列
 */
export function renderPartPagesSvg(
	sourceProject: JianpuProject,
	partIndex = 0,
	options?: RenderOptions,
): string[] {
	const project = projectWithLyricVisibility(sourceProject);
	if (!project.parts[partIndex]) return [];
	const partIndices = partViewIndices(project, partIndex);
	const shell = createPageRenderShell(project);
	const { st, marginLeft } = shell;
	const parts = partIndices.map((idx) => project.parts[idx]!);
	const shared = measureColumns(project.global.measures, parts);
	const rows: ExpandedPart[] = parts.map((part, rowIdx) => {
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
			isSinglePart: parts.length === 1,
			staffStartX: marginLeft + 18,
			scoreView: false,
			rowGapAt: (measureNo) => partRowGapAt(parts[0], measureNo),
			innerGapAt: (partIdx, measureNo) => partInnerRowGapAt(project.parts[partIdx], measureNo),
			labelSize: null,
			widthFactors: parts[0]!.measureWidths,
			widthEnds: parts[0]!.lineEnds ?? {},
			lineStarts: parts[0]!.lineStarts,
			partLabel: isJianpu ? `${name}簡譜` : name,
			defaultFooter: isJianpu ? formatFooterOctaveText(parts[0]!) : '',
		},
		options,
	);
}

/** 將上下對齊的多個分部排成系統並分頁；分譜、大譜表與總譜共用。 */
function renderSystemPagesSvg(
	project: JianpuProject,
	shell: PageRenderShell,
	config: SystemPagesConfig,
	options: RenderOptions | undefined,
): string[] {
	const { isSinglePart, staffStartX, labelSize, partLabel, defaultFooter } = config;
	const scoreView = config.scoreView;
	// 速度為所有分部共用，只在最上方的分部標示
	const expandedByPart = config.rows.map((entry, rowIdx) =>
		rowIdx === 0 ? entry : { ...entry, slots: entry.slots.map((slot) => ({ ...slot, tempoChange: null })) },
	);
	const { widthFactors, widthEnds, lineStarts } = config;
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
		widthEnds,
		config.laterSystemShift ?? 0,
	);
	options?.onMeasureLines?.(lineWidths.map((line) => line.measures));
	const systems = buildSystems(config, expandedByPart, brokenLines, metrics, lineWidths, st, lyCfg);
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
			// 組譜表行距加在該組上方；第一組的行距為上邊界。每頁的首組不加行距，頁首不留空白
			const topGap = sysIdx === 0 && pageIdx > 0 ? 0 : sys.gapAbove;
			sysY += topGap;
			// 只有總譜加群組，供拖動行距時整組移動；分譜的輸出與先前相同
			els.push(`<g class="score-system" data-first-measure="${escapeXml(String(sys.firstMeasureNo))}">`);
			// 第一組以外、且沒有子名稱時，整組左移（見 laterSystemShift）
			const shift = scoreView && !(pageIdx === 0 && sysIdx === 0) ? (config.laterSystemShift ?? 0) : 0;
			if (shift !== 0) els.push(`<g transform="translate(${-shift}, 0)">`);
			renderSystem({
				project,
				sys,
				sysIdx,
				sysY,
				pageIdx,
				isSinglePart,
				staffStartX,
				labelSize,
				shell,
				selected,
				invalidMeasuresByPart,
				onMeasureBox: options?.onMeasureBox,
				tracker,
				els,
			});
			if (shift !== 0) els.push('</g>');
			els.push('</g>');
			sysY += sys.totalHeight - sys.gapAbove;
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
			includePartAttr: !isSinglePart,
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

export type { CrowdedLine } from './jianpu-layout';
export { measureBeats } from './jianpu-layout';
