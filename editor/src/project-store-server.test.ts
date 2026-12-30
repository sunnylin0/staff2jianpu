import { describe, expect, it, vi } from 'vitest';
import { createBlankProject } from './project-store';
import { createServerProjectStore } from './project-store-server';

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('createServerProjectStore', () => {
	it('list 回傳後台的專案清單', async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ projects: [{ name: 'a.json', path: 'a.json', title: '甲' }] }),
		);
		const store = createServerProjectStore(fetchImpl as unknown as typeof fetch);
		await expect(store.list()).resolves.toEqual([{ name: 'a.json', path: 'a.json', title: '甲' }]);
		expect(fetchImpl).toHaveBeenCalledWith('/api/projects');
	});

	it('list 遇到非後台回應時拋出錯誤（靜態伺服器回退 index.html 的情況）', async () => {
		const fetchImpl = vi.fn(async () => new Response('<html></html>', { status: 200 }));
		const store = createServerProjectStore(fetchImpl as unknown as typeof fetch);
		await expect(store.list()).rejects.toThrow();
	});

	it('write 以 POST 寫回並對路徑做編碼', async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ok: true, path: 'sub dir/a.json' }));
		const store = createServerProjectStore(fetchImpl as unknown as typeof fetch);
		const project = createBlankProject('測試');
		await store.write('sub dir/a.json', project);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe('/api/project?path=sub%20dir%2Fa.json');
		expect(init.method).toBe('POST');
		expect(JSON.parse(String(init.body))).toEqual(JSON.parse(JSON.stringify(project)));
	});

	it('write 失敗時帶上後台回傳的錯誤訊息', async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ error: '禁止覆寫非 jianpu-project 檔案' }, 403));
		const store = createServerProjectStore(fetchImpl as unknown as typeof fetch);
		await expect(store.write('a.json', createBlankProject('x'))).rejects.toThrow(
			'儲存失敗（HTTP 403 - 禁止覆寫非 jianpu-project 檔案）：a.json',
		);
	});
});
