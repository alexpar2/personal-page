// Web Audio playback clock, live spectrum/beat-pulse queries, sidechain ducking & procedural tactile SFX

import { CONFIG } from '../config.js';
import { createRNG } from '../rng.js';

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function findLastNumberIndex(arr, t) {
  if (!arr || arr.length === 0) return -1;
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function findLastEventIndex(arr, t) {
  if (!arr || arr.length === 0) return -1;
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function nearestNumberDelta(arr, t) {
  if (!arr || arr.length === 0) return Infinity;
  const idx = findLastNumberIndex(arr, t);
  let best = Infinity;
  if (idx >= 0) {
    best = t - arr[idx];
  }
  if (idx + 1 < arr.length) {
    const nextDelta = t - arr[idx + 1];
    if (Math.abs(nextDelta) < Math.abs(best)) {
      best = nextDelta;
    }
  }
  return best;
}

function nearestEventDelta(arr, t) {
  if (!arr || arr.length === 0) return Infinity;
  const idx = findLastEventIndex(arr, t);
  let best = Infinity;
  if (idx >= 0) {
    best = t - arr[idx].time;
  }
  if (idx + 1 < arr.length) {
    const nextDelta = t - arr[idx + 1].time;
    if (Math.abs(nextDelta) < Math.abs(best)) {
      best = nextDelta;
    }
  }
  return best;
}

// Major pentatonic semitone steps spanning 2+ octaves for melodic combo escalation
const PENTATONIC_STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.musicGain = null;
    this.duckGain = null;
    this.sfxGain = null;
    this.sfxBus = null;
    this.analyser = null;
    this.noiseBuffer = null;
    this._defaultSpectrumBuf = null;

    this._musicVolume = 0.8;
    this._sfxVolume = 0.9;
    this._audioOffsetSec = 0; // User hardware latency offset (0ms default; enemy motion lead & engine bias are automatic)
    this._engineOffsetSec = 0; // Automatic per-engine calibration from CONFIG.ENGINE_CALIBRATION_MS

    this.audioBuffer = null;
    this.beatmap = null;
    this.sourceNode = null;

    this.isPlaying = false;
    this.isPaused = false;
    this._songEnded = false;
    this.startCtxTime = 0;
    this.pauseOffsetSec = 0;
    this._playToken = 0;
    this._lastHoverSfxAt = 0;
  }

  /**
   * Lazily initializes and resumes the Web Audio graph safely inside user gestures.
   */
  ensureContext() {
    if (!this.ctx) {
      const AudioCtx =
        typeof window !== 'undefined'
          ? window.AudioContext || window.webkitAudioContext
          : null;
      if (!AudioCtx) return null;

      let ctx;
      try {
        ctx = new AudioCtx({ latencyHint: 'interactive' });
      } catch {
        ctx = new AudioCtx();
      }
      this.ctx = ctx;

      // Music chain: sourceNode -> duckGain -> analyser -> musicGain -> destination
      this.duckGain = ctx.createGain();
      this.duckGain.gain.value = 1.0;

      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.78;
      this._defaultSpectrumBuf = new Uint8Array(this.analyser.frequencyBinCount);

      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = this._musicVolume;

      this.duckGain.connect(this.analyser);
      this.analyser.connect(this.musicGain);
      this.musicGain.connect(ctx.destination);

      // SFX chain: procedural nodes -> sfxBus (punchy compressor) -> sfxGain -> destination
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -6;
      comp.knee.value = 10;
      comp.ratio.value = 4;
      comp.attack.value = 0.003;
      comp.release.value = 0.09;

      this.sfxGain = ctx.createGain();
      this.sfxGain.gain.value = this._sfxVolume;

      comp.connect(this.sfxGain);
      this.sfxGain.connect(ctx.destination);
      this.sfxBus = comp;

      // Pre-generate 1.5s deterministic white noise buffer for zero-alloc percussive bursts
      const sr = ctx.sampleRate || 44100;
      const noiseLen = Math.floor(sr * 1.5);
      const nb = ctx.createBuffer(1, noiseLen, sr);
      const data = nb.getChannelData(0);
      const rng = createRNG(0x5f3759df);
      for (let i = 0; i < noiseLen; i++) {
        data[i] = rng.next() * 2 - 1;
      }
      this.noiseBuffer = nb;
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    return this.ctx;
  }

  async ensureContextReady() {
    const ctx = this.ensureContext();
    if (!ctx) return null;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch (_) {
        // Ignore autoplay rejection
      }
    }
    return ctx;
  }

  // --- Volume Controls ---

  setMusicVolume(v) {
    this._musicVolume = clamp(Number.isFinite(v) ? v : 0.8, 0, 1);
    if (this.ctx && this.musicGain) {
      this.musicGain.gain.setTargetAtTime(this._musicVolume, this.ctx.currentTime, 0.015);
    }
  }

  setSfxVolume(v) {
    this._sfxVolume = clamp(Number.isFinite(v) ? v : 0.9, 0, 1);
    if (this.ctx && this.sfxGain) {
      this.sfxGain.gain.setTargetAtTime(this._sfxVolume, this.ctx.currentTime, 0.015);
    }
  }

  getMusicVolume() {
    return this._musicVolume;
  }

  getSfxVolume() {
    return this._sfxVolume;
  }

  setAudioOffsetMs(ms) {
    const clampedMs = clamp(Number(ms) || 0, -150, 150);
    this._audioOffsetSec = clampedMs / 1000;
  }

  getAudioOffsetMs() {
    return Math.round(this._audioOffsetSec * 1000);
  }

  // --- Song Playback & Clock ---

  _teardownSource() {
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null;
        this.sourceNode.stop(0);
      } catch (_) {
        // Ignore if already stopped
      }
      try {
        this.sourceNode.disconnect();
      } catch (_) {
        // Ignore
      }
      this.sourceNode = null;
    }
  }

  _spawnSourceAt(offsetSec) {
    if (!this.ctx || !this.audioBuffer) return;
    const duration = this.audioBuffer.duration;
    const safeOffset = clamp(offsetSec, 0, Math.max(0, duration - 0.005));

    const source = this.ctx.createBufferSource();
    source.buffer = this.audioBuffer;
    source.connect(this.duckGain);

    const token = ++this._playToken;
    source.onended = () => {
      if (this._playToken === token && this.isPlaying && !this.isPaused) {
        this.isPlaying = false;
        this._songEnded = true;
        this.pauseOffsetSec = duration;
      }
    };

    // Sample-accurate scheduled start (+80ms future anchor) eliminates random OS/quantum start jitter between runs!
    const leadInSec = 0.08;
    const startAt = this.ctx.currentTime + leadInSec;
    this.startCtxTime = startAt - safeOffset;
    this.pauseOffsetSec = safeOffset;
    this.isPlaying = true;
    this.isPaused = false;
    this._songEnded = false;

    source.start(startAt, safeOffset);
    this.sourceNode = source;
  }

  startSong(audioBuffer, beatmap, offsetSec = 0) {
    const ctx = this.ensureContext();
    if (!ctx || !audioBuffer) return;

    this._playToken++;
    this._teardownSource();

    this.audioBuffer = audioBuffer;
    this.beatmap = beatmap || null;
    const engMs = CONFIG.ENGINE_CALIBRATION_MS?.[beatmap?.beatEngine] ?? 0;
    this._engineOffsetSec = engMs / 1000;

    // Reset ducking cleanly
    const now = ctx.currentTime;
    this.duckGain.gain.cancelScheduledValues(now);
    this.duckGain.gain.setValueAtTime(1.0, now);

    this._spawnSourceAt(offsetSec);
  }

  pauseSong() {
    if (!this.isPlaying || this.isPaused || !this.ctx) return;
    this.pauseOffsetSec = this.getSongTime();
    this._playToken++;
    this._teardownSource();
    this.isPlaying = false;
    this.isPaused = true;
  }

  resumeSong() {
    if (!this.isPaused || !this.audioBuffer) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (this.pauseOffsetSec >= this.audioBuffer.duration - 0.02) {
      this.isPaused = false;
      this.isPlaying = false;
      this._songEnded = true;
      return;
    }

    this._spawnSourceAt(this.pauseOffsetSec);
  }

  stopSong() {
    this._playToken++;
    this._teardownSource();
    this.isPlaying = false;
    this.isPaused = false;
    this._songEnded = false;
    this.pauseOffsetSec = 0;

    if (this.ctx && this.duckGain) {
      const now = this.ctx.currentTime;
      this.duckGain.gain.cancelScheduledValues(now);
      this.duckGain.gain.setValueAtTime(1.0, now);
    }
  }

  getSongTime() {
    const duration = this.audioBuffer
      ? this.audioBuffer.duration
      : this.beatmap
        ? this.beatmap.duration
        : 0;
    if (duration <= 0) return 0;
    if (this._songEnded) return duration;

    if (this.isPaused || !this.isPlaying || !this.ctx) {
      return clamp(this.pauseOffsetSec, 0, duration);
    }

    // Use hardware speaker output timestamp (getOutputTimestamp) for sub-millisecond, jitter-free sync!
    let speakerCtxTime;
    if (typeof this.ctx.getOutputTimestamp === 'function') {
      const ts = this.ctx.getOutputTimestamp();
      if (ts && typeof ts.contextTime === 'number' && ts.contextTime > 0 && typeof ts.performanceTime === 'number' && ts.performanceTime > 0) {
        const perfNow = typeof performance !== 'undefined' ? performance.now() : ts.performanceTime;
        const interp = clamp((perfNow - ts.performanceTime) / 1000, -0.05, 0.08);
        speakerCtxTime = ts.contextTime + interp;
      }
    }
    if (speakerCtxTime === undefined) {
      const hwLatency = clamp(
        (Number(this.ctx.baseLatency) || 0) + (Number(this.ctx.outputLatency) || 0),
        0,
        0.12
      );
      speakerCtxTime = this.ctx.currentTime - hwLatency;
    }

    const elapsed = speakerCtxTime - this.startCtxTime + this._engineOffsetSec + this._audioOffsetSec;
    if (elapsed <= 0) {
      return clamp(this.pauseOffsetSec, 0, duration);
    }
    if (elapsed >= duration) {
      this._songEnded = true;
      this.isPlaying = false;
      this.pauseOffsetSec = duration;
      return duration;
    }
    return clamp(elapsed, 0, duration);
  }

  isSongEnded() {
    this.getSongTime();
    return this._songEnded;
  }

  // --- Spectrum, Beat Pulses & Beat Accuracy ---

  getLiveSpectrum(targetUint8Array) {
    const out = targetUint8Array || this._defaultSpectrumBuf;
    if (!out) return null;

    if (this.analyser && this.isPlaying && !this.isPaused) {
      this.analyser.getByteFrequencyData(out);
    } else {
      out.fill(0);
    }
    return out;
  }

  getBeatPulse(songTime = this.getSongTime()) {
    const bm = this.beatmap;
    if (!bm) {
      return { beatPulse: 0, kickPulse: 0, snarePulse: 0 };
    }

    let beatPulse = 0;
    const bIdx = findLastNumberIndex(bm.beats, songTime + 0.01);
    if (bIdx >= 0) {
      const dt = Math.max(0, songTime - bm.beats[bIdx]);
      beatPulse = dt < 0.6 ? Math.exp(-dt / 0.115) : 0;
    }

    let kickPulse = 0;
    const kIdx = findLastEventIndex(bm.kicks, songTime + 0.01);
    if (kIdx >= 0) {
      const ev = bm.kicks[kIdx];
      const dt = Math.max(0, songTime - ev.time);
      if (dt < 0.6) {
        kickPulse = clamp((0.45 + 0.55 * ev.strength) * Math.exp(-dt / 0.105), 0, 1);
      }
    }

    let snarePulse = 0;
    const sIdx = findLastEventIndex(bm.snares, songTime + 0.01);
    if (sIdx >= 0) {
      const ev = bm.snares[sIdx];
      const dt = Math.max(0, songTime - ev.time);
      if (dt < 0.6) {
        snarePulse = clamp((0.45 + 0.55 * ev.strength) * Math.exp(-dt / 0.095), 0, 1);
      }
    }

    return {
      beatPulse: clamp(beatPulse, 0, 1),
      kickPulse,
      snarePulse
    };
  }

  checkBeatAccuracy(songTime = this.getSongTime(), extraBeatEvents = null, windowMult = 1) {
    const bm = this.beatmap;
    if (!bm) {
      return { isOnBeat: false, deltaMs: 999, band: null };
    }

    // Strict check against the song's true Beat Grid (and active enemy beat grid in Hardcore 2x).
    // For songs <= 120 BPM, exact half-beats (perfectly between two beats) ALSO count as PERFECT
    // so players can cleanly bat alternative enemies on contratiempo and feel turn-based rhythm!
    // (For songs > 120 BPM, enemy cadence is already halved so bm.beats already includes half-beats.)
    let bestDelta = nearestNumberDelta(bm.beats, songTime);
    if (Array.isArray(extraBeatEvents) && extraBeatEvents.length > 0) {
      const dEnemy = nearestEventDelta(extraBeatEvents, songTime);
      if (Math.abs(dEnemy) < Math.abs(bestDelta)) {
        bestDelta = dEnemy;
      }
    }
    const bpm = Number(bm.bpm) || 120;
    if (bpm <= CONFIG.ENEMY_FAST_BPM_THRESHOLD && Array.isArray(bm.beats) && bm.beats.length > 0) {
      const bIdx = findLastNumberIndex(bm.beats, songTime);
      const iv = Number(bm.beatInterval) || 60 / bpm;
      let dHalf = Infinity;
      if (bIdx >= 0) {
        const t0 = bm.beats[bIdx];
        const t1 = bIdx + 1 < bm.beats.length ? bm.beats[bIdx + 1] : t0 + iv;
        dHalf = songTime - 0.5 * (t0 + t1);
      } else {
        dHalf = songTime - (bm.beats[0] - 0.5 * iv);
      }
      if (Math.abs(dHalf) < Math.abs(bestDelta)) {
        bestDelta = dHalf;
      }
    }
    const bestBand = 'beat';

    if (!Number.isFinite(bestDelta)) {
      return { isOnBeat: false, deltaMs: 999, band: null };
    }

    const deltaMs = Math.round(bestDelta * 1000);
    const effWindow = CONFIG.ON_BEAT_WINDOW_SEC * Math.max(0.5, Number(windowMult) || 1);
    if (Math.abs(bestDelta) <= effWindow) {
      return { isOnBeat: true, deltaMs, band: bestBand };
    }
    return { isOnBeat: false, deltaMs, band: null };
  }

  /**
   * Smooth click-free AudioParam sidechain ducking on music bus so impacts punch right through!
   */
  duckMusic(dipGain = 0.68, holdSec = 0.045, releaseSec = 0.09) {
    if (!this.ctx || !this.duckGain) return;
    const now = this.ctx.currentTime;
    const param = this.duckGain.gain;
    const current = clamp(param.value, 0.05, 1.0);
    const targetDip = Math.min(current, clamp(dipGain, 0.05, 1.0));

    if (typeof param.cancelAndHoldAtTime === 'function') {
      param.cancelAndHoldAtTime(now);
    } else {
      param.cancelScheduledValues(now);
      param.setValueAtTime(current, now);
    }

    const attackEnd = now + 0.006;
    const holdEnd = attackEnd + Math.max(0, holdSec);
    const releaseEnd = holdEnd + Math.max(0.025, releaseSec);

    param.linearRampToValueAtTime(targetDip, attackEnd);
    param.setValueAtTime(targetDip, holdEnd);
    param.linearRampToValueAtTime(1.0, releaseEnd);
  }

  // --- Internal Procedural Synthesis Helpers ---

  _playNoiseBurst({
    timeOffset = 0,
    duration = 0.07,
    filterType = 'bandpass',
    freqStart = 1200,
    freqEnd = 1200,
    q = 1.6,
    gain = 0.35
  }) {
    const ctx = this.ensureContext();
    if (!ctx || !this.noiseBuffer) return;

    const t0 = ctx.currentTime + timeOffset;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.setValueAtTime(q, t0);
    filter.frequency.setValueAtTime(Math.max(40, freqStart), t0);
    if (freqEnd !== freqStart) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), t0 + duration);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.001, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + Math.min(0.005, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(this.sfxBus);

    // Random offset into noise buffer so repeated hits never phase-comb identically
    const maxOffset = Math.max(0, this.noiseBuffer.duration - duration - 0.05);
    const randOffset = ((t0 * 97.13) % 1) * maxOffset;
    src.start(t0, randOffset, duration + 0.015);
    src.stop(t0 + duration + 0.02);
  }

  _playTone({
    timeOffset = 0,
    duration = 0.12,
    type = 'triangle',
    freqStart = 440,
    freqMid = null,
    freqEnd = null,
    gain = 0.3,
    attack = 0.004
  }) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const t0 = ctx.currentTime + timeOffset;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), t0);
    if (freqMid !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqMid), t0 + duration * 0.38);
    }
    if (freqEnd !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, t0);
    env.gain.linearRampToValueAtTime(gain, t0 + Math.min(attack, duration * 0.4));
    env.gain.exponentialRampToValueAtTime(0.0008, t0 + duration);

    osc.connect(env);
    env.connect(this.sfxBus);

    osc.start(t0);
    osc.stop(t0 + duration + 0.015);
  }

  // --- Procedural Tactile SFX ---

  playSwing(dir = 'right', feverLevel = 0) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    let fStart = 680;
    let fEnd = 1480;
    if (dir === 'up') {
      fStart = 920;
      fEnd = 2150;
    } else if (dir === 'down_air' || dir === 'down_crouch') {
      fStart = 1450;
      fEnd = 520;
    } else if (dir === 'left') {
      fStart = 760;
      fEnd = 1360;
    }

    this._playNoiseBurst({
      duration: 0.082,
      filterType: 'bandpass',
      freqStart: fStart,
      freqEnd: fEnd,
      q: 2.1,
      gain: 0.28 + Math.min(2, feverLevel) * 0.05
    });

    if (feverLevel > 0) {
      // Neon plasma bat whip shimmer
      this._playTone({
        duration: 0.075,
        type: 'sine',
        freqStart: dir === 'up' ? 620 : 520,
        freqEnd: dir === 'down_air' || dir === 'down_crouch' ? 310 : 880,
        gain: 0.1 + Math.min(2, feverLevel) * 0.04
      });
    }
  }

  playBatHit({ combo = 1, isOnBeat = false, feverLevel = 0, dir = 'right' } = {}) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.duckMusic(isOnBeat ? 0.58 : 0.68, 0.045, 0.09);

    // Layer 1: Punchy pitch-swept sub-bass thump (175Hz -> 44Hz in 0.07s)
    this._playTone({
      duration: 0.095,
      type: 'sine',
      freqStart: 175,
      freqMid: 68,
      freqEnd: 44,
      gain: isOnBeat ? 0.72 : 0.58,
      attack: 0.002
    });
    this._playTone({
      duration: 0.07,
      type: 'triangle',
      freqStart: 175,
      freqEnd: 44,
      gain: 0.34,
      attack: 0.002
    });

    // Layer 2: Crisp wooden/neon bat crack (bandpass noise burst + short transient click)
    const dirPitch = dir === 'up' ? 1.12 : dir === 'down_air' || dir === 'down_crouch' ? 0.92 : 1.0;
    this._playNoiseBurst({
      duration: 0.048,
      filterType: 'bandpass',
      freqStart: 2300 * dirPitch,
      freqEnd: 1350 * dirPitch,
      q: 2.3,
      gain: isOnBeat ? 0.54 : 0.44
    });
    this._playTone({
      duration: 0.018,
      type: 'square',
      freqStart: 960 * dirPitch,
      freqEnd: 290 * dirPitch,
      gain: 0.24,
      attack: 0.001
    });

    // Layer 3: Bright harmonic synth tone climbing a major pentatonic scale across 2 octaves with combo
    const stepIdx = (Math.max(1, Math.floor(combo)) - 1) % PENTATONIC_STEPS.length;
    const semitones = PENTATONIC_STEPS[stepIdx];
    const rootHz = 349.23 * Math.pow(2, semitones / 12); // F4 major pentatonic / Ab major

    this._playTone({
      duration: isOnBeat ? 0.165 : 0.125,
      type: 'triangle',
      freqStart: rootHz * 1.015,
      freqEnd: rootHz,
      gain: 0.26,
      attack: 0.003
    });

    // Extra shimmering fifth & octave chime on PERFECT BEAT or active FEVER!
    if (isOnBeat || feverLevel > 0) {
      this._playTone({
        timeOffset: 0.008,
        duration: 0.19,
        type: 'sine',
        freqStart: rootHz * 1.498, // Perfect fifth
        freqEnd: rootHz * 1.5,
        gain: isOnBeat ? 0.22 : 0.14,
        attack: 0.003
      });
      this._playTone({
        timeOffset: 0.016,
        duration: 0.22,
        type: 'triangle',
        freqStart: rootHz * 2.0, // Octave shimmer
        freqEnd: rootHz * 2.01,
        gain: isOnBeat ? 0.24 : 0.15,
        attack: 0.003
      });
      if (feverLevel >= 2) {
        // Overdrive sparkle harmonic
        this._playTone({
          timeOffset: 0.028,
          duration: 0.18,
          type: 'sine',
          freqStart: rootHz * 3.0,
          freqEnd: rootHz * 3.02,
          gain: 0.14,
          attack: 0.003
        });
      }
    }
  }

  playDominoKill(chainDepth = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.duckMusic(0.74, 0.028, 0.065);

    const clampedDepth = clamp(chainDepth, 1, 12);
    const pitchMult = Math.pow(2, ((clampedDepth - 1) * 1.75) / 12);
    const baseHz = 430 * pitchMult;

    // Bowling-pin hollow knock + upward ricochet pop!
    this._playTone({
      duration: 0.085,
      type: 'triangle',
      freqStart: baseHz * 0.78,
      freqMid: baseHz * 1.32,
      freqEnd: baseHz * 1.06,
      gain: 0.38,
      attack: 0.002
    });
    this._playTone({
      timeOffset: 0.006,
      duration: 0.11,
      type: 'sine',
      freqStart: baseHz * 1.62,
      freqEnd: baseHz * 2.0,
      gain: 0.22,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.032,
      filterType: 'bandpass',
      freqStart: 1750 * pitchMult,
      freqEnd: 1100 * pitchMult,
      q: 3.0,
      gain: 0.26
    });
  }

  playCrateBreak() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Low crate thump + staggered woody cracks + neon splinter sparkle
    this._playTone({
      duration: 0.09,
      type: 'triangle',
      freqStart: 145,
      freqEnd: 54,
      gain: 0.44,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.075,
      filterType: 'bandpass',
      freqStart: 780,
      freqEnd: 420,
      q: 1.8,
      gain: 0.42
    });
    this._playNoiseBurst({
      timeOffset: 0.02,
      duration: 0.095,
      filterType: 'bandpass',
      freqStart: 1950,
      freqEnd: 980,
      q: 2.2,
      gain: 0.34
    });
    this._playNoiseBurst({
      timeOffset: 0.012,
      duration: 0.11,
      filterType: 'highpass',
      freqStart: 4200,
      freqEnd: 5800,
      q: 1.0,
      gain: 0.18
    });
  }

  playJump() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Cute snappy upward cartoon synth boing
    this._playTone({
      duration: 0.105,
      type: 'triangle',
      freqStart: 220,
      freqMid: 285,
      freqEnd: 565,
      gain: 0.26,
      attack: 0.004
    });
    this._playTone({
      duration: 0.075,
      type: 'sine',
      freqStart: 440,
      freqEnd: 860,
      gain: 0.11,
      attack: 0.005
    });
  }

  playAirJump() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Sparkly cyan double-jump synth chime earned from flying enemies
    this._playTone({
      duration: 0.11,
      type: 'sine',
      freqStart: 420,
      freqMid: 680,
      freqEnd: 1120,
      gain: 0.24,
      attack: 0.003
    });
    this._playTone({
      duration: 0.08,
      type: 'triangle',
      freqStart: 840,
      freqEnd: 1480,
      gain: 0.12,
      attack: 0.004
    });
  }

  playBonusTarget() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Sparkling golden arcade arpeggio for high-altitude Golden Bonus Target!
    const notes = [587.33, 739.99, 880, 1174.66]; // D5, F#5, A5, D6
    notes.forEach((freq, idx) => {
      this._playTone({
        delay: idx * 0.045,
        duration: 0.22,
        type: 'triangle',
        freqStart: freq,
        freqEnd: freq * 1.01,
        gain: 0.22,
        attack: 0.004
      });
    });
    this.duckMusic(0.7, 0.06, 0.12);
  }

  playCrystalBreak() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    // Sparkling crystalline shatter + high shimmer
    const freqs = [1318.5, 1760, 2093, 2637];
    freqs.forEach((f, idx) => {
      this._playTone({
        delay: idx * 0.02,
        duration: 0.14,
        type: 'sine',
        freqStart: f,
        freqEnd: f * 1.12,
        gain: 0.16,
        attack: 0.002
      });
    });
  }

  playMeowSpecial() {
    // Placeholder synthesized "MIAU!" for the Crystal Spin-Flip attack (ready to swap with custom MP3!)
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.24,
      type: 'sawtooth',
      freqStart: 560,
      freqMid: 1080,
      freqEnd: 480,
      gain: 0.24,
      attack: 0.015
    });
    this._playTone({
      duration: 0.22,
      type: 'triangle',
      freqStart: 880,
      freqMid: 1520,
      freqEnd: 690,
      gain: 0.18,
      attack: 0.012
    });
    this.duckMusic(0.72, 0.06, 0.12);
  }

  playLaserCharge(step = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;
    const base = step >= 2 ? 980 : 720;
    this._playTone({
      duration: 0.09,
      type: 'square',
      freqStart: base,
      freqEnd: base * 1.18,
      gain: 0.16,
      attack: 0.003
    });
  }

  playLaserFire() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.30,
      type: 'sawtooth',
      freqStart: 420,
      freqMid: 160,
      freqEnd: 75,
      gain: 0.28,
      attack: 0.004
    });
    this._playTone({
      duration: 0.22,
      type: 'square',
      freqStart: 1200,
      freqEnd: 240,
      gain: 0.14,
      attack: 0.003
    });
    this.duckMusic(0.66, 0.08, 0.14);
  }

  playTrampoline() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.22,
      type: 'triangle',
      freqStart: 180,
      freqMid: 480,
      freqEnd: 920,
      gain: 0.28,
      attack: 0.004
    });
    this._playTone({
      duration: 0.16,
      type: 'sine',
      freqStart: 360,
      freqEnd: 1180,
      gain: 0.15,
      attack: 0.005
    });
  }

  playChargeReady() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.12,
      type: 'sine',
      freqStart: 880,
      freqEnd: 1320,
      gain: 0.20,
      attack: 0.003
    });
  }

  playEnemyShoot() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.13,
      type: 'sawtooth',
      freqStart: 640,
      freqEnd: 220,
      gain: 0.15,
      attack: 0.003
    });
  }

  playWaveSwing() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this._playTone({
      duration: 0.26,
      type: 'sawtooth',
      freqStart: 920,
      freqMid: 520,
      freqEnd: 180,
      gain: 0.24,
      attack: 0.004
    });
    this._playTone({
      duration: 0.22,
      type: 'sine',
      freqStart: 1380,
      freqEnd: 460,
      gain: 0.18,
      attack: 0.004
    });
    this.duckMusic(0.74, 0.05, 0.10);
  }

  playMegaWave() {
    const ctx = this.ensureContext();
    if (!ctx) return;
    this.playMeowSpecial();
    this._playTone({
      duration: 0.55,
      type: 'sine',
      freqStart: 180,
      freqMid: 95,
      freqEnd: 38,
      gain: 0.36,
      attack: 0.005
    });
    this._playTone({
      duration: 0.45,
      type: 'triangle',
      freqStart: 660,
      freqMid: 1320,
      freqEnd: 320,
      gain: 0.24,
      attack: 0.006
    });
    this.duckMusic(0.55, 0.12, 0.25);
  }

  playPogo() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Springy metallic-neon bounce + crisp octave blip
    this._playTone({
      duration: 0.11,
      type: 'sawtooth',
      freqStart: 250,
      freqMid: 490,
      freqEnd: 780,
      gain: 0.2,
      attack: 0.003
    });
    this._playTone({
      timeOffset: 0.026,
      duration: 0.115,
      type: 'triangle',
      freqStart: 1046.5,
      freqEnd: 1396.9,
      gain: 0.28,
      attack: 0.002
    });
  }

  playHurt(livesLeft = 4) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.duckMusic(0.5, 0.08, 0.18);

    // Impactful low buzz
    const dangerBoost = livesLeft <= 1 ? 1.18 : 1.0;
    this._playTone({
      duration: 0.22,
      type: 'sawtooth',
      freqStart: 122,
      freqEnd: 48,
      gain: 0.36 * dangerBoost,
      attack: 0.003
    });
    this._playNoiseBurst({
      duration: 0.12,
      filterType: 'lowpass',
      freqStart: 950,
      freqEnd: 260,
      q: 1.5,
      gain: 0.32
    });

    // Expressive descending cartoon cat-yelp synth sweep ("mrrrow-ow!")
    this._playTone({
      timeOffset: 0.015,
      duration: 0.23,
      type: 'triangle',
      freqStart: 880,
      freqMid: 1080,
      freqEnd: 370,
      gain: 0.28,
      attack: 0.008
    });
    this._playTone({
      timeOffset: 0.02,
      duration: 0.2,
      type: 'sawtooth',
      freqStart: 1760,
      freqMid: 2050,
      freqEnd: 740,
      gain: 0.09,
      attack: 0.008
    });
  }

  playFeverActivate(level = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.duckMusic(0.6, 0.06, 0.16);

    // Hype rising power-chord arpeggio (higher & faster for Overdrive level >= 2)
    const notes =
      level >= 2
        ? [523.25, 659.25, 783.99, 1046.5, 1318.5, 1567.98]
        : [349.23, 440.0, 523.25, 698.46, 880.0];
    const step = level >= 2 ? 0.036 : 0.044;

    for (let i = 0; i < notes.length; i++) {
      const f = notes[i];
      const isLast = i === notes.length - 1;
      this._playTone({
        timeOffset: i * step,
        duration: isLast ? 0.32 : 0.14,
        type: 'sawtooth',
        freqStart: f * 0.99,
        freqEnd: f * 1.005,
        gain: isLast ? 0.24 : 0.18,
        attack: 0.004
      });
      this._playTone({
        timeOffset: i * step,
        duration: isLast ? 0.35 : 0.15,
        type: 'triangle',
        freqStart: f * 1.5, // Power fifth layer
        freqEnd: f * 1.5,
        gain: 0.13,
        attack: 0.004
      });
    }

    this._playNoiseBurst({
      duration: notes.length * step + 0.18,
      filterType: 'bandpass',
      freqStart: 900,
      freqEnd: 5200,
      q: 1.8,
      gain: 0.22
    });
  }

  playPinataSmash() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    this.duckMusic(0.45, 0.15, 0.35);

    // 1) Huge slow-mo cinema bass boom
    this._playTone({
      duration: 0.52,
      type: 'sine',
      freqStart: 155,
      freqMid: 58,
      freqEnd: 31,
      gain: 0.82,
      attack: 0.003
    });
    this._playNoiseBurst({
      duration: 0.22,
      filterType: 'bandpass',
      freqStart: 1650,
      freqEnd: 520,
      q: 1.3,
      gain: 0.55
    });

    // 2) Festive golden bell ring
    const bellPartials = [880, 1318.5, 1760, 2489];
    for (let i = 0; i < bellPartials.length; i++) {
      this._playTone({
        timeOffset: 0.015,
        duration: 0.65 - i * 0.08,
        type: 'sine',
        freqStart: bellPartials[i],
        freqEnd: bellPartials[i] * 0.998,
        gain: 0.24 / (1 + i * 0.45),
        attack: 0.002
      });
    }

    // 3) Sparkling confetti shimmer cascade
    const sparkles = [1046.5, 1174.66, 1396.91, 1567.98, 1760.0, 2093.0, 2349.32, 2793.83];
    for (let i = 0; i < sparkles.length; i++) {
      this._playTone({
        timeOffset: 0.06 + i * 0.048,
        duration: 0.19,
        type: 'triangle',
        freqStart: sparkles[i],
        freqEnd: sparkles[i] * 1.02,
        gain: 0.16,
        attack: 0.003
      });
    }
    this._playNoiseBurst({
      timeOffset: 0.05,
      duration: 0.48,
      filterType: 'highpass',
      freqStart: 5200,
      freqEnd: 7800,
      q: 0.9,
      gain: 0.22
    });
  }

  playVictoryFanfare() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Upbeat celebratory Pop-Neon arcade jingle: F5 - Ab5 - C6 - Bb5 - C6 - F6!
    const melody = [
      { t: 0.0, d: 0.13, f: 698.46 },
      { t: 0.13, d: 0.13, f: 830.61 },
      { t: 0.26, d: 0.14, f: 1046.5 },
      { t: 0.42, d: 0.11, f: 932.33 },
      { t: 0.54, d: 0.14, f: 1046.5 },
      { t: 0.7, d: 0.55, f: 1396.91 }
    ];

    for (let i = 0; i < melody.length; i++) {
      const n = melody[i];
      this._playTone({
        timeOffset: n.t,
        duration: n.d,
        type: 'sawtooth',
        freqStart: n.f * 0.985,
        freqMid: n.f,
        freqEnd: n.f,
        gain: 0.22,
        attack: 0.005
      });
      this._playTone({
        timeOffset: n.t,
        duration: n.d * 1.08,
        type: 'triangle',
        freqStart: n.f * 0.5,
        freqEnd: n.f * 0.5,
        gain: 0.2,
        attack: 0.005
      });
    }

    // Final triumphant major chord harmony hit at t = 0.70s (F major / add9 sparkle!)
    const chord = [349.23, 523.25, 880.0, 1046.5, 1567.98];
    for (let i = 0; i < chord.length; i++) {
      this._playTone({
        timeOffset: 0.7,
        duration: 0.62,
        type: 'triangle',
        freqStart: chord[i],
        freqEnd: chord[i],
        gain: 0.15,
        attack: 0.008
      });
    }
  }

  playGameOver(reason = 'lives') {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (reason === 'scroll' || reason === 'wall') {
      // Extra glitchy static crunch if swallowed by the left noise wall
      this._playNoiseBurst({
        duration: 0.26,
        filterType: 'bandpass',
        freqStart: 2400,
        freqEnd: 240,
        q: 2.5,
        gain: 0.36
      });
    }

    // Dramatic descending motif + vinyl/tape-stop pitch dive
    const notes = [
      { t: 0.0, d: 0.18, f0: 415.3, f1: 392.0 },
      { t: 0.17, d: 0.18, f0: 369.99, f1: 349.23 },
      { t: 0.34, d: 0.55, f0: 311.13, f1: 72.0 } // Tape-stop power-down!
    ];

    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      this._playTone({
        timeOffset: n.t,
        duration: n.d,
        type: 'sawtooth',
        freqStart: n.f0,
        freqEnd: n.f1,
        gain: 0.24,
        attack: 0.006
      });
      this._playTone({
        timeOffset: n.t,
        duration: n.d,
        type: 'triangle',
        freqStart: n.f0 * 0.5,
        freqEnd: Math.max(32, n.f1 * 0.5),
        gain: 0.26,
        attack: 0.006
      });
    }
  }

  // --- Glitchy Pop-Neon Main Menu & UI SFX ---

  playUiHover() {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this._lastHoverSfxAt < 48) return;
    this._lastHoverSfxAt = nowMs;
    if (!this.ctx || this.ctx.state !== 'running') return;

    // Tiny glitchy micro-blip (stepped square chirp + micro static tick)
    const jitter = 0.94 + (((nowMs * 13.7) % 1) * 0.14);
    this._playTone({
      duration: 0.028,
      type: 'square',
      freqStart: 980 * jitter,
      freqEnd: 1520 * jitter,
      gain: 0.055,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.018,
      filterType: 'highpass',
      freqStart: 4800,
      freqEnd: 6800,
      q: 2.0,
      gain: 0.045
    });
  }

  playUiClick() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Snappy glitchy cyber-button press: double-stutter square + bandpass crunch
    this._playTone({
      duration: 0.032,
      type: 'square',
      freqStart: 620,
      freqEnd: 1240,
      gain: 0.13,
      attack: 0.001
    });
    this._playTone({
      timeOffset: 0.022,
      duration: 0.045,
      type: 'sawtooth',
      freqStart: 1480,
      freqEnd: 880,
      gain: 0.10,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.032,
      filterType: 'bandpass',
      freqStart: 3200,
      freqEnd: 1800,
      q: 3.2,
      gain: 0.14
    });
  }

  playUiSwitch(dir = 1) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Glitchy carousel / toggle zip (ascending for +1, descending for -1)
    const up = dir >= 0;
    const f1 = up ? 520 : 1080;
    const f2 = up ? 960 : 620;
    const f3 = up ? 1420 : 410;
    this._playTone({
      duration: 0.03,
      type: 'square',
      freqStart: f1,
      freqEnd: f2,
      gain: 0.12,
      attack: 0.001
    });
    this._playTone({
      timeOffset: 0.026,
      duration: 0.038,
      type: 'sawtooth',
      freqStart: f2 * 1.05,
      freqEnd: f3,
      gain: 0.11,
      attack: 0.001
    });
    this._playNoiseBurst({
      timeOffset: 0.01,
      duration: 0.028,
      filterType: 'bandpass',
      freqStart: up ? 2400 : 3800,
      freqEnd: up ? 4600 : 1600,
      q: 2.6,
      gain: 0.11
    });
  }

  playUiBack() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Glitchy descending data-close blip
    this._playTone({
      duration: 0.04,
      type: 'square',
      freqStart: 780,
      freqEnd: 460,
      gain: 0.12,
      attack: 0.002
    });
    this._playTone({
      timeOffset: 0.034,
      duration: 0.055,
      type: 'sawtooth',
      freqStart: 420,
      freqEnd: 210,
      gain: 0.11,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.035,
      filterType: 'bandpass',
      freqStart: 2200,
      freqEnd: 900,
      q: 2.4,
      gain: 0.10
    });
  }

  playUiConfirm() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Energetic glitch-arcade start burst (rapid bit-arpeggio + neon static sweep)
    const steps = [523.25, 783.99, 1046.5, 1567.98];
    for (let i = 0; i < steps.length; i++) {
      this._playTone({
        timeOffset: i * 0.028,
        duration: i === steps.length - 1 ? 0.12 : 0.042,
        type: i % 2 === 0 ? 'square' : 'sawtooth',
        freqStart: steps[i],
        freqEnd: steps[i] * 1.03,
        gain: 0.12,
        attack: 0.002
      });
    }
    this._playNoiseBurst({
      duration: 0.085,
      filterType: 'bandpass',
      freqStart: 1800,
      freqEnd: 5400,
      q: 2.2,
      gain: 0.16
    });
  }

  playUiError() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Glitchy low buzz stutter
    this._playTone({
      duration: 0.06,
      type: 'sawtooth',
      freqStart: 195,
      freqEnd: 150,
      gain: 0.18,
      attack: 0.002
    });
    this._playTone({
      timeOffset: 0.07,
      duration: 0.08,
      type: 'square',
      freqStart: 155,
      freqEnd: 110,
      gain: 0.16,
      attack: 0.002
    });
    this._playNoiseBurst({
      duration: 0.09,
      filterType: 'bandpass',
      freqStart: 1400,
      freqEnd: 600,
      q: 3.0,
      gain: 0.12
    });
  }

  playTutorialStepDone() {
    const ctx = this.ensureContext();
    if (!ctx) return;

    // Cheerful crisp 3-note chime for completing a tutorial step
    const notes = [587.33, 880.0, 1174.66];
    for (let i = 0; i < notes.length; i++) {
      this._playTone({
        timeOffset: i * 0.055,
        duration: i === 2 ? 0.24 : 0.11,
        type: 'triangle',
        freqStart: notes[i],
        freqEnd: notes[i] * 1.01,
        gain: 0.20,
        attack: 0.003
      });
    }
  }
}
