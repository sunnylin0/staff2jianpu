import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { renderPartPagesSvg } from './jianpu';
import type { JianpuProject } from './types';

const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:C\nV:1 name="甲"\nC D E F|]\nw: 來迎 春 花 草\n';

/** 讀出歌詞文字的 x 座標（SVG 的 text 元素）。 */
function lyricX(svg: string, text: string): number {
	const match = new RegExp(`<text x="(-?[\\d.]+)"[^>]*>${text}</text>`).exec(svg);
	if (!match) throw new Error(`找不到歌詞 ${text}`);
	return Number(match[1]);
}

describe('歌詞拖動位移疊加在自動對齊之後（票 03）', () => {
	it('拖動位移加在自動對齊的 x 上，對齊方式不變', async () => {
		const plain = await abcToProject(ABC);
		const moved = await abcToProject(ABC);
		const ly = moved.parts[0]!.measures[0]!.voices[0]!.events[0]!.lyrics[0]!;
		ly.offset = { dx: 7, dy: 0 };

		const a = renderPartPagesSvg(plain, 0).join('');
		const b = renderPartPagesSvg(moved, 0).join('');
		expect(lyricX(b, '來迎')).toBeCloseTo(lyricX(a, '來迎') + 7);
		expect(lyricX(b, '春')).toBeCloseTo(lyricX(a, '春'));
	});
});

describe('歌詞手動對齊存入專案檔（票 04）', () => {
	it('手動對齊與占寬經過序列化（專案檔）後保留，版面不變', async () => {
		const project = await abcToProject(ABC);
		const ly = project.parts[0]!.measures[0]!.voices[0]!.events[1]!.lyrics[0]!;
		ly.placement = { align: 'right', takesWidth: true };
		const before = renderPartPagesSvg(project, 0).join('');

		const reopened = JSON.parse(JSON.stringify(project)) as JianpuProject;
		const after = renderPartPagesSvg(reopened, 0).join('');
		expect(reopened.parts[0]!.measures[0]!.voices[0]!.events[1]!.lyrics[0]!.placement).toEqual({
			align: 'right',
			takesWidth: true,
		});
		expect(after).toBe(before);
	});
});
