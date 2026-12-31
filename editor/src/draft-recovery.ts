/**
 * 平板版草稿復原：開啟專案時決定直接開啟或詢問復原，並做自動草稿的去重。
 * 只依賴 `BrowserProjectStore`，不碰 DOM；詢問使用者由主程式負責。
 */
import { draftIsNewer, type BrowserProjectStore } from './project-store-browser';
import type { JianpuProject } from './types';

/** 開啟計畫：直接開啟已保存的專案，或草稿較新而需詢問是否復原。 */
export type OpenPlan =
	| { kind: 'open'; project: JianpuProject }
	| { kind: 'ask'; key: string; saved: JianpuProject; draft: JianpuProject };

export interface DraftRecovery {
	/** 讀取專案與草稿，回傳開啟計畫；此時不改變任何儲存內容。 */
	open(key: string): Promise<OpenPlan>;
	/**
	 * 套用使用者的選擇並清除草稿槽。`restore` 回傳草稿內容（之後會再寫回草稿）；
	 * `discard` 回傳已保存的專案。
	 */
	resolve(plan: Extract<OpenPlan, { kind: 'ask' }>, choice: 'restore' | 'discard'): Promise<JianpuProject>;
	/** 內容與已保存基準不同時才寫入草稿；回傳是否實際寫入。寫入失敗不拋出錯誤。 */
	autosave(key: string, project: JianpuProject): Promise<boolean>;
	/** 儲存或改名成功後呼叫，把目前內容設為去重基準。 */
	markSaved(project: JianpuProject): void;
}

/**
 * 建立草稿復原的管理者。去重基準保存在此模組內，外部只透過上述方法更新。
 *
 * @param store 平板版儲存
 */
export function createDraftRecovery(store: BrowserProjectStore): DraftRecovery {
	/** 最近一次載入或保存的內容（JSON）；空字串表示下一次自動草稿必定寫入。 */
	let baseline = '';

	return {
		async open(key) {
			const saved = await store.readWithMeta(key);
			const draft = await store.readDraft(key);
			if (draft && draftIsNewer(draft.savedAt, saved.savedAt)) {
				return { kind: 'ask', key, saved: saved.project, draft: draft.project };
			}
			baseline = JSON.stringify(saved.project);
			return { kind: 'open', project: saved.project };
		},
		async resolve(plan, choice) {
			await store.clearDraft(plan.key);
			if (choice === 'restore') {
				// 草稿槽已清除，因此把基準設為空，下一次自動草稿會把復原的內容寫回
				baseline = '';
				return plan.draft;
			}
			baseline = JSON.stringify(plan.saved);
			return plan.saved;
		},
		async autosave(key, project) {
			const json = JSON.stringify(project);
			if (json === baseline) return false;
			try {
				await store.writeDraft(key, project);
				baseline = json;
				return true;
			} catch {
				// 草稿寫入失敗不打斷編輯，下一輪再試
				return false;
			}
		},
		markSaved(project) {
			baseline = JSON.stringify(project);
		},
	};
}
