export type NoteType = 'kick' | 'bass' | 'snare' | 'hihat' | 'melody';

export type SectionType = 'intro' | 'verse' | 'buildup' | 'drop' | 'outro';

export type GameMode = 'play' | 'auto';

export type GamePhase = 'title' | 'analyzing' | 'playing' | 'paused' | 'results';

export type AspectMode = '9:16' | 'wide';

export type Judgement = 'PERFECT' | 'GREAT' | 'GOOD' | 'MISS';

export interface BeatNote {
  id: number;
  time: number; // Exact arrival time at hit zone in seconds
  lane: 0 | 1 | 2;
  type: NoteType;
  duration: number; // > 0 for sustain / 808 holds
  intensity: number; // 0.35 - 1.0
  isDrop: boolean;
  hit: boolean;
  missed: boolean;
  holding: boolean;
  holdCompleted: boolean;
}

export interface AudioSection {
  start: number;
  end: number;
  type: SectionType;
  energy: number;
}

export interface AudioEnvelopeFrame {
  time: number;
  kick: number;
  bass: number;
  snare: number;
  hihat: number;
  melody: number;
  rms: number;
}

export interface AudioAnalysis {
  trackName: string;
  duration: number;
  bpm: number;
  beatOffset: number;
  beats: number[];
  notes: BeatNote[];
  sections: AudioSection[];
  envelope: AudioEnvelopeFrame[];
  envelopeStep: number;
  isDemo: boolean;
}

export interface GameStats {
  score: number;
  bestScore: number;
  isNewBest: boolean;
  combo: number;
  maxCombo: number;
  multiplier: number;
  multiplierProgress: number; // 0..10 toward next multiplier step
  perfect: number;
  great: number;
  good: number;
  miss: number;
  totalNotes: number;
  accuracy: number;
  rank: 'S+' | 'S' | 'A' | 'B' | 'C';
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  aspectMode: AspectMode;
  trackKey: string;
  trackName: string;
  isDemo: boolean;
  bpm: number;
  currentTime: number;
  duration: number;
  section: SectionType;
  sections: AudioSection[];
  loopSectionIndex: number | null;
  isPracticeRun: boolean;
  score: number;
  bestScore: number;
  combo: number;
  multiplier: number;
  multiplierProgress: number;
  accuracy: number;
  liveRank: 'S+' | 'S' | 'A' | 'B' | 'C';
  perfectCount: number;
  greatCount: number;
  goodCount: number;
  missCount: number;
  lastJudgement: {
    text: Judgement;
    lane: number;
    seq: number;
    color: string;
    deltaMs: number;
  } | null;
  muted: boolean;
  recording: boolean;
  recordedUrl: string | null;
  analyzeProgress: number;
  analyzeLabel: string;
  stats: GameStats | null;
  dropActive: boolean;
  errorMessage: string | null;
  playerName: string;
}

export interface LaneTheme {
  lane: 0 | 1 | 2;
  hex: string;
  color: number;
  keyLabel: string;
  shapeLabel: string;
  codes: string[];
}

export const LANE_COUNT = 3;

export const LANE_THEMES: readonly LaneTheme[] = [
  {
    lane: 0,
    hex: '#A855F7',
    color: 0xa855f7,
    keyLabel: 'A',
    shapeLabel: 'CHEVRON',
    codes: ['KeyA', 'ArrowLeft', 'KeyJ'],
  },
  {
    lane: 1,
    hex: '#00D4FF',
    color: 0x00d4ff,
    keyLabel: 'S',
    shapeLabel: 'DIAMOND',
    codes: ['KeyS', 'ArrowDown', 'KeyK'],
  },
  {
    lane: 2,
    hex: '#FF2BD6',
    color: 0xff2bd6,
    keyLabel: 'D',
    shapeLabel: 'HEX',
    codes: ['KeyD', 'ArrowRight', 'KeyL'],
  },
] as const;

export const JUDGEMENT_COLORS: Record<Judgement, string> = {
  PERFECT: '#00D4FF',
  GREAT: '#FF4CE0',
  GOOD: '#C084FC',
  MISS: '#FF4B6E',
};

export const TIMING_WINDOWS = {
  PERFECT: 0.068,
  GREAT: 0.125,
  GOOD: 0.185,
  MISS: 0.22,
} as const;
