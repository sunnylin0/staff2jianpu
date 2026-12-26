import { sliceProjectForParts } from './embedded-project';
import { describe, expect, it } from 'vitest';
import { insertedStyleKey, setTextSlotCommand, textSlotsOf, textSlotStyleKey } from './text-slots';
import { insertAnchoredTextCommand } from './editor';
import type { JianpuProject } from './types';

/** 只有插入文字格需要的最小專案。 */
const blankProject = (): JianpuProject =>
	({
		format: 'jianpu-project',
		version: 1,
		meta: { title: 't', composer: '', source: 's', sourceApp: 'test' },
		global: { measures: [] },
		parts: [],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	}) as unknown as JianpuProject;

describe('插入文字格的資料', () => {
	it('沒有設定過時，五格都是預設格名與空白文字', () => {
		expect(textSlotsOf(blankProject())).toEqual(
			[1, 2, 3, 4, 5].map((n) => ({ name: `插入文字${n}`, text: '' })),
		);
	});

	it('設定格名與預設文字後存入專案，其他格不受影響', () => {
		const project = blankProject();
		expect(setTextSlotCommand(project, 2, { name: '指法', text: '指法：' })).toBe(true);
		const slots = textSlotsOf(project);
		expect(slots[1]).toEqual({ name: '指法', text: '指法：' });
		expect(slots[0]!.name).toBe('插入文字1');
	});

	it('格名留空時退回預設格名', () => {
		const project = blankProject();
		setTextSlotCommand(project, 3, { name: '   ' });
		expect(textSlotsOf(project)[2]!.name).toBe('插入文字3');
	});

	it('沒有實際變動時回傳 false；格號超出範圍時也回傳 false', () => {
		const project = blankProject();
		setTextSlotCommand(project, 1, { text: 'A' });
		expect(setTextSlotCommand(project, 1, { text: 'A' })).toBe(false);
		expect(setTextSlotCommand(project, 6, { text: 'B' })).toBe(false);
		expect(setTextSlotCommand(project, 0, { text: 'B' })).toBe(false);
	});
});

describe('插入文字格的樣式類別', () => {
	it('第 n 格對應 inserted{n}，既有插入文字仍用 inserted', () => {
		expect(textSlotStyleKey(1)).toBe('inserted1');
		expect(textSlotStyleKey(5)).toBe('inserted5');
		expect(insertedStyleKey('inserted3')).toBe('inserted3');
		expect(insertedStyleKey('inserted')).toBe('inserted');
		expect(insertedStyleKey(undefined)).toBe('inserted');
		expect(insertedStyleKey('inserted9')).toBe('inserted');
	});

	it('插入時把格的類別寫進文字', () => {
		const project = blankProject();
		project.texts = [];
		expect(
			insertAnchoredTextCommand(project, 'A', {
				anchor: 'page',
				page: 1,
				x: 0.5,
				y: 0.5,
				className: 'inserted2',
			}),
		).toBe(true);
		expect(project.texts[0]!.class).toBe('inserted2');
	});
});

describe('插入文字格隨專案匯出', () => {
	it('分部匯出時保留格名與預設文字', () => {
		const project = blankProject();
		setTextSlotCommand(project, 4, { name: '揉弦', text: '揉弦：' });
		expect(sliceProjectForParts(project, []).textSlots?.[3]).toEqual({ name: '揉弦', text: '揉弦：' });
	});

	it('預設文字會去除前後空白', () => {
		const project = blankProject();
		setTextSlotCommand(project, 1, { text: '   ' });
		expect(textSlotsOf(project)[0]!.text).toBe('');
	});
});
