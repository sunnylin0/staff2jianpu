/** 五線譜繪圖模組的載入狀態；只有要畫五線譜時才下載 abcjs，載入後繪圖即可同步進行。 */
import type * as StaffBuilderModule from './elements/staff-builder';
import { partViewIndices } from './grand-staff';
import type { JianpuProject } from './types';

export type StaffBuilder = typeof StaffBuilderModule;

let loaded: StaffBuilder | null = null;
let pending: Promise<StaffBuilder> | null = null;

/** 已載入的繪圖模組；尚未載入時為 `null`。 */
export const getStaffBuilder = (): StaffBuilder | null => loaded;

/** 載入繪圖模組；失敗後可再次呼叫重試。 */
export function loadStaffBuilder(): Promise<StaffBuilder> {
	pending ??= import('./elements/staff-builder').then(
		(mod) => (loaded = mod),
		(err: unknown) => {
			pending = null;
			throw err;
		},
	);
	return pending;
}

/** 指定分部是否以五線譜顯示。 */
export function isStaffPart(project: JianpuProject, partIdx: number): boolean {
	return project.parts[partIdx]?.notation === 'staff';
}

/** 分譜顯示的分部是否有五線譜；大譜表包含兩個分部。 */
export function partViewHasStaff(project: JianpuProject, partIdx: number): boolean {
	return partViewIndices(project, partIdx).some((idx) => isStaffPart(project, idx));
}

/** 總譜中顯示的分部是否有五線譜。 */
export function scoreHasStaff(project: JianpuProject): boolean {
	return project.parts.some((part, idx) => part.showInScore !== false && isStaffPart(project, idx));
}
