import { describe, expect, it } from 'vitest';
import { createLongPress } from './long-press';

/** 假計時器：記錄排程，可手動推進時間。 */
function fakeTimers() {
	let nextId = 1;
	const pending = new Map<number, () => void>();
	return {
		setTimer: (fn: () => void) => {
			const id = nextId++;
			pending.set(id, fn);
			return id;
		},
		clearTimer: (id: number) => {
			pending.delete(id);
		},
		/** 觸發所有仍在排程中的計時器（模擬時間到）。 */
		fire: () => {
			for (const [id, fn] of [...pending]) {
				pending.delete(id);
				fn();
			}
		},
		count: () => pending.size,
	};
}

describe('長按判斷（票 12）', () => {
	it('按住不動，時間到後觸發一次', () => {
		const t = fakeTimers();
		let fired = 0;
		const lp = createLongPress({ tolerancePx: 10, setTimer: t.setTimer, clearTimer: t.clearTimer });
		lp.start(100, 100, () => fired++);
		t.fire();
		expect(fired).toBe(1);
	});

	it('移動超過容忍值後取消（讓位給拖曳或捲動）', () => {
		const t = fakeTimers();
		let fired = 0;
		const lp = createLongPress({ tolerancePx: 10, setTimer: t.setTimer, clearTimer: t.clearTimer });
		lp.start(100, 100, () => fired++);
		lp.move(100, 130);
		expect(t.count()).toBe(0);
		t.fire();
		expect(fired).toBe(0);
	});

	it('移動在容忍值內不取消', () => {
		const t = fakeTimers();
		let fired = 0;
		const lp = createLongPress({ tolerancePx: 10, setTimer: t.setTimer, clearTimer: t.clearTimer });
		lp.start(100, 100, () => fired++);
		lp.move(104, 105);
		t.fire();
		expect(fired).toBe(1);
	});

	it('放開或取消後不會觸發', () => {
		const t = fakeTimers();
		let fired = 0;
		const lp = createLongPress({ tolerancePx: 10, setTimer: t.setTimer, clearTimer: t.clearTimer });
		lp.start(100, 100, () => fired++);
		lp.cancel();
		t.fire();
		expect(fired).toBe(0);
	});

	it('重新開始會取代前一次的計時', () => {
		const t = fakeTimers();
		const fired: string[] = [];
		const lp = createLongPress({ tolerancePx: 10, setTimer: t.setTimer, clearTimer: t.clearTimer });
		lp.start(100, 100, () => fired.push('first'));
		lp.start(200, 200, () => fired.push('second'));
		expect(t.count()).toBe(1);
		t.fire();
		expect(fired).toEqual(['second']);
	});
});
