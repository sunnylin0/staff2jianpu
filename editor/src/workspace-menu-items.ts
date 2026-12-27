import { KEY_TRANSPOSE_ITEMS } from './key-menu';
/** 右鍵選單的項目：名稱、對應的動作與可用條件只在這裡宣告，畫面依 `ContextMenuModel.entries` 顯示。 */
import type { ArticulationAttr } from './editor';
import type { BarLineLeft, BarLineRight } from './types';
import type { MeasureContentOp } from './workspace-measures';

export type SkeletonField = 'time' | 'key' | 'tempo' | 'volta' | 'section';

/** 修改所選音符的動作；右鍵選單與快捷鍵共用。 */
export type NoteAction =
	| { type: 'pitch'; degree: number }
	| { type: 'chord'; degree: number }
	| { type: 'oct'; dir: 1 | -1 }
	| { type: 'dur'; dir: 1 | -1 }
	| { type: 'dot' }
	| { type: 'acc'; mode: 'sharp' | 'flat' | 'natural' }
	/** 未指定 `mode` 時依目前狀態切換。 */
	| { type: 'beam'; mode?: 'auto' | 'break' | 'join' }
	| { type: 'tie' }
	| { type: 'slur' }
	| { type: 'tuplet' }
	| { type: 'art'; attr: ArticulationAttr }
	| { type: 'insertNote' };

export type ContextMenuAction =
	| { type: 'toggleSysBreak' }
	| { type: 'togglePageBreak' }
	/** 還原自動換行：清除目前檢視的逐行小節數。 */
	| { type: 'resetLines' }
	/** 複製、剪下、以小節貼上或清空選取的小節。 */
	| { type: 'measureContent'; op: MeasureContentOp }
	| { type: 'openLyric' }
	| { type: 'editChordName'; value?: string }
	| { type: 'resetMark' }
	| { type: 'keyTranspose'; semitones: number }
	| { type: 'dynamic'; text: string }
	| { type: 'editTextSize'; size?: number | null }
	| { type: 'toggleWholeEvent' }
	| { type: 'deleteSelection' }
	| { type: 'barline'; side: 'left'; kind: BarLineLeft }
	| { type: 'barline'; side: 'right'; kind: BarLineRight }
	| { type: 'skeleton'; field: SkeletonField; value?: string }
	| { type: 'measureOp'; op: 'insertAfter' | 'delete'; count?: number }
	| { type: 'measureNoOp'; op: 'resetOne' | 'resetAll' }
	| { type: 'widthOp'; op: 'resetOne' | 'resetAll' }
	| { type: 'lyricOp'; op: 'resetOne' | 'resetAll' }
	| NoteAction;

export interface MenuAvailability {
	pitch: boolean;
	measure: boolean;
	lyric: boolean;
	chordName: boolean;
	dynamic: boolean;
	textSize: boolean;
	delete: boolean;
	resetMeasureNo: boolean;
	resetAllMeasureNo: boolean;
	resetWidth: boolean;
	resetAllWidths: boolean;
	resetLines: boolean;
	copyMeasures: boolean;
	pasteMeasures: boolean;
	resetLyric: boolean;
	resetMark: boolean;
	keyLabel: boolean;
	resetAllLyric: boolean;
}

/** 隨目前狀態改變的項目名稱。 */
export interface MenuLabels {
	sysBreakLabel: '設定手動換行' | '取消手動換行';
	pageBreakLabel: '設定手動換頁' | '取消手動換頁';
	wholeEventLabel: '選取整顆音符／和弦事件' | '取消選取整顆和弦事件';
}

/** 項目旁的數字輸入框（例如插入小節的數量）。 */
export interface CountInput {
	defaultValue: number;
	min: number;
	max: number;
}

interface MenuItemSpec {
	label: string | keyof MenuLabels;
	action: ContextMenuAction;
	enabledBy: keyof MenuAvailability;
	title?: string;
	countInput?: CountInput;
}

type MenuEntrySpec =
	| 'separator'
	| { kind: 'item'; item: MenuItemSpec }
	| { kind: 'row'; label?: string; title?: string; items: MenuItemSpec[] };

export interface ContextMenuItem {
	/** 由動作組成的識別字，例如 `art:fermata`。 */
	id: string;
	label: string;
	title?: string;
	enabled: boolean;
	action: ContextMenuAction;
	countInput?: CountInput;
}

export type ContextMenuEntry =
	| { kind: 'separator' }
	| { kind: 'item'; item: ContextMenuItem }
	/** 排成一列的小按鈕。 */
	| { kind: 'row'; label?: string; title?: string; items: ContextMenuItem[] };

export interface ContextMenuModel extends MenuLabels {
	partIdx: number;
	measureNo: number | null;
	title: string;
	availability: MenuAvailability;
	entries: ContextMenuEntry[];
}

const item = (
	enabledBy: keyof MenuAvailability,
	label: MenuItemSpec['label'],
	action: ContextMenuAction,
	title?: string,
): MenuItemSpec => ({ enabledBy, label, action, ...(title && { title }) });

const single = (...args: Parameters<typeof item>): MenuEntrySpec => ({ kind: 'item', item: item(...args) });

const DEGREES = [1, 2, 3, 4, 5, 6, 7];
const DYNAMICS = ['pp', 'p', 'mp', 'mf', 'f', 'ff', 'fp', 'sfz'];

const MENU: readonly MenuEntrySpec[] = [
	{
		kind: 'row',
		label: '調性',
		title: '作用於此調性標籤所在的段落；音高升降，1= 不變',
		items: KEY_TRANSPOSE_ITEMS.map((t) =>
			item('keyLabel', t.label, { type: 'keyTranspose', semitones: t.semitones }),
		),
	},
	single('measure', 'sysBreakLabel', { type: 'toggleSysBreak' }),
	single('measure', 'pageBreakLabel', { type: 'togglePageBreak' }),
	'separator',
	single('pitch', 'wholeEventLabel', { type: 'toggleWholeEvent' }),
	{
		kind: 'row',
		label: '改音',
		items: [...DEGREES, 0].map((degree) => item('pitch', `${degree}`, { type: 'pitch', degree })),
	},
	{
		kind: 'row',
		label: '和弦',
		items: DEGREES.map((degree) => item('pitch', `+${degree}`, { type: 'chord', degree })),
	},
	{
		kind: 'row',
		items: [
			item('pitch', '↑八度', { type: 'oct', dir: 1 }),
			item('pitch', '↓八度', { type: 'oct', dir: -1 }),
			item('pitch', '+時值', { type: 'dur', dir: 1 }),
			item('pitch', '−時值', { type: 'dur', dir: -1 }),
			item('pitch', '附點 .', { type: 'dot' }),
		],
	},
	{
		kind: 'row',
		label: '升降',
		items: [
			item('pitch', '♯ 升', { type: 'acc', mode: 'sharp' }),
			item('pitch', '♭ 降', { type: 'acc', mode: 'flat' }),
			item('pitch', '♮ 還原', { type: 'acc', mode: 'natural' }),
		],
	},
	'separator',
	single('pitch', '斷開減時線 (Shift+B)', { type: 'beam', mode: 'break' }),
	single('pitch', '結合減時線', { type: 'beam', mode: 'join' }),
	single('pitch', '恢復自動減時線', { type: 'beam', mode: 'auto' }),
	'separator',
	single('pitch', '連結線 (T)', { type: 'tie' }),
	single('pitch', '圓滑線 (S)', { type: 'slur' }),
	single('pitch', '三連音 (3)', { type: 'tuplet' }),
	single('pitch', '重音 (A)', { type: 'art', attr: 'accent' }),
	single('pitch', '強音保持 (M)', { type: 'art', attr: 'marcato' }),
	single('pitch', '斷奏 (Shift+.)', { type: 'art', attr: 'staccato' }),
	single('pitch', '保持音 (_)', { type: 'art', attr: 'tenuto' }),
	single('pitch', '延長記號 (F)', { type: 'art', attr: 'fermata' }),
	single('pitch', '輪指 (R)', { type: 'art', attr: 'tremolo' }),
	'separator',
	single('pitch', '插入音符', { type: 'insertNote' }),
	single('lyric', '編輯歌詞 (L)', { type: 'openLyric' }),
	single('chordName', '設定和弦名稱（如 Am7）', { type: 'editChordName' }),
	{
		kind: 'row',
		label: '力度',
		title: '再點一次相同的力度即可移除',
		items: DYNAMICS.map((text) => item('dynamic', text, { type: 'dynamic', text })),
	},
	single('textSize', '調整選取文字字級', { type: 'editTextSize' }),
	single('delete', '刪除選取元素 (Delete)', { type: 'deleteSelection' }),
	'separator',
	{
		kind: 'row',
		label: '小節線',
		items: [
			item('measure', '左一般', { type: 'barline', side: 'left', kind: 'normal' }),
			item('measure', '左反覆', { type: 'barline', side: 'left', kind: 'repeatStart' }),
			item('measure', '右一般', { type: 'barline', side: 'right', kind: 'normal' }),
			item('measure', '右雙線', { type: 'barline', side: 'right', kind: 'double' }),
			item('measure', '右反覆', { type: 'barline', side: 'right', kind: 'repeatEnd' }),
			item('measure', '終止線', { type: 'barline', side: 'right', kind: 'final' }),
		],
	},
	{
		kind: 'row',
		label: '骨架',
		items: [
			item('measure', '拍號', { type: 'skeleton', field: 'time' }),
			item('measure', '原譜調號', { type: 'skeleton', field: 'key' }),
			item('measure', '速度', { type: 'skeleton', field: 'tempo' }),
			item('measure', '跳房', { type: 'skeleton', field: 'volta' }),
			item('measure', '段落', { type: 'skeleton', field: 'section' }),
		],
	},
	{
		kind: 'row',
		label: '小節',
		items: [
			{
				...item('measure', '後方插入小節', { type: 'measureOp', op: 'insertAfter' }),
				countInput: { defaultValue: 1, min: 1, max: 99 },
			},
			item('measure', '刪除此小節', { type: 'measureOp', op: 'delete' }),
		],
	},
	{
		kind: 'row',
		label: '內容',
		title: '作用於選取的小節；沒有選取時為按右鍵的這一小節',
		items: [
			item('copyMeasures', '複製', { type: 'measureContent', op: 'copy' }, 'Ctrl+C'),
			item('copyMeasures', '剪下', { type: 'measureContent', op: 'cut' }, 'Ctrl+X'),
			item('pasteMeasures', '以小節貼上', { type: 'measureContent', op: 'paste' }, 'Ctrl+V'),
			item(
				'pasteMeasures',
				'以音符貼上',
				{ type: 'measureContent', op: 'pasteNotes' },
				'Ctrl+Shift+V：依目標拍號重新分配音符',
			),
			item('copyMeasures', '清空小節', { type: 'measureContent', op: 'clear' }, 'Delete'),
		],
	},
	'separator',
	single(
		'resetLines',
		'還原自動換行',
		{ type: 'resetLines' },
		'清除目前分譜或總譜以 Ctrl＋←→ 調整的每行小節數',
	),
	single('resetWidth', '還原此小節寬度', { type: 'widthOp', op: 'resetOne' }),
	single(
		'resetAllWidths',
		'全部還原小節寬度',
		{ type: 'widthOp', op: 'resetAll' },
		'還原目前分譜或總譜的所有小節寬度',
	),
	single('resetMeasureNo', '重設此小節號位置', { type: 'measureNoOp', op: 'resetOne' }),
	single('resetAllMeasureNo', '重設全部小節號位置', { type: 'measureNoOp', op: 'resetAll' }),
	single('resetMark', '重設此和弦名稱／力度位置', { type: 'resetMark' }),
	single('resetLyric', '重設此歌詞位置', { type: 'lyricOp', op: 'resetOne' }),
	single('resetAllLyric', '重設全部歌詞位置', { type: 'lyricOp', op: 'resetAll' }),
];

export function buildEntries(availability: MenuAvailability, labels: MenuLabels): ContextMenuEntry[] {
	const build = ({ label, action, enabledBy, title, countInput }: MenuItemSpec): ContextMenuItem => ({
		id: Object.values(action).join(':'),
		label: label in labels ? labels[label as keyof MenuLabels] : label,
		...(title && { title }),
		enabled: availability[enabledBy],
		action,
		...(countInput && { countInput }),
	});
	return MENU.map((entry): ContextMenuEntry => {
		if (entry === 'separator') return { kind: 'separator' };
		if (entry.kind === 'item') return { kind: 'item', item: build(entry.item) };
		return { ...entry, items: entry.items.map(build) };
	});
}
