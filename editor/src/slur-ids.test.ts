import { beforeAll, describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { setPartNotationCommand } from './editor';
import { deleteMeasureCommand } from './skeleton-edit';
import { renderPartPagesSvg } from './jianpu';
import { musicXmlBytesToProject } from './musicxml';
import { parseJianpuProjectJson } from './score-import';
import { loadStaffBuilder } from './staff-loader';
import type { JianpuProject } from './types';

/** 每小節四個音，`marks[n]` 為第 n+1 小節各音的圓滑線標記，例如 `['start', 'stop start', 'stop']`。 */
function musicXml(marks: string[][]): string {
	const note = (types = ''): string =>
		`<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type>` +
		`<notations>${types
			.split(' ')
			.filter(Boolean)
			.map((type) => `<slur type="${type}" number="1"/>`)
			.join('')}</notations></note>`;
	const measures = marks.map(
		(m, i) =>
			`<measure number="${i + 1}">${i === 0 ? '<attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' : ''}${[0, 1, 2, 3].map((k) => note(m[k])).join('')}</measure>`,
	);
	return `<?xml version="1.0"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>笛</part-name></score-part></part-list><part id="P1">${measures.join('')}</part></score-partwise>`;
}

const fromXml = (marks: string[][]): JianpuProject =>
	musicXmlBytesToProject(new TextEncoder().encode(musicXml(marks)));

/** 每條圓滑線的起點與終點，格式為 `小節.音-小節.音`。 */
function slurSpans(project: JianpuProject): string[] {
	const spans = new Map<string, { starts: string[]; ends: string[] }>();
	const entry = (id: string) => {
		if (!spans.has(id)) spans.set(id, { starts: [], ends: [] });
		return spans.get(id)!;
	};
	for (const m of project.parts[0]!.measures) {
		m.voices[0]!.events.forEach((ev, i) => {
			for (const id of ev.slurStart) entry(id).starts.push(`${m.no}.${i + 1}`);
			for (const id of ev.slurEnd) entry(id).ends.push(`${m.no}.${i + 1}`);
		});
	}
	return [...spans.values()].map(({ starts, ends }) => `${starts.join('/')}-${ends.join('/')}`);
}

const drawnSlurs = (project: JianpuProject): number =>
	new Set(
		[
			...renderPartPagesSvg(project, 0)
				.join('')
				.matchAll(/data-slur-id="([^"]+)"/g),
		].map((match) => match[1]),
	).size;

const MARKS = [['start', 'stop start', '', 'stop'], ['', '', 'start'], ['stop'], ['start', 'stop']];
const SPANS = ['1.1-1.2', '1.2-1.4', '2.3-3.1', '4.1-4.2'];

beforeAll(async () => {
	await loadStaffBuilder();
});

describe('匯入的圓滑線各有自己的編號', () => {
	it('MusicXML 重複使用同一個 number 時，每一條都會畫出', () => {
		const project = fromXml(MARKS);
		expect(slurSpans(project)).toEqual(SPANS);
		expect(drawnSlurs(project)).toBe(4);
		setPartNotationCommand(project, 0, { notation: 'staff' });
		expect(drawnSlurs(project)).toBe(4);
	});

	it('刪除小節只移除碰到該小節的圓滑線', () => {
		const project = fromXml(MARKS);
		deleteMeasureCommand(project, 2);
		expect(slurSpans(project)).toEqual(['1.1-1.2', '1.2-1.4', '3.1-3.2']);
	});

	it('以前存成專案檔的樂譜，重新開啟後也會修正', () => {
		const project = fromXml(MARKS);
		for (const m of project.parts[0]!.measures) {
			for (const ev of m.voices[0]!.events) {
				ev.slurStart = ev.slurStart.map(() => 's1');
				ev.slurEnd = ev.slurEnd.map(() => 's1');
			}
		}
		expect(slurSpans(parseJianpuProjectJson(JSON.stringify(project)))).toEqual(SPANS);
	});

	it('原本就不重複的編號維持不變', () => {
		const project = fromXml(MARKS);
		const again = parseJianpuProjectJson(JSON.stringify(project));
		expect(again.parts).toEqual(project.parts);
	});

	it('ABC 的多條與巢狀圓滑線都能配對', async () => {
		const project = await abcToProject('X:1\nM:4/4\nL:1/4\nK:C\n(CD) (EF) | ((GA) B) c | (cd | e) f |\n');
		expect(slurSpans(project).sort()).toEqual(['1.1-1.2', '1.3-1.4', '2.1-2.2', '2.1-2.3', '3.1-4.1']);
		expect(drawnSlurs(project)).toBe(5);
	});
});
