import { describe, expect, it } from 'vitest';
import { createBlankProject } from './project-store';
import { createDraftRecovery } from './draft-recovery';
import { createBrowserProjectStore, createMemoryProjectDb } from './project-store-browser';

/** 每次寫入時間遞增的假時鐘，並固定 key 以便測試草稿與專案對應。 */
function setup() {
	let clock = 1000;
	const store = createBrowserProjectStore(createMemoryProjectDb(), {
		now: () => (clock += 1000),
		newKey: () => 'k1',
	});
	return { store, recovery: createDraftRecovery(store) };
}

describe('createDraftRecovery', () => {
	it('沒有草稿時直接開啟已保存的專案', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		const plan = await recovery.open('k1');
		expect(plan.kind).toBe('open');
		if (plan.kind === 'open') expect(plan.project.meta.title).toBe('甲');
	});

	it('草稿比已保存的專案新時，回傳詢問計畫', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		await store.writeDraft('k1', createBlankProject('甲草稿'));
		const plan = await recovery.open('k1');
		expect(plan.kind).toBe('ask');
		if (plan.kind === 'ask') {
			expect(plan.saved.meta.title).toBe('甲');
			expect(plan.draft.meta.title).toBe('甲草稿');
		}
	});

	it('草稿較舊時直接開啟，不詢問', async () => {
		const { store, recovery } = setup();
		await store.writeDraft('k1', createBlankProject('舊草稿'));
		await store.create(createBlankProject('新專案'));
		const plan = await recovery.open('k1');
		expect(plan.kind).toBe('open');
	});

	it('選擇復原：回傳草稿內容、清除草稿槽，並讓下一次自動草稿必定寫入', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		await store.writeDraft('k1', createBlankProject('甲草稿'));
		const plan = await recovery.open('k1');
		if (plan.kind !== 'ask') throw new Error('應為詢問計畫');
		const project = await recovery.resolve(plan, 'restore');
		expect(project.meta.title).toBe('甲草稿');
		expect(await store.readDraft('k1')).toBeUndefined();
		expect(await recovery.autosave('k1', project)).toBe(true);
		expect((await store.readDraft('k1'))?.project.meta.title).toBe('甲草稿');
	});

	it('選擇捨棄：回傳已保存的專案並清除草稿槽', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		await store.writeDraft('k1', createBlankProject('甲草稿'));
		const plan = await recovery.open('k1');
		if (plan.kind !== 'ask') throw new Error('應為詢問計畫');
		const project = await recovery.resolve(plan, 'discard');
		expect(project.meta.title).toBe('甲');
		expect(await store.readDraft('k1')).toBeUndefined();
	});

	it('自動草稿去重：內容與基準相同時不寫入，變動後才寫入', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		const plan = await recovery.open('k1');
		if (plan.kind !== 'open') throw new Error('應為直接開啟');
		expect(await recovery.autosave('k1', plan.project)).toBe(false);
		expect(await store.readDraft('k1')).toBeUndefined();

		const changed = createBlankProject('甲改');
		expect(await recovery.autosave('k1', changed)).toBe(true);
		expect((await store.readDraft('k1'))?.project.meta.title).toBe('甲改');
	});

	it('markSaved 後，與保存內容相同的自動草稿不再寫入', async () => {
		const { store, recovery } = setup();
		await store.create(createBlankProject('甲'));
		await recovery.open('k1');
		const saved = createBlankProject('甲已改');
		recovery.markSaved(saved);
		expect(await recovery.autosave('k1', saved)).toBe(false);
		expect(await store.readDraft('k1')).toBeUndefined();
	});
});
