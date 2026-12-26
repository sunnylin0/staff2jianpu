import { describe, expect, it } from 'vitest';
import { displayPartName, scoreRowLabel } from './part-name';

describe('displayPartName', () => {
	it('有名稱時原樣回傳', () => {
		expect(displayPartName({ name: '笛子' }, 0)).toBe('笛子');
	});

	it('留空或只有空白時以分部序號代替（從 1 起算）', () => {
		expect(displayPartName({ name: '' }, 0)).toBe('分部 1');
		expect(displayPartName({ name: '   ' }, 2)).toBe('分部 3');
	});
});

describe('scoreRowLabel', () => {
	const part = { name: '笛子', subName: '笛' };

	it('第一組譜表印名稱，之後的組譜表印子名稱', () => {
		expect(scoreRowLabel(part, true)).toBe('笛子');
		expect(scoreRowLabel(part, false)).toBe('笛');
	});

	it('子名稱留空時，第二組以後不印任何字', () => {
		expect(scoreRowLabel({ name: '笛子' }, false)).toBe('');
		expect(scoreRowLabel({ name: '笛子', subName: '  ' }, false)).toBe('');
	});

	it('名稱留空時，第一組不印字（子名稱不會移到第一組）', () => {
		expect(scoreRowLabel({ name: '', subName: '笛' }, true)).toBe('');
	});
});
