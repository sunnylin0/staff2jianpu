import { describe, expect, it } from 'vitest';
import { parseEncToProject } from './enc';
import { renderPartPagesSvg } from './jianpu';

interface NodeFsSubset {
	existsSync(path: string | URL): boolean;
	readFileSync(path: string | URL): Uint8Array;
}

async function getNodeFs(): Promise<NodeFsSubset> {
	// @ts-expect-error Vitest 在 Node 環境執行並解析 node:fs，專案本身未依賴 @types/node
	return (await import('node:fs')) as NodeFsSubset;
}

interface XmlNoteSummary {
	step: string;
	alter: number;
	octave: number;
	duration: string;
	dots: number;
	tupletActual: number | null;
	isRest: boolean;
	lyric: string | null;
}

function decodeXmlBuffer(raw: Uint8Array): string {
	if (raw.length >= 2 && ((raw[0] === 0xff && raw[1] === 0xfe) || raw[1] === 0x00)) {
		return new TextDecoder('utf-16le').decode(raw);
	}
	if (raw.length >= 2 && raw[0] === 0xfe && raw[1] === 0xff) {
		return new TextDecoder('utf-16be').decode(raw);
	}
	return new TextDecoder('utf-8').decode(raw);
}

function xmlTagValue(block: string, tag: string): string | null {
	const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(block);
	return m?.[1]?.trim() ?? null;
}

function parseStarMusicXmlGroundTruth(xmlText: string): Array<Map<string, XmlNoteSummary[]>> {
	const xmlDurMap: Record<string, string> = {
		whole: '1',
		half: '2',
		quarter: '4',
		eighth: '8',
		'16th': '16',
		'32nd': '32',
		'64th': '64',
	};
	const partMatches = [...xmlText.matchAll(/<part\s+id="([^"]+)">([\s\S]*?)<\/part>/g)];
	const byPartStaff: Array<Map<string, XmlNoteSummary[]>> = [];

	for (const pm of partMatches) {
		const partBody = pm[2] ?? '';
		const staffMeasures = new Map<string, XmlNoteSummary[]>();
		const measMatches = [...partBody.matchAll(/<measure\s+number="(\d+)">([\s\S]*?)<\/measure>/g)];
		for (const mm of measMatches) {
			const mBody = mm[2] ?? '';
			const notesInMeas = new Map<string, Array<{ tick: number; item: XmlNoteSummary }>>();
			let cursor = 0;
			let lastCursor = 0;
			const tokens = [...mBody.matchAll(/<(note|backup|forward)>([\s\S]*?)<\/\1>/g)];
			for (const tok of tokens) {
				const kind = tok[1];
				const body = tok[2] ?? '';
				const durNum = Number(xmlTagValue(body, 'duration') ?? '0');
				if (kind === 'backup') {
					cursor -= durNum;
					continue;
				}
				if (kind === 'forward') {
					cursor += durNum;
					continue;
				}
				const isChord = /<chord\s*\/>/.test(body);
				const tick = isChord ? lastCursor : cursor;
				if (!isChord) {
					lastCursor = cursor;
					cursor += durNum;
				}
				const staff = xmlTagValue(body, 'staff') ?? '1';
				const isRest = /<rest[\s/>]/.test(body);
				const pitchBlock = xmlTagValue(body, 'pitch') ?? '';
				const step = xmlTagValue(pitchBlock, 'step') ?? 'C';
				const alter = Number(xmlTagValue(pitchBlock, 'alter') ?? '0');
				const octave = Number(xmlTagValue(pitchBlock, 'octave') ?? '4');
				const typeStr = xmlTagValue(body, 'type') ?? 'quarter';
				const dots = [...body.matchAll(/<dot\s*\/>/g)].length;
				const actualStr = xmlTagValue(body, 'actual-notes');
				const lyricBlock = xmlTagValue(body, 'lyric');
				const lyric = lyricBlock ? xmlTagValue(lyricBlock, 'text') : null;
				const arr = notesInMeas.get(staff) ?? [];
				arr.push({
					tick,
					item: {
						step,
						alter,
						octave,
						duration: xmlDurMap[typeStr] ?? '4',
						dots,
						tupletActual: actualStr ? Number(actualStr) : null,
						isRest,
						lyric,
					},
				});
				notesInMeas.set(staff, arr);
			}

			for (const [stf, arr] of notesInMeas.entries()) {
				arr.sort((a, b) => a.tick - b.tick);
				const list = staffMeasures.get(stf) ?? [];
				list.push(...arr.map((x) => x.item));
				staffMeasures.set(stf, list);
			}
			if (notesInMeas.size === 0) {
				staffMeasures.set('1', staffMeasures.get('1') ?? []);
			}
		}
		byPartStaff.push(staffMeasures);
	}
	return byPartStaff;
}

interface SyntheticMeasureSpec {
	beats?: number;
	beatType?: number;
	barLeft?: number;
	barRight?: number;
	volta?: number;
	hiddenStaves?: number[];
	events: Uint8Array[];
}

function writeU16(view: DataView, off: number, val: number, be: boolean): void {
	view.setUint16(off, val, !be);
}

function writeI16(view: DataView, off: number, val: number, be: boolean): void {
	view.setInt16(off, val, !be);
}

function writeU32(view: DataView, off: number, val: number, be: boolean): void {
	view.setUint32(off, val, !be);
}

function encodeUtf16(text: string, be: boolean): Uint8Array {
	const out = new Uint8Array(text.length * 2 + 2);
	const dv = new DataView(out.buffer);
	for (let i = 0; i < text.length; i += 1) {
		dv.setUint16(i * 2, text.charCodeAt(i), !be);
	}
	return out;
}

function makeNoteEvent(opts: {
	tick: number;
	voice?: number;
	track?: number;
	staff?: number;
	durIdx: number;
	midi: number;
	acc?: number;
	dots?: number;
	grace?: boolean;
	tieStart?: boolean;
	hidden?: boolean;
	xPos?: number;
	ornamentSlot1?: number;
	ornamentSlot2?: number;
	be?: boolean;
}): Uint8Array {
	const be = opts.be ?? false;
	const buf = new Uint8Array(28);
	const dv = new DataView(buf.buffer);
	writeI16(dv, 0, opts.tick, be);
	buf[2] = 0x90 | ((opts.voice ?? 0) & 7);
	buf[3] = 28;
	buf[4] = (((opts.staff ?? 0) & 3) << 6) | ((opts.track ?? 0) & 0x3f);
	buf[5] = opts.durIdx & 0x0f;
	buf[6] = (opts.grace ? 0x20 : 0) | (opts.tieStart ? 0x01 : 0);
	buf[7] = opts.hidden ? 0x40 : 0;
	writeU16(dv, 10, opts.xPos ?? 16, be);
	let flags0e = (opts.dots ?? 0) & 3;
	if (opts.ornamentSlot1 !== undefined) {
		flags0e |= 0x80;
		buf[0x18] = opts.ornamentSlot1 & 0x7f;
	}
	if (opts.ornamentSlot2 !== undefined) {
		flags0e |= 0x40;
		buf[0x1a] = opts.ornamentSlot2 & 0x7f;
	}
	buf[0x0e] = flags0e;
	buf[0x0f] = opts.midi & 0x7f;
	buf[0x15] = opts.acc ?? 0;
	return buf;
}

function makeRestEvent(opts: {
	tick: number;
	voice?: number;
	track?: number;
	staff?: number;
	durIdx: number;
	ornamentSlot1?: number;
	ornamentSlot2?: number;
	be?: boolean;
}): Uint8Array {
	const be = opts.be ?? false;
	const buf = new Uint8Array(28);
	const dv = new DataView(buf.buffer);
	writeI16(dv, 0, opts.tick, be);
	buf[2] = 0x80 | ((opts.voice ?? 0) & 7);
	buf[3] = 28;
	buf[4] = (((opts.staff ?? 0) & 3) << 6) | ((opts.track ?? 0) & 0x3f);
	buf[5] = opts.durIdx & 0x0f;
	let flags0e = 0;
	if (opts.ornamentSlot1 !== undefined) {
		flags0e |= 0x80;
		buf[0x18] = opts.ornamentSlot1 & 0x7f;
	}
	if (opts.ornamentSlot2 !== undefined) {
		flags0e |= 0x40;
		buf[0x1a] = opts.ornamentSlot2 & 0x7f;
	}
	buf[0x0e] = flags0e;
	return buf;
}

function makeSlurEvent(opts: {
	tick: number;
	track?: number;
	staff?: number;
	voice?: number;
	subType?: number;
	xStart: number;
	measSpan: number;
	xEnd: number;
	be?: boolean;
}): Uint8Array {
	const be = opts.be ?? false;
	const buf = new Uint8Array(28);
	const dv = new DataView(buf.buffer);
	writeI16(dv, 0, opts.tick, be);
	buf[2] = 0x50 | ((opts.voice ?? 0) & 7);
	buf[3] = 28;
	buf[4] = (((opts.staff ?? 0) & 3) << 6) | ((opts.track ?? 0) & 0x3f);
	buf[5] = opts.subType ?? 0x21;
	writeI16(dv, 10, opts.xStart, be);
	writeI16(dv, 18, opts.measSpan, be);
	writeI16(dv, 20, opts.xEnd, be);
	return buf;
}

function makeLyricEvent(opts: {
	tick: number;
	track?: number;
	staff?: number;
	text: string;
	be?: boolean;
}): Uint8Array {
	const be = opts.be ?? false;
	const str = encodeUtf16(opts.text, be);
	const len = 0x14 + str.length;
	const buf = new Uint8Array(len);
	const dv = new DataView(buf.buffer);
	writeI16(dv, 0, opts.tick, be);
	buf[2] = 0x60;
	buf[3] = len;
	buf[4] = (((opts.staff ?? 0) & 3) << 6) | ((opts.track ?? 0) & 0x3f);
	buf.set(str, 0x14);
	return buf;
}

function buildSyntheticEnc(opts: {
	magic?: string;
	be?: boolean;
	version?: number;
	tpqn?: number;
	tracks: Array<{ name: string; trackIdx: number; staffIdx: number }>;
	measures: SyntheticMeasureSpec[];
}): ArrayBuffer {
	const be = opts.be ?? false;
	const magic = opts.magic ?? (be ? 'ROCS' : 'SCOW');
	const ver = opts.version ?? 0x420;
	const tpqn = opts.tpqn ?? 240;

	// Deduplicate tracks by trackIdx for TK00 chunks
	const uniqTrackIds = [...new Set(opts.tracks.map((t) => t.trackIdx))];
	const ntracks = uniqTrackIds.length;
	const nstaves = opts.tracks.length;
	const nlines = opts.measures.length;
	const nmeas = opts.measures.length;

	const parts: Uint8Array[] = [];
	const hdr = new Uint8Array(0xc2);
	const hdv = new DataView(hdr.buffer);
	for (let i = 0; i < 4; i += 1) hdr[i] = magic.charCodeAt(i);
	writeU16(hdv, 0x28, ver, be);
	writeU16(hdv, 0x2c, tpqn, be);
	writeU16(hdv, 0x2e, nlines, be);
	writeU16(hdv, 0x30, 1, be);
	hdr[0x32] = ntracks;
	hdr[0x33] = nstaves;
	writeU16(hdv, 0x34, nmeas, be);
	parts.push(hdr);

	for (const tid of uniqTrackIds) {
		const tk = new Uint8Array(0x86e);
		tk.set(Uint8Array.from([0x54, 0x4b, 0x30, 0x30]), 0); // 'TK00'
		const first = opts.tracks.find((t) => t.trackIdx === tid)!;
		tk.set(encodeUtf16(first.name, be), 8);
		parts.push(tk);
	}

	// PAGE chunk
	{
		const pg = new Uint8Array(8 + 26);
		pg.set(Uint8Array.from([0x50, 0x41, 0x47, 0x45]), 0);
		writeU32(new DataView(pg.buffer), 4, 26, be);
		parts.push(pg);
	}

	// 1 LINE per measure so hiddenStaves can vary per measure cleanly
	for (let mi = 0; mi < nmeas; mi += 1) {
		const mSpec = opts.measures[mi]!;
		const payloadSize = 26 + nstaves * 0x1e;
		const ln = new Uint8Array(8 + payloadSize);
		const ldv = new DataView(ln.buffer);
		ln.set(Uint8Array.from([0x4c, 0x49, 0x4e, 0x45]), 0);
		writeU32(ldv, 4, payloadSize, be);
		writeU16(ldv, 8 + 0x0a, mi, be);
		writeU16(ldv, 8 + 0x0c, 1, be);
		for (let si = 0; si < nstaves; si += 1) {
			const tr = opts.tracks[si]!;
			const off = 8 + 26 + si * 0x1e;
			const hidden = (mSpec.hiddenStaves ?? []).includes(si);
			ln[off + 6] = hidden ? 0 : 1;
			ln[off + 8] = ((tr.staffIdx & 3) << 6) | (tr.trackIdx & 0x3f);
			ln[off + 9] = si;
		}
		parts.push(ln);
	}

	// MEAS chunks
	for (const mSpec of opts.measures) {
		const term = new Uint8Array(4);
		writeI16(new DataView(term.buffer), 0, -1, be);
		const evLen = mSpec.events.reduce((s, e) => s + e.length, 0) + 4;
		const chunk = new Uint8Array(8 + 0x36 + evLen);
		const cdv = new DataView(chunk.buffer);
		chunk.set(Uint8Array.from([0x4d, 0x45, 0x41, 0x53]), 0);
		writeU32(cdv, 4, evLen, be);
		writeU16(cdv, 8 + 0, 120, be);
		chunk[8 + 8] = mSpec.beats ?? 4;
		chunk[8 + 9] = mSpec.beatType ?? 4;
		chunk[8 + 0x0c] = mSpec.barLeft ?? 0;
		chunk[8 + 0x0d] = mSpec.barRight ?? 0;
		chunk[8 + 0x0f] = mSpec.volta ?? 0;
		let p = 8 + 0x36;
		for (const ev of mSpec.events) {
			chunk.set(ev, p);
			p += ev.length;
		}
		chunk.set(term, p);
		parts.push(chunk);
	}

	const total = parts.reduce((s, a) => s + a.length, 0);
	const out = new Uint8Array(total);
	let cur = 0;
	for (const part of parts) {
		out.set(part, cur);
		cur += part.length;
	}
	return out.buffer;
}

describe('parseEncToProject', () => {
	it('parses 小星星.enc cleanly matching 小星星.musicxml pitches, durations, key change, tuplet groups, dynamics, and lyrics', async (ctx) => {
		const fs = await getNodeFs();
		const encUrl = new URL('../../musicnote/小星星/小星星.enc', import.meta.url);
		const xmlUrl = new URL('../../musicnote/小星星/小星星.musicxml', import.meta.url);
		if (!fs.existsSync(encUrl) || !fs.existsSync(xmlUrl)) {
			ctx.skip();
			return;
		}

		const encBytes = fs.readFileSync(encUrl);
		const project = parseEncToProject(encBytes, '小星星.enc');

		expect(project.format).toBe('jianpu-project');
		expect(project.version).toBe(1);
		expect(project.meta.title).toBe('小星星');
		expect(project.meta.composer).toBe('民謠');
		expect(project.meta.sourceApp).toContain('Encore');
		expect(project.parts.map((p) => p.name)).toEqual(['人聲', '鋼琴（上）', '鋼琴（下）']);
		expect(project.parts.map((p) => [p.grandStaffId, p.notation])).toEqual([
			[undefined, undefined],
			['grand-1', 'staff'],
			['grand-1', 'staff'],
		]);
		expect(project.parts.map((p) => p.clef)).toEqual([undefined, 'treble', 'bass']);
		expect(project.global.measures).toHaveLength(26);

		// Key & time signature & tempo checkpoints
		expect(project.global.measures[0]).toMatchObject({ no: 1, key: 0, time: [4, 4] });
		expect(project.global.measures[0]!.tempo?.bpm).toBe(80);
		expect(project.global.measures[12]).toMatchObject({ no: 13, key: 0, time: [2, 4] });
		expect(project.global.measures[14]).toMatchObject({ no: 15, key: 2, time: [4, 4] });
		expect(project.global.measures[14]!.tempo?.bpm).toBe(90);
		expect(project.global.measures[25]!.barRight).toBe('final');

		// End-to-end pitch/duration/tuplet parity with 小星星.musicxml
		const xmlText = decodeXmlBuffer(fs.readFileSync(xmlUrl));
		const xmlTruth = parseStarMusicXmlGroundTruth(xmlText);
		const partTruths: Array<XmlNoteSummary[]> = [
			xmlTruth[0]!.get('1') ?? [],
			xmlTruth[1]!.get('1') ?? [],
			xmlTruth[1]!.get('2') ?? [],
		];

		project.parts.forEach((part, pIdx) => {
			const flatEnc = part.measures.flatMap((m) =>
				m.voices[0]!.events.map((ev) => ({
					isRest: ev.type === 'rest',
					pitch: ev.pitches[0] ?? null,
					duration: ev.duration,
					dots: ev.dots,
					tupletActual: ev.tuplet?.actual ?? null,
				})),
			);
			const flatXml = partTruths[pIdx]!.map((n) => ({
				isRest: n.isRest,
				pitch: n.isRest ? null : { step: n.step, octave: n.octave, alter: n.alter },
				duration: n.duration,
				dots: n.dots,
				tupletActual: n.tupletActual,
			}));
			expect(flatEnc).toEqual(flatXml);
		});

		// Vocal m.1-14 lyrics exact alignment
		const vocalLyrics = project.parts[0]!.measures.slice(0, 14)
			.flatMap((m) => m.voices[0]!.events.map((ev) => ev.lyrics[0]?.text ?? ''))
			.join('');
		expect(vocalLyrics).toBe(
			'一閃一閃亮晶晶滿天都是小星星掛在天上放光明好像許多小眼睛一閃一閃亮晶晶滿天都是小星星abcdefghijkm',
		);

		// Triplet tuplet.id grouping in m.13 (first 3 share group id, next 3 share a distinct group id)
		const m13Ids = project.parts[0]!.measures[12]!.voices[0]!.events.map((ev) => ev.tuplet?.id);
		expect(m13Ids[0]).toBeTruthy();
		expect(m13Ids.slice(0, 3)).toEqual([m13Ids[0], m13Ids[0], m13Ids[0]]);
		expect(m13Ids.slice(3, 6)).toEqual([m13Ids[3], m13Ids[3], m13Ids[3]]);
		expect(m13Ids[0]).not.toBe(m13Ids[3]);

		// Dynamics (0x50 0x82='p', 0x85='f') and TEXT expressions ('legato', 'rit.')
		expect(project.parts[0]!.measures[0]!.dynamics.map((d) => d.text)).toEqual(['p', 'f']);
		expect(project.parts[0]!.measures[20]!.texts.map((t) => t.text)).toEqual(['legato']);
		expect(project.parts[2]!.measures[22]!.texts.map((t) => t.text)).toEqual(['rit.']);
	});

	it('supports big-endian ROCS files (TPQN != 0xf0 in LE)', () => {
		const buf = buildSyntheticEnc({
			magic: 'ROCS',
			be: true,
			tracks: [{ name: 'Melody', trackIdx: 0, staffIdx: 0 }],
			measures: [
				{
					beats: 2,
					beatType: 4,
					barRight: 5,
					events: [
						makeNoteEvent({ tick: 0, durIdx: 3, midi: 60, be: true }),
						makeNoteEvent({ tick: 240, durIdx: 3, midi: 67, be: true }),
						makeLyricEvent({ tick: 20, text: '哈', be: true }),
						makeLyricEvent({ tick: 260, text: '囉', be: true }),
					],
				},
			],
		});

		const proj = parseEncToProject(buf, 'mac.enc');
		expect(proj.parts[0]!.name).toBe('Melody');
		expect(proj.global.measures[0]).toMatchObject({ time: [2, 4], barRight: 'final' });
		const evs = proj.parts[0]!.measures[0]!.voices[0]!.events;
		expect(evs).toHaveLength(2);
		expect(evs[0]!.pitches[0]).toEqual({ step: 'C', octave: 4, alter: 0 });
		expect(evs[0]!.lyrics[0]?.text).toBe('哈');
		expect(evs[1]!.pitches[0]).toEqual({ step: 'G', octave: 4, alter: 0 });
		expect(evs[1]!.lyrics[0]?.text).toBe('囉');
	});

	it('fills hidden staves with rests and collapses consecutive empty hidden measures into multiRest', () => {
		const buf = buildSyntheticEnc({
			tracks: [
				{ name: 'Flute', trackIdx: 0, staffIdx: 0 },
				{ name: 'Oboe', trackIdx: 1, staffIdx: 0 },
			],
			measures: [
				{ hiddenStaves: [1], events: [makeNoteEvent({ tick: 0, track: 0, durIdx: 1, midi: 72 })] },
				{ hiddenStaves: [1], events: [makeNoteEvent({ tick: 0, track: 0, durIdx: 1, midi: 74 })] },
				{ hiddenStaves: [1], events: [makeNoteEvent({ tick: 0, track: 0, durIdx: 1, midi: 76 })] },
				{
					events: [
						makeNoteEvent({ tick: 0, track: 0, durIdx: 1, midi: 77 }),
						makeNoteEvent({ tick: 0, track: 1, durIdx: 2, midi: 64 }),
						makeRestEvent({ tick: 480, track: 1, durIdx: 2 }),
					],
				},
			],
		});

		const proj = parseEncToProject(buf);
		const oboe = proj.parts[1]!;
		expect(oboe.name).toBe('Oboe');
		expect(oboe.measures[0]!.multiRest).toBe(3);
		expect(oboe.measures[0]!.voices[0]!.events[0]!.type).toBe('rest');
		expect(oboe.measures[1]!.multiRest).toBeNull();
		expect(oboe.measures[3]!.multiRest).toBeNull();
		expect(oboe.measures[3]!.voices[0]!.events.map((e) => e.type)).toEqual(['note', 'rest']);
	});

	it('parses grace, tieStart, trill, tremolo, 0x50 slurs, and multiple voices', () => {
		const buf = buildSyntheticEnc({
			tracks: [{ name: 'Solo', trackIdx: 0, staffIdx: 0 }],
			measures: [
				{
					events: [
						makeNoteEvent({ tick: 0, voice: 0, durIdx: 4, midi: 64, grace: true, xPos: 10 }),
						makeNoteEvent({
							tick: 0,
							voice: 0,
							durIdx: 3,
							midi: 60,
							tieStart: true,
							xPos: 30,
							ornamentSlot2: 8,
						}),
						makeNoteEvent({ tick: 240, voice: 0, durIdx: 2, midi: 62, xPos: 60, ornamentSlot2: 3 }),
						makeNoteEvent({ tick: 0, voice: 4, durIdx: 1, midi: 48, xPos: 30 }),
						makeSlurEvent({ tick: 0, voice: 0, subType: 0x21, xStart: 30, measSpan: 0, xEnd: 60 }),
					],
				},
			],
		});

		const proj = parseEncToProject(buf);
		const voices = proj.parts[0]!.measures[0]!.voices;
		expect(voices).toHaveLength(2);
		const v0 = voices[0]!.events;
		expect(v0[0]!.grace).toBe(true);
		expect(v0[1]!.tieStart).toBe(true);
		expect(v0[1]!.ornaments).toContain('trill');
		expect(v0[1]!.slurStart).toHaveLength(1);
		expect(v0[2]!.tremolo).toBe(3);
		expect(v0[2]!.slurEnd).toEqual(v0[1]!.slurStart);
	});

	it('rejects pre-Encore-5 versions and malformed headers with explicit error messages', () => {
		const badMagic = new Uint8Array(256);
		badMagic.set(Uint8Array.from([0x58, 0x58, 0x58, 0x58]), 0);
		expect(() => parseEncToProject(badMagic.buffer)).toThrow(/Encore/);

		const oldVer = buildSyntheticEnc({
			version: 0x419,
			tracks: [{ name: 'T', trackIdx: 0, staffIdx: 0 }],
			measures: [{ events: [] }],
		});
		expect(() => parseEncToProject(oldVer)).toThrow(/Encore 5|版本/);

		const truncTk = new Uint8Array(0xc2 + 20);
		truncTk.set(Uint8Array.from([0x53, 0x43, 0x4f, 0x35]), 0); // 'SCO5'
		const tdv = new DataView(truncTk.buffer);
		writeU16(tdv, 0x28, 0x420, false);
		writeU16(tdv, 0x2c, 0xf0, false);
		truncTk[0x32] = 1;
		expect(() => parseEncToProject(truncTk)).toThrow(/截斷/);
	});

	it('handles SCO5, unique ASCII multi-staff part IDs, chord sorting, volta digits, short 0x50 trills, and 2/4 blank rests', () => {
		const shortTrill = new Uint8Array(6);
		const stdv = new DataView(shortTrill.buffer);
		writeI16(stdv, 0, 0, false);
		shortTrill[2] = 0x50;
		shortTrill[3] = 6;
		shortTrill[4] = 0; // track 0 staff 0
		shortTrill[5] = 0x35;

		const buf = buildSyntheticEnc({
			magic: 'SCO5',
			tracks: [
				{ name: 'Piano', trackIdx: 0, staffIdx: 0 },
				{ name: 'Piano', trackIdx: 0, staffIdx: 1 },
			],
			measures: [
				{
					beats: 2,
					beatType: 4,
					volta: 1,
					hiddenStaves: [1],
					events: [
						// Higher note G4 written before lower note C4 at same tick + secondary fermata
						makeNoteEvent({ tick: 0, track: 0, staff: 0, durIdx: 2, midi: 67, xPos: 20, ornamentSlot1: 19 }),
						makeNoteEvent({ tick: 0, track: 0, staff: 0, durIdx: 2, midi: 60, xPos: 20, ornamentSlot1: 32 }),
						shortTrill,
						makeLyricEvent({ tick: 0, track: 0, staff: 0, text: 'la-' }),
					],
				},
			],
		});

		const proj = parseEncToProject(buf, 'sco5.enc');
		expect(proj.parts[0]!.id).not.toBe(proj.parts[1]!.id);
		expect(proj.global.measures[0]!.volta).toBe('1');
		const chEv = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		expect(chEv.type).toBe('chord');
		expect(chEv.pitches.map((p) => p.step)).toEqual(['C', 'G']);
		expect(chEv.articulations).toEqual(expect.arrayContaining(['marcato', 'fermata']));
		expect(chEv.ornaments).toContain('trill');
		expect(chEv.lyrics[0]!.syllabic).toBe('begin');
		// 2/4 single hidden rest measure gets half rest '2'
		expect(proj.parts[1]!.measures[0]!.voices[0]!.events[0]!.duration).toBe('2');
		// 這裡只檢查簡譜的記號，先還原成簡譜顯示
		for (const part of proj.parts) part.notation = 'jianpu';
		const svg = renderPartPagesSvg(proj, 0)[0]!;
		expect(svg).toContain('data-attr="marcato"');
		expect(svg).toContain('data-attr="fermata"');
	});

	it('為 Encore 休止符解析 slot1/slot2 延長記號並繪製於簡譜 SVG', () => {
		const buf = buildSyntheticEnc({
			tracks: [{ name: 'Flute', trackIdx: 0, staffIdx: 0 }],
			measures: [
				{
					beats: 2,
					beatType: 4,
					events: [makeRestEvent({ tick: 0, track: 0, staff: 0, durIdx: 2, ornamentSlot1: 32 })],
				},
			],
		});
		const proj = parseEncToProject(buf, 'rest-fermata.enc');
		const restEv = proj.parts[0]!.measures[0]!.voices[0]!.events[0]!;
		expect(restEv.type).toBe('rest');
		expect(restEv.duration).toBe('2');
		expect(restEv.articulations).toContain('fermata');
		const svg = renderPartPagesSvg(proj, 0)[0]!;
		expect(svg).toContain('data-attr="fermata"');
	});
});
