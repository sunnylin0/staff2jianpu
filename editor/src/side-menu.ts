/**
 * 右側功能選單的目標判斷：把目前選取轉為選單目標（所在分部、小節與選取本身）。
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
