import { beforeAll, describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { setPartNotationCommand } from './editor';
import { renderScorePagesSvg } from './jianpu';
import { loadStaffBuilder } from './staff-loader';

/** 各分部每個音符頭的左緣，由左到右；五線譜的四分音符頭都是同一個圖形。 */
async function headXs(upper: string, lower: string): Promise<number[][]> {
	const project = await abcToProject(
		`X:1\n%%score P1 P2\nM:4/4\nL:1/4\nK:C\nV:P1\nV:P2\n[V:P1] ${upper} |]\n[V:P2] ${lower} |]\n`,
	);
	for (const idx of [0, 1]) setPartNotationCommand(project, idx, { notation: 'staff', clef: 'treble' });
	return renderScorePagesSvg(project)
		.join('')
		.split('<g class="score-part-row" data-part-idx="')
		.slice(1)
		.map((row) =>
			[...row.matchAll(/<path\b[^>]*class="abcjs-notehead[^>]*>/g)]
				.map(([tag]) => Number(/ d="M\s*(-?[\d.]+)/.exec(tag)![1]))
				.sort((a, b) => a - b),
		);
}

describe('五線譜和弦對齊拍點', () => {
	beforeAll(loadStaffBuilder);

	it.each([
		['符桿朝下、底部為二度', '[Bcg]', 'c'],
		['符桿朝下、頂端為二度', '[Bfg]', 'c'],
		['符桿朝下、連續二度', '[Bcd]', 'c'],
		['符桿朝上、底部為二度', '[EFc]', 'E'],
	])('%s：沒有被錯開的音與另一分部的同拍音對齊', async (_, chord, single) => {
		const [chords, singles] = await headXs(`${chord} z ${chord} z`, `${single} z ${single} z`);
		expect(chords).toHaveLength(6);
		expect(singles).toHaveLength(2);
		singles!.forEach((x, i) => {
			const heads = chords!.slice(i * 3, i * 3 + 3);
			// 三個音中兩個在拍點上、一個錯開
			expect(heads.filter((head) => Math.abs(head - x) <= 0.1)).toHaveLength(2);
		});
	});
});
