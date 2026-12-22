import { describe, expect, it } from 'vitest';
import {
	compareProjectSkeletons,
	createBlankPart,
	deletePart,
	mergeIncomingPartsIntoProject,
	reorderPart,
} from './multipart';
import type { GlobalMeasure, JianpuProject, Part } from './types';

function gm(no: number, overrides: Partial<GlobalMeasure> = {}): GlobalMeasure {
	return {
		no,
		time: [4, 4],
		key: 0,
		tempo: no === 1 ? { beat: '4', bpm: 100 } : null,
		barLeft: 'normal',
		barRight: no === 4 ? 'final' : 'normal',
		volta: null,
		section: null,
		...overrides,
	};
}

function makeProject(measureCount = 4, partName = '主旋律', id = 'part-1'): JianpuProject {
	const gms = Array.from({ length: measureCount }, (_, i) => gm(i + 1));
	const part: Part = {
		id,
		name: partName,
		octaveBase: 'C4',
		octaveShift: 0,
		jianpuKey: [{ from: 1, mode: 'follow' }],
		measures: gms.map((m) => ({
			no: m.no,
			multiRest: null,
			voices: [{ events: [] }],
			dynamics: [],
			texts: [],
		})),
	};
	return {
		format: 'jianpu-project',
		version: 1,
		meta: { title: '多部測試', composer: '', source: 'test', sourceApp: 'test' },
		global: { measures: gms },
		parts: [part],
		texts: [],
		styles: {},
		layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
	};
}

describe('Ticket 09 Seam 1 — 分部管理與合併骨架比對', () => {
	it('createBlankPart 建立與全曲骨架對齊的空白分部，並支援 reorderPart 與 deletePart', () => {
		const proj = makeProject(4, '笛子', 'dizi');
		const p2 = createBlankPart(proj, '琵琶');
		expect(p2.id).not.toBe('dizi');
		expect(p2.name).toBe('琵琶');
		expect(p2.measures).toHaveLength(4);
		expect(p2.measures.map((m) => m.no)).toEqual([1, 2, 3, 4]);
		proj.parts.push(p2);

		expect(reorderPart(proj, 1, 0)).toBe(true);
		expect(proj.parts.map((p) => p.name)).toEqual(['琵琶', '笛子']);
		expect(reorderPart(proj, 0, 5)).toBe(false);

		expect(deletePart(proj, 0)).toBe(true);
		expect(proj.parts.map((p) => p.name)).toEqual(['笛子']);
		// 不可刪除最後一個僅存分部
		expect(deletePart(proj, 0)).toBe(false);
		expect(proj.parts).toHaveLength(1);
	});

	it('compareProjectSkeletons 比對總小節數、拍號、原譜調號與反覆記號差異', () => {
		const base = makeProject(4, '笛子', 'p1');
		const same = makeProject(4, '二胡', 'p1');
		expect(compareProjectSkeletons(base, same).matches).toBe(true);

		const incoming = makeProject(5, '琵琶', 'p1');
		incoming.global.measures[1]!.time = [3, 4];
		incoming.global.measures[2]!.key = 2;
		incoming.global.measures[2]!.barLeft = 'repeatStart';
		incoming.global.measures[3]!.barRight = 'repeatEnd';

		const report = compareProjectSkeletons(base, incoming);
		expect(report.matches).toBe(false);
		expect(report.baseMeasureCount).toBe(4);
		expect(report.incomingMeasureCount).toBe(5);
		expect(report.differences.some((d) => d.kind === 'measureCount')).toBe(true);
		expect(report.differences.some((d) => d.kind === 'time' && d.measureNo === 2)).toBe(true);
		expect(report.differences.some((d) => d.kind === 'key' && d.measureNo === 3)).toBe(true);
		expect(report.differences.some((d) => d.kind === 'repeat' && d.measureNo === 3)).toBe(true);
		expect(report.differences.some((d) => d.kind === 'repeat' && d.measureNo === 4)).toBe(true);
	});

	it('mergeIncomingPartsIntoProject 合併新分部並避免 id 碰撞', () => {
		const base = makeProject(4, '梆笛', 'part-1');
		const incoming = makeProject(4, '琵琶', 'part-1');
		const added = mergeIncomingPartsIntoProject(base, incoming);
		expect(added).toEqual([1]);
		expect(base.parts).toHaveLength(2);
		expect(base.parts[1]!.id).not.toBe(base.parts[0]!.id);
		expect(base.parts[1]!.name).toBe('琵琶');
	});
});
