import { Download, RotateCcw, Upload } from 'lucide-react';
import type { CSSProperties } from 'react';
import { GameStats } from '../game/types';

interface ResultsOverlayProps {
  stats: GameStats;
  trackName: string;
  isAutoMode: boolean;
  recordedUrl: string | null;
  onReplay: () => void;
  onUpload: () => void;
  onTitle: () => void;
}

const CONFETTI_PIECES = Array.from({ length: 34 }, (_, i) => ({
  id: i,
  left: `${(i * 2.95 + (i % 3) * 1.4) % 98}%`,
  delay: `${(i % 7) * 0.16}s`,
  dur: `${2.8 + (i % 5) * 0.55}s`,
  size: i % 3 === 0 ? 12 : i % 2 === 0 ? 9 : 7,
  color: i % 4 === 0 ? '#00F0FF' : i % 4 === 1 ? '#FF2BD6' : i % 4 === 2 ? '#7C5CFF' : '#FFD12A',
  drift: `${(i % 2 === 0 ? 1 : -1) * (24 + (i % 5) * 16)}px`,
  spin: `${360 + (i % 4) * 180}deg`,
}));

export function ResultsOverlay({
  stats,
  trackName,
  isAutoMode,
  recordedUrl,
  onReplay,
  onUpload,
  onTitle,
}: ResultsOverlayProps) {
  const rankColor =
    stats.rank === 'S+'
      ? '#00F0FF'
      : stats.rank === 'S'
        ? '#FFD12A'
        : stats.rank === 'A'
          ? '#FF55E0'
          : '#B8A8FF';

  return (
    <div className="absolute inset-0 z-40 flex items-center justify-center overflow-hidden bg-[rgba(5,3,15,0.86)]">
      {/* Radial sunburst light streaks echoing reference #3 */}
      <svg
        viewBox="0 0 400 711"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full pointer-events-none opacity-85"
      >
        <defs>
          <radialGradient id="winGlow" cx="50%" cy="46%" r="55%">
            <stop offset="0%" stopColor="#6C2BD9" stopOpacity="0.55" />
            <stop offset="40%" stopColor="#2A1268" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#05030D" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width="400" height="711" fill="url(#winGlow)" />
        {Array.from({ length: 22 }, (_, i) => {
          const ang = (i / 22) * Math.PI * 2;
          const x1 = 200 + Math.cos(ang) * 42;
          const y1 = 330 + Math.sin(ang) * 42;
          const x2 = 200 + Math.cos(ang) * (240 + (i % 3) * 90);
          const y2 = 330 + Math.sin(ang) * (240 + (i % 3) * 90);
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={i % 2 === 0 ? '#00F0FF' : '#FF2BD6'}
              strokeWidth={i % 3 === 0 ? 3.5 : 2}
              strokeLinecap="round"
              opacity={i % 3 === 0 ? 0.45 : 0.25}
            />
          );
        })}
      </svg>

      {/* Falling neon confetti cubes */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {CONFETTI_PIECES.map((c) => (
          <div
            key={c.id}
            style={
              {
                position: 'absolute',
                top: '-24px',
                left: c.left,
                width: c.size,
                height: c.size * 0.72,
                backgroundColor: c.color,
                borderRadius: '2px',
                animation: `confettiFall ${c.dur} linear ${c.delay} infinite`,
                '--drift': c.drift,
                '--spin': c.spin,
              } as CSSProperties
            }
          />
        ))}
      </div>

      {/* Main Victory Card */}
      <div className="relative z-10 w-[90%] max-w-[380px] text-center px-5 py-7 rounded-2xl border border-cyan-400/35 bg-[rgba(10,6,28,0.88)] shadow-[0_0_50px_rgba(0,240,255,0.2)] animate-burst-in">
        <h2
          className="font-display text-3xl font-black tracking-[0.14em] text-white"
          style={{ textShadow: '0 0 24px rgba(0,240,255,0.75), 0 0 40px rgba(255,43,214,0.45)' }}
        >
          YOU WIN
        </h2>
        <p className="font-display text-[11px] tracking-[0.26em] text-cyan-200/90 mt-1 uppercase">
          {isAutoMode ? 'Performance Complete' : "You're The Champion"}
        </p>

        <div className="mt-2 text-xs font-hud font-semibold tracking-wider text-fuchsia-200/80 truncate px-2">
          {trackName}
        </div>

        {/* Rank + Score Hero */}
        <div className="mt-5 flex items-center justify-center gap-5">
          <div
            className="w-16 h-16 rounded-xl flex items-center justify-center font-display text-3xl font-black border-2"
            style={{
              color: rankColor,
              borderColor: rankColor,
              backgroundColor: 'rgba(18, 12, 42, 0.9)',
              boxShadow: `0 0 22px ${rankColor}55`,
            }}
          >
            {stats.rank}
          </div>
          <div className="text-left">
            <div className="text-[10px] font-display tracking-[0.2em] text-cyan-300/80 uppercase">
              Final Score {stats.isNewBest ? '· NEW BEST' : ''}
            </div>
            <div className="font-display text-3xl font-black text-white tabular-nums leading-none mt-1">
              {stats.score.toLocaleString()}
            </div>
            <div className="text-xs font-hud font-semibold text-white/70 tabular-nums mt-1">
              BEST {stats.bestScore.toLocaleString()} · MAX COMBO {stats.maxCombo}
            </div>
          </div>
        </div>

        {/* Accuracy Bar */}
        <div className="mt-5">
          <div className="flex justify-between text-xs font-display tracking-widest mb-1">
            <span className="text-cyan-200/80">ACCURACY</span>
            <span className="text-white tabular-nums font-bold">{stats.accuracy.toFixed(1)}%</span>
          </div>
          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.min(100, stats.accuracy)}%`,
                background: 'linear-gradient(90deg, #00F0FF 0%, #FF2BD6 60%, #FFD12A 100%)',
              }}
            />
          </div>
        </div>

        {/* Judgement Breakdown Grid */}
        <div className="mt-5 grid grid-cols-4 gap-2 text-center">
          <div className="rounded-lg py-2 bg-cyan-500/12 border border-cyan-400/25">
            <div className="text-[10px] font-display tracking-wider text-cyan-300">PERF</div>
            <div className="font-display text-base font-bold text-white tabular-nums">{stats.perfect}</div>
          </div>
          <div className="rounded-lg py-2 bg-fuchsia-500/12 border border-fuchsia-400/25">
            <div className="text-[10px] font-display tracking-wider text-fuchsia-300">GREAT</div>
            <div className="font-display text-base font-bold text-white tabular-nums">{stats.great}</div>
          </div>
          <div className="rounded-lg py-2 bg-amber-500/12 border border-amber-400/25">
            <div className="text-[10px] font-display tracking-wider text-amber-300">GOOD</div>
            <div className="font-display text-base font-bold text-white tabular-nums">{stats.good}</div>
          </div>
          <div className="rounded-lg py-2 bg-rose-500/12 border border-rose-400/25">
            <div className="text-[10px] font-display tracking-wider text-rose-300">MISS</div>
            <div className="font-display text-base font-bold text-white tabular-nums">{stats.miss}</div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="mt-6 flex flex-col gap-2.5">
          <button
            onClick={onReplay}
            className="w-full py-2.5 rounded-xl font-display font-bold text-sm tracking-[0.16em] text-[#05030d] bg-gradient-to-r from-[#00F0FF] via-[#a7f3ff] to-[#FF2BD6] hover:brightness-110 active:scale-[0.98] transition cursor-pointer flex items-center justify-center gap-2"
          >
            <RotateCcw className="w-4 h-4" />
            PLAY AGAIN
          </button>

          {recordedUrl && (
            <a
              href={recordedUrl}
              download={`${trackName.replace(/[^a-z0-9]+/gi, '_')}_9x16.webm`}
              className="w-full py-2 rounded-xl font-display font-bold text-xs tracking-[0.15em] text-cyan-200 border border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/25 transition flex items-center justify-center gap-2"
            >
              <Download className="w-4 h-4" />
              DOWNLOAD 9:16 VIDEO (.WEBM)
            </a>
          )}

          <div className="flex gap-2">
            <button
              onClick={onUpload}
              className="flex-1 py-2 rounded-xl font-hud font-bold text-xs tracking-[0.14em] uppercase text-white border border-white/20 bg-white/8 hover:bg-white/15 transition cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              New Audio
            </button>
            <button
              onClick={onTitle}
              className="flex-1 py-2 rounded-xl font-hud font-bold text-xs tracking-[0.14em] uppercase text-white/80 border border-white/15 bg-white/5 hover:bg-white/12 transition cursor-pointer"
            >
              Title
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
