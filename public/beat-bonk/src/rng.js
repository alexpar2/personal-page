// Deterministic PRNG (Mulberry32) and FNV-1a binary hashing for per-song reproducible levels

export function fnv1aHashBytes(uint8Array, maxSamples = 65536) {
  let hash = 0x811c9dc5;
  const len = uint8Array.length;
  const step = Math.max(1, Math.floor(len / maxSamples));
  for (let i = 0; i < len; i += step) {
    hash ^= uint8Array[i];
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= len;
  hash = Math.imul(hash, 0x01000193);
  return hash >>> 0;
}

export function fnv1aHashString(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function hashFloatSamples(float32Array, durationSec = 0) {
  let hash = 0x811c9dc5;
  const len = float32Array.length;
  const step = Math.max(1, Math.floor(len / 32768));
  for (let i = 0; i < len; i += step) {
    const quantized = Math.round(float32Array[i] * 32767) & 0xffff;
    hash ^= quantized & 0xff;
    hash = Math.imul(hash, 0x01000193);
    hash ^= (quantized >> 8) & 0xff;
    hash = Math.imul(hash, 0x01000193);
  }
  hash ^= Math.round(durationSec * 1000);
  hash = Math.imul(hash, 0x01000193);
  return hash >>> 0;
}

export function createRNG(seed) {
  let a = (seed >>> 0) || 0x12345678;
  const next = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    range(min, max) {
      return min + (max - min) * next();
    },
    int(min, maxInclusive) {
      return Math.floor(min + (maxInclusive - min + 1) * next());
    },
    chance(probability) {
      return next() < probability;
    },
    pick(arr) {
      if (!arr || arr.length === 0) return undefined;
      return arr[Math.floor(next() * arr.length)];
    }
  };
}
