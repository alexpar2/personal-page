// Step-by-step interactive action-gated Tutorial Controller for BEAT BONK!
// The tutorial stays in a calm, safe 60 BPM training dojo and only advances
// to the next lesson once the player actually performs each required move.

import { CONFIG } from '../config.js';

export class TutorialController {
  constructor() {
    this.reset();
  }

  reset() {
    this.stepIndex = 0;
    this.stepCleared = false;
    this.clearTimer = 0;
    this.hintText = '';
    this.hintTimer = 0;
    this._spawnCooldown = 0;
    this._nextObsId = 9000;
    this._nextEnemyId = 9000;

    // Action tracking flags
    this.leftTime = 0;
    this.rightTime = 0;
    this.didJump = false;
    this.didCrouch = false;
    this.swingCount = 0;
    this.onBeatHits = 0;
    this.pogoCount = 0;
    this.killedFlyer = false;
    this.didAirJump = false;
    this.offbeatLancerPerfects = 0;
    this.didSpinMiau = false;
    this.brokeCrystal = false;
    this.didWave = false;
    this.smashedPinata = false;
  }

  getTotalSteps() {
    return 10;
  }

  _clearArena(levelData, enemyManager) {
    if (levelData) {
      levelData.obstacles = [];
      levelData.platforms = [];
      levelData.sweepLasers = [];
      levelData.bonusTargets = [];
      if (levelData.pinata) {
        levelData.pinata.x = 99999; // Hide Piñata offscreen until step 10
        levelData.pinata.y = -999;
        levelData.pinata.smashed = false;
      }
    }
    if (enemyManager) {
      enemyManager.enemies = [];
      enemyManager.projectiles = [];
    }
  }

  _spawnEnemy(enemyManager, type, band, x, y) {
    if (!enemyManager) return null;
    const spawn = {
      id: this._nextEnemyId++,
      type,
      band,
      tempoMult: 1,
      spawnTime: 0,
      x,
      y
    };
    const enemy = enemyManager._createEnemyFromSpawn(spawn);
    enemyManager.enemies.push(enemy);
    return enemy;
  }

  _countActive(enemyManager, type = null) {
    if (!enemyManager || !Array.isArray(enemyManager.enemies)) return 0;
    let count = 0;
    for (let i = 0; i < enemyManager.enemies.length; i++) {
      const e = enemyManager.enemies[i];
      if (e && e.state === 'active' && (!type || e.type === type)) {
        count++;
      }
    }
    return count;
  }

  enterStep(index, { levelData, enemyManager, player } = {}) {
    this.stepIndex = Math.max(0, Math.min(this.getTotalSteps() - 1, index));
    this.stepCleared = false;
    this.clearTimer = 0;
    this.hintText = '';
    this.hintTimer = 0;
    this._spawnCooldown = 0.25;

    this._clearArena(levelData, enemyManager);
    const flatY = CONFIG.BASE_GROUND_Y;

    if (player) {
      player.lives = CONFIG.PLAYER.MAX_LIVES;
      if (this.stepIndex === 9) {
        // Place player on left side for the final staircase + Piñata climb
        player.x = Math.min(player.x, 340);
      }
    }

    // Set up static props for steps that need them
    if (this.stepIndex === 4) {
      // Step 5: Pogo practice crates
      this._placePogoCrates(levelData, flatY);
    } else if (this.stepIndex === 8) {
      // Step 9: Crystal Crate + Trampoline
      this._placeCrystalAndTrampoline(levelData, flatY);
    } else if (this.stepIndex === 9) {
      // Step 10: Final Piñata staircase!
      levelData.obstacles.push({
        id: this._nextObsId++,
        type: 'trampoline',
        x: 420,
        y: flatY - 22,
        w: 68,
        h: 22,
        broken: false,
        bounceAnim: 0
      });
      levelData.platforms.push(
        { id: 901, x: 520, y: flatY - 108, w: 175, h: 18 },
        { id: 902, x: 710, y: flatY - 202, w: 175, h: 18 },
        { id: 903, x: 900, y: flatY - 288, w: 170, h: 18 }
      );
      if (levelData.pinata) {
        levelData.pinata.x = 1130;
        levelData.pinata.y = flatY - 315;
        levelData.pinata.smashed = false;
      }
    }

    this._syncBanner(levelData);
  }

  _placePogoCrates(levelData, flatY) {
    if (!levelData) return;
    levelData.obstacles = [
      {
        id: this._nextObsId++,
        type: 'crate',
        x: 560,
        y: flatY - 54,
        w: 54,
        h: 54,
        broken: false
      },
      {
        id: this._nextObsId++,
        type: 'crate',
        x: 720,
        y: flatY - 54,
        w: 54,
        h: 54,
        broken: false
      }
    ];
  }

  _placeCrystalAndTrampoline(levelData, flatY) {
    if (!levelData) return;
    levelData.obstacles = [
      {
        id: this._nextObsId++,
        type: 'crystal_crate',
        x: 580,
        y: flatY - 54,
        w: 54,
        h: 54,
        broken: false
      },
      {
        id: this._nextObsId++,
        type: 'trampoline',
        x: 710,
        y: flatY - 22,
        w: 68,
        h: 22,
        broken: false,
        bounceAnim: 0
      }
    ];
  }

  skipStep(ctx) {
    if (this.stepIndex >= this.getTotalSteps() - 1) return;
    this.enterStep(this.stepIndex + 1, ctx);
    ctx?.sound?.playUiSwitch?.(1);
  }

  setHint(text, duration = 2.4) {
    this.hintText = text;
    this.hintTimer = duration;
  }

  // --- Event Hooks from Gameplay ---

  onJump() {
    if (this.stepIndex === 1) this.didJump = true;
  }

  onAirJump() {
    if (this.stepIndex === 5) this.didAirJump = true;
  }

  onSwing() {
    if (this.stepIndex === 2) this.swingCount += 1;
  }

  onSpecialSwing() {
    if (this.stepIndex === 7) this.didSpinMiau = true;
  }

  onWaveSwing() {
    if (this.stepIndex === 8) this.didWave = true;
  }

  onMegaWave() {
    if (this.stepIndex === 7) this.didSpinMiau = true;
    if (this.stepIndex === 8) this.didWave = true;
  }

  onPogo() {
    if (this.stepIndex === 4) this.pogoCount += 1;
  }

  onCrystalBreak() {
    if (this.stepIndex === 8) this.brokeCrystal = true;
  }

  onEnemyHit(enemy, info = {}) {
    if (this.stepIndex === 3) {
      if (info.isOnBeat) {
        this.onBeatHits += 1;
      } else {
        this.setHint('¡Casi! Ese golpe fue fuera de ritmo. Espera al pulso amarillo de la retícula inferior.');
      }
    } else if (this.stepIndex === 5) {
      if (enemy?.type === 'snare_drone' || enemy?.isFlying) {
        this.killedFlyer = true;
      }
    } else if (this.stepIndex === 6) {
      if (enemy?.type === 'offbeat_lancer') {
        if (info.isOnBeat) {
          this.offbeatLancerPerfects += 1;
        } else {
          this.setHint('¡Casi! La nave VIOLETA se golpea en el MEDIO BEAT (justo entre dos pulsos).');
        }
      }
    }
  }

  onPinataSmashed() {
    this.smashedPinata = true;
  }

  // --- Step Definitions & Completion Check ---

  _getStepMeta() {
    switch (this.stepIndex) {
      case 0:
        return {
          title: 'PASO 1/10 · MOVERSE (A / D)',
          body: 'Usa A / ← para ir a la izquierda y D / → para ir a la derecha.',
          checks: [
            { label: 'Izquierda (A)', done: this.leftTime >= 0.22 },
            { label: 'Derecha (D)', done: this.rightTime >= 0.22 }
          ],
          done: this.leftTime >= 0.22 && this.rightTime >= 0.22
        };
      case 1:
        return {
          title: 'PASO 2/10 · SALTAR Y AGACHARSE',
          body: 'Pulsa ESPACIO para SALTAR y mantén S (o ↓) en el suelo para AGACHARTE.',
          checks: [
            { label: 'Saltar (ESPACIO)', done: this.didJump },
            { label: 'Agacharse (S)', done: this.didCrouch }
          ],
          done: this.didJump && this.didCrouch
        };
      case 2:
        return {
          title: 'PASO 3/10 · BATEO INMEDIATO',
          body: 'Pulsa CLICK (o tu tecla de ataque) para batear al instante. ¡Apunta con el ratón o WASD!',
          checks: [
            { label: `Bateos (${Math.min(2, this.swingCount)}/2)`, done: this.swingCount >= 2 }
          ],
          done: this.swingCount >= 2
        };
      case 3:
        return {
          title: 'PASO 4/10 · RITMO POR TURNOS (ON-BEAT)',
          body: 'Los enemigos se mueven en el MEDIO BEAT y descansan en el BEAT. ¡Golpéalos EN EL BEAT para lanzarlos!',
          checks: [
            { label: `Golpes ON-BEAT (${Math.min(2, this.onBeatHits)}/2)`, done: this.onBeatHits >= 2 }
          ],
          done: this.onBeatHits >= 2
        };
      case 4:
        return {
          title: 'PASO 5/10 · REBOTE POGO (HACIA ABAJO)',
          body: 'Salta encima de una caja y BATEA HACIA ABAJO para rebotar (Paloma, Rana y Giro Miau hacen Pogo en cualquier dirección).',
          checks: [
            { label: 'Rebote POGO', done: this.pogoCount >= 1 }
          ],
          done: this.pogoCount >= 1
        };
      case 5:
        return {
          title: 'PASO 6/10 · VOLADORES Y ALITAS DE ÁNGEL',
          body: 'Golpea al rombo VOLADOR cian para ganar ALITAS y pulsa ESPACIO en el aire para un DOBLE SALTO.',
          checks: [
            { label: 'Golpear volador', done: this.killedFlyer },
            { label: 'Doble salto aéreo', done: this.didAirJump }
          ],
          done: this.killedFlyer && this.didAirJump
        };
      case 6:
        return {
          title: 'PASO 7/10 · NAVE ALTERNATIVA (CONTRATIEMPO)',
          body: 'La nave VIOLETA embiste EN EL BEAT. ¡Batea en el MEDIO BEAT (entre pulsos) para hacerle HOMERUN!',
          checks: [
            { label: 'Homerun a Contratiempo', done: this.offbeatLancerPerfects >= 1 }
          ],
          done: this.offbeatLancerPerfects >= 1
        };
      case 7:
        return {
          title: 'PASO 8/10 · GIRO MIAU 360° (MANTENER)',
          body: 'MANTÉN PULSADO CLICK: bateas al instante y cargas el anillo. ¡Suéltalo al 100% para el GIRO MIAU 360°!',
          checks: [
            { label: 'Ejecutar Giro Miau', done: this.didSpinMiau }
          ],
          done: this.didSpinMiau
        };
      case 8:
        return {
          title: 'PASO 9/10 · CAJA CRISTAL (ONDA) Y TRAMPOLÍN',
          body: 'Rompe la CAJA CRISTAL y batea para lanzar una ONDA (¡o salta en el TRAMPOLÍN + ataca = MEGA ONDA 360°!).',
          checks: [
            { label: 'Romper Caja Cristal', done: this.brokeCrystal },
            { label: 'Lanzar Onda / Mega Onda', done: this.didWave }
          ],
          done: this.brokeCrystal && this.didWave
        };
      case 9:
      default:
        return {
          title: 'PASO 10/10 · ¡REVIENTA LA PIÑATA FINAL!',
          body: 'Usa el trampolín o las plataformas de la derecha y BATEA LA PIÑATA GIGANTE para graduarte.',
          checks: [
            { label: 'Reventar la Piñata', done: this.smashedPinata }
          ],
          done: this.smashedPinata
        };
    }
  }

  _syncBanner(levelData) {
    if (!levelData) return;
    const meta = this._getStepMeta();
    levelData.tutorialState = {
      stepIndex: this.stepIndex,
      totalSteps: this.getTotalSteps(),
      title: meta.title,
      body: meta.body,
      hint: this.hintTimer > 0 ? this.hintText : meta.body,
      checks: meta.checks,
      stepCleared: this.stepCleared
    };
  }

  update(dt, songTime, { input, player, enemyManager, levelData, sound, vfx } = {}) {
    if (!levelData || !player) return;

    // Keep player safe inside the training dojo (never die from scroll wall or damage)
    if (player.x < 110) {
      player.x = 110;
      if (player.vx < 0) player.vx = 0;
    }
    if (player.lives < CONFIG.PLAYER.MAX_LIVES) {
      player.lives = CONFIG.PLAYER.MAX_LIVES;
    }
    player.scrollDanger = 0;

    if (this.hintTimer > 0) {
      this.hintTimer = Math.max(0, this.hintTimer - dt);
    }

    // Track continuous movement / crouch inputs for Steps 1 & 2
    if (!this.stepCleared) {
      if (this.stepIndex === 0) {
        if (input?.left && !input?.right) this.leftTime += dt;
        if (input?.right && !input?.left) this.rightTime += dt;
      } else if (this.stepIndex === 1) {
        if (player.crouching) this.didCrouch = true;
      }

      // Dynamic replenishment of practice targets so player is NEVER stuck!
      const flatY = CONFIG.BASE_GROUND_Y;
      this._spawnCooldown = Math.max(0, this._spawnCooldown - dt);

      if (this.stepIndex === 3 && this._spawnCooldown <= 0) {
        // Step 4: Keep 1 kick_stomper coming for ON-BEAT practice
        if (this._countActive(enemyManager, 'kick_stomper') === 0) {
          this._spawnEnemy(enemyManager, 'kick_stomper', 'kick', 1120, flatY - 27);
          this._spawnCooldown = 1.0;
        }
      } else if (this.stepIndex === 4) {
        // Step 5: Respawn crates if all broken before landing a Pogo
        const unbroken = (levelData.obstacles || []).some((o) => !o.broken && o.type === 'crate');
        if (!unbroken && this._spawnCooldown <= 0) {
          this._placePogoCrates(levelData, flatY);
          this.setHint('¡Salta encima de la caja y BATEA HACIA ABAJO en el aire para rebotar (POGO)!');
          this._spawnCooldown = 0.8;
        }
      } else if (this.stepIndex === 5 && this._spawnCooldown <= 0) {
        // Step 6: Keep a cyan flying drone around until flyer killed + air jump done
        if (!this.killedFlyer && this._countActive(enemyManager, 'snare_drone') === 0) {
          this._spawnEnemy(enemyManager, 'snare_drone', 'snare', 1140, flatY - 155);
          this._spawnCooldown = 1.0;
        } else if (this.killedFlyer && !this.didAirJump && player.airJumps <= 0 && this._countActive(enemyManager, 'snare_drone') === 0) {
          this._spawnEnemy(enemyManager, 'snare_drone', 'snare', 1140, flatY - 155);
          this._spawnCooldown = 1.0;
        }
      } else if (this.stepIndex === 6 && this._spawnCooldown <= 0) {
        // Step 7: Keep 1 violet offbeat_lancer coming until hit on contratiempo
        if (this._countActive(enemyManager, 'offbeat_lancer') === 0) {
          this._spawnEnemy(enemyManager, 'offbeat_lancer', 'snare', 1150, flatY - 38);
          this._spawnCooldown = 1.2;
        }
      } else if (this.stepIndex === 7 && this._spawnCooldown <= 0) {
        // Step 8: Keep 1-2 targets around while practicing Giro Miau
        if (this._countActive(enemyManager) === 0) {
          this._spawnEnemy(enemyManager, 'kick_stomper', 'kick', 1080, flatY - 27);
          this._spawnCooldown = 1.6;
        }
      } else if (this.stepIndex === 8) {
        // Step 9: Respawn crystal crate if broken & wave spent without registering
        const hasCrystal = (levelData.obstacles || []).some((o) => !o.broken && o.type === 'crystal_crate');
        if (!hasCrystal && !player.waveCharge && !this.didWave && this._spawnCooldown <= 0) {
          this._placeCrystalAndTrampoline(levelData, flatY);
          this._spawnCooldown = 1.0;
        }
        if (this._countActive(enemyManager) === 0 && this._spawnCooldown <= 0) {
          this._spawnEnemy(enemyManager, 'kick_stomper', 'kick', 1120, flatY - 27);
          this._spawnCooldown = 2.2;
        }
      }

      // Check step completion (Step 10 ends via Piñata victory flow)
      const meta = this._getStepMeta();
      if (meta.done && this.stepIndex < this.getTotalSteps() - 1) {
        this.stepCleared = true;
        this.clearTimer = 1.15;
        sound?.playTutorialStepDone?.();
        vfx?.spawnCallout?.(player.x, player.y - 96, '✓ ¡BIEN HECHO!', '#39ff14', 1.35);
      }
    } else {
      this.clearTimer -= dt;
      if (this.clearTimer <= 0) {
        this.enterStep(this.stepIndex + 1, { levelData, enemyManager, player });
      }
    }

    this._syncBanner(levelData);
  }
}
