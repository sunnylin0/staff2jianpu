import { describe, expect, it } from 'vitest';
import { layoutStore, renumberLayoutData, type MeasureWidthScope } from './measure-layout-scope';
import type { JianpuProject, Part } from './types';

/** 兩份分譜（上行與下行）組成大譜表，外加一份單獨的分譜；小節寬度與行首各放一組。 */
function project(): JianpuProject {
	const part = (id: string, extra: Partial<Part> = {}): Part =>
		({
			id,
			name: id,
			octaveBase: 'C4',
			octaveShift: 0,
			jianpuKey: [{ from: 1, mode: 'follow' }],
			measures: [],
			...extra,
		}) as Part;
	return {
		meta: { title: 't', composer: '', source: '', sourceApp: '' },
		global: { measures: [], tempos: [] },
		parts: [
			part('upper', { grandStaffId: 'g1', measureWidths: { 2: 1.2 }, lineStarts: [1, 3] }),
			part('lower', { grandStaffId: 'g1' }),
			part('solo', { measureWidths: { 4: 0.8 } }),
		],
		texts: [],
		styles: {},
		layout: {
			paper: 'A4',
			orientation: 'portrait',
			lineBreakMode: 'source',
			barsPerLine: 4,
			scoreMeasureWidths: { 3: 1.5 },
			scoreLineStarts: [1, 5],
		},
	} as unknown as JianpuProject;
}

describe('小節寬度與行首的存放位置', () => {
	it('總譜的寫入與讀取都只經過版面設定', () => {
		const p = project();
		const store = layoutStore(p, 'score')!;
		expect(store.widths).toEqual({ 3: 1.5 });
		expect(store.lineStarts).toEqual([1, 5]);
		store.setWidths(undefined);
		store.setLineStarts(undefined);
		expect(p.layout.scoreMeasureWidths).toBeUndefined();
		expect(p.layout.scoreLineStarts).toBeUndefined();
	});

	it('分譜寫入該分部；大譜表的另一行共用第一個分部的設定', () => {
		const p = project();
		const lower: MeasureWidthScope = { partIdx: 1 };
		expect(layoutStore(p, lower)!.widths).toEqual({ 2: 1.2 });
		layoutStore(p, lower)!.setWidths({ 5: 0.9 });
		expect(p.parts[0]!.measureWidths).toEqual({ 5: 0.9 });
		expect(p.parts[1]!.measureWidths).toBeUndefined();
	});

	it('獨立分譜只改自己的設定', () => {
		const p = project();
		layoutStore(p, { partIdx: 2 })!.setLineStarts([1, 2]);
		expect(p.parts[2]!.lineStarts).toEqual([1, 2]);
		expect(p.parts[0]!.lineStarts).toEqual([1, 3]);
	});

	it('不存在的分部沒有存放位置', () => {
		expect(layoutStore(project(), { partIdx: 9 })).toBeNull();
	});

	it('小節重新編號時，總譜與所有分部的寬度與行首一起移動', () => {
		const p = project();
		// 在第 2 小節前插入一小節：第 2 小節以後的編號加 1
		renumberLayoutData(p, (no) => (no >= 2 ? no + 1 : no), 6);
		expect(p.layout.scoreMeasureWidths).toEqual({ 4: 1.5 });
		expect(p.parts[0]!.measureWidths).toEqual({ 3: 1.2 });
		expect(p.parts[0]!.lineStarts).toEqual([1, 4]);
		expect(p.parts[2]!.measureWidths).toEqual({ 5: 0.8 });
	});
});
