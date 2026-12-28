import { projectWithLyricVisibility } from './lyric-rows';
import { scoreRowLabel } from './part-name';
import { insertedStyleKey } from './text-slots';
import { partInnerRowGapAt, partRowGapAt, scoreInnerRowGapAt, scoreRowGapAt } from './score-row-gap';
import type { EditorSelection } from './editor';

import { partViewIndices, partViewName } from './grand-staff';
import { measureColumns, restLength } from './multi-rest';

import { renderTempoMark, tempoMarkWidth } from './elements/tempo-mark';
import { estimateTextWidth } from './elements/text-metrics';

import { escapeXmlAttr as escapeXml, wrapSelectableGroup } from './selection-codec';
import {
	DEFAULT_NOTE_SIZE,
	resolveLayout,
	resolvePaperDimensions,
	resolveStyles,
	type ResolvedLayout,
	type ResolvedStyles,
	svgColor,
} from './styles';
import { isStaffPart } from './staff-loader';
import { keySignatureLabel, resolveJianpuKey } from './theory';
import type { GlobalMeasure, JianpuProject, Part } from './types';
import {
	createRowTop,
	createSlurTrackerState,
	finishRowTop,
	flushSlurEndpoints,
	renderBarlineConnector,
	renderLeftBarline,
	renderMeasureNumberSvg,
	renderMeasureSlotBody,
	renderRepeatStartConnector,
	renderStaffArcs,
	renderStaffHits,
	styleAttrs,
	textHitRect,
	wrapBarlineSvg,
	wrapMetaSvg,
} from './jianpu-primitives';
import type { BarlineSpan, RenderOptions, SlurTrackerState } from './jianpu-primitives';
import {
	breakLines,
	buildExpandedScoreSlots,
	buildSystems,
	collectMeasureMetrics,
	createMeasureSlot,
	createStaffContext,
	crowdedLines,
	jianpuSizes,
	layoutLineWidths,
	maxStaffLead,
	paginateByHeight,
	spacingStyles,
} from './jianpu-layout';
import type {
	ExpandedPart,
	LineLayout,
	PageRenderShell,
	SlotTrackerState,
	SystemLayout,
	SystemPagesConfig,
} from './jianpu-layout';

export const DEFAULT_PAGE_TEXT_X = 0.1;

export const DEFAULT_PAGE_TEXT_Y = 0.92;

function formatSpacedTitle(title: string): string {
	const trimmed = title.trim();
	if (trimmed.length === 2) return `${trimmed[0]}\u3000${trimmed[1]}`;
	return trimmed || '（未命名）';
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

export type { RenderOptions } from './jianpu-primitives';
