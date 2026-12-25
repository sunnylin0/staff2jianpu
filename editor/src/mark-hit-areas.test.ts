import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { estimateTextWidth } from './elements/text-metrics';
import { renderPartPagesSvg } from './jianpu';
import type { JianpuProject } from './types';

/** 第 2 小節有段落標題、速度與固定調起點。 */
async function sample(beat = '4'): Promise<JianpuProject> {
	const project = await abcToProject('X:1\nM:4/4\nL:1/4\nQ:1/4=100\nK:C\nCDEF | GABc | cBAG |]\n');
	Object.assign(project.global.measures[1]!, { section: '（一）桃花開', tempo: { beat, bpm: 132 } });
	project.parts[0]!.jianpuKey.push({ from: 2, mode: 'fixed', key: 2 });
	return project;
}

interface Hit {
	x: number;
	y: number;
	width: number;
	height: number;
	/** 文字的左緣、基線、內容與字級。 */
	text: { x: number; y: number; content: string; size: number };
}

const num = (tag: string, name: string): number => Number(new RegExp(` ${name}="([-\\d.]+)"`).exec(tag)![1]);

/** 取出含有指定文字的點選群組，以及它的透明點選範圍。 */
function hitOf(svg: string, content: string): Hit {
	const end = svg.indexOf(content);
	const group = svg.slice(svg.lastIndexOf('<g class="selectable', end), svg.indexOf('</g>', end));
	const rect = /<rect [^>]*fill="transparent"[^>]*>/.exec(group)?.[0];
	expect(rect, `${content} 沒有點選範圍`).toBeDefined();
	const text = svg.slice(svg.lastIndexOf('<text', end), end);
	return {
		x: num(rect!, 'x'),
		y: num(rect!, 'y'),
		width: num(rect!, 'width'),
		height: num(rect!, 'height'),
		text: { x: num(text, 'x'), y: num(text, 'y'), content, size: num(text, 'font-size') },
	};
}

describe('速度、換調與段落標題的點選範圍', () => {
	it.each(['= 100', '= 132', '1 = D', '（一）桃花開'])('%s 的範圍涵蓋整段文字', async (content) => {
		const { x, y, width, height, text } = hitOf(renderPartPagesSvg(await sample())[0]!, content);
		expect(x).toBeLessThanOrEqual(text.x);
		expect(x + width).toBeGreaterThanOrEqual(text.x + estimateTextWidth(content, text.size) - 0.1);
		expect(y).toBeLessThanOrEqual(text.y - text.size * 0.8);
		expect(y + height).toBeGreaterThanOrEqual(text.y);
	});

	it('每種演奏與裝飾記號都有點選範圍', async () => {
		const project = await sample();
		const [event] = project.parts[0]!.measures[0]!.voices[0]!.events;
		const articulations = ['staccato', 'accent', 'tenuto', 'marcato', 'fermata'];
		const ornaments = ['trill', 'mordent', 'turn'];
		Object.assign(event!, { tremolo: 2, articulations, ornaments });
		const svg = renderPartPagesSvg(project)[0]!;
		const missing = ['tremolo', ...articulations, ...ornaments].filter(
			(name) => !new RegExp(`data-attr="${name}"[^>]*><rect [^>]*fill="transparent"`).test(svg),
		);
		expect(missing).toEqual([]);
	});

	it('以圖形繪製音符的速度，範圍包含音符', async () => {
		const svg = renderPartPagesSvg(await sample('2'))[0]!;
		const hit = hitOf(svg, '= 132');
		expect(hit.x).toBeLessThan(hit.text.x - 3);
	});

	it('範圍不蓋住下方的音符，也不互相重疊', async () => {
		const svg = renderPartPagesSvg(await sample())[0]!;
		const [tempo, key] = [hitOf(svg, '= 132'), hitOf(svg, '1 = D')];
		expect(tempo.y + tempo.height).toBeLessThanOrEqual(key.y);
		const noteTop = Number(/data-baseline-y="([\d.]+)"/.exec(svg)![1]) - 16;
		expect(key.y + key.height).toBeLessThanOrEqual(noteTop);
	});
});
