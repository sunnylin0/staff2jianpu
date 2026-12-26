import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { newPartMergedStatus, planNewPartImport } from './project-session';

const abc = (body: string) => abcToProject(`X:1\nT:t\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\n${body}\n`);

describe('匯入新分部的計畫', () => {
	it('小節骨架一致時不需確認', async () => {
		const plan = planNewPartImport(await abc('C4 | C4 |'), await abc('E4 | G4 |'));
		expect(plan.needsConfirm).toBe(false);
		expect(plan.report.matches).toBe(true);
	});

	it('小節骨架不同時需要確認，並附上差異', async () => {
		const plan = planNewPartImport(await abc('C4 | C4 |'), await abc('C4 | C4 | C4 |'));
		expect(plan.needsConfirm).toBe(true);
		expect(plan.report.matches).toBe(false);
		expect(plan.report.differences.length).toBeGreaterThan(0);
	});
});

describe('匯入新分部的狀態列文字', () => {
	it('骨架對齊時說明已合併對齊分部', () => {
		expect(newPartMergedStatus({ fileName: 'a.abc', matches: true, added: 2, warning: null })).toBe(
			'已合併 2 個對齊分部：a.abc',
		);
	});

	it('骨架不同時帶警示，並提示手動對齊', () => {
		expect(newPartMergedStatus({ fileName: 'a.abc', matches: false, added: 1, warning: null })).toBe(
			'已帶警示合併 1 個分部（a.abc），可使用右鍵「插入小節／刪除此小節」手動對齊',
		);
	});

	it('解析時的警告接在後面', () => {
		expect(newPartMergedStatus({ fileName: 'a.abc', matches: true, added: 1, warning: '注意' })).toBe(
			'已合併 1 個對齊分部：a.abc（注意）',
		);
	});
});
