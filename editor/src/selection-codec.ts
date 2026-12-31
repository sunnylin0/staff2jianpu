import type { EditorSelection } from './editor';
import { parseFiniteInt } from './numeric';
import type { MetaField } from './types';

export interface SelectionEncodeOptions {
	/** 總譜跨系統元素（如 tie／slur／頁層級文字）須顯式輸出 `data-part-idx`。 */
	includePartAttr?: boolean;
}

export interface SelectableElementLike {
	getAttribute(name: string): string | null;
	hasAttribute(name: string): boolean;
	closest(selector: string): SelectableElementLike | null;
}

const META_FIELDS = new Set<MetaField>([
	'title',
	'subtitle',
	'composer',
	'partName',
	'footerNote',
	'section',
	'tempo',
]);

/**
 * 跳脫全部五個 XML 特殊字元（& < > " '）。同時可用於 SVG 文字內容與任何引號屬性值；
 * 專案檔的數字欄位實際上可能是文字，也要經過這裡。與 `xml.ts` 的 `escapeXmlText`（不跳脫單引號）輸出不同，不可互換。
 */
export function escapeXmlAllChars(text: string | number): string {
	return String(text)
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

/**
 * 產生 SVG `<text>` 元素：`attrs` 為已組好的屬性字串（含 x、y、樣式），`content` 會經 escapeXmlAllChars 跳脫。
 *
 * @param attrs 屬性字串，不含 `<text` 與結尾 `>`
 * @param content 文字內容（未跳脫）
 */
export function svgText(attrs: string, content: string | number): string {
	return `<text ${attrs}>${escapeXmlAllChars(content)}</text>`;
}

function escapeCssAttr(val: string): string {
	return val.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

/**
 * 安全讀取 DOM 元素的指定整數屬性值；屬性缺失、空字串或非有限數值時回傳 `null`。
 *
 * @param el 目標可選取元素或類 DOM 介面
 * @param attr 屬性名稱（如 `data-measure-no`）
 * @returns 截斷後的整數或 `null`
 */
export function parseFiniteIntAttr(
	el: Pick<SelectableElementLike, 'getAttribute'>,
	attr: string,
): number | null {
	return parseFiniteInt(el.getAttribute(attr));
}

/** 解析元素所屬之分部索引（優先讀取自身或最近祖先 `[data-part-idx]`，否則退回 `fallbackPartIdx`）。 */
export function resolvePartIndex(el: SelectableElementLike | null, fallbackPartIdx = 0): number {
	const rawPartEl = el ? (el.hasAttribute('data-part-idx') ? el : el.closest('[data-part-idx]')) : null;
	const explicitPart = rawPartEl ? parseFiniteIntAttr(rawPartEl, 'data-part-idx') : null;
	return explicitPart !== null ? explicitPart : fallbackPartIdx;
}

/** 判斷候選可互動元素是否符合目前的選取狀態（包含 `wholeEvent` 與 `range` 多選展開）。 */
export function isSelectionActive(
	selected: EditorSelection | null | undefined,
	candidate: EditorSelection,
): boolean {
	if (!selected || selected.kind !== candidate.kind || selected.partIdx !== candidate.partIdx) {
		return false;
	}
	if (selected.kind === 'pitch' && candidate.kind === 'pitch') {
		if (selected.measureNo !== candidate.measureNo || selected.voiceIdx !== candidate.voiceIdx) return false;
		if (selected.wholeEvent) {
			return (
				selected.eventIdx === candidate.eventIdx || Boolean(selected.range?.includes(candidate.eventIdx))
			);
		}
		if (selected.range && selected.range.length > 1) return selected.range.includes(candidate.eventIdx);
		return selected.eventIdx === candidate.eventIdx && selected.pitchIdx === candidate.pitchIdx;
	}
	if (selected.kind === 'key' && candidate.kind === 'key') return selected.measureNo === candidate.measureNo;
	if (selected.kind === 'technique' && candidate.kind === 'technique') {
		return (
			selected.measureNo === candidate.measureNo &&
			selected.voiceIdx === candidate.voiceIdx &&
			selected.eventIdx === candidate.eventIdx &&
			selected.index === candidate.index
		);
	}
	if (selected.kind === 'articulation' && candidate.kind === 'articulation') {
		return (
			selected.measureNo === candidate.measureNo &&
			selected.voiceIdx === candidate.voiceIdx &&
			selected.eventIdx === candidate.eventIdx &&
			selected.attr === candidate.attr
		);
	}
	if (
		(selected.kind === 'tie' && candidate.kind === 'tie') ||
		(selected.kind === 'chordName' && candidate.kind === 'chordName')
	) {
		return (
			selected.measureNo === candidate.measureNo &&
			selected.voiceIdx === candidate.voiceIdx &&
			selected.eventIdx === candidate.eventIdx
		);
	}
	if (selected.kind === 'slur' && candidate.kind === 'slur') return selected.slurId === candidate.slurId;
	if (selected.kind === 'barline' && candidate.kind === 'barline') {
		return selected.measureNo === candidate.measureNo && selected.side === candidate.side;
	}
	if (selected.kind === 'measureNo' && candidate.kind === 'measureNo') {
		return selected.measureNo === candidate.measureNo;
	}
	if (selected.kind === 'lyric' && candidate.kind === 'lyric') {
		return (
			selected.measureNo === candidate.measureNo &&
			selected.voiceIdx === candidate.voiceIdx &&
			selected.eventIdx === candidate.eventIdx &&
			selected.verse === candidate.verse
		);
	}
	if (selected.kind === 'meta' && candidate.kind === 'meta') {
		return selected.field === candidate.field && (selected.measureNo ?? 0) === (candidate.measureNo ?? 0);
	}
	if (selected.kind === 'text' && candidate.kind === 'text') {
		if (selected.source === 'inserted') {
			return selected.source === candidate.source && selected.index === candidate.index;
		}
		return (
			selected.measureNo === candidate.measureNo &&
			selected.source === candidate.source &&
			selected.index === candidate.index
		);
	}
	return false;
}

/** 將 `EditorSelection` 編碼為 SVG `<g class="selectable">` 之 `data-*` 屬性字串。 */
function encodeSelectionAttrs(target: EditorSelection, options?: SelectionEncodeOptions): string {
	const prefix = options?.includePartAttr ? `data-part-idx="${target.partIdx}" ` : '';
	const measureNo = 'measureNo' in target ? escapeXmlAllChars(target.measureNo ?? '') : '';
	switch (target.kind) {
		case 'pitch':
			return `${prefix}data-select-type="pitch" data-measure-no="${measureNo}" data-voice-idx="${target.voiceIdx}" data-event-idx="${target.eventIdx}" data-pitch-idx="${target.pitchIdx}"`;
		case 'key':
			return `${prefix}data-select-type="key" data-measure-no="${measureNo}"`;
		case 'technique':
			return `${prefix}data-select-type="technique" data-measure-no="${measureNo}" data-voice-idx="${target.voiceIdx}" data-event-idx="${target.eventIdx}" data-index="${target.index}"`;
		case 'articulation':
			return `${prefix}data-select-type="articulation" data-measure-no="${measureNo}" data-voice-idx="${target.voiceIdx}" data-event-idx="${target.eventIdx}" data-attr="${escapeXmlAllChars(target.attr)}"`;
		case 'tie':
		case 'chordName':
			return `${prefix}data-select-type="${target.kind}" data-measure-no="${measureNo}" data-voice-idx="${target.voiceIdx}" data-event-idx="${target.eventIdx}"`;
		case 'slur':
			return `${prefix}data-select-type="slur" data-slur-id="${escapeXmlAllChars(target.slurId)}"`;
		case 'barline':
			return `${prefix}data-select-type="barline" data-measure-no="${measureNo}" data-barline-side="${target.side}"`;
		case 'measureNo':
			return `${prefix}data-select-type="measureNo" data-measure-no="${measureNo}"`;
		case 'lyric':
			return `${prefix}data-select-type="lyric" data-measure-no="${measureNo}" data-voice-idx="${target.voiceIdx}" data-event-idx="${target.eventIdx}" data-verse="${escapeXmlAllChars(target.verse)}"`;
		case 'meta': {
			const mAttr = target.measureNo !== undefined ? ` data-measure-no="${measureNo}"` : '';
			return `${prefix}data-select-type="meta" data-meta-field="${target.field}"${mAttr}`;
		}
		case 'text':
			return `${prefix}data-select-type="text" data-measure-no="${measureNo}" data-text-source="${target.source}" data-index="${target.index}"`;
	}
}

/** 以 `<g class="selectable">` 包裝 SVG 片段並依目前選取狀態附上 `.is-selected` 與定位屬性。 */
export function wrapSelectableGroup(
	innerSvg: string,
	target: EditorSelection,
	selected?: EditorSelection | null,
	options?: SelectionEncodeOptions,
): string {
	const active = isSelectionActive(selected, target);
	const attrs = encodeSelectionAttrs(target, options);
	return `<g class="selectable${active ? ' is-selected' : ''}" ${attrs}>${innerSvg}</g>`;
}

/** 從 SVG 互動元素的 `data-*` 屬性反解為 `EditorSelection`；缺漏或非法欄位回傳 `null`。 */
export function decodeSelectionFromElement(
	el: SelectableElementLike | null,
	fallbackPartIdx = 0,
): EditorSelection | null {
	if (!el) return null;
	const partIdx = resolvePartIndex(el, fallbackPartIdx);
	const type = el.getAttribute('data-select-type');
	const measureNo = parseFiniteIntAttr(el, 'data-measure-no');

	switch (type) {
		case 'pitch': {
			const voiceIdx = parseFiniteIntAttr(el, 'data-voice-idx');
			const eventIdx = parseFiniteIntAttr(el, 'data-event-idx');
			const pitchIdx = parseFiniteIntAttr(el, 'data-pitch-idx');
			if (measureNo === null || voiceIdx === null || eventIdx === null || pitchIdx === null) return null;
			return { kind: 'pitch', partIdx, measureNo, voiceIdx, eventIdx, pitchIdx };
		}
		case 'key':
			return measureNo !== null ? { kind: 'key', partIdx, measureNo } : null;
		case 'technique': {
			const voiceIdx = parseFiniteIntAttr(el, 'data-voice-idx');
			const eventIdx = parseFiniteIntAttr(el, 'data-event-idx');
			const index = parseFiniteIntAttr(el, 'data-index');
			if (measureNo === null || voiceIdx === null || eventIdx === null || index === null) return null;
			return { kind: 'technique', partIdx, measureNo, voiceIdx, eventIdx, index };
		}
		case 'articulation': {
			const voiceIdx = parseFiniteIntAttr(el, 'data-voice-idx');
			const eventIdx = parseFiniteIntAttr(el, 'data-event-idx');
			const attr = el.getAttribute('data-attr') ?? '';
			if (measureNo === null || voiceIdx === null || eventIdx === null || !attr) return null;
			return { kind: 'articulation', partIdx, measureNo, voiceIdx, eventIdx, attr };
		}
		case 'tie':
		case 'chordName': {
			const voiceIdx = parseFiniteIntAttr(el, 'data-voice-idx');
			const eventIdx = parseFiniteIntAttr(el, 'data-event-idx');
			if (measureNo === null || voiceIdx === null || eventIdx === null) return null;
			return { kind: type, partIdx, measureNo, voiceIdx, eventIdx };
		}
		case 'slur': {
			const slurId = el.getAttribute('data-slur-id') ?? '';
			return slurId ? { kind: 'slur', partIdx, slurId } : null;
		}
		case 'barline': {
			const side = el.getAttribute('data-barline-side');
			if (measureNo === null || (side !== 'left' && side !== 'right')) return null;
			return { kind: 'barline', partIdx, measureNo, side };
		}
		case 'measureNo':
			return measureNo !== null ? { kind: 'measureNo', partIdx, measureNo } : null;
		case 'lyric': {
			const voiceIdx = parseFiniteIntAttr(el, 'data-voice-idx');
			const eventIdx = parseFiniteIntAttr(el, 'data-event-idx');
			const verse = parseFiniteIntAttr(el, 'data-verse');
			if (measureNo === null || voiceIdx === null || eventIdx === null || verse === null) return null;
			return { kind: 'lyric', partIdx, measureNo, voiceIdx, eventIdx, verse };
		}
		case 'meta': {
			const field = el.getAttribute('data-meta-field') as MetaField | null;
			if (!field || !META_FIELDS.has(field)) return null;
			return { kind: 'meta', partIdx, field, measureNo: measureNo ?? undefined };
		}
		case 'text': {
			const src = el.getAttribute('data-text-source');
			const index = parseFiniteIntAttr(el, 'data-index');
			if (measureNo === null || index === null) return null;
			if (src !== 'dynamics' && src !== 'measureText' && src !== 'inserted') return null;
			return { kind: 'text', partIdx, measureNo, source: src, index };
		}
		default:
			return null;
	}
}

/** 產生對應 `EditorSelection` 之 CSS Selector 清單，供 DOM 就地切換高亮與錨點查詢。 */
export function selectionToDomSelectors(sel: EditorSelection): string[] {
	switch (sel.kind) {
		case 'pitch': {
			const indices = sel.range && sel.range.length > 1 ? sel.range : [sel.eventIdx];
			return indices.map((idx) =>
				sel.wholeEvent || (sel.range && sel.range.length > 1)
					? `[data-select-type="pitch"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${idx}"]`
					: `[data-select-type="pitch"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${idx}"][data-pitch-idx="${sel.pitchIdx}"]`,
			);
		}
		case 'key':
			return [`[data-select-type="key"][data-measure-no="${sel.measureNo}"]`];
		case 'technique':
			return [
				`[data-select-type="technique"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-index="${sel.index}"]`,
			];
		case 'articulation':
			return [
				`[data-select-type="articulation"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-attr="${escapeCssAttr(sel.attr)}"]`,
			];
		case 'tie':
		case 'chordName':
			return [
				`[data-select-type="${sel.kind}"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"]`,
			];
		case 'slur':
			return [`[data-select-type="slur"][data-slur-id="${escapeCssAttr(sel.slurId)}"]`];
		case 'barline':
			return [
				`[data-select-type="barline"][data-measure-no="${sel.measureNo}"][data-barline-side="${sel.side}"]`,
			];
		case 'measureNo':
			return [`[data-select-type="measureNo"][data-measure-no="${sel.measureNo}"]`];
		case 'lyric':
			return [
				`[data-select-type="lyric"][data-measure-no="${sel.measureNo}"][data-voice-idx="${sel.voiceIdx}"][data-event-idx="${sel.eventIdx}"][data-verse="${sel.verse}"]`,
			];
		case 'meta': {
			const m = sel.measureNo !== undefined ? `[data-measure-no="${sel.measureNo}"]` : '';
			return [`[data-select-type="meta"][data-meta-field="${sel.field}"]${m}`];
		}
		case 'text':
			return [
				`[data-select-type="text"][data-measure-no="${sel.measureNo}"][data-text-source="${sel.source}"][data-index="${sel.index}"]`,
			];
	}
}

/** 依 `EditorSelection` 於 DOM 容器內就地切換 `.selectable.is-selected`，不重建 SVG。 */
export function syncSelectionHighlight(
	root: ParentNode,
	sel: EditorSelection | null,
	fallbackPartIdx = 0,
): void {
	root.querySelectorAll('.selectable.is-selected').forEach((el) => el.classList.remove('is-selected'));
	if (!sel) return;
	for (const selector of selectionToDomSelectors(sel)) {
		root.querySelectorAll(selector).forEach((el) => {
			if (resolvePartIndex(el, fallbackPartIdx) === sel.partIdx) {
				el.classList.add('is-selected');
			}
		});
	}
}
