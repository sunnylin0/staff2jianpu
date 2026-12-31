import { describe, expect, it } from 'vitest';
import type { EditorSelection } from './editor';
import { decideSideMenuSync, sideMenuTargetFor } from './side-menu';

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

describe('decideSideMenuSync', () => {
	const sel: EditorSelection = {
		kind: 'pitch',
		partIdx: 0,
		measureNo: 1,
		voiceIdx: 0,
		eventIdx: 0,
		pitchIdx: 0,
	};
	const key = JSON.stringify(sel);

	it('側欄收起時不做任何事', () => {
		expect(decideSideMenuSync({ open: false, selection: sel, hasContextMenu: false, lastKey: '' })).toEqual({
			kind: 'none',
		});
	});

	it('沒有可用目標時進入 idle；選單仍開著則要求關閉', () => {
		expect(decideSideMenuSync({ open: true, selection: null, hasContextMenu: true, lastKey: key })).toEqual({
			kind: 'idle',
			closeMenu: true,
		});
		expect(decideSideMenuSync({ open: true, selection: null, hasContextMenu: false, lastKey: '' })).toEqual({
			kind: 'idle',
			closeMenu: false,
		});
	});

	it('選取改變時重新開啟，並回傳新的去重鍵', () => {
		const action = decideSideMenuSync({ open: true, selection: sel, hasContextMenu: true, lastKey: 'other' });
		expect(action).toEqual({ kind: 'open', target: { partIdx: 0, measureNo: 1, hit: sel }, key });
	});

	it('選單已被關閉時，即使選取相同也要重新開啟', () => {
		const action = decideSideMenuSync({ open: true, selection: sel, hasContextMenu: false, lastKey: key });
		expect(action.kind).toBe('open');
	});

	it('選取與去重鍵相同且選單仍在時只更新內容', () => {
		expect(decideSideMenuSync({ open: true, selection: sel, hasContextMenu: true, lastKey: key })).toEqual({
			kind: 'refresh',
		});
	});
});
