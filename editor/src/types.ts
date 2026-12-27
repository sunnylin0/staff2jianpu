export type PitchStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export type DurationValue = '1' | '2' | '4' | '8' | '16' | '32' | '64';
export type BarLineLeft = 'normal' | 'repeatStart';
export type BarLineRight = 'normal' | 'double' | 'repeatEnd' | 'final';
export type MetaField = 'title' | 'subtitle' | 'composer' | 'partName' | 'footerNote' | 'section' | 'tempo';
export type MeasureNoPosition = 'lineStart' | 'lineEnd' | 'none';
export type MeasureNoEnclosure = 'none' | 'box' | 'paren';

export interface Offset2D {
	dx: number;
	dy: number;
}

export interface MeasureNoBaseOffsets {
	lineStart?: Offset2D;
	lineEnd?: Offset2D;
}

export interface CanonicalPitch {
	step: PitchStep;
	octave: number;
	alter: number;
}

/** 歌詞的手動對齊覆蓋；未設定的欄位沿用自動規則。 */
export interface LyricPlacementOverride {
	align?: 'left' | 'center' | 'right';
	takesWidth?: boolean;
}

export interface LyricEntry {
	verse: number;
	text: string;
	syllabic: 'single' | 'begin' | 'middle' | 'end';
	extend?: boolean;
	offset?: Offset2D;
	/** 手動對齊與占寬；未設定時依字數自動決定。 */
	placement?: LyricPlacementOverride;
}

export interface NoteEvent {
	type: 'note' | 'rest' | 'chord';
	pitches: CanonicalPitch[];
	duration: DurationValue;
	dots: number;
	tuplet: { actual: number; normal: number; id: string } | null;
	tieStart: boolean;
	slurStart: string[];
	slurEnd: string[];
	articulations: string[];
	ornaments?: string[];
	tremolo: number;
	techniques: string[];
	lyrics: LyricEntry[];
	/** 和弦名稱，如 `Am7`；升降記號以 `#`、`b` 儲存，長音中途換和弦時以多個空白隔開（`Am      D`）。 */
	chordName?: string;
	/** 使用者拖動和弦名稱後，相對預設位置的偏移。 */
	chordNameOffset?: Offset2D;
	grace: boolean;
	beam?: 'auto' | 'break' | 'join';
}

export interface GlobalMeasure {
	no: number;
	time: [number, number];
	key: number;
	tempo: { beat: string; bpm: number } | null;
	barLeft: BarLineLeft;
	barRight: BarLineRight;
	volta: string | null;
	section: string | null;
}

export interface JianpuKeySegment {
	from: number;
	mode: 'follow' | 'fixed';
	key?: number;
	/** 1= 標籤相對預設位置的偏移（拖動後才有）。 */
	offset?: Offset2D;
}

export interface PartMeasure {
	no: number;
	multiRest: number | null;
	voices: Array<{ events: NoteEvent[] }>;
	/** `at` 為第一聲部的音符索引；`offset` 為使用者拖動後，相對預設位置的偏移。 */
	dynamics: Array<{ at: number; text: string; size?: number | null; offset?: Offset2D }>;
	texts: Array<{ at: number; text: string; class?: string; size?: number | null }>;
	sysBreak?: boolean;
	manualBreak?: boolean;
	pageBreak?: boolean;
	measureNoOffset?: Offset2D;
}

export type Notation = 'jianpu' | 'staff';
export type Clef = 'treble' | 'alto' | 'bass';

export interface Part {
	id: string;
	name: string;
	octaveBase: string;
	octaveShift: number;
	jianpuKey: JianpuKeySegment[];
	measures: PartMeasure[];
	/** 分部子名稱（簡稱）；總譜中印在第二組譜表以後每行的左側，可留空。 */
	subName?: string;
	showInScore?: boolean;
	showLyricsInScore?: boolean;
	/** 不顯示於總譜與分部檢視的歌詞組（節號，從 1 起）；缺值表示全部顯示。 */
	hiddenLyricRows?: number[];
	/** 分譜中此分部各行的行距（以小節號為鍵）；只影響此分部的分譜。 */
	partRowGaps?: Record<number, number>;
	/** 分譜大譜表中此分部行與上一行之間的組內行距（以小節號為鍵）。 */
	partInnerRowGaps?: Record<number, number>;
	/** 分譜的記譜方式；未設定時為簡譜。 */
	notation?: Notation;
	/** 五線譜使用的譜號；切換成五線譜時決定並保存。 */
	clef?: Clef;
	/** 分譜的小節寬度倍率，以小節號為鍵；未列出的小節為 1。 */
	measureWidths?: Record<number, number>;
	/** 分譜行尾小節的縮短量（寬度），以小節號為鍵；只會縮短，未列出的為 0。 */
	lineEnds?: Record<number, number>;
	/** 分譜每行第一小節的小節號；未設定時依斷行模式換行。 */
	lineStarts?: number[];
	/** 相同值的兩個相鄰分部組成大譜表；分譜共用第一個分部的小節寬度倍率與逐行小節數。 */
	grandStaffId?: string;
	/** 分部保存的歌詞行數；至少保留到已用的最大節號，空白的歌詞行也會保留版面。 */
	lyricRowCount?: number;
}

export type StyleCategoryKey =
	| 'note'
	| 'accidental'
	| 'chord'
	| 'staff'
	| 'measureNo'
	| 'title'
	| 'subtitle'
	| 'partName'
	| 'composer'
	| 'info'
	| 'section'
	| 'expression'
	| 'dynamics'
	| 'lyric'
	| 'chordName'
	| 'articulation'
	| 'inserted'
	| 'inserted1'
	| 'inserted2'
	| 'inserted3'
	| 'inserted4'
	| 'inserted5'
	| 'footer';

export interface ElementStyle {
	size: number;
	font: string;
	color: string;
	bold: boolean;
	italic: boolean;
}

export interface ProjectLayout {
	paper: string;
	orientation: string;
	lineBreakMode: 'source' | 'fixed' | 'auto';
	barsPerLine?: number;
	margins?: {
		top: number;
		bottom: number;
		left: number;
		right: number;
	};
	lineGap?: number;
	lyricSpacing?: number;
	showHeader?: boolean;
	showFooter?: boolean;
	measureNoPosition?: MeasureNoPosition;
	measureNoEnclosure?: MeasureNoEnclosure;
	measureNoOffset?: MeasureNoBaseOffsets;
	lyricOffsets?: Record<string, Offset2D>;
	/** 總譜的小節寬度倍率，以小節號為鍵；未列出的小節為 1。 */
	scoreMeasureWidths?: Record<number, number>;
	/** 總譜每行第一小節的小節號；未設定時依斷行模式換行。 */
	scoreLineStarts?: number[];
	/** 總譜組譜表的行距，以該組第一小節的小節號為鍵；未列出的為 0。 */
	scoreRowGaps?: Record<number, number>;
	/** 總譜組內行距，鍵為「小節號:分部編號」。 */
	scoreInnerRowGaps?: Record<string, number>;
	/** 總譜行尾小節的縮短量（寬度），以小節號為鍵；只會縮短，未列出的為 0。 */
	scoreLineEnds?: Record<number, number>;
}

export interface StyleTemplate {
	name: string;
	styles: Record<string, number | Partial<ElementStyle>>;
	layout: ProjectLayout;
}

export interface JianpuProject {
	format: 'jianpu-project';
	version: 1;
	meta: {
		title: string;
		subtitle?: string;
		composer: string;
		footerNote?: string;
		source: string;
		sourceApp: string;
	};
	global: {
		measures: GlobalMeasure[];
	};
	parts: Part[];
	texts: Array<{
		anchor: 'measure' | 'page';
		part?: string;
		measure?: number;
		at?: number;
		dx?: number;
		dy?: number;
		page?: number;
		x?: number;
		y?: number;
		text: string;
		class?: string;
		size?: number | null;
	}>;
	/** 插入文字格 1～5 的格名與預設文字；沒有時以預設值補齊（見 `text-slots.ts`）。 */
	textSlots?: Array<{ name: string; text: string }>;
	styles: Record<string, number | Partial<ElementStyle>>;
	layout: ProjectLayout;
}
