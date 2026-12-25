import {
  AudioAnalysis,
  AudioEnvelopeFrame,
  AudioSection,
  BeatNote,
  NoteType,
  SectionType,
} from './types';

/**
 * In-place radix-2 Cooley-Tukey FFT on pre-allocated Float32Arrays.
 */
function fft(real: Float32Array, imag: Float32Array): void {
  const n = real.length;
  // Bit reversal permutation
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenR = Math.cos(ang);
    const wlenI = Math.sin(ang);
    const half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let wR = 1;
      let wI = 0;
      for (let j = 0; j < half; j++) {
        const uR = real[i + j];
        const uI = imag[i + j];
        const vIdx = i + j + half;
        const vR = real[vIdx] * wR - imag[vIdx] * wI;
        const vI = real[vIdx] * wI + imag[vIdx] * wR;
        real[i + j] = uR + vR;
        imag[i + j] = uI + vI;
        real[vIdx] = uR - vR;
        imag[vIdx] = uI - vI;
        const nextWR = wR * wlenR - wI * wlenI;
        wI = wR * wlenI + wI * wlenR;
        wR = nextWR;
      }
    }
  }
}

function normalizeArray(arr: Float32Array): Float32Array {
  let maxVal = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] > maxVal) maxVal = arr[i];
  }
  const out = new Float32Array(arr.length);
  if (maxVal <= 1e-8) return out;
  const inv = 1 / maxVal;
  for (let i = 0; i < arr.length; i++) out[i] = arr[i] * inv;
  return out;
}

function computeFlux(energy: Float32Array): Float32Array {
  const flux = new Float32Array(energy.length);
  for (let i = 1; i < energy.length; i++) {
    const diff = energy[i] - energy[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }
  return flux;
}

function pickOnsets(
  flux: Float32Array,
  frameRate: number,
  windowFrames: number,
  thresholdMult: number,
  minOffset: number,
  minGapSec: number
): Array<{ frame: number; time: number; strength: number }> {
  const out: Array<{ frame: number; time: number; strength: number }> = [];
  const minGapFrames = Math.max(1, Math.round(minGapSec * frameRate));
  let lastFrame = -minGapFrames;

  for (let i = 1; i < flux.length - 1; i++) {
    const val = flux[i];
    if (val <= minOffset) continue;
    // Local maximum check
    if (val < flux[i - 1] || val < flux[i + 1]) continue;

    // Adaptive local mean
    const start = Math.max(0, i - windowFrames);
    const end = Math.min(flux.length, i + windowFrames + 1);
    let sum = 0;
    let count = 0;
    for (let k = start; k < end; k++) {
      sum += flux[k];
      count++;
    }
    const mean = sum / Math.max(1, count);
    if (val > mean * thresholdMult + minOffset && i - lastFrame >= minGapFrames) {
      out.push({
        frame: i,
        time: i / frameRate,
        strength: Math.min(1, val / Math.max(0.08, mean * 3.2)),
      });
      lastFrame = i;
    }
  }
  return out;
}

function detectBpmAndOffset(
  kickFlux: Float32Array,
  rms: Float32Array,
  frameRate: number,
  duration: number
): { bpm: number; offset: number; beats: number[] } {
  // Combine low-end kick flux with broad RMS flux for rock-solid tempo estimation
  const n = kickFlux.length;
  const signal = new Float32Array(n);
  for (let i = 1; i < n; i++) {
    const rmsDiff = Math.max(0, rms[i] - rms[i - 1]);
    signal[i] = kickFlux[i] * 0.72 + rmsDiff * 0.28;
  }

  // Test BPM range 76..184 using autocorrelation lag scoring
  let bestBpm = 120;
  let bestScore = -1;
  const maxFrames = Math.min(n, Math.floor(frameRate * 90)); // Analyze up to 90s for fast tempo lock

  for (let bpm = 76; bpm <= 184; bpm += 1) {
    const lag = (60 / bpm) * frameRate;
    let score = 0;
    const lagInt = Math.round(lag);
    if (lagInt >= maxFrames - 2) continue;

    for (let i = 0; i < maxFrames - lagInt; i += 2) {
      score += signal[i] * signal[i + lagInt];
    }
    // Also reward 2-beat harmonic stability
    const lag2 = Math.round(lag * 2);
    if (lag2 < maxFrames - 2) {
      let s2 = 0;
      for (let i = 0; i < maxFrames - lag2; i += 3) {
        s2 += signal[i] * signal[i + lag2];
      }
      score += s2 * 0.35;
    }

    // Gentle perceptual prior favoring danceable tempos (98-152 BPM)
    const distFromCenter = Math.abs(bpm - 124) / 60;
    const prior = 1.0 - 0.14 * distFromCenter * distFromCenter;
    score *= prior;

    if (score > bestScore) {
      bestScore = score;
      bestBpm = bpm;
    }
  }

  // Find optimal phase offset aligning beats to kick peaks
  const beatDur = 60 / bestBpm;
  const steps = 40;
  let bestOffset = 0;
  let bestPhaseScore = -1;
  for (let s = 0; s < steps; s++) {
    const offset = (s / steps) * beatDur;
    let score = 0;
    for (let t = offset; t < Math.min(duration, 75); t += beatDur) {
      const f = Math.round(t * frameRate);
      if (f >= 0 && f < n) {
        score += signal[f];
        if (f > 0) score += signal[f - 1] * 0.5;
        if (f + 1 < n) score += signal[f + 1] * 0.5;
      }
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestOffset = offset;
    }
  }

  const beats: number[] = [];
  for (let t = bestOffset; t < duration; t += beatDur) {
    beats.push(t);
  }

  return { bpm: bestBpm, offset: bestOffset, beats };
}

function detectSections(rms: Float32Array, frameRate: number, duration: number): AudioSection[] {
  const winSec = 4;
  const winCount = Math.max(1, Math.ceil(duration / winSec));
  const energies: number[] = [];
  let maxE = 0;
  let avgE = 0;

  for (let w = 0; w < winCount; w++) {
    const f0 = Math.floor(w * winSec * frameRate);
    const f1 = Math.min(rms.length, Math.floor((w + 1) * winSec * frameRate));
    let sum = 0;
    for (let f = f0; f < f1; f++) sum += rms[f];
    const e = sum / Math.max(1, f1 - f0);
    energies.push(e);
    if (e > maxE) maxE = e;
    avgE += e;
  }
  avgE /= Math.max(1, winCount);

  const normE = energies.map((e) => (maxE > 1e-6 ? e / maxE : 0));
  const rawTypes: SectionType[] = [];
  for (let w = 0; w < winCount; w++) {
    const e = normE[w];
    const prev = w > 0 ? normE[w - 1] : e;
    const next = w < winCount - 1 ? normE[w + 1] : e;

    if (w === 0 && e < 0.65) {
      rawTypes.push('intro');
    } else if (w >= winCount - 1 && e < 0.55) {
      rawTypes.push('outro');
    } else if (e >= 0.72 || (e >= 0.62 && e > avgE / Math.max(1e-6, maxE) * 1.15)) {
      rawTypes.push('drop');
    } else if (next - e > 0.12 && e >= prev * 0.92) {
      rawTypes.push('buildup');
    } else {
      rawTypes.push('verse');
    }
  }

  // Merge consecutive identical sections
  const sections: AudioSection[] = [];
  for (let w = 0; w < winCount; w++) {
    const start = w * winSec;
    const end = Math.min(duration, (w + 1) * winSec);
    const type = rawTypes[w];
    const energy = normE[w];
    const last = sections[sections.length - 1];
    if (last && last.type === type) {
      last.end = end;
      last.energy = Math.max(last.energy, energy);
    } else {
      sections.push({ start, end, type, energy });
    }
  }
  return sections;
}

function getSectionAt(sections: AudioSection[], time: number): SectionType {
  for (let i = 0; i < sections.length; i++) {
    if (time >= sections[i].start && time < sections[i].end) {
      return sections[i].type;
    }
  }
  return 'verse';
}

export async function analyzeAudioBuffer(
  buffer: AudioBuffer,
  trackName: string,
  isDemo: boolean,
  onProgress?: (pct: number, label: string) => void
): Promise<AudioAnalysis> {
  onProgress?.(0.08, 'Mixing mono analysis stem...');
  const sampleRate = buffer.sampleRate;
  const length = buffer.length;
  const duration = buffer.duration;

  // Downmix channels to mono without modifying the original AudioBuffer
  const mono = new Float32Array(length);
  const chCount = buffer.numberOfChannels;
  for (let c = 0; c < chCount; c++) {
    const data = buffer.getChannelData(c);
    const weight = 1 / chCount;
    for (let i = 0; i < length; i++) {
      mono[i] += data[i] * weight;
    }
  }

  const fftSize = 1024;
  const hopSize = 512;
  const frameCount = Math.max(1, Math.floor((length - fftSize) / hopSize));
  const frameRate = sampleRate / hopSize;
  const binHz = sampleRate / fftSize;

  // Hann window
  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const real = new Float32Array(fftSize);
  const imag = new Float32Array(fftSize);

  const kickRaw = new Float32Array(frameCount);
  const bassRaw = new Float32Array(frameCount);
  const snareRaw = new Float32Array(frameCount);
  const hihatRaw = new Float32Array(frameCount);
  const melodyRaw = new Float32Array(frameCount);
  const centroidRaw = new Float32Array(frameCount);
  const rmsRaw = new Float32Array(frameCount);

  const hzToBin = (hz: number) => Math.max(1, Math.min(fftSize / 2 - 1, Math.round(hz / binHz)));
  const kickLo = hzToBin(32);
  const kickHi = hzToBin(115);
  const bassLo = hzToBin(115);
  const bassHi = hzToBin(260);
  const melodyLo = hzToBin(300);
  const melodyHi = hzToBin(2600);
  const snareLo = hzToBin(180);
  const snareHi = hzToBin(4200);
  const hatLo = hzToBin(5800);
  const hatHi = hzToBin(Math.min(16000, sampleRate * 0.45));

  // Process FFT frames in chunks yielding to UI thread so browser never freezes
  const chunkSize = 480;
  for (let f = 0; f < frameCount; f++) {
    const offset = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < fftSize; i++) {
      const s = mono[offset + i];
      sumSq += s * s;
      real[i] = s * hann[i];
      imag[i] = 0;
    }
    rmsRaw[f] = Math.sqrt(sumSq / fftSize);

    fft(real, imag);

    let kSum = 0;
    let bSum = 0;
    let sSum = 0;
    let hSum = 0;
    let mSum = 0;
    let mWeightSum = 0;

    for (let k = 1; k < fftSize / 2; k++) {
      const mag = Math.hypot(real[k], imag[k]);
      if (k >= kickLo && k <= kickHi) kSum += mag;
      if (k >= bassLo && k <= bassHi) bSum += mag;
      if (k >= snareLo && k <= snareHi) sSum += mag;
      if (k >= melodyLo && k <= melodyHi) {
        mSum += mag;
        mWeightSum += mag * (k * binHz);
      }
      if (k >= hatLo && k <= hatHi) hSum += mag;
    }

    kickRaw[f] = kSum / Math.max(1, kickHi - kickLo + 1);
    bassRaw[f] = bSum / Math.max(1, bassHi - bassLo + 1);
    snareRaw[f] = sSum / Math.max(1, snareHi - snareLo + 1);
    hihatRaw[f] = hSum / Math.max(1, hatHi - hatLo + 1);
    melodyRaw[f] = mSum / Math.max(1, melodyHi - melodyLo + 1);
    centroidRaw[f] = mSum > 1e-6 ? mWeightSum / mSum : 1000;

    if (f > 0 && f % chunkSize === 0) {
      onProgress?.(0.1 + 0.62 * (f / frameCount), 'Separating kick, bass, snare & hats...');
      await new Promise((r) => setTimeout(r, 0));
    }
  }

  onProgress?.(0.76, 'Locking BPM & beat grid...');
  const kick = normalizeArray(kickRaw);
  const bass = normalizeArray(bassRaw);
  const snare = normalizeArray(snareRaw);
  const hihat = normalizeArray(hihatRaw);
  const melody = normalizeArray(melodyRaw);
  const rms = normalizeArray(rmsRaw);

  const kickFlux = computeFlux(kick);
  const snareFlux = computeFlux(snare);
  const hihatFlux = computeFlux(hihat);
  const melodyFlux = computeFlux(melody);
  const bassFlux = computeFlux(bass);

  const { bpm, offset, beats } = detectBpmAndOffset(kickFlux, rms, frameRate, duration);
  const sections = detectSections(rms, frameRate, duration);

  onProgress?.(0.88, 'Choreographing luminous 3D note highway...');
  const winFrames = Math.max(8, Math.round(frameRate * 0.45));
  const beatDur = 60 / bpm;

  const kickOnsets = pickOnsets(kickFlux, frameRate, winFrames, 1.55, 0.045, Math.max(0.18, beatDur * 0.42));
  const snareOnsets = pickOnsets(snareFlux, frameRate, winFrames, 1.7, 0.04, Math.max(0.2, beatDur * 0.45));
  const hihatOnsets = pickOnsets(hihatFlux, frameRate, winFrames, 1.75, 0.032, Math.max(0.14, beatDur * 0.34));
  const melodyOnsets = pickOnsets(melodyFlux, frameRate, winFrames, 1.65, 0.036, Math.max(0.2, beatDur * 0.42));
  const bassOnsets = pickOnsets(bassFlux, frameRate, winFrames, 1.65, 0.045, Math.max(0.32, beatDur * 0.72));

  interface CandidateNote {
    time: number;
    lane: 0 | 1 | 2;
    type: NoteType;
    duration: number;
    intensity: number;
    priority: number;
    isDrop: boolean;
  }

  const candidates: CandidateNote[] = [];

  const pushCandidate = (
    rawTime: number,
    type: NoteType,
    lane: 0 | 1 | 2,
    intensity: number,
    priority: number,
    holdSec = 0
  ) => {
    if (rawTime < 0.15 || rawTime > duration - 0.35) return;
    // Gentle micro-snap only if very close to the musical 1/4 beat grid so notes stay faithful to actual audio
    const gridUnit = beatDur * 0.25;
    const gridPos = Math.round((rawTime - offset) / gridUnit) * gridUnit + offset;
    const time = Math.abs(gridPos - rawTime) < 0.032 ? gridPos : rawTime;
    const sec = getSectionAt(sections, time);
    candidates.push({
      time,
      lane,
      type,
      duration: holdSec,
      intensity: Math.max(0.35, Math.min(1, intensity)),
      priority,
      isDrop: sec === 'drop',
    });
  };

  // Kicks -> Center Electric Blue (Lane 1) or Purple (Lane 0) on heavy groove alternations
  kickOnsets.forEach((o, idx) => {
    const sec = getSectionAt(sections, o.time);
    const lane: 0 | 1 | 2 = sec === 'drop' && idx % 4 === 3 ? 0 : 1;
    pushCandidate(o.time, 'kick', lane, 0.65 + o.strength * 0.35, 5);
  });

  // Snares / Claps -> Magenta (Lane 2) alternating cleanly with Purple (Lane 0)
  snareOnsets.forEach((o, idx) => {
    const lane: 0 | 1 | 2 = idx % 2 === 0 ? 2 : 0;
    pushCandidate(o.time, 'snare', lane, 0.6 + o.strength * 0.4, 4);
  });

  // Bass & 808 -> Purple (Lane 0) with sustained ribbon tails when low-end persists
  bassOnsets.forEach((o) => {
    let sustainFrames = 0;
    const fStart = o.frame;
    const thresh = bass[fStart] * 0.56;
    while (
      fStart + sustainFrames < bass.length &&
      bass[fStart + sustainFrames] > thresh &&
      sustainFrames < frameRate * 1.4
    ) {
      sustainFrames++;
    }
    const holdDur = sustainFrames / frameRate;
    const validHold = holdDur >= Math.max(0.34, beatDur * 0.85) ? Math.min(1.15, holdDur - 0.1) : 0;
    pushCandidate(o.time, 'bass', 0, 0.55 + o.strength * 0.4, 3, validHold);
  });

  // Melodic accents mapped across 3 lanes by spectral pitch centroid contour
  melodyOnsets.forEach((o) => {
    const c = centroidRaw[o.frame];
    const t = Math.max(0, Math.min(1, (c - 420) / 1600));
    const lane = Math.min(2, Math.floor(t * 3)) as 0 | 1 | 2;
    pushCandidate(o.time, 'melody', lane, 0.48 + o.strength * 0.42, 2);
  });

  // Hi-hats -> Crisp fast accents on Magenta (Lane 2) during energetic sections
  hihatOnsets.forEach((o) => {
    const sec = getSectionAt(sections, o.time);
    if (sec === 'intro' || sec === 'outro') {
      if (o.strength < 0.72) return;
    }
    pushCandidate(o.time, 'hihat', 2, 0.4 + o.strength * 0.42, 1);
  });

  // Sort chronologically, deduplicate per lane, cap max 2-note chords for crisp playability
  candidates.sort((a, b) => a.time - b.time || b.priority - a.priority);

  const finalNotes: BeatNote[] = [];
  const laneLastTime = [-10, -10, -10];
  let noteId = 1;

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    const sec = getSectionAt(sections, c.time);
    const minSameLaneGap = sec === 'drop' ? 0.175 : 0.23;

    // Respect active hold notes on same lane
    if (c.time - laneLastTime[c.lane] < minSameLaneGap) continue;

    // Enforce musical spacing: max 2 simultaneous notes on 3-lane highway
    let nearCount = 0;
    let duplicateLane = false;
    for (let j = finalNotes.length - 1; j >= 0; j--) {
      const prev = finalNotes[j];
      if (c.time - prev.time > 0.065) break;
      nearCount++;
      if (prev.lane === c.lane) duplicateLane = true;
    }
    if (duplicateLane) continue;
    const maxChord = sec === 'drop' ? 2 : 1;
    if (nearCount >= maxChord) continue;

    // Thin dense non-drop hi-hats/melodies so difficulty feels awesome and rhythmic
    if (finalNotes.length > 0) {
      const lastAny = finalNotes[finalNotes.length - 1];
      const gap = c.time - lastAny.time;
      const minAnyGap = sec === 'drop' ? Math.max(0.12, beatDur * 0.25) : Math.max(0.16, beatDur * 0.35);
      if (gap > 0.055 && gap < minAnyGap && c.priority < 4) continue;
    }

    finalNotes.push({
      id: noteId++,
      time: c.time,
      lane: c.lane,
      type: c.type,
      duration: c.duration,
      intensity: c.intensity,
      isDrop: c.isDrop,
      hit: false,
      missed: false,
      holding: false,
      holdCompleted: false,
    });
    laneLastTime[c.lane] = c.time + c.duration;
  }

  // Fallback safeguard: ensure even ultra-ambient tracks still produce beat-synced notes
  if (finalNotes.length < Math.max(8, Math.floor(duration * 0.5))) {
    let fallbackLane: 0 | 1 | 2 = 0;
    for (let i = 0; i < beats.length; i++) {
      const bt = beats[i];
      if (bt < 0.2 || bt > duration - 0.35) continue;
      if (!finalNotes.some((n) => Math.abs(n.time - bt) < 0.12)) {
        finalNotes.push({
          id: noteId++,
          time: bt,
          lane: fallbackLane,
          type: i % 2 === 0 ? 'kick' : 'snare',
          duration: 0,
          intensity: 0.72,
          isDrop: getSectionAt(sections, bt) === 'drop',
          hit: false,
          missed: false,
          holding: false,
          holdCompleted: false,
        });
        fallbackLane = ((fallbackLane + 1) % 3) as 0 | 1 | 2;
      }
    }
    finalNotes.sort((a, b) => a.time - b.time);
  }

  // Pre-compute compact 60 Hz real-time visual envelope lookup
  const envelopeStep = 1 / 60;
  const envCount = Math.ceil(duration / envelopeStep) + 1;
  const envelope: AudioEnvelopeFrame[] = new Array(envCount);
  for (let i = 0; i < envCount; i++) {
    const t = i * envelopeStep;
    const f = Math.max(0, Math.min(frameCount - 1, Math.round(t * frameRate)));
    envelope[i] = {
      time: t,
      kick: kick[f],
      bass: bass[f],
      snare: snare[f],
      hihat: hihat[f],
      melody: melody[f],
      rms: rms[f],
    };
  }

  onProgress?.(1, 'Ready!');

  return {
    trackName,
    duration,
    bpm,
    beatOffset: offset,
    beats,
    notes: finalNotes,
    sections,
    envelope,
    envelopeStep,
    isDemo,
  };
}
