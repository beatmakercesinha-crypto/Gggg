import {
  ChevronDown,
  ChevronUp,
  CircleDot,
  Disc3,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Trophy,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ChangeEvent, DragEvent, PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from 'react';
import { BeatzoneLogo } from './components/BeatzoneLogo';
import { LibraryModal } from './components/LibraryModal';
import { MultiplierArc } from './components/MultiplierArc';
import { ResultsOverlay } from './components/ResultsOverlay';
import { BeatzoneEngine } from './game/engine';
import { getLocalPlayerName } from './game/localLibrary';
import { GameMode, HudSnapshot, LANE_THEMES, SectionType } from './game/types';

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const SECTION_COLORS: Record<SectionType, string> = {
  intro: '#6366f1',
  verse: '#00D4FF',
  buildup: '#A855F7',
  drop: '#FF2BD6',
  outro: '#4c1d95',
};

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  mode: 'auto',
  aspectMode: '9:16',
  trackKey: '',
  trackName: 'NEON PULSE (DEMO — 128 BPM)',
  isDemo: true,
  bpm: 128,
  currentTime: 0,
  duration: 0,
  section: 'verse',
  sections: [],
  loopSectionIndex: null,
  isPracticeRun: false,
  score: 0,
  bestScore: 0,
  combo: 0,
  multiplier: 1,
  multiplierProgress: 0,
  accuracy: 100,
  liveRank: 'S+',
  perfectCount: 0,
  greatCount: 0,
  goodCount: 0,
  missCount: 0,
  lastJudgement: null,
  muted: false,
  recording: false,
  recordedUrl: null,
  analyzeProgress: 0,
  analyzeLabel: '',
  stats: null,
  dropActive: false,
  errorMessage: null,
  playerName: getLocalPlayerName(),
};

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<BeatzoneEngine | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scrubBarRef = useRef<HTMLDivElement | null>(null);

  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [dockOpen, setDockOpen] = useState(true);
  const [dragActive, setDragActive] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState<{ open: boolean; tab: 'songs' | 'leaderboard' }>({
    open: false,
    tab: 'songs',
  });

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;
    const engine = new BeatzoneEngine(mount, (snap) => {
      setHud(snap);
    });
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const openFilePicker = () => {
    fileInputRef.current?.click();
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setLibraryOpen({ open: false, tab: 'songs' });
      void engineRef.current?.loadAudioFile(file, true);
    }
    e.target.value = '';
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      setLibraryOpen({ open: false, tab: 'songs' });
      void engineRef.current?.loadAudioFile(file, true);
    }
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
  };

  // Interactive draggable timeline scrubbing
  const seekFromClientX = (clientX: number) => {
    const bar = scrubBarRef.current;
    if (!bar || hud.duration <= 0) return;
    const rect = bar.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    engineRef.current?.seekTo(ratio * hud.duration);
  };

  const onScrubPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrubbing(true);
    seekFromClientX(e.clientX);
  };

  const onScrubPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.preventDefault();
    seekFromClientX(e.clientX);
  };

  const onScrubPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubbing) return;
    e.currentTarget.releasePointerCapture(e.pointerId);
    setScrubbing(false);
  };

  const isWide = hud.aspectMode === 'wide';
  const progressPct = hud.duration > 0 ? Math.min(100, (hud.currentTime / hud.duration) * 100) : 0;

  const sectionBadgeStyle =
    hud.section === 'drop'
      ? 'bg-fuchsia-500/30 text-fuchsia-100 border-fuchsia-400/75'
      : hud.section === 'buildup'
        ? 'bg-purple-500/28 text-purple-100 border-purple-400/65'
        : 'bg-sky-500/20 text-sky-100 border-sky-400/50';

  const rankBadgeColor =
    hud.liveRank === 'S+'
      ? '#00D4FF'
      : hud.liveRank === 'S'
        ? '#FF2BD6'
        : hud.liveRank === 'A'
          ? '#A855F7'
          : '#C4B5FD';

  const handlePlaySavedSong = (trackKey: string, mode: GameMode) => {
    setLibraryOpen({ open: false, tab: 'songs' });
    void engineRef.current?.loadSavedSong(trackKey, mode);
  };

  return (
    <div
      className="relative w-full h-full flex items-center justify-center bg-[#04020b] overflow-hidden"
      onDrop={handleDrop}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
    >
      {/* Hidden audio file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.webm"
        className="hidden"
        onChange={handleFileChange}
      />

      {/* Dark cyberpunk ambient glow behind 9:16 vertical stage on wide monitors */}
      {!isWide && (
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            background: hud.dropActive
              ? 'radial-gradient(circle at 50% 42%, rgba(255,43,214,0.24) 0%, rgba(168,85,247,0.16) 34%, rgba(0,212,255,0.08) 54%, rgba(4,2,11,1) 76%)'
              : 'radial-gradient(circle at 50% 42%, rgba(168,85,247,0.15) 0%, rgba(0,212,255,0.08) 38%, rgba(4,2,11,1) 74%)',
            transition: 'background 350ms ease',
          }}
        />
      )}

      {/* Main 3D Stage Container — Vertical 9:16 default, edge-to-edge on mobile, toggleable to Wide */}
      <div
        className={`relative overflow-hidden ${
          isWide
            ? 'w-full h-full'
            : 'h-full w-full sm:w-auto sm:aspect-[9/16] sm:max-w-[100vw] sm:shadow-[0_0_70px_rgba(168,85,247,0.24)] sm:border-x sm:border-purple-400/25'
        }`}
      >
        {/* Isolated WebGL Canvas Mount — React state updates NEVER tear down Three.js */}
        <div ref={canvasMountRef} className="absolute inset-0 w-full h-full" />

        {/* Interactive 3-Lane Touch/Click Pads during Play Mode */}
        {hud.phase === 'playing' && hud.mode === 'play' && (
          <div className="absolute inset-x-0 bottom-0 h-[42%] z-10 flex">
            {LANE_THEMES.map((lane) => (
              <button
                key={lane.lane}
                type="button"
                aria-label={`Lane ${lane.keyLabel} (${lane.shapeLabel})`}
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  engineRef.current?.triggerLaneDown(lane.lane);
                }}
                onPointerUp={() => engineRef.current?.triggerLaneUp(lane.lane)}
                onPointerCancel={() => engineRef.current?.triggerLaneUp(lane.lane)}
                className="flex-1 h-full bg-transparent cursor-pointer focus:outline-none"
              />
            ))}
          </div>
        )}

        {/* Drag-and-Drop Audio File Overlay */}
        {dragActive && (
          <div className="absolute inset-0 z-50 flex items-center justify-center bg-[rgba(8,4,26,0.84)] border-2 border-dashed border-fuchsia-400">
            <div className="text-center px-6">
              <Upload className="w-10 h-10 text-sky-300 mx-auto mb-2" />
              <div className="font-display text-lg font-bold tracking-[0.16em] text-white">
                DROP AUDIO FILE
              </div>
              <div className="text-xs font-hud tracking-widest text-purple-200/85 mt-1">
                MP3 · WAV · M4A · OGG · FLAC
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            PLAYING / PAUSED PROFESSIONAL GAMING HUD OVERLAY
            Zero backdrop-filter, interactive scrub bar + section loop chips
        ============================================================ */}
        {(hud.phase === 'playing' || hud.phase === 'paused') && (
          <div className="absolute inset-0 z-20 pointer-events-none flex flex-col justify-between">
            {/* Top Interactive Scrub Timeline + Section Loop Practice Chips */}
            <div className="px-3.5 pt-3">
              {/* Interactive Draggable Timeline Scrub Bar */}
              <div
                ref={scrubBarRef}
                onPointerDown={onScrubPointerDown}
                onPointerMove={onScrubPointerMove}
                onPointerUp={onScrubPointerUp}
                onPointerCancel={onScrubPointerUp}
                className="pointer-events-auto relative w-full h-3.5 flex items-center cursor-pointer group"
                title="Drag to seek timeline"
              >
                <div className="relative w-full h-2 rounded-full bg-white/14 overflow-hidden">
                  {/* Section color segments along timeline */}
                  {hud.duration > 0 &&
                    hud.sections.map((sec, idx) => {
                      const left = (sec.start / hud.duration) * 100;
                      const width = Math.max(1, ((sec.end - sec.start) / hud.duration) * 100);
                      const isLooped = hud.loopSectionIndex === idx;
                      return (
                        <div
                          key={`${sec.type}_${idx}`}
                          style={{
                            position: 'absolute',
                            top: 0,
                            bottom: 0,
                            left: `${left}%`,
                            width: `${width}%`,
                            backgroundColor: SECTION_COLORS[sec.type],
                            opacity: isLooped ? 0.65 : 0.25,
                            borderRight: '1px solid rgba(5,3,15,0.7)',
                          }}
                        />
                      );
                    })}

                  {/* Active playback fill */}
                  <div
                    className="relative h-full rounded-full"
                    style={{
                      width: `${progressPct}%`,
                      background: hud.dropActive
                        ? 'linear-gradient(90deg, #A855F7, #00D4FF, #FF2BD6)'
                        : 'linear-gradient(90deg, #A855F7, #00D4FF)',
                    }}
                  />
                </div>

                {/* Crisp circular scrub handle */}
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3.5 h-3.5 rounded-full bg-white border-2 border-[#00D4FF] shadow-[0_0_10px_rgba(0,212,255,0.9)] transition-transform group-hover:scale-115"
                  style={{ left: `${progressPct}%` }}
                />
              </div>

              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] font-display tracking-[0.14em]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="px-2 py-0.5 rounded bg-[rgba(8,5,24,0.78)] border border-purple-400/40 text-purple-100 tabular-nums shrink-0">
                    {hud.bpm} BPM
                  </span>
                  <span className={`px-2 py-0.5 rounded border uppercase shrink-0 ${sectionBadgeStyle}`}>
                    {hud.section}
                  </span>
                  {hud.isPracticeRun && hud.mode === 'play' && (
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-400/50 text-amber-200 text-[9px] shrink-0">
                      PRAC
                    </span>
                  )}
                </div>

                <div className="px-2 py-0.5 rounded bg-[rgba(8,5,24,0.78)] border border-white/15 text-white tabular-nums shrink-0">
                  {formatTime(hud.currentTime)} / {formatTime(hud.duration)}
                </div>
              </div>

              {/* One-Click Section Loop Practice Chips */}
              {hud.sections.length > 0 && (
                <div className="pointer-events-auto mt-1.5 flex items-center gap-1 overflow-x-auto pb-0.5 no-scrollbar">
                  <Repeat
                    className={`w-3 h-3 shrink-0 mr-0.5 ${
                      hud.loopSectionIndex !== null ? 'text-fuchsia-300' : 'text-white/45'
                    }`}
                  />
                  {hud.sections.slice(0, 7).map((sec, idx) => {
                    const active = hud.loopSectionIndex === idx;
                    return (
                      <button
                        key={`loop_${idx}`}
                        type="button"
                        onClick={() => engineRef.current?.setLoopSection(idx)}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-display font-bold tracking-wider uppercase shrink-0 border transition cursor-pointer ${
                          active
                            ? 'bg-fuchsia-500 text-white border-fuchsia-300 shadow-[0_0_10px_rgba(255,43,214,0.65)]'
                            : 'bg-[rgba(8,5,24,0.72)] text-white/75 border-white/15 hover:border-sky-400/60 hover:text-white'
                        }`}
                      >
                        {sec.type}
                      </button>
                    );
                  })}
                  {hud.loopSectionIndex !== null && (
                    <button
                      type="button"
                      onClick={() => engineRef.current?.setLoopSection(null)}
                      className="px-1.5 py-0.5 rounded text-[9px] font-display font-bold tracking-wider uppercase shrink-0 border border-white/25 bg-white/10 text-white hover:bg-white/20 cursor-pointer"
                    >
                      OFF
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Mid Flanks: Score/Accuracy (Left) & Curved Multiplier Arc (Right) */}
            <div className="flex-1 relative flex items-start justify-between px-3 pt-6 sm:pt-10">
              {/* Left Flank: Score, Best, Live Accuracy & Rank */}
              <div className="w-[134px] flex flex-col gap-1.5">
                <div className="px-2.5 py-2 rounded-lg bg-[rgba(8,5,24,0.74)] border border-purple-400/35">
                  <div className="font-display text-2xl sm:text-[26px] font-black text-white leading-none tabular-nums">
                    {hud.score.toLocaleString()}
                  </div>
                  <div className="font-display text-[9px] tracking-[0.2em] text-sky-300/90 mt-1">
                    YOUR SCORE
                  </div>
                  <div className="mt-1.5 pt-1 border-t border-white/10 text-[10px] font-hud font-bold tracking-wider text-fuchsia-200/90 tabular-nums">
                    {hud.bestScore.toLocaleString()} BEST
                  </div>
                </div>

                {/* Real-time Accuracy & Rank */}
                <div className="px-2.5 py-1.5 rounded-lg bg-[rgba(8,5,24,0.74)] border border-white/15 flex items-center justify-between gap-2">
                  <div>
                    <div className="text-[9px] font-display tracking-[0.18em] text-white/65">ACC</div>
                    <div className="font-display text-sm font-extrabold text-white tabular-nums leading-tight">
                      {hud.accuracy.toFixed(1)}%
                    </div>
                  </div>
                  <div
                    className="w-8 h-8 rounded-md flex items-center justify-center font-display text-xs font-black border"
                    style={{
                      color: rankBadgeColor,
                      borderColor: rankBadgeColor,
                      backgroundColor: 'rgba(12, 8, 30, 0.92)',
                    }}
                  >
                    {hud.liveRank}
                  </div>
                </div>

                {/* Live Judgement Breakdown Tally */}
                <div className="grid grid-cols-4 gap-1 px-1.5 py-1 rounded-md bg-[rgba(8,5,24,0.7)] border border-white/10 text-center">
                  <div>
                    <div className="text-[8px] font-display text-sky-300">P</div>
                    <div className="text-[11px] font-hud font-bold text-white tabular-nums leading-none">
                      {hud.perfectCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] font-display text-fuchsia-300">G</div>
                    <div className="text-[11px] font-hud font-bold text-white tabular-nums leading-none">
                      {hud.greatCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] font-display text-purple-300">OK</div>
                    <div className="text-[11px] font-hud font-bold text-white tabular-nums leading-none">
                      {hud.goodCount}
                    </div>
                  </div>
                  <div>
                    <div className="text-[8px] font-display text-rose-300">M</div>
                    <div className="text-[11px] font-hud font-bold text-white tabular-nums leading-none">
                      {hud.missCount}
                    </div>
                  </div>
                </div>
              </div>

              {/* Right Flank: Curved Neon Multiplier Arc & Combo */}
              <div className="-mt-4">
                <MultiplierArc
                  multiplier={hud.multiplier}
                  progress={hud.multiplierProgress}
                  combo={hud.combo}
                  dropActive={hud.dropActive}
                />
              </div>

              {/* Real-Time Hit Judgement Callout floating cleanly above foreground Hit Line */}
              {hud.lastJudgement && (
                <div
                  key={hud.lastJudgement.seq}
                  className="absolute left-1/2 bottom-[36%] animate-judgement-pop text-center"
                >
                  <div
                    className="font-display text-xl sm:text-2xl font-black tracking-[0.16em]"
                    style={{
                      color: hud.lastJudgement.color,
                      textShadow: `0 0 18px ${hud.lastJudgement.color}CC, 0 2px 6px rgba(0,0,0,0.9)`,
                    }}
                  >
                    {hud.lastJudgement.text}
                  </div>
                  {hud.mode === 'play' && hud.lastJudgement.text !== 'MISS' && (
                    <div className="text-[10px] font-display tracking-[0.16em] text-white/85 tabular-nums mt-0.5">
                      {Math.abs(hud.lastJudgement.deltaMs) <= 18
                        ? 'EXACT'
                        : `${hud.lastJudgement.deltaMs > 0 ? '+' : ''}${hud.lastJudgement.deltaMs}ms`}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="h-16" />
          </div>
        )}

        {/* ============================================================
            TITLE SCREEN — Calm Atmospheric Overlay over Live 3D World
        ============================================================ */}
        {hud.phase === 'title' && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-between py-9 px-6 bg-gradient-to-b from-[rgba(5,3,15,0.68)] via-[rgba(5,3,15,0.12)] to-[rgba(5,3,15,0.74)]">
            <div className="w-full flex flex-col items-center text-center mt-4">
              <BeatzoneLogo />
              <div className="mt-2 px-3 py-1 rounded-full border border-purple-400/40 bg-[rgba(10,6,28,0.78)] text-[11px] font-display tracking-[0.18em] text-sky-200 truncate max-w-[92%]">
                {hud.trackName}
              </div>
            </div>

            <div className="w-full max-w-[310px] flex flex-col items-center gap-2.5 mb-2">
              {hud.errorMessage && (
                <div className="w-full px-3 py-2 rounded-lg bg-rose-950/90 border border-rose-400/50 text-rose-100 text-xs font-hud font-semibold text-center">
                  {hud.errorMessage}
                </div>
              )}

              {/* Mode Switcher: Auto Video vs Interactive Play */}
              <div className="w-full grid grid-cols-2 p-1 rounded-xl bg-[rgba(10,6,28,0.88)] border border-white/15">
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('auto')}
                  className={`py-2 rounded-lg font-display text-[11px] font-bold tracking-[0.14em] transition cursor-pointer ${
                    hud.mode === 'auto'
                      ? 'bg-sky-400 text-[#05030d]'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  AUTO VIDEO
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.setMode('play')}
                  className={`py-2 rounded-lg font-display text-[11px] font-bold tracking-[0.14em] transition cursor-pointer ${
                    hud.mode === 'play'
                      ? 'bg-fuchsia-500 text-white'
                      : 'text-white/75 hover:text-white'
                  }`}
                >
                  PLAY MODE
                </button>
              </div>

              {/* Primary Start CTA */}
              <button
                type="button"
                onClick={() => void engineRef.current?.startOrLoadDemo()}
                className="w-full py-3.5 rounded-xl font-display text-sm font-black tracking-[0.22em] text-[#05030d] bg-gradient-to-r from-[#A855F7] via-[#00D4FF] to-[#FF2BD6] shadow-[0_0_28px_rgba(0,212,255,0.45)] hover:brightness-110 active:scale-[0.98] transition cursor-pointer flex items-center justify-center gap-2"
              >
                <Play className="w-4 h-4 fill-current" />
                {hud.isDemo ? 'START DEMO' : 'PLAY TRACK'}
              </button>

              {/* Upload + Library & Ranks Row */}
              <div className="w-full flex gap-2">
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="flex-1 py-2.5 rounded-xl font-display text-[10px] font-bold tracking-[0.14em] text-sky-100 border border-sky-400/45 bg-[rgba(10,6,28,0.84)] hover:bg-[rgba(0,212,255,0.16)] transition cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  UPLOAD
                </button>
                <button
                  type="button"
                  onClick={() => setLibraryOpen({ open: true, tab: 'songs' })}
                  className="flex-1 py-2.5 rounded-xl font-display text-[10px] font-bold tracking-[0.14em] text-purple-100 border border-purple-400/45 bg-[rgba(10,6,28,0.84)] hover:bg-[rgba(168,85,247,0.2)] transition cursor-pointer flex items-center justify-center gap-1.5"
                >
                  <Disc3 className="w-3.5 h-3.5" />
                  LIBRARY
                </button>
                <button
                  type="button"
                  title="Local Play Mode Leaderboards"
                  onClick={() => setLibraryOpen({ open: true, tab: 'leaderboard' })}
                  className="px-3 py-2.5 rounded-xl font-display text-[10px] font-bold tracking-[0.14em] text-fuchsia-100 border border-fuchsia-400/45 bg-[rgba(10,6,28,0.84)] hover:bg-[rgba(255,43,214,0.2)] transition cursor-pointer flex items-center justify-center"
                >
                  <Trophy className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Single Flat Control Hint Line */}
              <p className="text-[11px] font-hud font-semibold tracking-[0.12em] text-white/65 text-center mt-0.5">
                A S D · Arrows · Tap Lanes · Space Pause
              </p>
            </div>
          </div>
        )}

        {/* ============================================================
            AUDIO ANALYSIS PROGRESS OVERLAY
        ============================================================ */}
        {hud.phase === 'analyzing' && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(5,3,15,0.86)] px-6">
            <div className="w-full max-w-[320px] p-6 rounded-2xl border border-purple-400/40 bg-[rgba(10,6,28,0.94)] text-center">
              <div className="font-display text-sm font-black tracking-[0.2em] text-sky-300">
                ANALYZING AUDIO
              </div>
              <div className="mt-2 text-xs font-hud font-semibold tracking-wider text-white/80">
                {hud.analyzeLabel}
              </div>
              <div className="mt-4 h-2.5 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(4, Math.round(hud.analyzeProgress * 100))}%`,
                    background: 'linear-gradient(90deg, #A855F7, #00D4FF, #FF2BD6)',
                    transition: 'width 120ms linear',
                  }}
                />
              </div>
              <div className="mt-2 font-display text-xs text-white tabular-nums">
                {Math.round(hud.analyzeProgress * 100)}%
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            PAUSE MODAL
        ============================================================ */}
        {hud.phase === 'paused' && (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-[rgba(5,3,15,0.78)] px-6">
            <div className="w-full max-w-[290px] p-6 rounded-2xl border border-purple-400/45 bg-[rgba(10,6,28,0.95)] text-center">
              <h2 className="font-display text-2xl font-black tracking-[0.2em] text-white">
                PAUSED
              </h2>
              <p className="mt-1 text-xs font-hud font-semibold text-sky-200/80 truncate">
                {hud.trackName}
              </p>
              <div className="mt-5 flex flex-col gap-2.5">
                <button
                  type="button"
                  onClick={() => engineRef.current?.resume()}
                  className="w-full py-2.5 rounded-xl font-display text-xs font-black tracking-[0.2em] text-[#05030d] bg-sky-400 hover:brightness-110 transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <Play className="w-4 h-4 fill-current" />
                  RESUME
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.restart()}
                  className="w-full py-2 rounded-xl font-display text-xs font-bold tracking-[0.16em] text-white border border-white/20 bg-white/8 hover:bg-white/15 transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  RESTART
                </button>
                <button
                  type="button"
                  onClick={() => setLibraryOpen({ open: true, tab: 'songs' })}
                  className="w-full py-2 rounded-xl font-display text-xs font-bold tracking-[0.16em] text-purple-100 border border-purple-400/40 bg-purple-500/15 hover:bg-purple-500/25 transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <Disc3 className="w-3.5 h-3.5" />
                  LIBRARY &amp; RANKS
                </button>
                <button
                  type="button"
                  onClick={openFilePicker}
                  className="w-full py-2 rounded-xl font-display text-xs font-bold tracking-[0.16em] text-sky-200 border border-sky-400/35 bg-sky-500/12 hover:bg-sky-500/20 transition cursor-pointer flex items-center justify-center gap-2"
                >
                  <Upload className="w-3.5 h-3.5" />
                  UPLOAD AUDIO
                </button>
                <button
                  type="button"
                  onClick={() => engineRef.current?.goToTitle()}
                  className="w-full py-2 rounded-xl font-hud font-bold text-xs tracking-[0.16em] uppercase text-white/75 hover:text-white transition cursor-pointer"
                >
                  Back to Title
                </button>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================
            VICTORY / RESULTS OVERLAY
        ============================================================ */}
        {hud.phase === 'results' && hud.stats && (
          <ResultsOverlay
            stats={hud.stats}
            trackName={hud.trackName}
            isAutoMode={hud.mode === 'auto'}
            recordedUrl={hud.recordedUrl}
            onReplay={() => engineRef.current?.restart()}
            onUpload={openFilePicker}
            onTitle={() => engineRef.current?.goToTitle()}
          />
        )}

        {/* ============================================================
            SAVED SONG LIBRARY & LOCAL LEADERBOARDS MODAL
        ============================================================ */}
        {libraryOpen.open && (
          <LibraryModal
            initialTab={libraryOpen.tab}
            activeTrackKey={hud.trackKey}
            activeTrackName={hud.trackName}
            playerName={hud.playerName}
            onChangePlayerName={(name) => engineRef.current?.setPlayerName(name)}
            onPlaySong={handlePlaySavedSong}
            onDeleteSong={async (key) => {
              await engineRef.current?.deleteSavedSong(key);
            }}
            onUploadNew={openFilePicker}
            onClose={() => setLibraryOpen({ open: false, tab: 'songs' })}
          />
        )}

        {/* ============================================================
            COLLAPSIBLE BOTTOM CONTROL DOCK (Zero side-panel clutter)
        ============================================================ */}
        {(hud.phase === 'playing' || hud.phase === 'paused') && (
          <div
            className="absolute bottom-0 left-1/2 z-30 flex flex-col items-center transition-transform duration-200 ease-out"
            style={{
              transform: dockOpen ? 'translate(-50%, 0)' : 'translate(-50%, calc(100% - 26px))',
              maxWidth: '96%',
            }}
          >
            <button
              type="button"
              onClick={() => setDockOpen((o) => !o)}
              className="px-3 py-1 rounded-t-lg bg-[rgba(10,6,28,0.9)] border-x border-t border-white/15 text-[10px] font-display tracking-[0.16em] text-sky-200/90 hover:text-white flex items-center gap-1 cursor-pointer"
            >
              {dockOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
              {dockOpen ? 'HIDE' : 'CONTROLS'}
            </button>

            <div className="mb-2 px-1.5 py-1.5 rounded-xl bg-[rgba(10,6,28,0.92)] border border-white/15 flex items-center gap-0.5 shadow-[0_8px_24px_rgba(0,0,0,0.65)]">
              <button
                type="button"
                title="Saved Songs & Ranks"
                onClick={() => setLibraryOpen({ open: true, tab: 'songs' })}
                className="p-2 rounded-lg text-purple-200 hover:bg-white/10 transition cursor-pointer"
              >
                <Disc3 className="w-4 h-4" />
              </button>

              <button
                type="button"
                title="Upload Audio"
                onClick={openFilePicker}
                className="p-2 rounded-lg text-sky-200 hover:bg-white/10 transition cursor-pointer"
              >
                <Upload className="w-4 h-4" />
              </button>

              <button
                type="button"
                title="Pause / Resume"
                onClick={() =>
                  hud.phase === 'paused' ? engineRef.current?.resume() : engineRef.current?.pause()
                }
                className="p-2 rounded-lg text-white hover:bg-white/10 transition cursor-pointer"
              >
                {hud.phase === 'paused' ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
              </button>

              <button
                type="button"
                title="Restart Track"
                onClick={() => engineRef.current?.restart()}
                className="p-2 rounded-lg text-white/85 hover:bg-white/10 transition cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <div className="w-px h-5 bg-white/15 mx-0.5" />

              <button
                type="button"
                title="Switch Play / Auto Video"
                onClick={() => engineRef.current?.setMode(hud.mode === 'auto' ? 'play' : 'auto')}
                className={`px-2 py-1 rounded-lg font-display text-[10px] font-bold tracking-wider transition cursor-pointer ${
                  hud.mode === 'auto'
                    ? 'bg-sky-400/20 text-sky-200 border border-sky-400/45'
                    : 'bg-fuchsia-500/25 text-fuchsia-100 border border-fuchsia-400/50'
                }`}
              >
                {hud.mode === 'auto' ? 'AUTO' : 'PLAY'}
              </button>

              <button
                type="button"
                title="Record Clean 9:16 Video"
                onClick={() => engineRef.current?.toggleRecording()}
                className={`px-2 py-1 rounded-lg font-display text-[10px] font-bold tracking-wider transition cursor-pointer flex items-center gap-1 ${
                  hud.recording
                    ? 'bg-rose-600 text-white border border-rose-400'
                    : 'text-white/85 border border-white/15 hover:bg-white/10'
                }`}
              >
                {hud.recording ? <Square className="w-3 h-3 fill-current" /> : <CircleDot className="w-3 h-3" />}
                {hud.recording ? 'STOP' : 'REC'}
              </button>

              <button
                type="button"
                title="Toggle 9:16 / Wide"
                onClick={() => engineRef.current?.setAspectMode(isWide ? '9:16' : 'wide')}
                className="p-2 rounded-lg text-white/85 hover:bg-white/10 transition cursor-pointer"
              >
                {isWide ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                title="Mute / Unmute"
                onClick={() => engineRef.current?.toggleMute()}
                className="p-2 rounded-lg text-white/85 hover:bg-white/10 transition cursor-pointer"
              >
                {hud.muted ? <VolumeX className="w-4 h-4 text-rose-300" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
