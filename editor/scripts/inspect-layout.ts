import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEncToProject } from '../src/enc';
import { renderPartPagesSvg } from '../src/jianpu';
import { isStaffPart, loadStaffBuilder } from '../src/staff-loader';
import type { JianpuProject } from '../src/types';

function loadProject(filePath: string): JianpuProject {
	const abs = resolve(filePath);
	if (abs.toLowerCase().endsWith('.enc')) {
		const buf = readFileSync(abs);
		const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
		return parseEncToProject(ab, filePath);
	}
	return JSON.parse(readFileSync(abs, 'utf-8')) as JianpuProject;
}

const [, , targetPath, partArg = '0', measureArg = '1'] = process.argv;
if (!targetPath) {
	console.error('用法：pnpm run inspect:svg <檔案.jianpu.json | 檔案.enc> [分部索引=0] [小節號=1]');
	process.exit(1);
}

const partIdx = Number(partArg) || 0;
const measureNo = Number(measureArg) || 1;
const project = loadProject(targetPath);
if (isStaffPart(project, partIdx)) await loadStaffBuilder();
const pages = renderPartPagesSvg(project, partIdx);
const pageSvg = pages.find((svg) => svg.includes(`data-measure-no="${measureNo}"`)) ?? pages[0] ?? '';

const rectMatch = new RegExp(
	`data-measure-no="${measureNo}"><rect x="([^"]+)" y="([^"]+)" width="([^"]+)"`,
).exec(pageSvg);
console.log(
	`pages=${pages.length}, measure=${measureNo}, rect=${rectMatch ? rectMatch.slice(1).join(',') : 'n/a'}`,
);

const groupSlice = pageSvg.split(`data-measure-no="${measureNo}"`)[1]?.split('</g>')[0] ?? '';
const texts = [...groupSlice.matchAll(/<text x="([^"]+)" y="([^"]+)"([^>]*)>([^<]*)<\/text>/g)].map((m) => ({
	x: m[1],
	y: m[2],
	size: /font-size="([^"]+)"/.exec(m[3] ?? '')?.[1] ?? '?',
	text: m[4],
}));
console.table(texts);
