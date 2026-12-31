/** 數值解析與夾限的共用工具（無樣式相依）。 */
/** 解析輸入值為有限數值；空字串、空白或非有限值（NaN/Infinity）回傳 `null`，顯式 `0` 原樣保留。 */
export function parseFiniteNumber(raw: unknown): number | null {
	if (typeof raw === 'number') {
		return Number.isFinite(raw) ? raw : null;
	}
	if (typeof raw === 'string') {
		const trimmed = raw.trim();
		if (!trimmed) return null;
		const parsed = Number(trimmed);
		return Number.isFinite(parsed) ? parsed : null;
	}
	return null;
}

/**
 * 解析輸入值為有限整數；先驗證有限數值再向零截斷，空字串或非有限值回傳 `null`。
 *
 * @param raw 任意待解析輸入值
 * @returns 截斷後之整數或 `null`
 */
export function parseFiniteInt(raw: unknown): number | null {
	const num = parseFiniteNumber(raw);
	return num === null ? null : Math.trunc(num);
}

/** 將數值夾限到 `[min, max]`；非有限值（含 NaN）回傳 `fallback`。 */
export function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
	if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
	return Math.max(min, Math.min(max, val));
}
