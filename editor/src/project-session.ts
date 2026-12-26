/** 匯入新分部的決策與狀態列文字；不碰 DOM，可直接測試。`main.ts` 負責對話框與實際合併。 */
import { compareProjectSkeletons, type SkeletonDiffReport } from './multipart';
import type { JianpuProject } from './types';

/** 匯入新分部前的比對結果；小節骨架不一致時需要使用者確認。 */
export interface NewPartImportPlan {
	report: SkeletonDiffReport;
	needsConfirm: boolean;
}

/** 比對目前專案與匯入檔的小節骨架。 */
export function planNewPartImport(target: JianpuProject, incoming: JianpuProject): NewPartImportPlan {
	const report = compareProjectSkeletons(target, incoming);
	return { report, needsConfirm: !report.matches };
}

/** 合併完成後的狀態列文字；骨架不一致時提醒可以手動對齊，解析時的警告接在最後。 */
export function newPartMergedStatus({
	fileName,
	matches,
	added,
	warning,
}: {
	fileName: string;
	matches: boolean;
	added: number;
	warning?: string | null;
}): string {
	const base = matches
		? `已合併 ${added} 個對齊分部：${fileName}`
		: `已帶警示合併 ${added} 個分部（${fileName}），可使用右鍵「插入小節／刪除此小節」手動對齊`;
	return warning ? `${base}（${warning}）` : base;
}
