/**
 * 五線譜轉接模組：唯一接觸 abcjs 內部模組的地方（見 ADR-0006）。
 *
 * abcjs 負責建立元素、符桿、符槓與圖形，x 座標由呼叫端決定。
 * 本模組會帶入整套 abcjs，其他程式只能以 `import()` 動態載入。
 */
import Parse, { type ParsedElement } from 'abcjs/src/parse/abc_parse.js';
import AbstractEngraver, {
	type AbcAbsoluteElement,
	type AbcRelativeElement,
	type AbcStaffGroup,
	type AbcTriplet,
	type AbcVoiceElement,
} from 'abcjs/src/write/creation/abstract-engraver.js';
import Selectables from 'abcjs/src/write/draw/selectables.js';
import drawStaffGroup from 'abcjs/src/write/draw/staff-group.js';
import Classes from 'abcjs/src/write/helpers/classes.js';
import GetFontAndAttr from 'abcjs/src/write/helpers/get-font-and-attr.js';
import GetTextSize from 'abcjs/src/write/helpers/get-text-size.js';
import spacing from 'abcjs/src/write/helpers/spacing.js';
import setUpperAndLowerElements from 'abcjs/src/write/layout/set-upper-and-lower-elements.js';
import layoutVoice from 'abcjs/src/write/layout/voice.js';
import Renderer from 'abcjs/src/write/renderer.js';
import { staffLineToAbc } from './staff-abc';
import type { StaffBox, StaffMeasure } from './staff-elements';
import { SvgPaper } from './svg-paper';

const STAFF_COLOR = '#111';

/** 一個待定位的五線譜元素；`left`、`right` 是相對於定位點的占寬。 */
export interface StaffSlot {
	voiceIndex: number;
	/** `note`、`rest`、`bar`，或行首的譜號、調號、拍號（`staff-extra`）。 */
	type: string;
	left: number;
	right: number;
	/** 音符頭或休止符寬度的一半；其他元素為 0。 */
	halfHead: number;
}

export interface StaffLineSvg {
	svg: string;
	width: number;
	height: number;
}

/** 定位點與 abcjs 元素 x 的距離：音符與休止符取圖形中心，其餘取左緣。 */
function anchorOffset(el: AbcAbsoluteElement): number {
	const head = el.heads[0];
	return (el.type === 'note' || el.type === 'rest') && head ? head.dx + head.w / 2 : 0;
}

/** 借用 abcjs `Renderer` 的座標與間距方法，但不執行需要瀏覽器的建構子。 */
function createHeadlessRenderer(
	paper: SvgPaper,
	classes: Classes,
	getFontAndAttr: GetFontAndAttr,
	width: number,
): Renderer {
	const renderer = Object.create(Renderer.prototype) as Renderer;
	const controller = { classes, getFontAndAttr, width, renderer };
	Object.assign(renderer, {
		paper,
		controller,
		y: 0,
		padding: { top: 0, right: 0, bottom: 0, left: 0 },
		lineThickness: 0,
		foregroundColor: STAFF_COLOR,
		firefox: false,
	});
	renderer.initVerticalSpace();
	return renderer;
}

/** 列出所有待定位元素，順序為逐聲部、由左到右。 */
function listItems(
	staffGroup: AbcStaffGroup,
): Array<{ el: AbcAbsoluteElement; offset: number; slot: StaffSlot }> {
	return staffGroup.voices.flatMap((voice, voiceIndex) =>
		voice.children.map((el) => {
			const offset = anchorOffset(el);
			const slot: StaffSlot = {
				voiceIndex,
				type: el.type.startsWith('staff-extra') ? 'staff-extra' : el.type,
				left: offset - el.extraw,
				right: el.w - offset,
				halfHead: offset > 0 ? el.heads[0]!.w / 2 : 0,
			};
			return { el, offset, slot };
		}),
	);
}

/** 由呼叫端決定位置後寫回 abcjs 元素，並檢查數量與數值。 */
function applyPositions(staffGroup: AbcStaffGroup, place: (slots: StaffSlot[]) => number[]): void {
	const items = listItems(staffGroup);
	const xs = place(items.map(({ slot }) => slot));
	if (xs.length !== items.length || !xs.every(Number.isFinite)) {
		throw new Error(`五線譜元素位置無效：需要 ${items.length} 個有限數值`);
	}
	items.forEach(({ el, offset }, i) => el.setX(xs[i]! - offset));
}

interface EngraveOptions {
	/** 行首不顯示拍號。 */
	hideTime?: boolean;
	/** 各小節是否只有第一聲部有內容；符桿方向與休止符高度依單聲部處理。 */
	soloMeasures?: readonly boolean[];
}

/** 解析單行 ABC 並建立 abcjs 元素，尚未決定位置。 */
function engrave(
	abc: string,
	width: number,
	{ hideTime = false, soloMeasures = [] }: EngraveOptions = {},
): { paper: SvgPaper; classes: Classes; renderer: Renderer; staffGroup: AbcStaffGroup } {
	const parser = new Parse();
	parser.parse(abc);
	const tune = parser.getTune();
	const staff = tune.lines.find((line) => line.staff)?.staff;
	if (!staff) throw new Error('ABC 內容沒有可繪製的樂譜');
	if (hideTime) for (const row of staff) delete row.meter;
	if (staff[0]!.voices.length > 1) applySoloStems(staff[0]!.voices[0]!, soloMeasures);

	const paper = new SvgPaper();
	const classes = new Classes({ shouldAddClasses: true });
	const getFontAndAttr = new GetFontAndAttr(tune.formatting, classes);
	const renderer = createHeadlessRenderer(paper, classes, getFontAndAttr, width);

	const engraver = new AbstractEngraver(new GetTextSize(getFontAndAttr, paper), 0, {
		graceSlurs: true,
	});
	// 未設定符桿高度時，三連音與譜表高度會變成 NaN
	engraver.setStemHeight(renderer.spacing.stemHeight);
	const meter = tune.getMeterFraction();
	engraver.measureLength = meter.num / meter.den;
	return { paper, classes, renderer, staffGroup: engraver.createABCLine(staff, null, 0) };
}

/** 多聲部的行中，只有第一聲部有內容的小節改回依音高決定符桿方向。 */
function applySoloStems(voice: ParsedElement[], soloMeasures: readonly boolean[]): void {
	const source = voice.splice(0);
	let measure = 0;
	let applied: 'up' | 'auto' = 'up';
	for (const el of source) {
		const wanted = soloMeasures[measure] ? 'auto' : 'up';
		if (el.el_type === 'note' && wanted !== applied) {
			voice.push({ el_type: 'stem', direction: wanted });
			applied = wanted;
		}
		voice.push(el);
		if (el.el_type === 'bar') measure += 1;
	}
}

interface HeadBox {
	left: number;
	right: number;
	y: number;
}

/** 音符或休止符的範圍，座標為 abcjs 原尺寸。 */
export interface StaffNoteExtent {
	left: number;
	right: number;
	top: number;
	bottom: number;
	/** 音符頭以外的符桿區段；沒有符桿時為 `null`。 */
	stem: { x: number; top: number; bottom: number } | null;
	/** 各音符頭的左右緣與中心高度，由低音到高音；休止符為空陣列。 */
	heads: HeadBox[];
	/** 主音左側的倚音音符頭，由左到右。 */
	graces: HeadBox[];
}

/** 連音數字的高度與左右寬度，單位分別為音級與像素。 */
const TUPLET_TEXT = { above: 1, below: 3, half: 5 };

/** 連音數字或括弧涵蓋的範圍；高度為音級。 */
function tripletSpan(triplet: AbcTriplet): { left: number; right: number; high: number; low: number } {
	const { anchor1, anchor2, hasBeam, startNote, endNote, xTextPos, yTextPos } = triplet;
	const text = { high: yTextPos + TUPLET_TEXT.above, low: yTextPos - TUPLET_TEXT.below };
	if (hasBeam || startNote === undefined || endNote === undefined) {
		return { left: xTextPos - TUPLET_TEXT.half, right: xTextPos + TUPLET_TEXT.half, ...text };
	}
	return {
		left: anchor1.x,
		right: anchor2.x + anchor2.w,
		high: Math.max(startNote, endNote, text.high),
		low: Math.min(startNote, endNote, text.low),
	};
}

/** 主音的符桿扣除音符頭後的區段；倚音的符桿在主音左側，不列入。 */
function stemSpan(el: AbcAbsoluteElement): { x: number; high: number; low: number } | null {
	const stem = el.children.find((c) => c.type === 'stem' && c.dx > -1 && c.pitch2 !== undefined);
	if (!stem || el.type !== 'note') return null;
	const pitches = el.heads.map((head) => head.pitch);
	const ends = [stem.pitch, stem.pitch2!];
	const above = Math.max(...ends) - Math.max(...pitches);
	const below = Math.min(...pitches) - Math.min(...ends);
	return above > below
		? { x: stem.x, high: Math.max(...ends), low: Math.max(...pitches) + 1 }
		: { x: stem.x, high: Math.min(...pitches) - 1, low: Math.min(...ends) };
}

/** 列出一個聲部各音符與休止符的範圍，連音數字與括弧算進所涵蓋的音符。 */
function noteExtents(voice: AbcVoiceElement, yOf: (pitch: number) => number): StaffNoteExtent[] {
	const triplets = voice.otherchildren
		.filter((c): c is AbcTriplet => c !== 'bar' && c.type === 'TripletElem')
		.map(tripletSpan);
	return voice.children
		.filter((el) => el.type === 'note' || el.type === 'rest')
		.map((el) => {
			const head = el.heads[0];
			const x = head ? head.x - head.dx : 0;
			const left = x + el.extraw;
			const right = x + el.w;
			const spans = triplets.filter((t) => t.left < right && t.right > left);
			const stem = stemSpan(el);
			const toBox = (h: AbcRelativeElement): HeadBox => ({ left: h.x, right: h.x + h.w, y: yOf(h.pitch) });
			return {
				left,
				right,
				top: yOf(Math.max(el.top ?? 0, ...spans.map((t) => t.high))),
				bottom: yOf(Math.min(el.bottom ?? 0, ...spans.map((t) => t.low))),
				stem: stem && { x: stem.x, top: yOf(stem.high), bottom: yOf(stem.low) },
				heads: el.type === 'note' ? [...el.heads].sort((a, b) => a.pitch - b.pitch).map(toBox) : [],
				graces: el.children.filter((c) => c.c?.startsWith('noteheads') && !el.heads.includes(c)).map(toBox),
			};
		});
}

interface DrawnStaff {
	content: string;
	height: number;
	topLineY: number;
	bottomLineY: number;
	/** 各聲部依序的音符與休止符範圍，含沒有內容時看不見的休止符。 */
	noteExtents: StaffNoteExtent[][];
}

/** 定位、計算符槓與高度後繪製；回傳的圖形座標由 (0, 0) 開始。 */
function drawEngraved(
	{ paper, classes, renderer, staffGroup }: ReturnType<typeof engrave>,
	width: number,
	place: (slots: StaffSlot[]) => number[],
): DrawnStaff {
	applyPositions(staffGroup, place);
	staffGroup.startx = 0;
	staffGroup.setWidth(width);
	staffGroup.voices.forEach((voice) => layoutVoice(voice));
	setUpperAndLowerElements(renderer, staffGroup);
	staffGroup.setHeight();

	classes.incrLine();
	drawStaffGroup(renderer, staffGroup, new Selectables(paper, false, 0), 0);
	const { bottomLine } = staffGroup.staffs[0]!;
	return {
		content: paper.toSvg(),
		height: staffGroup.height * spacing.STEP,
		// 第五線剛好在 y = 0 時，abcjs 記錄的 topLine 會誤為第四線
		topLineY: bottomLine - 8 * spacing.STEP,
		bottomLineY: bottomLine,
		// 第一線為第 2 音級
		noteExtents: staffGroup.voices.map((voice) =>
			noteExtents(voice, (pitch) => bottomLine - (pitch - 2) * spacing.STEP),
		),
	};
}

/**
 * 將單行 ABC 繪製成五線譜 SVG，元素的 x 由 `place` 決定。
 *
 * @param abc 只含一行樂譜的 ABC 文字
 * @param width 五線譜寬度，圖形座標由 0 開始
 * @param place 依各元素占寬回傳定位點 x，順序與傳入的元素相同
 */
export function renderStaffLine(
	abc: string,
	width: number,
	place: (slots: StaffSlot[]) => number[],
): StaffLineSvg {
	const { content, height } = drawEngraved(engrave(abc, width), width, place);
	return {
		svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height.toFixed(2)}">${content}</svg>`,
		width,
		height,
	};
}

/** 譜號、調號、拍號之間與後方的空隙。 */
const SIGNATURE_GAP = 5;

/** 依序排開譜號、調號、拍號，回傳各自的左緣與總寬（含後方空隙）。 */
function placeSignatures(slots: readonly StaffSlot[]): { xs: number[]; width: number } {
	let width = 0;
	const xs = slots.map((slot) => {
		const x = width;
		width += slot.right + SIGNATURE_GAP;
		return x;
	});
	return { xs, width };
}

/** 編輯時多數小節內容不變，保留量測結果避免重複解析。 */
const measureCache = new Map<string, { boxes: StaffBox[][]; signatureWidth: number }>();
const MEASURE_CACHE_LIMIT = 4000;

/**
 * 量測一個小節各聲部音符的占寬，以及小節開頭調號與拍號變更所需的寬度（abcjs 原尺寸）。
 *
 * @param prev 前一個小節；沒有時視為調號與拍號不變
 */
export function measureStaffMeasure(
	measure: StaffMeasure,
	prev?: StaffMeasure,
): { boxes: StaffBox[][]; signatureWidth: number } {
	// 行首的調號會併入譜號，因此在前面放一個空小節
	const abc = staffLineToAbc([{ ...(prev ?? measure), clef: measure.clef, voices: [] }, measure]);
	const cached = measureCache.get(abc);
	if (cached) return cached;

	const slots = listItems(engrave(abc, 0).staffGroup).map(({ slot }) => slot);
	const voiceCount = Math.max(1, measure.voices.length);
	const rows = Array.from({ length: voiceCount }, (_, v) => {
		const row = slots.filter((slot) => slot.voiceIndex === v);
		return row.slice(row.findIndex((slot) => slot.type === 'bar') + 1);
	});
	const result = {
		boxes: rows.map((row) => row.filter((slot) => slot.type === 'note' || slot.type === 'rest')),
		signatureWidth: placeSignatures(rows[0]!.filter((slot) => slot.type === 'staff-extra')).width,
	};
	if (measureCache.size >= MEASURE_CACHE_LIMIT) measureCache.clear();
	measureCache.set(abc, result);
	return result;
}

const leadCache = new Map<string, number>();

/** 行首譜號、調號與拍號所需的寬度（abcjs 原尺寸）。 */
export function measureStaffLead(measure: StaffMeasure, showTime: boolean): number {
	const abc = staffLineToAbc([{ ...measure, voices: [] }]);
	const key = `${showTime}|${abc}`;
	let width = leadCache.get(key);
	if (width === undefined) {
		const slots = listItems(engrave(abc, 0, { hideTime: !showTime }).staffGroup).map(({ slot }) => slot);
		width = placeSignatures(slots.filter((slot) => slot.type === 'staff-extra')).width;
		leadCache.set(key, width);
	}
	return width;
}

/** 已決定水平位置的小節，座標為 abcjs 原尺寸。 */
export interface PlacedStaffMeasure extends StaffMeasure {
	/** 小節開頭調號與拍號變更的左緣。 */
	signatureX: number;
	/** 各聲部依序的音符與休止符中心；沒有內容的聲部可省略。 */
	noteXs: number[][];
	barX: number;
}

/** 編輯時只有少數行改變，其餘沿用先前的圖形。 */
const lineCache = new Map<string, DrawnStaff>();
const LINE_CACHE_LIMIT = 1000;

/**
 * 繪製一行五線譜，音符位置由呼叫端指定；小節線須由呼叫端另外繪製。
 *
 * @returns 圖形內容、第一線與第五線的高度，以及各音符的範圍
 */
export function drawStaffLine(
	measures: readonly PlacedStaffMeasure[],
	width: number,
	showTime: boolean,
): DrawnStaff {
	const soloMeasures = measures.map((m) => m.voices.slice(1).every((events) => events.length === 0));
	const abc = staffLineToAbc(measures);
	const positions = measures.map((m) => [m.signatureX, m.barX, m.noteXs]);
	const cacheKey = JSON.stringify([abc, width, showTime, soloMeasures, positions]);
	const cached = lineCache.get(cacheKey);
	if (cached) return cached;

	const engraved = engrave(abc, width, { hideTime: !showTime, soloMeasures });
	const drawn = drawEngraved(engraved, width, (slots) => {
		const xs: number[] = [];
		const voiceCount = Math.max(...slots.map((slot) => slot.voiceIndex)) + 1;
		for (let v = 0; v < voiceCount; v += 1) {
			let measure = 0;
			let note = 0;
			// 同一小節開頭連續的調號與拍號依序排開
			let signatureX = 0;
			for (const slot of slots.filter((s) => s.voiceIndex === v)) {
				const placed = measures[measure]!;
				if (slot.type === 'staff-extra') {
					xs.push(signatureX);
					signatureX += slot.right + SIGNATURE_GAP;
				} else if (slot.type === 'bar') {
					xs.push(placed.barX);
					measure += 1;
					note = 0;
					signatureX = measures[measure]?.signatureX ?? 0;
				} else {
					// 沒有內容的聲部以看不見的休止符填滿
					const row = placed.noteXs[v] ?? [];
					xs.push(row.length > 0 ? row[note]! : placed.signatureX);
					note += 1;
				}
			}
		}
		return xs;
	});
	if (lineCache.size >= LINE_CACHE_LIMIT) lineCache.clear();
	lineCache.set(cacheKey, drawn);
	return drawn;
}
