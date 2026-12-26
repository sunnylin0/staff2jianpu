/** 插入文字格（1～5）：每格有格名與預設文字，並對應一個樣式類別 `inserted1`～`inserted5`。 */
import type { JianpuProject, StyleCategoryKey } from './types';

/** 插入文字格的數量。 */
export const TEXT_SLOT_COUNT = 5;

/** 各格對應的樣式類別鍵，索引為格號減一。 */
export const TEXT_SLOT_STYLE_KEYS = [
	'inserted1',
	'inserted2',
	'inserted3',
	'inserted4',
	'inserted5',
] as const satisfies readonly StyleCategoryKey[];

/** 專案檔中一格的內容。 */
export interface TextSlot {
	name: string;
	text: string;
}

/** 格號（1 起算）的預設格名，如「插入文字2」。 */
export function defaultTextSlotName(slot: number): string {
	return `插入文字${slot}`;
}

/** 格號（1 起算）的樣式類別鍵。 */
export function textSlotStyleKey(slot: number): StyleCategoryKey {
	return TEXT_SLOT_STYLE_KEYS[slot - 1]!;
}

/** 文字的 `class` 對應的樣式類別；不是插入文字格的（含既有的插入文字）都用 `inserted`。 */
export function insertedStyleKey(cls: string | undefined): StyleCategoryKey {
	const m = /^inserted([1-5])$/.exec(cls ?? '');
	return m ? textSlotStyleKey(Number(m[1])) : 'inserted';
}

/** 五格的目前內容；專案檔沒有或缺少的格以預設值補齊，格名留空時也退回預設。 */
export function textSlotsOf(project: JianpuProject): TextSlot[] {
	return Array.from({ length: TEXT_SLOT_COUNT }, (_, i) => {
		const slot = project.textSlots?.[i];
		return {
			name: slot?.name?.trim() || defaultTextSlotName(i + 1),
			text: slot?.text ?? '',
		};
	});
}

/**
 * 設定第 slot 格的格名或預設文字；格號超出 1～5 或沒有實際變動時不改動。
 *
 * 回傳是否有變動。
 */
export function setTextSlotCommand(
	project: JianpuProject,
	slot: number,
	patch: { name?: string; text?: string },
): boolean {
	if (!Number.isInteger(slot) || slot < 1 || slot > TEXT_SLOT_COUNT) return false;
	const before = textSlotsOf(project);
	const current = before[slot - 1]!;
	const next: TextSlot = {
		name: patch.name !== undefined ? patch.name.trim() || defaultTextSlotName(slot) : current.name,
		text: patch.text !== undefined ? patch.text.trim() : current.text,
	};
	if (next.name === current.name && next.text === current.text) return false;
	before[slot - 1] = next;
	project.textSlots = before;
	return true;
}
