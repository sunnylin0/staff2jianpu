import { expect, it } from 'vitest';
import { createNoteEvent } from '../project-builder';
import { staffLineToAbc } from './staff-abc';

it('五線譜的臨時記號只適用同八度，其他八度的本位音不加還原記號', () => {
	const events = [
		{ octave: 4, alter: 1 },
		{ octave: 5, alter: 0 },
		{ octave: 4, alter: 1 },
		{ octave: 4, alter: 0 },
	].map((pitch) => createNoteEvent({ type: 'note', duration: '4', pitches: [{ step: 'C', ...pitch }] }));
	const abc = staffLineToAbc([{ isBlank: false, key: 0, time: [4, 4], clef: 'treble', voices: [events] }]);
	expect(abc).toContain('^C2 c2 C2 =C2');
});
