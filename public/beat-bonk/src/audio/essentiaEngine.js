// Browser-native MIR beat tracker powered by Essentia.js (MTG UPF, C++ compiled to WebAssembly)
// Uses RhythmExtractor2013 ("multifeature") directly on 44.1 kHz mono audio to return exact beat timestamps.

let cachedEssentia = null;
let cachedWorker = null;
let loadAttempted = false;
let loadError = null;

function nextFrame() {
  return new Promise((r) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => r());
    else setTimeout(r, 16);
  });
}

function getEssentiaWorker(baseUrl) {
  if (cachedWorker) return cachedWorker;
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return null;
  }

  const workerSrc = `
    self.document = {};
    let essentiaInstance = null;
    let initPromise = null;
    const baseUrl = ${JSON.stringify(baseUrl)};

    async function getEssentia() {
      if (essentiaInstance) return essentiaInstance;
      if (!initPromise) {
        initPromise = (async () => {
          importScripts(baseUrl + 'essentia-wasm.web.js', baseUrl + 'essentia.js-core.min.js');
          const wasmMod = await self.EssentiaWASM({
            locateFile: (file) => baseUrl + file
          });
          essentiaInstance = new self.Essentia(wasmMod);
          return essentiaInstance;
        })();
      }
      return initPromise;
    }

    self.onmessage = async (e) => {
      const { id, pcmBuffer } = e.data || {};
      try {
        self.postMessage({ id, type: 'progress', pct: 26, msg: 'Inicializando Essentia.js WASM (Worker)...' });
        const essentia = await getEssentia();
        self.postMessage({ id, type: 'progress', pct: 55, msg: 'Analizando ritmo con Essentia.js...' });
        const mono44k = new Float32Array(pcmBuffer);
        const audioVec = essentia.arrayToVector(mono44k);
        let res = null;
        try {
          res = essentia.RhythmExtractor2013(audioVec, 208, 'degara', 40);
          const rawTicks = essentia.vectorToArray(res.ticks);
          const beats = [];
          for (let i = 0; i < rawTicks.length; i++) {
            const t = Number(rawTicks[i]);
            if (Number.isFinite(t) && t >= 0) {
              beats.push(Number(t.toFixed(4)));
            }
          }
          const rawBpm = Number(res.bpm) || 120;
          const bpm = Number(rawBpm.toFixed(1));
          const beatInterval = 60 / Math.max(40, bpm);
          const beatOffset = beats.length > 0 ? beats[0] % beatInterval : 0;
          self.postMessage({
            id,
            type: 'result',
            data: { beats, downbeats: [], bpm, beatInterval, beatOffset }
          });
        } finally {
          try { audioVec && audioVec.delete && audioVec.delete(); } catch {}
          try { res && res.ticks && res.ticks.delete && res.ticks.delete(); } catch {}
          try { res && res.estimates && res.estimates.delete && res.estimates.delete(); } catch {}
          try { res && res.bpmIntervals && res.bpmIntervals.delete && res.bpmIntervals.delete(); } catch {}
        }
      } catch (err) {
        self.postMessage({ id, type: 'error', error: (err && err.message) ? err.message : String(err) });
      }
    };
  `;

  try {
    const blob = new Blob([workerSrc], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    cachedWorker = new Worker(url);
    return cachedWorker;
  } catch {
    return null;
  }
}

let workerJobId = 1;

function runEssentiaInWorker(mono44k, onProgress = null) {
  return new Promise((resolve, reject) => {
    const baseUrl = new URL('./vendor/essentia/', window.location.href).href;
    const worker = getEssentiaWorker(baseUrl);
    if (!worker) return reject(new Error('Web Worker unavailable'));

    const id = workerJobId++;
    const onMessage = (e) => {
      const msg = e.data;
      if (!msg || msg.id !== id) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.pct, msg.msg);
      } else if (msg.type === 'result') {
        cleanup();
        onProgress?.(88, 'Extrayendo timestamps de Essentia.js...');
        resolve(msg.data);
      } else if (msg.type === 'error') {
        cleanup();
        reject(new Error(msg.error || 'Essentia Worker error'));
      }
    };
    const onError = (err) => {
      cleanup();
      try { cachedWorker?.terminate?.(); } catch {}
      cachedWorker = null;
      reject(new Error(err?.message || 'Essentia Worker crashed'));
    };
    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    // Transfer a copy of the buffer so main-thread fallback still has data if needed
    const copy = mono44k.slice();
    worker.postMessage({ id, pcmBuffer: copy.buffer }, [copy.buffer]);
  });
}

function loadScriptOnce(src, attrName) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[${attrName}="true"]`);
    if (existing) {
      if (existing.dataset.loaded === 'true') return resolve();
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error(`Failed to load ${src}`)), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.setAttribute(attrName, 'true');
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function ensureEssentiaLoaded(onProgress = null) {
  if (cachedEssentia) return cachedEssentia;
  if (loadAttempted && loadError) throw loadError;
  loadAttempted = true;

  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      throw new Error('Essentia.js requires a browser environment');
    }
    if (window.location && window.location.protocol === 'file:') {
      throw new Error('Essentia.js WASM requires HTTP server (disabled in file:// portable mode)');
    }

    onProgress?.(12, 'Cargando motor Essentia.js (WASM)...');
    await loadScriptOnce('./vendor/essentia/essentia-wasm.web.js', 'data-essentia-wasm');
    await loadScriptOnce('./vendor/essentia/essentia.js-core.min.js', 'data-essentia-core');

    if (typeof globalThis.EssentiaWASM !== 'function' || typeof globalThis.Essentia !== 'function') {
      throw new Error('EssentiaWASM or Essentia global missing after script load');
    }

    onProgress?.(26, 'Inicializando Essentia.js WASM...');
    const wasmModule = await globalThis.EssentiaWASM({
      locateFile: (file) => `./vendor/essentia/${file}`
    });
    cachedEssentia = new globalThis.Essentia(wasmModule);
    return cachedEssentia;
  } catch (err) {
    loadError = err;
    throw err;
  }
}

function mixAndResampleTo44100(audioBuffer) {
  const targetSr = 44100;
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

  if (srcSr === targetSr) {
    return mono;
  }

  const ratio = srcSr / targetSr;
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
 * Extract beat timestamps & BPM via Essentia.js RhythmExtractor2013 ("multifeature").
 */
export async function extractBeatsWithEssentia(audioBuffer, onProgress = null) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('Essentia.js requires a browser environment');
  }
  if (window.location && window.location.protocol === 'file:') {
    throw new Error('Essentia.js WASM requires HTTP server (disabled in file:// portable mode)');
  }

  onProgress?.(36, 'Preparando audio 44.1 kHz para Essentia.js...');
  await nextFrame();
  const mono44k = mixAndResampleTo44100(audioBuffer);

  // Prefer off-thread Web Worker so the loading UI & game loop NEVER freeze during WASM analysis!
  try {
    return await runEssentiaInWorker(mono44k, onProgress);
  } catch (workerErr) {
    console.warn('[BEAT BONK!] Essentia Worker fallback to main thread:', workerErr?.message || workerErr);
  }

  const essentia = await ensureEssentiaLoaded(onProgress);
  onProgress?.(55, 'Ejecutando Essentia.js RhythmExtractor2013...');
  await nextFrame();
  const audioVec = essentia.arrayToVector(mono44k);
  let res = null;
  try {
    res = essentia.RhythmExtractor2013(audioVec, 208, 'degara', 40);
    const rawTicks = essentia.vectorToArray(res.ticks);
    const beats = [];
    for (let i = 0; i < rawTicks.length; i++) {
      const t = Number(rawTicks[i]);
      if (Number.isFinite(t) && t >= 0) {
        beats.push(Number(t.toFixed(4)));
      }
    }
    const rawBpm = Number(res.bpm) || 120;
    const bpm = Number(rawBpm.toFixed(1));
    const beatInterval = 60 / Math.max(40, bpm);
    const beatOffset = beats.length > 0 ? beats[0] % beatInterval : 0;

    onProgress?.(85, 'Extrayendo timestamps de Essentia.js...');
    await nextFrame();
    return {
      beats,
      downbeats: [],
      bpm,
      beatInterval,
      beatOffset
    };
  } finally {
    try { audioVec?.delete?.(); } catch {}
    try { res?.ticks?.delete?.(); } catch {}
    try { res?.estimates?.delete?.(); } catch {}
    try { res?.bpmIntervals?.delete?.(); } catch {}
  }
}
