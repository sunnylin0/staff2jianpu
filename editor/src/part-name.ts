/** 分部名稱的顯示規則：名稱留空時的介面替代文字。 */
import type { Part } from './types';

/**
 * 下拉選單與標示用的分部名稱；留空時顯示「分部 N」（N 從 1 起算）。
 *
 * 譜面左側的標籤不使用此函式，留空時直接不印字。
 */
export function displayPartName(part: Pick<Part, 'name'>, partIdx: number): string {
	return part.name.trim() || `分部 ${partIdx + 1}`;
}
