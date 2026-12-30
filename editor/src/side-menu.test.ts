import { describe, expect, it } from 'vitest';
import type { EditorSelection } from './editor';
import { sideMenuTargetFor } from './side-menu';

describe('sideMenuTargetFor', () => {
	it('沒有選取時沒有目標', () => {
		expect(sideMenuTargetFor(null)).toBeNull();
	});

	it('音符選取會以所在分部與小節作為選單目標', () => {
		const sel: EditorSelection = {
			kind: 'pitch',
			partIdx: 2,
			measureNo: 5,
			voiceIdx: 0,
			eventIdx: 1,
			pitchIdx: 0,
		};
		expect(sideMenuTargetFor(sel)).toEqual({ partIdx: 2, measureNo: 5, hit: sel });
	});

	it('沒有小節號的選取仍保留分部，小節號為 null', () => {
		const sel = { kind: 'text', partIdx: 1, source: 'inserted', index: 0 } as unknown as EditorSelection;
		const target = sideMenuTargetFor(sel);
		expect(target?.partIdx).toBe(1);
		expect(target?.hit).toBe(sel);
	});
});
