import { describe, expect, it } from 'vitest';
import { abcToProject } from './abc-import';
import { setKeyLabelCommand, transposePartSegmentCommand } from './key-commands';
import { resolveJianpuKey } from './theory';
import type { CanonicalPitch, JianpuProject } from './types';

/** 原譜：D E F# G（以 1=D 記寫，F# 為 ^F）。 */
const ABC = 'X:1\nT:t\nM:4/4\nL:1/4\nK:D\nV:1 name="甲"\nD E ^F G|]\n';

async function melody(): Promise<JianpuProject> {
	return abcToProject(ABC);
}

/** 目前第一小節四個音的音高（依序）。 */
function firstMeasurePitches(project: JianpuProject): CanonicalPitch[] {
	return project.parts[0]!.measures[0]!.voices[0]!.events.map((e) => e.pitches[0]!);
}

const pitch = (step: CanonicalPitch['step'], alter = 0, octave = 4): CanonicalPitch => ({
	step,
	octave,
	alter,
});

describe('1= 改變（票 02，S2）', () => {
	it('改 1=G：只寫入該段的調，音符音高不變', async () => {
		const project = await melody();
		const before = JSON.stringify(firstMeasurePitches(project));
		expect(setKeyLabelCommand(project, 0, 1, 1)).toBe(true);
		expect(resolveJianpuKey(project.parts[0]!, 1, 2)).toBe(1);
		expect(JSON.stringify(firstMeasurePitches(project))).toBe(before);
	});

	it('超出 -7 到 7 的調不寫入', async () => {
		const project = await melody();
		const before = JSON.stringify(project.parts[0]!.jianpuKey);
		expect(setKeyLabelCommand(project, 0, 1, 9)).toBe(false);
		expect(JSON.stringify(project.parts[0]!.jianpuKey)).toBe(before);
	});
});

describe('升降音段落命令（票 03／04，S2）', () => {
	it('G 調升半音：D E F# G → #D #E G #G（與你的例子一致）', async () => {
		const project = await melody();
		setKeyLabelCommand(project, 0, 1, 1);
		expect(transposePartSegmentCommand(project, 0, 1, 1)).toBe(true);
		expect(firstMeasurePitches(project)).toEqual([pitch('D', 1), pitch('E', 1), pitch('G'), pitch('G', 1)]);
		expect(resolveJianpuKey(project.parts[0]!, 1, 2)).toBe(1);
	});

	it('D 調降全音：D E F# G → C D E F（與你確認的例子一致）', async () => {
		const project = await melody();
		expect(transposePartSegmentCommand(project, 0, 1, -2)).toBe(true);
		expect(firstMeasurePitches(project)).toEqual([pitch('C'), pitch('D'), pitch('E'), pitch('F')]);
	});

	it('只改指定段落：另一段的音高不變', async () => {
		const project = await abcToProject('X:1\nT:t\nM:4/4\nL:1/4\nK:D\nV:1 name="甲"\nD E ^F G|D E ^F G|]\n');
		setKeyLabelCommand(project, 0, 2, -1);
		transposePartSegmentCommand(project, 0, 2, 1);
		const measures = project.parts[0]!.measures;
		expect(measures[0]!.voices[0]!.events[0]!.pitches[0]).toEqual(pitch('D'));
		expect(measures[1]!.voices[0]!.events[0]!.pitches[0]).toEqual(pitch('D', 1));
	});
});
