// Pop-Neon Cartoon & Tactile Bat Juice VFX Manager for BEAT BONK! (Michi vs. El Ritmo)
import { CONFIG } from '../config.js';

const INK = CONFIG.COLORS.INK;

const PINATA_PALETTE = [
  '#ff2a85',
  '#00f0ff',
  '#ffe600',
  '#39ff14',
  '#ff9f1c',
  '#b5179e',
  '#fff6ff'
];

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function randRange(min, max) {
  return min + Math.random() * (max - min);
}

function dirToAngle(dir) {
  if (typeof dir === 'number' && Number.isFinite(dir)) {
    return dir;
  }
  if (dir && typeof dir === 'object' && typeof dir.x === 'number' && typeof dir.y === 'number') {
    return Math.atan2(dir.y, dir.x);
  }
  switch (dir) {
    case 'left':
      return Math.PI;
    case 'up':
      return -Math.PI * 0.5;
    case 'down':
    case 'down_air':
      return Math.PI * 0.5;
    case 'down_crouch':
      return 0.42;
    case 'right':
    default:
      return 0;
  }
}

export class VFXManager {
  constructor() {
    this.reset();
  }

  reset() {
    this.time = 0;

    // Screen shake state (directional kick + high-frequency damped oscillation)
    this.shakeIntensity = 0;
    this.shakeDuration = 0;
    this.shakeTimer = 0;
    this.kickX = 0;
    this.kickY = 0;
    this.shakeOffset = { x: 0, y: 0 };

    // Screen impact flash & chromatic aberration
    this.flashColor = '#ffffff';
    this.flashAlpha = 0;
    this.chromaticAmount = 0;
    this.chromaticAngle = 0;
    this.climaxBannerTimer = 0;
    this.climaxBannerDuration = 2.4;

    // Active world-space VFX pools
    this.swingArcs = [];
    this.starbursts = [];
    this.shockwaves = [];
    this.particles = [];
    this.callouts = [];
    this.scheduledBursts = [];
  }

  triggerClimaxBanner(duration = 2.4) {
    this.climaxBannerDuration = duration;
    this.climaxBannerTimer = duration;
  }

  update(realDt) {
    const dt = clamp(Number(realDt) || 0, 0, 0.1);
    if (dt <= 0) return;

    this.time += dt;

    if (this.climaxBannerTimer > 0) {
      this.climaxBannerTimer = Math.max(0, this.climaxBannerTimer - dt);
    }

    // 1. Update directional kick + damped high-frequency camera shake
    const kickDecay = Math.exp(-22 * dt);
    this.kickX *= kickDecay;
    this.kickY *= kickDecay;

    let oscX = 0;
    let oscY = 0;
    if (this.shakeTimer > 0) {
      this.shakeTimer = Math.max(0, this.shakeTimer - dt);
      const norm = this.shakeDuration > 0 ? this.shakeTimer / this.shakeDuration : 0;
      const damp = norm * norm;
      const mag = this.shakeIntensity * damp;
      // High-frequency crisp cartoon rattle
      const phase = this.time * 78;
      oscX = (Math.sin(phase * 1.13) * 0.7 + (Math.random() * 2 - 1) * 0.3) * mag;
      oscY = (Math.cos(phase * 1.47) * 0.7 + (Math.random() * 2 - 1) * 0.3) * mag;
    } else {
      this.shakeIntensity = 0;
    }

    this.shakeOffset.x = this.kickX + oscX;
    this.shakeOffset.y = this.kickY + oscY;

    // 2. Update impact flash & chromatic aberration
    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - dt * 6.5);
    }
    if (this.chromaticAmount > 0) {
      this.chromaticAmount = Math.max(0, this.chromaticAmount - dt * 36);
    }

    // 3. Fire scheduled celebration fireworks (for Piñata smash!)
    for (let i = this.scheduledBursts.length - 1; i >= 0; i--) {
      const b = this.scheduledBursts[i];
      b.delay -= dt;
      if (b.delay <= 0) {
        this.spawnFirework(b.x, b.y);
        this.scheduledBursts.splice(i, 1);
      }
    }

    // 4. Update anime bat swing smears
    for (let i = this.swingArcs.length - 1; i >= 0; i--) {
      const arc = this.swingArcs[i];
      arc.age += dt;
      if (arc.age >= arc.life) {
        this.swingArcs.splice(i, 1);
      }
    }

    // 5. Update comic starburst spikes
    for (let i = this.starbursts.length - 1; i >= 0; i--) {
      const sb = this.starbursts[i];
      sb.age += dt;
      sb.rotation += sb.rotSpeed * dt;
      if (sb.age >= sb.life) {
        this.starbursts.splice(i, 1);
      }
    }

    // 6. Update shockwave rings
    for (let i = this.shockwaves.length - 1; i >= 0; i--) {
      const sw = this.shockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.life) {
        this.shockwaves.splice(i, 1);
      }
    }

    // 7. Update multi-type particles (sparks, stars, splinters, notes, trails, confetti)
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }

      const dragFactor = Math.pow(p.drag, dt * 60);
      p.vx *= dragFactor;
      p.vy *= dragFactor;
      p.vy += p.gravity * dt;

      if (p.type === 'confetti') {
        p.flutterPhase += p.flutterSpeed * dt;
        p.flipPhase += p.flipSpeed * dt;
        p.x += (p.vx + Math.sin(p.flutterPhase) * p.flutterAmp) * dt;
        p.y += p.vy * dt;
      } else if (p.type === 'note') {
        p.flutterPhase += 7 * dt;
        p.x += (p.vx + Math.sin(p.flutterPhase) * 35) * dt;
        p.y += p.vy * dt;
      } else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }

      p.rotation += p.rotSpeed * dt;
    }

    // 8. Update comic sticker callouts
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.age += dt;
      if (c.age >= c.life) {
        this.callouts.splice(i, 1);
        continue;
      }
      c.y += c.vy * dt;
      c.vy *= Math.pow(0.94, dt * 60);
    }
  }

  getShakeOffset() {
    return { x: this.shakeOffset.x, y: this.shakeOffset.y };
  }

  getChromaticOffset() {
    const amt = this.chromaticAmount;
    const ox = Math.cos(this.chromaticAngle) * amt;
    const oy = Math.sin(this.chromaticAngle) * amt;
    return {
      x: ox,
      y: oy,
      amount: amt,
      valueOf() {
        return amt;
      }
    };
  }

  addShake(intensity = 10, duration = 0.18, dirX = 0, dirY = 0) {
    const mag = Math.max(0, Number(intensity) || 0);
    const dur = Math.max(0.04, Number(duration) || 0.18);

    // Directional punch opposite/along hit vector
    if (dirX !== 0 || dirY !== 0) {
      const len = Math.hypot(dirX, dirY) || 1;
      this.kickX = clamp(this.kickX + (dirX / len) * mag * 0.95, -36, 36);
      this.kickY = clamp(this.kickY + (dirY / len) * mag * 0.95, -36, 36);
    }

    if (mag >= this.shakeIntensity * 0.8 || this.shakeTimer <= 0.02) {
      this.shakeIntensity = Math.max(this.shakeIntensity, mag);
      this.shakeDuration = Math.max(this.shakeDuration, dur);
      this.shakeTimer = Math.max(this.shakeTimer, dur);
    }
  }

  addImpactFlash(color = '#ffffff', strength = 0.6) {
    const s = clamp(Number(strength) || 0.5, 0, 1);
    this.flashColor = color || '#ffffff';
    this.flashAlpha = Math.max(this.flashAlpha, s * 0.65);
    this.chromaticAmount = Math.max(this.chromaticAmount, 4 + s * 10);
    this.chromaticAngle = randRange(0, Math.PI * 2);
  }

  addSwingArc(cx, cy, dir = 'right', feverLevel = 0, isPerfect = false, angle = null) {
    const centerAngle = typeof angle === 'number' && Number.isFinite(angle) ? angle : dirToAngle(dir);
    let primaryColor = CONFIG.COLORS.BAT_CORE;
    let secondaryColor = '#ff7eb6';
    if (isPerfect) {
      primaryColor = '#00f0ff';
      secondaryColor = '#ffe600';
    } else if (feverLevel >= 2) {
      primaryColor = CONFIG.COLORS.BAT_OVERDRIVE;
      secondaryColor = '#ff2a85';
    } else if (feverLevel >= 1) {
      primaryColor = CONFIG.COLORS.BAT_FEVER;
      secondaryColor = '#ffe600';
    }

    const sweep = dir === 'down_crouch' ? 1.55 : 2.15;
    const radius = dir === 'up' ? 98 : 106;
    const flip = dir === 'left' ? -1 : 1;

    this.swingArcs.push({
      cx,
      cy,
      centerAngle,
      sweep,
      radius: radius + (feverLevel > 0 ? 12 : 0) + (isPerfect ? 10 : 0),
      primaryColor,
      secondaryColor,
      feverLevel,
      isPerfect,
      flip,
      age: 0,
      life: 0.18
    });

    // Extra tactile slash motes along the swing arc
    const sparkCount = 4 + feverLevel * 3 + (isPerfect ? 4 : 0);
    for (let i = 0; i < sparkCount; i++) {
      const a = centerAngle + randRange(-sweep * 0.45, sweep * 0.45);
      const r = radius * randRange(0.68, 1.05);
      const speed = randRange(90, 240);
      this.particles.push({
        type: feverLevel > 0 || isPerfect ? 'star' : 'spark',
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: randRange(5, 10),
        color: i % 2 === 0 ? primaryColor : secondaryColor,
        drag: 0.88,
        gravity: 0,
        rotation: a,
        rotSpeed: randRange(-10, 10),
        age: 0,
        life: randRange(0.14, 0.26)
      });
    }
  }

  addSpinSmear(cx, cy, radius = 152, feverLevel = 0) {
    // Full 360-degree tight circular anime bat smear ring for the Crystal "Giro Miau" somersault!
    const primaryColor = '#00f0ff';
    const secondaryColor = feverLevel >= 1 ? '#ffe600' : '#ff2a85';
    this.swingArcs.push({
      cx,
      cy,
      centerAngle: 0,
      sweep: Math.PI * 1.92,
      radius,
      primaryColor,
      secondaryColor,
      feverLevel: Math.max(1, feverLevel),
      isPerfect: true,
      flip: 1,
      age: 0,
      life: 0.20
    });
    this.shockwaves.push({
      x: cx,
      y: cy,
      startRadius: radius * 0.35,
      endRadius: radius * 1.18,
      color: primaryColor,
      lineWidth: 10,
      age: 0,
      life: 0.22
    });
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const spd = randRange(180, 360);
      this.particles.push({
        type: 'star',
        x: cx + Math.cos(a) * radius * 0.72,
        y: cy + Math.sin(a) * radius * 0.72,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: randRange(6, 12),
        color: i % 2 === 0 ? primaryColor : secondaryColor,
        drag: 0.86,
        gravity: 0,
        rotation: a,
        rotSpeed: randRange(-14, 14),
        age: 0,
        life: randRange(0.18, 0.32)
      });
    }
  }

  spawnHitBurst(x, y, color = '#ff2a85', isPerfect = false, dir = 'right') {
    let hitColor = color;
    let perfect = isPerfect;
    let hitDir = dir;
    if (color && typeof color === 'object') {
      hitColor = color.color || '#ff2a85';
      perfect = Boolean(color.isPerfect);
      hitDir = color.dir || 'right';
    }
    const baseAngle = dirToAngle(hitDir);

    // 1. Sharp comic starburst spike polygon
    const points = perfect ? 10 : 8;
    const radii = [];
    for (let i = 0; i < points * 2; i++) {
      radii.push(i % 2 === 0 ? randRange(0.82, 1.25) : randRange(0.24, 0.44));
    }
    this.starbursts.push({
      x,
      y,
      outerRadius: perfect ? 78 : 56,
      radii,
      color: hitColor,
      coreColor: perfect ? '#ffe600' : '#ffffff',
      rotation: randRange(0, Math.PI * 2),
      rotSpeed: randRange(-4, 4),
      age: 0,
      life: perfect ? 0.19 : 0.14
    });

    // 2. Expanding neon shockwave ring(s)
    this.shockwaves.push({
      x,
      y,
      startRadius: 14,
      endRadius: perfect ? 148 : 102,
      lineWidth: perfect ? 12 : 9,
      color: perfect ? '#00f0ff' : hitColor,
      age: 0,
      life: perfect ? 0.28 : 0.22
    });

    if (perfect) {
      this.shockwaves.push({
        x,
        y,
        startRadius: 8,
        endRadius: 110,
        lineWidth: 8,
        color: '#ffe600',
        age: -0.03,
        life: 0.25
      });
    }

    // 3. Directional comic hit sparks shooting along hit direction
    const sparkCount = perfect ? 20 : 13;
    for (let i = 0; i < sparkCount; i++) {
      const spread = i < sparkCount * 0.7 ? 0.68 : Math.PI;
      const angle = baseAngle + randRange(-spread, spread);
      const speed = randRange(260, perfect ? 920 : 720);
      this.particles.push({
        type: 'spark',
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        size: randRange(8, perfect ? 18 : 14),
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? hitColor : '#ffe600',
        drag: 0.89,
        gravity: 420,
        rotation: angle,
        rotSpeed: 0,
        age: 0,
        life: randRange(0.18, 0.36)
      });
    }

    // 4. Extra golden & electric-cyan spinning comic stars on PERFECT BEAT!
    const starCount = perfect ? 12 : 4;
    for (let i = 0; i < starCount; i++) {
      const angle = baseAngle + randRange(-1.35, 1.35);
      const speed = randRange(160, perfect ? 620 : 380);
      this.particles.push({
        type: 'star',
        x: x + randRange(-8, 8),
        y: y + randRange(-8, 8),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - randRange(40, 140),
        size: randRange(perfect ? 9 : 7, perfect ? 16 : 11),
        color: perfect ? (i % 2 === 0 ? '#ffe600' : '#00f0ff') : hitColor,
        drag: 0.91,
        gravity: 360,
        rotation: randRange(0, Math.PI * 2),
        rotSpeed: randRange(-14, 14),
        age: 0,
        life: randRange(0.28, 0.5)
      });
    }

    // Cap particle pool cleanly
    this._trimPool();
  }

  spawnDominoBurst(x, y, chainDepth = 1) {
    const color = chainDepth >= 2 ? '#00f0ff' : '#39ff14';
    this.spawnHitBurst(x, y, color, true, 'right');
    this.shockwaves.push({
      x,
      y,
      startRadius: 16,
      endRadius: 135 + Math.min(chainDepth, 4) * 18,
      lineWidth: 10,
      color: '#39ff14',
      age: 0,
      life: 0.26
    });
  }

  spawnCrateBurst(x, y) {
    // Shockwave + comic pop
    this.shockwaves.push({
      x,
      y,
      startRadius: 12,
      endRadius: 88,
      lineWidth: 8,
      color: CONFIG.COLORS.CRATE,
      age: 0,
      life: 0.22
    });

    // Flying cel-shaded neon wood/speaker splinters
    for (let i = 0; i < 14; i++) {
      const angle = randRange(-Math.PI, 0.25);
      const speed = randRange(210, 620);
      this.particles.push({
        type: 'splinter',
        x: x + randRange(-18, 18),
        y: y + randRange(-18, 18),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - randRange(60, 180),
        w: randRange(12, 24),
        h: randRange(6, 11),
        size: 14,
        color: i % 3 === 0 ? '#ffd166' : i % 2 === 0 ? CONFIG.COLORS.CRATE : '#ff5400',
        drag: 0.95,
        gravity: 1250,
        rotation: randRange(0, Math.PI * 2),
        rotSpeed: randRange(-18, 18),
        age: 0,
        life: randRange(0.38, 0.68)
      });
    }

    // Floating neon eighth-note & sixteenth-note symbols
    const notes = ['♪', '♫', '♬'];
    for (let i = 0; i < 6; i++) {
      this.particles.push({
        type: 'note',
        symbol: notes[i % notes.length],
        x: x + randRange(-22, 22),
        y: y + randRange(-16, 10),
        vx: randRange(-95, 95),
        vy: randRange(-260, -140),
        size: randRange(20, 28),
        color: i % 2 === 0 ? '#00f0ff' : '#ffe600',
        flutterPhase: randRange(0, Math.PI * 2),
        drag: 0.96,
        gravity: -40,
        rotation: randRange(-0.25, 0.25),
        rotSpeed: randRange(-1.5, 1.5),
        age: 0,
        life: randRange(0.55, 0.85)
      });
    }

    this._trimPool();
  }

  spawnTrailParticle(x, y, color = '#ff2a85', size = 6) {
    this.particles.push({
      type: 'trail',
      x: x + randRange(-5, 5),
      y: y + randRange(-5, 5),
      vx: randRange(-55, 55),
      vy: randRange(-85, 35),
      size: Math.max(3, Number(size) || 6) * randRange(0.85, 1.25),
      color: color || '#ff2a85',
      drag: 0.9,
      gravity: -60,
      rotation: randRange(0, Math.PI * 2),
      rotSpeed: randRange(-8, 8),
      age: 0,
      life: randRange(0.18, 0.32)
    });
    this._trimPool();
  }

  spawnCallout(x, y, text, color = '#ffe600', scale = 1.0) {
    if (!text) return;

    // De-overlap simultaneous nearby callouts so stacked bonuses read cleanly
    let adjustedY = y;
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const existing = this.callouts[i];
      if (existing.age < 0.25 && Math.abs(existing.x - x) < 110 && Math.abs(existing.y - adjustedY) < 34) {
        adjustedY -= 36;
      }
    }

    this.callouts.push({
      x,
      y: adjustedY,
      vy: -115,
      text: String(text),
      color: color || '#ffe600',
      baseScale: clamp(Number(scale) || 1.0, 0.5, 2.6),
      tilt: randRange(-0.11, 0.11),
      age: 0,
      life: 0.88
    });
  }

  spawnFirework(x, y) {
    const mainColor = PINATA_PALETTE[Math.floor(Math.random() * PINATA_PALETTE.length)];
    const altColor = PINATA_PALETTE[Math.floor(Math.random() * PINATA_PALETTE.length)];

    this.shockwaves.push({
      x,
      y,
      startRadius: 10,
      endRadius: randRange(115, 175),
      lineWidth: 9,
      color: mainColor,
      age: 0,
      life: 0.34
    });

    this.starbursts.push({
      x,
      y,
      outerRadius: 68,
      radii: [1.1, 0.3, 0.95, 0.28, 1.2, 0.32, 0.9, 0.3, 1.15, 0.28, 1.0, 0.3],
      color: mainColor,
      coreColor: '#ffffff',
      rotation: randRange(0, Math.PI * 2),
      rotSpeed: 3,
      age: 0,
      life: 0.18
    });

    const spokes = 26;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 2 + randRange(-0.08, 0.08);
      const speed = randRange(220, 560);
      this.particles.push({
        type: i % 2 === 0 ? 'star' : 'spark',
        x,
        y,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed,
        size: randRange(8, 15),
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? mainColor : altColor,
        drag: 0.93,
        gravity: 260,
        rotation: a,
        rotSpeed: randRange(-12, 12),
        age: 0,
        life: randRange(0.45, 0.85)
      });
    }

    this._trimPool();
  }

  spawnPinataExplosion(x, y) {
    this.addImpactFlash('#fff4b8', 0.95);
    this.addShake(22, 0.45, 1, -0.4);

    // Triple nested giant shockwaves
    const waveColors = ['#ffe600', '#ff2a85', '#00f0ff'];
    for (let i = 0; i < 3; i++) {
      this.shockwaves.push({
        x,
        y,
        startRadius: 18 + i * 10,
        endRadius: 290 - i * 45,
        lineWidth: 15 - i * 3,
        color: waveColors[i],
        age: -i * 0.045,
        life: 0.44
      });
    }

    // Immediate center firework + massive starburst
    this.spawnFirework(x, y);

    // 160 fluttering 2D spinning neon confetti ribbons!
    for (let i = 0; i < 160; i++) {
      const angle = randRange(-Math.PI * 1.05, 0.15);
      const speed = randRange(180, 960);
      const color = PINATA_PALETTE[i % PINATA_PALETTE.length];
      this.particles.push({
        type: 'confetti',
        x: x + randRange(-26, 26),
        y: y + randRange(-26, 26),
        vx: Math.cos(angle) * speed + randRange(-120, 120),
        vy: Math.sin(angle) * speed - randRange(40, 260),
        w: randRange(10, 19),
        h: randRange(5, 9),
        size: 12,
        color,
        drag: 0.955,
        gravity: randRange(230, 390),
        flutterPhase: randRange(0, Math.PI * 2),
        flutterSpeed: randRange(6, 13),
        flutterAmp: randRange(55, 135),
        flipPhase: randRange(0, Math.PI * 2),
        flipSpeed: randRange(9, 20),
        rotation: randRange(0, Math.PI * 2),
        rotSpeed: randRange(-7, 7),
        age: 0,
        life: randRange(1.8, 3.4)
      });
    }

    // Musical notes celebration shower
    const notes = ['♪', '♫', '♬', '★'];
    for (let i = 0; i < 16; i++) {
      const a = randRange(0, Math.PI * 2);
      const spd = randRange(120, 380);
      this.particles.push({
        type: 'note',
        symbol: notes[i % notes.length],
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 120,
        size: randRange(22, 34),
        color: PINATA_PALETTE[i % PINATA_PALETTE.length],
        flutterPhase: randRange(0, Math.PI * 2),
        drag: 0.96,
        gravity: -25,
        rotation: randRange(-0.3, 0.3),
        rotSpeed: randRange(-2, 2),
        age: 0,
        life: randRange(1.0, 1.7)
      });
    }

    // Staggered multi-color celebration fireworks across the stage sky
    for (let i = 0; i < 6; i++) {
      this.scheduledBursts.push({
        delay: 0.14 + i * 0.16,
        x: x + randRange(-290, 250),
        y: y + randRange(-190, 40)
      });
    }

    this._trimPool(550);
  }

  _trimPool(maxParticles = 480) {
    if (this.particles.length > maxParticles) {
      this.particles.splice(0, this.particles.length - maxParticles);
    }
  }

  renderWorldVFX(ctx, cameraX = 0) {
    const minX = cameraX - 240;
    const maxX = cameraX + CONFIG.VIEWPORT_WIDTH + 240;

    ctx.save();

    // 1. Shockwave rings
    for (let i = 0; i < this.shockwaves.length; i++) {
      const sw = this.shockwaves[i];
      if (sw.age < 0 || sw.x < minX || sw.x > maxX) continue;
      const t = clamp(sw.age / sw.life, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      const radius = sw.startRadius + (sw.endRadius - sw.startRadius) * ease;
      const alpha = 1 - t;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Outer ink contrast ring
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, radius, 0, Math.PI * 2);
      ctx.lineWidth = sw.lineWidth * (1 - t * 0.65) + 4;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Glowing neon ring
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, radius, 0, Math.PI * 2);
      ctx.lineWidth = Math.max(1.5, sw.lineWidth * (1 - t * 0.7));
      ctx.strokeStyle = sw.color;
      ctx.stroke();

      ctx.restore();
    }

    // 2. Multi-layered anime crescent bat slash smears
    for (let i = 0; i < this.swingArcs.length; i++) {
      const arc = this.swingArcs[i];
      if (arc.cx < minX || arc.cx > maxX) continue;
      const t = clamp(arc.age / arc.life, 0, 1);
      const expand = 1 + t * 0.22;
      const alpha = Math.pow(1 - t, 1.35);

      const rOuter = arc.radius * expand;
      const rInner = rOuter * (0.52 + t * 0.28);
      const halfSweep = arc.sweep * 0.5 * (1 - t * 0.22);
      const shift = t * 0.35 * arc.flip;
      const a0 = arc.centerAngle - halfSweep + shift;
      const a1 = arc.centerAngle + halfSweep + shift;
      const midA = (a0 + a1) * 0.5;

      ctx.save();
      ctx.globalAlpha = alpha;

      // Outer colored crescent smear with dark ink outline
      ctx.beginPath();
      ctx.arc(arc.cx, arc.cy, rOuter, a0, a1, false);
      ctx.arc(
        arc.cx - Math.cos(midA) * 16,
        arc.cy - Math.sin(midA) * 16,
        rInner,
        a1,
        a0,
        true
      );
      ctx.closePath();

      ctx.fillStyle = arc.primaryColor;
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Inner secondary accent crescent
      const rCoreOuter = rOuter * 0.9;
      const rCoreInner = rInner * 1.12;
      if (rCoreOuter > rCoreInner) {
        ctx.beginPath();
        ctx.arc(arc.cx, arc.cy, rCoreOuter, a0 + 0.14, a1 - 0.08, false);
        ctx.arc(
          arc.cx - Math.cos(midA) * 10,
          arc.cy - Math.sin(midA) * 10,
          rCoreInner,
          a1 - 0.08,
          a0 + 0.14,
          true
        );
        ctx.closePath();
        ctx.fillStyle = arc.isPerfect || arc.feverLevel > 0 ? '#ffffff' : arc.secondaryColor;
        ctx.fill();
      }

      ctx.restore();
    }

    // 3. Sharp comic starburst spikes
    for (let i = 0; i < this.starbursts.length; i++) {
      const sb = this.starbursts[i];
      if (sb.x < minX || sb.x > maxX) continue;
      const t = clamp(sb.age / sb.life, 0, 1);
      const popScale = t < 0.22 ? 0.55 + (t / 0.22) * 0.6 : 1.15 * (1 - (t - 0.22) / 0.78);
      const rBase = sb.outerRadius * Math.max(0.05, popScale);

      ctx.save();
      ctx.translate(sb.x, sb.y);
      ctx.rotate(sb.rotation);
      ctx.globalAlpha = 1 - t * 0.75;

      this._traceStarburstPath(ctx, rBase, sb.radii);
      ctx.fillStyle = sb.color;
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();

      this._traceStarburstPath(ctx, rBase * 0.58, sb.radii);
      ctx.fillStyle = sb.coreColor;
      ctx.fill();

      ctx.restore();
    }

    // 4. Particles
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (p.x < minX || p.x > maxX) continue;
      const t = clamp(p.age / p.life, 0, 1);
      const alpha = t > 0.7 ? (1 - t) / 0.3 : 1;

      ctx.save();
      ctx.globalAlpha = alpha;

      if (p.type === 'spark') {
        const len = p.size * (1.5 - t * 0.7);
        const thick = Math.max(2.2, p.size * 0.34 * (1 - t * 0.5));
        ctx.translate(p.x, p.y);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        ctx.beginPath();
        ctx.moveTo(len, 0);
        ctx.lineTo(0, thick);
        ctx.lineTo(-len * 0.85, 0);
        ctx.lineTo(0, -thick);
        ctx.closePath();
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = INK;
        ctx.stroke();
      } else if (p.type === 'star') {
        const s = p.size * (1 - t * 0.45);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        this._drawFourPointStar(ctx, s);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.lineWidth = 2.4;
        ctx.strokeStyle = INK;
        ctx.stroke();
      } else if (p.type === 'splinter') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.8;
        ctx.beginPath();
        ctx.rect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.fill();
        ctx.stroke();
      } else if (p.type === 'note') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.font = `900 ${Math.round(p.size)}px "Fredoka", "Arial Black", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 5;
        ctx.strokeStyle = INK;
        ctx.strokeText(p.symbol, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.symbol, 0, 0);
      } else if (p.type === 'trail') {
        const r = Math.max(1.5, p.size * (1 - t * 0.75));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.rect(-r, -r, r * 2, r * 2);
        ctx.fill();
        ctx.stroke();
      } else if (p.type === 'confetti') {
        const flipScale = Math.max(0.18, Math.abs(Math.cos(p.flipPhase)));
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.scale(1, flipScale);
        ctx.fillStyle = p.color;
        ctx.strokeStyle = INK;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.rect(-p.w * 0.5, -p.h * 0.5, p.w, p.h);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }

    // 5. Skewed Comic Sticker Callouts ("BONK!", "PERFECT BEAT! ★", "HOMERUN!", "CARAMBOLA!", "POGO!")
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      if (c.x < minX || c.x > maxX) continue;
      const t = clamp(c.age / c.life, 0, 1);

      // Elastic overshoot pop-in curve
      let pop = 1;
      if (t < 0.14) {
        const u = t / 0.14;
        pop = 0.25 + u * 1.18;
      } else if (t < 0.28) {
        const u = (t - 0.14) / 0.14;
        pop = 1.43 - u * 0.43;
      } else {
        pop = 1.0 + (t - 0.28) * 0.08;
      }

      const alpha = t > 0.72 ? (1 - t) / 0.28 : 1;
      const finalScale = c.baseScale * pop;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(c.x, c.y);
      ctx.rotate(c.tilt);
      ctx.transform(finalScale, 0, -0.18 * finalScale, finalScale, 0, 0); // Bold comic skew!

      ctx.font = '900 30px "Bangers", "Black Han Sans", "Impact", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';

      // Hard comic offset sticker shadow
      ctx.lineWidth = 9;
      ctx.strokeStyle = INK;
      ctx.strokeText(c.text, 4, 4);
      ctx.fillStyle = INK;
      ctx.fillText(c.text, 4, 4);

      // Thick cel-shaded ink outline
      ctx.strokeText(c.text, 0, 0);

      // Vibrant neon fill
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, 0, 0);

      // Subtle top crisp white highlight offset
      ctx.globalAlpha = alpha * 0.35;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(c.text, -1, -1.5);

      ctx.restore();
    }

    ctx.restore();
  }

  renderScreenVFX(
    ctx,
    width = CONFIG.VIEWPORT_WIDTH,
    height = CONFIG.VIEWPORT_HEIGHT,
    feverLevel = 0,
    scrollDanger = 0,
    inClimax = false
  ) {
    const danger =
      typeof scrollDanger === 'boolean'
        ? scrollDanger
          ? 0.85
          : 0
        : clamp(Number(scrollDanger) || 0, 0, 1);

    ctx.save();

    // 0. "PRUEBA FINAL" Intense BLUE Screen Filter (electric cobalt/cyan vignette + speed frame + giant banner!)
    if (inClimax) {
      const cx = width * 0.5;
      const cy = height * 0.5;
      const pulse = 0.72 + 0.28 * Math.sin(this.time * 18);

      // Subtle cool electric-blue atmospheric tint + dramatic radial vignette
      ctx.fillStyle = `rgba(0, 120, 255, ${(0.08 * pulse).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);

      const climaxGrad = ctx.createRadialGradient(cx, cy, height * 0.30, cx, cy, width * 0.65);
      climaxGrad.addColorStop(0, 'rgba(0, 160, 255, 0)');
      climaxGrad.addColorStop(0.70, `rgba(0, 140, 255, ${(0.20 * pulse).toFixed(3)})`);
      climaxGrad.addColorStop(1, `rgba(0, 225, 255, ${(0.52 * pulse).toFixed(3)})`);
      ctx.fillStyle = climaxGrad;
      ctx.fillRect(0, 0, width, height);

      // Electric blue kinetic speed-lines around edges
      ctx.save();
      ctx.strokeStyle = `rgba(0, 240, 255, ${(0.45 * pulse).toFixed(3)})`;
      ctx.lineWidth = 3;
      const rays = 28;
      for (let i = 0; i < rays; i++) {
        const a = (i / rays) * Math.PI * 2 + this.time * 0.6;
        const rIn = Math.min(width, height) * (0.48 + 0.04 * Math.sin(this.time * 24 + i * 3));
        const rOut = Math.max(width, height) * 0.78;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * rIn, cy + Math.sin(a) * rIn);
        ctx.lineTo(cx + Math.cos(a) * rOut, cy + Math.sin(a) * rOut);
        ctx.stroke();
      }
      ctx.restore();

      // Electric cyan-blue neon frame border
      ctx.strokeStyle = `rgba(0, 210, 255, ${(0.72 * pulse).toFixed(3)})`;
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, width - 10, height - 10);
    }

    // 0b. GIANT "PRUEBA FINAL" Center Screen Announcement Banner!
    if (this.climaxBannerTimer > 0) {
      const p = 1 - this.climaxBannerTimer / Math.max(0.1, this.climaxBannerDuration);
      const enter = p < 0.14 ? p / 0.14 : 1;
      const exit = p > 0.78 ? Math.max(0, (1 - p) / 0.22) : 1;
      const alpha = Math.min(enter, exit);
      const scale = 0.85 + 0.22 * Math.sin(Math.min(1, enter) * Math.PI * 0.5) + (1 - exit) * 0.15;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(width * 0.5, height * 0.34);
      ctx.rotate(-0.04);
      ctx.scale(scale, scale);

      // Electric blue skewed comic banner ribbon behind text
      ctx.fillStyle = 'rgba(8, 24, 68, 0.92)';
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 6;
      ctx.fillRect(-370, -64, 740, 124);
      ctx.strokeRect(-370, -64, 740, 124);

      ctx.font = '900 84px "Bangers", "Arial Black", Impact, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 12;
      ctx.strokeStyle = '#0a1026';
      ctx.strokeText('⚡ PRUEBA FINAL ⚡', 0, 2);
      ctx.fillStyle = '#00f0ff';
      ctx.fillText('⚡ PRUEBA FINAL ⚡', 0, 2);
      ctx.restore();
    }

    // 1. Fever / Overdrive Anime Speed-Lines Frame
    if (feverLevel >= 1) {
      const isOverdrive = feverLevel >= 2;
      const lineCount = isOverdrive ? 36 : 24;
      const cx = width * 0.5;
      const cy = height * 0.5;
      const pulse = 0.7 + 0.3 * Math.sin(this.time * (isOverdrive ? 22 : 14));

      ctx.save();
      ctx.globalAlpha = (isOverdrive ? 0.55 : 0.36) * pulse;

      // Outer edge neon glow vignette
      const edgeGrad = ctx.createRadialGradient(
        cx,
        cy,
        height * 0.38,
        cx,
        cy,
        width * 0.62
      );
      edgeGrad.addColorStop(0, 'rgba(0, 0, 0, 0)');
      edgeGrad.addColorStop(
        1,
        isOverdrive ? 'rgba(0, 240, 255, 0.34)' : 'rgba(255, 42, 133, 0.32)'
      );
      ctx.fillStyle = edgeGrad;
      ctx.fillRect(0, 0, width, height);

      // Crisp radial anime speed spikes around viewport perimeter
      const frameStep = Math.floor(this.time * 18);
      for (let i = 0; i < lineCount; i++) {
        const angle = (i / lineCount) * Math.PI * 2 + ((frameStep * 0.37) % (Math.PI * 2));
        const cos = Math.cos(angle);
        const sin = Math.sin(angle);
        const rOuter = Math.hypot(cx, cy) + 40;
        const jitter = ((i * 73 + frameStep * 19) % 100) / 100;
        const rInner = height * (isOverdrive ? 0.43 : 0.48) + jitter * 95;
        const spread = 0.014 + jitter * 0.012;

        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(angle - spread) * rOuter, cy + Math.sin(angle - spread) * rOuter);
        ctx.lineTo(cx + cos * rInner, cy + sin * rInner);
        ctx.lineTo(cx + Math.cos(angle + spread) * rOuter, cy + Math.sin(angle + spread) * rOuter);
        ctx.closePath();

        if (isOverdrive) {
          ctx.fillStyle = i % 3 === 0 ? '#00f0ff' : i % 3 === 1 ? '#ff2a85' : '#ffe600';
        } else {
          ctx.fillStyle = i % 2 === 0 ? '#ff2a85' : '#ffd166';
        }
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Left-Wall Red Glitch Danger Vignette (when player nears the Noise Wall!)
    if (danger > 0.02) {
      const flicker = 0.72 + 0.28 * Math.sin(this.time * 32);
      const dangerAlpha = danger * 0.62 * flicker;
      const gradW = 180 + danger * 220;

      const dangerGrad = ctx.createLinearGradient(CONFIG.SCROLL_WALL_WIDTH, 0, CONFIG.SCROLL_WALL_WIDTH + gradW, 0);
      dangerGrad.addColorStop(0, `rgba(255, 20, 75, ${dangerAlpha})`);
      dangerGrad.addColorStop(0.45, `rgba(255, 42, 133, ${dangerAlpha * 0.45})`);
      dangerGrad.addColorStop(1, 'rgba(255, 20, 75, 0)');
      ctx.fillStyle = dangerGrad;
      ctx.fillRect(CONFIG.SCROLL_WALL_WIDTH, 0, gradW, height);

      // Horizontal RGB glitch tear slices warning the player
      const sliceCount = Math.ceil(danger * 9);
      const tick = Math.floor(this.time * 24);
      for (let i = 0; i < sliceCount; i++) {
        const seed = (i * 157 + tick * 83) % 997;
        const sy = (seed / 997) * height;
        const sw = 30 + ((seed * 31) % 120) * danger;
        const sh = 3 + (seed % 7);
        ctx.fillStyle = i % 2 === 0 ? `rgba(255, 30, 86, ${danger * 0.7})` : `rgba(0, 240, 255, ${danger * 0.55})`;
        ctx.fillRect(CONFIG.SCROLL_WALL_WIDTH - 6, sy, sw, sh);
      }
    }

    // 3. Chromatic Aberration Edge Split Pulse on heavy impacts
    if (this.chromaticAmount > 0.5) {
      const caAlpha = clamp(this.chromaticAmount / 18, 0, 0.42);
      const barW = Math.min(26, this.chromaticAmount * 1.6);
      ctx.fillStyle = `rgba(255, 42, 133, ${caAlpha})`;
      ctx.fillRect(0, 0, barW, height);
      ctx.fillStyle = `rgba(0, 240, 255, ${caAlpha})`;
      ctx.fillRect(width - barW, 0, barW, height);
    }

    // 4. Full-Screen Impact Flash
    if (this.flashAlpha > 0.005) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = clamp(this.flashAlpha, 0, 0.72);
      ctx.fillStyle = this.flashColor;
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    ctx.restore();
  }

  _traceStarburstPath(ctx, outerRadius, radii) {
    ctx.beginPath();
    const n = radii.length;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const r = outerRadius * radii[i];
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  _drawFourPointStar(ctx, radius) {
    const inner = radius * 0.34;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = i % 2 === 0 ? radius : inner;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
}
