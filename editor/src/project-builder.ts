import { revealCoveredMarks } from './multi-rest';
import { alignPartToSkeleton } from './skeleton-align';
import { separateSlurIds } from './slur-ids';
import type {
	Clef,
	DurationValue,
	GlobalMeasure,
	JianpuKeySegment,
	JianpuProject,
	NoteEvent,
	Part,
	PartMeasure,
	ProjectLayout,
} from './types';

export const DEFAULT_ENCORE_STYLES: JianpuProject['styles'] = {
	noteSize: 12.5,
	measureNoSize: 7.5,
	titleSize: 22.0,
	partNameSize: 11.0,
	composerSize: 10.0,
	infoSize: 10.0,
	lyricSize: 9.5,
	footerSize: 8.0,
};

export const DEFAULT_PROJECT_LAYOUT: ProjectLayout = {
	paper: 'A4',
	orientation: 'portrait',
	lineBreakMode: 'source',
};

/** 建立具完整預設欄位的 `NoteEvent`（音符或休止符）。 */
export function createNoteEvent(partial: Partial<NoteEvent> & { type: NoteEvent['type'] }): NoteEvent {
	const ev: NoteEvent = {
		type: partial.type,
		pitches: partial.pitches ? [...partial.pitches] : [],
		duration: partial.duration ?? '4',
		dots: partial.dots ?? 0,
		tuplet: partial.tuplet ?? null,
		tieStart: partial.tieStart ?? false,
		slurStart: partial.slurStart ? [...partial.slurStart] : [],
		slurEnd: partial.slurEnd ? [...partial.slurEnd] : [],
		articulations: partial.articulations ? [...partial.articulations] : [],
		ornaments: partial.ornaments ? [...partial.ornaments] : [],
		tremolo: partial.tremolo ?? 0,
		techniques: partial.techniques ? [...partial.techniques] : [],
		lyrics: partial.lyrics ? [...partial.lyrics] : [],
		grace: partial.grace ?? false,
	};
	if (partial.beam !== undefined) ev.beam = partial.beam;
	if (partial.chordName) ev.chordName = partial.chordName;
	if (partial.chordNameOffset) ev.chordNameOffset = partial.chordNameOffset;
	return ev;
}

/** 建立空白休止符事件，預設為四分休止符。 */
export function createRestEvent(
	duration: DurationValue = '4',
	dots = 0,
	extra?: Omit<Partial<NoteEvent>, 'type' | 'duration' | 'dots'>,
): NoteEvent {
	return createNoteEvent({
		...extra,
		type: 'rest',
		pitches: [],
		duration,
		dots,
	});
}

/** 建立空白或單一休止符的小節資料（供多小節休止展開或新增空白分部使用）。 */
export function createEmptyMeasure(
	no: number,
	options?: {
		rest?: { duration: DurationValue; dots?: number };
		sysBreak?: boolean;
		multiRest?: number | null;
	},
): PartMeasure {
	const events = options?.rest ? [createRestEvent(options.rest.duration, options.rest.dots ?? 0)] : [];
	const measure: PartMeasure = {
		no,
		multiRest: options?.multiRest ?? null,
		voices: [{ events }],
		dynamics: [],
		texts: [],
	};
	if (options?.sysBreak !== undefined) {
		measure.sysBreak = options.sysBreak;
	}
	return measure;
}

/** 確保分部 ID 在現有集合中唯一；若重複則自動附加序號。 */
export function ensureUniquePartId(preferredId: string, existingIds: Set<string>): string {
	const clean = preferredId.trim() || 'part';
	if (!existingIds.has(clean)) {
		existingIds.add(clean);
		return clean;
	}
	let suffix = existingIds.size + 1;
	while (existingIds.has(`${clean}-${suffix}`)) {
		suffix += 1;
	}
	const unique = `${clean}-${suffix}`;
	existingIds.add(unique);
	return unique;
}

/** 依分部名稱或指定前綴產生穩定識別碼，若有現有 ID 集合則自動去重。 */
export function slugPartId(name: string, idx: number, existingIds?: Set<string>): string {
	const ascii = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');
	const base = ascii || `part-${idx + 1}`;
	return existingIds ? ensureUniquePartId(base, existingIds) : base;
}

export interface CreatePartOptions {
	id?: string;
	index?: number;
	name: string;
	octaveBase?: Part['octaveBase'];
	octaveShift?: number;
	jianpuKey?: JianpuKeySegment[];
	/** 來源檔的譜號；來源沒有時省略，之後依音高判斷。 */
	clef?: Clef | undefined;
	measures: PartMeasure[];
	showInScore?: boolean;
	showLyricsInScore?: boolean;
}

/** 建立帶有標準簡譜預設值（`octaveBase: 'C4'`、`jianpuKey: follow`）之分部物件。 */
export function createPart(options: CreatePartOptions): Part {
	const part: Part = {
		id: options.id ?? slugPartId(options.name, options.index ?? 0),
		name: options.name,
		octaveBase: options.octaveBase ?? 'C4',
		octaveShift: options.octaveShift ?? 0,
		jianpuKey: options.jianpuKey ?? [{ from: 1, mode: 'follow' }],
		measures: options.measures,
	};
	if (options.showInScore !== undefined) part.showInScore = options.showInScore;
	if (options.showLyricsInScore !== undefined) part.showLyricsInScore = options.showLyricsInScore;
	if (options.clef) part.clef = options.clef;
	return part;
}

export interface BuildJianpuProjectOptions {
	meta: JianpuProject['meta'];
	globalMeasures: GlobalMeasure[];
	parts: Part[];
	texts?: JianpuProject['texts'];
	styles?: JianpuProject['styles'];
	layout?: Partial<ProjectLayout>;
}

/** 建立標準 `jianpu-project` v1 專案物件：各分部對齊全曲小節骨架，並統一版面與樣式預設結構。 */
export function buildJianpuProject(options: BuildJianpuProjectOptions): JianpuProject {
	for (const part of options.parts) {
		alignPartToSkeleton(part, options.globalMeasures);
		revealCoveredMarks(part);
		separateSlurIds(part);
	}
	return {
		format: 'jianpu-project',
		version: 1,
		meta: options.meta,
		global: { measures: options.globalMeasures },
		parts: options.parts,
		texts: options.texts ? [...options.texts] : [],
		styles: options.styles ? { ...options.styles } : {},
		layout: {
			...DEFAULT_PROJECT_LAYOUT,
			...options.layout,
		},
	};
}
