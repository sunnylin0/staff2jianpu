import { describe, expect, it } from 'vitest';

/**
 * 簡譜排版的依賴方向防護（票 04）。
 *
 * 依賴只能單向流動：入口（jianpu.ts）→ 系統框架（jianpu-system.ts）→ 共用繪製（jianpu-primitives.ts）→ 版面計算（jianpu-layout.ts）。
 * 下層模組不得匯入上層模組，否則之後的重構會把依賴方向弄亂。
 */

interface NodeFs {
	readFileSync(path: URL, encoding: 'utf-8'): string;
}

async function loadFs(): Promise<NodeFs> {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，前端專案本身未依賴 @types/node
	return (await import('node:fs')) as NodeFs;
}

/** 各模組不得匯入的上層模組（以檔名去掉 .ts 為鍵）。 */
const FORBIDDEN_IMPORTS: Record<string, readonly string[]> = {
	'jianpu-layout': ['jianpu', 'jianpu-system', 'jianpu-primitives'],
	'jianpu-primitives': ['jianpu', 'jianpu-system'],
	'jianpu-system': ['jianpu'],
};

/** 找出來源中匯入的上層模組；只看靜態的 `from './名稱'` 與 `import('./名稱')`。 */
function findUpwardImports(source: string, forbidden: readonly string[]): string[] {
	const specs = [...source.matchAll(/(?:from\s+|import\(\s*)['"]\.\/([\w-]+)['"]/g)].map((m) => m[1]!);
	return specs.filter((spec) => forbidden.includes(spec));
}

describe('簡譜排版依賴方向防護', () => {
	it('偵測器能抓到暫時的違規來源（確認測試本身有效）', () => {
		const violating = [
			"import { renderSystem } from './jianpu-system';",
			"import type { RenderOptions } from './jianpu';",
			"const lazy = await import('./jianpu-system');",
		].join('\n');
		expect(findUpwardImports(violating, FORBIDDEN_IMPORTS['jianpu-layout']!)).toEqual([
			'jianpu-system',
			'jianpu',
			'jianpu-system',
		]);
		expect(findUpwardImports(violating, FORBIDDEN_IMPORTS['jianpu-primitives']!)).toEqual([
			'jianpu-system',
			'jianpu',
			'jianpu-system',
		]);
	});

	it('偵測器不會把同層或下層的匯入誤判為違規', () => {
		const layoutFine = [
			"import { measureBeats } from './jianpu-layout';",
			"import { ticksPerBeat } from './elements/beaming';",
		].join('\n');
		expect(findUpwardImports(layoutFine, FORBIDDEN_IMPORTS['jianpu-layout']!)).toEqual([]);

		const systemFine = [
			"import { RowTop } from './jianpu-primitives';",
			"import { measureBeats } from './jianpu-layout';",
		].join('\n');
		expect(findUpwardImports(systemFine, FORBIDDEN_IMPORTS['jianpu-system']!)).toEqual([]);
	});

	it('目前的版面計算、共用繪製、系統框架都沒有匯入上層模組', async () => {
		const fs = await loadFs();
		for (const [mod, forbidden] of Object.entries(FORBIDDEN_IMPORTS)) {
			const source = fs.readFileSync(new URL(`./${mod}.ts`, import.meta.url), 'utf-8');
			expect(findUpwardImports(source, forbidden), `${mod}.ts 不得匯入上層模組`).toEqual([]);
		}
	});
});
