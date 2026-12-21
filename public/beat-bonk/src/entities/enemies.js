// Rhythmic enemy lifecycle, band-synced AI telegraphs/attacks, and homerun projectile domino physics for BEAT BONK!

import { CONFIG } from '../config.js';
import { ENEMY_RADII } from '../world/levelGenerator.js';

export { ENEMY_RADII };

function clamp(val, min, max) {
  return val < min ? min : val > max ? max : val;
}

/**
 * Deterministic lightweight per-enemy step PRNG so Glitch Gremlin / Chaos Pogo remain reproducible.
 */
function nextEnemyRand(enemy) {
  let s = (enemy._rngState + 0x6d2b79f5) | 0;
  enemy._rngState = s;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * Squared shortest distance from point (px, py) to line segment (x1, y1)-(x2, y2).
 */
function distSqPointToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  const t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  const ox = px - cx;
  const oy = py - cy;
  return ox * ox + oy * oy;
}

/**
 * Check if a moving circle from (x1, y1) to (x2, y2) of radius `r` overlaps an AABB { x, y, w, h }.
 */
function sweptCircleOverlapsAABB(x1, y1, x2, y2, r, box) {
  const minX = box.x - r;
  const maxX = box.x + box.w + r;
  const minY = box.y - r;
  const maxY = box.y + box.h + r;

  // Quick endpoint check
  if (x2 >= minX && x2 <= maxX && y2 >= minY && y2 <= maxY) {
    const cx = clamp(x2, box.x, box.x + box.w);
    const cy = clamp(y2, box.y, box.y + box.h);
    const dx = x2 - cx;
    const dy = y2 - cy;
    if (dx * dx + dy * dy <= r * r) return true;
  }

  // Sample midpoint for high-speed comet sweeps
  const mx = 0.5 * (x1 + x2);
  const my = 0.5 * (y1 + y2);
  if (mx >= minX && mx <= maxX && my >= minY && my <= maxY) {
    const cx = clamp(mx, box.x, box.x + box.w);
    const cy = clamp(my, box.y, box.y + box.h);
    const dx = mx - cx;
    const dy = my - cy;
    if (dx * dx + dy * dy <= r * r) return true;
  }

  return false;
}

/**
 * Each managed `enemy` object adheres to the following contract (used by combat & renderer):
 * {
 *   id: number,
 *   type: 'kick_stomper' | 'kick_hopper' | 'snare_drone' | 'snare_lancer' | 'glitch_gremlin' | 'chaos_pogo',
 *   band: 'kick' | 'snare' | 'chaos',
 *   state: 'active' | 'batted' | 'dead',
 *   x: number,                 // CENTER X in world pixels
 *   y: number,                 // CENTER Y in world pixels
 *   vx: number,
 *   vy: number,
 *   radius: number,            // 23..27
 *   angle: number,             // rotation radians (spins rapidly when 'batted')
 *   spinSpeed: number,
 *   telegraph: number,         // 0..1 rising smoothly right before next band beat (expanding ring cue)
 *   beatFlash: number,         // 0..1 decaying flash when band beat fires
 *   animPhase: number,
 *   squashX: number,
 *   squashY: number,
 *   facing: number,            // -1 (facing left toward player)
 *   hitBySwingId: number|null, // last player swingId that struck this enemy
 *   freezeShakeTimer: number,  // optional hitstop vibration timer
 *   bounceCount: number,       // ground bounce counter while 'batted'
 *   chainDepth: number,        // domino cascade depth (0 = direct bat hit, 1+ = domino kill)
 *   trail: Array<{x:number, y:number}>, // last ~8 center positions while 'batted'
 *   aimingLaser: boolean,      // true on 'snare_lancer' during telegraph lock-on (> 0.55)
 *   glitchOffset: number       // signed horizontal jitter pixels on 'glitch_gremlin' during glitch bursts
 * }
 */
export class EnemyManager {
  constructor(levelData, beatmap, options = {}) {
    this.levelData = levelData;
    this.beatmap = beatmap;
    this.hardcore = Boolean(options?.hardcore ?? levelData?.hardcore);
    this.enemies = [];
    this.reset();
  }

  setLevel(levelData, beatmap, options = {}) {
    this.levelData = levelData;
    this.beatmap = beatmap;
    this.hardcore = Boolean(options?.hardcore ?? levelData?.hardcore);
    this.reset();
  }

  reset() {
    this.enemies = [];
    this.projectiles = [];
    this.spawnCursor = 0;
    this.beatCursor = 0;
    this.halfBeatCursor = 0;
    this.beatIndex = 0;
    this.offbeatIndex = 0;
    this.lastSongTime = -1;
    this._nextProjId = 1;
    this._buildBeatSchedule();
  }

  _buildBeatSchedule() {
    const bpm = Number(this.beatmap?.bpm) || 120;
    const beatInterval = Number(this.beatmap?.beatInterval) || 60 / bpm;
    this.isFastSong = bpm > CONFIG.ENEMY_FAST_BPM_THRESHOLD;

    const rawBeats =
      Array.isArray(this.beatmap?.beats) && this.beatmap.beats.length > 0
        ? this.beatmap.beats
        : [];

    // Unified enemy beat cadence:
    // - Normal mode:   BPM <= 120 -> 1x beat;   BPM > 120 -> 0.5x (every 2nd beat)
    // - Hardcore mode: DOUBLE speed! BPM <= 120 -> 2x (half-beats); BPM > 120 -> 1x (every beat)
    this.normalBeatEvents = [];
    if (this.hardcore) {
      if (this.isFastSong) {
        for (let i = 0; i < rawBeats.length; i++) {
          this.normalBeatEvents.push({ time: rawBeats[i] });
        }
        this.effectiveBeatInterval = beatInterval;
      } else {
        for (let i = 0; i < rawBeats.length; i++) {
          const t = rawBeats[i];
          const nextT = i + 1 < rawBeats.length ? rawBeats[i + 1] : t + beatInterval;
          this.normalBeatEvents.push({ time: t });
          this.normalBeatEvents.push({ time: (t + nextT) * 0.5 });
        }
        this.effectiveBeatInterval = beatInterval * 0.5;
      }
    } else {
      for (let i = 0; i < rawBeats.length; i++) {
        if (!this.isFastSong || i % 2 === 0) {
          this.normalBeatEvents.push({ time: rawBeats[i] });
        }
      }
      this.effectiveBeatInterval = this.isFastSong ? beatInterval * 2 : beatInterval;
    }
    this.doubleBeatEvents = this.normalBeatEvents;

    // Off-beat (half-beat / contratiempo) events: exact midpoints between normalBeatEvents!
    // Standard enemies move on these half-beats so they pause on the main beat for turn-based batting.
    this.offbeatEvents = [];
    if (this.normalBeatEvents.length > 0 && this.normalBeatEvents[0].time >= this.effectiveBeatInterval * 0.5) {
      this.offbeatEvents.push({ time: this.normalBeatEvents[0].time - this.effectiveBeatInterval * 0.5 });
    }
    for (let i = 0; i < this.normalBeatEvents.length; i++) {
      const t = this.normalBeatEvents[i].time;
      const nextT =
        i + 1 < this.normalBeatEvents.length
          ? this.normalBeatEvents[i + 1].time
          : t + this.effectiveBeatInterval;
      this.offbeatEvents.push({ time: 0.5 * (t + nextT) });
    }
  }

  getActiveEnemies() {
    return this.enemies.filter((e) => e.state === 'active');
  }

  getBattedEnemies() {
    return this.enemies.filter((e) => e.state === 'batted');
  }

  /**
   * Turn an enemy into a high-speed spinning homerun projectile!
   */
  launchEnemy(enemy, vx, vy, { isPerfect = false, chainDepth = 0 } = {}) {
    if (!enemy || enemy.state === 'dead') return;
    enemy.state = 'batted';
    enemy.vx = vx;
    enemy.vy = vy;
    enemy.chainDepth = chainDepth;
    enemy.spinSpeed = (vx >= 0 ? 1 : -1) * (isPerfect ? 26 : 19);
    enemy.bounceCount = 0;
    enemy.battedTime = 0;
    enemy.beatFlash = 1;
    enemy.telegraph = 0;
    enemy.aimingLaser = false;
    enemy.glitchOffset = 0;
    enemy.glitchOffsetX = 0;
    enemy.glitchOffsetY = 0;
    enemy.squashX = 1.32;
    enemy.squashY = 0.74;
    enemy.grounded = false;
    enemy.trail = [{ x: enemy.x, y: enemy.y }];
  }

  /**
   * Launch a batted static hazard (e.g., floor spike low_barrier) as a spiky projectile that knocks out enemies!
   */
  spawnBattedHazardProjectile(x, y, vx, vy, { isPerfect = false } = {}) {
    const spike = {
      id: -10000 - (this._nextProjId++),
      type: 'batted_spike',
      band: 'kick',
      tempoMult: 1,
      isFlying: false,
      isHazardProjectile: true,
      state: 'batted',
      x,
      y,
      vx,
      vy,
      radius: 24,
      angle: 0,
      spinSpeed: (vx >= 0 ? 1 : -1) * (isPerfect ? 28 : 22),
      telegraph: 0,
      beatFlash: 1,
      animPhase: 0,
      squashX: 1.25,
      squashY: 0.8,
      facing: 1,
      hitBySwingId: null,
      freezeShakeTimer: 0,
      bounceCount: 0,
      battedTime: 0,
      chainDepth: 0,
      trail: [{ x, y }],
      grounded: false
    };
    this.enemies.push(spike);
    return spike;
  }

  _createEnemyFromSpawn(spawn) {
    const radius = ENEMY_RADII[spawn.type] ?? 25;
    const groundY = this.levelData?.getGroundYAt?.(spawn.x) ?? CONFIG.BASE_GROUND_Y;
    const altitudeAboveFloor = groundY - spawn.y;

    let initialVx = -120;
    let grounded = false;
    switch (spawn.type) {
      case 'kick_stomper':
      case 'green_stomper':
        initialVx = -55;
        grounded = true;
        break;
      case 'kick_hopper':
        initialVx = -45;
        grounded = true;
        break;
      case 'snare_drone':
        initialVx = -135;
        break;
      case 'snare_lancer':
      case 'offbeat_lancer':
        initialVx = -110;
        break;
      case 'glitch_gremlin':
        initialVx = -155;
        break;
      case 'chaos_pogo':
        initialVx = -50;
        grounded = true;
        break;
      case 'sky_healer':
        initialVx = -95;
        break;
      case 'hover_turret':
        initialVx = -160;
        break;
    }

    const isFlying =
      spawn.type === 'snare_drone' ||
      spawn.type === 'glitch_gremlin' ||
      spawn.type === 'sky_healer' ||
      spawn.type === 'hover_turret';
    const tempoMult = 1;

    const enemy = {
      id: spawn.id,
      type: spawn.type,
      band: spawn.band,
      tempoMult,
      isFlying,
      healsLife: spawn.type === 'sky_healer',
      isHoverShooter: spawn.type === 'hover_turret',
      state: 'active',
      x: spawn.x,
      y: spawn.y,
      vx: initialVx,
      vy: 0,
      radius,
      angle: 0,
      spinSpeed: 0,
      telegraph: 0,
      beatFlash: 0.4,
      animPhase: (spawn.id * 1.37) % (Math.PI * 2),
      squashX: 1,
      squashY: 1,
      facing: -1,
      hitBySwingId: null,
      freezeShakeTimer: 0,
      bounceCount: 0,
      chainDepth: 0,
      trail: [],
      aimingLaser: false,
      chargingShot: false,
      glitchOffset: 0,
      glitchOffsetX: 0,
      glitchOffsetY: 0,
      grounded,
      // Internal AI state
      _rngState: ((spawn.id * 2654435761) ^ ((this.levelData?.seed ?? 1) >>> 0)) >>> 0,
      _lastGroundY: groundY,
      _lungeTimer: 0,
      _laneIndex: altitudeAboveFloor > 165 ? 1 : 0,
      _targetY: spawn.y,
      _glitchCooldown: 0.15,
      _nextGlitchTimer: 0.45,
      _glitchBurstTimer: 0,
      _hopParity: 0,
      _hopNextBeat: true,
      _hoverAge: 0,
      _shootParity: 0
    };

    enemy._nextGlitchTimer = 0.35 + nextEnemyRand(enemy) * 0.35;
    return enemy;
  }

  _advanceBandCursor(events, cursorProp, songTime) {
    if (!Array.isArray(events) || events.length === 0) return false;
    let cursor = this[cursorProp];
    let fired = false;
    while (cursor < events.length && events[cursor].time <= songTime) {
      const evTime = events[cursor].time;
      if (evTime > this.lastSongTime && songTime - evTime <= 0.25) {
        fired = true;
      }
      cursor++;
    }
    this[cursorProp] = cursor;
    return fired;
  }

  _computeTelegraph(events, cursor, songTime, prevTelegraph, dt, leadWindow) {
    if (Array.isArray(events) && cursor < events.length) {
      const nextTime = events[cursor].time;
      const timeUntil = nextTime - songTime;
      if (timeUntil > 0 && timeUntil <= leadWindow) {
        const u = 1 - timeUntil / leadWindow;
        return clamp(u * u * (3 - 2 * u), 0, 1);
      }
    }
    return Math.max(0, prevTelegraph - dt * 9);
  }

  _resolveGroundAndPlatformLanding(enemy, prevY) {
    const prevFootY = prevY + enemy.radius;
    const newFootY = enemy.y + enemy.radius;
    let landedY = null;

    // 1. One-way platforms when descending
    if (enemy.vy >= 0 && Array.isArray(this.levelData?.platforms)) {
      const platforms = this.levelData.platforms;
      for (let i = 0; i < platforms.length; i++) {
        const p = platforms[i];
        if (enemy.x >= p.x && enemy.x <= p.x + p.w) {
          if (prevFootY <= p.y + 10 && newFootY >= p.y) {
            if (landedY === null || p.y < landedY) {
              landedY = p.y;
            }
          }
        }
      }
    }

    // 2. Ground surface
    const groundY = this.levelData?.getGroundYAt?.(enemy.x) ?? null;
    if (groundY !== null) {
      enemy._lastGroundY = groundY;
      if (enemy.vy >= 0 && prevFootY <= groundY + 34 && newFootY >= groundY) {
        if (landedY === null || groundY < landedY) {
          landedY = groundY;
        }
      }
    }

    if (landedY !== null) {
      const wasAirborne = !enemy.grounded && enemy.vy > 140;
      enemy.y = landedY - enemy.radius;
      enemy.vy = 0;
      enemy.grounded = true;
      if (wasAirborne && enemy.type !== 'chaos_pogo') {
        enemy.squashX = 1.22;
        enemy.squashY = 0.8;
      }
      return landedY;
    }

    enemy.grounded = false;
    return null;
  }

  /**
   * Main per-frame update for spawning, band beat crossings, active rhythmic AI, and batted projectiles.
   * Supports `update(dt, songTime, cameraX, callbacks)` as well as `(dt, songTime, callbacks)`.
   */
  update(dt, songTime, ...rest) {
    if (!this.levelData) return;

    let cameraX = null;
    let callbacks = null;
    let playerRef = null;
    for (let i = 0; i < rest.length; i++) {
      const arg = rest[i];
      if (typeof arg === 'number' && Number.isFinite(arg)) {
        cameraX = arg;
      } else if (arg && typeof arg === 'object') {
        if ('lives' in arg && typeof arg.x === 'number' && typeof arg.y === 'number') {
          playerRef = arg;
          continue;
        }
        if (arg.player && typeof arg.player === 'object') {
          playerRef = arg.player;
        }
        if (typeof arg.cameraX === 'number' && cameraX === null) {
          cameraX = arg.cameraX;
        }
        if (arg.callbacks && typeof arg.callbacks === 'object') {
          callbacks = arg.callbacks;
        } else if (
          'onProjectileBounce' in arg ||
          'onDominoKill' in arg ||
          'onCrateBreak' in arg ||
          (!('vx' in arg) && !arg.player && callbacks === null)
        ) {
          callbacks = arg;
        }
      }
    }
    if (cameraX === null) {
      cameraX = this.levelData.timeline?.getCameraX?.(songTime) ?? 0;
    }
    this._cameraX = cameraX;
    if (playerRef) {
      this._playerRef = playerRef;
    }

    // Guard if songTime rewound unexpectedly
    if (this.lastSongTime >= 0 && songTime < this.lastSongTime - 0.5) {
      this.beatCursor = 0;
      this.halfBeatCursor = 0;
      this.lastSongTime = songTime - 0.016;
    }

    // 1. Spawn scheduled enemies up to current songTime
    const spawns = this.levelData.enemySpawns || [];
    while (this.spawnCursor < spawns.length && spawns[this.spawnCursor].spawnTime <= songTime) {
      const sp = spawns[this.spawnCursor++];
      // Skip stale spawns far behind camera if starting/seeking mid-song
      if (sp.x >= cameraX - 120) {
        this.enemies.push(this._createEnemyFromSpawn(sp));
      }
    }

    // 2. Unified Enemy Beat pulse crossings:
    // Standard enemies move shifted by HALF A BEAT (offbeatEvents) so they rest on the main beat.
    // Alternative enemies (offbeat_lancer) move ON THE MAIN BEAT (normalBeatEvents), challenging the player to strike on the half-beat!
    const beatEvents = this.normalBeatEvents || [];
    const offbeatEvents = this.offbeatEvents || [];
    const beatFired = this._advanceBandCursor(beatEvents, 'beatCursor', songTime);
    const offbeatFired = this._advanceBandCursor(offbeatEvents, 'halfBeatCursor', songTime);
    if (beatFired) {
      this.beatIndex += 1;
    }
    if (offbeatFired) {
      this.offbeatIndex += 1;
    }
    this.lastSongTime = songTime;

    const effInterval = Math.max(0.18, this.effectiveBeatInterval || (this.beatmap?.beatInterval || 0.5));
    // Telegraph spans the ENTIRE previous beat flexibly (scales automatically with song BPM & Hardcore!)
    const leadWindow = effInterval * 0.96;

    // 3. Update active & batted enemies
    for (let i = 0; i < this.enemies.length; i++) {
      const enemy = this.enemies[i];
      if (enemy.state === 'dead') continue;

      if (dt > 0 && enemy.freezeShakeTimer > 0) {
        enemy.freezeShakeTimer = Math.max(0, enemy.freezeShakeTimer - dt);
      }

      if (enemy.state === 'active') {
        // Standard dashers/flyers move on the HALF-BEAT so they pause on the main beat.
        // Both hopping enemies (kick_hopper, chaos_pogo) and offbeat_lancer jump/move ON THE MAIN BEAT!
        const movesOnMainBeat =
          enemy.type === 'offbeat_lancer' ||
          enemy.type === 'kick_hopper' ||
          enemy.type === 'chaos_pogo';
        this._updateActiveEnemy(
          enemy,
          dt,
          songTime,
          leadWindow,
          movesOnMainBeat ? beatEvents : offbeatEvents,
          movesOnMainBeat ? this.beatCursor : this.halfBeatCursor,
          movesOnMainBeat ? beatFired : offbeatFired,
          callbacks
        );
      } else if (enemy.state === 'batted' && dt > 0) {
        this._updateBattedEnemy(enemy, dt, callbacks);
      }
    }

    // 3b. Update enemy-fired rhythm projectiles (and deflected projectiles that kill enemies!)
    if (dt > 0 && this.projectiles.length > 0) {
      const pMinX = cameraX - 120;
      const pMaxX = cameraX + CONFIG.VIEWPORT_WIDTH + 160;
      let pWrite = 0;
      for (let i = 0; i < this.projectiles.length; i++) {
        const proj = this.projectiles[i];
        if (proj.dead) continue;
        const prevPx = proj.x;
        const prevPy = proj.y;
        proj.x += proj.vx * dt;
        proj.y += proj.vy * dt;
        proj.age = (proj.age || 0) + dt;

        // Deflected projectile hits & kills active enemies (especially the Hover Turret!)
        if (proj.deflected) {
          for (let j = 0; j < this.enemies.length; j++) {
            const target = this.enemies[j];
            if (!target || target.state !== 'active') continue;
            const hitR = target.radius + proj.radius + 10;
            const dSq = distSqPointToSegment(target.x, target.y, prevPx, prevPy, proj.x, proj.y);
            if (dSq < hitR * hitR) {
              target.state = 'dead';
              proj.dead = true;
              callbacks?.onDominoKill?.(target, proj);
              break;
            }
          }
        }

        if (!proj.dead && proj.x >= pMinX && proj.x <= pMaxX && proj.y >= -60 && proj.y <= CONFIG.VIEWPORT_HEIGHT + 80 && proj.age < 5) {
          this.projectiles[pWrite++] = proj;
        }
      }
      this.projectiles.length = pWrite;
    }

    // 4. Cull dead and far off-screen enemies
    const minCullX = cameraX - 240;
    const maxCullX = cameraX + CONFIG.VIEWPORT_WIDTH + 500;
    const maxCullY = CONFIG.VIEWPORT_HEIGHT + 300;

    let writeIdx = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (
        e.state !== 'dead' &&
        e.x >= minCullX &&
        e.x <= maxCullX &&
        e.y <= maxCullY
      ) {
        this.enemies[writeIdx++] = e;
      }
    }
    this.enemies.length = writeIdx;
  }

  _updateActiveEnemy(
    enemy,
    dt,
    songTime,
    leadWindow,
    pulseEvents,
    pulseCursor,
    pulseFired,
    callbacks = null
  ) {
    const effInterval = Math.max(0.18, this.effectiveBeatInterval || 0.5);
    const flashDecayRate = clamp(2.4 / effInterval, 4.5, 11.5);
    // Clean beat telegraph & snap flash inviting ON-BEAT batting (scales crisply at high Hardcore BPMs!)
    if (pulseFired) {
      enemy.beatFlash = 1.0;
      enemy.telegraph = 0;
    } else {
      enemy.beatFlash = Math.max(0, enemy.beatFlash - dt * flashDecayRate);
      enemy.telegraph = this._computeTelegraph(
        pulseEvents,
        pulseCursor,
        songTime,
        enemy.telegraph,
        dt,
        leadWindow
      );
    }

    if (dt <= 0) return;

    // Spring squash & stretch toward (1, 1); scales faster at high Hardcore BPMs so animations stay crisp!
    const springRate = clamp(7.5 / effInterval, 14, 30);
    const spring = 1 - Math.exp(-springRate * dt);
    enemy.squashX += (1 - enemy.squashX) * spring;
    enemy.squashY += (1 - enemy.squashY) * spring;
    const windupStart = effInterval < 0.42 ? 0.38 : 0.6;
    if (enemy.telegraph > windupStart) {
      const windup = (enemy.telegraph - windupStart) / (1 - windupStart);
      enemy.squashX = Math.max(enemy.squashX, 1 + 0.16 * windup);
      enemy.squashY = Math.min(enemy.squashY, 1 - 0.16 * windup);
    }
    enemy.animPhase += dt * clamp(3.8 / effInterval, 7.5, 14);

    const prevY = enemy.y;
    const isDownbeat = this.offbeatIndex % 2 === 0;
    const kickFired = pulseFired;
    const snareFired = pulseFired;
    const hatFired = pulseFired;

    switch (enemy.type) {
      case 'kick_stomper':
      case 'green_stomper': {
        // Red kick_stomper dashes on UPBEAT (odd beats); Green green_stomper dashes on DOWNBEAT (even beats)!
        const isGreen = enemy.type === 'green_stomper';
        const dashThisBeat = pulseFired && (isGreen ? isDownbeat : !isDownbeat);
        const dashDur = clamp(effInterval * 0.44, 0.10, 0.34);
        if (dashThisBeat) {
          enemy.squashX = 1.38;
          enemy.squashY = 0.68;
          enemy.vx = -410;
          enemy._lungeTimer = dashDur;
          enemy._lungeDur = dashDur;
        }

        if (enemy._lungeTimer > 0) {
          enemy._lungeTimer = Math.max(0, enemy._lungeTimer - dt);
          const ratio = enemy._lungeTimer / Math.max(0.05, enemy._lungeDur || 0.24);
          enemy.vx = -52 + (-410 - -52) * ratio;
        } else if (enemy.grounded) {
          enemy.vx = -52;
        }

        // Look ahead for pit edge or upward terrace ledge so stomper hops smartly instead of walking off blindly
        if (enemy.grounded) {
          const currentFloor = this.levelData.getGroundYAt(enemy.x);
          const probeX = enemy.x - enemy.radius - 20;
          const aheadFloor = this.levelData.getGroundYAt(probeX);
          if (currentFloor !== null && aheadFloor === null) {
            // Hop across pit
            enemy.vy = -650;
            enemy.vx = Math.min(enemy.vx, -335);
            enemy.grounded = false;
            enemy.squashX = 0.82;
            enemy.squashY = 1.24;
          } else if (
            currentFloor !== null &&
            aheadFloor !== null &&
            aheadFloor < currentFloor - 14
          ) {
            // Hop up onto higher terrace ledge
            enemy.vy = -630;
            enemy.vx = Math.min(enemy.vx, -210);
            enemy.grounded = false;
            enemy.squashX = 0.84;
            enemy.squashY = 1.2;
          }
        }

        enemy.vy += 1950 * dt;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;
        this._resolveGroundAndPlatformLanding(enemy, prevY);
        break;
      }

      case 'kick_hopper': {
        // Exact 1-BEAT airtime parabolic physics: jumps on beat N, lands RIGHT on beat N+1, rests 1 beat, jumps on beat N+2!
        const jumpH = clamp(128 * clamp(effInterval / 0.44, 0.66, 1.0), 84, 128);
        const beatT = clamp(effInterval * 0.975, 0.18, 1.50);
        const beatG = (8 * jumpH) / (beatT * beatT);
        const beatVy = -(4 * jumpH) / beatT;

        if (kickFired) {
          if (enemy.grounded) {
            if (enemy._hopNextBeat) {
              enemy.vx = -(195 / Math.max(0.45, beatT)) * 0.72;
              enemy.vy = beatVy;
              enemy.grounded = false;
              enemy.squashX = 0.74;
              enemy.squashY = 1.32;
              enemy._hopNextBeat = false;
            } else {
              enemy.vx = -30;
              enemy.squashX = 1.28;
              enemy.squashY = 0.74;
              enemy._hopNextBeat = true;
            }
          } else if (enemy.vy > 0) {
            // Arriving from its 1-beat arc right on the beat: land cleanly and arm jump for next beat!
            const floorY = this.levelData.getGroundYAt(enemy.x);
            if (floorY !== null && Math.abs((enemy.y + enemy.radius) - floorY) <= 44) {
              enemy.y = floorY - enemy.radius;
              enemy.vy = 0;
              enemy.grounded = true;
            }
            enemy.vx = -30;
            enemy.squashX = 1.30;
            enemy.squashY = 0.72;
            enemy._hopNextBeat = true;
          }
        } else if (enemy.grounded) {
          if (enemy._hopNextBeat && enemy.telegraph > 0.15) {
            enemy.vx = -10;
            const w = enemy.telegraph;
            enemy.squashX = 1 + 0.24 * w;
            enemy.squashY = 1 - 0.24 * w;
          } else {
            enemy.vx = -34;
          }
        }

        if (enemy.grounded) {
          const curFloor = this.levelData.getGroundYAt(enemy.x);
          const aheadFloor = this.levelData.getGroundYAt(enemy.x - enemy.radius - 18);
          if (curFloor !== null && (aheadFloor === null || aheadFloor < curFloor - 14)) {
            enemy.vy = Math.min(beatVy, -540);
            enemy.vx = -260;
            enemy.grounded = false;
            enemy._hopNextBeat = false;
          }
        }

        const prevX = enemy.x;
        enemy.vy += beatG * dt;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;
        this._resolveGroundWallSafety(enemy, prevX, prevY);
        this._resolveGroundAndPlatformLanding(enemy, prevY);
        break;
      }

      case 'snare_drone': {
        // Cyan Diamond Flyer: actively tracks Michi's vertical level & dives diagonally toward you on each beat
        // so camping on the ground is no longer safe!
        const localFloor = this.levelData.getGroundYAt(enemy.x);
        if (localFloor !== null) {
          enemy._lastGroundY = localFloor;
        }
        const refGroundY = enemy._lastGroundY;
        const pRef = this._playerRef;
        const playerMidY =
          pRef && typeof pRef.y === 'number'
            ? pRef.y - (pRef.height || 62) * 0.5
            : refGroundY - 34;

        if (snareFired) {
          enemy.vx = -425;
          enemy.squashX = 1.32;
          enemy.squashY = 0.74;
          // Lock diagonal dive target directly to Michi's current altitude (down to standing ground level!)
          enemy._targetY = clamp(playerMidY, 78, refGroundY - enemy.radius - 6);
        } else {
          // Smoothly track toward Michi's altitude between beats too
          const desired = clamp(playerMidY, 78, refGroundY - enemy.radius - 6);
          enemy._targetY += (desired - enemy._targetY) * (1 - Math.exp(-3.2 * dt));
        }

        enemy.vx += (-150 - enemy.vx) * (1 - Math.exp(-7.5 * dt));
        const weave = Math.sin(enemy.animPhase * 0.85) * 9;
        const desiredY = enemy._targetY + weave;
        enemy.vy = (desiredY - enemy.y) * 7.2;

        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;

        if (localFloor !== null && enemy.y > localFloor - enemy.radius - 4) {
          enemy.y = localFloor - enemy.radius - 4;
        }
        break;
      }

      case 'snare_lancer':
      case 'offbeat_lancer': {
        // Low hover ~38px above floor; snare_lancer whips on BEAT, offbeat_lancer whips on OFF-BEAT (contratiempo)!
        const localFloor = this.levelData.getGroundYAt(enemy.x);
        const aheadFloor = this.levelData.getGroundYAt(enemy.x - 45);
        if (localFloor !== null) {
          enemy._lastGroundY = localFloor;
        } else if (aheadFloor !== null) {
          enemy._lastGroundY = aheadFloor;
        }
        const refFloor =
          aheadFloor !== null && localFloor !== null
            ? Math.min(localFloor, aheadFloor)
            : enemy._lastGroundY;

        const brakeRate = clamp(5.0 / effInterval, 10, 20);
        const recoverRate = clamp(4.0 / effInterval, 7.2, 16);
        if (snareFired) {
          enemy.aimingLaser = false;
          enemy.vx = -620;
          enemy.squashX = 1.46;
          enemy.squashY = 0.66;
        } else if (enemy.telegraph > 0.06) {
          // Flexible full-beat dash telegraph spanning the ENTIRE preceding beat!
          enemy.aimingLaser = true;
          enemy.vx += (-22 - enemy.vx) * (1 - Math.exp(-brakeRate * dt));
          enemy.squashX = Math.max(enemy.squashX, 1 + 0.18 * enemy.telegraph);
          enemy.squashY = Math.min(enemy.squashY, 1 - 0.16 * enemy.telegraph);
        } else {
          enemy.aimingLaser = false;
          enemy.vx += (-110 - enemy.vx) * (1 - Math.exp(-recoverRate * dt));
        }

        const hoverTargetY = refFloor - 38;
        enemy.vy = (hoverTargetY - enemy.y) * 12;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;

        if (localFloor !== null && enemy.y > localFloor - enemy.radius - 6) {
          enemy.y = localFloor - enemy.radius - 6;
        }
        break;
      }

      case 'glitch_gremlin': {
        // Moves left (-155 px/s), glitches vertically by +/-65px on HAT pulses or 0.35..0.7s intervals
        const localFloor = this.levelData.getGroundYAt(enemy.x);
        if (localFloor !== null) {
          enemy._lastGroundY = localFloor;
        }
        const refGroundY = enemy._lastGroundY;

        enemy._glitchCooldown = Math.max(0, enemy._glitchCooldown - dt);
        enemy._nextGlitchTimer -= dt;

        const shouldGlitch =
          (hatFired && enemy._glitchCooldown <= 0) || enemy._nextGlitchTimer <= 0;

        if (shouldGlitch) {
          const minY = 92;
          const maxY = Math.max(minY + 20, refGroundY - 68);
          let dir;
          if (enemy.y - 65 < minY) {
            dir = 1;
          } else if (enemy.y + 65 > maxY) {
            dir = -1;
          } else {
            dir = nextEnemyRand(enemy) < 0.5 ? -1 : 1;
          }

          enemy.y = clamp(enemy.y + dir * 65, minY, maxY);
          enemy.vx = -235;
          enemy.beatFlash = 1.0;
          enemy.squashX = 0.72;
          enemy.squashY = 1.35;
          enemy._glitchBurstTimer = 0.14;
          enemy._glitchCooldown = 0.22;
          enemy._nextGlitchTimer = 0.35 + nextEnemyRand(enemy) * 0.35;
        }

        if (enemy._glitchBurstTimer > 0) {
          enemy._glitchBurstTimer = Math.max(0, enemy._glitchBurstTimer - dt);
          const sign = Math.floor(enemy._glitchBurstTimer * 95) % 2 === 0 ? 1 : -1;
          const mag = 5 + 7 * (enemy._glitchBurstTimer / 0.14);
          enemy.glitchOffset = sign * mag;
          enemy.glitchOffsetX = enemy.glitchOffset;
          enemy.glitchOffsetY = -sign * mag * 0.45;
        } else {
          enemy.glitchOffset = 0;
          enemy.glitchOffsetX = 0;
          enemy.glitchOffsetY = 0;
        }

        enemy.vx += (-155 - enemy.vx) * (1 - Math.exp(-9 * dt));
        enemy.vy = Math.sin(enemy.animPhase * 1.4) * 24;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;

        if (localFloor !== null && enemy.y > localFloor - enemy.radius - 28) {
          enemy.y = localFloor - enemy.radius - 28;
        }
        break;
      }

      case 'sky_healer': {
        // Rare high-flying winged heart critter: cruises gently high up; killing it heals +1 life!
        const localFloor = this.levelData.getGroundYAt(enemy.x);
        if (localFloor !== null) enemy._lastGroundY = localFloor;
        const targetY = clamp(enemy._lastGroundY - 315, 76, 260);
        if (pulseFired) {
          enemy.squashX = 1.18;
          enemy.squashY = 0.86;
          enemy.vx = -135;
        } else {
          enemy.vx += (-85 - enemy.vx) * (1 - Math.exp(-6 * dt));
        }
        const wave = Math.sin(enemy.animPhase * 1.1) * 20;
        enemy.vy = (targetY + wave - enemy.y) * 5.5;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;
        break;
      }

      case 'hover_turret': {
        // Hovers on the right side of the screen firing rhythm projectiles AIMED AT MICHI / GROUND LEVEL!
        enemy._hoverAge = (enemy._hoverAge || 0) + dt;
        const camX = this._cameraX ?? 0;
        const retreating = enemy._hoverAge > 8.5;
        const desiredX = retreating ? camX + CONFIG.VIEWPORT_WIDTH + 220 : camX + CONFIG.VIEWPORT_WIDTH - 135;
        enemy.vx = (desiredX - enemy.x) * (retreating ? 3.5 : 5.5);

        const baseFloor = this.levelData.getGroundYAt(camX + CONFIG.VIEWPORT_WIDTH * 0.5) ?? CONFIG.BASE_GROUND_Y;
        const desiredY = clamp(baseFloor - 145 + Math.sin(enemy.animPhase * 0.9) * 48, 120, baseFloor - 85);
        enemy.vy = (desiredY - enemy.y) * 4.5;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;

        // Continuously compute aim vector toward Michi (biasing down to ground level when Michi is grounded!)
        const pRef = this._playerRef;
        const spawnX = enemy.x - enemy.radius - 6;
        const aimTargetX = pRef ? pRef.x : camX + 360;
        const aimTargetY = pRef
          ? pRef.y - (pRef.height || 62) * 0.45
          : baseFloor - 28;
        const rawAngle = Math.atan2(aimTargetY - enemy.y, Math.min(-80, aimTargetX - spawnX));
        enemy.aimShootAngle = rawAngle;

        if (!retreating && pulseFired) {
          enemy._shootParity = 1 - (enemy._shootParity || 0);
          if (enemy._shootParity === 1) {
            // Beat 1: Charge glowing plasma shot & lock aim telegraph!
            enemy.chargingShot = true;
            enemy.squashX = 1.24;
            enemy.squashY = 0.82;
          } else {
            // Beat 2: Fire rhythm orb directly toward Michi's altitude / ground position!
            enemy.chargingShot = false;
            enemy.squashX = 0.78;
            enemy.squashY = 1.26;
            const projSpeed = 570;
            this.projectiles.push({
              id: this._nextProjId++,
              x: spawnX,
              y: enemy.y,
              vx: Math.cos(rawAngle) * projSpeed,
              vy: Math.sin(rawAngle) * projSpeed,
              radius: 13,
              age: 0,
              dead: false
            });
            callbacks?.onEnemyShoot?.(enemy);
          }
        }
        break;
      }

      case 'chaos_pogo':
      default: {
        // Yellow Pogo: kisses the ground VERY briefly right ON the beat and immediately springs into the next 1-beat arc!
        const jumpH = clamp(122 * clamp(effInterval / 0.44, 0.66, 1.0), 80, 122);
        const beatT = clamp(effInterval * 0.985, 0.18, 1.50);
        const beatG = (8 * jumpH) / (beatT * beatT);
        const beatVy = -(4 * jumpH) / beatT;

        if (pulseFired) {
          const floorY = this.levelData.getGroundYAt(enemy.x);
          const nearFloor =
            enemy.grounded ||
            (floorY !== null && enemy.vy >= 0 && Math.abs((enemy.y + enemy.radius) - floorY) <= 48);
          if (nearFloor) {
            if (floorY !== null && !enemy.grounded) {
              enemy.y = floorY - enemy.radius;
            }
            enemy.vy = beatVy;
            enemy.vx = -(185 / Math.max(0.45, beatT)) * 0.72;
            enemy.squashX = 0.74;
            enemy.squashY = 1.32;
            enemy.grounded = false;
          }
        } else if (enemy.grounded) {
          // If it landed a hair before the beat, keep a tiny pogo-compression until the exact beat fires
          enemy.vx = -18;
          enemy.squashX = 1.24;
          enemy.squashY = 0.76;

          const curFloor = this.levelData.getGroundYAt(enemy.x);
          const aheadFloor = this.levelData.getGroundYAt(enemy.x - enemy.radius - 20);
          if (curFloor !== null && (aheadFloor === null || aheadFloor < curFloor - 14)) {
            enemy.vy = Math.min(beatVy, -540);
            enemy.vx = -260;
            enemy.grounded = false;
          }
        }

        const prevX = enemy.x;
        enemy.vy += beatG * dt;
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;
        this._resolveGroundWallSafety(enemy, prevX, prevY);
        this._resolveGroundAndPlatformLanding(enemy, prevY);
        break;
      }
    }
  }

  _resolveGroundWallSafety(enemy, prevX, prevY) {
    const segs = this.levelData?.groundSegments;
    if (!Array.isArray(segs)) return;
    const feetY = enemy.y + enemy.radius;
    for (let i = 0; i < segs.length; i++) {
      const seg = segs[i];
      if (!seg) continue;
      if (enemy.x - enemy.radius < seg.x2 && enemy.x + enemy.radius > seg.x1 && seg.y < feetY - 14) {
        if (feetY - seg.y <= 34) {
          enemy.y = seg.y - enemy.radius;
          if (enemy.vy > 0) enemy.vy = 0;
          enemy.grounded = true;
        } else if (prevX >= seg.x2) {
          enemy.x = seg.x2 + enemy.radius + 1;
          enemy.vy = Math.min(enemy.vy, -620);
          enemy.grounded = false;
        } else {
          enemy.x = seg.x1 - enemy.radius - 1;
        }
      }
    }
  }

  _updateBattedEnemy(enemy, dt, callbacks) {
    const prevX = enemy.x;
    const prevY = enemy.y;

    // Record comet trail (last ~8 points)
    enemy.trail.push({ x: prevX, y: prevY });
    if (enemy.trail.length > 8) {
      enemy.trail.shift();
    }

    // Light comet gravity & fast spin
    enemy.x += enemy.vx * dt;
    enemy.y += enemy.vy * dt;
    enemy.vy += 980 * dt;
    enemy.angle += enemy.spinSpeed * dt;

    const spring = 1 - Math.exp(-12 * dt);
    enemy.squashX += (1 - enemy.squashX) * spring;
    enemy.squashY += (1 - enemy.squashY) * spring;
    enemy.beatFlash = Math.max(0.3, enemy.beatFlash - dt * 2.4);

    // 0. Batted enemies die as soon as they leave the visible screen (or after a max lifetime),
    // so they can never hit off-screen/just-spawned enemies and create endless domino chains.
    enemy.battedTime = (enemy.battedTime || 0) + dt;
    const camX = this._cameraX ?? 0;
    const viewRight = camX + CONFIG.VIEWPORT_WIDTH;
    if (
      enemy.battedTime > CONFIG.BAT.BATTED_MAX_LIFETIME ||
      enemy.x - enemy.radius > viewRight + 30 ||
      enemy.x + enemy.radius < camX - 30 ||
      enemy.y < -500
    ) {
      enemy.state = 'dead';
      return;
    }

    // 1. Bounce off ground segments (up to 2 bounces, then mark dead)
    const groundY = this.levelData.getGroundYAt(enemy.x);
    if (groundY !== null && enemy.y + enemy.radius >= groundY && enemy.vy > 0) {
      if (enemy.bounceCount < 2) {
        enemy.y = groundY - enemy.radius;
        enemy.vy = -Math.abs(enemy.vy) * 0.78;
        enemy.bounceCount++;
        enemy.squashX = 1.32;
        enemy.squashY = 0.72;
        enemy.beatFlash = 1;
        callbacks?.onProjectileBounce?.(enemy);
      } else {
        enemy.state = 'dead';
        return;
      }
    }

    // 2. COLLISION against at most 1 active on-screen enemy: BOTH explode immediately (no chain reaction)
    for (let j = 0; j < this.enemies.length; j++) {
      const other = this.enemies[j];
      if (other === enemy || other.state !== 'active') continue;
      if (other.x - other.radius > viewRight) continue;
      const hitRadius = enemy.radius + other.radius + 10;
      const dSq = distSqPointToSegment(other.x, other.y, prevX, prevY, enemy.x, enemy.y);
      if (dSq < hitRadius * hitRadius) {
        other.state = 'dead';
        enemy.state = 'dead';
        callbacks?.onDominoKill?.(other, enemy);
        return;
      }
    }

    // 3. CRATE COLLISIONS against unbroken crate / crystal_crate obstacles
    const obstacles = this.levelData.obstacles;
    if (Array.isArray(obstacles)) {
      for (let k = 0; k < obstacles.length; k++) {
        const obs = obstacles[k];
        if ((obs.type !== 'crate' && obs.type !== 'crystal_crate') || obs.broken) continue;
        if (sweptCircleOverlapsAABB(prevX, prevY, enemy.x, enemy.y, enemy.radius + 4, obs)) {
          obs.broken = true;
          callbacks?.onCrateBreak?.(obs, enemy);
        }
      }
    }
  }
}
