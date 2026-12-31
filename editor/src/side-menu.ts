/**
 * 右側功能選單的目標判斷與同步決定：把目前選取轉為選單目標，並決定每次同步該做什麼（提示、重建或只更新）。
 * 決定與 DOM 無關；實際的顯示與開啟由 main.ts 依動作套用。
 */
import type { EditorSelection } from './editor';
import type { MenuTarget } from './workspace-menu';

/**
 * 依目前選取決定右側功能選單的目標；沒有選取或選取沒有所在分部時回傳 `null`。
 * 回傳型別直接沿用右鍵選單的 `MenuTarget`，兩者開啟的是同一套選單。
 *
 * @param selection 目前選取的元素
 */
export function sideMenuTargetFor(selection: EditorSelection | null): MenuTarget | null {
	if (!selection || !('partIdx' in selection)) return null;
	const measureNo = 'measureNo' in selection ? (selection.measureNo ?? null) : null;
	return { partIdx: selection.partIdx, measureNo, hit: selection };
}

/** 同步時的輸入：側欄是否展開、目前選取、工作區是否已有選單、上次同步的去重鍵。 */
export interface SideMenuSyncInput {
	open: boolean;
	selection: EditorSelection | null;
	hasContextMenu: boolean;
	lastKey: string;
}

/**
 * 同步的動作：
 * - `none`：側欄收起，不做事。
 * - `idle`：沒有可用目標，顯示提示並停用項目；若選單仍開著要先關閉，去重鍵清空。
 * - `open`：選取改變或選單已被關閉，需要以 `target` 重新開啟選單，並寫入新的去重鍵 `key`。
 * - `refresh`：選取未變且選單仍在，只更新標題與項目。
 */
export type SideMenuSyncAction =
	| { kind: 'none' }
	| { kind: 'idle'; closeMenu: boolean }
	| { kind: 'open'; target: MenuTarget; key: string }
	| { kind: 'refresh' };

/**
 * 決定側欄同步的動作。去重鍵為選取的 JSON 字串，與 `lastKey` 相同且選單仍在時不重建。
 *
 * @param input 同步的輸入狀態
 */
export function decideSideMenuSync(input: SideMenuSyncInput): SideMenuSyncAction {
	if (!input.open) return { kind: 'none' };
	const target = sideMenuTargetFor(input.selection);
	if (!target) return { kind: 'idle', closeMenu: input.hasContextMenu };
	const key = JSON.stringify(input.selection);
	if (!input.hasContextMenu || key !== input.lastKey) return { kind: 'open', target, key };
	return { kind: 'refresh' };
}
