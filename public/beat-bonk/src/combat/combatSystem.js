import { CONFIG } from '../config.js';

function aabbOverlap(a, b) {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

function aabbCircleOverlap(box, cx, cy, r) {
  const closestX = Math.max(box.x, Math.min(cx, box.x + box.w));
  const closestY = Math.max(box.y, Math.min(cy, box.y + box.h));
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy <= r * r;
}

export class CombatSystem {
  constructor() {
    this.reset();
  }

  reset() {
    this.hitstopTimer = 0;
    this.slowMoTimer = 0;
    this.slowMoScale = 1;

    this.combo = 0;
    this.maxCombo = 0;
    this.comboTimer = 0;
    this.feverLevel = 0; // 0 = normal, 1 = Fever (>=10), 2 = Overdrive (>=25)

    this.score = 0;
    this.enemiesKilled = 0;
    this.dominoKills = 0;
    this.perfectBeats = 0;
    this.onBeatStreak = 0;
    this.onBeatAirStreak = 0;
    this.cratesBroken = 0;
    this.pogosLanded = 0;
    this.pinataSmashed = false;
    this.waves = [];
    this._lastPogoSwingId = -1;
  }

  _canTriggerPogo(player, hitbox) {
    if (!player || player.grounded || !hitbox) return false;
    // Giro Miau (360° spin) always triggers Pogo in any direction
    if (hitbox.isSpecial) return true;
    // Paloma Urbana & Rana DJ retain omni-directional Pogo
    const charBonus = player.getCharacterBonus?.() || {};
    if (charBonus.omniPogo) return true;
    // Standard characters: Pogo only when swinging downward
    if (hitbox.dir === 'down_air' || hitbox.dir === 'down_crouch') return true;
    if (typeof hitbox.angle === 'number' && Number.isFinite(hitbox.angle) && Math.sin(hitbox.angle) > 0.45) {
      return true;
    }
    return false;
  }

  spawnDirectionalWave(x, y, angle = 0) {
    const speed = 1040;
    this.waves.push({
      type: 'directional',
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      angle,
      radius: 66,
      age: 0,
      life: 1.2
    });
  }

  spawnRadialMegaWave(x, y) {
    this.waves.push({
      type: 'radial',
      x,
      y,
      radius: 65,
      maxRadius: 1480,
      expandSpeed: 2450,
      age: 0,
      life: 0.62
    });
  }

  updateWaves(dt, { player, enemyManager, levelData, soundEngine, vfx, callbacks = {} } = {}) {
    if (!this.waves || this.waves.length === 0 || dt <= 0) return;

    const enemies = this._getEnemies(enemyManager);
    const obstacles = levelData?.obstacles;
    const bonusTargets = levelData?.bonusTargets;
    const enemyProjs = enemyManager?.projectiles;
    const pinata = levelData?.pinata;

    let write = 0;
    for (let i = 0; i < this.waves.length; i++) {
      const w = this.waves[i];
      w.age += dt;
      if (w.age >= w.life) continue;

      if (w.type === 'directional') {
        w.x += w.vx * dt;
        w.y += w.vy * dt;
      } else {
        w.radius = Math.min(w.maxRadius, w.radius + w.expandSpeed * dt);
      }

      const hitsPoint = (px, py, extraR = 0) => {
        const d = Math.hypot(px - w.x, py - w.y);
        return d <= w.radius + extraR;
      };

      // 1. Destroy active enemies in wave path (NO hitstop so movement stays silky smooth!)
      const waveBonus = player?.getCharacterBonus?.() || {};
      const waveHealAmt = waveBonus.healAmount || 1;
      for (let j = 0; j < enemies.length; j++) {
        const e = enemies[j];
        if (!e || e.state !== 'active') continue;
        if (hitsPoint(e.x, e.y, (e.radius ?? 24) + 10)) {
          e.state = 'dead';
          this.enemiesKilled += 1;
          this._advanceCombo(e.x, e.y - 60, soundEngine, vfx);
          this.score += Math.round(CONFIG.SCORE.ENEMY_KILL * this.getMultiplier());
          if (e.isFlying || waveBonus.allEnemiesGrantAirJump) player?.grantAirJump?.();
          if (e.healsLife && player) {
            if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
              player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + waveHealAmt);
            } else {
              this.score += 600;
            }
          }
          this._spawnHitBurst(vfx, e.x, e.y, '#00f0ff', true, 'right');
          soundEngine?.playDominoKill?.(1);
        }
      }

      // 2. Break crates, crystal crates & floor spikes in wave path
      if (Array.isArray(obstacles)) {
        for (let k = 0; k < obstacles.length; k++) {
          const obs = obstacles[k];
          if (!obs || obs.broken) continue;
          if (obs.type !== 'crate' && obs.type !== 'crystal_crate' && obs.type !== 'low_barrier') continue;
          const ox = obs.x + obs.w * 0.5;
          const oy = obs.y + obs.h * 0.5;
          if (hitsPoint(ox, oy, Math.max(obs.w, obs.h) * 0.5)) {
            obs.broken = true;
            obs._scoredBreak = true;
            this.cratesBroken += 1;
            this.score += Math.round(CONFIG.SCORE.CRATE_BREAK * this.getMultiplier());
            vfx?.spawnCrateBurst?.(ox, oy);
            soundEngine?.playCrateBreak?.();
          }
        }
      }

      // 3. Vaporize hostile enemy projectiles
      if (Array.isArray(enemyProjs)) {
        for (let k = 0; k < enemyProjs.length; k++) {
          const proj = enemyProjs[k];
          if (!proj || proj.dead || proj.deflected) continue;
          if (hitsPoint(proj.x, proj.y, proj.radius + 8)) {
            proj.dead = true;
            this._spawnHitBurst(vfx, proj.x, proj.y, '#00f0ff', false, 'right');
          }
        }
      }

      // 4. Collect high-altitude Golden Bonus Targets hit by wave!
      if (Array.isArray(bonusTargets)) {
        for (let k = 0; k < bonusTargets.length; k++) {
          const bt = bonusTargets[k];
          if (!bt || bt.collected) continue;
          if (hitsPoint(bt.x, bt.y, (bt.radius ?? 34) + 14)) {
            bt.collected = true;
            const pts = Math.round(CONFIG.SCORE.BONUS_TARGET * this.getMultiplier());
            this.score += pts;
            if (player && player.lives < CONFIG.PLAYER.MAX_LIVES) {
              player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + waveHealAmt);
            }
            soundEngine?.playBonusTarget?.();
            this._spawnHitBurst(vfx, bt.x, bt.y, '#ffd60a', true, 'up');
            vfx?.spawnCallout?.(bt.x, bt.y - 40, `★ ¡PREMIO! +${pts} ★`, '#ffd60a', 1.3);
          }
        }
      }

      // 5. Smash Final Piñata if wave hits it!
      if (pinata && !pinata.smashed && hitsPoint(pinata.x, pinata.y, (pinata.radius ?? 58) + 12)) {
        this.smashPinata(pinata, player, soundEngine, vfx, callbacks);
      }

      this.waves[write++] = w;
    }
    this.waves.length = write;
  }

  stepTime(rawDt) {
    const dt = Math.max(0, Number.isFinite(rawDt) ? rawDt : 0);

    if (this.hitstopTimer > 0) {
      this.hitstopTimer = Math.max(0, this.hitstopTimer - dt);
      return { physicsDt: 0, inHitstop: true };
    }

    let physicsDt = dt;
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      physicsDt = dt * this.slowMoScale;
      if (this.slowMoTimer <= 0) {
        this.slowMoScale = 1;
      }
    } else {
      this.slowMoScale = 1;
    }

    if (physicsDt > 0 && (this.combo > 0 || this.comboTimer > 0)) {
      this.comboTimer -= physicsDt;
      if (this.comboTimer <= 0) {
        this.comboTimer = 0;
        this.combo = 0;
        this.feverLevel = 0;
      }
    }

    return { physicsDt, inHitstop: false };
  }

  getMultiplier() {
    return 1 + Math.min(3.0, Math.floor(this.combo / 5) * 0.5);
  }

  _getEnemies(enemyManager) {
    if (!enemyManager) return [];
    if (Array.isArray(enemyManager.enemies)) return enemyManager.enemies;
    if (typeof enemyManager.getEnemies === 'function') return enemyManager.getEnemies();
    if (typeof enemyManager.getActiveEnemies === 'function') return enemyManager.getActiveEnemies();
    if (Array.isArray(enemyManager)) return enemyManager;
    return [];
  }

  _advanceCombo(calloutX, calloutY, soundEngine, vfx) {
    this.combo += 1;
    this.comboTimer = CONFIG.COMBO.WINDOW_SEC;
    if (this.combo > this.maxCombo) {
      this.maxCombo = this.combo;
    }

    let newLevel = 0;
    if (this.combo >= CONFIG.COMBO.OVERDRIVE_THRESHOLD) {
      newLevel = 2;
    } else if (this.combo >= CONFIG.COMBO.FEVER_THRESHOLD) {
      newLevel = 1;
    }

    if (newLevel > this.feverLevel) {
      this.feverLevel = newLevel;
      soundEngine?.playFeverActivate?.(newLevel);
      vfx?.spawnCallout?.(
        calloutX,
        calloutY,
        newLevel === 2 ? '⚡ OVERDRIVE! ⚡' : '🔥 FEVER! 🔥',
        '#00f0ff',
        1.45
      );
      vfx?.addImpactFlash?.(newLevel === 2 ? '#00f0ff' : '#ff2a85', 0.35);
    } else {
      this.feverLevel = newLevel;
    }
  }

  _spawnHitBurst(vfx, x, y, color, isPerfect, dir = 'right') {
    if (!vfx) return;
    if (typeof vfx.spawnHitBurst === 'function') {
      vfx.spawnHitBurst(x, y, {
        color,
        isPerfect,
        dir,
        feverLevel: this.feverLevel
      });
    } else if (typeof vfx.spawnImpactBurst === 'function') {
      vfx.spawnImpactBurst(x, y, color, isPerfect);
    } else if (typeof vfx.spawnBatImpact === 'function') {
      vfx.spawnBatImpact(x, y, color, isPerfect);
    } else if (typeof vfx.spawnBurst === 'function') {
      vfx.spawnBurst(x, y, color, isPerfect ? 26 : 16);
    }
  }

  _computeLaunchVelocity(dir, speed) {
    switch (dir) {
      case 'left':
        return { vx: -speed * 0.97, vy: -speed * 0.24 };
      case 'up':
        return { vx: speed * 0.52, vy: -speed * 0.85 };
      case 'down_crouch':
        return { vx: speed * 0.86, vy: -speed * 0.51 };
      case 'down_air':
        return { vx: speed * 0.74, vy: speed * 0.67 };
      case 'right':
      default:
        return { vx: speed * 0.97, vy: -speed * 0.24 };
    }
  }

  smashPinata(pinata, player, soundEngine, vfx, callbacks = {}) {
    if (!pinata || pinata.smashed || this.pinataSmashed) {
      return false;
    }

    pinata.smashed = true;
    this.pinataSmashed = true;
    this.score += CONFIG.SCORE.PINATA_SMASH;
    this.hitstopTimer = CONFIG.BAT.HITSTOP_PINATA;
    this.slowMoTimer = 1.15;
    this.slowMoScale = 0.22;

    if (player) {
      if (player.swingVisualTimer <= 0) {
        player.swingId += 1;
        player.swingDir = 'right';
        player.swingVisualTimer = CONFIG.BAT.VISUAL_TIME;
      }
      player.enterVictory();
    }

    soundEngine?.playPinataSmash?.();
    vfx?.spawnPinataExplosion?.(pinata.x, pinata.y);
    vfx?.addImpactFlash?.('#ffd60a', 0.65);
    vfx?.addShake?.(22, 0.55, 0, -1);
    vfx?.spawnCallout?.(
      pinata.x,
      pinata.y - 70,
      '🎉 ¡HOMERUN FINAL! 🎉',
      '#ffd60a',
      1.7
    );
    callbacks?.onPinataSmashed?.();
    return true;
  }

  handleDominoKill(victim, source, soundEngine, vfx, player = null) {
    const vx = victim?.x ?? source?.x ?? 0;
    const vy = victim?.y ?? source?.y ?? 0;

    this.enemiesKilled += 1;
    this.dominoKills += 1;
    this._advanceCombo(vx, vy - 74, soundEngine, vfx);

    const isTurretKill = Boolean(victim?.isHoverShooter || victim?.type === 'hover_turret');
    const bonusPts = isTurretKill ? 400 : 0;
    const pts = Math.round((CONFIG.SCORE.DOMINO_KILL + bonusPts) * this.getMultiplier());
    this.score += pts;

    const domBonus = player?.getCharacterBonus?.() || {};
    if ((victim?.isFlying || domBonus.allEnemiesGrantAirJump) && player) {
      player.grantAirJump?.();
    }

    if (victim?.healsLife && player) {
      const healAmt = domBonus.healAmount || 1;
      if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
        player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + healAmt);
      } else {
        this.score += 600;
      }
    }

    // Intentionally NO hitstop on enemy-vs-enemy collision so player movement is never interrupted
    soundEngine?.playDominoKill?.(isTurretKill ? 2 : 1);

    if (vfx) {
      const mx = source ? (vx + source.x) * 0.5 : vx;
      const my = source ? (vy + source.y) * 0.5 : vy;
      if (typeof vfx.spawnDominoBurst === 'function') {
        vfx.spawnDominoBurst(mx, my, isTurretKill ? 2 : 1);
      } else {
        this._spawnHitBurst(vfx, mx, my, '#39ff14', true, 'right');
      }
      vfx.addShake?.(isTurretKill ? 12 : 8, 0.14, 1, -0.2);
      vfx.spawnCallout?.(
        mx,
        my - 38,
        isTurretKill ? '🎯 ¡TIRO AL BLANCO! +400' : '¡DOBLE BOOM!',
        isTurretKill ? '#ffe600' : '#39ff14',
        isTurretKill ? 1.35 : 1.2
      );
    }

    return pts;
  }

  handleProjectileCrateBreak(crate, source, soundEngine, vfx, player = null) {
    if (!crate || crate._scoredBreak) return 0;
    crate._scoredBreak = true;
    crate.broken = true;

    this.cratesBroken += 1;
    this.comboTimer = Math.max(this.comboTimer, 1.15);

    const isCrystal = crate.type === 'crystal_crate';
    const pts = Math.round(CONFIG.SCORE.CRATE_BREAK * (isCrystal ? 2 : 1) * this.getMultiplier());
    this.score += pts;

    const cx = crate.x + (crate.w || 48) * 0.5;
    const cy = crate.y + (crate.h || 48) * 0.5;

    if (isCrystal) {
      player?.grantWaveCharge?.();
      soundEngine?.playCrystalBreak?.();
      this._spawnHitBurst(vfx, cx, cy, '#00f0ff', true, 'up');
      vfx?.spawnCallout?.(cx, cy - 36, '🌊 ¡ONDA LISTA! 🌊', '#00f0ff', 1.25);
    } else {
      soundEngine?.playCrateBreak?.();
      vfx?.spawnCrateBurst?.(cx, cy);
    }
    vfx?.addShake?.(8, 0.12, 1, 0);
    return pts;
  }

  resolveFrame({
    songTime = 0,
    player,
    enemyManager,
    levelData,
    soundEngine,
    vfx,
    callbacks = {}
  } = {}) {
    if (!player) return;

    const enemies = this._getEnemies(enemyManager);
    const obstacles = levelData?.obstacles;
    const hitbox = player.getBatHitbox();

    // 1. Bat Hitbox vs Enemies, Crates & Giant Piñata
    if (hitbox) {
      // 1a. Active enemies
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!enemy || enemy.state !== 'active') continue;
        if (enemy.hitBySwingId === hitbox.swingId) continue;

        const enemyRadius = enemy.radius ?? enemy.r ?? 24;
        const hitEnemy = hitbox.isSpecial
          ? Math.hypot(enemy.x - hitbox.cx, enemy.y - hitbox.cy) <= (hitbox.radius || 152) + enemyRadius + 10
          : aabbCircleOverlap(hitbox, enemy.x, enemy.y, enemyRadius + 10);
        if (!hitEnemy) {
          continue;
        }

        enemy.hitBySwingId = hitbox.swingId;

        const charBonus = player.getCharacterBonus?.() || {};
        const beatCheck =
          soundEngine && typeof soundEngine.checkBeatAccuracy === 'function'
            ? soundEngine.checkBeatAccuracy(songTime, enemyManager?.normalBeatEvents, charBonus.onBeatWindowMult || 1)
            : { isOnBeat: false };
        const isOnBeat = Boolean(beatCheck && beatCheck.isOnBeat);

        const speed = CONFIG.BAT.LAUNCH_SPEED_PERFECT;
        let vx = 0;
        let vy = 0;
        if (isOnBeat) {
          if (hitbox.isSpecial) {
            const radAngle = Math.atan2(enemy.y - hitbox.cy, enemy.x - hitbox.cx);
            vx = Math.cos(radAngle) * speed;
            vy = Math.sin(radAngle) * speed - 140;
          } else if (typeof hitbox.angle === 'number' && Number.isFinite(hitbox.angle)) {
            vx = Math.cos(hitbox.angle) * speed;
            vy = Math.sin(hitbox.angle) * speed;
          } else {
            const vec = this._computeLaunchVelocity(hitbox.dir, speed);
            vx = vec.vx;
            vy = vec.vy;
          }
        }

        const isFlyingEnemy =
          Boolean(enemy.isFlying) ||
          enemy.type === 'snare_drone' ||
          enemy.type === 'glitch_gremlin' ||
          enemy.type === 'sky_healer' ||
          enemy.type === 'hover_turret';

        const grantsAirJump = isFlyingEnemy || Boolean(charBonus.allEnemiesGrantAirJump);
        if (grantsAirJump) {
          player.grantAirJump?.();
        }

        // Rare High-Flying Healer Enemy heals +1 life (+2 for Robot Bot-Beat!) or +600 pts if full!
        let healedLife = 0;
        if (enemy.healsLife || enemy.type === 'sky_healer') {
          const healAmt = charBonus.healAmount || 1;
          if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
            const prevLives = player.lives;
            player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + healAmt);
            healedLife = Math.max(1, player.lives - prevLives);
          } else {
            this.score += 600;
          }
          soundEngine?.playBonusTarget?.();
        }

        // Pogo only on downward swings (except Paloma Urbana, Rana DJ & Giro Miau which pogo in all directions!)
        const triggersPogo = this._canTriggerPogo(player, hitbox);
        if (triggersPogo) {
          player.triggerPogo();
          if (this._lastPogoSwingId !== hitbox.swingId) {
            this._lastPogoSwingId = hitbox.swingId;
            this.pogosLanded += 1;
            soundEngine?.playPogo?.();
            callbacks?.onPogo?.();
          }
        }

        // NEW CORE RHYTHM RULE:
        // - ON-BEAT hit: launches enemy flying across the screen as a blazing projectile!
        // - OFF-BEAT hit: enemy simply dies on the spot without flying!
        if (isOnBeat) {
          enemyManager?.launchEnemy?.(enemy, vx, vy, {
            isPerfect: true,
            chainDepth: 0
          });
        } else {
          enemy.state = 'dead';
        }

        this.enemiesKilled += 1;
        let streakHealed = 0;
        let streakBonusPts = 0;
        let streakAllAir = false;
        if (isOnBeat) {
          this.perfectBeats += 1;
          this.onBeatStreak += 1;
          if (!player.grounded) {
            this.onBeatAirStreak += 1;
          }
          const healTarget = CONFIG.COMBO.ON_BEAT_HEAL_STREAK || 5;
          if (this.onBeatStreak >= healTarget) {
            streakAllAir = this.onBeatAirStreak >= healTarget;
            this.onBeatStreak = 0;
            this.onBeatAirStreak = 0;
            // Robot recovers only 1 life from the 5-hit streak; Frog & Pigeon recover 2 if ALL 5 hits were airborne!
            const streakHealAmt = streakAllAir && charBonus.airStreakDoubleHeal ? 2 : 1;
            if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
              const prevLives = player.lives;
              player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + streakHealAmt);
              streakHealed = Math.max(1, player.lives - prevLives);
            } else {
              streakBonusPts = streakHealAmt > 1 ? 700 : 400;
              this.score += streakBonusPts;
            }
            soundEngine?.playBonusTarget?.();
          }
        } else {
          this.onBeatStreak = 0;
          this.onBeatAirStreak = 0;
        }
        this._advanceCombo(player.x, player.y - 110, soundEngine, vfx);

        const basePoints =
          CONFIG.SCORE.ENEMY_KILL +
          (isOnBeat ? CONFIG.SCORE.PERFECT_BEAT_BONUS : 0) +
          (triggersPogo ? CONFIG.SCORE.POGO_BONUS : 0);
        const awarded = Math.round(basePoints * this.getMultiplier());
        this.score += awarded;

        const targetHitstop = isOnBeat
          ? CONFIG.BAT.HITSTOP_PERFECT
          : 0.028;
        this.hitstopTimer = Math.max(this.hitstopTimer, targetHitstop);

        soundEngine?.playBatHit?.({
          combo: this.combo,
          isOnBeat,
          feverLevel: this.feverLevel,
          dir: hitbox.dir
        });

        const burstColor = isOnBeat
          ? '#ffe600'
          : this.feverLevel === 2
            ? CONFIG.COLORS.BAT_OVERDRIVE
            : this.feverLevel === 1
              ? CONFIG.COLORS.BAT_FEVER
              : CONFIG.COLORS.BAT_CORE;
        this._spawnHitBurst(vfx, enemy.x, enemy.y, burstColor, isOnBeat, hitbox.dir);

        if (isOnBeat) {
          const mag = Math.hypot(vx, vy) || 1;
          vfx?.addShake?.(14, 0.20, vx / mag, vy / mag);
          vfx?.addImpactFlash?.('#ffe600', 0.26);
        } else {
          vfx?.addShake?.(5.5, 0.09, 1, 0);
        }

        let calloutText = isOnBeat ? 'PERFECT BEAT! ★' : 'BONK!';
        let calloutColor = isOnBeat ? '#ffe600' : '#ffd166';
        let calloutScale = isOnBeat ? 1.24 : 0.96;

        if (healedLife) {
          calloutText = healedLife > 1 ? `💖 ¡+${healedLife} VIDAS! 💖` : '💖 ¡+1 VIDA! 💖';
          calloutColor = '#ff7eb6';
          calloutScale = 1.35;
        } else if (streakHealed) {
          calloutText =
            streakHealed > 1
              ? (streakAllAir ? `💖 ¡5x AÉREO! +${streakHealed} VIDAS 💖` : `💖 ¡5x ON-BEAT! +${streakHealed} VIDAS 💖`)
              : '💖 ¡5x ON-BEAT! +1 VIDA 💖';
          calloutColor = '#ff7eb6';
          calloutScale = 1.38;
        } else if (streakBonusPts) {
          calloutText = `★ ¡5x ON-BEAT! +${streakBonusPts} ★`;
          calloutColor = '#ffe600';
          calloutScale = 1.32;
        } else if (isOnBeat && grantsAirJump) {
          calloutText = 'PERFECT + SALTO! ★';
          calloutColor = '#00f0ff';
          calloutScale = 1.28;
        } else if (isOnBeat) {
          calloutText = 'HOMERUN! ★';
          calloutColor = '#ffe600';
          calloutScale = 1.24;
        } else if (grantsAirJump) {
          calloutText = '+1 SALTO AÉREO!';
          calloutColor = '#00f0ff';
          calloutScale = 1.15;
        } else if (triggersPogo) {
          calloutText = 'POGO!';
          calloutColor = '#00f0ff';
          calloutScale = 1.12;
        }

        vfx?.spawnCallout?.(
          enemy.x,
          enemy.y - 36,
          calloutText,
          calloutColor,
          calloutScale
        );
        callbacks?.onEnemyHit?.(enemy, {
          isOnBeat,
          awarded,
          combo: this.combo,
          dir: hitbox.dir,
          triggersPogo,
          isSpecial: Boolean(hitbox.isSpecial),
          streakHealed
        });
      }

      // 1b. Unbroken crate, crystal_crate & BATTABLE floor spikes (low_barrier)!
      if (Array.isArray(obstacles)) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || obs.broken) continue;
          if (obs.type !== 'crate' && obs.type !== 'crystal_crate' && obs.type !== 'low_barrier') continue;
          if (!aabbOverlap(hitbox, obs)) continue;

          obs.broken = true;
          obs._scoredBreak = true;

          if (obs.type === 'low_barrier') {
            // Batting floor spikes launches them as spiky projectiles that knock out enemies!
            const cx = obs.x + obs.w * 0.5;
            const cy = obs.y + obs.h * 0.5;
            const speed = CONFIG.BAT.LAUNCH_SPEED;
            let svx = speed * 0.96;
            let svy = -speed * 0.22;
            if (typeof hitbox.angle === 'number' && Number.isFinite(hitbox.angle) && !hitbox.isSpecial) {
              svx = Math.cos(hitbox.angle) * speed;
              svy = Math.sin(hitbox.angle) * speed;
            }
            enemyManager?.spawnBattedHazardProjectile?.(cx, cy, svx, svy, { isPerfect: false });
            if (this._canTriggerPogo(player, hitbox)) {
              player.triggerPogo();
              if (this._lastPogoSwingId !== hitbox.swingId) {
                this._lastPogoSwingId = hitbox.swingId;
                this.pogosLanded += 1;
                soundEngine?.playPogo?.();
                callbacks?.onPogo?.();
              }
            }
            this.score += Math.round(80 * this.getMultiplier());
            this.comboTimer = Math.max(this.comboTimer, 1.25);
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.04);
            soundEngine?.playBatHit?.({ combo: Math.max(1, this.combo), isOnBeat: false, feverLevel: this.feverLevel, dir: hitbox.dir });
            this._spawnHitBurst(vfx, cx, cy, '#ff1e56', false, hitbox.dir);
            vfx?.addShake?.(10, 0.14, 1, -0.2);
            vfx?.spawnCallout?.(cx, cy - 34, '💥 ¡PINCHO LANZADO!', '#ff1e56', 1.15);
            continue;
          }

          this.cratesBroken += 1;
          this.comboTimer = Math.max(this.comboTimer, 1.15);

          const isCrystal = obs.type === 'crystal_crate';
          this.score += Math.round(CONFIG.SCORE.CRATE_BREAK * (isCrystal ? 2 : 1) * this.getMultiplier());

          if (this._canTriggerPogo(player, hitbox)) {
            player.triggerPogo();
            if (this._lastPogoSwingId !== hitbox.swingId) {
              this._lastPogoSwingId = hitbox.swingId;
              this.pogosLanded += 1;
              soundEngine?.playPogo?.();
              callbacks?.onPogo?.();
            }
          }

          this.hitstopTimer = Math.max(this.hitstopTimer, isCrystal ? 0.045 : 0.026);
          const cx = obs.x + obs.w / 2;
          const cy = obs.y + obs.h / 2;
          if (isCrystal) {
            player.grantWaveCharge?.();
            soundEngine?.playCrystalBreak?.();
            this._spawnHitBurst(vfx, cx, cy, '#00f0ff', true, 'up');
            vfx?.addImpactFlash?.('#00f0ff', 0.28);
            vfx?.spawnCallout?.(cx, cy - 36, '🌊 ¡ONDA LISTA! 🌊', '#00f0ff', 1.25);
            callbacks?.onCrystalBreak?.(obs);
          } else {
            soundEngine?.playCrateBreak?.();
            vfx?.spawnCrateBurst?.(cx, cy);
          }
          vfx?.addShake?.(isCrystal ? 10 : 7, 0.14, 1, 0);
        }
      }

      // 1b-2. Bat DEFLECTS Hover Shooter plasma orbs straight back to kill it!
      const enemyProjs = enemyManager?.projectiles;
      if (Array.isArray(enemyProjs)) {
        for (let i = 0; i < enemyProjs.length; i++) {
          const proj = enemyProjs[i];
          if (!proj || proj.dead || proj.deflected) continue;
          const hitP = hitbox.isSpecial
            ? Math.hypot(proj.x - hitbox.cx, proj.y - hitbox.cy) <= (hitbox.radius || 152) + proj.radius + 10
            : aabbCircleOverlap(hitbox, proj.x, proj.y, proj.radius + 14);
          if (hitP) {
            proj.deflected = true;
            proj.age = 0;
            const deflectSpeed = 1480;
            // Aim straight back toward the nearest active hover_turret (or along swing angle if none)
            let targetTurret = null;
            let bestDist = Infinity;
            for (let k = 0; k < enemies.length; k++) {
              const e = enemies[k];
              if (e && e.state === 'active' && (e.isHoverShooter || e.type === 'hover_turret')) {
                const d = Math.hypot(e.x - proj.x, e.y - proj.y);
                if (d < bestDist) {
                  bestDist = d;
                  targetTurret = e;
                }
              }
            }
            if (targetTurret) {
              const a = Math.atan2(targetTurret.y - proj.y, targetTurret.x - proj.x);
              proj.vx = Math.cos(a) * deflectSpeed;
              proj.vy = Math.sin(a) * deflectSpeed;
            } else if (typeof hitbox.angle === 'number' && Number.isFinite(hitbox.angle)) {
              proj.vx = Math.cos(hitbox.angle) * deflectSpeed;
              proj.vy = Math.sin(hitbox.angle) * deflectSpeed;
            } else {
              proj.vx = deflectSpeed;
              proj.vy = -120;
            }
            if (this._canTriggerPogo(player, hitbox)) {
              player.triggerPogo();
              if (this._lastPogoSwingId !== hitbox.swingId) {
                this._lastPogoSwingId = hitbox.swingId;
                this.pogosLanded += 1;
                soundEngine?.playPogo?.();
                callbacks?.onPogo?.();
              }
            }
            this.score += Math.round(75 * this.getMultiplier());
            this.hitstopTimer = Math.max(this.hitstopTimer, 0.036);
            soundEngine?.playBatHit?.({ combo: Math.max(1, this.combo), isOnBeat: true, feverLevel: this.feverLevel, dir: hitbox.dir });
            this._spawnHitBurst(vfx, proj.x, proj.y, '#00f0ff', true, hitbox.dir);
            vfx?.spawnCallout?.(proj.x, proj.y - 30, '⚡ ¡DEVUELTO!', '#00f0ff', 1.2);
          }
        }
      }

      // 1c. High-Altitude Golden Bonus Targets (1-2 per level — huge reward for aerials/pogos!)
      const bonusTargets = levelData?.bonusTargets;
      if (Array.isArray(bonusTargets)) {
        for (let i = 0; i < bonusTargets.length; i++) {
          const bt = bonusTargets[i];
          if (!bt || bt.collected) continue;
          const btR = bt.radius ?? 34;
          if (!aabbCircleOverlap(hitbox, bt.x, bt.y, btR + 20)) continue;

          bt.collected = true;
          this.bonusTargetsHit = (this.bonusTargetsHit || 0) + 1;

          // Grant +3 combo boost & generous golden points + heal 1 life if damaged!
          this._advanceCombo(bt.x, bt.y - 64, soundEngine, vfx);
          this._advanceCombo(bt.x, bt.y - 64, soundEngine, vfx);
          this._advanceCombo(bt.x, bt.y - 64, soundEngine, vfx);

          let healed = 0;
          const btHealAmt = (player.getCharacterBonus?.()?.healAmount) || 1;
          if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
            const prevLives = player.lives;
            player.lives = Math.min(CONFIG.PLAYER.MAX_LIVES, player.lives + btHealAmt);
            healed = Math.max(1, player.lives - prevLives);
          }

          const baseBonus =
            CONFIG.SCORE.BONUS_TARGET + (healed ? 0 : CONFIG.SCORE.BONUS_TARGET_FULL_HP_EXTRA);
          const pts = Math.round(baseBonus * this.getMultiplier());
          this.score += pts;
          this.hitstopTimer = Math.max(this.hitstopTimer, 0.065);

          if (this._canTriggerPogo(player, hitbox)) {
            player.triggerPogo();
            if (this._lastPogoSwingId !== hitbox.swingId) {
              this._lastPogoSwingId = hitbox.swingId;
              this.pogosLanded += 1;
              soundEngine?.playPogo?.();
              callbacks?.onPogo?.();
            }
          }

          if (typeof soundEngine?.playBonusTarget === 'function') {
            soundEngine.playBonusTarget();
          } else {
            soundEngine?.playFeverActivate?.(2);
          }

          this._spawnHitBurst(vfx, bt.x, bt.y, '#ffd60a', true, hitbox.dir);
          vfx?.addImpactFlash?.('#ffd60a', 0.35);
          vfx?.addShake?.(15, 0.24, 0, -1);
          vfx?.spawnCallout?.(
            bt.x,
            bt.y - 42,
            healed ? `★ ¡PREMIO! +${pts} +${healed}♥ ★` : `★ ¡PREMIO DORADO! +${pts} ★`,
            '#ffd60a',
            1.38
          );
        }
      }

      // 1d. Giant Piñata bat swing smash
      const pinata = levelData?.pinata;
      if (pinata && !pinata.smashed) {
        const pinataRadius = pinata.radius ?? 58;
        if (aabbCircleOverlap(hitbox, pinata.x, pinata.y, pinataRadius + 18)) {
          this.smashPinata(pinata, player, soundEngine, vfx, callbacks);
        }
      }
    }

    // Final Piñata is NO LONGER auto-smashed! Player must leap across the void and actually BAT it!

    // 1e. Full-Width Horizontal Sweep Lasers audio triggers (2-beat charge -> fire on 3rd beat!)
    const sweepLasers = levelData?.sweepLasers;
    if (Array.isArray(sweepLasers)) {
      for (let i = 0; i < sweepLasers.length; i++) {
        const laser = sweepLasers[i];
        if (!laser) continue;
        if (songTime >= laser.warnBeatTime && !laser.warn1Played) {
          laser.warn1Played = true;
          soundEngine?.playLaserCharge?.(1);
        }
        if (songTime >= laser.beat2Time && !laser.warn2Played) {
          laser.warn2Played = true;
          soundEngine?.playLaserCharge?.(2);
        }
        if (songTime >= laser.fireTime && !laser.firedSoundPlayed) {
          laser.firedSoundPlayed = true;
          soundEngine?.playLaserFire?.();
          vfx?.addShake?.(13, 0.24, 0, 1);
          vfx?.addImpactFlash?.('#ff1e56', 0.22);
        }
      }
    }

    // 2. Enemy, Obstacle & Sweep Laser Damage vs Player
    if (!player.dead && !player.victory && player.invulnTimer <= 0) {
      const rawHurtbox = player.getHurtbox();
      const hurtbox = {
        x: rawHurtbox.x + 5,
        y: rawHurtbox.y + 5,
        w: Math.max(4, rawHurtbox.w - 10),
        h: Math.max(4, rawHurtbox.h - 10)
      };

      let hitHazard = false;
      let hazardX = player.x;

      // Active enemies vs player hurtbox
      for (let i = 0; i < enemies.length; i++) {
        const enemy = enemies[i];
        if (!enemy || enemy.state !== 'active') continue;
        if (hitbox && enemy.hitBySwingId === hitbox.swingId) continue;

        const enemyRadius = Math.max(8, (enemy.radius ?? enemy.r ?? 22) - 2);
        if (aabbCircleOverlap(hurtbox, enemy.x, enemy.y, enemyRadius)) {
          hitHazard = true;
          hazardX = enemy.x;
          break;
        }
      }

      // Unbroken low_barrier & high_gate obstacles vs player hurtbox
      if (!hitHazard && Array.isArray(obstacles)) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || obs.broken) continue;
          if (obs.type !== 'low_barrier' && obs.type !== 'high_gate') continue;

          if (aabbOverlap(hurtbox, obs)) {
            hitHazard = true;
            hazardX = obs.x + obs.w * 0.5;
            break;
          }
        }
      }

      // Enemy plasma projectiles (from hover_turret) vs player hurtbox (ignore deflected!)
      const activeProjs = enemyManager?.projectiles;
      if (!hitHazard && Array.isArray(activeProjs)) {
        for (let i = 0; i < activeProjs.length; i++) {
          const proj = activeProjs[i];
          if (!proj || proj.dead || proj.deflected) continue;
          if (aabbCircleOverlap(hurtbox, proj.x, proj.y, Math.max(6, (proj.radius || 12) - 2))) {
            proj.dead = true;
            hitHazard = true;
            hazardX = proj.x;
            break;
          }
        }
      }

      // Active Full-Width Sweep Lasers vs player hurtbox (~1-frame instant lethal pulse on beat 3!)
      if (!hitHazard && Array.isArray(sweepLasers)) {
        for (let i = 0; i < sweepLasers.length; i++) {
          const laser = sweepLasers[i];
          if (!laser) continue;
          const lethalEnd = laser.hitboxEndTime ?? (laser.fireTime + 0.032);
          if (songTime >= laser.fireTime && songTime <= lethalEnd) {
            const top = laser.bandY + 6;
            const bot = laser.bandY + laser.bandH - 6;
            if (hurtbox.y + hurtbox.h > top && hurtbox.y < bot) {
              hitHazard = true;
              hazardX = player.x;
              break;
            }
          }
        }
      }

      if (hitHazard && player.takeDamage(hazardX, 'hazard')) {
        this.combo = 0;
        this.comboTimer = 0;
        this.feverLevel = 0;
        this.onBeatStreak = 0;
        this.onBeatAirStreak = 0;
        this.hitstopTimer = 0.06;
        soundEngine?.playHurt?.(player.lives);
        vfx?.addImpactFlash?.('#ff1e56', 0.75);
        vfx?.addShake?.(16, 0.28, -1, 0);
        vfx?.spawnCallout?.(
          player.x,
          player.y - 80,
          '¡AUCH! -1 ♥',
          '#ff1e56',
          1.25
        );
        callbacks?.onPlayerHurt?.(player.lives);
      }
    }
  }

  calculateFinalSummary(player, totalSpawnedEnemies = 1) {
    const livesRemaining = Math.max(0, player?.lives ?? 0);
    const livesLost = Math.max(0, player?.livesLost ?? 0);
    const denom = Math.max(1, totalSpawnedEnemies || 1);
    const killRatePct = Math.min(100, Math.round((this.enemiesKilled / denom) * 100));

    const combatScore = this.score;
    const comboBonus = this.maxCombo * 120;
    const livesBonus = livesRemaining * CONFIG.SCORE.LIFE_REMAINING_BONUS;
    const noDamageBonus =
      livesLost === 0 && livesRemaining > 0 && !player?.dead
        ? CONFIG.SCORE.NO_DAMAGE_CLEAR_BONUS
        : 0;
    const totalScore = combatScore + comboBonus + livesBonus + noDamageBonus;

    let rank = 'C';
    if (player?.dead) {
      rank = killRatePct >= 60 || this.maxCombo >= 15 ? 'B' : 'C';
    } else if (livesLost === 0 && (killRatePct >= 80 || this.maxCombo >= 25)) {
      rank = 'S+';
    } else if (
      (livesLost === 0 && killRatePct >= 55) ||
      (livesLost <= 1 && (killRatePct >= 75 || this.maxCombo >= 20))
    ) {
      rank = 'S';
    } else if (livesLost <= 2 && (killRatePct >= 55 || this.maxCombo >= 12)) {
      rank = 'A';
    } else if (killRatePct >= 35 || livesRemaining >= 2) {
      rank = 'B';
    }

    return {
      enemiesKilled: this.enemiesKilled,
      dominoKills: this.dominoKills,
      perfectBeats: this.perfectBeats,
      cratesBroken: this.cratesBroken,
      pogosLanded: this.pogosLanded,
      maxCombo: this.maxCombo,
      livesRemaining,
      livesLost,
      combatScore,
      comboBonus,
      livesBonus,
      noDamageBonus,
      totalScore,
      killRatePct,
      rank
    };
  }
}
