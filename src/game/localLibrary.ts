import { AudioSection } from './types';

export interface SavedSongEntry {
  trackKey: string;
  trackName: string;
  duration: number;
  bpm: number;
  noteCount: number;
  sections: AudioSection[];
  bestScore: number;
  bestRank: 'S+' | 'S' | 'A' | 'B' | 'C' | null;
  bestAccuracy: number;
  plays: number;
  isDemo: boolean;
  hasCachedAudio: boolean;
  savedAt: number;
}

export interface LeaderboardEntry {
  id: string;
  trackKey: string;
  trackName: string;
  playerName: string;
  score: number;
  accuracy: number;
  rank: 'S+' | 'S' | 'A' | 'B' | 'C';
  maxCombo: number;
  perfect: number;
  great: number;
  good: number;
  miss: number;
  playedAt: number;
}

const LIBRARY_STORAGE_KEY = 'beatzone_library_v2';
const LEADERBOARD_STORAGE_KEY = 'beatzone_leaderboard_v2';
const PLAYER_NAME_KEY = 'beatzone_player_name_v2';

const IDB_NAME = 'beatzone_audio_cache_v1';
const IDB_STORE = 'audio_files';
const IDB_VERSION = 1;

export function makeTrackKey(name: string, duration: number): string {
  const safe = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32);
  return `${safe || 'track'}_${Math.round(duration)}`;
}

// ---- Player Name ----

export function getLocalPlayerName(): string {
  try {
    const val = localStorage.getItem(PLAYER_NAME_KEY)?.trim();
    return val && val.length > 0 ? val.slice(0, 20) : 'PLAYER 1';
  } catch {
    return 'PLAYER 1';
  }
}

export function setLocalPlayerName(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ').slice(0, 20) || 'PLAYER 1';
  try {
    localStorage.setItem(PLAYER_NAME_KEY, cleaned);
  } catch {
    // Ignore quota errors
  }
  return cleaned;
}

// ---- Saved Song Library Metadata (localStorage) ----

export function loadSavedSongs(): SavedSongEntry[] {
  try {
    const raw = localStorage.getItem(LIBRARY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  } catch {
    return [];
  }
}

function persistSavedSongs(list: SavedSongEntry[]): void {
  try {
    localStorage.setItem(LIBRARY_STORAGE_KEY, JSON.stringify(list.slice(0, 40)));
  } catch {
    // Ignore storage limits
  }
}

export function upsertSavedSong(entry: SavedSongEntry): SavedSongEntry[] {
  const list = loadSavedSongs();
  const idx = list.findIndex((s) => s.trackKey === entry.trackKey);
  if (idx >= 0) {
    const existing = list[idx];
    list[idx] = {
      ...existing,
      ...entry,
      bestScore: Math.max(existing.bestScore, entry.bestScore),
      bestAccuracy: entry.bestScore >= existing.bestScore ? entry.bestAccuracy : existing.bestAccuracy,
      bestRank: entry.bestScore >= existing.bestScore ? entry.bestRank : existing.bestRank,
      plays: Math.max(existing.plays, entry.plays),
    };
  } else {
    list.unshift(entry);
  }
  persistSavedSongs(list);
  return list;
}

export function recordSongPlayResult(
  trackKey: string,
  score: number,
  accuracy: number,
  rank: 'S+' | 'S' | 'A' | 'B' | 'C',
  isRankedPlayMode: boolean
): SavedSongEntry[] {
  const list = loadSavedSongs();
  const idx = list.findIndex((s) => s.trackKey === trackKey);
  if (idx >= 0) {
    const item = list[idx];
    item.plays += 1;
    item.savedAt = Date.now();
    if (isRankedPlayMode && score > item.bestScore) {
      item.bestScore = score;
      item.bestAccuracy = accuracy;
      item.bestRank = rank;
    }
    persistSavedSongs(list);
  }
  return list;
}

export function removeSavedSongMetadata(trackKey: string): SavedSongEntry[] {
  const list = loadSavedSongs().filter((s) => s.trackKey !== trackKey);
  persistSavedSongs(list);
  return list;
}

// ---- Local Play Mode Leaderboards (localStorage) ----

function loadAllLeaderboards(): Record<string, LeaderboardEntry[]> {
  try {
    const raw = localStorage.getItem(LEADERBOARD_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return typeof parsed === 'object' && parsed !== null ? parsed : {};
  } catch {
    return {};
  }
}

function persistLeaderboards(map: Record<string, LeaderboardEntry[]>): void {
  try {
    localStorage.setItem(LEADERBOARD_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage limits
  }
}

export function getLeaderboardForTrack(trackKey: string): LeaderboardEntry[] {
  const map = loadAllLeaderboards();
  const entries = map[trackKey] ?? [];
  return [...entries].sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
}

export function getAllLeaderboardEntries(): LeaderboardEntry[] {
  const map = loadAllLeaderboards();
  const merged: LeaderboardEntry[] = [];
  for (const key of Object.keys(map)) {
    const list = map[key];
    if (Array.isArray(list)) merged.push(...list);
  }
  return merged.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy).slice(0, 30);
}

export function submitLeaderboardEntry(entry: Omit<LeaderboardEntry, 'id' | 'playedAt'>): LeaderboardEntry[] {
  const map = loadAllLeaderboards();
  const list = map[entry.trackKey] ? [...map[entry.trackKey]] : [];
  list.push({
    ...entry,
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    playedAt: Date.now(),
  });
  list.sort((a, b) => b.score - a.score || b.accuracy - a.accuracy);
  map[entry.trackKey] = list.slice(0, 20);
  persistLeaderboards(map);
  return map[entry.trackKey];
}

// ---- IndexedDB Raw Audio Blob Cache (Unmodified original files) ----

function openAudioDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function cacheAudioFileBlob(trackKey: string, file: Blob): Promise<boolean> {
  const db = await openAudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(file, trackKey);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export async function loadCachedAudioBlob(trackKey: string): Promise<Blob | null> {
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(trackKey);
      req.onsuccess = () => {
        db.close();
        resolve(req.result instanceof Blob ? req.result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function deleteCachedAudioBlob(trackKey: string): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(trackKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
