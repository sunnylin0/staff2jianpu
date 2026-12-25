/**
 * abcjs 6.7.3 內部模組的最小型別宣告，只列出 staff-builder.ts 用到的部分。
 * 內部模組沒有語意化版本保護，升級 abcjs 前須逐一核對。
 */

declare module 'abcjs/src/parse/abc_parse.js' {
	export interface ParsedElement {
		el_type: string;
		direction?: string;
		/** 在 ABC 原文中的結束位置。 */
		endChar?: number;
		gracenotes?: ParsedGraceNote[];
	}
	export interface ParsedGraceNote {
		/** 音級高度，第一線為 2。 */
		verticalPos: number;
		accidental?: string;
	}
	export interface ParsedStaff {
		clef: unknown;
		meter?: unknown;
		voices: ParsedElement[][];
	}
	export interface ParsedTune {
		formatting: Record<string, unknown>;
		lines: Array<{ staff?: ParsedStaff[] }>;
		getMeterFraction(): { num: number; den: number };
	}
	export default class Parse {
		parse(abc: string): void;
		getTune(): ParsedTune;
		getWarnings(): string[] | undefined;
	}
}

declare module 'abcjs/src/write/creation/elements/relative-element.js' {
	/** 內容與 `AbcRelativeElement` 相同。 */
	export default class RelativeElement {
		constructor(
			glyph: string | null | undefined,
			dx: number,
			width: number,
			pitch: number,
			options?: Record<string, unknown>,
		);
	}
}

declare module 'abcjs/src/write/creation/abstract-engraver.js' {
	export interface AbcRelativeElement {
		dx: number;
		w: number;
		x: number;
		type: string;
		/** 字符名稱；符桿等沒有。 */
		c?: string | null;
		pitch: number;
		/** 符桿另一端的音級；其他圖形沒有。 */
		pitch2?: number;
		top: number;
		bottom: number;
		scalex: number;
		scaley: number;
	}
	/** 倚音連到主音的弧線。 */
	export interface AbcGraceSlur {
		type: 'TieElem';
		isGrace: true;
		anchor1: AbcRelativeElement;
	}
	/** 連音數字與括弧；高度以音級表示，排版後才有值。 */
	export interface AbcTriplet {
		type: 'TripletElem';
		anchor1: AbcRelativeElement;
		anchor2: AbcRelativeElement;
		hasBeam: boolean;
		/** 括弧在上方；連在同一組符槓時沒有值。 */
		up?: boolean;
		startNote?: number;
		endNote?: number;
		xTextPos: number;
		yTextPos: number;
	}
	export interface AbcAbsoluteElement {
		type: string;
		/** 所有圖形的最高與最低音級，含符桿與倚音。 */
		top?: number;
		bottom?: number;
		children: AbcRelativeElement[];
		w: number;
		extraw: number;
		heads: AbcRelativeElement[];
		setX(x: number): void;
		addExtra(child: AbcRelativeElement): void;
		addFixed(child: AbcRelativeElement): void;
	}
	export interface AbcVoiceElement {
		children: AbcAbsoluteElement[];
		otherchildren: Array<AbcTriplet | AbcGraceSlur | { type: string } | 'bar'>;
	}
	export interface AbcStaffGroup {
		startx: number;
		height: number;
		voices: AbcVoiceElement[];
		/** 第一線的 y，繪製後才有值。 */
		staffs: Array<{ bottomLine: number }>;
		setWidth(width: number): void;
		setHeight(): void;
	}
	export default class AbstractEngraver {
		constructor(getTextSize: unknown, tuneNumber: number, options: Record<string, unknown>);
		measureLength: number;
		setStemHeight(heightInPixels: number): void;
		addGraceNotes(
			el: unknown,
			voice: AbcVoiceElement,
			target: AbcAbsoluteElement,
			...rest: unknown[]
		): number;
		createABCLine(staffs: unknown[], tempo: unknown, lineIndex: number): AbcStaffGroup;
	}
}

declare module 'abcjs/src/write/layout/voice.js' {
	export default function layoutVoice(voice: unknown): void;
}

declare module 'abcjs/src/write/layout/set-upper-and-lower-elements.js' {
	export default function setUpperAndLowerElements(renderer: unknown, staffGroup: unknown): void;
}

declare module 'abcjs/src/write/draw/staff-group.js' {
	export default function drawStaffGroup(
		renderer: unknown,
		staffGroup: unknown,
		selectables: unknown,
		lineNumber: number,
	): void;
}

declare module 'abcjs/src/write/draw/selectables.js' {
	export default class Selectables {
		constructor(paper: unknown, selectTypes: boolean | undefined, tuneNumber: number);
	}
}

declare module 'abcjs/src/write/renderer.js' {
	export default class Renderer {
		constructor(paper: unknown);
		spacing: { stemHeight: number };
		initVerticalSpace(): void;
	}
}

declare module 'abcjs/src/write/helpers/classes.js' {
	export default class Classes {
		constructor(options: { shouldAddClasses: boolean });
		incrLine(): void;
	}
}

declare module 'abcjs/src/write/helpers/get-font-and-attr.js' {
	export default class GetFontAndAttr {
		constructor(formatting: unknown, classes: unknown);
	}
}

declare module 'abcjs/src/write/helpers/get-text-size.js' {
	export default class GetTextSize {
		constructor(getFontAndAttr: unknown, paper: unknown);
	}
}

declare module 'abcjs/src/write/helpers/spacing.js' {
	const spacing: { STEP: number };
	export default spacing;
}
