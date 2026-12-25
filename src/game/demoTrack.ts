/**
 * Procedural electronic demo track rendered into an AudioBuffer
 * so Beatzone Rhythm is immediately playable with rich kicks, 808s,
 * snares, hi-hats, melodic arpeggios, buildup, and drop.
 *
 * When a user uploads their own audio file, that exact unmodified file
 * completely replaces this demo track.
 */
export const DEMO_TRACK_NAME = 'NEON PULSE (DEMO — 128 BPM)';

export async function renderDemoTrackBuffer(ctx: BaseAudioContext): Promise<AudioBuffer> {
  const bpm = 128;
  const beatDur = 60 / bpm; // 0.46875 s
  const totalBeats = 128; // ~60 seconds, punchy complete song arc
  const duration = totalBeats * beatDur + 1.5;
  const sampleRate = ctx.sampleRate;
  const offline = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);

  // Master compressor/limiter for clean punchy electronic mix
  const master = offline.createGain();
  master.gain.value = 0.78;
  const comp = offline.createDynamicsCompressor();
  comp.threshold.value = -10;
  comp.knee.value = 12;
  comp.ratio.value = 4;
  comp.attack.value = 0.004;
  comp.release.value = 0.12;
  master.connect(comp);
  comp.connect(offline.destination);

  // Pre-bake reusable white noise buffer for snare/hihat/riser
  const noiseLen = Math.floor(sampleRate * 0.5);
  const noiseBuf = offline.createBuffer(1, noiseLen, sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < noiseLen; i++) {
    nd[i] = Math.random() * 2 - 1;
  }

  const midiToFreq = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

  // Minor pentatonic / synthwave progression: F#m - D - A - E
  const bassRoots = [42, 42, 38, 38, 45, 45, 40, 40];
  const arpChords = [
    [66, 69, 73, 78],
    [62, 66, 69, 74],
    [69, 73, 76, 81],
    [64, 68, 71, 76],
  ];

  const scheduleKick = (time: number, gainLevel = 1.0) => {
    const osc = offline.createOscillator();
    const g = offline.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(155, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.085);
    osc.frequency.exponentialRampToValueAtTime(32, time + 0.24);
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(0.82 * gainLevel, time + 0.005);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.28);
    osc.connect(g);
    g.connect(master);
    osc.start(time);
    osc.stop(time + 0.3);
  };

  const scheduleBass808 = (time: number, freq: number, dur: number, level = 0.42) => {
    const osc = offline.createOscillator();
    const sub = offline.createOscillator();
    const filt = offline.createBiquadFilter();
    const g = offline.createGain();
    osc.type = 'sawtooth';
    sub.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    sub.frequency.setValueAtTime(freq, time);
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(520, time);
    filt.frequency.exponentialRampToValueAtTime(150, time + dur);
    filt.Q.value = 3.2;

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(level, time + 0.012);
    g.gain.setValueAtTime(level * 0.85, time + dur * 0.72);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filt);
    sub.connect(filt);
    filt.connect(g);
    g.connect(master);
    osc.start(time);
    sub.start(time);
    osc.stop(time + dur + 0.02);
    sub.stop(time + dur + 0.02);
  };

  const scheduleSnare = (time: number, level = 0.45) => {
    // Noise snap
    const src = offline.createBufferSource();
    src.buffer = noiseBuf;
    const bp = offline.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, time);
    bp.Q.value = 1.1;
    const ng = offline.createGain();
    ng.gain.setValueAtTime(0.001, time);
    ng.gain.linearRampToValueAtTime(level, time + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(master);
    src.start(time);
    src.stop(time + 0.18);

    // Body tone
    const osc = offline.createOscillator();
    const og = offline.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.07);
    og.gain.setValueAtTime(level * 0.65, time);
    og.gain.exponentialRampToValueAtTime(0.001, time + 0.09);
    osc.connect(og);
    og.connect(master);
    osc.start(time);
    osc.stop(time + 0.11);
  };

  const scheduleHat = (time: number, open = false, level = 0.16) => {
    const src = offline.createBufferSource();
    src.buffer = noiseBuf;
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(open ? 6800 : 8800, time);
    const g = offline.createGain();
    g.gain.setValueAtTime(level, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + (open ? 0.14 : 0.045));
    src.connect(hp);
    hp.connect(g);
    g.connect(master);
    src.start(time);
    src.stop(time + (open ? 0.16 : 0.055));
  };

  const scheduleSynthPluck = (time: number, freq: number, dur: number, level = 0.2, bright = 2400) => {
    const osc1 = offline.createOscillator();
    const osc2 = offline.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'square';
    osc1.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.004, time);
    const filt = offline.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(bright, time);
    filt.frequency.exponentialRampToValueAtTime(420, time + dur);
    filt.Q.value = 2.0;

    const g = offline.createGain();
    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(level, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc1.connect(filt);
    osc2.connect(filt);
    filt.connect(g);
    g.connect(master);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  };

  const startOffset = 0.25;

  for (let b = 0; b < totalBeats; b++) {
    const t = startOffset + b * beatDur;
    const bar = Math.floor(b / 4);
    const beatInBar = b % 4;

    const isIntro = b < 16;
    const isVerse = b >= 16 && b < 48;
    const isBuildup = b >= 48 && b < 64;
    const isDrop = b >= 64 && b < 112;
    const isOutro = b >= 112;

    const chordIdx = bar % arpChords.length;
    const chord = arpChords[chordIdx];
    const rootMidi = bassRoots[bar % bassRoots.length];

    // KICK
    if (isVerse || isDrop) {
      scheduleKick(t, isDrop ? 1.05 : 0.85);
    } else if (isIntro && beatInBar === 0) {
      scheduleKick(t, 0.55);
    } else if (isBuildup) {
      if (b < 56 && beatInBar % 2 === 0) scheduleKick(t, 0.72);
      else if (b >= 56 && b < 62) {
        scheduleKick(t, 0.78);
        scheduleKick(t + beatDur * 0.5, 0.62);
      }
    } else if (isOutro && beatInBar % 2 === 0) {
      scheduleKick(t, 0.5);
    }

    // SNARE / CLAP
    if ((isVerse || isDrop) && (beatInBar === 1 || beatInBar === 3)) {
      scheduleSnare(t, isDrop ? 0.52 : 0.36);
    }
    if (isBuildup) {
      if (b >= 48 && b < 56 && (beatInBar === 1 || beatInBar === 3)) {
        scheduleSnare(t, 0.34);
      } else if (b >= 56 && b < 62) {
        scheduleSnare(t, 0.36);
        scheduleSnare(t + beatDur * 0.5, 0.28);
      } else if (b === 62) {
        for (let s = 0; s < 4; s++) {
          scheduleSnare(t + s * beatDur * 0.25, 0.26 + s * 0.06);
        }
      }
    }

    // HI-HATS
    if (isIntro && b >= 8) {
      scheduleHat(t + beatDur * 0.5, false, 0.11);
    } else if (isVerse) {
      scheduleHat(t + beatDur * 0.5, beatInBar === 3, 0.14);
      if (beatInBar % 2 === 1) scheduleHat(t + beatDur * 0.75, false, 0.09);
    } else if (isDrop) {
      scheduleHat(t, false, 0.11);
      scheduleHat(t + beatDur * 0.25, false, 0.09);
      scheduleHat(t + beatDur * 0.5, beatInBar === 1 || beatInBar === 3, 0.19);
      scheduleHat(t + beatDur * 0.75, false, 0.12);
    }

    // BASS & 808
    if (isVerse) {
      if (beatInBar === 0 || beatInBar === 2) {
        scheduleBass808(t, midiToFreq(rootMidi), beatDur * 0.9, 0.34);
      }
    } else if (isDrop) {
      scheduleBass808(t, midiToFreq(rootMidi), beatDur * 0.44, 0.44);
      scheduleBass808(t + beatDur * 0.5, midiToFreq(rootMidi + (beatInBar === 3 ? 3 : 0)), beatDur * 0.42, 0.38);
    } else if (isOutro && beatInBar === 0) {
      scheduleBass808(t, midiToFreq(rootMidi), beatDur * 2.2, 0.25);
    }

    // MELODIC ARP / LEAD
    if (isIntro) {
      const note = chord[beatInBar % chord.length];
      scheduleSynthPluck(t, midiToFreq(note), beatDur * 0.65, 0.12, 1600);
    } else if (isVerse) {
      scheduleSynthPluck(t, midiToFreq(chord[beatInBar % chord.length]), beatDur * 0.45, 0.16, 2200);
      scheduleSynthPluck(t + beatDur * 0.5, midiToFreq(chord[(beatInBar + 2) % chord.length]), beatDur * 0.38, 0.12, 1900);
    } else if (isBuildup && b < 63) {
      const pitchShift = Math.floor((b - 48) / 2);
      const note = chord[beatInBar % chord.length] + Math.min(pitchShift, 7);
      scheduleSynthPluck(t, midiToFreq(note), beatDur * 0.3, 0.15 + (b - 48) * 0.008, 1800 + (b - 48) * 260);
      scheduleSynthPluck(t + beatDur * 0.5, midiToFreq(note + 5), beatDur * 0.25, 0.14, 2400 + (b - 48) * 240);
    } else if (isDrop) {
      const pattern = [0, 2, 1, 3, 2, 3, 1, 2];
      const n1 = chord[pattern[(beatInBar * 2) % pattern.length]] + 12;
      const n2 = chord[pattern[(beatInBar * 2 + 1) % pattern.length]] + 12;
      scheduleSynthPluck(t, midiToFreq(n1), beatDur * 0.42, 0.21, 4600);
      scheduleSynthPluck(t + beatDur * 0.5, midiToFreq(n2), beatDur * 0.36, 0.17, 3800);
      if (beatInBar === 0) {
        scheduleSynthPluck(t, midiToFreq(chord[0]), beatDur * 1.4, 0.13, 3000);
      }
    } else if (isOutro) {
      const note = chord[beatInBar % chord.length];
      const fade = Math.max(0.03, 0.14 * (1 - (b - 112) / 16));
      scheduleSynthPluck(t, midiToFreq(note), beatDur * 0.7, fade, 1400);
    }
  }

  return await offline.startRendering();
}
