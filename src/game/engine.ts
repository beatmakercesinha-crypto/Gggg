import { analyzeAudioBuffer } from './audioAnalyzer';
import { AudioEngine } from './audioEngine';
import { DEMO_TRACK_NAME, renderDemoTrackBuffer } from './demoTrack';
import { HighwayScene } from './highwayScene';
import {
  cacheAudioFileBlob,
  deleteCachedAudioBlob,
  getLeaderboardForTrack,
  getLocalPlayerName,
  loadCachedAudioBlob,
  makeTrackKey,
  recordSongPlayResult,
  removeSavedSongMetadata,
  setLocalPlayerName,
  submitLeaderboardEntry,
  upsertSavedSong,
} from './localLibrary';
import {
  AspectMode,
  AudioAnalysis,
  AudioEnvelopeFrame,
  BeatNote,
  GameMode,
  GamePhase,
  GameStats,
  HudSnapshot,
  JUDGEMENT_COLORS,
  Judgement,
  LANE_COUNT,
  LANE_THEMES,
  SectionType,
  TIMING_WINDOWS,
} from './types';

function loadBestScoreForTrack(trackKey: string): number {
  const board = getLeaderboardForTrack(trackKey);
  return board.length > 0 ? board[0].score : 0;
}

function computeRank(accuracy: number): 'S+' | 'S' | 'A' | 'B' | 'C' {
  if (accuracy >= 98) return 'S+';
  if (accuracy >= 92) return 'S';
  if (accuracy >= 84) return 'A';
  if (accuracy >= 70) return 'B';
  return 'C';
}

const ZERO_ENV: AudioEnvelopeFrame = {
  time: 0,
  kick: 0,
  bass: 0,
  snare: 0,
  hihat: 0,
  melody: 0,
  rms: 0,
};

export class BeatzoneEngine {
  private scene: HighwayScene;
  private audio: AudioEngine;
  private onHudUpdate: (snap: HudSnapshot) => void;

  private rafId = 0;
  private lastTs = 0;
  private hudEmitTimer = 0;
  private disposed = false;

  // Game state
  private phase: GamePhase = 'title';
  private mode: GameMode = 'auto';
  private aspectMode: AspectMode = '9:16';
  private analysis: AudioAnalysis | null = null;
  private trackKey = '';
  private notes: BeatNote[] = [];
  private spectrum = new Float32Array(16);
  private loopSectionIndex: number | null = null;
  private isPracticeRun = false;
  private playerName = getLocalPlayerName();

  // Scoring state
  private score = 0;
  private bestScore = 0;
  private combo = 0;
  private maxCombo = 0;
  private multiplier = 1;
  private multiplierProgress = 0;
  private perfectCount = 0;
  private greatCount = 0;
  private goodCount = 0;
  private missCount = 0;
  private judgementSeq = 0;
  private lastJudgement: HudSnapshot['lastJudgement'] = null;
  private finalStats: GameStats | null = null;
  private errorMessage: string | null = null;

  // Beat visual state
  private dropIntensity = 0;
  private beatPulse = 0;
  private snareFlash = 0;
  private hihatSpark = 0;
  private prevKick = 0;
  private prevSnare = 0;
  private prevHat = 0;
  private lastHoldSparkTime = [0, 0, 0, 0];

  // Analysis progress state
  private analyzeProgress = 0;
  private analyzeLabel = '';

  // Input state
  private heldLanes = [false, false, false, false];
  private keyToLane = new Map<string, number>();

  // Video recorder state
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private recording = false;
  private recordedUrl: string | null = null;

  // Active listeners
  private handleKeyDown: (e: KeyboardEvent) => void;
  private handleKeyUp: (e: KeyboardEvent) => void;
  private handleBlur: () => void;
  private handleResize: () => void;

  constructor(container: HTMLElement, onHudUpdate: (snap: HudSnapshot) => void) {
    this.onHudUpdate = onHudUpdate;
    this.audio = new AudioEngine();
    this.scene = new HighwayScene(container);

    for (const t of LANE_THEMES) {
      for (const code of t.codes) {
        this.keyToLane.set(code, t.lane);
      }
    }

    this.handleKeyDown = (e: KeyboardEvent) => this.onKeyDown(e);
    this.handleKeyUp = (e: KeyboardEvent) => this.onKeyUp(e);
    this.handleBlur = () => this.clearHeldKeys();
    this.handleResize = () => this.scene.resize();

    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    window.addEventListener('resize', this.handleResize);

    this.emitHud();
    this.lastTs = performance.now();
    this.scheduleNextFrame();
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.scene.isSoftwareGl) {
      this.afterDraw(() => this.loop(performance.now()));
    } else {
      this.rafId = requestAnimationFrame((ts) => this.loop(ts));
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.scene.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      this.rafId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.rafId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.rafId = window.setTimeout(cb, 80);
      }
    };
    this.rafId = window.setTimeout(poll, 5);
  }

  private loop(ts: number): void {
    if (this.disposed) return;
    const rawDt = Math.max(0.001, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    const dt = Math.min(rawDt, 0.05);

    this.tick(dt);
    this.scene.render();

    this.hudEmitTimer += dt;
    if (this.hudEmitTimer >= 0.05) {
      this.hudEmitTimer = 0;
      this.emitHud();
    }

    this.scheduleNextFrame();
  }

  private tick(dt: number): void {
    const isPlaying = this.phase === 'playing' && this.analysis !== null;
    const songTime = isPlaying ? this.audio.getCurrentTime() : 0;
    const bpm = this.analysis?.bpm ?? 124;
    // Highway note scroll speed directly coupled to actual song BPM
    const highwaySpeed = Math.max(14, Math.min(34, bpm * 0.165));

    // Sample live spectrum for flanking 3D equalizer pillars
    this.audio.sampleSpectrum(this.spectrum);

    let env: AudioEnvelopeFrame = ZERO_ENV;
    let section: SectionType = 'verse';
    let isDrop = false;

    if (isPlaying && this.analysis) {
      env = this.sampleEnvelope(this.analysis, songTime);
      section = this.getSectionAt(songTime);
      isDrop = section === 'drop';

      // Trigger sharp visual transient pulses directly from analyzed frequency bands
      if (env.kick > 0.45 && env.kick - this.prevKick > 0.14) {
        this.beatPulse = Math.max(this.beatPulse, env.kick);
      }
      if (env.snare > 0.42 && env.snare - this.prevSnare > 0.15) {
        this.snareFlash = Math.max(this.snareFlash, env.snare);
      }
      if (env.hihat > 0.35 && env.hihat - this.prevHat > 0.12) {
        this.hihatSpark = Math.max(this.hihatSpark, env.hihat);
      }
      this.prevKick = env.kick;
      this.prevSnare = env.snare;
      this.prevHat = env.hihat;

      // Update gameplay note evaluation
      this.updateGameplayNotes(songTime, env, isDrop);
      this.scene.syncNotes(this.notes, songTime, highwaySpeed, isDrop);

      // Section loop practice auto-jump
      if (this.loopSectionIndex !== null) {
        const loopSec = this.analysis.sections[this.loopSectionIndex];
        if (loopSec && songTime >= loopSec.end - 0.04) {
          this.seekInternal(loopSec.start, true);
        }
      } else if (songTime >= this.analysis.duration - 0.08) {
        // End of song -> Results Victory burst
        this.finishSong();
      }
    } else {
      // Atmospheric idle motion on title screen
      const t = performance.now() * 0.001;
      const idleBeat = Math.pow(Math.max(0, Math.sin(t * Math.PI * 2.1)), 6);
      env = {
        time: t,
        kick: idleBeat * 0.48,
        bass: 0.25 + 0.18 * Math.sin(t * 1.9),
        snare: Math.pow(Math.max(0, Math.sin(t * Math.PI * 1.05 + 1.5)), 12) * 0.35,
        hihat: 0.15 + 0.12 * Math.sin(t * 8.4),
        melody: 0.2,
        rms: 0.3,
      };
      for (let i = 0; i < this.spectrum.length; i++) {
        this.spectrum[i] =
          0.16 + 0.22 * Math.abs(Math.sin(t * 2.6 + i * 0.45)) + idleBeat * (i < 5 ? 0.28 : 0.08);
      }
    }

    this.beatPulse = Math.max(0, this.beatPulse - dt * 4.5);
    this.snareFlash = Math.max(0, this.snareFlash - dt * 6.0);
    this.hihatSpark = Math.max(0, this.hihatSpark - dt * 8.0);
    this.dropIntensity = THREE.MathUtilsLerp(this.dropIntensity, isDrop ? 1.0 : 0.0, Math.min(1, dt * 3.8));

    this.scene.update(dt, {
      envelope: env,
      spectrum: this.spectrum,
      bpm,
      dropIntensity: this.dropIntensity,
      beatPulse: this.beatPulse,
      snareFlash: this.snareFlash,
      hihatSpark: this.hihatSpark,
      isDrop,
      playing: isPlaying,
      songTime,
      highwaySpeed,
      timeScale: 1,
    });
  }

  private sampleEnvelope(analysis: AudioAnalysis, time: number): AudioEnvelopeFrame {
    const idx = Math.max(
      0,
      Math.min(analysis.envelope.length - 1, Math.round(time / analysis.envelopeStep))
    );
    return analysis.envelope[idx] ?? ZERO_ENV;
  }

  private getSectionAt(time: number): SectionType {
    if (!this.analysis) return 'verse';
    for (const s of this.analysis.sections) {
      if (time >= s.start && time < s.end) return s.type;
    }
    return 'verse';
  }

  private updateGameplayNotes(songTime: number, env: AudioEnvelopeFrame, isDrop: boolean): void {
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.hit && !n.holding) continue;
      if (n.missed) continue;

      const delta = n.time - songTime;

      if (this.mode === 'auto') {
        // Auto-play video mode: hits every single note precisely on the beat!
        if (!n.hit && delta <= 0.015) {
          this.registerHit(n, 'PERFECT', 0, env, isDrop);
          if (n.duration > 0.08) {
            n.holding = true;
          }
        }
        if (n.holding) {
          if (songTime >= n.time + n.duration) {
            n.holding = false;
            n.holdCompleted = true;
            this.score += 150 * this.multiplier;
          } else if (songTime - this.lastHoldSparkTime[n.lane] >= 0.055) {
            this.lastHoldSparkTime[n.lane] = songTime;
            this.scene.triggerHoldSpark(n.lane, env.bass, isDrop);
          }
        }
      } else {
        // Interactive Play Mode
        if (n.holding) {
          if (songTime >= n.time + n.duration) {
            n.holding = false;
            n.holdCompleted = true;
            this.score += 200 * this.multiplier;
          } else if (!this.heldLanes[n.lane]) {
            n.holding = false;
          } else if (songTime - this.lastHoldSparkTime[n.lane] >= 0.06) {
            this.lastHoldSparkTime[n.lane] = songTime;
            this.score += Math.round(12 * this.multiplier);
            this.scene.triggerHoldSpark(n.lane, env.bass, isDrop);
          }
        } else if (delta < -TIMING_WINDOWS.MISS) {
          // Missed note crossed past hit zone
          this.registerMiss(n);
        }
      }
    }
  }

  private registerHit(
    note: BeatNote,
    judgement: Exclude<Judgement, 'MISS'>,
    deltaMs: number,
    env: AudioEnvelopeFrame,
    isDrop: boolean
  ): void {
    note.hit = true;
    const basePts = judgement === 'PERFECT' ? 300 : judgement === 'GREAT' ? 200 : 100;
    const accFactor = judgement === 'PERFECT' ? 1.0 : judgement === 'GREAT' ? 0.78 : 0.55;

    if (judgement === 'PERFECT') this.perfectCount++;
    else if (judgement === 'GREAT') this.greatCount++;
    else this.goodCount++;

    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    this.multiplierProgress++;
    if (this.multiplierProgress >= 10) {
      if (this.multiplier < 8) {
        this.multiplier++;
      }
      this.multiplierProgress = 0;
    }

    this.score += basePts * this.multiplier;
    if (this.score > this.bestScore) {
      this.bestScore = this.score;
    }

    this.lastJudgement = {
      text: judgement,
      lane: note.lane,
      seq: ++this.judgementSeq,
      color: JUDGEMENT_COLORS[judgement],
      deltaMs: Math.round(deltaMs),
    };

    // Custom particle explosions + glowing shockwave ripples scaled by bass & drop!
    this.scene.triggerHitEffect(
      note.lane,
      note.type,
      note.intensity,
      Math.max(env.bass, env.kick),
      isDrop || note.isDrop,
      accFactor
    );

    if (this.mode === 'play') {
      this.audio.playHitTick(note.lane, note.intensity, false);
    }

    // Immediate HUD push on hits for razor-sharp responsive feedback
    this.emitHud();
  }

  private registerMiss(note: BeatNote): void {
    note.missed = true;
    note.holding = false;
    this.missCount++;
    this.combo = 0;
    this.multiplier = 1;
    this.multiplierProgress = 0;
    this.lastJudgement = {
      text: 'MISS',
      lane: note.lane,
      seq: ++this.judgementSeq,
      color: JUDGEMENT_COLORS.MISS,
      deltaMs: 0,
    };
    if (this.mode === 'play') {
      this.audio.playHitTick(note.lane, 0.5, true);
    }
    this.emitHud();
  }

  private computeAccuracy(): number {
    const judged = this.perfectCount + this.greatCount + this.goodCount + this.missCount;
    if (judged === 0) return 100;
    const weighted = this.perfectCount * 1.0 + this.greatCount * 0.72 + this.goodCount * 0.4;
    return Math.round((weighted / judged) * 1000) / 10;
  }

  // ---- Input Handlers ----

  triggerLaneDown(lane: number): void {
    if (lane < 0 || lane >= LANE_COUNT) return;
    this.heldLanes[lane] = true;
    this.scene.setLanePressed(lane, true);

    if (this.phase !== 'playing' || this.mode !== 'play' || !this.analysis) return;

    const songTime = this.audio.getCurrentTime();
    let bestNote: BeatNote | null = null;
    let bestAbs = Infinity;
    let bestSigned = 0;

    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.lane !== lane || n.hit || n.missed) continue;
      const diff = songTime - n.time; // positive = late, negative = early
      const abs = Math.abs(diff);
      if (abs <= TIMING_WINDOWS.GOOD && abs < bestAbs) {
        bestAbs = abs;
        bestSigned = diff;
        bestNote = n;
      }
      if (n.time - songTime > TIMING_WINDOWS.GOOD + 0.05) break;
    }

    if (bestNote) {
      let j: Exclude<Judgement, 'MISS'> = 'GOOD';
      if (bestAbs <= TIMING_WINDOWS.PERFECT) j = 'PERFECT';
      else if (bestAbs <= TIMING_WINDOWS.GREAT) j = 'GREAT';

      const env = this.sampleEnvelope(this.analysis, songTime);
      const isDrop = this.getSectionAt(songTime) === 'drop';
      this.registerHit(bestNote, j, bestSigned * 1000, env, isDrop);
      if (bestNote.duration > 0.08) {
        bestNote.holding = true;
      }
    }
  }

  triggerLaneUp(lane: number): void {
    if (lane < 0 || lane >= LANE_COUNT) return;
    this.heldLanes[lane] = false;
    this.scene.setLanePressed(lane, false);
  }

  private clearHeldKeys(): void {
    for (let i = 0; i < LANE_COUNT; i++) {
      this.heldLanes[i] = false;
      this.scene.setLanePressed(i, false);
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.repeat) return;
    if (e.code === 'Space' || e.code === 'Escape') {
      if (this.phase === 'playing') {
        e.preventDefault();
        this.pause();
        return;
      } else if (this.phase === 'paused') {
        e.preventDefault();
        this.resume();
        return;
      } else if (this.phase === 'title' && e.code === 'Space') {
        e.preventDefault();
        void this.startOrLoadDemo();
        return;
      }
    }
    if (e.code === 'Enter' && this.phase === 'title') {
      e.preventDefault();
      void this.startOrLoadDemo();
      return;
    }
    const lane = this.keyToLane.get(e.code);
    if (lane !== undefined) {
      e.preventDefault();
      this.triggerLaneDown(lane);
    }
  }

  private onKeyUp(e: KeyboardEvent): void {
    const lane = this.keyToLane.get(e.code);
    if (lane !== undefined) {
      this.triggerLaneUp(lane);
    }
  }

  // ---- Track Loading & Lifecycle ----

  async loadAudioFile(file: File, autoStart = true): Promise<void> {
    this.errorMessage = null;
    this.stopRecording();
    if (this.recordedUrl) {
      URL.revokeObjectURL(this.recordedUrl);
      this.recordedUrl = null;
    }

    this.phase = 'analyzing';
    this.analyzeProgress = 0.04;
    this.analyzeLabel = `Decoding ${file.name}...`;
    this.emitHud();

    try {
      const buffer = await this.audio.decodeFile(file);
      const cleanName = file.name.replace(/\.[^/.]+$/, '').toUpperCase();
      const analysis = await analyzeAudioBuffer(buffer, cleanName, false, (pct, label) => {
        this.analyzeProgress = pct;
        this.analyzeLabel = label;
        this.emitHud();
      });

      this.audio.setBuffer(buffer);
      this.analysis = analysis;
      this.trackKey = makeTrackKey(analysis.trackName, analysis.duration);
      this.bestScore = loadBestScoreForTrack(this.trackKey);
      this.loopSectionIndex = null;

      // Persist raw unmodified audio in IndexedDB & metadata in local library
      const cached = await cacheAudioFileBlob(this.trackKey, file);
      upsertSavedSong({
        trackKey: this.trackKey,
        trackName: analysis.trackName,
        duration: analysis.duration,
        bpm: analysis.bpm,
        noteCount: analysis.notes.length,
        sections: analysis.sections,
        bestScore: this.bestScore,
        bestRank: null,
        bestAccuracy: 0,
        plays: 0,
        isDemo: false,
        hasCachedAudio: cached,
        savedAt: Date.now(),
      });

      if (autoStart) {
        this.startCurrentTrack();
      } else {
        this.phase = 'title';
        this.emitHud();
      }
    } catch {
      this.errorMessage = 'Could not decode this audio file. Please try MP3, WAV, M4A, or OGG.';
      this.phase = 'title';
      this.emitHud();
    }
  }

  async loadSavedSong(trackKey: string, modeOverride?: GameMode): Promise<boolean> {
    this.errorMessage = null;
    if (modeOverride) this.mode = modeOverride;

    // Built-in demo track regenerates cleanly without needing IndexedDB cache
    if (trackKey === makeTrackKey(DEMO_TRACK_NAME, 61.5) || trackKey.startsWith('neon_pulse_demo')) {
      this.analysis = null;
      await this.startOrLoadDemo();
      return true;
    }

    this.phase = 'analyzing';
    this.analyzeProgress = 0.06;
    this.analyzeLabel = 'Loading cached audio from device...';
    this.emitHud();

    const blob = await loadCachedAudioBlob(trackKey);
    if (!blob) {
      this.errorMessage = 'Audio file is no longer cached on this device. Please re-upload it.';
      this.phase = 'title';
      this.emitHud();
      return false;
    }

    const file = new File([blob], `${trackKey}.audio`, { type: blob.type || 'audio/mpeg' });
    try {
      const buffer = await this.audio.decodeFile(file);
      // Recover readable title from saved metadata
      const saved = (await import('./localLibrary')).loadSavedSongs().find((s) => s.trackKey === trackKey);
      const displayName = saved?.trackName || trackKey.toUpperCase();
      const analysis = await analyzeAudioBuffer(buffer, displayName, false, (pct, label) => {
        this.analyzeProgress = pct;
        this.analyzeLabel = label;
        this.emitHud();
      });
      this.audio.setBuffer(buffer);
      this.analysis = analysis;
      this.trackKey = trackKey;
      this.bestScore = loadBestScoreForTrack(trackKey);
      this.loopSectionIndex = null;
      this.startCurrentTrack();
      return true;
    } catch {
      this.errorMessage = 'Failed to decode cached audio. Please re-upload the song.';
      this.phase = 'title';
      this.emitHud();
      return false;
    }
  }

  async deleteSavedSong(trackKey: string): Promise<void> {
    await deleteCachedAudioBlob(trackKey);
    removeSavedSongMetadata(trackKey);
  }

  async startOrLoadDemo(): Promise<void> {
    this.errorMessage = null;
    if (this.analysis) {
      this.startCurrentTrack();
      return;
    }
    this.phase = 'analyzing';
    this.analyzeProgress = 0.08;
    this.analyzeLabel = 'Generating built-in 128 BPM signal...';
    this.emitHud();

    try {
      const ctx = this.audio.ensureContext();
      const buffer = await renderDemoTrackBuffer(ctx);
      const analysis = await analyzeAudioBuffer(buffer, DEMO_TRACK_NAME, true, (pct, label) => {
        this.analyzeProgress = pct;
        this.analyzeLabel = label;
        this.emitHud();
      });
      this.audio.setBuffer(buffer);
      this.analysis = analysis;
      this.trackKey = makeTrackKey(analysis.trackName, analysis.duration);
      this.bestScore = loadBestScoreForTrack(this.trackKey);
      this.loopSectionIndex = null;
      upsertSavedSong({
        trackKey: this.trackKey,
        trackName: analysis.trackName,
        duration: analysis.duration,
        bpm: analysis.bpm,
        noteCount: analysis.notes.length,
        sections: analysis.sections,
        bestScore: this.bestScore,
        bestRank: null,
        bestAccuracy: 0,
        plays: 0,
        isDemo: true,
        hasCachedAudio: true,
        savedAt: Date.now(),
      });
      this.startCurrentTrack();
    } catch {
      this.errorMessage = 'Audio playback failed to initialize. Please click Start again.';
      this.phase = 'title';
      this.emitHud();
    }
  }

  private startCurrentTrack(): void {
    if (!this.analysis) return;
    this.audio.ensureContext();
    this.resetStats();
    this.isPracticeRun = this.loopSectionIndex !== null;
    // Deep clone mutable note flags
    this.notes = this.analysis.notes.map((n) => ({
      ...n,
      hit: false,
      missed: false,
      holding: false,
      holdCompleted: false,
    }));
    this.scene.clearActiveNotes();
    this.phase = 'playing';
    const startAt =
      this.loopSectionIndex !== null && this.analysis.sections[this.loopSectionIndex]
        ? this.analysis.sections[this.loopSectionIndex].start
        : 0;
    if (startAt > 0.05) {
      this.seekInternal(startAt, false);
    } else {
      this.audio.play(0);
    }
    this.emitHud();
  }

  /**
   * Draggable timeline scrubbing: jumps seamlessly to any timestamp and re-syncs notes.
   * Scrubbing marks a Play Mode run as Practice so it does not pollute competitive scores.
   */
  seekTo(targetSec: number): void {
    if (!this.analysis) return;
    const clamped = Math.max(0, Math.min(this.analysis.duration - 0.12, targetSec));
    if (this.mode === 'play') {
      this.isPracticeRun = true;
    }
    // If user scrubs outside an active loop section, automatically disable the loop
    if (this.loopSectionIndex !== null) {
      const s = this.analysis.sections[this.loopSectionIndex];
      if (!s || clamped < s.start - 0.2 || clamped > s.end + 0.2) {
        this.loopSectionIndex = null;
      }
    }
    this.seekInternal(clamped, false);
    this.emitHud();
  }

  private seekInternal(targetSec: number, isLoopRepeat: boolean): void {
    if (!this.analysis) return;
    const wasPaused = this.phase === 'paused';
    for (let i = 0; i < this.notes.length; i++) {
      const n = this.notes[i];
      if (n.time < targetSec - 0.08) {
        n.hit = true;
        n.missed = false;
        n.holding = false;
        n.holdCompleted = true;
      } else {
        n.hit = false;
        n.missed = false;
        n.holding = false;
        n.holdCompleted = false;
      }
    }
    this.scene.clearActiveNotes();
    this.lastHoldSparkTime = [0, 0, 0, 0];
    this.prevKick = 0;
    this.prevSnare = 0;
    this.prevHat = 0;
    if (isLoopRepeat) {
      this.combo = 0;
      this.multiplier = 1;
      this.multiplierProgress = 0;
    }
    this.audio.play(targetSec);
    if (wasPaused) {
      this.audio.pause();
    }
  }

  /**
   * One-click section loop practice (click active section again to clear loop).
   */
  setLoopSection(index: number | null): void {
    if (!this.analysis) return;
    if (index === null || index === this.loopSectionIndex || !this.analysis.sections[index]) {
      this.loopSectionIndex = null;
    } else {
      this.loopSectionIndex = index;
      this.isPracticeRun = true;
      const sec = this.analysis.sections[index];
      const now = this.audio.getCurrentTime();
      if (now < sec.start || now >= sec.end - 0.2 || this.phase === 'paused') {
        this.seekInternal(sec.start, false);
      }
    }
    this.emitHud();
  }

  setPlayerName(name: string): void {
    this.playerName = setLocalPlayerName(name);
    this.emitHud();
  }

  private resetStats(): void {
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.multiplier = 1;
    this.multiplierProgress = 0;
    this.perfectCount = 0;
    this.greatCount = 0;
    this.goodCount = 0;
    this.missCount = 0;
    this.lastJudgement = null;
    this.finalStats = null;
    this.prevKick = 0;
    this.prevSnare = 0;
    this.prevHat = 0;
    this.beatPulse = 0;
    this.snareFlash = 0;
    this.hihatSpark = 0;
    this.dropIntensity = 0;
    this.lastHoldSparkTime = [0, 0, 0, 0];
  }

  pause(): void {
    if (this.phase !== 'playing') return;
    this.audio.pause();
    this.phase = 'paused';
    this.emitHud();
  }

  resume(): void {
    if (this.phase !== 'paused') return;
    this.audio.resume();
    this.phase = 'playing';
    this.emitHud();
  }

  restart(): void {
    if (!this.analysis) return;
    this.stopRecording();
    this.startCurrentTrack();
  }

  goToTitle(): void {
    this.stopRecording();
    this.audio.stop();
    this.scene.clearActiveNotes();
    this.phase = 'title';
    this.emitHud();
  }

  private finishSong(): void {
    if (!this.analysis) return;
    this.audio.stop();
    const accuracy = this.computeAccuracy();
    const rank = computeRank(accuracy);
    const isRankedPlayMode = this.mode === 'play' && !this.isPracticeRun;
    const prevBest = loadBestScoreForTrack(this.trackKey);
    const isNewBest = isRankedPlayMode && this.score > prevBest;

    if (isRankedPlayMode) {
      submitLeaderboardEntry({
        trackKey: this.trackKey,
        trackName: this.analysis.trackName,
        playerName: this.playerName,
        score: this.score,
        accuracy,
        rank,
        maxCombo: this.maxCombo,
        perfect: this.perfectCount,
        great: this.greatCount,
        good: this.goodCount,
        miss: this.missCount,
      });
      this.bestScore = Math.max(prevBest, this.score);
    }

    recordSongPlayResult(this.trackKey, this.score, accuracy, rank, isRankedPlayMode);

    this.finalStats = {
      score: this.score,
      bestScore: Math.max(prevBest, isRankedPlayMode ? this.score : 0),
      isNewBest,
      combo: this.combo,
      maxCombo: this.maxCombo,
      multiplier: this.multiplier,
      multiplierProgress: this.multiplierProgress,
      perfect: this.perfectCount,
      great: this.greatCount,
      good: this.goodCount,
      miss: this.missCount,
      totalNotes: this.notes.length,
      accuracy,
      rank,
    };

    if (this.recording) {
      this.stopRecording();
    }

    this.phase = 'results';
    this.emitHud();
  }

  setMode(mode: GameMode): void {
    this.mode = mode;
    this.emitHud();
  }

  setAspectMode(aspect: AspectMode): void {
    this.aspectMode = aspect;
    this.scene.setWideMode(aspect === 'wide');
    // Delay one tick so flex layout settles before resizing WebGL buffer
    setTimeout(() => this.scene.resize(), 40);
    this.emitHud();
  }

  toggleMute(): void {
    this.audio.setMuted(!this.audio.isMuted());
    this.emitHud();
  }

  // ---- Real-Time 9:16 WebM Video Recording (Untouched Original Audio) ----

  toggleRecording(): void {
    if (this.recording) {
      this.stopRecording();
      return;
    }
    this.startRecording();
  }

  private startRecording(): void {
    try {
      const canvas = this.scene.getCanvas();
      if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
        this.errorMessage = 'Video recording is not supported in this browser.';
        this.emitHud();
        return;
      }
      if (this.recordedUrl) {
        URL.revokeObjectURL(this.recordedUrl);
        this.recordedUrl = null;
      }
      const videoStream = canvas.captureStream(60);
      const audioStream = this.audio.getRecordAudioStream();
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      if (audioStream) {
        tracks.push(...audioStream.getAudioTracks());
      }
      const combined = new MediaStream(tracks);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 6_000_000 })
        : new MediaRecorder(combined);

      this.recordedChunks = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.recordedChunks.push(ev.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(this.recordedChunks, { type: recorder.mimeType || 'video/webm' });
        this.recordedUrl = URL.createObjectURL(blob);
        this.recording = false;
        this.emitHud();
      };
      recorder.start(250);
      this.mediaRecorder = recorder;
      this.recording = true;
      this.emitHud();
    } catch {
      this.errorMessage = 'Unable to start video recording in this browser context.';
      this.recording = false;
      this.emitHud();
    }
  }

  private stopRecording(): void {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        this.recording = false;
      }
    }
    this.mediaRecorder = null;
  }

  private emitHud(): void {
    const songTime = this.phase === 'playing' || this.phase === 'paused' ? this.audio.getCurrentTime() : 0;
    const accuracy = this.computeAccuracy();
    const section = this.analysis ? this.getSectionAt(songTime) : 'verse';

    this.onHudUpdate({
      phase: this.phase,
      mode: this.mode,
      aspectMode: this.aspectMode,
      trackKey: this.trackKey,
      trackName: this.analysis?.trackName ?? DEMO_TRACK_NAME,
      isDemo: this.analysis?.isDemo ?? true,
      bpm: this.analysis?.bpm ?? 128,
      currentTime: songTime,
      duration: this.analysis?.duration ?? 0,
      section,
      sections: this.analysis?.sections ?? [],
      loopSectionIndex: this.loopSectionIndex,
      isPracticeRun: this.isPracticeRun,
      score: this.score,
      bestScore: this.bestScore,
      combo: this.combo,
      multiplier: this.multiplier,
      multiplierProgress: this.multiplierProgress,
      accuracy,
      liveRank: computeRank(accuracy),
      perfectCount: this.perfectCount,
      greatCount: this.greatCount,
      goodCount: this.goodCount,
      missCount: this.missCount,
      lastJudgement: this.lastJudgement,
      muted: this.audio.isMuted(),
      recording: this.recording,
      recordedUrl: this.recordedUrl,
      analyzeProgress: this.analyzeProgress,
      analyzeLabel: this.analyzeLabel,
      stats: this.finalStats,
      dropActive: section === 'drop' && this.phase === 'playing',
      errorMessage: this.errorMessage,
      playerName: this.playerName,
    });
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.rafId);
    clearTimeout(this.rafId);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    window.removeEventListener('resize', this.handleResize);
    this.stopRecording();
    if (this.recordedUrl) URL.revokeObjectURL(this.recordedUrl);
    this.audio.dispose();
    this.scene.dispose();
  }
}

// Keep helper local to avoid importing full THREE inside engine.ts just for scalar lerp
const THREE = {
  MathUtilsLerp: (a: number, b: number, t: number) => a + (b - a) * t,
};
