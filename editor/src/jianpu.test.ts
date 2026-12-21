import { describe, expect, it } from 'vitest';
import {
  keySignatureLabel,
  measureBeats,
  pitchToJianpu,
  removePartJianpuKeySegment,
  renderPartPagesSvg,
  resolveJianpuKey,
  setPartJianpuKeySegment,
} from './jianpu';
import type { JianpuProject } from './types';

describe('pitchToJianpu', () => {
  it('converts canonical pitches in C major relative to C4 base', () => {
    expect(pitchToJianpu({ step: 'C', octave: 4, alter: 0 }, 0, 'C4', 0)).toEqual({
      degree: 1,
      octave: 0,
      accidental: '',
    });
    expect(pitchToJianpu({ step: 'E', octave: 5, alter: 0 }, 0, 'C4', 0)).toEqual({
      degree: 3,
      octave: 1,
      accidental: '',
    });
    expect(pitchToJianpu({ step: 'F', octave: 4, alter: 1 }, 0, 'C4', 0)).toEqual({
      degree: 4,
      octave: 0,
      accidental: '♯',
    });
  });

  it('handles key signatures and movable-do accidentals', () => {
    // 1=G (key=1): F#4 is 7 (no accidental), F4 is b7
    expect(pitchToJianpu({ step: 'F', octave: 4, alter: 1 }, 1, 'C4', 0)).toEqual({
      degree: 7,
      octave: -1,
      accidental: '',
    });
    expect(pitchToJianpu({ step: 'F', octave: 4, alter: 0 }, 1, 'C4', 0)).toEqual({
      degree: 7,
      octave: -1,
      accidental: '♭',
    });
    // 1=Eb (key=-3): Eb4 is 1
    expect(pitchToJianpu({ step: 'E', octave: 4, alter: -1 }, -3, 'C4', 0)).toEqual({
      degree: 1,
      octave: 0,
      accidental: '',
    });
    expect(keySignatureLabel(-3)).toBe('♭E');
  });
});

describe('renderPartPagesSvg', () => {
  it('renders readable SVG page with 3-column header, page info bar, and jianpu notes', () => {
    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '繁花', composer: '盧亮輝 編曲', source: 'pipa.pdf', sourceApp: 'Encore' },
      global: {
        measures: [
          {
            no: 1,
            time: [4, 4],
            key: 0,
            tempo: { beat: 'quarter', bpm: 132 },
            barLeft: 'normal',
            barRight: 'normal',
            volta: null,
            section: null,
          },
          {
            no: 2,
            time: [4, 4],
            key: 0,
            tempo: null,
            barLeft: 'normal',
            barRight: 'final',
            volta: null,
            section: null,
          },
        ],
      },
      parts: [
        {
          id: 'pipa',
          name: '琵琶',
          octaveBase: 'C4',
          octaveShift: 0,
          jianpuKey: [{ from: 1, mode: 'follow' }],
          measures: [
            {
              no: 1,
              multiRest: null,
              voices: [
                {
                  events: [
                    {
                      type: 'note',
                      pitches: [{ step: 'E', octave: 5, alter: 0 }],
                      duration: '4',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                    {
                      type: 'rest',
                      pitches: [],
                      duration: '2',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                    {
                      type: 'note',
                      pitches: [{ step: 'C', octave: 4, alter: 0 }],
                      duration: '8',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                    {
                      type: 'note',
                      pitches: [{ step: 'D', octave: 4, alter: 0 }],
                      duration: '8',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                  ],
                },
              ],
              dynamics: [],
              texts: [],
            },
            {
              no: 2,
              multiRest: null,
              voices: [
                {
                  events: [
                    {
                      type: 'note',
                      pitches: [{ step: 'G', octave: 4, alter: 0 }],
                      duration: '1',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                  ],
                },
              ],
              dynamics: [],
              texts: [],
            },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const pages = renderPartPagesSvg(project, 0);
    expect(pages).toHaveLength(1);
    const svg = pages[0]!;
    expect(svg).toContain('<svg');
    expect(svg).toContain('繁　花');
    expect(svg).toContain('琵琶簡譜');
    expect(svg).toContain('盧亮輝 編曲');
    expect(svg).toContain('1 = C');
    expect(svg).toContain('1 / 1');
    expect(svg).toContain('>3<');
    expect(svg).toContain('>0<');
    expect(svg).toContain('>1<');
    expect(svg).toContain('>5<');
  });

  it('renders dotted half rests as 3 zeros, octave-scoped naturals, and non-overlapping chord dots', () => {
    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '測試', composer: '', source: '', sourceApp: 'Encore' },
      global: {
        measures: [
          {
            no: 1,
            time: [3, 4],
            key: 0,
            tempo: null,
            barLeft: 'normal',
            barRight: 'normal',
            volta: null,
            section: null,
          },
          {
            no: 2,
            time: [3, 4],
            key: 0,
            tempo: null,
            barLeft: 'normal',
            barRight: 'final',
            volta: null,
            section: null,
          },
        ],
      },
      parts: [
        {
          id: 'p1',
          name: '主奏',
          octaveBase: 'C4',
          octaveShift: 0,
          jianpuKey: [{ from: 1, mode: 'follow' }],
          measures: [
            {
              no: 1,
              multiRest: null,
              voices: [
                {
                  events: [
                    {
                      type: 'rest',
                      pitches: [],
                      duration: '2',
                      dots: 1,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                  ],
                },
              ],
              dynamics: [],
              texts: [],
            },
            {
              no: 2,
              multiRest: null,
              voices: [
                {
                  events: [
                    {
                      type: 'note',
                      pitches: [{ step: 'F', octave: 5, alter: 1 }],
                      duration: '4',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                    {
                      type: 'note',
                      pitches: [{ step: 'F', octave: 4, alter: 0 }],
                      duration: '4',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                    {
                      type: 'chord',
                      pitches: [
                        { step: 'C', octave: 5, alter: 0 },
                        { step: 'E', octave: 5, alter: 0 },
                      ],
                      duration: '4',
                      dots: 0,
                      tuplet: null,
                      tieStart: false,
                      slurStart: [],
                      slurEnd: [],
                      articulations: [],
                      tremolo: 0,
                      techniques: [],
                      lyrics: [],
                      grace: false,
                    },
                  ],
                },
              ],
              dynamics: [],
              texts: [],
            },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const svg = renderPartPagesSvg(project, 0)[0]!;
    // 附點二分休止符應為 3 個 0
    expect(svg.match(/>0</g)).toHaveLength(3);
    // F#5 後跨八度的 F4 不得誤加 ♮
    expect(svg).not.toContain('>♮<');
    // 同八度 F#4 後接 F4 應標示 ♮
    project.parts[0]!.measures[1]!.voices[0]!.events[0]!.pitches[0]!.octave = 4;
    const svgSameOctave = renderPartPagesSvg(project, 0)[0]!;
    expect(svgSameOctave).toContain('>♮<');
    // 和弦下層音 C5 的高音點不可和上層音 E5 的數字位置重疊
    const chordNoteYs = [
      ...svgSameOctave.matchAll(/<text[^>]*y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>[13]<\/text>/g),
    ].map((m) => Number(m[1]));
    const dotCys = [...svgSameOctave.matchAll(/<circle[^>]*cy="([\d.]+)"[^>]*>/g)].map((m) => Number(m[1]));
    expect(chordNoteYs).toHaveLength(2);
    expect(dotCys).toHaveLength(2);
    const [lowerNoteY, upperNoteY] = [Math.max(...chordNoteYs), Math.min(...chordNoteYs)];
    const lowerHighDotY = Math.max(...dotCys);
    expect(lowerHighDotY).toBeLessThan(lowerNoteY);
    expect(lowerHighDotY - upperNoteY).toBeGreaterThan(4);
  });

  it('beams underlines together within the same beat but splits across beats', () => {
    const eighth = (step: 'C' | 'D' | 'E' | 'F') => ({
      type: 'note' as const,
      pitches: [{ step, octave: 4, alter: 0 }],
      duration: '8' as const,
      dots: 0,
      tuplet: null,
      tieStart: false,
      slurStart: [],
      slurEnd: [],
      articulations: [],
      tremolo: 0,
      techniques: [],
      lyrics: [],
      grace: false,
    });
    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '連線測試', composer: '', source: '', sourceApp: 'Encore' },
      global: {
        measures: [
          {
            no: 1,
            time: [2, 4],
            key: 0,
            tempo: null,
            barLeft: 'normal',
            barRight: 'final',
            volta: null,
            section: null,
          },
        ],
      },
      parts: [
        {
          id: 'p1',
          name: '主奏',
          octaveBase: 'C4',
          octaveShift: 0,
          jianpuKey: [{ from: 1, mode: 'follow' }],
          measures: [
            {
              no: 1,
              multiRest: null,
              voices: [{ events: [eighth('C'), eighth('D'), eighth('E'), eighth('F')] }],
              dynamics: [],
              texts: [],
            },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const svg = renderPartPagesSvg(project, 0)[0]!;
    // 第 1 層減時線（水平且 stroke-width="0.9"）：4 個八分音符分成 2 拍，應合併為 2 條橫線而非 4 條斷線
    const underlines = [
      ...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g),
    ].filter((m) => m[2] === m[4]);
    expect(underlines).toHaveLength(2);
    expect(Number(underlines[0]![3]) - Number(underlines[0]![1])).toBeGreaterThan(20);
    expect(Number(underlines[1]![3]) - Number(underlines[1]![1])).toBeGreaterThan(20);

    // 混合節奏：第 1 拍為「八分 + 兩十六分」→ 第 1 層貫穿 3 音，第 2 層僅連後兩音
    const sixteenth = (step: 'C' | 'D' | 'E' | 'F') => ({ ...eighth(step), duration: '16' as const });
    project.parts[0]!.measures[0]!.voices[0]!.events = [
      eighth('C'),
      sixteenth('D'),
      sixteenth('E'),
      eighth('F'),
      eighth('C'),
    ];
    const mixedSvg = renderPartPagesSvg(project, 0)[0]!;
    const mixedUnderlines = [
      ...mixedSvg.matchAll(
        /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g,
      ),
    ].filter((m) => m[2] === m[4]);
    // 應有 2 條第 1 層線（分別在 y1 與 y2）＋ 1 條第 2 層線（僅連兩個十六分）＝ 共 3 條
    expect(mixedUnderlines).toHaveLength(3);
  });

  it('supports fixed jianpuKey segments, octaveShift, full articulations, slurs, tuplets, sections, voltas, and multi-verse lyrics', () => {
    const note = (
      step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
      octave: number,
      alter: number,
      extra: Partial<JianpuProject['parts'][0]['measures'][0]['voices'][0]['events'][0]> = {},
    ) => ({
      type: 'note' as const,
      pitches: [{ step, octave, alter }],
      duration: '4' as const,
      dots: 0,
      tuplet: null,
      tieStart: false,
      slurStart: [],
      slurEnd: [],
      articulations: [],
      tremolo: 0,
      techniques: [],
      lyrics: [],
      grace: false,
      ...extra,
    });

    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '繁花', composer: '盧亮輝', source: '', sourceApp: 'Encore' },
      global: {
        measures: [
          {
            no: 1,
            time: [4, 4],
            key: 2, // 原譜 D 大調
            tempo: { beat: 'quarter', bpm: 120 },
            barLeft: 'repeatStart',
            barRight: 'double',
            volta: '1',
            section: '(一) 桃花開',
          },
          {
            no: 2,
            time: [4, 4],
            key: 2, // 仍在 D 大調，但第 2 小節設定簡譜固定 1=C
            tempo: null,
            barLeft: 'normal',
            barRight: 'repeatEnd',
            volta: '2',
            section: null,
          },
        ],
      },
      parts: [
        {
          id: 'bangdi',
          name: '梆笛',
          octaveBase: 'C5',
          octaveShift: 1,
          jianpuKey: [
            { from: 1, mode: 'follow' },
            { from: 2, mode: 'fixed', key: 0 },
          ],
          measures: [
            {
              no: 1,
              multiRest: null,
              voices: [
                {
                  events: [
                    note('D', 5, 0, {
                      articulations: ['staccato', 'accent', 'tenuto', 'fermata'],
                      tremolo: 3,
                      slurStart: ['s1'],
                      lyrics: [
                        { verse: 1, text: '一', syllabic: 'single' },
                        { verse: 2, text: 'twi', syllabic: 'begin' },
                      ],
                    }),
                    note('F', 5, 1, {
                      duration: '8',
                      tuplet: { actual: 3, normal: 2, id: 't1' },
                      lyrics: [{ verse: 2, text: 'n', syllabic: 'end' }],
                    }),
                    note('E', 5, 0, {
                      duration: '8',
                      tuplet: { actual: 3, normal: 2, id: 't1' },
                    }),
                    note('D', 5, 0, {
                      duration: '8',
                      tuplet: { actual: 3, normal: 2, id: 't1' },
                    }),
                  ],
                },
              ],
              dynamics: [{ at: 0, text: 'mf' }],
              texts: [{ at: 0, text: '漸慢', class: 'expression' }],
              sysBreak: false,
            },
            {
              no: 2,
              multiRest: null,
              voices: [
                {
                  events: [
                    note('F', 5, 1, { slurEnd: ['s1'], tieStart: true }), // 固定 1=C 下 F#5 應顯示為 ♯4
                    note('F', 5, 1), // tieStart 應自動畫弧線連至此音
                  ],
                },
              ],
              dynamics: [],
              texts: [],
              sysBreak: true, // 測試跨行圓滑線
            },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const part = project.parts[0]!;
    expect(resolveJianpuKey(part, 1, 2)).toBe(2);
    expect(resolveJianpuKey(part, 2, 2)).toBe(0);

    const svg = renderPartPagesSvg(project, 0)[0]!;
    // 段落標題、表情、力度、多段歌詞、跳房、三連音與演奏記號
    expect(svg).toContain('(一) 桃花開');
    expect(svg).toContain('漸慢');
    expect(svg).toContain('>mf<');
    expect(svg).toContain('>一<');
    expect(svg).toContain('>twi-<');
    expect(svg).toContain('>1.<');
    expect(svg).toContain('>2.<');
    expect(svg).toContain('>3<'); // 三連音數字
    expect(svg).toContain('<polygon'); // staccato 倒三角
    expect(svg).toContain('>&gt;<'); // accent
    // 第 2 小節切換為固定 1=C，應標示行內 ‖ 1 = C 與臨時升記號 ♯4
    expect(svg).toContain('‖ 1 = C');
    expect(svg).toContain('♯');
    // 跨行圓滑線 (2 段) + tieStart 連結線 (1 段) = 至少 3 條弧線（含 fermata 共 >= 4 個 <path>）
    expect((svg.match(/<path d="M [^"]+ Q /g) ?? []).length).toBeGreaterThanOrEqual(4);
    // 確認力度、表情文字與歌詞依序排列且不重疊
    const mfY = Number(/y="([\d.]+)"[^>]*>mf</.exec(svg)?.[1]);
    const exprY = Number(/y="([\d.]+)"[^>]*>漸慢</.exec(svg)?.[1]);
    const lyric1Y = Number(/y="([\d.]+)"[^>]*>一</.exec(svg)?.[1]);
    const lyric2Y = Number(/y="([\d.]+)"[^>]*>twi-</.exec(svg)?.[1]);
    expect(exprY - mfY).toBeGreaterThanOrEqual(10);
    expect(lyric1Y - exprY).toBeGreaterThanOrEqual(10);
    expect(lyric2Y - lyric1Y).toBeGreaterThanOrEqual(10);
    // 頁尾應含八度基準與移八度顯示說明，且不改動底層原譜音高
    expect(svg).toContain('C5');
    expect(svg).toContain('移八度顯示 +1');
    expect(part.measures[1]!.voices[0]!.events[0]!.pitches[0]).toEqual({ step: 'F', octave: 5, alter: 1 });

    // 切換調性模式回 follow 與移除分段時應回復原譜 D 大調，底層音高依舊不變
    removePartJianpuKeySegment(part, 2);
    expect(resolveJianpuKey(part, 2, 2)).toBe(2);
    setPartJianpuKeySegment(part, 2, 'follow');
    expect(resolveJianpuKey(part, 2, 2)).toBe(2);
    const svgFollow = renderPartPagesSvg(project, 0)[0]!;
    expect(svgFollow).not.toContain('m.2 起固定');
    expect(part.measures[1]!.voices[0]!.events[0]!.pitches[0]).toEqual({ step: 'F', octave: 5, alter: 1 });
  });

  it('renders mid-line repeatStart barlines and multiRest end ticks', () => {
    const note = (step: 'C' | 'D' | 'E') => ({
      type: 'note' as const,
      pitches: [{ step, octave: 4, alter: 0 }],
      duration: '1' as const,
      dots: 0,
      tuplet: null,
      tieStart: false,
      slurStart: [],
      slurEnd: [],
      articulations: [],
      tremolo: 0,
      techniques: [],
      lyrics: [],
      grace: false,
    });
    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '反覆測試', composer: '', source: '', sourceApp: 'Encore' },
      global: {
        measures: [
          { no: 1, time: [4, 4], key: 0, tempo: null, barLeft: 'normal', barRight: 'normal', volta: null, section: null },
          { no: 2, time: [4, 4], key: 0, tempo: null, barLeft: 'repeatStart', barRight: 'repeatEnd', volta: null, section: null },
          ...Array.from({ length: 15 }, (_, k) => ({
            no: 3 + k,
            time: [4, 4] as [number, number],
            key: 0,
            tempo: null,
            barLeft: 'normal' as const,
            barRight: (k === 14 ? 'final' : 'normal') as 'final' | 'normal',
            volta: null,
            section: null,
          })),
        ],
      },
      parts: [
        {
          id: 'p1',
          name: '梆笛',
          octaveBase: 'C4',
          octaveShift: 0,
          jianpuKey: [{ from: 1, mode: 'follow' }],
          measures: [
            { no: 1, multiRest: null, voices: [{ events: [note('C')] }], dynamics: [], texts: [] },
            { no: 2, multiRest: null, voices: [{ events: [note('D')] }], dynamics: [], texts: [] },
            { no: 3, multiRest: 15, voices: [{ events: [] }], dynamics: [], texts: [] },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const svg = renderPartPagesSvg(project, 0)[0]!;
    // 第 2 小節位於行中且為 repeatStart，加上第 2 小節 repeatEnd，合計應有 4 顆反覆圓點
    const repeatDots = svg.match(/<circle cx="[\d.]+" cy="[\d.]+" r="1\.1" fill="#111" \/>/g) ?? [];
    expect(repeatDots).toHaveLength(4);
    // 15 小節數小節休止應顯示數字 15 且帶橫槓
    expect(svg).toContain('>15<');
    expect(svg).toContain('<rect ');
  });

  it('renders trill ornaments, variable tremolo strokes, grace notes excluded from beats, and layered multi-voice staves', () => {
    const mk = (
      step: 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B',
      duration: '1' | '2' | '4' | '8' | '16',
      extra: Partial<JianpuProject['parts'][0]['measures'][0]['voices'][0]['events'][0]> = {},
    ) => ({
      type: 'note' as const,
      pitches: [{ step, octave: 4, alter: 0 }],
      duration,
      dots: 0,
      tuplet: null,
      tieStart: false,
      slurStart: [],
      slurEnd: [],
      articulations: [],
      ornaments: [],
      tremolo: 0,
      techniques: [],
      lyrics: [],
      grace: false,
      ...extra,
    });

    const m1Voice = [
      // 倚音 (degree 1) 不佔拍長，緊接 D4+E4 (degree 2,3 各 8 分音符) 應共用一條第 1 拍減時線
      mk('C', '16', { grace: true }),
      mk('D', '8', { ornaments: ['trill'] }),
      mk('E', '8', { tremolo: 2 }),
      mk('G', '2', { tremolo: 4 }),
      mk('F', '4'),
    ];
    expect(measureBeats(m1Voice)).toBe(4);

    const project: JianpuProject = {
      format: 'jianpu-project',
      version: 1,
      meta: { title: '進階記號', composer: '', source: '', sourceApp: 'Encore' },
      global: {
        measures: [
          { no: 1, time: [4, 4], key: 0, tempo: null, barLeft: 'normal', barRight: 'normal', volta: null, section: null },
          { no: 2, time: [4, 4], key: 0, tempo: null, barLeft: 'normal', barRight: 'final', volta: null, section: null },
        ],
      },
      parts: [
        {
          id: 'p1',
          name: '梆笛',
          octaveBase: 'C4',
          octaveShift: 0,
          jianpuKey: [{ from: 1, mode: 'follow' }],
          measures: [
            { no: 1, multiRest: null, voices: [{ events: m1Voice }], dynamics: [], texts: [] },
            {
              no: 2,
              multiRest: null,
              voices: [
                { events: [mk('E', '2'), mk('D', '2')] },
                { events: [mk('C', '1', { pitches: [{ step: 'C', octave: 3, alter: 0 }] })] },
              ],
              dynamics: [],
              texts: [],
            },
          ],
        },
      ],
      texts: [],
      styles: {},
      layout: { paper: 'A4', orientation: 'portrait', lineBreakMode: 'source' },
    };

    const svg = renderPartPagesSvg(project, 0)[0]!;
    // 1. 顫音 tr 標記
    expect(svg).toContain('>tr</text>');
    // 2. 震音斜線（y1 !== y2 傾斜線段，區別於水平減時線）：2 條 + 4 條 = 6 條
    const slantedTrems = [
      ...svg.matchAll(
        /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" stroke="#111" stroke-width="0\.9" \/>/g,
      ),
    ].filter((m) => m[2] !== m[4]);
    expect(slantedTrems).toHaveLength(6);
    // 3. 倚音用小字號於主音左上方，且 D4+E4 共用單一條 1 拍減時線
    expect(svg).toMatch(/font-size="8\.5"[^>]*>1<\/text>/);
    const dMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>2<\/text>/.exec(svg);
    const eMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*>3<\/text>/.exec(svg);
    const graceMatch = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="8\.5"[^>]*>1<\/text>/.exec(svg);
    expect(dMatch && eMatch && graceMatch).toBeTruthy();
    expect(Number(graceMatch![1])).toBeLessThan(Number(dMatch![1]));
    expect(Number(graceMatch![2])).toBeLessThan(Number(dMatch![2]));
    const underlineSegs = [
      ...svg.matchAll(
        /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="\2" stroke="#111" stroke-width="0\.9" \/>/g,
      ),
    ];
    expect(
      underlineSegs.some((m) => Number(m[1]) < Number(dMatch![1]) && Number(m[3]) > Number(eMatch![1])),
    ).toBe(true);
    // 4. 雙聲部分層：第 2 小節 voice 0 (degree 3) 與 voice 1 (degree 1，y 不同層級且位於下方)
    const m2Top = /<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>3<\/text>/.exec(svg);
    const lowMatches = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="12\.5"[^>]*>1<\/text>/g)];
    expect(m2Top && lowMatches.length >= 1).toBe(true);
    expect(Number(lowMatches[0]![2])).toBeGreaterThan(Number(m2Top![2]) + 14);
  });
});
