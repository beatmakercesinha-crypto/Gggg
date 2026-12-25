import { Disc3, Play, Trash2, Trophy, Upload, Video, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  LeaderboardEntry,
  SavedSongEntry,
  getAllLeaderboardEntries,
  getLeaderboardForTrack,
  loadSavedSongs,
} from '../game/localLibrary';
import { GameMode } from '../game/types';

interface LibraryModalProps {
  initialTab?: 'songs' | 'leaderboard';
  activeTrackKey: string;
  activeTrackName: string;
  playerName: string;
  onChangePlayerName: (name: string) => void;
  onPlaySong: (trackKey: string, mode: GameMode) => void;
  onDeleteSong: (trackKey: string) => Promise<void>;
  onUploadNew: () => void;
  onClose: () => void;
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function LibraryModal({
  initialTab = 'songs',
  activeTrackKey,
  activeTrackName,
  playerName,
  onChangePlayerName,
  onPlaySong,
  onDeleteSong,
  onUploadNew,
  onClose,
}: LibraryModalProps) {
  const [tab, setTab] = useState<'songs' | 'leaderboard'>(initialTab);
  const [songs, setSongs] = useState<SavedSongEntry[]>([]);
  const [selectedTrackKey, setSelectedTrackKey] = useState<string>(activeTrackKey || 'ALL');
  const [entries, setEntries] = useState<LeaderboardEntry[]>([]);
  const [nameDraft, setNameDraft] = useState(playerName);

  const refreshSongs = () => {
    setSongs(loadSavedSongs());
  };

  const refreshBoard = (trackKey: string) => {
    if (!trackKey || trackKey === 'ALL') {
      setEntries(getAllLeaderboardEntries());
    } else {
      setEntries(getLeaderboardForTrack(trackKey));
    }
  };

  useEffect(() => {
    refreshSongs();
    refreshBoard(selectedTrackKey);
  }, [selectedTrackKey]);

  const handleSaveName = () => {
    onChangePlayerName(nameDraft);
  };

  const handleDelete = async (trackKey: string) => {
    await onDeleteSong(trackKey);
    refreshSongs();
    if (selectedTrackKey === trackKey) {
      setSelectedTrackKey('ALL');
    }
  };

  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center bg-[rgba(4,2,12,0.88)] p-4">
      <div className="w-full max-w-[390px] max-h-[86%] flex flex-col rounded-2xl border border-cyan-400/35 bg-[rgba(10,6,28,0.96)] shadow-[0_0_45px_rgba(0,240,255,0.2)] overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="font-display text-sm font-black tracking-[0.2em] text-white">
              LIBRARY &amp; RANKS
            </h2>
            <p className="text-[10px] font-hud font-semibold tracking-wider text-cyan-200/70">
              Saved locally on this device · Play Mode ranked
            </p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-1.5 rounded-lg text-white/75 hover:text-white hover:bg-white/10 transition cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Player Handle Bar */}
        <div className="px-4 py-2 bg-white/[0.03] border-b border-white/10 flex items-center gap-2">
          <span className="text-[10px] font-display tracking-[0.16em] text-fuchsia-300 shrink-0">
            PLAYER
          </span>
          <input
            type="text"
            value={nameDraft}
            maxLength={20}
            onChange={(e) => setNameDraft(e.target.value)}
            onBlur={handleSaveName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleSaveName();
            }}
            className="flex-1 min-w-0 px-2 py-1 rounded-md bg-[rgba(5,3,15,0.85)] border border-white/15 text-xs font-display font-bold tracking-wider text-white focus:outline-none focus:border-cyan-400"
          />
          <button
            type="button"
            onClick={handleSaveName}
            className="px-2.5 py-1 rounded-md bg-cyan-500/20 border border-cyan-400/40 text-[10px] font-display font-bold tracking-wider text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
          >
            SAVE
          </button>
        </div>

        {/* Tabs */}
        <div className="px-4 pt-3 pb-2 grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => setTab('songs')}
            className={`py-2 rounded-lg font-display text-[11px] font-bold tracking-[0.14em] flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === 'songs'
                ? 'bg-cyan-400 text-[#05030d]'
                : 'bg-white/5 text-white/75 border border-white/10 hover:text-white'
            }`}
          >
            <Disc3 className="w-3.5 h-3.5" />
            SONGS ({songs.length})
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('leaderboard');
              refreshBoard(selectedTrackKey);
            }}
            className={`py-2 rounded-lg font-display text-[11px] font-bold tracking-[0.14em] flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === 'leaderboard'
                ? 'bg-fuchsia-500 text-white'
                : 'bg-white/5 text-white/75 border border-white/10 hover:text-white'
            }`}
          >
            <Trophy className="w-3.5 h-3.5" />
            RANKS
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto px-4 pb-4 pt-1 space-y-2">
          {tab === 'songs' ? (
            <>
              <button
                type="button"
                onClick={onUploadNew}
                className="w-full py-2.5 rounded-xl border border-dashed border-cyan-400/50 bg-cyan-500/10 hover:bg-cyan-500/18 text-cyan-200 font-display text-[11px] font-bold tracking-[0.16em] flex items-center justify-center gap-2 transition cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                ADD AUDIO TO LIBRARY
              </button>

              {songs.length === 0 ? (
                <div className="py-8 text-center text-xs font-hud font-semibold text-white/60">
                  No saved tracks yet. Upload any audio file or start the demo to save it here.
                </div>
              ) : (
                songs.map((song) => (
                  <div
                    key={song.trackKey}
                    className={`p-3 rounded-xl border transition ${
                      song.trackKey === activeTrackKey
                        ? 'border-cyan-400/60 bg-cyan-500/10'
                        : 'border-white/12 bg-white/[0.04]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-display text-xs font-bold text-white truncate">
                          {song.trackName}
                        </div>
                        <div className="mt-0.5 text-[11px] font-hud font-semibold text-white/65 tabular-nums">
                          {song.bpm} BPM · {formatDuration(song.duration)} · {song.noteCount} notes
                          {song.bestScore > 0 ? ` · BEST ${song.bestScore.toLocaleString()}` : ''}
                        </div>
                      </div>
                      {song.bestRank && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-display font-black bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 shrink-0">
                          {song.bestRank}
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onPlaySong(song.trackKey, 'play')}
                        className="flex-1 py-1.5 rounded-lg bg-fuchsia-500/25 border border-fuchsia-400/50 text-fuchsia-100 hover:bg-fuchsia-500/40 font-display text-[10px] font-bold tracking-wider flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3 fill-current" />
                        PLAY
                      </button>
                      <button
                        type="button"
                        onClick={() => onPlaySong(song.trackKey, 'auto')}
                        className="flex-1 py-1.5 rounded-lg bg-cyan-500/18 border border-cyan-400/45 text-cyan-100 hover:bg-cyan-500/32 font-display text-[10px] font-bold tracking-wider flex items-center justify-center gap-1 cursor-pointer"
                      >
                        <Video className="w-3 h-3" />
                        AUTO
                      </button>
                      <button
                        type="button"
                        title="Track Leaderboard"
                        onClick={() => {
                          setSelectedTrackKey(song.trackKey);
                          setTab('leaderboard');
                        }}
                        className="p-1.5 rounded-lg bg-white/8 border border-white/15 text-amber-200 hover:bg-white/16 cursor-pointer"
                      >
                        <Trophy className="w-3.5 h-3.5" />
                      </button>
                      {!song.isDemo && (
                        <button
                          type="button"
                          title="Delete Song"
                          onClick={() => void handleDelete(song.trackKey)}
                          className="p-1.5 rounded-lg bg-white/6 border border-white/12 text-rose-300 hover:bg-rose-500/25 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </>
          ) : (
            <>
              {/* Track Filter */}
              <div className="flex items-center gap-1.5 pb-1">
                <select
                  value={selectedTrackKey}
                  onChange={(e) => setSelectedTrackKey(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[rgba(6,4,18,0.92)] border border-white/15 text-xs font-hud font-bold text-white focus:outline-none focus:border-fuchsia-400"
                >
                  <option value="ALL">All Tracks (Top 30 Play Mode Runs)</option>
                  {activeTrackKey && !songs.some((s) => s.trackKey === activeTrackKey) && (
                    <option value={activeTrackKey}>{activeTrackName}</option>
                  )}
                  {songs.map((s) => (
                    <option key={s.trackKey} value={s.trackKey}>
                      {s.trackName}
                    </option>
                  ))}
                </select>
              </div>

              {entries.length === 0 ? (
                <div className="py-10 text-center text-xs font-hud font-semibold text-white/60">
                  No ranked runs yet. Finish a full <span className="text-fuchsia-300">Play Mode</span> song without looping to appear on the leaderboard!
                </div>
              ) : (
                entries.map((entry, idx) => (
                  <div
                    key={entry.id}
                    className="px-3 py-2.5 rounded-xl border border-white/12 bg-white/[0.04] flex items-center gap-2.5"
                  >
                    <div
                      className={`w-7 h-7 rounded-md flex items-center justify-center font-display text-xs font-black shrink-0 ${
                        idx === 0
                          ? 'bg-amber-400/25 text-amber-200 border border-amber-400/60'
                          : idx === 1
                            ? 'bg-slate-300/20 text-white border border-slate-300/40'
                            : idx === 2
                              ? 'bg-orange-500/20 text-orange-200 border border-orange-400/40'
                              : 'bg-white/8 text-white/70 border border-white/10'
                      }`}
                    >
                      {idx + 1}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display text-xs font-bold text-white truncate">
                          {entry.playerName}
                        </span>
                        <span className="text-[10px] font-display font-bold text-cyan-300">
                          {entry.rank}
                        </span>
                      </div>
                      <div className="text-[10px] font-hud font-semibold text-white/65 truncate tabular-nums">
                        {entry.trackName} · {entry.accuracy.toFixed(1)}% · {entry.maxCombo} combo
                      </div>
                    </div>
                    <div className="font-display text-sm font-black text-white tabular-nums shrink-0">
                      {entry.score.toLocaleString()}
                    </div>
                  </div>
                ))
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
