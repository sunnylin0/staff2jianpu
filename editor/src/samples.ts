/** 工具列「範例」選單的內建樂譜，檔案放在 `editor/public/samples/`。 */
export const SAMPLE_SCORES = [
	{ label: '小星星', file: 'little-star.jianpu.json' },
	{ label: '迎春花', file: 'yingchunhua.jianpu.json' },
	{ label: '測試一', file: 'test-1.abc' },
	{ label: '測試二', file: 'test-2.abc' },
	{ label: '測試三', file: 'test-3.abc' },
	{ label: '測試四', file: 'test-4.abc' },
] as const;

/** 下載內建範例並包成檔案，供一般匯入流程使用。 */
export async function fetchSampleScore(file: string): Promise<File> {
	const resp = await fetch(`samples/${file}`);
	if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
	return new File([await resp.arrayBuffer()], file);
}
