export type PitchStep = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export type DurationValue = '1' | '2' | '4' | '8' | '16' | '32' | '64';
export type BarLineLeft = 'normal' | 'repeatStart';
export type BarLineRight = 'normal' | 'double' | 'repeatEnd' | 'final';

export interface CanonicalPitch {
  step: PitchStep;
  octave: number;
  alter: number;
}

export interface LyricEntry {
  verse: number;
  text: string;
  syllabic: 'single' | 'begin' | 'middle' | 'end';
  extend?: boolean;
}

export interface NoteEvent {
  type: 'note' | 'rest' | 'chord';
  pitches: CanonicalPitch[];
  duration: DurationValue;
  dots: number;
  tuplet: { actual: number; normal: number; id: string } | null;
  tieStart: boolean;
  slurStart: string[];
  slurEnd: string[];
  articulations: string[];
  ornaments?: string[];
  tremolo: number;
  techniques: string[];
  lyrics: LyricEntry[];
  grace: boolean;
}

export interface GlobalMeasure {
  no: number;
  time: [number, number];
  key: number;
  tempo: { beat: string; bpm: number } | null;
  barLeft: BarLineLeft;
  barRight: BarLineRight;
  volta: string | null;
  section: string | null;
}

export interface JianpuKeySegment {
  from: number;
  mode: 'follow' | 'fixed';
  key?: number;
}

export interface PartMeasure {
  no: number;
  multiRest: number | null;
  voices: Array<{ events: NoteEvent[] }>;
  dynamics: Array<{ at: number; text: string }>;
  texts: Array<{ at: number; text: string; class?: string }>;
  sysBreak?: boolean;
}

export interface Part {
  id: string;
  name: string;
  octaveBase: string;
  octaveShift: number;
  jianpuKey: JianpuKeySegment[];
  measures: PartMeasure[];
}

export interface JianpuProject {
  format: 'jianpu-project';
  version: 1;
  meta: {
    title: string;
    composer: string;
    source: string;
    sourceApp: string;
  };
  global: {
    measures: GlobalMeasure[];
  };
  parts: Part[];
  texts: unknown[];
  styles: Record<string, number>;
  layout: {
    paper: string;
    orientation: string;
    lineBreakMode: string;
  };
}
