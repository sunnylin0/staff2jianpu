/** 寫入可省略的欄位；值為 `undefined` 時移除欄位，專案檔才不會留下空值。 */
export function setOptional<T extends object, K extends keyof T>(
	target: T,
	key: K,
	value: T[K] | undefined,
): void {
	if (value === undefined) delete target[key];
	else target[key] = value;
}
