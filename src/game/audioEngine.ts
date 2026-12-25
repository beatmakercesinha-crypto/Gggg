/**
 * Exact, unmodified audio playback engine.
 * Decodes uploaded audio directly and plays the original AudioBuffer untouched,
 * while tapping an AnalyserNode for real-time 32-band equalizer visuals
 * and a MediaStreamDestination for 9:16 WebM video recording.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private recordDest: MediaStreamAudioDestinationNode | null = null;
  private source: AudioBufferSourceNode | null = null;
  private buffer: AudioBuffer | null = null;

  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private playing = false;
  private muted = false;
  private startCtxTime = 0;
  private pausedOffset = 0;

  ensureContext(): AudioContext {
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AC();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 1;

      this.sfxGain = this.ctx.createGain();
      this.sfxGain.gain.value = 0.22;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 128; // 64 frequency bins
      this.analyser.smoothingTimeConstant = 0.72;
      this.freqData = new Uint8Array(new ArrayBuffer(this.analyser.frequencyBinCount));

      this.recordDest = this.ctx.createMediaStreamDestination();

      this.masterGain.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);
      this.masterGain.connect(this.recordDest);
      this.sfxGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  async decodeFile(file: File): Promise<AudioBuffer> {
    const ctx = this.ensureContext();
    const arrayBuffer = await file.arrayBuffer();
    return await ctx.decodeAudioData(arrayBuffer);
  }

  setBuffer(buf: AudioBuffer): void {
    this.stop();
    this.buffer = buf;
    this.pausedOffset = 0;
  }

  getBuffer(): AudioBuffer | null {
    return this.buffer;
  }

  getDuration(): number {
    return this.buffer ? this.buffer.duration : 0;
  }

  getRecordAudioStream(): MediaStream | null {
    this.ensureContext();
    return this.recordDest ? this.recordDest.stream : null;
  }

  play(offsetSec = 0): void {
    if (!this.buffer) return;
    const ctx = this.ensureContext();
    this.stopSourceOnly();

    const clamped = Math.max(0, Math.min(this.buffer.duration, offsetSec));
    const src = ctx.createBufferSource();
    src.buffer = this.buffer;
    src.connect(this.masterGain!);
    src.start(0, clamped);

    this.source = src;
    this.startCtxTime = ctx.currentTime - clamped;
    this.pausedOffset = clamped;
    this.playing = true;
  }

  pause(): void {
    if (!this.playing || !this.ctx) return;
    this.pausedOffset = this.getCurrentTime();
    this.stopSourceOnly();
    this.playing = false;
  }

  resume(): void {
    if (this.playing || !this.buffer) return;
    this.play(this.pausedOffset);
  }

  stop(): void {
    this.stopSourceOnly();
    this.playing = false;
    this.pausedOffset = 0;
  }

  private stopSourceOnly(): void {
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        // Already stopped
      }
      this.source.disconnect();
      this.source = null;
    }
  }

  getCurrentTime(): number {
    if (!this.buffer) return 0;
    if (this.playing && this.ctx) {
      const t = this.ctx.currentTime - this.startCtxTime;
      return Math.max(0, Math.min(this.buffer.duration, t));
    }
    return this.pausedOffset;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.015);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  /**
   * Reads normalized 0..1 spectrum bins for the 3D flanking equalizer pillars.
   * Zero allocations: fills caller-provided array.
   */
  sampleSpectrum(outBins: Float32Array): void {
    if (!this.analyser || !this.playing) {
      for (let i = 0; i < outBins.length; i++) {
        outBins[i] *= 0.88;
      }
      return;
    }
    this.analyser.getByteFrequencyData(this.freqData);
    const srcLen = this.freqData.length;
    const dstLen = outBins.length;
    for (let i = 0; i < dstLen; i++) {
      // Log-ish mapping so bass, mids, and highs each animate dramatic pillars
      const idx = Math.min(srcLen - 1, Math.floor(Math.pow(i / dstLen, 1.35) * (srcLen * 0.85)));
      const val = this.freqData[idx] / 255;
      outBins[i] = outBins[i] * 0.45 + val * 0.55;
    }
  }

  /**
   * Ultra-subtle tactile click feedback ONLY during interactive Play Mode
   * (never played during Auto Video Mode so the original song remains 100% pure).
   */
  playHitTick(lane: number, strength: number, missed = false): void {
    if (this.muted || !this.ctx || !this.sfxGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    if (missed) {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(115, now);
      osc.frequency.exponentialRampToValueAtTime(58, now + 0.09);
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    } else {
      const baseFreqs = [523.25, 659.25, 783.99, 1046.5];
      const f = baseFreqs[lane % 4] ?? 659.25;
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 1.12, now + 0.032);
      g.gain.setValueAtTime(0.09 * Math.max(0.5, strength), now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
    }
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
