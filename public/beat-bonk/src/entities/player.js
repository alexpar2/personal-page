import { CONFIG } from '../config.js';

const SCARF_POINTS = 10;
const FOOT_HALF_WIDTH = 21;
const STEP_UP_MAX_PX = 16;
const LEDGE_SNAP_MAX_PX = 24;
const DROP_THROUGH_DURATION = 0.18;

export class Player {
  /**
   * Coordinate convention:
   * - this.x = horizontal center in world coordinates
   * - this.y = bottom / feet Y in world coordinates (e.g. 580 on BASE_GROUND_Y)
   */
  constructor(startX = 280, startY = CONFIG.BASE_GROUND_Y) {
    this.character = 'michi';
    this.reset(startX, startY);
  }

  setCharacter(charId) {
    this.character = charId || 'michi';
  }

  getCharacterBonus() {
    const list = CONFIG.CHARACTERS || [];
    return list.find((c) => c.id === this.character) || list[0] || {
      id: 'michi',
      specialRadiusMult: 1,
      chargeRateMult: 1,
      moveSpeedMult: 1,
      jumpVelocityMult: 1,
      pogoVelocityMult: 1,
      onBeatWindowMult: 1,
      healAmount: 1,
      allEnemiesGrantAirJump: false
    };
  }

  getSpecialRadius() {
    const bonus = this.getCharacterBonus();
    return Math.round((CONFIG.BAT.SPECIAL_RADIUS || 152) * (bonus.specialRadiusMult || 1));
  }

  reset(startX = 280, startY = CONFIG.BASE_GROUND_Y) {
    this.x = startX;
    this.y = startY;
    this.vx = 0;
    this.vy = 0;

    this.width = CONFIG.PLAYER.WIDTH;
    this.height = CONFIG.PLAYER.STANDING_HEIGHT;

    // Grounding & posture
    this.grounded = true;
    this.onOneWayPlatform = false;
    this.standingPlatform = null;
    this.crouching = false;
    this.facing = 1; // 1 = right, -1 = left

    // Jump & platforming feel timers
    this.coyoteTimer = CONFIG.PLAYER.COYOTE_TIME;
    this.jumpBufferTimer = 0;
    this.jumpCutApplied = false;
    this.isPlayerJump = false;
    this.isPogoBounce = false;
    this.dropThroughTimer = 0;
    this.airJumps = 0;
    this.airJumpFlashTimer = 0;
    this.wingFlapTimer = 0;

    // Bat combat state (supports 360° Mouse Aim or 4-way WASD Aim + Crystal Special Spin-Flip!)
    this.aimMode = 'mouse';
    this.aimDir = 'right';
    this.aimAngle = 0;
    this.swingDir = 'right';
    this.swingAngle = 0;
    this.swingId = 0;
    this.swingIsSpecial = false;
    this.specialCharge = false;
    this.waveCharge = false;
    this.trampolineSpecialReady = false;
    this.spinFlipTimer = 0;
    this.isCharging = false;
    this.chargeTimer = 0;
    this.chargeProgress = 0;
    this.chargeReady = false;
    this.batCooldownTimer = 0;
    this.swingActiveTimer = 0;
    this.swingVisualTimer = 0;
    this.pogoFlashTimer = 0;

    // Health, hazards & finale state
    this.lives = CONFIG.PLAYER.MAX_LIVES;
    this.livesLost = 0;
    this.invulnTimer = 0;
    this.hurtTimer = 0;
    this.dead = false;
    this.deathReason = null;
    this.victory = false;
    this.victoryTimer = 0;
    this.scrollDanger = 0;

    // Renderer animation & game-feel state
    this.animTime = 0;
    this.runCycle = 0;
    this.squashX = 1;
    this.squashY = 1;
    this.scarfTrail = [];
    this._resetScarfTrail();
  }

  _resetScarfTrail() {
    this.scarfTrail.length = 0;
    const shoulderX = this.x - this.facing * 8;
    const shoulderY = this.y - this.height * 0.72;
    for (let i = 0; i < SCARF_POINTS; i++) {
      this.scarfTrail.push({
        x: shoulderX - i * 5 * this.facing,
        y: shoulderY + i * 0.6
      });
    }
  }

  _updateScarfTrail(dt) {
    const shoulderX = this.x - this.facing * 8;
    const shoulderY = this.y - this.height * 0.72;

    if (this.scarfTrail.length === 0) {
      this._resetScarfTrail();
      return;
    }

    // Drift existing trail points slightly with neon breeze + rhythm flutter
    for (let i = 0; i < this.scarfTrail.length; i++) {
      const pt = this.scarfTrail[i];
      pt.x -= 90 * dt;
      pt.y += Math.sin(this.animTime * 13 + i * 0.75) * 34 * dt;
    }

    // Insert fresh shoulder anchor at index 0 and constrain segment spacing
    this.scarfTrail.unshift({ x: shoulderX, y: shoulderY });
    if (this.scarfTrail.length > SCARF_POINTS) {
      this.scarfTrail.length = SCARF_POINTS;
    }

    const maxSegDist = 9;
    for (let i = 1; i < this.scarfTrail.length; i++) {
      const prev = this.scarfTrail[i - 1];
      const curr = this.scarfTrail[i];
      const dx = curr.x - prev.x;
      const dy = curr.y - prev.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxSegDist && dist > 0.0001) {
        const scale = maxSegDist / dist;
        curr.x = prev.x + dx * scale;
        curr.y = prev.y + dy * scale;
      }
    }
  }

  getHurtbox() {
    return {
      x: this.x - this.width / 2,
      y: this.y - this.height,
      w: this.width,
      h: this.height,
      cx: this.x,
      cy: this.y - this.height / 2
    };
  }

  getAimDir(input = {}) {
    if (input.up) {
      return 'up';
    }
    if (input.down && !this.grounded) {
      return 'down_air';
    }
    if ((input.down || this.crouching) && this.grounded) {
      return 'down_crouch';
    }
    if (input.left && !input.right) {
      return 'left';
    }
    return 'right';
  }

  getBatHitbox() {
    if (this.swingActiveTimer <= 0) {
      return null;
    }

    const progress = 1 - Math.max(0, Math.min(1, this.swingActiveTimer / CONFIG.BAT.ACTIVE_TIME));
    const cx = this.x;
    const top = this.y - this.height;
    const bodyMidY = this.y - this.height * 0.5;

    // Special 360° Circular Spin-Flip Attack ("Giro Miau") from Crystal Crate / Charge!
    if (this.swingIsSpecial) {
      const r = this.getSpecialRadius();
      return {
        isSpecial: true,
        x: cx - r,
        y: bodyMidY - r,
        w: r * 2,
        h: r * 2,
        cx,
        cy: bodyMidY,
        radius: r,
        dir: 'spin',
        angle: this.swingAngle,
        swingId: this.swingId,
        progress
      };
    }

    // 360° Mouse Aim OR 8-Direction Keyboard Aim Hitbox oriented along exact aim angle!
    if (typeof this.swingAngle === 'number' && Number.isFinite(this.swingAngle)) {
      const reach = 64;
      const boxW = 112;
      const boxH = 108;
      const hcx = cx + Math.cos(this.swingAngle) * reach;
      const hcy = bodyMidY + Math.sin(this.swingAngle) * reach;
      return {
        isSpecial: false,
        x: hcx - boxW * 0.5,
        y: hcy - boxH * 0.5,
        w: boxW,
        h: boxH,
        cx: hcx,
        cy: hcy,
        dir: this.swingDir,
        angle: this.swingAngle,
        swingId: this.swingId,
        progress
      };
    }

    let x = 0;
    let y = 0;
    let w = 0;
    let h = 0;

    switch (this.swingDir) {
      case 'left': {
        x = cx - CONFIG.BAT.REACH_X;
        w = CONFIG.BAT.REACH_X + 10;
        h = 96;
        y = bodyMidY - h * 0.5;
        break;
      }
      case 'up': {
        w = 124;
        x = cx - w * 0.5;
        y = top - CONFIG.BAT.REACH_Y;
        h = CONFIG.BAT.REACH_Y + 24;
        break;
      }
      case 'down_air': {
        w = 116;
        x = cx - w * 0.5;
        y = this.y - 26;
        h = 26 + 88;
        break;
      }
      case 'down_crouch': {
        x = cx - 8;
        w = CONFIG.BAT.REACH_X + 16;
        y = this.y - 68;
        h = 68 + 14;
        break;
      }
      case 'right':
      default: {
        x = cx - 10;
        w = CONFIG.BAT.REACH_X + 10;
        h = 96;
        y = bodyMidY - h * 0.5;
        break;
      }
    }

    return {
      isSpecial: false,
      x,
      y,
      w,
      h,
      cx: x + w * 0.5,
      cy: y + h * 0.5,
      dir: this.swingDir,
      angle: null,
      swingId: this.swingId,
      progress
    };
  }

  triggerPogo() {
    const bonus = this.getCharacterBonus();
    this.vy = CONFIG.PLAYER.POGO_VELOCITY * (bonus.pogoVelocityMult || 1);
    this.isPogoBounce = true;
    this.isPlayerJump = false;
    this.jumpCutApplied = false;
    this.grounded = false;
    this.onOneWayPlatform = false;
    this.standingPlatform = null;
    this.coyoteTimer = 0;
    this.squashX = 0.76;
    this.squashY = 1.3;
    this.pogoFlashTimer = 0.22;
  }

  grantAirJump() {
    const groundCap = this.getCharacterBonus()?.groundAirJumpCap || 1;
    if (this.grounded) {
      // While grounded, bank up to groundCap air-jumps (1 normally, 2 for Paloma Urbana!)
      if (this.airJumps < groundCap) {
        this.airJumps += 1;
        this.airJumpFlashTimer = 0.35;
      }
      return;
    }
    // Unlimited stacking while airborne!
    this.airJumps += 1;
    this.airJumpFlashTimer = 0.35;
  }

  grantWaveCharge() {
    this.waveCharge = true;
  }

  grantSpecialCharge() {
    this.waveCharge = true;
  }

  takeDamage(sourceX, reason = 'enemy') {
    if (this.invulnTimer > 0 || this.dead || this.victory) {
      return false;
    }

    this.lives = Math.max(0, this.lives - 1);
    this.livesLost += 1;
    this.invulnTimer = CONFIG.PLAYER.INVULN_TIME;
    this.hurtTimer = 0.28;

    // Snappy safe forward/upward knockback so hits never cheaply shove player into left scroll wall
    this.vy = -420;
    this.vx = 220;
    this.grounded = false;
    this.onOneWayPlatform = false;
    this.standingPlatform = null;
    this.isPogoBounce = false;
    this.isPlayerJump = false;
    this.squashX = 1.26;
    this.squashY = 0.78;

    if (this.lives <= 0) {
      this.lives = 0;
      this.dead = true;
      this.deathReason = reason;
    }

    return true;
  }

  enterVictory() {
    if (this.victory) return;
    this.victory = true;
    this.victoryTimer = 0;
    this.invulnTimer = 99;
    this.hurtTimer = 0;
    this.scrollDanger = 0;
    this.crouching = false;
    this.height = CONFIG.PLAYER.STANDING_HEIGHT;
    this.squashX = 0.8;
    this.squashY = 1.26;
    if (this.grounded) {
      this.vy = -440;
      this.grounded = false;
      this.onOneWayPlatform = false;
    }
  }

  _isUnderHighGate(levelData) {
    const obstacles = levelData?.obstacles;
    if (!Array.isArray(obstacles)) return false;

    const standTop = this.y - CONFIG.PLAYER.STANDING_HEIGHT;
    const standBottom = this.y;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (!obs || obs.broken || obs.type !== 'high_gate') continue;
      if (this.x > obs.x - 18 && this.x < obs.x + obs.w + 18) {
        if (standTop < obs.y + obs.h && standBottom > obs.y) {
          return true;
        }
      }
    }
    return false;
  }

  _executeJump(levelData, callbacks) {
    const bonus = this.getCharacterBonus();
    this.vy = CONFIG.PLAYER.JUMP_VELOCITY * (bonus.jumpVelocityMult || 1);
    this.grounded = false;
    this.onOneWayPlatform = false;
    this.standingPlatform = null;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;
    this.jumpCutApplied = false;
    this.isPlayerJump = true;
    this.isPogoBounce = false;

    if (this.crouching && !this._isUnderHighGate(levelData)) {
      this.crouching = false;
      this.height = CONFIG.PLAYER.STANDING_HEIGHT;
    }

    this.squashX = 0.78;
    this.squashY = 1.28;
    callbacks?.onJump?.();
  }

  _resolveHorizontal(stepDt, levelData, cameraX) {
    const prevX = this.x;
    let nextX = prevX + this.vx * stepDt;
    const halfW = this.width * 0.5;

    // 1. Block against steep elevated ground walls (> STEP_UP_MAX_PX higher than current feet)
    //    with forgiving corner ledge-snap + unconditional side push-out so player can NEVER clip through!
    const groundSegments = levelData?.groundSegments;
    if (Array.isArray(groundSegments)) {
      for (let i = 0; i < groundSegments.length; i++) {
        const seg = groundSegments[i];
        if (!seg) continue;
        if (seg.y < this.y - STEP_UP_MAX_PX) {
          if (nextX + halfW > seg.x1 && nextX - halfW < seg.x2) {
            const depthBelowTop = this.y - seg.y;
            if (depthBelowTop <= LEDGE_SNAP_MAX_PX && this.vy >= -80) {
              // Forgiving corner-mantle onto the platform top instead of clipping the edge
              this.y = seg.y;
              if (this.vy > 0) this.vy = 0;
              this.grounded = true;
              continue;
            }
            const segMid = (seg.x1 + seg.x2) * 0.5;
            if (prevX <= segMid) {
              nextX = Math.min(nextX, seg.x1 - halfW);
              if (this.vx > 0) this.vx = 0;
            } else {
              nextX = Math.max(nextX, seg.x2 + halfW);
              if (this.vx < 0) this.vx = 0;
            }
          }
        }
      }
    } else if (typeof levelData?.getGroundYAt === 'function' && this.vx !== 0) {
      const leadX = this.vx > 0 ? nextX + halfW : nextX - halfW;
      const nextGroundY = levelData.getGroundYAt(leadX);
      if (nextGroundY !== null && nextGroundY !== undefined && nextGroundY < this.y - STEP_UP_MAX_PX) {
        nextX = prevX;
        this.vx = 0;
      }
    }

    // 2. Solid unbroken crate sides
    const obstacles = levelData?.obstacles;
    if (Array.isArray(obstacles)) {
      const bodyTop = this.y - this.height;
      const bodyBottom = this.y;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (!obs || obs.broken || (obs.type !== 'crate' && obs.type !== 'crystal_crate')) continue;

        // Vertical overlap excluding standing on crate top or <=10px lip step-up
        if (bodyBottom > obs.y + 10 && bodyTop < obs.y + obs.h - 2) {
          if (nextX + halfW > obs.x && nextX - halfW < obs.x + obs.w) {
            if (prevX <= obs.x) {
              nextX = Math.min(nextX, obs.x - halfW);
              if (this.vx > 0) this.vx = 0;
            } else if (prevX >= obs.x + obs.w) {
              nextX = Math.max(nextX, obs.x + obs.w + halfW);
              if (this.vx < 0) this.vx = 0;
            }
          }
        }
      }
    }

    // 3. Clamp right camera boundary so player never runs off screen right
    if (Number.isFinite(cameraX)) {
      const maxRightX = cameraX + CONFIG.VIEWPORT_WIDTH - 48;
      if (nextX > maxRightX) {
        nextX = maxRightX;
        if (this.vx > 0) this.vx = 0;
      }
    }

    this.x = nextX;
  }

  _resolveVertical(stepDt, levelData, callbacks) {
    const prevY = this.y;
    const wasGrounded = this.grounded;
    const halfW = this.width * 0.5;

    this.vy = Math.min(CONFIG.PLAYER.MAX_FALL_SPEED, this.vy + CONFIG.PLAYER.GRAVITY * stepDt);
    let nextY = prevY + this.vy * stepDt;

    // Ceiling bump against solid unbroken crates when moving upward
    const obstacles = levelData?.obstacles;
    if (this.vy < 0 && Array.isArray(obstacles)) {
      const prevTop = prevY - this.height;
      const nextTop = nextY - this.height;
      for (let i = 0; i < obstacles.length; i++) {
        const obs = obstacles[i];
        if (!obs || obs.broken || (obs.type !== 'crate' && obs.type !== 'crystal_crate')) continue;
        if (this.x + halfW - 3 > obs.x && this.x - halfW + 3 < obs.x + obs.w) {
          const crateBottom = obs.y + obs.h;
          if (prevTop >= crateBottom - 6 && nextTop < crateBottom) {
            nextY = crateBottom + this.height;
            this.vy = 0;
            break;
          }
        }
      }
    }

    // Floor, platform & crate-top landing when falling or grounded
    if (this.vy >= 0) {
      let bestY = Infinity;
      let bestOneWay = false;
      let bestPlat = null;

      const considerSurface = (surfaceY, isOneWay, platRef = null) => {
        if (
          surfaceY < bestY ||
          (surfaceY === bestY && bestOneWay && !isOneWay)
        ) {
          bestY = surfaceY;
          bestOneWay = isOneWay;
          bestPlat = platRef;
        }
      };

      // (A) Ground segments (with smooth <= 14px step-up / step-snap)
      const groundSegments = levelData?.groundSegments;
      if (Array.isArray(groundSegments)) {
        for (let i = 0; i < groundSegments.length; i++) {
          const seg = groundSegments[i];
          if (!seg) continue;
          if (this.x + FOOT_HALF_WIDTH > seg.x1 && this.x - FOOT_HALF_WIDTH < seg.x2) {
            const canStepSnap =
              wasGrounded &&
              !this.onOneWayPlatform &&
              Math.abs(seg.y - prevY) <= STEP_UP_MAX_PX;
            if ((prevY <= seg.y + STEP_UP_MAX_PX && nextY >= seg.y) || canStepSnap) {
              considerSurface(seg.y, false, null);
            }
          }
        }
      } else if (typeof levelData?.getGroundYAt === 'function') {
        const probeXs = [this.x, this.x - FOOT_HALF_WIDTH, this.x + FOOT_HALF_WIDTH];
        for (let i = 0; i < probeXs.length; i++) {
          const gy = levelData.getGroundYAt(probeXs[i]);
          if (gy !== null && gy !== undefined) {
            if (prevY <= gy + STEP_UP_MAX_PX && nextY >= gy) {
              considerSurface(gy, false, null);
            }
          }
        }
      } else if (!levelData) {
        if (prevY <= CONFIG.BASE_GROUND_Y + STEP_UP_MAX_PX && nextY >= CONFIG.BASE_GROUND_Y) {
          considerSurface(CONFIG.BASE_GROUND_Y, false, null);
        }
      }

      // (B) One-way jump-through platforms
      const platforms = levelData?.platforms;
      if (this.dropThroughTimer <= 0 && Array.isArray(platforms)) {
        for (let i = 0; i < platforms.length; i++) {
          const plat = platforms[i];
          if (!plat) continue;
          if (this.x + FOOT_HALF_WIDTH > plat.x && this.x - FOOT_HALF_WIDTH < plat.x + plat.w) {
            if (prevY <= plat.y + 10 && nextY >= plat.y) {
              considerSurface(plat.y, true, plat);
            }
          }
        }
      }

      // (C) Solid unbroken crate tops
      if (Array.isArray(obstacles)) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || obs.broken || (obs.type !== 'crate' && obs.type !== 'crystal_crate')) continue;
          if (this.x + halfW - 3 > obs.x && this.x - halfW + 3 < obs.x + obs.w) {
            if (prevY <= obs.y + 12 && nextY >= obs.y) {
              considerSurface(obs.y, false, null);
            }
          }
        }
      }

      // (D) Ground Trampolines — launch Michi high into the air!
      if (Array.isArray(obstacles)) {
        for (let i = 0; i < obstacles.length; i++) {
          const obs = obstacles[i];
          if (!obs || obs.broken || obs.type !== 'trampoline') continue;
          if (this.x + halfW - 4 > obs.x && this.x - halfW + 4 < obs.x + obs.w) {
            if (prevY <= obs.y + obs.h + 8 && nextY >= obs.y - 2) {
              this.y = obs.y;
              this.vy = CONFIG.PLAYER.TRAMPOLINE_VELOCITY || -1140;
              this.grounded = false;
              this.onOneWayPlatform = false;
              this.standingPlatform = null;
              this.isPogoBounce = true;
              this.isPlayerJump = false;
              this.jumpCutApplied = false;
              this.coyoteTimer = 0;
              this.squashX = 0.68;
              this.squashY = 1.38;
              this.trampolineSpecialReady = true;
              obs.bounceAnim = 1.0;
              callbacks?.onTrampoline?.(obs);
              return;
            }
          }
        }
      }

      if (bestY < Infinity) {
        // Keep up to groundCap air-jumps when landing (1 normally, 2 for Paloma Urbana!)
        const groundCap = this.getCharacterBonus()?.groundAirJumpCap || 1;
        this.airJumps = Math.min(this.airJumps, groundCap);
        this.trampolineSpecialReady = false;
        if (!wasGrounded) {
          if (this.vy > 180) {
            const impact = Math.min(1, this.vy / CONFIG.PLAYER.MAX_FALL_SPEED);
            this.squashX = 1 + 0.22 * impact;
            this.squashY = 1 - 0.20 * impact;
            callbacks?.onLand?.(impact);
          }
        }
        this.y = bestY;
        this.vy = 0;
        this.grounded = true;
        this.onOneWayPlatform = bestOneWay;
        this.standingPlatform = bestPlat;
        this.isPogoBounce = false;
        this.isPlayerJump = false;
        this.jumpCutApplied = false;
        this.coyoteTimer = CONFIG.PLAYER.COYOTE_TIME;
        return;
      }
    }

    this.y = nextY;
    this.grounded = false;
    this.onOneWayPlatform = false;
    this.standingPlatform = null;
  }

  update(dt, input = {}, levelData = null, cameraX = 0, callbacks = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const stepDt = Math.min(dt, 0.05);
    const inp = input || {};

    this.animTime += stepDt;

    // Tick down timers
    if (this.batCooldownTimer > 0) this.batCooldownTimer = Math.max(0, this.batCooldownTimer - stepDt);
    if (this.swingActiveTimer > 0) this.swingActiveTimer = Math.max(0, this.swingActiveTimer - stepDt);
    if (this.swingVisualTimer > 0) this.swingVisualTimer = Math.max(0, this.swingVisualTimer - stepDt);
    if (this.spinFlipTimer > 0) this.spinFlipTimer = Math.max(0, this.spinFlipTimer - stepDt);
    if (this.pogoFlashTimer > 0) this.pogoFlashTimer = Math.max(0, this.pogoFlashTimer - stepDt);
    if (this.airJumpFlashTimer > 0) this.airJumpFlashTimer = Math.max(0, this.airJumpFlashTimer - stepDt);
    if (this.wingFlapTimer > 0) this.wingFlapTimer = Math.max(0, this.wingFlapTimer - stepDt);
    if (this.hurtTimer > 0) this.hurtTimer = Math.max(0, this.hurtTimer - stepDt);
    if (this.dropThroughTimer > 0) this.dropThroughTimer = Math.max(0, this.dropThroughTimer - stepDt);
    if (this.invulnTimer > 0 && !this.victory) {
      this.invulnTimer = Math.max(0, this.invulnTimer - stepDt);
    }

    // Smoothly spring squash & stretch back to (1, 1)
    const squashEase = 1 - Math.exp(-16 * stepDt);
    this.squashX += (1 - this.squashX) * squashEase;
    this.squashY += (1 - this.squashY) * squashEase;

    if (this.dead) {
      this._updateScarfTrail(stepDt);
      return;
    }

    // Victory celebration physics & rhythmic dance hop
    if (this.victory) {
      this.victoryTimer += stepDt;
      this.scrollDanger = 0;
      const decel = CONFIG.PLAYER.ACCEL_GROUND * stepDt;
      if (Math.abs(this.vx) <= decel) {
        this.vx = 0;
      } else {
        this.vx -= Math.sign(this.vx) * decel;
      }

      this._resolveHorizontal(stepDt, levelData, cameraX);
      this._resolveVertical(stepDt, levelData, callbacks);

      if (this.grounded) {
        this.vy = -370;
        this.grounded = false;
        this.squashX = 0.84;
        this.squashY = 1.22;
        this.facing = Math.sin(this.victoryTimer * 5) >= 0 ? 1 : -1;
      }
      this.runCycle += stepDt * 8;
      this._updateScarfTrail(stepDt);
      return;
    }

    // 1. Facing & Crouch state (with automatic high_gate ceiling protection)
    if (inp.right && !inp.left) {
      this.facing = 1;
    } else if (inp.left && !inp.right) {
      this.facing = -1;
    }

    const wasCrouching = this.crouching;
    if (this.grounded && inp.down) {
      this.crouching = true;
    } else if (this.crouching && this._isUnderHighGate(levelData)) {
      this.crouching = true;
    } else {
      this.crouching = false;
    }
    this.height = this.crouching ? CONFIG.PLAYER.CROUCH_HEIGHT : CONFIG.PLAYER.STANDING_HEIGHT;

    if (!wasCrouching && this.crouching) {
      this.squashX = 1.18;
      this.squashY = 0.82;
    } else if (wasCrouching && !this.crouching) {
      this.squashX = 0.92;
      this.squashY = 1.10;
    }

    // 2. Instant Turnaround Horizontal Movement (zero turnaround inertia! + Dog speed bonus)
    const bonus = this.getCharacterBonus();
    const speedMult = bonus.moveSpeedMult || 1;
    const dirInput = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    const maxSpeed =
      (this.crouching && this.grounded && !bonus.noCrouchSlowdown
        ? CONFIG.PLAYER.CROUCH_SPEED
        : CONFIG.PLAYER.MOVE_SPEED) * speedMult;
    const targetVx = dirInput * maxSpeed;

    if (dirInput !== 0 && this.hurtTimer <= 0) {
      if (Math.sign(dirInput) !== Math.sign(this.vx)) {
        // Immediate turnaround: zero slowdown when reversing direction!
        this.vx = targetVx;
      } else {
        const accel = (this.grounded ? CONFIG.PLAYER.ACCEL_GROUND : CONFIG.PLAYER.ACCEL_AIR) * speedMult;
        if (this.vx < targetVx) {
          this.vx = Math.min(targetVx, this.vx + accel * stepDt);
        } else if (this.vx > targetVx) {
          this.vx = Math.max(targetVx, this.vx - accel * stepDt);
        }
      }
    } else {
      const decel = this.grounded ? CONFIG.PLAYER.ACCEL_GROUND * 1.45 : CONFIG.PLAYER.ACCEL_AIR;
      if (this.vx < targetVx) {
        this.vx = Math.min(targetVx, this.vx + decel * stepDt);
      } else if (this.vx > targetVx) {
        this.vx = Math.max(targetVx, this.vx - decel * stepDt);
      }
    }

    // 3. Coyote Time, Jump Buffer, One-Way Drop-Through & Variable Jump Height
    if (this.grounded) {
      this.coyoteTimer = CONFIG.PLAYER.COYOTE_TIME;
    } else if (this.coyoteTimer > 0) {
      this.coyoteTimer = Math.max(0, this.coyoteTimer - stepDt);
    }

    let droppedThrough = false;
    if (this.grounded && this.onOneWayPlatform && inp.down && inp.jumpPressed) {
      this.dropThroughTimer = DROP_THROUGH_DURATION;
      this.grounded = false;
      this.onOneWayPlatform = false;
      this.standingPlatform = null;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.y += 4;
      this.vy = Math.max(this.vy, 90);
      droppedThrough = true;
    }

    if (!droppedThrough) {
      if (inp.jumpPressed) {
        this.jumpBufferTimer = CONFIG.PLAYER.JUMP_BUFFER_TIME;
      } else if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - stepDt);
      }
    }

    if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
      this._executeJump(levelData, callbacks);
    } else if (this.jumpBufferTimer > 0 && !this.grounded && this.airJumps > 0) {
      this.airJumps -= 1;
      this.vy = CONFIG.PLAYER.JUMP_VELOCITY * 0.94 * (bonus.jumpVelocityMult || 1);
      this.grounded = false;
      this.onOneWayPlatform = false;
      this.standingPlatform = null;
      this.coyoteTimer = 0;
      this.jumpBufferTimer = 0;
      this.isPlayerJump = true;
      this.isPogoBounce = false;
      this.jumpCutApplied = false;
      this.squashX = 0.74;
      this.squashY = 1.3;
      this.airJumpFlashTimer = 0.28;
      this.wingFlapTimer = 0.30;
      callbacks?.onAirJump?.();
    }

    // Variable jump height cut when releasing Space early
    if (
      this.isPlayerJump &&
      !this.jumpCutApplied &&
      !inp.jumpHeld &&
      this.vy < 0 &&
      !this.isPogoBounce
    ) {
      this.vy *= CONFIG.PLAYER.JUMP_CUT_MULTIPLIER;
      this.jumpCutApplied = true;
    }

    // 4. Bat Aim (360° Mouse or 4-Way WASD) & Swing / Special Spin-Flip Attack
    this.aimMode = inp.aimMode === 'wasd' ? 'wasd' : 'mouse';
    const bodyMidY = this.y - this.height * 0.5;
    if (
      this.aimMode === 'mouse' &&
      typeof inp.mouseWorldX === 'number' &&
      typeof inp.mouseWorldY === 'number' &&
      Number.isFinite(inp.mouseWorldX) &&
      Number.isFinite(inp.mouseWorldY)
    ) {
      this.aimAngle = Math.atan2(inp.mouseWorldY - bodyMidY, inp.mouseWorldX - this.x);
      const s = Math.sin(this.aimAngle);
      const c = Math.cos(this.aimAngle);
      if (s < -0.62) this.aimDir = 'up';
      else if (s > 0.55 && !this.grounded) this.aimDir = 'down_air';
      else if (s > 0.55 && this.grounded) this.aimDir = 'down_crouch';
      else if (c < 0) this.aimDir = 'left';
      else this.aimDir = 'right';
    } else {
      // 8-Direction Keyboard Aim (WASD / Arrow keys, including all 4 diagonals!)
      const ax = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      const ay = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
      if (ax !== 0 || ay !== 0) {
        this.aimAngle = Math.atan2(ay, ax);
      } else {
        this.aimAngle = this.facing < 0 ? Math.PI : 0;
      }
      if (ay < 0) this.aimDir = 'up';
      else if (ay > 0 && !this.grounded) this.aimDir = 'down_air';
      else if (ay > 0 && this.grounded) this.aimDir = 'down_crouch';
      else if (ax < 0 || (ax === 0 && this.facing < 0)) this.aimDir = 'left';
      else this.aimDir = 'right';
    }

    // 4b. Instant Swing on Press + Immediate Hold-Charge for Giro Miau!
    // Pressing attack swings IMMEDIATELY (zero release delay), and continuing to hold immediately charges Giro Miau.
    // Releasing only triggers a second swing if the Giro Miau charge reached 100%!
    const chargeTarget = Math.max(0.22, Number(inp.chargeTargetSec) || 0.5);
    const chargeRate = (this.grounded ? 1.0 : 2.0) * (bonus.chargeRateMult || 1);
    if (inp.attackHeld) {
      this.isCharging = true;
      this.chargeTimer += stepDt * chargeRate;
      this.chargeProgress = Math.min(1, this.chargeTimer / chargeTarget);
      if (!this.chargeReady && this.chargeProgress >= 1) {
        this.chargeReady = true;
        callbacks?.onChargeReady?.();
      }
    } else if (!inp.attackReleased) {
      this.isCharging = false;
      this.chargeTimer = 0;
      this.chargeProgress = 0;
      this.chargeReady = false;
    }

    const releaseSpinMiau = Boolean(inp.attackReleased && this.chargeReady);
    const pressSwing = Boolean(inp.attackPressed && this.batCooldownTimer <= 0);
    if (releaseSpinMiau || pressSwing) {
      const triggeredByCharge = releaseSpinMiau;
      const triggeredByTrampoline = Boolean(!triggeredByCharge && this.trampolineSpecialReady && !this.grounded);
      const isSpinMiau = triggeredByCharge || triggeredByTrampoline;
      const hasWave = Boolean(this.waveCharge);
      if (triggeredByCharge) {
        this.isCharging = false;
        this.chargeTimer = 0;
        this.chargeProgress = 0;
        this.chargeReady = false;
      }

      this.swingId += 1;
      this.swingDir = this.aimDir;
      this.swingAngle = this.aimAngle;
      this.batCooldownTimer = CONFIG.BAT.COOLDOWN;
      this.swingActiveTimer = CONFIG.BAT.ACTIVE_TIME;
      this.swingVisualTimer = CONFIG.BAT.VISUAL_TIME;

      if (hasWave) {
        this.waveCharge = false;
      }

      if (isSpinMiau) {
        if (triggeredByTrampoline) {
          this.trampolineSpecialReady = false;
        }
        this.swingIsSpecial = true;
        this.spinFlipTimer = CONFIG.BAT.VISUAL_TIME;
        this.squashX = 1.18;
        this.squashY = 1.18;
        if (hasWave) {
          // SYNERGY: Giro Miau + Crystal Wave = 360° Full-Screen MEGA ONDA MIAU!
          callbacks?.onMegaWave?.();
        } else {
          callbacks?.onSpecialSwing?.();
        }
      } else {
        this.swingIsSpecial = false;
        if (this.swingDir === 'right') {
          this.vx += 55;
          this.facing = 1;
          this.squashX = 1.22;
          this.squashY = 0.86;
        } else if (this.swingDir === 'left') {
          this.vx -= 35;
          this.facing = -1;
          this.squashX = 1.20;
          this.squashY = 0.88;
        } else if (this.swingDir === 'up') {
          this.squashX = 0.84;
          this.squashY = 1.22;
        } else if (this.swingDir === 'down_air') {
          this.squashX = 0.86;
          this.squashY = 1.18;
        } else if (this.swingDir === 'down_crouch') {
          this.vx += 45;
          this.facing = 1;
          this.squashX = 1.24;
          this.squashY = 0.80;
        }
        if (hasWave) {
          callbacks?.onWaveSwing?.(this.swingDir, this.swingAngle);
        } else {
          callbacks?.onSwing?.(this.swingDir, this.swingAngle);
        }
      }
    } else if (inp.attackReleased) {
      // Clear charge cleanly when released before Giro Miau is ready (no duplicate swing!)
      this.isCharging = false;
      this.chargeTimer = 0;
      this.chargeProgress = 0;
      this.chargeReady = false;
    }

    // 5. Integrate & resolve collisions
    const wasGroundedBeforeMove = this.grounded;
    this._resolveHorizontal(stepDt, levelData, cameraX);
    this._resolveVertical(stepDt, levelData, callbacks);

    // Zero-latency buffered jump on landing frame
    if (!wasGroundedBeforeMove && this.grounded && this.jumpBufferTimer > 0) {
      this._executeJump(levelData, callbacks);
    }

    // Refresh aimDir after grounding changes (only in WASD mode)
    if (this.aimMode !== 'mouse') {
      this.aimDir = this.getAimDir(inp);
    }

    // 6. Pit Fall -> INSTANT GAME OVER!
    if (this.y > CONFIG.PLAYER.PIT_DEATH_Y && !this.dead && !this.victory) {
      this.lives = 0;
      this.livesLost = CONFIG.PLAYER.MAX_LIVES;
      this.dead = true;
      this.deathReason = 'pit';
      this.vx = 0;
      this.vy = 0;
      return;
    }

    // 7. Left Auto-Scroll Glitch Wall Hazard (generous off-screen left forgiveness before death!)
    const wallRightX = cameraX + CONFIG.SCROLL_WALL_WIDTH;
    this.scrollDanger = Math.max(
      0,
      Math.min(1, 1 - (this.x - wallRightX) / CONFIG.SCROLL_DANGER_DIST)
    );

    if (!this.dead && !this.victory && this.x + this.width * 0.45 <= cameraX - 24) {
      this.lives = 0;
      this.dead = true;
      this.deathReason = 'scroll';
      callbacks?.onScrollDeath?.();
    }

    // 8. Run cycle & neon scarf trail
    if (this.grounded && Math.abs(this.vx) > 15) {
      this.runCycle += (Math.abs(this.vx) / CONFIG.PLAYER.MOVE_SPEED) * stepDt * 14;
    } else if (!this.grounded) {
      this.runCycle += stepDt * 4;
    }
    this._updateScarfTrail(stepDt);
  }
}
