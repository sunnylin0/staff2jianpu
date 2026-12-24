/**
 * 五線譜轉接模組：唯一接觸 abcjs 內部模組的地方（見 ADR-0006）。
 *
 * abcjs 負責建立元素、符桿、符槓與圖形，x 座標由呼叫端決定。
 * 本模組會帶入整套 abcjs，其他程式只能以 `import()` 動態載入。
 */
import Parse from 'abcjs/src/parse/abc_parse.js';
import AbstractEngraver, {
	type AbcAbsoluteElement,
	type AbcStaffGroup,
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
import { SvgPaper } from './svg-paper';

const STAFF_COLOR = '#111';

/** 一個待定位的五線譜元素；`left`、`right` 是相對於定位點的占寬。 */
export interface StaffSlot {
	voiceIndex: number;
	/** `note`、`rest`、`bar`，或行首的譜號、調號、拍號（`staff-extra`）。 */
	type: string;
	left: number;
	right: number;
}

export interface StaffLineSvg {
	svg: string;
	width: number;
	height: number;
}

/** 定位點與 abcjs 元素 x 的距離：音符取音符頭中心，其餘取左緣。 */
function anchorOffset(el: AbcAbsoluteElement): number {
	const head = el.heads[0];
	return el.type === 'note' && head ? head.dx + head.w / 2 : 0;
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

/** 由呼叫端決定位置後寫回 abcjs 元素，並檢查數量與數值。 */
function applyPositions(staffGroup: AbcStaffGroup, place: (slots: StaffSlot[]) => number[]): void {
	const items = staffGroup.voices.flatMap((voice, voiceIndex) =>
		voice.children.map((el) => ({ el, voiceIndex, offset: anchorOffset(el) })),
	);
	const xs = place(
		items.map(({ el, voiceIndex, offset }) => ({
			voiceIndex,
			type: el.type.startsWith('staff-extra') ? 'staff-extra' : el.type,
			left: offset - el.extraw,
			right: el.w - offset,
		})),
	);
	if (xs.length !== items.length || !xs.every(Number.isFinite)) {
		throw new Error(`五線譜元素位置無效：需要 ${items.length} 個有限數值`);
	}
	items.forEach(({ el, offset }, i) => el.setX(xs[i]! - offset));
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
	const parser = new Parse();
	parser.parse(abc);
	const tune = parser.getTune();
	const staff = tune.lines.find((line) => line.staff)?.staff;
	if (!staff) throw new Error('ABC 內容沒有可繪製的樂譜');

	const paper = new SvgPaper();
	const classes = new Classes({ shouldAddClasses: true });
	const getFontAndAttr = new GetFontAndAttr(tune.formatting, classes);
	const renderer = createHeadlessRenderer(paper, classes, getFontAndAttr, width);

	const engraver = new AbstractEngraver(new GetTextSize(getFontAndAttr, paper), 0, {});
	// 未設定符桿高度時，三連音與譜表高度會變成 NaN
	engraver.setStemHeight(renderer.spacing.stemHeight);
	const meter = tune.getMeterFraction();
	engraver.measureLength = meter.num / meter.den;
	const staffGroup = engraver.createABCLine(staff, null, 0);

	applyPositions(staffGroup, place);
	staffGroup.startx = 0;
	staffGroup.setWidth(width);
	staffGroup.voices.forEach((voice) => layoutVoice(voice));
	setUpperAndLowerElements(renderer, staffGroup);
	staffGroup.setHeight();

	classes.incrLine();
	drawStaffGroup(renderer, staffGroup, new Selectables(paper, false, 0), 0);

	const height = staffGroup.height * spacing.STEP;
	return {
		svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height.toFixed(2)}">${paper.toSvg()}</svg>`,
		width,
		height,
	};
}
