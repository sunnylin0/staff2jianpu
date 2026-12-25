/** 專案檔各欄位的型別與範圍檢查；專案檔可能來自別人，讀入前不可假設內容正確。 */
import type { DurationValue, PitchStep } from './types';

type Rule = { ok: (value: unknown) => boolean; expected: string };
type Fields = Record<string, unknown>;

const isRecord = (value: unknown): value is Fields =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

const integer = (min: number, max: number): Rule => ({
	ok: (value) => Number.isInteger(value) && (value as number) >= min && (value as number) <= max,
	expected: `${min}～${max} 的整數`,
});
const oneOf = (values: readonly string[]): Rule => ({
	ok: (value) => typeof value === 'string' && values.includes(value),
	expected: values.join('、'),
});
const NUMBER: Rule = { ok: (value) => Number.isFinite(value), expected: '數字' };
const POSITIVE: Rule = {
	ok: (value) => Number.isFinite(value) && (value as number) > 0,
	expected: '大於 0 的數字',
};
const TEXT: Rule = { ok: (value) => typeof value === 'string', expected: '文字' };
const TEXT_LIST: Rule = {
	ok: (value) => Array.isArray(value) && value.every((item) => typeof item === 'string'),
	expected: '文字的清單',
};

const MEASURE_NO = integer(0, 99999);
const COUNT = integer(1, 999);
const INDEX = integer(0, 99999);
const STEPS: readonly PitchStep[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const DURATIONS: readonly DurationValue[] = ['1', '2', '4', '8', '16', '32', '64'];

function fail(where: string, name: string, expected: string, value: unknown): never {
	const shown = (JSON.stringify(value) ?? String(value)).slice(0, 40);
	throw new Error(`無效的專案檔：${where}的${name}應為${expected}，實際為 ${shown}`);
}

/** 檢查一個欄位；沒有這個欄位或為 `null` 時略過，由使用的程式補預設值。 */
function check(owner: Fields, key: string, name: string, rule: Rule, where: string): void {
	const value = owner[key];
	if (value !== undefined && value !== null && !rule.ok(value)) fail(where, name, rule.expected, value);
}

/** 取出清單欄位中的每個物件；型別不合時拒絕。 */
function records(owner: Fields, key: string, name: string, where: string): Fields[] {
	const value = owner[key];
	if (value === undefined || value === null) return [];
	if (!Array.isArray(value) || !value.every(isRecord)) fail(where, name, '物件的清單', value);
	return value;
}

/** 取出物件欄位；沒有時回傳 `null`，型別不合時拒絕。 */
function record(owner: Fields, key: string, name: string, where: string): Fields | null {
	const value = owner[key];
	if (value === undefined || value === null) return null;
	if (!isRecord(value)) fail(where, name, '物件', value);
	return value;
}

function checkOffset(owner: Fields, key: string, name: string, where: string): void {
	const offset = record(owner, key, name, where);
	if (!offset) return;
	check(offset, 'dx', `${name}水平位移`, NUMBER, where);
	check(offset, 'dy', `${name}垂直位移`, NUMBER, where);
}

function checkGlobalMeasure(gm: Fields, where: string): void {
	check(gm, 'no', '小節號', MEASURE_NO, where);
	const { time } = gm;
	if (time !== undefined && time !== null) {
		if (!Array.isArray(time) || time.length !== 2 || !time.every(COUNT.ok)) {
			fail(where, '拍號', `兩個 ${COUNT.expected}`, time);
		}
	}
	check(gm, 'key', '調號', integer(-99, 99), where);
	const tempo = record(gm, 'tempo', '速度', where);
	if (tempo) {
		check(tempo, 'beat', '速度的拍子單位', TEXT, where);
		check(tempo, 'bpm', '速度', POSITIVE, where);
	}
	check(gm, 'barLeft', '左小節線', oneOf(['normal', 'repeatStart']), where);
	check(gm, 'barRight', '右小節線', oneOf(['normal', 'double', 'repeatEnd', 'final']), where);
	check(gm, 'volta', '跳房', TEXT, where);
	check(gm, 'section', '段落標題', TEXT, where);
}

function checkEvent(ev: Fields, where: string): void {
	check(ev, 'type', '音符種類', oneOf(['note', 'rest', 'chord']), where);
	for (const pitch of records(ev, 'pitches', '音高', where)) {
		check(pitch, 'step', '音名', oneOf(STEPS), where);
		check(pitch, 'octave', '八度', NUMBER, where);
		check(pitch, 'alter', '升降', NUMBER, where);
	}
	check(ev, 'duration', '時值', oneOf(DURATIONS), where);
	check(ev, 'dots', '附點數', integer(0, 9), where);
	const tuplet = record(ev, 'tuplet', '連音', where);
	if (tuplet) {
		check(tuplet, 'actual', '連音數字', COUNT, where);
		check(tuplet, 'normal', '連音原本的個數', COUNT, where);
		check(tuplet, 'id', '連音編號', TEXT, where);
	}
	check(ev, 'tremolo', '震音線數', integer(0, 99), where);
	check(ev, 'slurStart', '圓滑線起點', TEXT_LIST, where);
	check(ev, 'slurEnd', '圓滑線終點', TEXT_LIST, where);
	check(ev, 'articulations', '演奏記號', TEXT_LIST, where);
	check(ev, 'ornaments', '裝飾記號', TEXT_LIST, where);
	check(ev, 'techniques', '技巧記號', TEXT_LIST, where);
	for (const lyric of records(ev, 'lyrics', '歌詞', where)) {
		check(lyric, 'verse', '歌詞段號', COUNT, where);
		check(lyric, 'text', '歌詞', TEXT, where);
		checkOffset(lyric, 'offset', '歌詞', where);
	}
	check(ev, 'chordName', '和弦名稱', TEXT, where);
	checkOffset(ev, 'chordNameOffset', '和弦名稱', where);
}

function checkPartMeasure(pm: Fields, where: string): void {
	check(pm, 'no', '小節號', MEASURE_NO, where);
	check(pm, 'multiRest', '休止小節數', integer(0, 9999), where);
	for (const voice of records(pm, 'voices', '聲部', where)) {
		for (const ev of records(voice, 'events', '音符', where)) checkEvent(ev, where);
	}
	for (const [key, name] of [
		['dynamics', '力度'],
		['texts', '表情文字'],
	] as const) {
		for (const item of records(pm, key, name, where)) {
			check(item, 'at', `${name}位置`, INDEX, where);
			check(item, 'text', name, TEXT, where);
			check(item, 'size', `${name}字級`, NUMBER, where);
			checkOffset(item, 'offset', name, where);
		}
	}
	checkOffset(pm, 'measureNoOffset', '小節號', where);
}

function checkPart(part: Fields, where: string): void {
	for (const [key, name] of [
		['id', '識別碼'],
		['name', '名稱'],
		['octaveBase', '八度基準'],
	] as const) {
		check(part, key, name, TEXT, where);
	}
	check(part, 'octaveShift', '移八度顯示', NUMBER, where);
	for (const seg of records(part, 'jianpuKey', '簡譜調性', where)) {
		check(seg, 'from', '簡譜調性起始小節', MEASURE_NO, where);
		check(seg, 'mode', '簡譜調性模式', oneOf(['follow', 'fixed']), where);
		check(seg, 'key', '簡譜固定調', integer(-99, 99), where);
	}
	records(part, 'measures', '小節', where).forEach((pm, i) =>
		checkPartMeasure(pm, `${where}第 ${i + 1} 小節`),
	);
}

/**
 * 檢查專案檔中會進入畫面或計算的欄位；型別或範圍不合時丟出錯誤，指出位置。
 *
 * 寬度倍率、換行、樣式與版面不在此檢查：不合的值由讀取它們的函式改用預設值。
 */
export function checkProjectValues(project: Fields): void {
	const meta = record(project, 'meta', '曲目資訊', '專案') ?? {};
	for (const [key, name] of [
		['title', '曲名'],
		['subtitle', '副標題'],
		['composer', '編曲者'],
		['footerNote', '頁尾說明'],
	] as const) {
		check(meta, key, name, TEXT, '專案');
	}
	const global = record(project, 'global', '全曲小節骨架', '專案') ?? {};
	records(global, 'measures', '小節', '全曲').forEach((gm, i) =>
		checkGlobalMeasure(gm, `全曲第 ${i + 1} 小節`),
	);
	records(project, 'parts', '分部', '專案').forEach((part, i) => checkPart(part, `第 ${i + 1} 個分部`));
	if (!Array.isArray(project['texts'])) return;
	records(project, 'texts', '插入文字', '專案').forEach((item, i) => {
		const where = `第 ${i + 1} 個插入文字`;
		check(item, 'text', '內容', TEXT, where);
		check(item, 'measure', '小節號', MEASURE_NO, where);
		for (const key of ['at', 'dx', 'dy', 'page', 'x', 'y', 'size'])
			check(item, key, ` ${key} `, NUMBER, where);
	});
}
