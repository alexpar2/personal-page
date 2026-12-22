// Deterministic beatmap-driven procedural level, dynamic scroll timeline, terrain, obstacles & spawns for BEAT BONK!

import { CONFIG } from '../config.js';
import { createRNG } from '../rng.js';

export const ENEMY_RADII = {
  kick_stomper: 27,
  green_stomper: 27,
  kick_hopper: 25,
  snare_drone: 24,
  snare_lancer: 25,
  offbeat_lancer: 25,
  glitch_gremlin: 23,
  chaos_pogo: 24,
  sky_healer: 26,
  hover_turret: 28
};

function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

/**
 * Sample local normalized energy [0..1] at time `t` from beatmap.energyCurve.
 */
function sampleLocalEnergy(beatmap, t) {
  const curve = beatmap?.energyCurve;
  if (!curve || curve.length === 0) return 0.5;
  const binSec = beatmap.energyBinSec || 0.5;
  const idx = clamp(Math.floor(t / binSec), 0, curve.length - 1);
  return clamp(Number(curve[idx]) || 0, 0, 1);
}

/**
 * Find active song section at time `t`.
 */
function getSectionAt(beatmap, t, fallbackDuration) {
  const sections = beatmap?.sections;
  if (Array.isArray(sections) && sections.length > 0) {
    for (let i = 0; i < sections.length; i++) {
      const sec = sections[i];
      if (t >= sec.start && t < sec.end) return sec;
    }
    if (t < sections[0].start) return sections[0];
    return sections[sections.length - 1];
  }
  return {
    start: 0,
    end: fallbackDuration,
    kind: 'verse',
    energy: sampleLocalEnergy(beatmap, t)
  };
}

/**
 * Build dynamic scroll timeline sampled at dtStep = 0.25s from t = 0 to duration + 6.
 */
function buildScrollTimeline(beatmap, duration) {
  const dtStep = 0.25;
  const maxSampleTime = duration + 6;
  const numSteps = Math.max(4, Math.ceil(maxSampleTime / dtStep));
  const rawSpeeds = new Float64Array(numSteps + 1);

  for (let i = 0; i <= numSteps; i++) {
    const t = i * dtStep;
    const localEnergy = sampleLocalEnergy(beatmap, Math.min(t, duration));
    const sec = getSectionAt(beatmap, Math.min(t, duration), duration);
    const blendedEnergy = clamp(0.65 * localEnergy + 0.35 * (sec.energy ?? localEnergy), 0, 1);

    let targetSpeed = CONFIG.SCROLL_SPEED_BASE;
    if (t > duration) {
      // Smooth post-finish celebration glide
      const postFrac = clamp((t - duration) / 4.0, 0, 1);
      targetSpeed = 280 - 25 * postFrac;
    } else {
      switch (sec.kind) {
        case 'intro':
          targetSpeed = 252 + 38 * blendedEnergy; // ~252-290 px/s
          break;
        case 'outro':
          targetSpeed = 250 + 38 * blendedEnergy; // ~250-288 px/s
          break;
        case 'buildup': {
          const span = Math.max(0.25, (sec.end ?? duration) - (sec.start ?? 0));
          const progress = clamp((t - (sec.start ?? 0)) / span, 0, 1);
          targetSpeed = 312 + 54 * progress + 26 * blendedEnergy; // rising ~312-392 px/s
          break;
        }
        case 'drop':
          targetSpeed = 425 + 65 * blendedEnergy; // Fast, exhilarating chorus/drop scroll!
          break;
        case 'verse':
        default:
          targetSpeed = 310 + 35 * blendedEnergy; // ~310-345 px/s
          break;
      }
    }

    const climax = beatmap?.climax;
    const inClimax = Boolean(climax && t >= climax.start && t <= climax.end);
    const climaxBoost = inClimax ? (CONFIG.SCROLL_CLIMAX_MULT || 1.28) : 1.0;
    const maxCap = inClimax ? CONFIG.SCROLL_SPEED_MAX * 1.24 : CONFIG.SCROLL_SPEED_MAX;
    rawSpeeds[i] = clamp(targetSpeed * CONFIG.SCROLL_SPEED_SCALE * climaxBoost, CONFIG.SCROLL_SPEED_MIN, maxCap);
  }

  // Multi-pass symmetric smoothing so speed transitions feel organic and exhilarating
  let speeds = rawSpeeds;
  const maxSmoothCap = CONFIG.SCROLL_SPEED_MAX * 1.24;
  for (let pass = 0; pass < 3; pass++) {
    const next = new Float64Array(numSteps + 1);
    for (let i = 0; i <= numSteps; i++) {
      const i0 = Math.max(0, i - 2);
      const i1 = Math.max(0, i - 1);
      const i2 = i;
      const i3 = Math.min(numSteps, i + 1);
      const i4 = Math.min(numSteps, i + 2);
      const smoothed =
        0.12 * speeds[i0] +
        0.22 * speeds[i1] +
        0.32 * speeds[i2] +
        0.22 * speeds[i3] +
        0.12 * speeds[i4];
      next[i] = clamp(smoothed, CONFIG.SCROLL_SPEED_MIN, maxSmoothCap);
    }
    speeds = next;
  }

  // Apply start grace period & smooth acceleration ramp so player never dies instantly at t=0
  const graceSec = Math.max(0, Number(CONFIG.SCROLL_GRACE_SEC) || 0);
  const rampSec = Math.max(0.05, Number(CONFIG.SCROLL_RAMP_SEC) || 1.0);
  for (let i = 0; i <= numSteps; i++) {
    const t = i * dtStep;
    if (t <= graceSec) {
      speeds[i] = 0;
    } else if (t < graceSec + rampSec) {
      const u = clamp((t - graceSec) / rampSec, 0, 1);
      const smooth = u * u * (3 - 2 * u);
      speeds[i] *= smooth;
    }
  }

  // Trapezoidal integration for cameraX(t) with cameraX(0) = 0
  const cameraTable = new Float64Array(numSteps + 1);
  cameraTable[0] = 0;
  for (let i = 1; i <= numSteps; i++) {
    cameraTable[i] = cameraTable[i - 1] + 0.5 * (speeds[i - 1] + speeds[i]) * dtStep;
  }

  const totalSampleTime = numSteps * dtStep;
  const maxCameraX = cameraTable[numSteps];

  function getScrollSpeed(songTime) {
    if (songTime <= 0) return speeds[0];
    if (songTime >= totalSampleTime) return speeds[numSteps];
    const scaled = songTime / dtStep;
    const idx = Math.floor(scaled);
    const frac = scaled - idx;
    if (idx >= numSteps) return speeds[numSteps];
    return speeds[idx] + (speeds[idx + 1] - speeds[idx]) * frac;
  }

  function getCameraX(songTime) {
    if (songTime <= 0) return 0;
    if (songTime >= totalSampleTime) {
      return maxCameraX + (songTime - totalSampleTime) * speeds[numSteps];
    }
    const scaled = songTime / dtStep;
    const idx = Math.floor(scaled);
    const frac = scaled - idx;
    if (idx >= numSteps) return maxCameraX;
    return cameraTable[idx] + (cameraTable[idx + 1] - cameraTable[idx]) * frac;
  }

  function getTimeAtX(worldX) {
    if (worldX <= 0) return graceSec;
    if (worldX >= maxCameraX) {
      const endSpd = Math.max(1, speeds[numSteps]);
      return totalSampleTime + (worldX - maxCameraX) / endSpd;
    }
    let lo = 0;
    let hi = numSteps;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (cameraTable[mid] <= worldX) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    const span = cameraTable[lo + 1] - cameraTable[lo];
    const frac = span > 0 ? (worldX - cameraTable[lo]) / span : 0;
    return (lo + frac) * dtStep;
  }

  return {
    getCameraX,
    getScrollSpeed,
    getTimeAtX
  };
}

/**
 * Generate deterministic LevelData for a given Beatmap and optional seedOffset (for Remix mode).
 */
export function generateLevel(beatmap, seedOffset = 0, options = {}) {
  const hardcore = Boolean(options?.hardcore);
  const difficultyKey =
    options?.difficulty === 'easy' || options?.difficulty === 'hard' ? options.difficulty : 'medium';
  const diff = CONFIG.DIFFICULTY?.[difficultyKey] || CONFIG.DIFFICULTY.medium;
  const songHash = (beatmap?.songHash ?? 0x811c9dc5) >>> 0;
  const seed = ((songHash >>> 0) ^ (seedOffset >>> 0)) >>> 0;
  const rng = createRNG(seed);

  const duration = Math.max(1, Number(beatmap?.duration) || CONFIG.MIN_SONG_DURATION_SEC);
  const timeline = buildScrollTimeline(beatmap, duration);

  const startX = CONFIG.PLAYER.START_X || 360;
  const finishArrivalTime = Math.max(3.0, duration - 0.9);
  const finishX = Math.round(timeline.getCameraX(finishArrivalTime) + 760);
  const stageStartX = Math.round(Math.max(1600, finishX - 1050));

  // Special 60 BPM Metronome Playtest Level: flat floor, ZERO obstacles, 1 of each enemy type in order!
  if (beatmap?.isMetronomeTest) {
    const flatY = CONFIG.BASE_GROUND_Y;
    const groundSegments = [{ x1: -200, x2: finishX + 1600, y: flatY }];
    const getGroundYAt = (wx) => (wx >= -200 && wx <= finishX + 1600 ? flatY : null);
    const orderedTypes = [
      { type: 'kick_stomper', band: 'kick', time: 3.0, dy: -27 },
      { type: 'green_stomper', band: 'kick', time: 6.5, dy: -27 },
      { type: 'kick_hopper', band: 'kick', time: 10.5, dy: -25 },
      { type: 'chaos_pogo', band: 'chaos', time: 15.0, dy: -24 },
      { type: 'snare_drone', band: 'snare', time: 19.5, dy: -165 },
      { type: 'snare_lancer', band: 'snare', time: 24.0, dy: -38 },
      { type: 'offbeat_lancer', band: 'snare', time: 28.0, dy: -38 },
      { type: 'glitch_gremlin', band: 'chaos', time: 32.0, dy: -175 },
      { type: 'sky_healer', band: 'snare', time: 36.0, dy: -300 },
      { type: 'hover_turret', band: 'chaos', time: 39.5, dy: -185 }
    ];
    const enemySpawns = orderedTypes.map((item, idx) => ({
      id: idx + 1,
      type: item.type,
      band: item.band,
      tempoMult: 1,
      spawnTime: item.time,
      x: Math.round(timeline.getCameraX(item.time) + CONFIG.VIEWPORT_WIDTH + 60),
      y: flatY + item.dy
    }));
    const pinata = { x: finishX, y: flatY - 125, radius: 58, smashed: false };
    return {
      seed,
      duration,
      startX,
      stageStartX,
      finishX,
      climax: null,
      timeline,
      groundSegments,
      platforms: [],
      obstacles: [],
      enemySpawns,
      bonusTargets: [],
      sweepLasers: [],
      tutorialCues: null,
      pinata,
      getGroundYAt
    };
  }

  // Special 60 BPM Interactive Step-by-Step Guided Tutorial Dojo:
  // Stationary safe flat arena driven by TutorialController (does not advance until player completes each move!)
  if (beatmap?.isTutorial) {
    const flatY = CONFIG.BASE_GROUND_Y;
    const groundSegments = [{ x1: -200, x2: 3200, y: flatY }];
    const getGroundYAt = (wx) => (wx >= -200 && wx <= 3200 ? flatY : null);
    const staticTimeline = {
      getCameraX: () => 0,
      getScrollSpeed: () => 0,
      getTimeAtX: () => 0
    };
    const pinata = { x: 99999, y: -999, radius: 58, smashed: false };
    return {
      seed,
      hardcore: false,
      isTutorial: true,
      isInteractiveTutorial: true,
      duration,
      startX: 280,
      stageStartX: 99999,
      finishX: 1130,
      climax: null,
      timeline: staticTimeline,
      groundSegments,
      platforms: [],
      obstacles: [],
      enemySpawns: [],
      bonusTargets: [],
      sweepLasers: [],
      tutorialCues: null,
      tutorialState: null,
      pinata,
      getGroundYAt
    };
  }

  // ---------------------------------------------------------------------------
  // 1. Ground Segments (sorted by x1; gaps between x2 and next x1 are pits)
  // ---------------------------------------------------------------------------
  const MIN_ELEV_Y = 455;
  const MAX_ELEV_Y = 625;
  const groundSegments = [];

  const runwayEnd = Math.min(1450, stageStartX);
  groundSegments.push({
    x1: -200,
    x2: runwayEnd,
    y: CONFIG.BASE_GROUND_Y
  });

  let cursorX = runwayEnd;
  let prevY = CONFIG.BASE_GROUND_Y;
  let lastWasPit = false;

  if (stageStartX - cursorX > 0 && stageStartX - cursorX < 320) {
    // Extend starting runway directly into stageStartX if song is ultra-short
    groundSegments[0].x2 = stageStartX;
    cursorX = stageStartX;
  }

  while (cursorX < stageStartX) {
    const remaining = stageStartX - cursorX;

    // Optional pit gap before this segment (135..195px, max ~18% prob when energy >= 0.35, never back-to-back)
    let placedPit = false;
    const tAtCursor = timeline.getTimeAtX(cursorX);
    const localEnergy = sampleLocalEnergy(beatmap, tAtCursor);

    if (!lastWasPit && localEnergy >= 0.35 && remaining >= 195 + 360) {
      const pitProb = Math.min(0.18, 0.08 + 0.12 * localEnergy);
      if (rng.chance(pitProb)) {
        const pitWidth = rng.int(135, 195);
        if (stageStartX - (cursorX + pitWidth) >= 340) {
          cursorX += pitWidth;
          placedPit = true;
          lastWasPit = true;
        }
      }
    }
    if (!placedPit) {
      lastWasPit = false;
    }

    const remAfterPit = stageStartX - cursorX;
    let segWidth;
    if (remAfterPit <= 780) {
      segWidth = remAfterPit;
    } else {
      // Favor spacious 670..780px combat arenas ~55% of the time alongside brisk 320..660px terraces
      segWidth = rng.chance(0.55) ? rng.int(670, 780) : rng.int(320, 665);
      const leftover = remAfterPit - segWidth;
      if (leftover > 0 && leftover < 360) {
        segWidth = Math.round(remAfterPit * 0.5);
      }
    }

    const isLastBeforeStage = cursorX + segWidth >= stageStartX;

    // Elevation constraints:
    // Smaller Y = higher up (step UP); Larger Y = lower down (step DOWN)
    const maxStepUp = placedPit ? 40 : 95;
    const maxStepDown = placedPit ? 115 : 135;

    let minY = Math.max(MIN_ELEV_Y, prevY - maxStepUp);
    let maxY = Math.min(MAX_ELEV_Y, prevY + maxStepDown);

    if (isLastBeforeStage) {
      // Ensure transition into finale stage (y = CONFIG.BASE_GROUND_Y, no pit at stageStartX) is also comfortable
      minY = Math.max(minY, CONFIG.BASE_GROUND_Y - 135);
      maxY = Math.min(maxY, CONFIG.BASE_GROUND_Y + 95);
    }

    let nextY;
    if (minY >= maxY) {
      nextY = Math.round(clamp((minY + maxY) * 0.5, MIN_ELEV_Y, MAX_ELEV_Y));
    } else {
      // Bias slightly toward dynamic elevation shifts when adjacent without a pit
      nextY = rng.int(Math.ceil(minY), Math.floor(maxY));
      if (!placedPit && Math.abs(nextY - prevY) < 24 && maxY - minY >= 56) {
        const upRoom = prevY - minY;
        const downRoom = maxY - prevY;
        if (upRoom >= downRoom && upRoom >= 28) {
          nextY = rng.int(Math.ceil(minY), Math.max(Math.ceil(minY), prevY - 26));
        } else if (downRoom >= 28) {
          nextY = rng.int(Math.min(Math.floor(maxY), prevY + 26), Math.floor(maxY));
        }
      }
    }

    if (!placedPit && nextY === prevY) {
      // Merge seamlessly if same elevation with no pit
      groundSegments[groundSegments.length - 1].x2 = cursorX + segWidth;
    } else {
      groundSegments.push({
        x1: cursorX,
        x2: cursorX + segWidth,
        y: nextY
      });
    }

    cursorX += segWidth;
    prevY = nextY;
  }

  // Grand finale celebration stage
  if (
    groundSegments.length > 0 &&
    groundSegments[groundSegments.length - 1].x2 === stageStartX &&
    groundSegments[groundSegments.length - 1].y === CONFIG.BASE_GROUND_Y
  ) {
    groundSegments[groundSegments.length - 1].x2 = finishX + 1600;
  } else {
    // Finale stage ends before finishX so there is a dramatic VOID directly underneath the Final Piñata!
    groundSegments.push({
      x1: stageStartX,
      x2: Math.max(stageStartX + 360, finishX - 245),
      y: CONFIG.BASE_GROUND_Y
    });
  }

  function getGroundYAt(worldX) {
    let lo = 0;
    let hi = groundSegments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const seg = groundSegments[mid];
      if (worldX < seg.x1) {
        hi = mid - 1;
      } else if (worldX > seg.x2) {
        lo = mid + 1;
      } else {
        if (worldX === seg.x1 && mid > 0 && groundSegments[mid - 1].x2 === worldX) {
          return Math.min(seg.y, groundSegments[mid - 1].y);
        }
        if (
          worldX === seg.x2 &&
          mid + 1 < groundSegments.length &&
          groundSegments[mid + 1].x1 === worldX
        ) {
          return Math.min(seg.y, groundSegments[mid + 1].y);
        }
        return seg.y;
      }
    }
    return null;
  }

  function getNearestGroundY(worldX) {
    const direct = getGroundYAt(worldX);
    if (direct !== null) return direct;
    let bestDist = Infinity;
    let bestY = CONFIG.BASE_GROUND_Y;
    for (let i = 0; i < groundSegments.length; i++) {
      const seg = groundSegments[i];
      const dist = worldX < seg.x1 ? seg.x1 - worldX : worldX - seg.x2;
      if (dist < bestDist) {
        bestDist = dist;
        bestY = seg.y;
      }
    }
    return bestY;
  }

  // ---------------------------------------------------------------------------
  // 2. Rhythmic Terrain Obstacles
  //    Between x = 1200 and stageStartX - 300, >= 300px from segment edges/pits,
  //    and >= 310px horizontal spacing between obstacle formations.
  // ---------------------------------------------------------------------------
  const obstacles = [];
  const obstacleZones = []; // { x1, x2, isHighOrTall } for clean platform separation
  let nextObstacleId = 1;
  let lastObstacleRightX = -Infinity;
  let lastHighGateX = -Infinity;

  const minObstacleZoneX = 1200;
  const maxObstacleZoneX = stageStartX - 300;
  const obsMinSpacing = Math.round(310 * diff.obstacleSpacingMult);

  for (let i = 0; i < groundSegments.length; i++) {
    const seg = groundSegments[i];
    if (seg.x1 >= stageStartX) break;

    const validLeft = Math.max(minObstacleZoneX, seg.x1 + 300, lastObstacleRightX + obsMinSpacing);
    const validRight = Math.min(maxObstacleZoneX, seg.x2 - 300);

    let scanX = validLeft;
    while (scanX + 46 <= validRight) {
      const tHere = timeline.getTimeAtX(scanX);
      const energy = sampleLocalEnergy(beatmap, tHere);

      if (rng.chance(diff.obstacleChance)) {
        const availWidth = validRight - scanX;
        const groundY = seg.y;

        // Check if we are in a chorus/drop or Prueba Final (boosts Crystal Crates!)
        const secHere = getSectionAt(beatmap, tHere, duration);
        const inHotSection =
          secHere.kind === 'drop' ||
          Boolean(beatmap?.climax && tHere >= beatmap.climax.start && tHere <= beatmap.climax.end);

        // Choose obstacle archetype weighted by local energy & available room (including Trampolines!)
        // Vertical lasers (high_gate) are kept sparse & well-spaced so they stay fair and exciting!
        const roll = rng.next();
        const canGate = availWidth >= 88 && energy >= 0.30 && scanX - lastHighGateX >= 1150;
        const canCrate = availWidth >= 54;
        const canTrampoline = availWidth >= 68;
        const crateCutoff = inHotSection ? 0.70 : 0.58;
        const gateCutoff = crateCutoff + diff.highGateWeight;
        let chosenType = 'low_barrier';
        if (canTrampoline && roll < 0.22) {
          chosenType = 'trampoline';
        } else if (canCrate && roll < crateCutoff) {
          chosenType = 'crate';
        } else if (canGate && roll < gateCutoff) {
          chosenType = 'high_gate';
        } else {
          chosenType = 'low_barrier';
        }

        const maxFormationW =
          chosenType === 'high_gate'
            ? 88
            : chosenType === 'trampoline'
              ? 68
              : chosenType === 'low_barrier'
                ? 46
                : availWidth >= 108
                  ? 108
                  : 54;

        const jitterSpan = Math.min(110, Math.max(0, validRight - maxFormationW - scanX));
        const obsX = Math.round(scanX + rng.range(0, jitterSpan));

        if (chosenType === 'trampoline') {
          const w = 68;
          const h = 22;
          obstacles.push({
            id: nextObstacleId++,
            type: 'trampoline',
            x: obsX,
            y: groundY - h,
            w,
            h,
            broken: false,
            bounceAnim: 0
          });
          lastObstacleRightX = obsX + w;
          obstacleZones.push({ x1: obsX, x2: obsX + w, blockPlatforms: false });
        } else if (chosenType === 'high_gate') {
          // Tall floating laser beam: crouch (S) underneath, OR vault over ONLY with double-jump/pogo!
          // (Single jump reaches ~157px; top of laser is 196px above ground so single jump cannot clear it.)
          const w = 88;
          const h = 150;
          obstacles.push({
            id: nextObstacleId++,
            type: 'high_gate',
            x: obsX,
            y: groundY - 196,
            w,
            h,
            clearanceY: groundY - 46,
            broken: false
          });
          lastObstacleRightX = obsX + w;
          lastHighGateX = obsX;
          obstacleZones.push({ x1: obsX, x2: obsX + w, blockPlatforms: true });
        } else if (chosenType === 'low_barrier') {
          const w = 46;
          const h = 50;
          obstacles.push({
            id: nextObstacleId++,
            type: 'low_barrier',
            x: obsX,
            y: groundY - 50,
            w,
            h,
            broken: false
          });
          lastObstacleRightX = obsX + w;
          obstacleZones.push({ x1: obsX, x2: obsX + w, blockPlatforms: false });
        } else {
          // Crate formation: single, 2-high stack, or 2-crate row (higher Crystal Crate chance in drops/climax!)
          const crystalProb = inHotSection ? 0.74 : 0.34;
          const variantRoll = rng.next();
          const canDoubleRow = obsX + 108 <= validRight;
          if (canDoubleRow && variantRoll < 0.30) {
            obstacles.push({
              id: nextObstacleId++,
              type: rng.chance(crystalProb) ? 'crystal_crate' : 'crate',
              x: obsX,
              y: groundY - 54,
              w: 54,
              h: 54,
              broken: false
            });
            obstacles.push({
              id: nextObstacleId++,
              type: 'crate',
              x: obsX + 54,
              y: groundY - 54,
              w: 54,
              h: 54,
              broken: false
            });
            lastObstacleRightX = obsX + 108;
            obstacleZones.push({ x1: obsX, x2: obsX + 108, blockPlatforms: false });
          } else if (variantRoll < 0.54) {
            // Double-stacked crate tower!
            obstacles.push({
              id: nextObstacleId++,
              type: rng.chance(crystalProb) ? 'crystal_crate' : 'crate',
              x: obsX,
              y: groundY - 54,
              w: 54,
              h: 54,
              broken: false
            });
            obstacles.push({
              id: nextObstacleId++,
              type: 'crate',
              x: obsX,
              y: groundY - 108,
              w: 54,
              h: 54,
              broken: false
            });
            lastObstacleRightX = obsX + 54;
            obstacleZones.push({ x1: obsX, x2: obsX + 54, blockPlatforms: true });
          } else {
            const crateType = rng.chance(crystalProb) ? 'crystal_crate' : 'crate';
            obstacles.push({
              id: nextObstacleId++,
              type: crateType,
              x: obsX,
              y: groundY - 54,
              w: 54,
              h: 54,
              broken: false
            });
            lastObstacleRightX = obsX + 54;
            obstacleZones.push({ x1: obsX, x2: obsX + 54, blockPlatforms: false });
          }
        }

        scanX = lastObstacleRightX + obsMinSpacing + rng.int(0, Math.round(90 * diff.obstacleSpacingMult));
      } else {
        scanX += rng.int(Math.round(240 * diff.obstacleSpacingMult), Math.round(360 * diff.obstacleSpacingMult));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3. One-Way Floating Platforms
  //    w in 150..290px, h: 18, placed 115..155px above ground in medium/high energy
  // ---------------------------------------------------------------------------
  const platforms = [];
  let nextPlatformId = 1;
  let lastPlatformRightX = 920;

  function overlapsTallObstacle(px1, px2) {
    for (let i = 0; i < obstacleZones.length; i++) {
      const oz = obstacleZones[i];
      if (!oz.blockPlatforms) continue;
      if (px2 + 55 >= oz.x1 && px1 - 55 <= oz.x2) return true;
    }
    return false;
  }

  for (let i = 0; i < groundSegments.length; i++) {
    const seg = groundSegments[i];
    if (seg.x1 >= stageStartX) break;

    const segLeft = Math.max(980, seg.x1 + 35, lastPlatformRightX + 155);
    const segRight = Math.min(stageStartX - 240, seg.x2 - 35);
    if (segRight - segLeft < 160) continue;

    let cursorP = segLeft;
    while (cursorP + 150 <= segRight) {
      const tHere = timeline.getTimeAtX(cursorP);
      const energy = sampleLocalEnergy(beatmap, tHere);
      const spawnChance = energy >= 0.35 ? 0.34 + 0.46 * energy : 0.16;

      if (rng.chance(spawnChance)) {
        const maxW = Math.min(290, segRight - cursorP);
        if (maxW < 150) break;
        const w = rng.int(150, Math.floor(maxW));
        const maxOffset = Math.min(120, segRight - cursorP - w);
        const px = Math.round(cursorP + rng.range(0, Math.max(0, maxOffset)));

        if (!overlapsTallObstacle(px, px + w)) {
          const heightAbove = rng.int(115, 155);
          const py = Math.max(210, seg.y - heightAbove);
          platforms.push({
            id: nextPlatformId++,
            x: px,
            y: py,
            w,
            h: 18
          });
          lastPlatformRightX = px + w;
          cursorP = lastPlatformRightX + rng.int(165, 290);
          continue;
        }
      }
      cursorP += rng.int(180, 300);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Unified Beat-Driven Enemy Spawns scaled by Relative Song Loudness + Climax
  // ---------------------------------------------------------------------------
  const tMax = Math.max(2.0, duration - 2.6);
  const bpm = Number(beatmap?.bpm) || 120;
  const beatInterval = Number(beatmap?.beatInterval) || 60 / bpm;
  const isFastSong = bpm > CONFIG.ENEMY_FAST_BPM_THRESHOLD;
  const climax = beatmap?.climax || null;
  const beatTimes =
    Array.isArray(beatmap?.beats) && beatmap.beats.length > 0
      ? beatmap.beats
      : (() => {
          const arr = [];
          for (let t = 0; t < duration; t += beatInterval) arr.push(t);
          return arr;
        })();

  // All enemies share the unified beat cadence (every beat if <=120 BPM, every 2nd beat if >120 BPM)
  // and spawn density scales smoothly with the song's OWN relative loudness (energyCurve in [0..1])!
  const candidates = [];
  const beatStep = isFastSong ? 2 : 1;
  for (let i = 0; i < beatTimes.length; i += beatStep) {
    const bt = beatTimes[i];
    if (bt < 2.2 || bt > tMax) continue;
    const localEnergy = sampleLocalEnergy(beatmap, bt);
    const inClimax = Boolean(climax && bt >= climax.start && bt <= climax.end);

    // Relative loudness + difficulty controls spawn probability cleanly
    const baseSpawnProb = inClimax
      ? clamp(0.78 + localEnergy * 0.22, 0.78, 1.0)
      : clamp(0.28 + localEnergy * 0.68, 0.25, 0.94);
    const spawnProb = clamp(baseSpawnProb * diff.enemySpawnScale, 0.14, 1.0);

    if (!rng.chance(spawnProb)) continue;

    const roll = rng.next();
    const band = roll < 0.45 ? 'kick' : roll < 0.82 ? 'snare' : 'chaos';
    candidates.push({
      time: bt,
      strength: clamp(0.45 + localEnergy * 0.55, 0.3, 1),
      band,
      tempoMult: 1,
      inClimax,
      priority: 1
    });

    // During "PRUEBA FINAL" (climax), spawn even more enemies & frequent high+low pairs!
    if (inClimax && rng.chance(clamp(0.48 * diff.climaxExtraMult, 0.1, 0.85))) {
      candidates.push({
        time: bt + 0.01,
        strength: 0.95,
        band: band === 'kick' ? 'snare' : 'kick',
        tempoMult: 1,
        inClimax: true,
        priority: 1
      });
    }
  }

  candidates.sort((a, b) => {
    const dt = a.time - b.time;
    if (Math.abs(dt) > 0.012) return dt;
    if (b.priority !== a.priority) return b.priority - a.priority;
    return b.strength - a.strength;
  });

  function resolveGroundSpawnX(desiredX, minOffscreenX, maxAllowedX) {
    if (getGroundYAt(desiredX) !== null) return desiredX;
    // Search nearest ground segment ahead first, then behind if still safely offscreen
    for (let i = 0; i < groundSegments.length; i++) {
      const seg = groundSegments[i];
      if (seg.x1 >= desiredX && seg.x1 + 36 <= maxAllowedX) {
        return seg.x1 + 36;
      }
    }
    for (let i = groundSegments.length - 1; i >= 0; i--) {
      const seg = groundSegments[i];
      if (seg.x2 <= desiredX && seg.x2 - 36 >= minOffscreenX) {
        return seg.x2 - 36;
      }
    }
    return null;
  }

  const enemySpawns = [];
  let nextEnemyId = 1;
  let lastSpawnTime = -Infinity;
  let lastSpawnLane = null; // 'high' | 'low'
  let pairUsedOnLastBeat = false;
  const maxStageEnemyX = stageStartX - 161;

  for (let i = 0; i < candidates.length; i++) {
    const ev = candidates[i];
    const evTime = ev.time;
    const localEnergy = sampleLocalEnergy(beatmap, evTime);
    const minGap = (0.85 - 0.57 * localEnergy) * diff.enemyMinGapMult;
    const dtSinceLast = evTime - lastSpawnTime;

    let forceLane = null; // null | 'high' | 'low'
    if (dtSinceLast < minGap) {
      // Occasionally allow simultaneous high+low pair in intense drops (energy > 0.72)
      const isSimultaneous = dtSinceLast <= 0.045;
      if (
        isSimultaneous &&
        !pairUsedOnLastBeat &&
        localEnergy > 0.72 &&
        lastSpawnLane !== null &&
        rng.chance(clamp(0.28 * diff.pairChanceMult, 0.05, 0.65))
      ) {
        forceLane = lastSpawnLane === 'low' ? 'high' : 'low';
        // Kick band only produces ground ('low') enemies
        if (forceLane === 'high' && ev.band === 'kick') {
          continue;
        }
      } else {
        continue;
      }
    }

    const camAtEv = timeline.getCameraX(evTime);
    const minOffscreenX = camAtEv + CONFIG.VIEWPORT_WIDTH + 16;
    if (minOffscreenX > maxStageEnemyX) {
      // Finale stage has entered the right edge of the viewport; keep approach clear
      continue;
    }

    let spawnX = Math.min(Math.round(camAtEv + CONFIG.VIEWPORT_WIDTH + 65), maxStageEnemyX);

    // Choose enemy type by band (respecting high+low pair lane if paired)
    let type;
    let lane;
    if (ev.band === 'kick') {
      const kRoll = rng.next();
      type = kRoll < 0.34 ? 'kick_stomper' : kRoll < 0.66 ? 'green_stomper' : 'kick_hopper';
      lane = 'low';
    } else if (ev.band === 'snare') {
      if (forceLane === 'high') {
        type = 'snare_drone';
        lane = 'high';
      } else if (forceLane === 'low') {
        type = rng.chance(0.55) ? 'snare_lancer' : 'offbeat_lancer';
        lane = 'low';
      } else if (rng.chance(0.58)) {
        type = 'snare_drone';
        lane = 'high';
      } else {
        type = rng.chance(0.55) ? 'snare_lancer' : 'offbeat_lancer';
        lane = 'low';
      }
    } else {
      // 'chaos'
      if (forceLane === 'high') {
        type = 'glitch_gremlin';
        lane = 'high';
      } else if (forceLane === 'low') {
        type = 'chaos_pogo';
        lane = 'low';
      } else if (rng.chance(0.55)) {
        type = 'glitch_gremlin';
        lane = 'high';
      } else {
        type = 'chaos_pogo';
        lane = 'low';
      }
    }

    const isGroundWalker =
      type === 'kick_stomper' ||
      type === 'green_stomper' ||
      type === 'kick_hopper' ||
      type === 'chaos_pogo';

    if (isGroundWalker) {
      const safeX = resolveGroundSpawnX(spawnX, minOffscreenX, maxStageEnemyX);
      if (safeX === null) continue;
      spawnX = Math.round(safeX);
    }

    const groundY = getGroundYAt(spawnX) ?? getNearestGroundY(spawnX);
    const radius = ENEMY_RADII[type];
    let spawnY;

    switch (type) {
      case 'kick_stomper':
      case 'green_stomper':
      case 'kick_hopper':
      case 'chaos_pogo':
        spawnY = groundY - radius;
        break;
      case 'snare_lancer':
      case 'offbeat_lancer':
        spawnY = groundY - 38;
        break;
      case 'snare_drone':
        spawnY = clamp(Math.round(groundY - rng.range(105, 225)), 95, groundY - 90);
        break;
      case 'glitch_gremlin':
      default:
        spawnY = clamp(Math.round(groundY - rng.range(95, 235)), 95, groundY - 85);
        break;
    }

    enemySpawns.push({
      id: nextEnemyId++,
      type,
      band: ev.band,
      tempoMult: ev.tempoMult || (ev.band === 'kick' ? 1 : 2),
      spawnTime: evTime,
      x: spawnX,
      y: spawnY
    });

    if (forceLane !== null) {
      pairUsedOnLastBeat = true;
    } else {
      lastSpawnTime = evTime;
      lastSpawnLane = lane;
      pairUsedOnLastBeat = false;
    }
  }

  // ---------------------------------------------------------------------------
  // 5. High-Altitude Golden Bonus Targets (1-2 per level, near the ceiling!)
  // ---------------------------------------------------------------------------
  const bonusTargets = [];
  const bonusFracs = duration >= 75 ? [0.36, 0.70] : [0.52];
  for (let bIdx = 0; bIdx < bonusFracs.length; bIdx++) {
    const targetTime = clamp(duration * bonusFracs[bIdx], 8, Math.max(8.5, duration - 6));
    const camAtTarget = timeline.getCameraX(targetTime);
    const bx = Math.round(clamp(camAtTarget + 680, 1800, stageStartX - 380));
    const groundY = getGroundYAt(bx) ?? getNearestGroundY(bx);
    // Placed very high near the top ceiling of the 720p viewport!
    const by = Math.round(clamp(groundY - 410, 74, 148));

    bonusTargets.push({
      id: bIdx + 1,
      x: bx,
      y: by,
      radius: 34,
      collected: false
    });

    // Guarantee a floating launch platform below & ahead of the Golden Target
    const platW = 195;
    const platX = bx - 185;
    const platY = Math.round(clamp(groundY - 145, 220, groundY - 115));
    platforms.push({
      id: nextPlatformId++,
      x: platX,
      y: platY,
      w: platW,
      h: 18
    });

    // Guarantee a mid-high flying enemy arriving underneath so chaining jump -> bonk -> air-jump/pogo reaches the ceiling!
    const helperSpawnTime = Math.max(2.2, timeline.getTimeAtX(Math.max(0, bx - CONFIG.VIEWPORT_WIDTH * 0.72)));
    enemySpawns.push({
      id: nextEnemyId++,
      type: 'snare_drone',
      band: 'snare',
      tempoMult: 1,
      spawnTime: Number(helperSpawnTime.toFixed(3)),
      x: Math.round(bx + 125),
      y: Math.round(clamp(by + 145, 190, groundY - 140))
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Full-Width Horizontal Sweep Lasers (2 beats charge -> fire on beat 3, plus 2-3 laser combos!)
  //    In Hardcore mode, laser pulses run at 2x speed matching EnemyManager's hardcore beat cadence!
  // ---------------------------------------------------------------------------
  const sweepLasers = [];
  let nextLaserId = 1;
  let lastLaserTime = 6.5;

  const laserBeatTimes = [];
  if (hardcore) {
    if (isFastSong) {
      for (let i = 0; i < beatTimes.length; i++) laserBeatTimes.push(beatTimes[i]);
    } else {
      for (let i = 0; i < beatTimes.length; i++) {
        const t = beatTimes[i];
        const nextT = i + 1 < beatTimes.length ? beatTimes[i + 1] : t + beatInterval;
        laserBeatTimes.push(t);
        laserBeatTimes.push((t + nextT) * 0.5);
      }
    }
  } else {
    for (let i = 0; i < beatTimes.length; i += beatStep) {
      laserBeatTimes.push(beatTimes[i]);
    }
  }

  for (let i = 4; i + 2 < laserBeatTimes.length; i++) {
    const warnT = laserBeatTimes[i];
    const fireT = laserBeatTimes[i + 2];
    if (warnT < lastLaserTime || fireT > tMax - 1.5) continue;

    const localEnergy = sampleLocalEnergy(beatmap, fireT);
    const inClimax = Boolean(climax && fireT >= climax.start && fireT <= climax.end);
    const baseLaserGap = hardcore ? (inClimax ? 2.6 : 8.0) : (inClimax ? 4.2 : 12.5);
    const minLaserGap = baseLaserGap * diff.laserGapMult;

    if (warnT - lastLaserTime < minLaserGap) continue;
    if (!inClimax && localEnergy < 0.36) continue;
    if (!rng.chance(clamp((inClimax ? 0.84 : 0.40) * diff.laserChanceMult, 0.15, 0.96))) continue;

    // Decide single laser vs rhythmic laser combo capped by difficulty:
    // Easy: max 1 laser (no combos); Medium: up to 2; Hard: up to 3.
    const maxCombo = diff.maxLaserCombo ?? 2;
    const comboChance = clamp((inClimax ? 0.55 : 0.35) * diff.laserComboMult, 0.08, 0.78);
    let comboCount = 1;
    if (maxCombo >= 2 && rng.chance(comboChance)) {
      comboCount = maxCombo >= 3 && rng.chance(inClimax ? 0.50 : 0.36) ? 3 : 2;
    }

    let lastComboFireT = fireT;
    let prevLane = null;
    for (let k = 0; k < comboCount; k++) {
      const idxW = i + k;
      const idx2 = idxW + 1;
      const idxF = idxW + 2;
      if (idxF >= laserBeatTimes.length) break;
      const wT = laserBeatTimes[idxW];
      const b2T = laserBeatTimes[idx2];
      const fT = laserBeatTimes[idxF];
      if (fT > tMax - 1.2) break;

      const camAtFire = timeline.getCameraX(fT);
      const groundY = getGroundYAt(camAtFire + 420) ?? CONFIG.BASE_GROUND_Y;
      // Favor low lasers on first shot, and STRICTLY NEVER fire two consecutive combo lasers in the same lane!
      let lane;
      if (k === 0) {
        const lRoll = rng.next();
        lane = lRoll < 0.72 ? 'low' : lRoll < 0.90 ? 'mid' : 'high';
      } else if (prevLane === 'low') {
        lane = rng.chance(0.72) ? 'mid' : 'high';
      } else if (prevLane === 'mid') {
        lane = rng.chance(0.72) ? 'low' : 'high';
      } else {
        lane = rng.chance(0.65) ? 'low' : 'mid';
      }
      prevLane = lane;

      const bandH = 74;
      let bandY;
      if (lane === 'low') {
        bandY = groundY - bandH - 2;
      } else if (lane === 'mid') {
        bandY = groundY - 165;
      } else {
        bandY = groundY - 275;
      }
      bandY = Math.round(clamp(bandY, 95, CONFIG.VIEWPORT_HEIGHT - bandH - 55));

      const pulseSpan = Math.max(0.18, fT - b2T);
      const visualDur = clamp(pulseSpan * 0.58, 0.12, 0.30);

      sweepLasers.push({
        id: nextLaserId++,
        warnBeatTime: wT,
        beat2Time: b2T,
        fireTime: fT,
        hitboxEndTime: Number((fT + 0.032).toFixed(4)), // ~1-2 frame lethal pulse so landing never clips!
        endTime: Number((fT + visualDur).toFixed(4)),
        bandY,
        bandH,
        lane,
        warn1Played: false,
        warn2Played: false,
        firedSoundPlayed: false
      });
      lastComboFireT = fT;
    }
    lastLaserTime = lastComboFireT + (hardcore ? (comboCount > 1 ? 1.5 : 1.0) : (comboCount > 1 ? 2.4 : 1.5));
  }

  // ---------------------------------------------------------------------------
  // 7. Rare High-Flying Life-Heal Enemies (sky_healer) & Right-Side Hover Shooters (hover_turret)
  // ---------------------------------------------------------------------------
  const healerFracs = duration >= 95 ? [0.28, 0.58, 0.82] : [0.34, 0.72];
  for (let hIdx = 0; hIdx < healerFracs.length; hIdx++) {
    const ht = clamp(duration * healerFracs[hIdx], 7, Math.max(7.5, tMax - 2));
    const camH = timeline.getCameraX(ht);
    const hx = Math.min(Math.round(camH + CONFIG.VIEWPORT_WIDTH + 60), maxStageEnemyX);
    if (hx > maxStageEnemyX - 80) continue;
    const gY = getGroundYAt(hx) ?? getNearestGroundY(hx);
    enemySpawns.push({
      id: nextEnemyId++,
      type: 'sky_healer',
      band: 'snare',
      tempoMult: 1,
      spawnTime: Number(ht.toFixed(3)),
      x: hx,
      y: Math.round(clamp(gY - 315, 78, 255))
    });
  }

  const allTurretFracs =
    duration >= 90 ? [0.22, 0.44, 0.66, 0.84] : [0.26, 0.55, 0.78];
  const turretFracs = allTurretFracs.slice(0, Math.min(allTurretFracs.length, diff.turretMax || 2));
  for (let uIdx = 0; uIdx < turretFracs.length; uIdx++) {
    const ut = clamp(duration * turretFracs[uIdx], 8, Math.max(8.5, tMax - 4));
    const camU = timeline.getCameraX(ut);
    const ux = Math.min(Math.round(camU + CONFIG.VIEWPORT_WIDTH + 90), maxStageEnemyX);
    if (ux > maxStageEnemyX - 120) continue;
    const gY = getGroundYAt(ux) ?? getNearestGroundY(ux);
    enemySpawns.push({
      id: nextEnemyId++,
      type: 'hover_turret',
      band: 'chaos',
      tempoMult: 1,
      spawnTime: Number(ut.toFixed(3)),
      x: ux,
      y: Math.round(clamp(gY - 190, 140, gY - 115))
    });
  }

  // ---------------------------------------------------------------------------
  // 8. Epic Ascending Platform Staircase to the Aerial Final Piñata!
  // ---------------------------------------------------------------------------
  const stageY = CONFIG.BASE_GROUND_Y;
  obstacles.push({
    id: nextObstacleId++,
    type: 'trampoline',
    x: Math.round(finishX - 770),
    y: stageY - 22,
    w: 68,
    h: 22,
    broken: false,
    bounceAnim: 0
  });
  const finaleSteps = [
    { dx: -730, dy: -108, w: 175 },
    { dx: -520, dy: -202, w: 175 },
    { dx: -325, dy: -288, w: 170 } // Ends at finishX - 155: leap across the void to bat the Piñata!
  ];
  for (const st of finaleSteps) {
    platforms.push({
      id: nextPlatformId++,
      x: Math.round(finishX + st.dx),
      y: Math.round(stageY + st.dy),
      w: st.w,
      h: 18
    });
  }

  enemySpawns.sort((a, b) => a.spawnTime - b.spawnTime);

  const pinata = {
    x: finishX,
    y: stageY - 315, // High in the air — climb the ascending platforms & jump to smash it mid-air!
    radius: 58,
    smashed: false
  };

  return {
    seed,
    hardcore,
    difficulty: difficultyKey,
    duration,
    startX,
    stageStartX,
    finishX,
    climax,
    timeline,
    groundSegments,
    platforms,
    obstacles,
    enemySpawns,
    bonusTargets,
    sweepLasers,
    pinata,
    getGroundYAt
  };
}
