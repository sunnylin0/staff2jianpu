import { describe, expect, it } from 'vitest';

interface NodeFs {
	existsSync(path: string | URL): boolean;
	readFileSync(path: string | URL, encoding: 'utf-8'): string;
}

async function loadFs(): Promise<NodeFs> {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，前端專案本身未依賴 @types/node
	return (await import('node:fs')) as NodeFs;
}

describe('GitHub Pages 純靜態部署契約檢查', () => {
	it('具備相容 CI 的 .github/workflows/deploy.yml、相對路徑 Vite 設定與完整隨附資產', async () => {
		const fs = await loadFs();
		const deployUrl = new URL('../../.github/workflows/deploy.yml', import.meta.url);
		const ciUrl = new URL('../../.github/workflows/ci.yml', import.meta.url);
		const viteUrl = new URL('../../vite.config.ts', import.meta.url);
		const nojekyllUrl = new URL('../public/.nojekyll', import.meta.url);
		const fontUrl = new URL('../public/fonts/Iansui-Regular.ttf', import.meta.url);
		const licenseUrl = new URL('../public/fonts/Iansui-OFL.txt', import.meta.url);

		expect(fs.existsSync(deployUrl)).toBe(true);
		const deployYaml = fs.readFileSync(deployUrl, 'utf-8');
		const ciYaml = fs.readFileSync(ciUrl, 'utf-8');

		expect(deployYaml).toMatch(/branches:\s*\[main\]/);
		expect(deployYaml).toContain('workflow_dispatch:');
		expect(deployYaml).toContain('pages: write');
		expect(deployYaml).toContain('id-token: write');
		expect(deployYaml).toContain('pnpm/action-setup');
		expect(deployYaml).toMatch(/version:\s*\S+/);
		expect(deployYaml).toContain('pnpm install --frozen-lockfile');
		expect(deployYaml).toContain('pnpm run check');
		expect(ciYaml).toContain('pnpm install --frozen-lockfile');
		expect(ciYaml).toContain('pnpm run check');
		expect(deployYaml).toContain('actions/configure-pages');
		expect(deployYaml).toContain('actions/upload-pages-artifact');
		expect(deployYaml).toContain('path: dist');
		expect(deployYaml).toContain('actions/deploy-pages');

		const viteCfg = fs.readFileSync(viteUrl, 'utf-8');
		expect(viteCfg).toMatch(/base:\s*['"]\.\/['"]/);

		expect(fs.existsSync(nojekyllUrl)).toBe(true);
		expect(fs.existsSync(fontUrl)).toBe(true);
		expect(fs.existsSync(licenseUrl)).toBe(true);
	});
});
