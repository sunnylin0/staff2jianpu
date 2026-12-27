import type {
	ElementStyle,
	JianpuProject,
	MeasureNoEnclosure,
	MeasureNoPosition,
	Offset2D,
	Part,
	ProjectLayout,
	StyleCategoryKey,
	StyleTemplate,
} from './types';
import { escapeXml } from './xml';
import { TEXT_SLOT_STYLE_KEYS } from './text-slots';

export interface StyleCategoryDef {
	key: StyleCategoryKey;
	label: string;
	legacySizeKey?: string;
	defaults: ElementStyle;
}

export const DEFAULT_NOTE_SIZE = 12.5;
export const DEFAULT_ACCIDENTAL_SIZE = 10.5;

const DEFAULT_SANS = "'Microsoft JhengHei', 'Noto Sans TC', sans-serif";
const DEFAULT_KAI = "'DFKai-SB', 'KaiTi', serif";
const DEFAULT_NUM = 'Arial, sans-serif';
const DEFAULT_SERIF = "'Times New Roman', serif";

/** 解析輸入值為有限數值；空字串、空白或非有限值（NaN/Infinity）回傳 `null`，顯式 `0` 原樣保留。 */
export function parseFiniteNumber(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) return null;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * 解析輸入值為有限整數；先驗證有限數值再向零截斷，空字串或非有限值回傳 `null`。
 *
 * @param raw 任意待解析輸入值
 * @returns 截斷後之整數或 `null`
 */
export function parseFiniteInt(raw: unknown): number | null {
	const num = parseFiniteNumber(raw);
	return num === null ? null : Math.trunc(num);
}

export function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
	if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
	return Math.max(min, Math.min(max, val));
}

function sanitizeColor(color: unknown, fallback = '#111111'): string {
	if (typeof color !== 'string') return fallback;
	const trimmed = color.trim();
	if (/^#[0-9a-fA-F]{3,8}$/.test(trimmed) || /^[a-zA-Z]{1,24}$/.test(trimmed)) {
		return trimmed;
	}
	return fallback;
}

export const STYLE_CATEGORIES: ReadonlyArray<StyleCategoryDef> = [
	{
		key: 'note',
		label: '音符',
		legacySizeKey: 'noteSize',
		defaults: { size: 12.5, font: DEFAULT_NUM, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'accidental',
		label: '臨時升降／還原記號',
		defaults: { size: 10.5, font: DEFAULT_NUM, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'chord',
		label: '和弦音（疊在主音上方的數字）',
		defaults: { size: 12.5, font: DEFAULT_NUM, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'staff',
		label: '五線譜大小',
		defaults: { size: 12.5, font: DEFAULT_NUM, color: '#111111', bold: false, italic: false },
	},
	{
		key: 'measureNo',
		label: '小節號',
		legacySizeKey: 'measureNoSize',
		defaults: { size: 7.5, font: DEFAULT_NUM, color: '#666666', bold: false, italic: false },
	},
	{
		key: 'title',
		label: '曲名',
		legacySizeKey: 'titleSize',
		defaults: { size: 22.0, font: DEFAULT_KAI, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'subtitle',
		label: '副標題',
		defaults: { size: 11.0, font: DEFAULT_SANS, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'partName',
		label: '分部名稱',
		legacySizeKey: 'partNameSize',
		defaults: { size: 11.0, font: DEFAULT_SANS, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'composer',
		label: '編曲者',
		legacySizeKey: 'composerSize',
		defaults: { size: 10.0, font: DEFAULT_SANS, color: '#111111', bold: false, italic: false },
	},
	{
		key: 'info',
		label: '調拍速資訊列',
		legacySizeKey: 'infoSize',
		defaults: { size: 10.0, font: DEFAULT_SANS, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'section',
		label: '段落標題',
		defaults: { size: 10.0, font: DEFAULT_SANS, color: '#8b2500', bold: true, italic: false },
	},
	{
		key: 'expression',
		label: '表情文字',
		defaults: { size: 9.0, font: DEFAULT_SANS, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'dynamics',
		label: '力度',
		defaults: { size: 9.5, font: DEFAULT_SERIF, color: '#111111', bold: true, italic: true },
	},
	{
		key: 'lyric',
		label: '歌詞',
		legacySizeKey: 'lyricSize',
		defaults: { size: 9.5, font: DEFAULT_SANS, color: '#111111', bold: false, italic: false },
	},
	{
		key: 'chordName',
		label: '和弦名稱（Am、G/B）',
		defaults: { size: 10.0, font: DEFAULT_NUM, color: '#111111', bold: true, italic: false },
	},

	{
		key: 'articulation',
		label: '演奏記號',
		defaults: { size: 12.5, font: DEFAULT_NUM, color: '#111111', bold: true, italic: false },
	},
	{
		key: 'inserted',
		label: '插入文字',
		defaults: { size: 9.0, font: DEFAULT_SANS, color: '#111111', bold: false, italic: false },
	},
	// 插入文字格 1～5：各自有字級，於「樣式類別」下拉選單中設定
	...TEXT_SLOT_STYLE_KEYS.map((key, i) => ({
		key,
		label: `插入文字${i + 1}`,
		defaults: { size: 9.0, font: DEFAULT_SANS, color: '#111111', bold: false, italic: false },
	})),
	{
		key: 'footer',
		label: '頁尾',
		legacySizeKey: 'footerSize',
		defaults: { size: 8.0, font: DEFAULT_SANS, color: '#666666', bold: false, italic: false },
	},
];

/** 沒有明確指定大小時，大小跟著音符字級的類別。 */
const NOTE_LINKED_KEYS: ReadonlySet<StyleCategoryKey> = new Set([
	'accidental',
	'chord',
	'staff',
	'articulation',
]);

/** 只有大小可以調整的類別。 */
export const isSizeOnlyCategory = (key: StyleCategoryKey): boolean => key === 'staff';

export type ResolvedStyles = Record<StyleCategoryKey, ElementStyle>;

export interface ResolvedLayout {
	paper: string;
	orientation: string;
	lineBreakMode: 'source' | 'fixed' | 'auto';
	barsPerLine: number;
	margins: {
		top: number;
		bottom: number;
		left: number;
		right: number;
	};
	lineGap: number;
	lyricSpacing: number;
	showHeader: boolean;
	showFooter: boolean;
	measureNoPosition: MeasureNoPosition;
	measureNoEnclosure: MeasureNoEnclosure;
	measureNoOffset: {
		lineStart: Offset2D;
		lineEnd: Offset2D;
	};
	lyricOffsets: Record<string, Offset2D>;
}

const CATEGORY_MAP = new Map<StyleCategoryKey, StyleCategoryDef>(STYLE_CATEGORIES.map((c) => [c.key, c]));

function isStyleObject(val: unknown): val is Partial<ElementStyle> {
	return typeof val === 'object' && val !== null;
}

export function resolveStyles(rawStyles?: Record<string, number | Partial<ElementStyle>>): ResolvedStyles {
	const src = rawStyles ?? {};
	const noteLegacy = typeof src.noteSize === 'number' ? src.noteSize : undefined;
	const noteObj = isStyleObject(src.note) ? src.note : undefined;
	const noteSize = clampFinite(noteObj?.size ?? noteLegacy, 4, 72, DEFAULT_NOTE_SIZE);

	const out = {} as ResolvedStyles;
	for (const cat of STYLE_CATEGORIES) {
		const legacy =
			cat.legacySizeKey && typeof src[cat.legacySizeKey] === 'number'
				? (src[cat.legacySizeKey] as number)
				: undefined;
		const obj = isStyleObject(src[cat.key]) ? (src[cat.key] as Partial<ElementStyle>) : undefined;

		// 沒有明確指定大小時，依比例跟著音符字級
		const linkedDefaultSize =
			cat.key === 'accidental'
				? Number(((DEFAULT_ACCIDENTAL_SIZE / DEFAULT_NOTE_SIZE) * noteSize).toFixed(2))
				: NOTE_LINKED_KEYS.has(cat.key)
					? noteSize
					: cat.defaults.size;
		const resolvedFont =
			typeof obj?.font === 'string' && obj.font.trim() ? obj.font.trim() : cat.defaults.font;

		out[cat.key] = {
			size: clampFinite(obj?.size ?? legacy, 4, 72, linkedDefaultSize),
			font: resolvedFont,
			color: sanitizeColor(obj?.color, cat.defaults.color),
			bold: typeof obj?.bold === 'boolean' ? obj.bold : cat.defaults.bold,
			italic: typeof obj?.italic === 'boolean' ? obj.italic : cat.defaults.italic,
		};
	}
	return out;
}

export function setCategoryStyle(
	project: JianpuProject,
	key: StyleCategoryKey,
	patch: Partial<ElementStyle>,
): ElementStyle {
	project.styles ??= {};
	const prevObj = isStyleObject(project.styles[key])
		? (project.styles[key] as Partial<ElementStyle>)
		: undefined;
	const keepLinkedSize = NOTE_LINKED_KEYS.has(key) && patch.size === undefined && prevObj?.size === undefined;

	const current = resolveStyles(project.styles)[key];
	const next: ElementStyle = {
		size: patch.size !== undefined ? clampFinite(patch.size, 4, 72, current.size) : current.size,
		font: typeof patch.font === 'string' && patch.font.trim() ? patch.font : current.font,
		color: patch.color !== undefined ? sanitizeColor(patch.color, current.color) : current.color,
		bold: typeof patch.bold === 'boolean' ? patch.bold : current.bold,
		italic: typeof patch.italic === 'boolean' ? patch.italic : current.italic,
	};
	if (keepLinkedSize) {
		project.styles[key] = {
			font: next.font,
			color: next.color,
			bold: next.bold,
			italic: next.italic,
		};
	} else {
		project.styles[key] = next;
		const def = CATEGORY_MAP.get(key);
		if (def?.legacySizeKey) {
			project.styles[def.legacySizeKey] = next.size;
		}
	}
	return next;
}

export function normalizeMeasureNoPosition(raw: unknown): MeasureNoPosition {
	return raw === 'lineEnd' || raw === 'none' ? raw : 'lineStart';
}

export function normalizeMeasureNoEnclosure(raw: unknown): MeasureNoEnclosure {
	return raw === 'box' || raw === 'paren' ? raw : 'none';
}

function resolveOffset2D(raw?: Partial<Offset2D>): Offset2D {
	return {
		dx: clampFinite(raw?.dx, -400, 400, 0),
		dy: clampFinite(raw?.dy, -400, 400, 0),
	};
}

function resolveLyricOffsets(raw?: Record<string, Partial<Offset2D>>): Record<string, Offset2D> {
	if (!raw || typeof raw !== 'object') return {};
	const out: Record<string, Offset2D> = {};
	for (const [key, val] of Object.entries(raw)) {
		if (!/^[1-9]\d*$/.test(key) || typeof val !== 'object' || val === null) continue;
		const off = resolveOffset2D(val);
		if (off.dx !== 0 || off.dy !== 0) {
			out[key] = off;
		}
	}
	return out;
}

function cloneResolvedLayout(rl: ResolvedLayout): ResolvedLayout {
	const lyricOffsetsCopy: Record<string, Offset2D> = {};
	for (const [k, v] of Object.entries(rl.lyricOffsets)) {
		lyricOffsetsCopy[k] = { ...v };
	}
	return {
		...rl,
		margins: { ...rl.margins },
		measureNoOffset: {
			lineStart: { ...rl.measureNoOffset.lineStart },
			lineEnd: { ...rl.measureNoOffset.lineEnd },
		},
		lyricOffsets: lyricOffsetsCopy,
	};
}

export type PaperSize = 'A4' | 'A3';
export type PaperOrientation = 'portrait' | 'landscape';

export interface PaperDimensions {
	width: number;
	height: number;
}

/** 正規化紙張規格為 `'A4'` 或 `'A3'`。 */
function normalizePaperSize(paper?: string): PaperSize {
	return typeof paper === 'string' && paper.trim().toUpperCase() === 'A3' ? 'A3' : 'A4';
}

/** 正規化頁面方向為 `'portrait'`（直式）或 `'landscape'`（橫式）。 */
function normalizePaperOrientation(orientation?: string): PaperOrientation {
	return typeof orientation === 'string' && orientation.trim().toLowerCase() === 'landscape'
		? 'landscape'
		: 'portrait';
}

/** 依紙張規格（`A4`／`A3`）與方向（`portrait`／`landscape`）回傳 SVG／PDF 點數寬高。 */
export function resolvePaperDimensions(
	paper?: PaperSize | string,
	orientation?: PaperOrientation | string,
): PaperDimensions {
	const isA3 = normalizePaperSize(paper) === 'A3';
	const isLandscape = normalizePaperOrientation(orientation) === 'landscape';
	const baseW = isA3 ? 842 : 595;
	const baseH = isA3 ? 1191 : 842;
	return isLandscape ? { width: baseH, height: baseW } : { width: baseW, height: baseH };
}

export function resolveLayout(raw?: Partial<ProjectLayout>): ResolvedLayout {
	const mode = raw?.lineBreakMode;
	const lineBreakMode: 'source' | 'fixed' | 'auto' = mode === 'fixed' || mode === 'auto' ? mode : 'source';
	return {
		paper: normalizePaperSize(raw?.paper),
		orientation: normalizePaperOrientation(raw?.orientation),
		lineBreakMode,
		barsPerLine: Math.trunc(clampFinite(raw?.barsPerLine, 1, 16, 4)),
		margins: {
			top: clampFinite(raw?.margins?.top, 12, 140, 44),
			bottom: clampFinite(raw?.margins?.bottom, 12, 140, 44),
			left: clampFinite(raw?.margins?.left, 12, 140, 42),
			right: clampFinite(raw?.margins?.right, 12, 140, 42),
		},
		lineGap: clampFinite(raw?.lineGap, -16, 80, 0),
		lyricSpacing: clampFinite(raw?.lyricSpacing, 0, 24, 3.5),
		showHeader: typeof raw?.showHeader === 'boolean' ? raw.showHeader : true,
		showFooter: typeof raw?.showFooter === 'boolean' ? raw.showFooter : true,
		measureNoPosition: normalizeMeasureNoPosition(raw?.measureNoPosition),
		measureNoEnclosure: normalizeMeasureNoEnclosure(raw?.measureNoEnclosure),
		measureNoOffset: {
			lineStart: resolveOffset2D(raw?.measureNoOffset?.lineStart),
			lineEnd: resolveOffset2D(raw?.measureNoOffset?.lineEnd),
		},
		lyricOffsets: resolveLyricOffsets(raw?.lyricOffsets),
	};
}

export function toggleMeasureBreak(
	part: Part,
	measureNo: number,
	kind: 'sysBreak' | 'pageBreak',
	enabled: boolean,
): boolean {
	const pm = part.measures.find((m) => m.no === measureNo);
	if (!pm) return false;
	if (kind === 'sysBreak') {
		// 僅異動使用者手動斷行標記，保留原譜 sysBreak 以便切回「依原譜」模式
		pm.manualBreak = enabled;
	} else {
		pm.pageBreak = enabled;
	}
	return true;
}

export function createStyleTemplate(
	name: string,
	rawStyles: Record<string, number | Partial<ElementStyle>>,
	rawLayout: Partial<ProjectLayout>,
): StyleTemplate {
	const trimmed = name.trim() || '未命名範本';
	const resolvedStyles = resolveStyles(rawStyles);
	const stylesOut: Record<string, number | Partial<ElementStyle>> = {};
	for (const cat of STYLE_CATEGORIES) {
		const val = resolvedStyles[cat.key];
		stylesOut[cat.key] = { ...val };
		if (cat.legacySizeKey) stylesOut[cat.legacySizeKey] = val.size;
	}
	return {
		name: trimmed,
		styles: stylesOut,
		layout: cloneResolvedLayout(resolveLayout(rawLayout)),
	};
}

/** 替換版面設定；總譜的小節寬度屬於樂譜內容，不隨版面設定或範本改變。 */
export function replaceLayout(project: JianpuProject, next: ProjectLayout): void {
	const { scoreMeasureWidths, scoreLineStarts, scoreRowGaps, scoreInnerRowGaps, scoreLineEnds } =
		project.layout;
	project.layout = {
		...next,
		...(scoreMeasureWidths && { scoreMeasureWidths }),
		...(scoreLineStarts && { scoreLineStarts }),
		...(scoreRowGaps && { scoreRowGaps }),
		...(scoreInnerRowGaps && { scoreInnerRowGaps }),
		...(scoreLineEnds && { scoreLineEnds }),
	};
}

export function applyStyleTemplate(project: JianpuProject, template: StyleTemplate): void {
	const resolvedStyles = resolveStyles(template.styles);
	for (const cat of STYLE_CATEGORIES) {
		setCategoryStyle(project, cat.key, resolvedStyles[cat.key]);
	}
	replaceLayout(project, cloneResolvedLayout(resolveLayout(template.layout)));
}

export interface StorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

const TEMPLATE_STORAGE_KEY = 'jianpu_editor_style_templates_v1';

export function listStyleTemplates(storage?: StorageLike | null): StyleTemplate[] {
	if (!storage) return [];
	try {
		const raw = storage.getItem(TEMPLATE_STORAGE_KEY);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is StyleTemplate =>
				typeof item === 'object' &&
				item !== null &&
				typeof item.name === 'string' &&
				typeof item.styles === 'object' &&
				item.styles !== null &&
				typeof item.layout === 'object' &&
				item.layout !== null,
		);
	} catch {
		return [];
	}
}

export function saveStyleTemplateToStorage(
	storage: StorageLike | null | undefined,
	template: StyleTemplate,
): StyleTemplate[] {
	if (!storage) return [template];
	const existing = listStyleTemplates(storage).filter((t) => t.name !== template.name);
	const next = [...existing, template];
	try {
		storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(next));
	} catch {
		// 忽略無痕模式或 localStorage 配額已滿錯誤
	}
	return next;
}

export function deleteStyleTemplateFromStorage(
	storage: StorageLike | null | undefined,
	name: string,
): StyleTemplate[] {
	if (!storage) return [];
	const next = listStyleTemplates(storage).filter((t) => t.name !== name);
	try {
		storage.setItem(TEMPLATE_STORAGE_KEY, JSON.stringify(next));
	} catch {
		// 忽略無痕模式或 localStorage 配額已滿錯誤
	}
	return next;
}

export function svgColor(color: string): string {
	const safe = sanitizeColor(color);
	return escapeXml(safe.toLowerCase() === '#111111' ? '#111' : safe);
}
