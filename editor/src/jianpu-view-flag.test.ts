import { describe, expect, it } from 'vitest';
import { renderPartPagesSvg, renderScorePagesSvg } from './jianpu';
import { buildJianpuProject, createNoteEvent, createPart } from './project-builder';
import type { JianpuProject, NoteEvent, PartMeasure } from './types';

/**
 * 總譜與分譜的判斷來源只有 `scoreView`（票 05）。
 *
 * 這裡確認：總譜才有系統群組與左側分部名稱，分譜都沒有，兩者不會因字級等設定而分歧。
 */

const note = (step: 'C' | 'E', octave: number): NoteEvent =>
	createNoteEvent({ type: 'note', pitches: [{ step, octave, alter: 0 }], duration: '4' });

function project(): JianpuProject {
	const measures = [1, 2].map((no) => ({
		no,
		time: [4, 4] as [number, number],
		key: 0,
		tempo: null,
		barLeft: 'normal' as const,
		barRight: no === 2 ? ('final' as const) : ('normal' as const),
		volta: null,
		section: null,
	}));
	const part = (id: string, name: string, octave: number) =>
		createPart({
			id,
			name,
			measures: [1, 2].map((no): PartMeasure => ({
				no,
				multiRest: null,
				voices: [{ events: [note('C', octave), note('E', octave), note('C', octave), note('E', octave)] }],
				dynamics: [],
				texts: [],
			})),
		});
	return buildJianpuProject({
		meta: { title: '視圖旗標測試', composer: '', source: '', sourceApp: '' },
		globalMeasures: measures,
		parts: [part('p1', '小提琴', 5), part('p2', '大提琴', 3)],
	});
}

describe('總譜與分譜的 scoreView 判斷（票 05）', () => {
	it('總譜有系統群組與左側分部名稱', () => {
		const svg = renderScorePagesSvg(project()).join('');
		expect(svg).toContain('class="score-system"');
		expect(svg).toContain('小提琴');
		expect(svg).toContain('大提琴');
	});

	it('分譜不畫左側分部名稱', () => {
		const svg = renderPartPagesSvg(project(), 0).join('');
		expect(svg).not.toContain('小提琴</text>');
	});
});
