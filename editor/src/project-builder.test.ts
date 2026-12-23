import { describe, expect, it } from 'vitest';
import {
	DEFAULT_ENCORE_STYLES,
	DEFAULT_PROJECT_LAYOUT,
	buildJianpuProject,
	createEmptyMeasure,
	createNoteEvent,
	createPart,
	createRestEvent,
	slugPartId,
} from './project-builder';
import { DURATION_QUARTER_BEATS, eventDurationTicks, eventQuarterBeats, tempoBeatQuarters } from './theory';

describe('project-builder & theory duration helpers', () => {
	it('builds canonical note, rest, empty measure, part, and project envelopes with predictable defaults', () => {
		const rest = createRestEvent('2', 1);
		expect(rest.type).toBe('rest');
		expect(rest.duration).toBe('2');
		expect(rest.dots).toBe(1);
		expect(rest.ornaments).toEqual([]);

		const note = createNoteEvent({ type: 'note', pitches: [{ step: 'G', octave: 4, alter: 0 }] });
		expect(note.duration).toBe('4');
		expect(note.pitches).toHaveLength(1);

		const m = createEmptyMeasure(3, { rest: { duration: '1', dots: 0 }, sysBreak: false });
		expect(m.no).toBe(3);
		expect(m.sysBreak).toBe(false);
		expect(m.voices[0]!.events[0]!.duration).toBe('1');

		const seen = new Set<string>(['di']);
		expect(slugPartId('笛', 0, seen)).toBe('part-1');
		expect(slugPartId('Di', 1, seen)).toBe('di-3');

		const part = createPart({ index: 0, name: '梆笛', measures: [m], showInScore: true });
		expect(part.id).toBe('part-1');
		expect(part.octaveBase).toBe('C4');
		expect(part.showInScore).toBe(true);

		const proj = buildJianpuProject({
			meta: { title: '測試', composer: '', source: 't.abc', sourceApp: 'ABC' },
			globalMeasures: [
				{
					no: 1,
					time: [4, 4],
					key: 0,
					tempo: null,
					barLeft: 'normal',
					barRight: 'final',
					volta: null,
					section: null,
				},
			],
			parts: [part],
			styles: DEFAULT_ENCORE_STYLES,
		});
		expect(proj.format).toBe('jianpu-project');
		expect(proj.layout).toEqual(DEFAULT_PROJECT_LAYOUT);
		expect(proj.styles.noteSize).toBe(12.5);
	});

	it('computes consistent quarter beats, ticks, and tempo beat multipliers', () => {
		expect(DURATION_QUARTER_BEATS['4']).toBe(1);
		expect(tempoBeatQuarters('4.')).toBe(1.5);
		expect(tempoBeatQuarters('8..')).toBe(0.875);

		const triplet8 = createNoteEvent({
			type: 'note',
			duration: '8',
			tuplet: { id: 't1', actual: 3, normal: 2 },
		});
		expect(eventQuarterBeats(triplet8)).toBeCloseTo(1 / 3, 6);
		expect(eventDurationTicks(triplet8, 192)).toBe(64);

		const grace = createNoteEvent({ type: 'note', duration: '8', grace: true });
		expect(eventDurationTicks(grace, 192)).toBe(0);
		expect(eventDurationTicks(grace, 480, { includeGrace: true, minNonZeroTicks: 1 })).toBe(240);
	});
});
