import { describe, expect, it } from 'vitest';
import { displayPartName } from './part-name';

describe('displayPartName', () => {
	it('有名稱時原樣回傳', () => {
		expect(displayPartName({ name: '笛子' }, 0)).toBe('笛子');
	});

	it('留空或只有空白時以分部序號代替（從 1 起算）', () => {
		expect(displayPartName({ name: '' }, 0)).toBe('分部 1');
		expect(displayPartName({ name: '   ' }, 2)).toBe('分部 3');
	});
});
