import { describe, expect, it } from 'vitest';
import { musicXmlBytesToProject, projectToMusicXml } from './musicxml';

/** 一個分部、一個小節、一個音符的最小 MusicXML；`scorePart` 為 `<score-part>` 的內容。 */
const minimalXml = (scorePart: string): string =>
	'<score-partwise version="3.0"><part-list>' +
	`<score-part id="P1">${scorePart}</score-part>` +
	'</part-list><part id="P1"><measure number="1">' +
	'<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>' +
	'<note><pitch><step>C</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>' +
	'</measure></part></score-partwise>';

const importXml = (xml: string) => musicXmlBytesToProject(new TextEncoder().encode(xml));

describe('MusicXML 分部子名稱 part-abbreviation', () => {
	it('匯出時寫在 part-name 之後', () => {
		const project = importXml(minimalXml('<part-name>笛子</part-name>'));
		project.parts[0]!.subName = '笛';
		expect(projectToMusicXml(project)).toContain(
			'<part-name>笛子</part-name>\n      <part-abbreviation>笛</part-abbreviation>',
		);
	});

	it('子名稱留空時不寫 part-abbreviation', () => {
		const project = importXml(minimalXml('<part-name>笛子</part-name>'));
		expect(projectToMusicXml(project)).not.toContain('part-abbreviation');
	});

	it('匯入時讀回 part-abbreviation 作為子名稱', () => {
		const project = importXml(
			minimalXml('<part-name>笛子</part-name><part-abbreviation>笛</part-abbreviation>'),
		);
		expect(project.parts[0]!.name).toBe('笛子');
		expect(project.parts[0]!.subName).toBe('笛');
	});

	it('只有空白的 part-abbreviation 視為留空', () => {
		const project = importXml(
			minimalXml('<part-name>笛子</part-name><part-abbreviation>   </part-abbreviation>'),
		);
		expect(project.parts[0]!.subName).toBeUndefined();
	});

	it('沒有 part-abbreviation 的檔案匯入後沒有子名稱', () => {
		const project = importXml(minimalXml('<part-name>笛子</part-name>'));
		expect(project.parts[0]!.subName).toBeUndefined();
	});

	it('匯出再匯入後名稱與子名稱都保留', () => {
		const project = importXml(minimalXml('<part-name>笛子</part-name>'));
		project.parts[0]!.subName = '笛';
		const back = importXml(projectToMusicXml(project));
		expect(back.parts[0]!.name).toBe('笛子');
		expect(back.parts[0]!.subName).toBe('笛');
	});
});

describe('MusicXML 分部子名稱的跳脫字元', () => {
	it('含 & 的子名稱匯出後跳脫，匯入後還原', () => {
		const project = importXml(minimalXml('<part-name>笛子</part-name>'));
		project.parts[0]!.subName = '笛&簫';
		const xml = projectToMusicXml(project);
		expect(xml).toContain('<part-abbreviation>笛&amp;簫</part-abbreviation>');
		expect(importXml(xml).parts[0]!.subName).toBe('笛&簫');
	});
});
