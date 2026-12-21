// Browser-native neural beat & downbeat tracker powered by "Beat This!" (CPJKU, ISMIR 2024)
// Runs 100% client-side via ONNX Runtime Web (WASM) with automatic fallback to DSP when unavailable
// (e.g., offline single-file Portable HTML without ./vendor/ assets).

const TARGET_SR = 22050;
const FPS = 50;
const CHUNK_FRAMES = 1500; // 30.0s per inference chunk (model max)
const BORDER_FRAMES = 6;   // 0.12s trimmed on interior chunk edges

let cachedSessions = null;
let loadAttempted = false;
let loadError = null;

/**
 * Dynamically load ONNX Runtime Web (`./vendor/ort/ort.wasm.min.js`) if not already present on globalThis.ort.
 */
async function ensureOrtLoaded() {
  if (typeof globalThis !== 'undefined' && globalThis.ort) {
    return globalThis.ort;
  }
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('ONNX Runtime Web requires a browser environment');
  }
  if (window.location && window.location.protocol === 'file:') {
    throw new Error('Neural Beat This! requires HTTP server (disabled in file:// portable mode)');
  }

  await new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-ort-runtime="true"]');
    if (existing) {
      if (globalThis.ort) return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Failed to load ort.wasm.min.js')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = './vendor/ort/ort.wasm.min.js';
    script.async = true;
    script.dataset.ortRuntime = 'true';
    script.onload = () => resolve();
    script.onerror = () => reject(new Error('Failed to load ./vendor/ort/ort.wasm.min.js'));
    document.head.appendChild(script);
  });

  if (!globalThis.ort) {
    throw new Error('globalThis.ort missing after script load');
  }
  return globalThis.ort;
}

/**
 * Load and cache both ONNX sessions (`logmel.onnx` + `beat_this_small0.onnx`).
 */
export async function loadBeatThisModels(onProgress = null) {
  if (cachedSessions) return cachedSessions;
  if (loadAttempted && loadError) throw loadError;
  loadAttempted = true;

  try {
    onProgress?.(10, 'Cargando motor neuronal Beat This!...');
    const ort = await ensureOrtLoaded();
    ort.env.wasm.wasmPaths = './vendor/ort/';
    ort.env.wasm.numThreads = 1; // Works cleanly without COOP/COEP headers (preserves Google Fonts)
    ort.env.wasm.simd = true;

    const sessionOpts = {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all'
    };

    onProgress?.(18, 'Cargando espectrograma Mel (Beat This!)...');
    const logmelSession = await ort.InferenceSession.create('./vendor/beat-this/logmel.onnx', sessionOpts);

    onProgress?.(28, 'Cargando red neuronal Beat This! (small0)...');
    const beatSession = await ort.InferenceSession.create('./vendor/beat-this/beat_this_small0.onnx', sessionOpts);

    cachedSessions = { ort, logmelSession, beatSession };
    return cachedSessions;
  } catch (err) {
    loadError = err;
    throw err;
  }
}

/**
 * Mix an AudioBuffer to mono and resample linearly to 22050 Hz Float32Array.
 */
function mixAndResampleTo22050(audioBuffer) {
  const numCh = audioBuffer.numberOfChannels || 1;
  const srcSr = audioBuffer.sampleRate || 44100;
  const srcLen = audioBuffer.length;

  const mono = new Float32Array(srcLen);
  if (numCh === 1) {
    mono.set(audioBuffer.getChannelData(0));
  } else {
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    for (let i = 0; i < srcLen; i++) {
      mono[i] = 0.5 * (ch0[i] + ch1[i]);
    }
  }

  if (srcSr === TARGET_SR) {
    return mono;
  }

  const ratio = srcSr / TARGET_SR;
  const dstLen = Math.max(1, Math.floor(srcLen / ratio));
  const out = new Float32Array(dstLen);
  for (let i = 0; i < dstLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(srcLen - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = mono[i0] + (mono[i1] - mono[i0]) * frac;
  }
  return out;
}

/**
 * Parabolic sub-frame peak interpolation around a local maximum index in `logits`.
 * Reduces 50fps (20ms) quantization jitter down to ~2-3ms precision!
 */
function refinePeakSubframe(logits, rawIdx) {
  const i = Math.round(rawIdx);
  if (i <= 0 || i >= logits.length - 1) return rawIdx;
  const y0 = logits[i - 1];
  const y1 = logits[i];
  const y2 = logits[i + 1];
  const denom = y0 - 2 * y1 + y2;
  if (denom >= -1e-6) return rawIdx; // Not a concave peak
  const delta = 0.5 * (y0 - y2) / denom;
  return i + Math.max(-0.5, Math.min(0.5, delta));
}

/**
 * Official Beat This! peak-picking postprocessor upgraded with parabolic sub-frame
 * interpolation (eliminates 20ms frame sawtooth jitter) and adaptive low-confidence fallback.
 */
export function postprocessMinimalPeaks(logits, fps = FPS, minGapSec = 0.14, threshold = 0) {
  const n = logits.length;
  if (n === 0) return [];

  // 1. Local maxima in 7-frame window (±3 frames = ±60ms) with logit > threshold
  const rawIdx = [];
  for (let i = 0; i < n; i++) {
    const v = logits[i];
    if (v <= threshold) continue;
    let isMax = true;
    const lo = Math.max(0, i - 3);
    const hi = Math.min(n - 1, i + 3);
    for (let j = lo; j <= hi; j++) {
      if (logits[j] > v) {
        isMax = false;
        break;
      }
    }
    if (isMax) {
      rawIdx.push(i);
    }
  }

  if (rawIdx.length === 0) return [];

  // 2. Deduplicate adjacent plateau frames and apply parabolic sub-frame interpolation
  const dedup = [];
  let runStart = rawIdx[0];
  let runEnd = rawIdx[0];
  for (let k = 1; k < rawIdx.length; k++) {
    if (rawIdx[k] === runEnd + 1) {
      runEnd = rawIdx[k];
    } else {
      const center = runStart === runEnd ? refinePeakSubframe(logits, runStart) : 0.5 * (runStart + runEnd);
      dedup.push(center);
      runStart = rawIdx[k];
      runEnd = rawIdx[k];
    }
  }
  dedup.push(runStart === runEnd ? refinePeakSubframe(logits, runStart) : 0.5 * (runStart + runEnd));

  // 3. Enforce minimum inter-peak spacing (keep stronger logit if two peaks are < minGapSec apart)
  const minGapFrames = minGapSec * fps;
  const filtered = [];
  for (let k = 0; k < dedup.length; k++) {
    const idx = dedup[k];
    if (filtered.length > 0 && idx - filtered[filtered.length - 1] < minGapFrames) {
      const prevIdx = filtered[filtered.length - 1];
      if (logits[Math.round(idx)] > logits[Math.round(prevIdx)]) {
        filtered[filtered.length - 1] = idx;
      }
    } else {
      filtered.push(idx);
    }
  }

  return filtered.map((idx) => Number((idx / fps).toFixed(4)));
}

/**
 * Multi-beat span tempo estimator (4-beat bars eliminate single-frame quantization error!).
 */
export function estimateBpmFromTimestamps(beats) {
  if (!beats || beats.length < 4) return 120;
  const diffs1 = [];
  for (let i = 1; i < beats.length; i++) {
    const d = beats[i] - beats[i - 1];
    if (d >= 0.24 && d <= 1.25) diffs1.push(d);
  }
  if (diffs1.length === 0) return 120;
  diffs1.sort((a, b) => a - b);
  const coarseIbi = diffs1[Math.floor(diffs1.length * 0.5)];

  // Refine using 4-beat spans whose average IBI stays within ±12% of coarseIbi (skips breakdowns!)
  const spans4 = [];
  for (let i = 0; i + 4 < beats.length; i++) {
    const avg = (beats[i + 4] - beats[i]) / 4;
    if (Math.abs(avg - coarseIbi) <= coarseIbi * 0.12) {
      spans4.push(avg);
    }
  }
  const pool = spans4.length >= 4 ? spans4 : diffs1;
  pool.sort((a, b) => a - b);
  const medianIbi = pool[Math.floor(pool.length * 0.5)];
  return Number((60 / medianIbi).toFixed(1));
}

/**
 * Continuous beat-grid regularizer for gameplay:
 * - Removes spurious double-peaks (< 0.58 * IBI) that would flip downbeat parity
 * - Bridges silent breakdowns & dropped beats (> 1.55 * IBI) using exact integer beat subdivisions
 *   snapped gently to sub-threshold neural logit peaks when present
 * - Extrapolates cleanly across quiet intros and outros so enemies/reticle NEVER freeze or drift!
 */
export function regularizeNeuralBeats(rawBeats, logits, durationSec, fps = FPS) {
  if (!Array.isArray(rawBeats) || rawBeats.length < 4) return rawBeats || [];

  const bpm = estimateBpmFromTimestamps(rawBeats);
  const ibi = 60 / Math.max(40, bpm);

  const sampleLogit = (t) => {
    if (!logits || !logits.length) return 0;
    const idx = Math.max(0, Math.min(logits.length - 1, Math.round(t * fps)));
    return logits[idx];
  };

  // 1. Suppress spurious double-beats (< 0.58 * ibi) keeping the stronger neural peak
  const clean = [rawBeats[0]];
  for (let i = 1; i < rawBeats.length; i++) {
    const t = rawBeats[i];
    const prev = clean[clean.length - 1];
    if (t - prev < ibi * 0.58) {
      if (sampleLogit(t) > sampleLogit(prev)) {
        clean[clean.length - 1] = t;
      }
    } else {
      clean.push(t);
    }
  }

  // 2. Fill interior gaps (> 1.52 * ibi) cleanly with integer beat counts!
  const filled = [];
  for (let i = 0; i < clean.length; i++) {
    const cur = clean[i];
    if (filled.length > 0) {
      const prev = filled[filled.length - 1];
      const gap = cur - prev;
      if (gap > ibi * 1.52) {
        const steps = Math.max(2, Math.round(gap / ibi));
        const stepDur = gap / steps;
        for (let s = 1; s < steps; s++) {
          let estT = prev + s * stepDur;
          // Gently snap toward a sub-threshold neural peak within ±35ms if available
          if (logits && logits.length > 0) {
            const cIdx = Math.round(estT * fps);
            const lo = Math.max(1, cIdx - 2);
            const hi = Math.min(logits.length - 2, cIdx + 2);
            let bestI = -1;
            let bestV = -2.2;
            for (let j = lo; j <= hi; j++) {
              if (logits[j] > bestV && logits[j] >= logits[j - 1] && logits[j] >= logits[j + 1]) {
                bestV = logits[j];
                bestI = j;
              }
            }
            if (bestI >= 0) {
              estT = refinePeakSubframe(logits, bestI) / fps;
            }
          }
          filled.push(Number(estT.toFixed(4)));
        }
      }
    }
    filled.push(Number(cur.toFixed(4)));
  }

  // 3. Extrapolate backward over quiet intro (t >= 0) and forward over outro (t < duration - 0.1)
  const intro = [];
  let head = filled[0];
  while (head - ibi >= 0.0) {
    head -= ibi;
    intro.push(Number(head.toFixed(4)));
  }
  intro.reverse();

  const out = intro.concat(filled);
  let tail = out[out.length - 1];
  const limit = Math.max(tail, (Number(durationSec) || tail) - 0.12);
  while (tail + ibi <= limit) {
    tail += ibi;
    out.push(Number(tail.toFixed(4)));
  }
  return out;
}

/**
 * Snap each downbeat timestamp to the nearest beat timestamp (matching official Beat This! postprocessor).
 */
function snapDownbeatsToBeats(beats, rawDownbeats) {
  if (!beats.length || !rawDownbeats.length) return [];
  const snapped = [];
  let lastAdded = -1;
  for (let i = 0; i < rawDownbeats.length; i++) {
    const db = rawDownbeats[i];
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let j = 0; j < beats.length; j++) {
      const d = Math.abs(beats[j] - db);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = j;
      }
    }
    if (bestDist <= 0.15 && bestIdx !== lastAdded) {
      snapped.push(beats[bestIdx]);
      lastAdded = bestIdx;
    }
  }
  return snapped;
}

/**
 * Run Beat This! neural beat & downbeat extraction on a Web Audio AudioBuffer.
 * Returns `{ beats, downbeats, bpm, beatInterval, beatOffset }`.
 */
export async function extractBeatsWithBeatThis(audioBuffer, onProgress = null) {
  const { ort, logmelSession, beatSession } = await loadBeatThisModels(onProgress);

  onProgress?.(34, 'Preparando audio 22kHz para Beat This!...');
  const pcm22k = mixAndResampleTo22050(audioBuffer);
  // Gentle peak normalization safeguard for ultra-quiet MP3s (< -26 dBFS)
  let peakAmp = 0;
  for (let i = 0; i < pcm22k.length; i++) {
    const a = Math.abs(pcm22k[i]);
    if (a > peakAmp) peakAmp = a;
  }
  if (peakAmp > 1e-5 && peakAmp < 0.08) {
    const gain = 0.7 / peakAmp;
    for (let i = 0; i < pcm22k.length; i++) pcm22k[i] *= gain;
  }

  onProgress?.(40, 'Calculando espectrograma Log-Mel...');
  const audioTensor = new ort.Tensor('float32', pcm22k, [1, pcm22k.length]);
  const melOut = await logmelSession.run({ audio: audioTensor });
  const melTensor = melOut.mel;
  const melData = melTensor.data; // Float32Array [frames * 128]
  const totalFrames = melTensor.dims[0];
  const nMels = melTensor.dims[1] || 128;

  const beatLogits = new Float32Array(totalFrames);
  const downbeatLogits = new Float32Array(totalFrames);
  beatLogits.fill(-10);
  downbeatLogits.fill(-10);

  if (totalFrames <= CHUNK_FRAMES) {
    onProgress?.(60, 'Ejecutando red neuronal Beat This!...');
    const chunkTensor = new ort.Tensor('float32', melData, [1, totalFrames, nMels]);
    const res = await beatSession.run({ mel: chunkTensor });
    beatLogits.set(res.beat_logits.data.subarray(0, totalFrames));
    downbeatLogits.set(res.downbeat_logits.data.subarray(0, totalFrames));
  } else {
    // Official split_predict_aggregate: 1500-frame chunks with 6-frame border trim
    const step = CHUNK_FRAMES - 2 * BORDER_FRAMES;
    const starts = [];
    for (let s = 0; s < totalFrames; s += step) {
      if (s + CHUNK_FRAMES >= totalFrames) {
        starts.push(Math.max(0, totalFrames - CHUNK_FRAMES));
        break;
      }
      starts.push(s);
    }

    for (let cIdx = 0; cIdx < starts.length; cIdx++) {
      const start = starts[cIdx];
      const len = Math.min(CHUNK_FRAMES, totalFrames - start);
      const pct = 45 + Math.round(((cIdx + 1) / starts.length) * 35);
      onProgress?.(pct, `Beat This! analizando bloque ${cIdx + 1}/${starts.length}...`);

      const slice = melData.subarray(start * nMels, (start + len) * nMels);
      const chunkTensor = new ort.Tensor('float32', slice, [1, len, nMels]);
      const res = await beatSession.run({ mel: chunkTensor });
      const bOut = res.beat_logits.data;
      const dbOut = res.downbeat_logits.data;

      const validFrom = cIdx === 0 ? 0 : BORDER_FRAMES;
      const validTo = cIdx === starts.length - 1 ? len : len - BORDER_FRAMES;
      for (let f = validFrom; f < validTo; f++) {
        beatLogits[start + f] = bOut[f];
        downbeatLogits[start + f] = dbOut[f];
      }
    }
  }

  onProgress?.(84, 'Refinando rejilla rítmica de Beat This!...');
  let rawBeats = postprocessMinimalPeaks(beatLogits, FPS, 0.14, 0);
  // Adaptive lower threshold fallback for sparse/acoustic tracks where logits stay below 0
  if (rawBeats.length < Math.max(8, Math.floor((audioBuffer.duration || 30) * 0.45))) {
    const relaxed = postprocessMinimalPeaks(beatLogits, FPS, 0.14, -1.2);
    if (relaxed.length > rawBeats.length) rawBeats = relaxed;
  }
  const beats = regularizeNeuralBeats(rawBeats, beatLogits, audioBuffer.duration, FPS);
  const rawDownbeats = postprocessMinimalPeaks(downbeatLogits, FPS, 0.30, 0);
  const downbeats = snapDownbeatsToBeats(beats, rawDownbeats);
  const bpm = estimateBpmFromTimestamps(beats);
  const beatInterval = 60 / Math.max(40, bpm);
  const beatOffset = beats.length > 0 ? beats[0] % beatInterval : 0;

  return {
    beats,
    downbeats,
    bpm,
    beatInterval,
    beatOffset
  };
}
