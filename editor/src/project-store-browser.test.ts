import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBlankProject } from './project-store';
import { createBrowserProjectStore, createMemoryProjectDb, draftIsNewer } from './project-store-browser';

afterEach(() => {
	vi.unstubAllGlobals();
});

/** 每次呼叫時間遞增的假時鐘，讓 savedAt 可預期排序。 */
function makeStore() {
	let clock = 1000;
	let seq = 0;
	const db = createMemoryProjectDb();
	const store = createBrowserProjectStore(db, {
		now: () => (clock += 1000),
		newKey: () => `key-${++seq}`,
	});
	return { store, db };
}

describe('createBrowserProjectStore', () => {
	it('區網 HTTP（沒有 crypto.randomUUID）時仍能建立專案並產生不同的 key', async () => {
		vi.stubGlobal('crypto', {});
		const store = createBrowserProjectStore(createMemoryProjectDb(), { now: () => 1000 });
		const a = await store.create(createBlankProject('甲'));
		const b = await store.create(createBlankProject('乙'));
		expect(a).not.toBe(b);
		expect((await store.read(a)).meta.title).toBe('甲');
	});

	it('create 回傳新 key，list 依保存時間由新到舊排序並以標題顯示', async () => {
		const { store } = makeStore();
		const a = await store.create(createBlankProject('甲曲'));
		const b = await store.create(createBlankProject('乙曲'));
		const list = await store.list();
		expect(list.map((i) => i.path)).toEqual([b, a]);
		expect(list.map((i) => i.title)).toEqual(['乙曲', '甲曲']);
	});

	it('read 讀回寫入的內容，不存在的 key 拋出錯誤', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('測試'));
		await expect(store.read(key)).resolves.toMatchObject({ meta: { title: '測試' } });
		await expect(store.read('missing')).rejects.toThrow('找不到專案：missing');
	});

	it('write 覆寫既有專案並更新保存時間', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('原標題'));
		const before = (await store.readWithMeta(key)).savedAt;
		await store.write(key, createBlankProject('新標題'));
		const after = await store.readWithMeta(key);
		expect(after.project.meta.title).toBe('新標題');
		expect(after.savedAt).toBeGreaterThan(before);
	});

	it('草稿槽與已保存專案分開，寫草稿不改變專案內容', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('已存'));
		await store.writeDraft(key, createBlankProject('草稿內容'));
		expect((await store.read(key)).meta.title).toBe('已存');
		expect((await store.readDraft(key))?.project.meta.title).toBe('草稿內容');
	});

	it('clearDraft 只清除草稿，不影響專案', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('已存'));
		await store.writeDraft(key, createBlankProject('草稿'));
		await store.clearDraft(key);
		expect(await store.readDraft(key)).toBeUndefined();
		expect((await store.read(key)).meta.title).toBe('已存');
	});

	it('remove 同時刪除專案與其草稿', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('將刪除'));
		await store.writeDraft(key, createBlankProject('草稿'));
		await store.remove(key);
		await expect(store.read(key)).rejects.toThrow();
		expect(await store.readDraft(key)).toBeUndefined();
		expect(await store.list()).toEqual([]);
	});

	it('無標題的專案在清單中顯示為未命名專案', async () => {
		const { store } = makeStore();
		const key = await store.create(createBlankProject('   '));
		expect((await store.list()).find((i) => i.path === key)?.title).toBe('未命名專案');
	});
});

describe('draftIsNewer', () => {
	it('只有草稿比已保存內容新時才提示復原', () => {
		expect(draftIsNewer(2000, 1000)).toBe(true);
		expect(draftIsNewer(1000, 2000)).toBe(false);
		expect(draftIsNewer(1000, 1000)).toBe(false);
	});
});
