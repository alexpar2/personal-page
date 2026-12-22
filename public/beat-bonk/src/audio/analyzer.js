// Fast time-domain DSP beatmap analyzer & procedural Pop-Neon demo track synthesizer for BEAT BONK!

import { CONFIG } from '../config.js';
import { extractBeatsWithBeatThis } from './beatThisEngine.js';
import { extractBeatsWithEssentia } from './essentiaEngine.js';
import { fnv1aHashBytes, hashFloatSamples, createRNG } from '../rng.js';

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function nextTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function cleanTitleFromFilename(filename = '') {
  if (!filename || typeof filename !== 'string') return 'Pista Personalizada';
  const stripped = filename
    .replace(/\.[^/.]+$/, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stripped.length > 0 ? stripped : 'Pista Personalizada';
}

function computePercentile(values, count, q) {
  if (count <= 0) return 0;
  const copy = new Float32Array(count);
  for (let i = 0; i < count; i++) copy[i] = values[i];
  copy.sort();
  const idx = clamp(Math.floor((count - 1) * q), 0, count - 1);
  return copy[idx];
}

function makeLowpassCoeffs(fc, sr, q = Math.SQRT1_2) {
  const safeFc = clamp(fc, 20, sr * 0.44);
  const w0 = (2 * Math.PI * safeFc) / sr;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * q);
  const invA0 = 1 / (1 + alpha);
  const b1 = (1 - cosw) * invA0;
  const b0 = b1 * 0.5;
  return {
    b0,
    b1,
    b2: b0,
    a1: (-2 * cosw) * invA0,
    a2: (1 - alpha) * invA0
  };
}

function makeHighpassCoeffs(fc, sr, q = Math.SQRT1_2) {
  const safeFc = clamp(fc, 20, sr * 0.44);
  const w0 = (2 * Math.PI * safeFc) / sr;
  const cosw = Math.cos(w0);
  const sinw = Math.sin(w0);
  const alpha = sinw / (2 * q);
  const invA0 = 1 / (1 + alpha);
  const b0 = ((1 + cosw) * 0.5) * invA0;
  return {
    b0,
    b1: -(1 + cosw) * invA0,
    b2: b0,
    a1: (-2 * cosw) * invA0,
    a2: (1 - alpha) * invA0
  };
}

/**
 * Adaptive local median + mean peak picker over a short-window positive-flux envelope.
 */
function pickOnsetPeaks(flux, hopSec, minIntervalSec, meanWeight = 0.78, floorRatio = 0.13) {
  const n = flux.length;
  if (n < 4) return [];

  const prefix = new Float64Array(n + 1);
  const nonZero = new Float32Array(n);
  let nzCount = 0;
  for (let i = 0; i < n; i++) {
    const v = flux[i];
    prefix[i + 1] = prefix[i] + v;
    if (v > 1e-7) nonZero[nzCount++] = v;
  }

  if (nzCount === 0) return [];
  const p92 = computePercentile(nonZero, nzCount, 0.92);
  const noiseFloor = Math.max(1e-6, p92 * floorRatio);

  const winRadius = Math.max(12, Math.round(0.38 / hopSec));
  const minFrames = Math.max(2, minIntervalSec / hopSec);
  const scratch = new Float32Array(21);
  const rawPeaks = [];

  for (let i = 0; i < n - 1; i++) {
    const val = flux[i];
    if (val <= noiseFloor) continue;
    if (i > 0 && val < flux[i - 1]) continue;
    if (val <= flux[i + 1]) continue;

    const lo = Math.max(0, i - winRadius);
    const hi = Math.min(n - 1, i + winRadius);
    const span = hi - lo + 1;
    const localMean = (prefix[hi + 1] - prefix[lo]) / span;

    let mCount = 0;
    const step = Math.max(1, Math.floor(span / 20));
    for (let j = lo; j <= hi && mCount < 21; j += step) {
      scratch[mCount++] = flux[j];
    }
    for (let a = 1; a < mCount; a++) {
      const key = scratch[a];
      let b = a - 1;
      while (b >= 0 && scratch[b] > key) {
        scratch[b + 1] = scratch[b];
        b--;
      }
      scratch[b + 1] = key;
    }
    const localMedian = scratch[mCount >> 1];
    const threshold = localMedian + localMean * meanWeight + noiseFloor;
    if (val <= threshold) continue;

    let frac = 0;
    if (i > 0) {
      const prev = flux[i - 1];
      const next = flux[i + 1];
      const denom = prev - 2 * val + next;
      if (denom < -1e-9) {
        frac = clamp((0.5 * (prev - next)) / denom, -0.5, 0.5);
      }
    }
    const exactFrame = Math.max(0, i + frac);
    const excess = val - localMedian;

    if (rawPeaks.length > 0) {
      const last = rawPeaks[rawPeaks.length - 1];
      if (exactFrame - last.frame < minFrames) {
        if (excess > last.raw) {
          last.frame = exactFrame;
          last.time = exactFrame * hopSec;
          last.raw = excess;
        }
        continue;
      }
    }

    rawPeaks.push({
      frame: exactFrame,
      time: exactFrame * hopSec,
      raw: excess
    });
  }

  if (rawPeaks.length === 0) return [];

  const peakVals = new Float32Array(rawPeaks.length);
  for (let i = 0; i < rawPeaks.length; i++) peakVals[i] = rawPeaks[i].raw;
  const normRef = Math.max(1e-6, computePercentile(peakVals, rawPeaks.length, 0.95));

  return rawPeaks.map((p) => ({
    time: Number(p.time.toFixed(4)),
    strength: Number(clamp(p.raw / normRef, 0.15, 1.0).toFixed(3))
  }));
}

/**
 * Estimates BPM in [85..185] (folding half/double tempo into [92..176]) and optimal phase beatOffset.
 */
function estimateTempoAndGrid(kickFlux, snareFlux, hatFlux, kicks, snares, hopSec, duration) {
  const n = kickFlux.length;
  const combined = new Float32Array(n);

  let maxK = 1e-6;
  let maxS = 1e-6;
  let maxH = 1e-6;
  for (let i = 0; i < n; i++) {
    if (kickFlux[i] > maxK) maxK = kickFlux[i];
    if (snareFlux[i] > maxS) maxS = snareFlux[i];
    if (hatFlux[i] > maxH) maxH = hatFlux[i];
  }

  let prev = 0;
  for (let i = 0; i < n; i++) {
    const raw =
      (kickFlux[i] / maxK) * 1.35 +
      (snareFlux[i] / maxS) * 1.0 +
      (hatFlux[i] / maxH) * 0.25;
    const smoothed = raw + prev * 0.45;
    prev = raw;
    combined[i] = smoothed;
  }

  // Find the most percussive ~90s window (biased away from beatless intros/outros)
  // so songs with long ambient/organ intros (e.g. ballads) still lock onto the real drums!
  const maxLag = Math.min(n - 2, Math.ceil(2.85 / hopSec));
  const minLag = Math.max(1, Math.floor(0.28 / hopSec));
  const corr = new Float32Array(maxLag + 2);

  const maxEvalFrames = Math.min(n, Math.round(95 / hopSec));
  let startFrame = 0;
  if (n > maxEvalFrames) {
    const sqPrefix = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const v = combined[i];
      sqPrefix[i + 1] = sqPrefix[i] + v * v;
    }
    const stepSearch = Math.max(1, Math.round(2.0 / hopSec));
    let bestWinScore = -1;
    for (let s = 0; s <= n - maxEvalFrames; s += stepSearch) {
      const e = s + maxEvalFrames;
      const centerFrac = (s + maxEvalFrames * 0.5) / n;
      // Gentle bias toward the middle/second half (0.25..0.82) over empty intros/outros
      const posWeight = centerFrac >= 0.22 && centerFrac <= 0.85 ? 1.0 : 0.82;
      const winScore = (sqPrefix[e] - sqPrefix[s]) * posWeight;
      if (winScore > bestWinScore) {
        bestWinScore = winScore;
        startFrame = s;
      }
    }
  }
  const endFrame = Math.min(n, startFrame + maxEvalFrames);
  const stride = endFrame - startFrame > 6000 ? 2 : 1;

  // Subtract local mean before autocorrelation so non-negative flux DC offset cannot bias tempo toward the prior peak!
  let winSum = 0;
  let winCount = 0;
  for (let i = startFrame; i < endFrame; i += stride) {
    winSum += combined[i];
    winCount++;
  }
  const winMean = winCount > 0 ? winSum / winCount : 0;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let count = 0;
    const limit = endFrame - lag;
    for (let i = startFrame; i < limit; i += stride) {
      sum += (combined[i] - winMean) * (combined[i + lag] - winMean);
      count++;
    }
    corr[lag] = count > 0 ? Math.max(0, sum / count) : 0;
  }

  const sampleCorr = (lagFloat) => {
    const idx = Math.floor(lagFloat);
    if (idx < minLag || idx + 1 > maxLag) return 0;
    const f = lagFloat - idx;
    return corr[idx] * (1 - f) + corr[idx + 1] * f;
  };

  // IOI (inter-onset interval) histogram on strong kicks & snares inside the percussive core window
  const coreStartSec = startFrame * hopSec;
  const coreEndSec = endFrame * hopSec;
  const strongOnsets = [];
  for (let i = 0; i < kicks.length; i++) {
    if (kicks[i].strength >= 0.28 && kicks[i].time >= coreStartSec && kicks[i].time <= coreEndSec) {
      strongOnsets.push({ time: kicks[i].time, weight: kicks[i].strength * 1.25 });
    }
  }
  for (let i = 0; i < snares.length; i++) {
    if (snares[i].strength >= 0.3 && snares[i].time >= coreStartSec && snares[i].time <= coreEndSec) {
      strongOnsets.push({ time: snares[i].time, weight: snares[i].strength * 0.95 });
    }
  }
  strongOnsets.sort((a, b) => a.time - b.time);

  const minBpm = 85;
  const maxBpm = 185;
  const stepBpm = 0.5;
  const numBins = Math.round((maxBpm - minBpm) / stepBpm) + 1;
  const ioiHist = new Float32Array(numBins);

  const maxOnsets = Math.min(strongOnsets.length, 800);
  const onsetStride = strongOnsets.length > maxOnsets ? Math.ceil(strongOnsets.length / maxOnsets) : 1;

  for (let i = 0; i < strongOnsets.length; i += onsetStride) {
    const a = strongOnsets[i];
    let neighbors = 0;
    for (let j = i + 1; j < strongOnsets.length && neighbors < 12; j++) {
      const b = strongOnsets[j];
      const dt = b.time - a.time;
      if (dt < 0.24) continue;
      if (dt > 2.55) break;
      neighbors++;

      const pairWeight = a.weight * b.weight;
      const mults = [0.5, 1, 2, 4];
      for (let m = 0; m < 4; m++) {
        const candBpm = (60 / dt) * mults[m];
        if (candBpm < minBpm || candBpm > maxBpm) continue;
        const mWeight = mults[m] === 1 ? 1.0 : mults[m] === 2 ? 0.78 : 0.48;
        const centerIdx = Math.round((candBpm - minBpm) / stepBpm);
        for (let d = -2; d <= 2; d++) {
          const idx = centerIdx + d;
          if (idx >= 0 && idx < numBins) {
            const kernel = d === 0 ? 1.0 : Math.abs(d) === 1 ? 0.62 : 0.22;
            ioiHist[idx] += pairWeight * mWeight * kernel;
          }
        }
      }
    }
  }

  let maxIoi = 1e-6;
  let maxCorr = 1e-6;
  for (let b = 0; b < numBins; b++) {
    if (ioiHist[b] > maxIoi) maxIoi = ioiHist[b];
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (corr[lag] > maxCorr) maxCorr = corr[lag];
  }

  const scoreCandidateBpm = (bpm) => {
    const lag1 = 60 / (bpm * hopSec);
    const acScore =
      (sampleCorr(lag1) * 1.0 +
        sampleCorr(lag1 * 2) * 0.82 +
        sampleCorr(lag1 * 4) * 0.55 +
        sampleCorr(lag1 * 0.5) * 0.28) /
      (maxCorr * 2.65);

    const fIdx = clamp((bpm - minBpm) / stepBpm, 0, numBins - 1);
    const i0 = Math.floor(fIdx);
    const i1 = Math.min(numBins - 1, i0 + 1);
    const frac = fIdx - i0;
    const ioiScore = (ioiHist[i0] * (1 - frac) + ioiHist[i1] * frac) / maxIoi;

    // Log-Gaussian tempo prior centred at 120 BPM: reduces half/double-tempo octave errors
    const oct = Math.log2(bpm / 120);
    const prior = Math.exp(-0.5 * (oct / 0.9) * (oct / 0.9));
    return (acScore * 0.56 + ioiScore * 0.44) * prior;
  };

  let bestBpm = 120;
  let bestScore = -1;
  for (let b = 0; b < numBins; b++) {
    const cand = minBpm + b * stepBpm;
    const s = scoreCandidateBpm(cand);
    if (s > bestScore) {
      bestScore = s;
      bestBpm = cand;
    }
  }

  let refinedBpm = bestBpm;
  let refinedScore = bestScore;
  for (let delta = -1.2; delta <= 1.2; delta += 0.1) {
    const cand = clamp(bestBpm + delta, minBpm, maxBpm);
    const s = scoreCandidateBpm(cand);
    if (s > refinedScore) {
      refinedScore = s;
      refinedBpm = cand;
    }
  }

  // Phase-aligned 4/4 DAW-clock grid fit verifier over strong percussive onsets:
  // Evaluates how tightly actual kicks & snares across the core window lock onto quarter & eighth notes of candBpm.
  // Escapes 2/3 (dotted-quarter tresillo: 94->142, 93.4->140, 100.1->150, 113.3->170) and 4/3 (dotted-eighth: 170.4->128)
  // harmonic traps with zero regression on genuine slow (89-112) or fast (175-177) tracks!
  const gridOnsets =
    strongOnsets.length >= 16
      ? strongOnsets
      : [...kicks, ...snares].map((o) => ({ time: o.time, weight: o.strength }));

  const evalGridFit = (candBpm) => {
    const iv = 60 / candBpm;
    const tol = Math.min(0.046, iv * 0.115);
    const halfIv = iv * 0.5;
    const bins = 24;
    const hist = new Float32Array(bins);
    let totalW = 1e-6;
    for (let i = 0; i < gridOnsets.length; i++) {
      const o = gridOnsets[i];
      totalW += o.weight;
      const ph = (((o.time % halfIv) + halfIv) % halfIv) / halfIv;
      const b = Math.min(bins - 1, Math.floor(ph * bins));
      hist[b] += o.weight;
    }
    const winBins = Math.max(1, Math.round((tol / halfIv) * bins));
    let bestHit = 0;
    let bestCenterBin = 0;
    for (let c = 0; c < bins; c++) {
      let s = 0;
      for (let d = -winBins; d <= winBins; d++) {
        const idx = (c + d + bins) % bins;
        s += hist[idx];
      }
      if (s > bestHit) {
        bestHit = s;
        bestCenterBin = c;
      }
    }
    const bestPhaseOff = ((bestCenterBin + 0.5) / bins) * halfIv;
    let qHit1 = 0;
    let qHit2 = 0;
    for (let i = 0; i < gridOnsets.length; i++) {
      const o = gridOnsets[i];
      const ph1 = (((o.time - bestPhaseOff) % iv) + iv) % iv;
      const d1 = Math.min(ph1, iv - ph1);
      const d2 = Math.abs(ph1 - halfIv);
      if (d1 <= tol) qHit1 += o.weight;
      else if (d2 <= tol) qHit2 += o.weight;
    }
    const qDom = Math.max(qHit1, qHit2);
    const qSub = Math.min(qHit1, qHit2);
    return (qDom * 1.15 + qSub * 0.85) / totalW;
  };

  const baseCand = refinedBpm;
  let bestHarmBpm = baseCand;
  let baseFit = evalGridFit(baseCand);
  for (let d = -1.0; d <= 1.0; d += 0.2) {
    const c = clamp(baseCand + d, minBpm, maxBpm);
    const f = evalGridFit(c);
    if (f > baseFit) {
      baseFit = f;
      bestHarmBpm = c;
    }
  }

  // 1) Test 3/2x harmonic (escapes 2/3 dotted-quarter tresillo traps)
  if (baseCand * 1.5 <= 184) {
    let bestUp = baseCand * 1.5;
    let bestUpFit = -1;
    for (let d = -2.4; d <= 2.4; d += 0.2) {
      const c = clamp(baseCand * 1.5 + d, minBpm, maxBpm);
      const f = evalGridFit(c);
      if (f > bestUpFit) {
        bestUpFit = f;
        bestUp = c;
      }
    }
    if (bestUpFit > baseFit * 1.08 && bestUpFit >= 0.48) {
      bestHarmBpm = bestUp;
      baseFit = bestUpFit;
    }
  }

  // 2) Test 3/4x harmonic (escapes 4/3 dotted-eighth synth traps)
  if (baseCand >= 150 && baseCand * 0.75 >= 90) {
    let bestDown = baseCand * 0.75;
    let bestDownFit = -1;
    for (let d = -2.4; d <= 2.4; d += 0.2) {
      const c = clamp(baseCand * 0.75 + d, minBpm, maxBpm);
      const f = evalGridFit(c);
      if (f > bestDownFit) {
        bestDownFit = f;
        bestDown = c;
      }
    }
    if (bestDownFit > baseFit * 1.07 && bestDownFit >= 0.45) {
      bestHarmBpm = bestDown;
      baseFit = bestDownFit;
    }
  }

  refinedBpm = bestHarmBpm;

  while (refinedBpm < 92 && refinedBpm * 2 <= 185) refinedBpm *= 2;
  while (refinedBpm > 176 && refinedBpm * 0.5 >= 85) refinedBpm *= 0.5;
  refinedBpm = clamp(refinedBpm, 85, 185);

  const nearestInt = Math.round(refinedBpm);
  if (Math.abs(refinedBpm - nearestInt) <= 0.35) {
    const intScore = scoreCandidateBpm(nearestInt);
    if (intScore >= refinedScore * 0.975) {
      refinedBpm = nearestInt;
    }
  }

  const bpm = Number(refinedBpm.toFixed(1));
  const beatInterval = 60 / bpm;

  // Phase search across [0, beatInterval) directly against detected kicks & snares + flux
  const phaseSteps = 64;
  let bestOffset = 0;
  let bestPhaseScore = -1;

  const sampleFluxAt = (arr, maxV, t) => {
    const idx = Math.round(t / hopSec);
    if (idx < 0 || idx >= arr.length) return 0;
    const prevV = idx > 0 ? arr[idx - 1] * 0.82 : 0;
    const nextV = idx + 1 < arr.length ? arr[idx + 1] * 0.82 : 0;
    return Math.max(arr[idx], prevV, nextV) / maxV;
  };

  const maxBeatsToCheck = Math.min(300, Math.floor(duration / beatInterval));
  for (let p = 0; p < phaseSteps; p++) {
    const candOffset = (p / phaseSteps) * beatInterval;
    let score = 0;
    for (let k = 0; k < maxBeatsToCheck; k++) {
      const t = candOffset + k * beatInterval;
      if (t >= duration) break;
      const kVal = sampleFluxAt(kickFlux, maxK, t);
      const sVal = sampleFluxAt(snareFlux, maxS, t);
      const evenBonus = k % 2 === 0 ? 1.22 : 0.9;
      const snareBackbeatBonus = k % 2 === 1 ? 1.18 : 0.9;
      score += kVal * 1.4 * evenBonus + sVal * 0.95 * snareBackbeatBonus;
    }
    if (score > bestPhaseScore) {
      bestPhaseScore = score;
      bestOffset = candOffset;
    }
  }

  // Refine beatOffset against actual detected kick/snare peak timestamps to remove filter group delay (~6-10ms)
  let offsetAdjustSum = 0;
  let offsetAdjustWeight = 0;
  for (let i = 0; i < kicks.length; i++) {
    const kt = kicks[i].time;
    const nearestBeatK = Math.round((kt - bestOffset) / beatInterval);
    const gridT = bestOffset + nearestBeatK * beatInterval;
    const diff = kt - gridT;
    if (Math.abs(diff) <= 0.045) {
      offsetAdjustSum += diff * kicks[i].strength;
      offsetAdjustWeight += kicks[i].strength;
    }
  }
  if (offsetAdjustWeight > 0) {
    bestOffset = (bestOffset + offsetAdjustSum / offsetAdjustWeight) % beatInterval;
    if (bestOffset < 0) bestOffset += beatInterval;
  }
  // If beatOffset wrapped just below beatInterval (e.g. within 15ms of 0), wrap to 0
  if (beatInterval - bestOffset <= 0.016) {
    bestOffset = 0;
  }

  const beatOffset = Number(clamp(bestOffset, 0, beatInterval).toFixed(4));
  const beats = [];
  for (let t = beatOffset; t <= duration - 0.02; t += beatInterval) {
    beats.push(Number(t.toFixed(4)));
  }

  return { bpm, beatInterval, beatOffset, beats };
}

/**
 * Aligns beat phase (beatOffset) for a user-supplied exact manual BPM against the most rhythmic
 * middle core window of the song (avoiding beatless/slow intros), then snaps to genuine onsets
 * in that core window and projects the exact grid backward to 0 and forward to duration.
 */
function alignPhaseToFixedBpm(kickFlux, snareFlux, kicks, snares, hopSec, bpm, duration) {
  const beatInterval = 60 / bpm;
  const n = kickFlux.length;
  let maxK = 1e-6;
  let maxS = 1e-6;
  for (let i = 0; i < n; i++) {
    if (kickFlux[i] > maxK) maxK = kickFlux[i];
    if (snareFlux[i] > maxS) maxS = snareFlux[i];
  }

  // 1. Locate the highest-percussion core window in the middle of the song (20%..80% of duration)
  const searchStartSec = duration > 25 ? duration * 0.20 : 0;
  const searchEndSec = duration > 25 ? duration * 0.82 : duration;
  const coreSpanSec = Math.min(32, Math.max(8, (searchEndSec - searchStartSec) * 0.55));
  const coreFrames = Math.max(10, Math.round(coreSpanSec / hopSec));
  const sMin = Math.floor(searchStartSec / hopSec);
  const sMax = Math.max(sMin, Math.min(n - coreFrames, Math.floor(searchEndSec / hopSec) - coreFrames));

  const energyPrefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    const v = (kickFlux[i] / maxK) * 1.35 + (snareFlux[i] / maxS) * 1.0;
    energyPrefix[i + 1] = energyPrefix[i] + v * v;
  }

  let bestCoreStartFrame = sMin;
  let bestCoreEnergy = -1;
  const stepF = Math.max(1, Math.round(0.5 / hopSec));
  for (let s = sMin; s <= sMax; s += stepF) {
    const e = energyPrefix[Math.min(n, s + coreFrames)] - energyPrefix[s];
    if (e > bestCoreEnergy) {
      bestCoreEnergy = e;
      bestCoreStartFrame = s;
    }
  }
  const coreStartSec = bestCoreStartFrame * hopSec;
  const coreEndSec = Math.min(duration - 0.05, coreStartSec + coreSpanSec);

  const sampleFluxAt = (arr, maxV, t) => {
    const idx = Math.round(t / hopSec);
    if (idx < 0 || idx >= arr.length) return 0;
    const prevV = idx > 0 ? arr[idx - 1] * 0.82 : 0;
    const nextV = idx + 1 < arr.length ? arr[idx + 1] * 0.82 : 0;
    return Math.max(arr[idx], prevV, nextV) / maxV;
  };

  // 2. Fine phase sweep across [0, beatInterval) evaluated ONLY on the rhythmic middle core window
  const phaseSteps = 96;
  let bestOffset = 0;
  let bestScore = -1;
  const firstBeatIdx = Math.ceil(coreStartSec / beatInterval);
  const lastBeatIdx = Math.floor(coreEndSec / beatInterval);

  for (let p = 0; p < phaseSteps; p++) {
    const candOffset = (p / phaseSteps) * beatInterval;
    let score = 0;
    for (let k = firstBeatIdx; k <= lastBeatIdx; k++) {
      const t = candOffset + k * beatInterval;
      if (t < coreStartSec || t > coreEndSec) continue;
      const kVal = sampleFluxAt(kickFlux, maxK, t);
      const sVal = sampleFluxAt(snareFlux, maxS, t);
      const evenBonus = k % 2 === 0 ? 1.24 : 0.9;
      const snareBackbeatBonus = k % 2 === 1 ? 1.18 : 0.9;
      score += kVal * 1.45 * evenBonus + sVal * 1.0 * snareBackbeatBonus;
    }
    if (score > bestScore) {
      bestScore = score;
      bestOffset = candOffset;
    }
  }

  // 3. Snap phase cleanly to genuine strong percussive onsets (kicks & snares) inside the core window
  let offsetAdjustSum = 0;
  let offsetAdjustWeight = 0;
  const snapOnsetList = (list, weightMult) => {
    if (!Array.isArray(list)) return;
    for (let i = 0; i < list.length; i++) {
      const ot = list[i].time;
      if (ot < coreStartSec || ot > coreEndSec) continue;
      const nearestBeatK = Math.round((ot - bestOffset) / beatInterval);
      const gridT = bestOffset + nearestBeatK * beatInterval;
      const diff = ot - gridT;
      if (Math.abs(diff) <= 0.048) {
        const w = (list[i].strength || 0.5) * weightMult;
        offsetAdjustSum += diff * w;
        offsetAdjustWeight += w;
      }
    }
  };
  snapOnsetList(kicks, 1.4);
  snapOnsetList(snares, 0.95);

  if (offsetAdjustWeight > 0) {
    bestOffset = (bestOffset + offsetAdjustSum / offsetAdjustWeight) % beatInterval;
    if (bestOffset < 0) bestOffset += beatInterval;
  }
  if (beatInterval - bestOffset <= 0.014) {
    bestOffset = 0;
  }

  // 4. Project the aligned grid cleanly across [0..duration]
  const beatOffset = Number(clamp(bestOffset, 0, beatInterval).toFixed(4));
  const beats = [];
  for (let t = beatOffset; t <= duration - 0.02; t += beatInterval) {
    beats.push(Number(t.toFixed(4)));
  }
  return { beatOffset, beats };
}

/**
 * Ellis (2007) dynamic-programming beat tracker over a combined onset envelope.
 * Returns beat timestamps (seconds) covering the whole song.
 */
function trackBeatsDP(kickFlux, snareFlux, hatFlux, hopSec, bpm, duration) {
  const n = kickFlux.length;
  if (n < 50 || !(bpm > 0)) return [];

  const norm = (arr) => {
    let s = 0;
    let s2 = 0;
    for (let i = 0; i < arr.length; i++) {
      s += arr[i];
      s2 += arr[i] * arr[i];
    }
    const mean = s / arr.length;
    return Math.sqrt(Math.max(1e-12, s2 / arr.length - mean * mean));
  };
  const kS = norm(kickFlux);
  const sS = norm(snareFlux);
  const hS = norm(hatFlux);

  // Combined onset envelope, lightly smoothed
  const env = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    env[i] = (kickFlux[i] / kS) * 1.2 + (snareFlux[i] / sS) * 1.0 + (hatFlux[i] / hS) * 0.3;
  }
  const local = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let acc = env[i] * 0.5;
    if (i > 0) acc += env[i - 1] * 0.25;
    if (i < n - 1) acc += env[i + 1] * 0.25;
    local[i] = acc;
  }
  let envStd = norm(local);
  for (let i = 0; i < n; i++) local[i] /= envStd;

  const period = 60 / (bpm * hopSec); // frames per beat
  const tightness = 120;
  const lo = Math.max(1, Math.round(period * 0.5));
  const hi = Math.max(lo + 1, Math.round(period * 2));
  const span = hi - lo + 1;
  const txwt = new Float32Array(span);
  for (let k = 0; k < span; k++) {
    const d = hi - k; // distance back in frames
    const l = Math.log(d / period);
    txwt[k] = -tightness * l * l;
  }

  const score = new Float32Array(n);
  const back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let best = -Infinity;
    let bestIdx = -1;
    const start = t - hi;
    for (let k = 0; k < span; k++) {
      const tau = start + k;
      if (tau < 0) continue;
      if (tau > t - lo) break;
      const v = score[tau] + txwt[k];
      if (v > best) {
        best = v;
        bestIdx = tau;
      }
    }
    if (bestIdx >= 0 && best > 0) {
      score[t] = local[t] + best;
      back[t] = bestIdx;
    } else {
      score[t] = local[t];
    }
  }

  // Pick end beat: best cumulative score within the last ~2 beats
  let endT = n - 1;
  let endBest = -Infinity;
  for (let t = Math.max(0, n - Math.round(period * 2)); t < n; t++) {
    if (score[t] > endBest) {
      endBest = score[t];
      endT = t;
    }
  }
  const frames = [];
  for (let t = endT; t >= 0; t = back[t]) {
    frames.push(t);
    if (back[t] < 0) break;
  }
  frames.reverse();
  if (frames.length < 4) return [];

  const beats = frames.map((f) => {
    let frac = 0;
    if (f > 0 && f < n - 1) {
      const prev = local[f - 1];
      const curr = local[f];
      const next = local[f + 1];
      const denom = prev - 2 * curr + next;
      if (denom < -1e-9 && curr >= prev && curr >= next) {
        frac = clamp((0.5 * (prev - next)) / denom, -0.5, 0.5);
      }
    }
    return Math.max(0, (f + frac) * hopSec);
  });
  const ival = period * hopSec;
  // Extrapolate to cover silent intros/outros
  while (beats[0] - ival >= 0) beats.unshift(beats[0] - ival);
  while (beats[beats.length - 1] + ival <= duration - 0.02) beats.push(beats[beats.length - 1] + ival);
  return beats.map((t) => Number(t.toFixed(4)));
}

function medianInterval(beats, fallback) {
  if (!beats || beats.length < 3) return fallback;
  // Use multi-beat spans (up to 8 beats) to eliminate single-frame hopSec quantization bias on BPM
  const span = beats.length >= 16 ? 8 : beats.length >= 8 ? 4 : 1;
  const d = [];
  for (let i = span; i < beats.length; i++) {
    d.push((beats[i] - beats[i - span]) / span);
  }
  d.sort((a, b) => a - b);
  const m = d[d.length >> 1];
  return m > 0.2 && m < 1.5 ? m : fallback;
}

/**
 * Snap onset times to the nearest 1/4-beat subdivision of the (possibly non-uniform) beat list when
 * within `tolSec`, then merge duplicates keeping the strongest.
 */
function quantizeOnsets(onsets, beats, tolSec) {
  if (!beats || beats.length < 2 || !onsets.length) return onsets;
  const out = [];
  let bi = 0;
  for (const o of onsets) {
    while (bi < beats.length - 2 && beats[bi + 1] <= o.time) bi++;
    const b0 = beats[bi];
    const b1 = beats[bi + 1];
    const len = b1 - b0;
    let t = o.time;
    if (len > 0) {
      const pos = (o.time - b0) / len;
      const q = Math.round(pos * 4) / 4;
      const snapped = b0 + q * len;
      if (Math.abs(snapped - o.time) <= tolSec) t = snapped;
    }
    t = Number(t.toFixed(4));
    const last = out[out.length - 1];
    if (last && Math.abs(last.time - t) < 0.06) {
      if (o.strength > last.strength) {
        last.strength = o.strength;
        last.time = t;
      }
      continue;
    }
    out.push({ time: t, strength: o.strength });
  }
  return out;
}

/**
 * Computes 0.5s RMS energyCurve in [0..1] and segments song into contiguous musical sections.
 */
function buildEnergyAndSections(
  frameFullEnergy,
  frameKickEnergy,
  frameHatEnergy,
  hopSec,
  duration,
  beatInterval,
  beatOffset
) {
  const energyBinSec = 0.5;
  const numBins = Math.max(1, Math.ceil(duration / energyBinSec));
  const rawBins = new Float32Array(numBins);
  const totalFrames = frameFullEnergy.length;

  for (let b = 0; b < numBins; b++) {
    const startF = clamp(Math.floor((b * energyBinSec) / hopSec), 0, totalFrames - 1);
    const endF = clamp(Math.ceil(((b + 1) * energyBinSec) / hopSec), startF + 1, totalFrames);
    let sum = 0;
    const count = Math.max(1, endF - startF);
    for (let i = startF; i < endF; i++) {
      sum += frameFullEnergy[i] + frameKickEnergy[i] * 0.35 + frameHatEnergy[i] * 0.8;
    }
    rawBins[b] = Math.sqrt(sum / count);
  }

  const smoothed = new Float32Array(numBins);
  for (let b = 0; b < numBins; b++) {
    const prev = rawBins[Math.max(0, b - 1)];
    const curr = rawBins[b];
    const next = rawBins[Math.min(numBins - 1, b + 1)];
    smoothed[b] = prev * 0.22 + curr * 0.56 + next * 0.22;
  }

  const activeVals = new Float32Array(numBins);
  let activeCount = 0;
  for (let b = 0; b < numBins; b++) {
    if (smoothed[b] > 1e-5) activeVals[activeCount++] = smoothed[b];
  }
  const p95 = activeCount > 0 ? Math.max(1e-5, computePercentile(activeVals, activeCount, 0.95)) : 1;

  const energyCurve = new Float32Array(numBins);
  for (let b = 0; b < numBins; b++) {
    energyCurve[b] = Number(clamp(smoothed[b] / p95, 0, 1).toFixed(4));
  }

  // Segment timeline into bar-aligned phrase blocks (~2 bars each)
  const barSec = beatInterval * 4;
  const blockTargetSec = duration < 18 ? Math.max(2.0, barSec) : Math.max(3.2, barSec * 2);
  const blocks = [];
  let cursor = 0;
  let firstBoundary = beatOffset + blockTargetSec;
  if (firstBoundary < blockTargetSec * 0.65) firstBoundary += barSec;

  while (cursor < duration - 0.05) {
    let nextEdge = cursor === 0 ? firstBoundary : cursor + blockTargetSec;
    if (duration - nextEdge < blockTargetSec * 0.55) {
      nextEdge = duration;
    }
    nextEdge = Math.min(duration, nextEdge);

    const b0 = clamp(Math.floor(cursor / energyBinSec), 0, numBins - 1);
    const b1 = clamp(Math.ceil(nextEdge / energyBinSec), b0 + 1, numBins);
    let sumE = 0;
    let firstHalfE = 0;
    let secondHalfE = 0;
    let n1 = 0;
    let n2 = 0;
    const mid = (b0 + b1) * 0.5;
    for (let b = b0; b < b1; b++) {
      const e = energyCurve[b];
      sumE += e;
      if (b < mid) {
        firstHalfE += e;
        n1++;
      } else {
        secondHalfE += e;
        n2++;
      }
    }

    // Measure high-frequency / hat excitement ratio in block (distinguishes energetic buildups from warm breakdowns)
    const f0 = clamp(Math.floor(cursor / hopSec), 0, totalFrames - 1);
    const f1 = clamp(Math.ceil(nextEdge / hopSec), f0 + 1, totalFrames);
    let hatSum = 0;
    for (let f = f0; f < f1; f++) hatSum += frameHatEnergy[f];
    const hatRms = Math.sqrt(hatSum / Math.max(1, f1 - f0));

    const avgE = sumE / Math.max(1, b1 - b0);
    const slope = (n2 > 0 ? secondHalfE / n2 : avgE) - (n1 > 0 ? firstHalfE / n1 : avgE);

    blocks.push({
      start: cursor,
      end: nextEdge,
      energy: avgE,
      slope,
      hatRms,
      kind: 'verse'
    });
    cursor = nextEdge;
  }

  if (blocks.length === 0) {
    return {
      energyBinSec,
      energyCurve,
      sections: [{ start: 0, end: duration, kind: 'verse', energy: 0.5 }]
    };
  }

  const blockEnergies = new Float32Array(blocks.length);
  const blockHats = new Float32Array(blocks.length);
  for (let i = 0; i < blocks.length; i++) {
    blockEnergies[i] = blocks[i].energy;
    blockHats[i] = blocks[i].hatRms;
  }
  const medianE = computePercentile(blockEnergies, blocks.length, 0.5);
  const p75E = computePercentile(blockEnergies, blocks.length, 0.75);
  const medianHat = Math.max(1e-6, computePercentile(blockHats, blocks.length, 0.5));
  const dropThresh = clamp(Math.max(medianE + 0.11, p75E * 0.92), 0.63, 0.83);
  const introLimitSec = Math.min(10.0, duration * 0.16);

  // Pass 1: Identify intro, outro, and high-energy drops
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (blk.end <= introLimitSec && blk.energy < dropThresh * 0.85) {
      blk.kind = 'intro';
    } else if (
      i === blocks.length - 1 &&
      blocks.length >= 3 &&
      blk.energy < Math.min(0.66, medianE + 0.04)
    ) {
      blk.kind = 'outro';
    } else if (blk.energy >= dropThresh) {
      blk.kind = 'drop';
    } else {
      blk.kind = 'verse';
    }
  }

  // Pass 2: Mark rising/percussive buildups right before drops (preserving quiet post-drop breakdowns as 'verse')
  for (let i = 1; i < blocks.length; i++) {
    if (blocks[i].kind === 'drop' && blocks[i - 1].kind === 'verse') {
      const prevBlk = blocks[i - 1];
      const isQuietPostDropBreakdown =
        i >= 2 &&
        blocks[i - 2].kind === 'drop' &&
        prevBlk.energy < blocks[i - 2].energy * 0.72 &&
        prevBlk.slope <= 0.04;

      if (!isQuietPostDropBreakdown && (prevBlk.slope > 0.02 || prevBlk.hatRms > medianHat * 0.85 || prevBlk.energy >= medianE * 0.85)) {
        prevBlk.kind = 'buildup';
        if (
          i >= 2 &&
          blocks[i - 2].kind === 'verse' &&
          !(i >= 3 && blocks[i - 3].kind === 'drop' && blocks[i - 2].energy < blocks[i - 3].energy * 0.72) &&
          (blocks[i - 2].slope > 0.035 || blocks[i - 2].hatRms > medianHat * 1.05) &&
          prevBlk.energy >= blocks[i - 2].energy * 0.95
        ) {
          blocks[i - 2].kind = 'buildup';
        }
      }
    }
  }

  // Merge adjacent blocks sharing the same kind
  const sections = [];
  for (let i = 0; i < blocks.length; i++) {
    const blk = blocks[i];
    if (sections.length > 0 && sections[sections.length - 1].kind === blk.kind) {
      const prevSec = sections[sections.length - 1];
      const prevDur = prevSec.end - prevSec.start;
      const curDur = blk.end - blk.start;
      const totDur = Math.max(1e-6, prevDur + curDur);
      prevSec.energy = (prevSec.energy * prevDur + blk.energy * curDur) / totDur;
      prevSec.end = blk.end;
    } else {
      sections.push({
        start: blk.start,
        end: blk.end,
        kind: blk.kind,
        energy: blk.energy
      });
    }
  }

  sections[0].start = 0;
  sections[sections.length - 1].end = Number(duration.toFixed(4));
  for (let i = 0; i < sections.length; i++) {
    sections[i].start = Number(sections[i].start.toFixed(4));
    sections[i].end = Number(sections[i].end.toFixed(4));
    sections[i].energy = Number(clamp(sections[i].energy, 0, 1).toFixed(3));
    if (i > 0) sections[i].start = sections[i - 1].end;
  }

  return { energyBinSec, energyCurve, sections };
}

/**
 * Ensures ambient/sparse acoustic tracks still have playable rhythmic markers along the beat grid.
 */
function applySparseTrackFallbacks(kicks, snares, hats, beats, energyCurve, energyBinSec, duration) {
  const getEnergyAt = (t) => {
    if (!energyCurve || energyCurve.length === 0) return 0.5;
    const idx = clamp(Math.floor(t / energyBinSec), 0, energyCurve.length - 1);
    return energyCurve[idx];
  };

  const hasNearby = (arr, t, tol) => {
    let lo = 0;
    let hi = arr.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const dt = arr[mid].time - t;
      if (Math.abs(dt) <= tol) return true;
      if (dt < 0) lo = mid + 1;
      else hi = mid - 1;
    }
    return false;
  };

  const minKicks = Math.max(4, Math.floor(duration / 4.2));
  if (kicks.length < minKicks && beats.length > 0) {
    const added = [];
    for (let i = 0; i < beats.length; i += 2) {
      const t = beats[i];
      if (!hasNearby(kicks, t, 0.24)) {
        const e = getEnergyAt(t);
        added.push({
          time: Number(t.toFixed(4)),
          strength: Number(clamp(0.34 + e * 0.48, 0.28, 0.86).toFixed(3))
        });
      }
    }
    kicks.push(...added);
    kicks.sort((a, b) => a.time - b.time);
  }

  const minSnares = Math.max(3, Math.floor(duration / 5.5));
  if (snares.length < minSnares && beats.length > 1) {
    const added = [];
    for (let i = 1; i < beats.length; i += 2) {
      const t = beats[i];
      if (!hasNearby(snares, t, 0.24)) {
        const e = getEnergyAt(t);
        added.push({
          time: Number(t.toFixed(4)),
          strength: Number(clamp(0.32 + e * 0.45, 0.26, 0.82).toFixed(3))
        });
      }
    }
    snares.push(...added);
    snares.sort((a, b) => a.time - b.time);
  }

  const minHats = Math.max(3, Math.floor(duration / 8.0));
  if (hats.length < minHats && beats.length > 2) {
    const beatStep = beats.length > 1 ? beats[1] - beats[0] : 0.5;
    const added = [];
    for (let i = 2; i < beats.length; i += 4) {
      const t = beats[i] + beatStep * 0.5;
      if (t < duration - 0.15 && !hasNearby(hats, t, 0.2)) {
        const e = getEnergyAt(t);
        added.push({
          time: Number(t.toFixed(4)),
          strength: Number(clamp(0.3 + e * 0.45, 0.25, 0.8).toFixed(3))
        });
      }
    }
    hats.push(...added);
    hats.sort((a, b) => a.time - b.time);
  }
}

/**
 * Analyzes a decoded AudioBuffer into the canonical Beatmap contract.
 * Optimized time-domain multi-band IIR pipeline (<100ms DSP compute even for 6-minute tracks).
 */
export async function analyzeAudioBuffer(audioBuffer, meta = {}, onProgress = () => {}) {
  const duration = Number(audioBuffer.duration.toFixed(4));
  const rawSampleRate = audioBuffer.sampleRate || 44100;
  const numChannels = Math.max(1, audioBuffer.numberOfChannels || 1);
  const rawLength = audioBuffer.length;

  onProgress(0.1, 'Mezclando canales de audio...');
  await nextTick();

  // Decimate 3x for >=40kHz (sr ~14700-16000 Hz, Nyquist ~7.35-8kHz) or 2x for >=24kHz
  const decim = rawSampleRate >= 40000 ? 3 : rawSampleRate >= 24000 ? 2 : 1;
  const sr = rawSampleRate / decim;
  const monoLen = Math.max(1, Math.floor(rawLength / decim));
  const mono = new Float32Array(monoLen);

  if (numChannels === 1) {
    const ch0 = audioBuffer.getChannelData(0);
    if (decim === 3) {
      const inv3 = 1 / 3;
      for (let i = 0, idx = 0; i < monoLen; i++, idx += 3) {
        mono[i] = (ch0[idx] + ch0[idx + 1] + ch0[idx + 2]) * inv3;
      }
    } else if (decim === 2) {
      for (let i = 0, idx = 0; i < monoLen; i++, idx += 2) {
        mono[i] = (ch0[idx] + ch0[idx + 1]) * 0.5;
      }
    } else {
      mono.set(ch0.subarray(0, monoLen));
    }
  } else {
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = audioBuffer.getChannelData(1);
    if (decim === 3) {
      const inv6 = 1 / 6;
      for (let i = 0, idx = 0; i < monoLen; i++, idx += 3) {
        mono[i] =
          (ch0[idx] + ch1[idx] + ch0[idx + 1] + ch1[idx + 1] + ch0[idx + 2] + ch1[idx + 2]) * inv6;
      }
    } else if (decim === 2) {
      for (let i = 0, idx = 0; i < monoLen; i++, idx += 2) {
        mono[i] = (ch0[idx] + ch1[idx] + ch0[idx + 1] + ch1[idx + 1]) * 0.25;
      }
    } else {
      for (let i = 0; i < monoLen; i++) {
        mono[i] = (ch0[i] + ch1[i]) * 0.5;
      }
    }
  }

  const songHash =
    typeof meta.songHash === 'number'
      ? meta.songHash >>> 0
      : hashFloatSamples(mono, duration);

  onProgress(0.35, 'Filtrando bandas Kick, Snare y Hi-Hat...');

  // 3 rhythmic bands:
  // 1) Kick: Bandpass 55-160 Hz (rejects sustained 35-50 Hz sub-bass/808 rumble while keeping punch!)
  // 2) Snare: Bandpass ~220-3800 Hz + high-frequency transient weighting
  // 3) Hat / Chaos: Highpass > 5200 Hz (clamped safely below Nyquist for low-SR files)
  const kickHP = makeHighpassCoeffs(55, sr);
  const kickLP = makeLowpassCoeffs(160, sr);
  const snareHP = makeHighpassCoeffs(220, sr);
  const snareLP = makeLowpassCoeffs(Math.min(3800, sr * 0.42), sr);
  const hatHP = makeHighpassCoeffs(Math.min(5200, sr * 0.37), sr);

  // Use exact hopSec = hopSamples / sr so zero timing drift accumulates over 6 minutes!
  const hopSamples = Math.max(1, Math.round(sr * 0.01));
  const hopSec = hopSamples / sr;
  const numFrames = Math.max(2, Math.ceil(monoLen / hopSamples));

  const frameKickE = new Float32Array(numFrames);
  const frameSnareE = new Float32Array(numFrames);
  const frameSnareTransE = new Float32Array(numFrames);
  const frameHatE = new Float32Array(numFrames);
  const frameFullE = new Float32Array(numFrames);

  let khz1 = 0, khz2 = 0;
  let kz1 = 0, kz2 = 0;
  let shz1 = 0, shz2 = 0;
  let slz1 = 0, slz2 = 0;
  let hz1 = 0, hz2 = 0;
  let prevSnareY = 0;
  const diffScale = sr / 12000;

  const kh_b0 = kickHP.b0, kh_b1 = kickHP.b1, kh_b2 = kickHP.b2, kh_a1 = kickHP.a1, kh_a2 = kickHP.a2;
  const k_b0 = kickLP.b0, k_b1 = kickLP.b1, k_b2 = kickLP.b2, k_a1 = kickLP.a1, k_a2 = kickLP.a2;
  const sh_b0 = snareHP.b0, sh_b1 = snareHP.b1, sh_b2 = snareHP.b2, sh_a1 = snareHP.a1, sh_a2 = snareHP.a2;
  const sl_b0 = snareLP.b0, sl_b1 = snareLP.b1, sl_b2 = snareLP.b2, sl_a1 = snareLP.a1, sl_a2 = snareLP.a2;
  const h_b0 = hatHP.b0, h_b1 = hatHP.b1, h_b2 = hatHP.b2, h_a1 = hatHP.a1, h_a2 = hatHP.a2;

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSamples;
    const end = Math.min(monoLen, start + hopSamples);
    const invCount = 1 / Math.max(1, end - start);

    let sumK = 0;
    let sumS = 0;
    let sumST = 0;
    let sumH = 0;
    let sumFull = 0;

    for (let i = start; i < end; i++) {
      const x = mono[i];
      sumFull += x * x;

      const yKH = kh_b0 * x + khz1;
      khz1 = kh_b1 * x - kh_a1 * yKH + khz2;
      khz2 = kh_b2 * x - kh_a2 * yKH;

      const yK = k_b0 * yKH + kz1;
      kz1 = k_b1 * yKH - k_a1 * yK + kz2;
      kz2 = k_b2 * yKH - k_a2 * yK;
      sumK += yK * yK;

      const ySH = sh_b0 * x + shz1;
      shz1 = sh_b1 * x - sh_a1 * ySH + shz2;
      shz2 = sh_b2 * x - sh_a2 * ySH;

      const yS = sl_b0 * ySH + slz1;
      slz1 = sl_b1 * ySH - sl_a1 * yS + slz2;
      slz2 = sl_b2 * ySH - sl_a2 * yS;

      const dS = (yS - prevSnareY) * diffScale;
      prevSnareY = yS;
      const weightedS = yS * 0.62 + dS * 0.98;
      sumS += yS * yS;
      sumST += weightedS * weightedS;

      const yH = h_b0 * x + hz1;
      hz1 = h_b1 * x - h_a1 * yH + hz2;
      hz2 = h_b2 * x - h_a2 * yH;
      sumH += yH * yH;
    }

    frameKickE[f] = sumK * invCount;
    frameSnareE[f] = sumS * invCount;
    frameSnareTransE[f] = sumST * invCount;
    frameHatE[f] = sumH * invCount;
    frameFullE[f] = sumFull * invCount;
  }

  onProgress(0.72, 'Detectando BPM, golpes y secciones...');
  await nextTick();

  // Short-window (~20ms) RMS amplitude per band
  const kAmpArr = new Float32Array(numFrames);
  const sMidArr = new Float32Array(numFrames);
  const sTransArr = new Float32Array(numFrames);
  const hAmpArr = new Float32Array(numFrames);
  for (let f = 0; f < numFrames; f++) {
    const p = f > 0 ? f - 1 : 0;
    kAmpArr[f] = Math.sqrt((frameKickE[f] + frameKickE[p]) * 0.5);
    sMidArr[f] = Math.sqrt((frameSnareE[f] + frameSnareE[p]) * 0.5);
    sTransArr[f] = Math.sqrt((frameSnareTransE[f] + frameSnareTransE[p]) * 0.5);
    hAmpArr[f] = Math.sqrt((frameHatE[f] + frameHatE[p]) * 0.5);
  }

  // Log-compressed (loudness-invariant) positive onset flux. Linear-amplitude flux was dominated by
  // the loudest passages and by sustained bass notes in heavily-mastered tracks, which broke detection
  // on many real songs. Log compression relative to each band's own loudness fixes that.
  const bandRef = (arr) => Math.max(1e-7, computePercentile(arr, arr.length, 0.95));
  const kRef = bandRef(kAmpArr);
  const sRef = bandRef(sTransArr);
  const hRef = bandRef(hAmpArr);
  const LOG_GAMMA = 60;
  const logC = (amp, ref) => Math.log1p((LOG_GAMMA * amp) / ref);

  const kickFlux = new Float32Array(numFrames);
  const snareFlux = new Float32Array(numFrames);
  const hatFlux = new Float32Array(numFrames);

  for (let f = 2; f < numFrames; f++) {
    // 2-frame lag difference catches softer attacks that spread over >10ms
    let kDiff = logC(kAmpArr[f], kRef) - logC(kAmpArr[f - 2], kRef);
    if (kDiff > 0) {
      // Suppress pure snare/cymbal transients bleeding down into the 120-160 Hz upper kick edge
      const snareDomRatio = (sTransArr[f] / sRef) / (kAmpArr[f] / kRef + 0.08);
      if (snareDomRatio > 2.4 && hAmpArr[f] / hRef > (kAmpArr[f] / kRef) * 0.55) {
        kDiff *= clamp(1 - (snareDomRatio - 2.4) * 0.35, 0.12, 1.0);
      }
      kickFlux[f] = kDiff;
    }

    let sDiff = logC(sTransArr[f], sRef) - logC(sTransArr[f - 2], sRef);
    if (sDiff > 0) {
      // Suppress pure sub-bass bleed when low/mid ratio is overwhelmingly sub-heavy
      const lowMidRatio = kAmpArr[f] / (sMidArr[f] + hAmpArr[f] * 1.45 + 1e-6);
      if (lowMidRatio > 2.2) {
        sDiff *= clamp(1 - (lowMidRatio - 2.2) * 0.38, 0.08, 1.0);
      }
      snareFlux[f] = sDiff;
    }

    const hDiff = logC(hAmpArr[f], hRef) - logC(hAmpArr[f - 2], hRef);
    hatFlux[f] = hDiff > 0 ? hDiff : 0;
  }
  // Remove the duplicate peak the 2-frame lag produces (keep sharp onset location)
  const sharpen = (arr) => {
    const out = new Float32Array(arr.length);
    for (let i = 1; i < arr.length - 1; i++) {
      out[i] = Math.max(0, arr[i] - 0.5 * Math.min(arr[i - 1], arr[i + 1]));
    }
    return out;
  };
  const kickFluxS = sharpen(kickFlux);
  const snareFluxS = sharpen(snareFlux);
  const hatFluxS = sharpen(hatFlux);

  let kicks = pickOnsetPeaks(kickFluxS, hopSec, 0.19, 0.76, 0.14);
  let snares = pickOnsetPeaks(snareFluxS, hopSec, 0.18, 0.84, 0.15);
  let hats = pickOnsetPeaks(hatFluxS, hopSec, 0.14, 0.86, 0.15);

  const manualBpmVal = Number(meta.manualBpm);
  const hasManualBpm = Number.isFinite(manualBpmVal) && manualBpmVal >= 40 && manualBpmVal <= 260;

  let bpm;
  let beatInterval;
  let beatOffset;
  let beats;
  let downbeats = [];
  let beatEngine = 'dsp';

  if (hasManualBpm) {
    // User-provided exact BPM: phase-align to kick/snare flux while locking exact beat interval
    bpm = Number(manualBpmVal.toFixed(1));
    beatInterval = 60 / bpm;
    const phaseGrid = alignPhaseToFixedBpm(kickFluxS, snareFluxS, kicks, snares, hopSec, bpm, duration);
    beatOffset = phaseGrid.beatOffset;
    beats = phaseGrid.beats;
    beatEngine = 'manual';
  } else {
    const requestedTracker = meta.beatTracker || 'dsp';
    const allowWasmTrackers = false;
    let usedExternal = false;

    const alignBeatZeroByKickSnare = (beatArr) => {
      if (!Array.isArray(beatArr) || beatArr.length < 8) return beatArr;
      let evenK = 0, oddK = 0, evenS = 0, oddS = 0;
      const sampleNear = (fluxArr, t) => {
        const idx = Math.round(t / hopSec);
        if (idx < 1 || idx >= fluxArr.length - 1) return 0;
        return Math.max(fluxArr[idx - 1], fluxArr[idx], fluxArr[idx + 1]);
      };
      for (let bi = 0; bi < beatArr.length; bi++) {
        const kv = sampleNear(kickFluxS, beatArr[bi]);
        const sv = sampleNear(snareFluxS, beatArr[bi]);
        if (bi % 2 === 0) { evenK += kv; evenS += sv; }
        else { oddK += kv; oddS += sv; }
      }
      const normK = Math.max(1e-6, evenK + oddK);
      const normS = Math.max(1e-6, evenS + oddS);
      const evenDownScore = (evenK / normK) * 1.25 + (oddS / normS) * 1.0;
      const oddDownScore = (oddK / normK) * 1.25 + (evenS / normS) * 1.0;
      return oddDownScore > evenDownScore + 0.08 ? beatArr.slice(1) : beatArr;
    };

    // Option A: Neural "Beat This!" (CPJKU ISMIR 2024, ONNX WASM)
    if (allowWasmTrackers && requestedTracker === 'beat_this') {
      try {
        const neural = await extractBeatsWithBeatThis(audioBuffer, (pct, msg) => {
          onProgress(clamp(pct / 100, 0.35, 0.92), msg);
        });
        if (neural && Array.isArray(neural.beats) && neural.beats.length >= 8) {
          beats = neural.beats.slice();
          downbeats = Array.isArray(neural.downbeats) ? neural.downbeats.slice() : [];
          if (downbeats.length >= 2) {
            let evenDb = 0, oddDb = 0, bPtr = 0;
            for (let d = 0; d < downbeats.length; d++) {
              const dbt = downbeats[d];
              while (bPtr + 1 < beats.length && Math.abs(beats[bPtr + 1] - dbt) <= Math.abs(beats[bPtr] - dbt)) {
                bPtr++;
              }
              if (Math.abs(beats[bPtr] - dbt) <= 0.12) {
                if (bPtr % 2 === 0) evenDb++;
                else oddDb++;
              }
            }
            if (oddDb > evenDb) beats = beats.slice(1);
          }
          beatInterval = Number.isFinite(neural.beatInterval) && neural.beatInterval >= 0.24 ? neural.beatInterval : medianInterval(beats, 0.5);
          bpm = Number((60 / beatInterval).toFixed(1));
          beatOffset = beats.length ? beats[0] : neural.beatOffset;
          beatEngine = 'beat_this_small0';
          usedExternal = true;
          console.info(`[BEAT BONK!] Beat This! neural tracker: ${bpm} BPM, ${beats.length} beats, ${downbeats.length} downbeats`);
        }
      } catch (err) {
        console.warn('[BEAT BONK!] Beat This! ONNX unavailable, falling back to DSP:', err?.message || err);
      }
    }

    // Option B: Essentia.js (MTG UPF C++ WASM RhythmExtractor2013 "degara" — 6x faster + half-tempo rescue!)
    if (allowWasmTrackers && requestedTracker === 'essentia') {
      try {
        const ess = await extractBeatsWithEssentia(audioBuffer, (pct, msg) => {
          onProgress(clamp(pct / 100, 0.35, 0.92), msg);
        });
        if (ess && Array.isArray(ess.beats) && ess.beats.length >= 8) {
          let essBeats = ess.beats.slice();
          let essIbi = medianInterval(essBeats, ess.beatInterval);
          let essBpm = 60 / essIbi;

          // Rescue Essentia's classic half-tempo bias on fast songs (DnB 174 -> 87, Pop-Punk 170 -> 85):
          // If detected BPM < 100 and midpoints have strong rhythmic kick/snare energy, double cleanly!
          if (essBpm < 100 && essBeats.length >= 8) {
            const sampleNear = (fluxArr, t) => {
              const idx = Math.round(t / hopSec);
              if (idx < 1 || idx >= fluxArr.length - 1) return 0;
              return Math.max(fluxArr[idx - 1], fluxArr[idx], fluxArr[idx + 1]);
            };
            let onE = 0, midE = 0, onK = 0, midK = 0, onS = 0, midS = 0;
            for (let i = 0; i + 1 < essBeats.length; i++) {
              const t0 = essBeats[i];
              const tm = 0.5 * (essBeats[i] + essBeats[i + 1]);
              const k0 = sampleNear(kickFluxS, t0), s0 = sampleNear(snareFluxS, t0);
              const km = sampleNear(kickFluxS, tm), sm = sampleNear(snareFluxS, tm);
              onK += k0; onS += s0; onE += k0 + s0;
              midK += km; midS += sm; midE += km + sm;
            }
            const midRatio = midE / Math.max(1e-6, onE);
            // Distinct kick/snare alternation between main ticks & midpoints proves half-tempo!
            const alternating = (onK > midK * 1.25 && midS > onS * 1.25) || (midK > onK * 1.25 && onS > midS * 1.25);
            if (midRatio >= 0.58 || (midRatio >= 0.42 && alternating)) {
              const doubled = [];
              for (let i = 0; i < essBeats.length; i++) {
                doubled.push(essBeats[i]);
                if (i + 1 < essBeats.length) {
                  doubled.push(Number((0.5 * (essBeats[i] + essBeats[i + 1])).toFixed(4)));
                }
              }
              essBeats = doubled;
              essIbi = medianInterval(essBeats, essIbi * 0.5);
              essBpm = 60 / essIbi;
            }
          }

          // Extrapolate missing intro/outro beats & fill any gaps so enemies/reticle stay continuous
          const regBeats = [];
          for (let i = 0; i < essBeats.length; i++) {
            const cur = essBeats[i];
            if (regBeats.length > 0) {
              const prev = regBeats[regBeats.length - 1];
              const gap = cur - prev;
              if (gap > essIbi * 1.55) {
                const steps = Math.max(2, Math.round(gap / essIbi));
                for (let s = 1; s < steps; s++) regBeats.push(Number((prev + (gap * s) / steps).toFixed(4)));
              }
            }
            regBeats.push(cur);
          }
          const introFill = [];
          let hd = regBeats[0];
          while (hd - essIbi >= 0.0) { hd -= essIbi; introFill.push(Number(hd.toFixed(4))); }
          introFill.reverse();
          let finalEss = introFill.concat(regBeats);
          let tl = finalEss[finalEss.length - 1];
          while (tl + essIbi <= duration - 0.12) { tl += essIbi; finalEss.push(Number(tl.toFixed(4))); }

          beats = alignBeatZeroByKickSnare(finalEss);
          beatInterval = medianInterval(beats, essIbi);
          bpm = Number((60 / beatInterval).toFixed(1));
          beatOffset = beats.length ? beats[0] : ess.beatOffset;
          beatEngine = 'essentia_rhythm2013';
          usedExternal = true;
          console.info(`[BEAT BONK!] Essentia.js tracker: ${bpm} BPM, ${beats.length} beats`);
        }
      } catch (err) {
        console.warn('[BEAT BONK!] Essentia.js WASM unavailable, falling back to DSP:', err?.message || err);
      }
    }

    // Option C: Built-in Classic DSP (v0.9) — also automatic fallback when offline/file://
    if (!usedExternal) {
      const tempo = estimateTempoAndGrid(kickFluxS, snareFluxS, hatFluxS, kicks, snares, hopSec, duration);
      const tracked = trackBeatsDP(kickFluxS, snareFluxS, hatFluxS, hopSec, tempo.bpm, duration);
      beats = alignBeatZeroByKickSnare(tracked.length >= 8 ? tracked : tempo.beats);
      beatInterval = medianInterval(beats, tempo.beatInterval);
      bpm = Number((60 / beatInterval).toFixed(1));
      beatOffset = beats.length ? beats[0] : tempo.beatOffset;
      beatEngine = 'dsp';
      console.info(`[BEAT BONK!] DSP Clásico tracker: ${bpm} BPM, ${beats.length} beats`);
    }
  }

  // Snap onsets to the nearest 16th-note subdivision of the tracked beats (when close) so enemies
  // move tightly in time and PERFECT BEAT windows line up with what you hear.
  kicks = quantizeOnsets(kicks, beats, 0.05);
  snares = quantizeOnsets(snares, beats, 0.05);
  hats = quantizeOnsets(hats, beats, 0.04);

  const { energyBinSec, energyCurve, sections } = buildEnergyAndSections(
    frameFullE,
    frameKickE,
    frameHatE,
    hopSec,
    duration,
    beatInterval,
    beatOffset
  );

  applySparseTrackFallbacks(kicks, snares, hats, beats, energyCurve, energyBinSec, duration);

  const climax = detectClimaxWindow(energyCurve, energyBinSec, beats, beatInterval, duration);

  onProgress(1.0, '¡Mapa rítmico completado!');

  return {
    title: meta.title || 'Pista sin título',
    isDemo: Boolean(meta.isDemo),
    manualBpm: hasManualBpm ? bpm : null,
    duration,
    bpm,
    beatInterval: Number(beatInterval.toFixed(6)),
    beatOffset,
    songHash,
    kicks,
    snares,
    hats,
    beats,
    downbeats,
    beatEngine,
    energyCurve,
    energyBinSec,
    sections,
    climax
  };
}

/**
 * Finds the loudest 32-to-64 beat contiguous window in the second half of the song ("Prueba Final").
 */
function detectClimaxWindow(energyCurve, energyBinSec, beats, beatInterval, duration) {
  const safeInterval = Math.max(0.25, Number(beatInterval) || 0.5);
  const halfStart = duration * 0.5;
  const maxEnd = Math.max(halfStart + 4, duration - 2.6);
  const availBeats = Math.floor((maxEnd - halfStart) / safeInterval);

  // Target 32..64 beats depending on song length (e.g. 32 on ~68s demo, 48-64 on 3+ min tracks)
  const targetBeats =
    availBeats >= 64 ? 64 : availBeats >= 48 ? 48 : availBeats >= 32 ? 32 : Math.max(8, availBeats);
  const winDur = Math.min(maxEnd - halfStart, targetBeats * safeInterval);

  if (winDur < 3 || !energyCurve || energyCurve.length === 0) {
    return null;
  }

  const binSec = energyBinSec || 0.5;
  const n = energyCurve.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + energyCurve[i];

  const avgEnergy = (t0, t1) => {
    const i0 = clamp(Math.floor(t0 / binSec), 0, n - 1);
    const i1 = clamp(Math.ceil(t1 / binSec), i0 + 1, n);
    return (prefix[i1] - prefix[i0]) / Math.max(1, i1 - i0);
  };

  let bestStart = halfStart;
  let bestAvg = -1;
  const stepSec = Math.max(0.5, safeInterval * 2);
  for (let t = halfStart; t + winDur <= maxEnd + 0.01; t += stepSec) {
    const e = avgEnergy(t, t + winDur);
    if (e > bestAvg) {
      bestAvg = e;
      bestStart = t;
    }
  }

  // Snap climax start to the nearest beat timestamp if available
  if (Array.isArray(beats) && beats.length > 0) {
    let closest = bestStart;
    let minDiff = Infinity;
    for (let i = 0; i < beats.length; i++) {
      const d = Math.abs(beats[i] - bestStart);
      if (d < minDiff && beats[i] >= halfStart - safeInterval && beats[i] + winDur <= maxEnd + 0.5) {
        minDiff = d;
        closest = beats[i];
      }
    }
    bestStart = closest;
  }

  const end = Math.min(maxEnd, bestStart + winDur);
  return {
    start: Number(bestStart.toFixed(3)),
    end: Number(end.toFixed(3)),
    beatCount: Math.round((end - bestStart) / safeInterval),
    avgEnergy: Number(clamp(bestAvg, 0, 1).toFixed(3))
  };
}

/**
 * Decodes an uploaded audio File, validates duration limits, and builds its deterministic Beatmap.
 */
export async function decodeAndAnalyzeFile(file, audioCtx, onProgress = () => {}, options = {}) {
  if (!file) {
    const err = new Error('No se seleccionó ningún archivo de audio.');
    err.code = 'NO_FILE';
    throw err;
  }

  onProgress(0.05, 'Leyendo archivo de audio...');
  const arrayBuffer = await file.arrayBuffer();
  const songHash = fnv1aHashBytes(new Uint8Array(arrayBuffer));

  onProgress(0.16, 'Decodificando audio...');
  let audioBuffer;
  try {
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
  } catch (decodeErr) {
    const err = new Error('No se pudo decodificar el archivo de audio (formato no compatible o dañado).');
    err.code = 'DECODE_ERROR';
    err.cause = decodeErr;
    throw err;
  }

  if (audioBuffer.duration > CONFIG.MAX_SONG_DURATION_SEC) {
    const err = new Error('La canción supera el límite máximo de 10:00 minutos.');
    err.code = 'DURATION_LIMIT';
    throw err;
  }

  if (audioBuffer.duration < CONFIG.MIN_SONG_DURATION_SEC) {
    const err = new Error('La canción es demasiado corta (mínimo 8 segundos).');
    err.code = 'TOO_SHORT';
    throw err;
  }

  const beatmap = await analyzeAudioBuffer(
    audioBuffer,
    {
      title: cleanTitleFromFilename(file.name),
      isDemo: false,
      songHash,
      manualBpm: options?.manualBpm ?? null,
      beatTracker: options?.beatTracker || 'dsp'
    },
    (pct, label) => onProgress(0.24 + pct * 0.76, label)
  );

  return { audioBuffer, beatmap };
}

/**
 * Procedurally synthesizes "⚡ NEON BONK RUSH — Demo Synth" (~68s, 128 BPM stereo AudioBuffer).
 * Uses fast multiplicative envelopes so the entire 68s stereo track renders in <100ms!
 */
export function createDemoSongBuffer(audioCtx) {
  const sr = audioCtx && audioCtx.sampleRate ? audioCtx.sampleRate : 44100;
  const duration = 68.0;
  const totalSamples = Math.floor(duration * sr);
  const buffer = audioCtx.createBuffer(2, totalSamples, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const bpm = 128;
  const beatSec = 60 / bpm;       // 0.46875s
  const stepSec = beatSec * 0.25; // 16th note = 0.1171875s

  // Deterministic noise & sine wave tables for blazing-fast synthesis
  const rng = createRNG(0xbea7b04c);
  const noiseTbl = new Float32Array(65536);
  for (let i = 0; i < 65536; i++) {
    noiseTbl[i] = rng.next() * 2 - 1;
  }
  const SINE_SIZE = 4096;
  const SINE_MASK = SINE_SIZE - 1;
  const sineTbl = new Float32Array(SINE_SIZE);
  for (let i = 0; i < SINE_SIZE; i++) {
    sineTbl[i] = Math.sin((i / SINE_SIZE) * Math.PI * 2);
  }

  const midiToHz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

  // --- Additive Drum & Synth Event Renderers ---
  const addKick = (timeSec, gain = 0.85, punch = 1.0) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const len = Math.min(Math.floor(0.22 * sr), totalSamples - start);
    let phase = 0;
    const baseInc = (47 / sr) * SINE_SIZE;
    let sweepInc = ((125 * punch) / sr) * SINE_SIZE;
    const sweepDecay = Math.exp(-44 / sr);
    let ampEnv = 1.0;
    const ampDecay = Math.exp(-11.5 / sr);
    const attackSamples = Math.max(1, Math.floor(0.0025 * sr));

    for (let i = 0; i < len; i++) {
      phase += baseInc + sweepInc;
      sweepInc *= sweepDecay;
      ampEnv *= ampDecay;
      const att = i < attackSamples ? i / attackSamples : 1;
      const idx1 = phase & SINE_MASK;
      const idx2 = (idx1 << 1) & SINE_MASK;
      const sample = (sineTbl[idx1] * 1.08 + sineTbl[idx2] * 0.14) * ampEnv * att * gain;
      left[start + i] += sample;
      right[start + i] += sample;
    }
  };

  const addSnare = (timeSec, gain = 0.65, isClap = false) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const dur = isClap ? 0.15 : 0.175;
    const len = Math.min(Math.floor(dur * sr), totalSamples - start);
    let phase = 0;
    const baseBodyInc = (154 / sr) * SINE_SIZE;
    let sweepBodyInc = (96 / sr) * SINE_SIZE;
    const sweepDecay = Math.exp(-38 / sr);
    let bodyEnv = isClap ? 0 : 0.46;
    const bodyDecay = Math.exp(-24 / sr);

    let noiseEnv = 1.0;
    const noiseDecay = Math.exp(-(isClap ? 21 : 17.5) / sr);
    const flam1 = Math.floor(0.011 * sr);
    const flam2 = Math.floor(0.022 * sr);

    let bpState = 0;
    let lpState = 0;
    const noiseSeed = (start * 17) & 65535;

    for (let i = 0; i < len; i++) {
      phase += baseBodyInc + sweepBodyInc;
      sweepBodyInc *= sweepDecay;
      const body = bodyEnv > 0.001 ? sineTbl[phase & SINE_MASK] * bodyEnv : 0;
      bodyEnv *= bodyDecay;

      let clapEnv;
      if (isClap) {
        if (i < flam1) clapEnv = 0.72;
        else if (i < flam2) clapEnv = 0.85;
        else {
          clapEnv = noiseEnv;
          noiseEnv *= noiseDecay;
        }
      } else {
        clapEnv = noiseEnv;
        noiseEnv *= noiseDecay;
      }

      const rawN = noiseTbl[(noiseSeed + i) & 65535];
      lpState += 0.52 * (rawN - lpState);
      bpState += 0.12 * (lpState - bpState);
      const crispNoise = (lpState - bpState) * 1.68;

      const s = (body + crispNoise * clapEnv) * gain;
      left[start + i] += s * 1.03;
      right[start + i] += s * 0.97;
    }
  };

  const addHat = (timeSec, gain = 0.34, open = false, pan = 0.12) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const dur = open ? 0.115 : 0.042;
    const len = Math.min(Math.floor(dur * sr), totalSamples - start);
    let env = 1.0;
    const envDecay = Math.exp(-(open ? 24 : 72) / sr);
    const seed = (start * 31) & 65535;
    let prevN = 0;
    let prevN2 = 0;
    const gainL = gain * (1 - pan);
    const gainR = gain * (1 + pan);

    for (let i = 0; i < len; i++) {
      const n = noiseTbl[(seed + i) & 65535];
      const hp = n - 1.55 * prevN + 0.62 * prevN2;
      prevN2 = prevN;
      prevN = n;
      const metal = (i * 7919) & 64 ? 0.22 : -0.22;
      const s = (hp * 0.56 + (metal - prevN * 0.15) * 0.34) * env;
      env *= envDecay;
      left[start + i] += s * gainL;
      right[start + i] += s * gainR;
    }
  };

  const addBassNote = (timeSec, durSec, midi, gain = 0.38, cutoffNorm = 0.085, duckAttack = false) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const len = Math.min(Math.floor(durSec * sr), totalSamples - start);
    const inc = midiToHz(midi) / sr;
    let ph = 0;
    let lp = 0;
    let filtBoost = 1.8;
    const filtDecay = Math.exp(-16 / sr);
    const attSamples = Math.max(1, Math.floor((duckAttack ? 0.055 : 0.008) * sr));
    const relSamples = Math.max(1, Math.floor(0.02 * sr));
    const relStart = len - relSamples;

    for (let i = 0; i < len; i++) {
      ph += inc;
      if (ph >= 1) ph -= 1;
      const saw = ph * 2 - 1;
      const pulse = ph < 0.48 ? 0.55 : -0.55;
      const raw = saw * 0.65 + pulse * 0.35;
      const c = clamp(cutoffNorm * (1 + filtBoost), 0.015, 0.45);
      filtBoost *= filtDecay;
      lp += c * (raw - lp);

      const att = i < attSamples ? (duckAttack ? 0.15 + 0.85 * (i / attSamples) : i / attSamples) : 1;
      const rel = i > relStart ? (len - i) / relSamples : 1;
      const s = lp * gain * att * rel;
      left[start + i] += s;
      right[start + i] += s;
    }
  };

  const addLeadNote = (timeSec, durSec, midi, gain = 0.24, pan = 0, bright = 0.34, glideFromMidi = null) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const len = Math.min(Math.floor(durSec * sr), totalSamples - start);
    const targetFreq = midiToHz(midi);
    const startFreq = glideFromMidi !== null ? midiToHz(glideFromMidi) : targetFreq;
    const glideSamples = Math.max(1, Math.floor(0.045 * sr));
    const attSamples = Math.max(1, Math.floor(0.007 * sr));
    const relSamples = Math.max(1, Math.floor(0.025 * sr));
    const relStart = len - relSamples;
    const vibStep = (36 / (Math.PI * 2 * sr)) * SINE_SIZE;

    let vibPh = 0;
    let ph1 = 0;
    let ph2 = 0.27;
    let lp = 0;
    let sustainBoost = 0.35;
    const sustainDecay = Math.exp(-7 / sr);
    const gL = gain * (1 - pan * 0.5);
    const gR = gain * (1 + pan * 0.5);

    for (let i = 0; i < len; i++) {
      const glideAlpha = glideFromMidi !== null && i < glideSamples ? i / glideSamples : 1;
      vibPh += vibStep;
      const vib = 1 + sineTbl[vibPh & SINE_MASK] * 0.0032;
      const f = (startFreq + (targetFreq - startFreq) * glideAlpha) * vib;
      const inc = f / sr;

      ph1 += inc;
      if (ph1 >= 1) ph1 -= 1;
      ph2 += inc * 1.0055;
      if (ph2 >= 1) ph2 -= 1;

      const osc1 = (ph1 * 2 - 1) * 0.55 + (ph1 < 0.25 ? 0.45 : -0.45);
      const osc2 = ph2 * 2 - 1;
      const raw = (osc1 + osc2) * 0.5;
      lp += bright * (raw - lp);

      const att = i < attSamples ? i / attSamples : 1;
      const rel = i > relStart ? (len - i) / relSamples : 1;
      const env = att * (0.65 + sustainBoost) * rel;
      sustainBoost *= sustainDecay;

      left[start + i] += (lp * 0.7 + osc1 * 0.3) * env * gL;
      right[start + i] += (lp * 0.7 + osc2 * 0.3) * env * gR;
    }
  };

  const addPadChord = (timeSec, durSec, midis, gain = 0.13, cutoff = 0.11) => {
    const start = Math.floor(timeSec * sr);
    if (start >= totalSamples || start < 0) return;
    const len = Math.min(Math.floor(durSec * sr), totalSamples - start);
    const incs = midis.map((m) => midiToHz(m) / sr);
    const nVoices = incs.length;
    const phasesA = new Float64Array(nVoices);
    const phasesB = new Float64Array(nVoices);
    for (let n = 0; n < nVoices; n++) {
      phasesA[n] = (n * 0.19) % 1;
      phasesB[n] = (n * 0.37 + 0.5) % 1;
    }
    const norm = 1 / Math.max(1, nVoices);
    const attSamples = Math.max(1, Math.floor(0.09 * sr));
    const relSamples = Math.max(1, Math.floor(0.18 * sr));
    const relStart = len - relSamples;
    let lpL = 0;
    let lpR = 0;

    for (let i = 0; i < len; i++) {
      let sumL = 0;
      let sumR = 0;
      for (let n = 0; n < nVoices; n++) {
        const inc = incs[n];
        let pA = phasesA[n] + inc;
        if (pA >= 1) pA -= 1;
        phasesA[n] = pA;

        let pB = phasesB[n] + inc * 1.004;
        if (pB >= 1) pB -= 1;
        phasesB[n] = pB;

        sumL += pA * 2 - 1;
        sumR += pB * 2 - 1;
      }
      lpL += cutoff * (sumL * norm - lpL);
      lpR += cutoff * (sumR * norm - lpR);

      const att = i < attSamples ? i / attSamples : 1;
      const rel = i > relStart ? (len - i) / relSamples : 1;
      const env = att * rel * gain;
      left[start + i] += lpL * env;
      right[start + i] += lpR * env;
    }
  };

  // Progression in F minor / Ab major: Fm -> Db -> Ab -> Eb
  const chordRootsBass = [41, 37, 44, 39];
  const chordVoicings = [
    [60, 65, 68, 72],
    [61, 65, 68, 73],
    [60, 63, 68, 72],
    [58, 63, 67, 72]
  ];

  // Section 1: 0.00..7.50s (Beats 0..16) — INTRO
  for (let beat = 0; beat < 16; beat++) {
    const bt = beat * beatSec;
    const bar = Math.floor(beat / 4);
    const root = chordRootsBass[bar % 4];

    if (beat % 2 === 0) addKick(bt, 0.58, 0.85);
    if (beat === 15) addKick(bt + beatSec * 0.5, 0.54, 0.9);
    if (beat % 2 === 1) addSnare(bt, 0.44, true);

    addBassNote(bt, stepSec * 1.7, root, 0.24, 0.065);
    addBassNote(bt + stepSec * 2, stepSec * 1.8, root + 12, 0.21, 0.085);
  }

  // Section 2: 7.50..22.50s (Beats 16..48, 8 bars) — VERSE
  const arpOffsets = [0, 3, 7, 12, 7, 3, 10, 7];
  for (let beat = 16; beat < 48; beat++) {
    const bt = beat * beatSec;
    const bar = Math.floor((beat - 16) / 4);
    const root = chordRootsBass[bar % 4];

    addKick(bt, 0.78, 0.95);
    if (beat % 2 === 1) addSnare(bt, 0.58, false);
    addHat(bt, 0.2, false, -0.15);
    addHat(bt + beatSec * 0.5, 0.28, beat % 4 === 3, 0.15);

    addBassNote(bt, stepSec * 1.8, root, 0.33, 0.075, true);
    addBassNote(bt + stepSec * 2, stepSec * 1.8, root + (beat % 2 === 1 ? 12 : 0), 0.3, 0.095, false);

    for (let s = 0; s < 4; s++) {
      const idx = ((beat % 2) * 4 + s) % arpOffsets.length;
      const note = root + 24 + arpOffsets[idx];
      const pan = ((s % 2) * 2 - 1) * 0.35;
      addLeadNote(bt + s * stepSec, stepSec * 0.86, note, 0.15, pan, 0.25);
    }
  }

  // Section 3: 22.50..30.00s (Beats 48..64, 4 bars) — BUILDUP
  addPadChord(48 * beatSec, 15.5 * beatSec, [60, 65, 68, 72], 0.13, 0.14);
  for (let beat = 48; beat < 64; beat++) {
    const localBeat = beat - 48;
    const bt = beat * beatSec;
    const progress = localBeat / 16;

    if (localBeat < 15) {
      for (let s = 0; s < 4; s++) {
        addHat(bt + s * stepSec, 0.22 + progress * 0.2, s === 2, s % 2 ? 0.22 : -0.22);
      }
    }

    if (localBeat < 4) {
      addSnare(bt, 0.42 + progress * 0.3, false);
      addKick(bt, 0.54, 0.85);
    } else if (localBeat < 8) {
      for (let r = 0; r < 2; r++) addSnare(bt + r * (beatSec * 0.5), 0.48 + progress * 0.28, false);
    } else if (localBeat < 13) {
      for (let r = 0; r < 4; r++) addSnare(bt + r * stepSec, 0.5 + progress * 0.32, false);
    } else if (localBeat < 15) {
      for (let r = 0; r < 8; r++) addSnare(bt + r * (stepSec * 0.5), 0.56 + progress * 0.34, false);
    } else {
      addSnare(bt, 0.88, false);
      addKick(bt, 0.82, 1.1);
    }

    if (localBeat < 15) {
      const pitchMidi = 53 + localBeat * 1.5;
      addLeadNote(bt, beatSec * 0.92, pitchMidi, 0.16 + progress * 0.15, 0, 0.16 + progress * 0.48);
    }
  }

  const dropHook = [
    [0, 3, 77, 65], [3, 3, 80, null], [6, 2, 79, null],
    [8, 2, 77, null], [10, 2, 72, null], [12, 4, 75, null],
    [16, 3, 73, null], [19, 3, 77, null], [22, 2, 80, null],
    [24, 3, 79, null], [27, 3, 75, null], [30, 2, 72, null],
    [32, 3, 77, 72], [35, 3, 80, null], [38, 2, 84, 80],
    [40, 3, 82, null], [43, 3, 80, null], [46, 2, 77, null],
    [48, 2, 79, null], [50, 2, 80, null], [52, 3, 82, null],
    [55, 3, 84, null], [58, 6, 80, null]
  ];

  // Section 4: 30.00..48.75s (Beats 64..104, 10 bars) — HEAVY NEON DROP
  for (let beat = 64; beat < 104; beat++) {
    const localBeat = beat - 64;
    const bt = beat * beatSec;
    const bar = Math.floor(localBeat / 4);
    const root = chordRootsBass[bar % 4];

    addKick(bt, 0.96, 1.18);
    if (localBeat % 8 === 7) addKick(bt + stepSec * 3, 0.76, 1.05);

    if (beat % 2 === 1) {
      addSnare(bt, 0.82, false);
      addSnare(bt + 0.004, 0.42, true);
    }
    if (localBeat % 16 === 15) {
      addSnare(bt + stepSec * 2, 0.58, false);
      addSnare(bt + stepSec * 3, 0.68, false);
    }

    addHat(bt + stepSec, 0.22, false, -0.2);
    addHat(bt + stepSec * 2, 0.42, true, 0.22);
    addHat(bt + stepSec * 3, 0.24, false, -0.18);

    addBassNote(bt, stepSec * 1.9, root - 12, 0.34, 0.055, true);
    addBassNote(bt + stepSec * 2, stepSec * 1.85, root, 0.44, 0.14, false);
    if (localBeat % 4 === 3) {
      addBassNote(bt + stepSec * 3, stepSec * 0.95, root + 7, 0.36, 0.16, false);
    }

    if (localBeat % 4 === 0) {
      addPadChord(bt, beatSec * 1.6, chordVoicings[bar % 4], 0.16, 0.26);
    }
  }

  for (let cycleStart = 64; cycleStart < 104; cycleStart += 16) {
    for (let h = 0; h < dropHook.length; h++) {
      const [stOff, durSt, midi, glide] = dropHook[h];
      const noteBeat = cycleStart + stOff * 0.25;
      if (noteBeat >= 104) break;
      const t = noteBeat * beatSec;
      const dur = durSt * stepSec * 0.92;
      addLeadNote(t, dur, midi, 0.28, 0.14, 0.44, glide);
      addLeadNote(t, dur, midi - 12, 0.15, -0.18, 0.28, glide ? glide - 12 : null);
    }
  }

  // Section 5: 48.75..55.31s (Beats 104..118, 14 beats) — BREAKDOWN BRIDGE
  addPadChord(104 * beatSec, 7.5 * beatSec, chordVoicings[0], 0.15, 0.1);
  addPadChord(108 * beatSec, 6.5 * beatSec, chordVoicings[1], 0.16, 0.12);
  addPadChord(112 * beatSec, 6.0 * beatSec, chordVoicings[2], 0.18, 0.15);
  for (let beat = 104; beat < 118; beat++) {
    const local = beat - 104;
    const bt = beat * beatSec;
    if (local === 0 || local === 3 || local === 6 || local === 8 || local === 11) {
      addKick(bt, 0.54, 0.82);
    }
    if (local === 1 || local === 7) {
      addKick(bt + beatSec * 0.5, 0.48, 0.8);
    }
    if (local % 2 === 1 && local < 12) {
      addLeadNote(bt + stepSec * 2, stepSec * 2.2, 72 + ((local * 3) % 8), 0.1, (local % 4 - 1.5) * 0.25, 0.18);
    }
    if (local >= 11) {
      for (let r = 0; r < 4; r++) {
        addSnare(bt + r * stepSec, 0.48 + (local - 11) * 0.16 + r * 0.04, false);
        addHat(bt + r * stepSec, 0.3, r === 2, 0);
      }
    }
  }

  // Section 6: 55.31..68.00s (Beats 118..142 = Climax Drop + Final Big Chord Hit at 66.56s!)
  for (let beat = 118; beat < 142; beat++) {
    const localBeat = beat - 118;
    const bt = beat * beatSec;
    const bar = Math.floor(localBeat / 4);
    const root = chordRootsBass[bar % 4];

    addKick(bt, 1.0, 1.22);
    if (localBeat % 4 === 3) addKick(bt + stepSec * 2, 0.8, 1.1);

    if (beat % 2 === 1) {
      addSnare(bt, 0.86, false);
      addSnare(bt + 0.003, 0.48, true);
    }
    if (localBeat >= 22) {
      for (let r = 1; r < 4; r++) addSnare(bt + r * stepSec, 0.72 + r * 0.05, false);
    }

    for (let s = 0; s < 4; s++) {
      addHat(bt + s * stepSec, s === 2 ? 0.45 : 0.25, s === 2, s % 2 ? 0.25 : -0.25);
    }

    addBassNote(bt, stepSec * 1.85, root - 12, 0.36, 0.06, true);
    addBassNote(bt + stepSec * 2, stepSec * 1.9, root, 0.46, 0.16, false);

    if (localBeat % 2 === 0) {
      addPadChord(bt, beatSec * 1.8, chordVoicings[bar % 4], 0.19, 0.32);
    }
  }

  for (let cycleStart = 118; cycleStart < 142; cycleStart += 16) {
    for (let h = 0; h < dropHook.length; h++) {
      const [stOff, durSt, midi, glide] = dropHook[h];
      const noteBeat = cycleStart + stOff * 0.25;
      if (noteBeat >= 142) break;
      const t = noteBeat * beatSec;
      const dur = durSt * stepSec * 0.92;
      addLeadNote(t, dur, midi, 0.29, -0.18, 0.48, glide);
      addLeadNote(t, dur, midi + 12, 0.16, 0.24, 0.52, glide ? glide + 12 : null);
    }
  }

  // Final Big Chord Hit at Beat 142 (~66.5625s) + lush tail fading smoothly to 68.0s
  const finalHitSec = 142 * beatSec;
  addKick(finalHitSec, 1.1, 1.3);
  addSnare(finalHitSec, 0.85, true);
  addHat(finalHitSec, 0.55, true, -0.3);
  addHat(finalHitSec + 0.015, 0.5, true, 0.3);
  addBassNote(finalHitSec, 1.32, 29, 0.52, 0.09, false);
  addPadChord(finalHitSec, 1.38, [53, 60, 65, 68, 72, 77], 0.32, 0.36);
  addLeadNote(finalHitSec, 1.25, 89, 0.22, 0, 0.45, 77);

  // Fast master soft-limiter (~ -2 dBFS = 0.794 ceiling) + tail fade
  const ceiling = 0.794;
  const fadeSamples = Math.floor(0.18 * sr);
  const fadeStart = totalSamples - fadeSamples;

  for (let i = 0; i < totalSamples; i++) {
    const fade = i >= fadeStart ? Math.max(0, (totalSamples - 1 - i) / fadeSamples) : 1;
    const xl = left[i] * 1.18;
    const xr = right[i] * 1.18;
    left[i] = Math.tanh(xl) * ceiling * fade;
    right[i] = Math.tanh(xr) * ceiling * fade;
  }

  return buffer;
}

/**
 * Synthesizes and analyzes the built-in Pop-Neon Demo Track.
 */
export async function loadDemoSong(audioCtx, onProgress = () => {}, options = {}) {
  onProgress(0.06, 'Sintetizando ⚡ NEON BONK RUSH...');
  await nextTick();

  const audioBuffer = createDemoSongBuffer(audioCtx);
  const beatmap = await analyzeAudioBuffer(
    audioBuffer,
    {
      title: '⚡ NEON BONK RUSH (Demo Synth)',
      isDemo: true,
      manualBpm: options?.manualBpm ?? null
    },
    (pct, label) => onProgress(0.22 + pct * 0.78, label)
  );

  return { audioBuffer, beatmap };
}

/**
 * Generates an exact 60.0 BPM woodblock metronome AudioBuffer & Beatmap for playtesting
 * beat synchronization and observing every enemy archetype cleanly in order (no obstacles).
 */
export async function loadMetronomeTestSong(audioCtx, onProgress = () => {}) {
  onProgress(0.25, 'Generando metrónomo exacto a 60 BPM...');
  await nextTick();

  const sr = audioCtx && audioCtx.sampleRate ? audioCtx.sampleRate : 44100;
  const duration = 48.0;
  const totalSamples = Math.floor(duration * sr);
  const buffer = audioCtx.createBuffer(2, totalSamples, sr);
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);

  const beats = [];
  const kicks = [];
  const snares = [];
  const hats = [];

  for (let sec = 0; sec < duration; sec += 1) {
    beats.push(sec);
    if (sec % 2 === 0) kicks.push({ time: sec, strength: 1.0 });
    else snares.push({ time: sec, strength: 0.9 });

    const isAccent = sec % 4 === 0;
    const freq = isAccent ? 1320 : 880;
    const amp = isAccent ? 0.65 : 0.45;
    const startIdx = Math.floor(sec * sr);
    const clickLen = Math.min(totalSamples - startIdx, Math.floor(sr * 0.055));

    for (let i = 0; i < clickLen; i++) {
      const t = i / sr;
      const env = Math.exp(-t * 85);
      const val = Math.sin(2 * Math.PI * freq * t) * amp * env;
      left[startIdx + i] += val;
      right[startIdx + i] += val;
    }
  }

  const energyBins = Math.ceil(duration / 0.5);
  const energyCurve = new Float32Array(energyBins).fill(0.5);

  const beatmap = {
    title: '🧪 TEST METRÓNOMO (60 BPM)',
    isDemo: false,
    isMetronomeTest: true,
    manualBpm: 60,
    duration,
    bpm: 60,
    beatInterval: 1.0,
    beatOffset: 0,
    songHash: 0x60606060,
    kicks,
    snares,
    hats,
    beats,
    downbeats: beats.filter((_, idx) => idx % 4 === 0),
    beatEngine: 'metronome',
    energyCurve,
    energyBinSec: 0.5,
    sections: [{ start: 0, end: duration, kind: 'verse', energy: 0.5 }],
    climax: null
  };

  onProgress(1.0, '¡Nivel de prueba listo!');
  return { audioBuffer: buffer, beatmap };
}
