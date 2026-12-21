// Pop-Neon 2D Cartoon/Anime World, Character & Rhythm Enemy Renderer for BEAT BONK!
import { CONFIG } from '../config.js';
import { createRNG } from '../rng.js';

const W = CONFIG.VIEWPORT_WIDTH;
const H = CONFIG.VIEWPORT_HEIGHT;
const INK = CONFIG.COLORS.INK;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.max(0, Math.min(r, Math.abs(w) * 0.5, Math.abs(h) * 0.5));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas || null;
    this.ctx = null;
    if (this.canvas) {
      this.canvas.width = W;
      this.canvas.height = H;
      this.ctx = this.canvas.getContext('2d');
    }

    this.theme = 'neon_city'; // 'neon_city' | 'jungle' | 'desert' | 'factory' | 'space'
    this.character = 'michi'; // 'michi' | 'dog' | 'pigeon' | 'robot' | 'frog'
    this.weapon = 'bat';      // 'bat' | 'allen' | 'sword' | 'guitar' | 'frying_pan'

    this._initParallaxAssets();
  }

  setCosmetics({ theme, character, weapon } = {}) {
    if (typeof theme === 'string' && theme) this.theme = theme;
    if (typeof character === 'string' && character) this.character = character;
    if (typeof weapon === 'string' && weapon) this.weapon = weapon;
  }

  _initParallaxAssets() {
    const rng = createRNG(0xbea7b04c);

    // Floating diamond stars in upper synth sky
    this.stars = [];
    for (let i = 0; i < 42; i++) {
      this.stars.push({
        x: rng.range(0, W + 320),
        y: rng.range(28, 365),
        size: rng.range(4, 11),
        phase: rng.range(0, Math.PI * 2),
        band: i % 3 === 0 ? 'cyan' : i % 3 === 1 ? 'pink' : 'gold',
        parallax: rng.range(0.05, 0.16)
      });
    }

    // Far & mid skyline building templates (looped seamlessly across world X)
    this.farCitySpan = 1600;
    this.farBuildings = [];
    let fx = 0;
    let idx = 0;
    while (fx < this.farCitySpan) {
      const bw = rng.int(72, 130);
      const bh = rng.int(110, 250);
      this.farBuildings.push({
        x: fx,
        w: bw - 6,
        h: bh,
        roofType: idx % 4,
        specBin: (idx * 7) % 48,
        accent: idx % 2 === 0 ? '#ff2a85' : '#00f0ff'
      });
      fx += bw;
      idx++;
    }

    this.midCitySpan = 1920;
    this.midBuildings = [];
    let mx = 0;
    let midIdx = 0;
    const signs = ['BONK!', 'MEOW♪', 'BASS', '100%', 'SYNTH', '★CAT★', 'BEAT'];
    while (mx < this.midCitySpan) {
      const bw = rng.int(90, 155);
      const bh = rng.int(95, 215);
      this.midBuildings.push({
        x: mx,
        w: bw - 10,
        h: bh,
        tilt: rng.range(-8, 8),
        specBin: (midIdx * 5) % 40,
        hasSign: midIdx % 3 === 0,
        signText: signs[midIdx % signs.length],
        accent: midIdx % 3 === 0 ? '#00f0ff' : midIdx % 3 === 1 ? '#ff2a85' : '#ffe600'
      });
      mx += bw;
      midIdx++;
    }
  }

  render(gameState = {}) {
    const ctx = this.ctx;
    if (!ctx) return;

    const {
      songTime = 0,
      beatPulse = {},
      spectrum = null,
      cameraX = 0,
      levelData = null,
      player = null,
      enemyManager = null,
      combat = null,
      vfx = null
    } = gameState;

    const kickPulse = clamp(Number(beatPulse?.kickPulse ?? beatPulse?.kick ?? 0), 0, 1.4);
    const snarePulse = clamp(Number(beatPulse?.snarePulse ?? beatPulse?.snare ?? 0), 0, 1.4);
    const hatPulse = clamp(Number(beatPulse?.hatPulse ?? beatPulse?.hat ?? 0), 0, 1.4);

    const bpm =
      Number(beatPulse?.bpm ?? gameState.bpm ?? levelData?.beatmap?.bpm ?? levelData?.bpm) || 128;
    const beatInterval = Number(beatPulse?.beatInterval ?? levelData?.beatmap?.beatInterval) || 60 / bpm;
    const beatOffset = Number(beatPulse?.beatOffset ?? levelData?.beatmap?.beatOffset) || 0;

    let beatPhase = beatPulse?.beatPhase ?? beatPulse?.phase;
    if (typeof beatPhase !== 'number' || !Number.isFinite(beatPhase)) {
      const raw = (songTime - beatOffset) / Math.max(0.15, beatInterval);
      beatPhase = ((raw % 1) + 1) % 1;
    }

    // Resolve Fever Level (0 = normal, 1 = Fever, 2 = Overdrive)
    let feverLevel = combat?.feverLevel ?? player?.feverLevel ?? gameState.feverLevel;
    if (feverLevel === undefined || feverLevel === null) {
      const combo = combat?.combo ?? gameState.combo ?? 0;
      feverLevel =
        combo >= CONFIG.COMBO.OVERDRIVE_THRESHOLD
          ? 2
          : combo >= CONFIG.COMBO.FEVER_THRESHOLD
            ? 1
            : 0;
    }

    // Resolve Left Wall Scroll Danger [0..1]
    let scrollDanger = gameState.scrollDanger ?? player?.scrollDanger;
    if (scrollDanger === undefined || scrollDanger === null) {
      if (player && typeof player.x === 'number') {
        const distFromWall = player.x - cameraX - CONFIG.SCROLL_WALL_WIDTH;
        scrollDanger = clamp(1 - distFromWall / CONFIG.SCROLL_DANGER_DIST, 0, 1);
      } else {
        scrollDanger = 0;
      }
    } else if (typeof scrollDanger === 'boolean') {
      scrollDanger = scrollDanger ? 0.85 : 0;
    } else {
      scrollDanger = clamp(Number(scrollDanger) || 0, 0, 1);
    }

    const shake = vfx ? vfx.getShakeOffset() : { x: 0, y: 0 };
    const zoom =
      1 +
      kickPulse * 0.011 +
      (feverLevel >= 2 ? 0.014 : feverLevel >= 1 ? 0.007 : 0);

    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // Apply subtle dynamic Beat/Fever zoom around viewport center + screen shake
    ctx.translate(W * 0.5 + shake.x, H * 0.5 + shake.y);
    ctx.scale(zoom, zoom);
    ctx.translate(-W * 0.5, -H * 0.5);

    // 1. Stylized Parallax Pop-Neon World (Selectable Theme!)
    this._renderBackground(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, hatPulse, feverLevel);

    // 2. World-Space Gameplay Layer
    ctx.save();
    ctx.translate(-cameraX, 0);

    if (levelData) {
      this._renderFinaleStageBackdrop(ctx, levelData, cameraX, songTime, kickPulse, snarePulse);
      this._renderTerrainAndPits(ctx, levelData, cameraX, songTime, spectrum, kickPulse);
      this._renderPlatforms(ctx, levelData.platforms, cameraX, songTime, kickPulse);
      this._renderObstacles(ctx, levelData.obstacles, cameraX, songTime, kickPulse, snarePulse);
      this._renderBonusTargets(ctx, levelData.bonusTargets, cameraX, songTime, kickPulse);
      this._renderPinata(ctx, levelData.pinata, cameraX, songTime, bpm, kickPulse);
    }

    if (enemyManager) {
      this._renderEnemies(ctx, enemyManager, cameraX, songTime, kickPulse, snarePulse);
    }

    if (player) {
      this._renderPlayer(ctx, player, combat, levelData, songTime, kickPulse, feverLevel);
    }

    if (combat && Array.isArray(combat.waves) && combat.waves.length > 0) {
      this._renderCombatWaves(ctx, combat.waves, songTime);
    }

    if (vfx) {
      vfx.renderWorldVFX(ctx, cameraX);
    }

    ctx.restore(); // End world-space transform
    ctx.restore(); // End zoom + shake transform

    // 3. Screen-Space Sweep Lasers, Hazard Wall, Screen VFX & Beat Pulse Reticle
    const inGameplay = Boolean(levelData || player);
    const inClimax = Boolean(gameState.inClimax);
    if (inGameplay && levelData?.sweepLasers) {
      this._renderSweepLasers(ctx, levelData.sweepLasers, songTime, kickPulse);
    }
    if (inGameplay) {
      this._renderNoiseWall(ctx, songTime, kickPulse, snarePulse, scrollDanger);
    }

    if (vfx) {
      vfx.renderScreenVFX(ctx, W, H, feverLevel, scrollDanger, inClimax);
    }

    if (inGameplay) {
      const beatWinMult = player?.getCharacterBonus?.()?.onBeatWindowMult || 1;
      this._renderBeatReticle(ctx, songTime, beatPhase, beatInterval, kickPulse, feverLevel, beatWinMult);
    }

    if (inGameplay && levelData?.tutorialState) {
      this._renderInteractiveTutorialBanner(ctx, levelData.tutorialState, songTime);
    } else if (inGameplay && Array.isArray(levelData?.tutorialCues) && levelData.tutorialCues.length > 0) {
      this._renderTutorialBanner(ctx, levelData.tutorialCues, songTime);
    }
  }

  _sampleSpectrum(spectrum, index, songTime) {
    if (spectrum && spectrum.length > 0) {
      const bin = clamp(index % spectrum.length, 0, spectrum.length - 1);
      const val = spectrum[bin] / 255;
      if (val > 0.01) return val;
    }
    // Gentle synth fallback wave when spectrum is silent/unavailable
    return 0.18 + 0.14 * Math.sin(songTime * 4.2 + index * 0.55);
  }

  // ===========================================================================
  // 1. PARALLAX POP-NEON SKY, CASSETTE/VINYL SUN, EQUALIZER CITY & SYNTH GRID
  // ===========================================================================

  _renderBackground(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, hatPulse, feverLevel) {
    switch (this.theme) {
      case 'jungle':
        this._renderJungleBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel);
        break;
      case 'desert':
        this._renderDesertBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel);
        break;
      case 'factory':
        this._renderFactoryBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel);
        break;
      case 'space':
        this._renderSpaceBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, hatPulse, feverLevel);
        break;
      case 'neon_city':
      default:
        this._renderSkyAndSun(ctx, songTime, cameraX, kickPulse, snarePulse, hatPulse, feverLevel);
        this._renderEqualizerCity(ctx, songTime, cameraX, spectrum, kickPulse, snarePulse);
        this._renderSynthPerspectiveGrid(ctx, songTime, cameraX, beatPhase, kickPulse, feverLevel);
        break;
    }
  }

  _renderJungleBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel) {
    const horizonY = 482;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#041c1a');
    sky.addColorStop(0.45, feverLevel >= 1 ? '#0e4a3e' : '#0b3830');
    sky.addColorStop(0.76, '#1b6649');
    sky.addColorStop(1, '#072219');
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Tropical neon aurora mist
    ctx.save();
    ctx.globalAlpha = 0.20 + kickPulse * 0.1;
    const wOff = Math.sin(songTime * 1.5) * 28;
    ctx.fillStyle = feverLevel >= 2 ? '#ffe600' : '#39ff14';
    ctx.beginPath();
    ctx.moveTo(0, 140 + wOff);
    ctx.bezierCurveTo(420, 60 - wOff, 860, 230 + wOff, W, 110 - wOff);
    ctx.lineTo(W, 200 - wOff);
    ctx.bezierCurveTo(860, 310 + wOff, 420, 140 - wOff, 0, 215 + wOff);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Giant Glowing Jungle Moon with tribal neon rings
    const moonX = 820 - ((cameraX * 0.014) % 180);
    const moonY = 220;
    const moonR = 122 * (1 + kickPulse * 0.09);
    ctx.save();
    ctx.translate(moonX, moonY);
    const halo = ctx.createRadialGradient(0, 0, moonR * 0.5, 0, 0, moonR * 1.7);
    halo.addColorStop(0, 'rgba(57, 255, 20, 0.42)');
    halo.addColorStop(0.6, 'rgba(0, 245, 212, 0.16)');
    halo.addColorStop(1, 'rgba(0, 245, 212, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, moonR * 1.7, 0, Math.PI * 2);
    ctx.fill();

    const moonGrad = ctx.createLinearGradient(0, -moonR, 0, moonR);
    moonGrad.addColorStop(0, '#fff7a8');
    moonGrad.addColorStop(0.55, '#00f5d4');
    moonGrad.addColorStop(1, '#39ff14');
    ctx.beginPath();
    ctx.arc(0, 0, moonR, 0, Math.PI * 2);
    ctx.fillStyle = moonGrad;
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Rotating Aztec sun-ring inside moon
    ctx.rotate(songTime * 0.4);
    ctx.strokeStyle = 'rgba(18, 8, 31, 0.55)';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, moonR * 0.72, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    // Far Layer: Neon Mayan Stepped Temples & Jungle Canopy Hills (FFT reactive!)
    const farSpan = 720;
    const farScroll = cameraX * 0.15;
    const fStart = Math.floor((farScroll - 200) / farSpan);
    const fEnd = Math.floor((farScroll + W + 200) / farSpan);
    for (let tile = fStart; tile <= fEnd; tile++) {
      const bx = tile * farSpan - farScroll;
      const eq = this._sampleSpectrum(spectrum, Math.abs(tile * 5) % 40, songTime);
      const tH = 145 + eq * 55 + kickPulse * 10;

      // Stepped Temple silhouette
      ctx.fillStyle = '#0c2e26';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      for (let tier = 0; tier < 4; tier++) {
        const tw = 220 - tier * 42;
        const th = tH * 0.28;
        const tx = bx + 90 + (220 - tw) * 0.5;
        const ty = horizonY - (tier + 1) * (tH * 0.24) + 12;
        ctx.fillRect(tx, ty, tw, th + 10);
        ctx.strokeRect(tx, ty, tw, th + 10);
        ctx.fillStyle = tier === 3 ? '#ffe600' : '#00f5d4';
        ctx.fillRect(tx + 8, ty + 3, tw - 16, 4);
        ctx.fillStyle = '#0c2e26';
      }

      // Rolling jungle hill next to temple
      ctx.beginPath();
      ctx.arc(bx + 510, horizonY + 35, 195 + eq * 20, Math.PI, 0);
      ctx.fillStyle = '#0a2620';
      ctx.fill();
      ctx.stroke();
    }

    // Mid Layer: Swaying Neon Palm Trees + Glowing Hanging Vines
    const midSpan = 440;
    const midScroll = cameraX * 0.34;
    const mStart = Math.floor((midScroll - 160) / midSpan);
    const mEnd = Math.floor((midScroll + W + 160) / midSpan);
    for (let tile = mStart; tile <= mEnd; tile++) {
      const px = tile * midSpan - midScroll + 120;
      const sway = Math.sin(songTime * 2.4 + tile) * 10 + snarePulse * 8;
      const eq = this._sampleSpectrum(spectrum, Math.abs(tile * 7) % 40, songTime);
      const topX = px + 26 + sway;
      const topY = horizonY - 190 - eq * 36;

      // Curved palm trunk
      ctx.strokeStyle = INK;
      ctx.lineWidth = 18;
      ctx.beginPath();
      ctx.moveTo(px, horizonY + 25);
      ctx.quadraticCurveTo(px - 8, horizonY - 95, topX, topY);
      ctx.stroke();
      ctx.strokeStyle = '#2d1c3d';
      ctx.lineWidth = 11;
      ctx.stroke();

      // 5 Neon palm fronds
      const frondAngles = [-2.5, -1.9, -1.2, -0.45, 0.25];
      for (let f = 0; f < frondAngles.length; f++) {
        const a = frondAngles[f] + sway * 0.008;
        const len = 72 + (f % 2) * 18;
        const ex = topX + Math.cos(a) * len;
        const ey = topY + Math.sin(a) * len + 18;
        ctx.beginPath();
        ctx.moveTo(topX, topY);
        ctx.quadraticCurveTo(topX + Math.cos(a) * len * 0.5, topY + Math.sin(a) * len * 0.5 - 16, ex, ey);
        ctx.lineWidth = 9;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.lineWidth = 5;
        ctx.strokeStyle = f % 2 === 0 ? '#39ff14' : '#00f5d4';
        ctx.stroke();
      }
    }

    // Jungle Horizon Floor
    const floor = ctx.createLinearGradient(0, horizonY, 0, H + 20);
    floor.addColorStop(0, '#124a38');
    floor.addColorStop(0.4, '#08291f');
    floor.addColorStop(1, '#04140f');
    ctx.fillStyle = floor;
    ctx.fillRect(-40, horizonY, W + 80, H - horizonY + 20);
    ctx.fillStyle = '#39ff14';
    ctx.fillRect(-40, horizonY - 2, W + 80, 4);
  }

  _renderDesertBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel) {
    const horizonY = 482;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#1a0826');
    sky.addColorStop(0.36, feverLevel >= 1 ? '#7d184f' : '#5e1742');
    sky.addColorStop(0.68, '#d45128');
    sky.addColorStop(1, '#ff9f1c');
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Giant Striped Desert Sunset Sun
    const sunX = 760 - ((cameraX * 0.012) % 160);
    const sunY = 278;
    const sunR = 158 * (1 + kickPulse * 0.10);
    ctx.save();
    ctx.translate(sunX, sunY);
    const sunGrad = ctx.createLinearGradient(0, -sunR, 0, sunR);
    sunGrad.addColorStop(0, '#fff7a8');
    sunGrad.addColorStop(0.45, '#ffe600');
    sunGrad.addColorStop(0.85, '#ff5900');
    sunGrad.addColorStop(1, '#ff2a85');
    ctx.beginPath();
    ctx.arc(0, 0, sunR, 0, Math.PI * 2);
    ctx.fillStyle = sunGrad;
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Horizontal heat-shimmer stripes
    ctx.fillStyle = '#5e1742';
    for (let s = 0; s < 6; s++) {
      const sy = sunR * (0.18 + s * 0.13);
      const sh = 4 + s * 2.2;
      const hc = Math.sqrt(Math.max(0, sunR * sunR - sy * sy));
      if (hc > 6) ctx.fillRect(-hc + 2, sy, (hc - 2) * 2, sh);
    }
    ctx.restore();

    // Far Layer: Neon Pyramids with FFT glowing capstones
    const pyrSpan = 680;
    const pyrScroll = cameraX * 0.14;
    const pStart = Math.floor((pyrScroll - 240) / pyrSpan);
    const pEnd = Math.floor((pyrScroll + W + 240) / pyrSpan);
    for (let tile = pStart; tile <= pEnd; tile++) {
      const px = tile * pyrSpan - pyrScroll;
      const eq = this._sampleSpectrum(spectrum, Math.abs(tile * 6) % 40, songTime);
      const ph = 180 + eq * 54 + kickPulse * 12;
      const pw = 320;
      const tipX = px + pw * 0.5;
      const tipY = horizonY - ph;

      // Left sunlit face
      ctx.beginPath();
      ctx.moveTo(px, horizonY + 12);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(tipX + 24, horizonY + 12);
      ctx.closePath();
      ctx.fillStyle = '#47153b';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Right shaded face
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(px + pw, horizonY + 12);
      ctx.lineTo(tipX + 24, horizonY + 12);
      ctx.closePath();
      ctx.fillStyle = '#290b29';
      ctx.fill();
      ctx.stroke();

      // Glowing golden capstone
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX - 28, tipY + 34);
      ctx.lineTo(tipX + 28, tipY + 34);
      ctx.closePath();
      ctx.fillStyle = '#ffe600';
      ctx.fill();
      ctx.stroke();
    }

    // Mid Layer: Rolling Desert Dunes + Saguaro Cacti
    const duneSpan = 480;
    const duneScroll = cameraX * 0.32;
    const dStart = Math.floor((duneScroll - 160) / duneSpan);
    const dEnd = Math.floor((duneScroll + W + 160) / duneSpan);
    for (let tile = dStart; tile <= dEnd; tile++) {
      const dx = tile * duneSpan - duneScroll;
      // Dune wave
      ctx.beginPath();
      ctx.moveTo(dx - 40, horizonY + 25);
      ctx.quadraticCurveTo(dx + 140, horizonY - 58, dx + 320, horizonY + 5);
      ctx.quadraticCurveTo(dx + 430, horizonY - 30, dx + 520, horizonY + 25);
      ctx.closePath();
      ctx.fillStyle = '#782633';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Neon Saguaro Cactus
      const cx = dx + 145;
      const cy = horizonY - 22;
      const ch = 72 + (Math.abs(tile) % 3) * 14 + snarePulse * 6;
      ctx.save();
      ctx.fillStyle = '#1b5e3a';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      roundRectPath(ctx, cx - 9, cy - ch, 18, ch, 8);
      ctx.fill();
      ctx.stroke();
      // Left & right cactus arms
      roundRectPath(ctx, cx - 28, cy - ch * 0.65, 22, 12, 5);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, cx - 28, cy - ch * 0.88, 12, ch * 0.28, 5);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, cx + 6, cy - ch * 0.52, 22, 12, 5);
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, cx + 16, cy - ch * 0.78, 12, ch * 0.30, 5);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Desert sand horizon floor
    const floor = ctx.createLinearGradient(0, horizonY, 0, H + 20);
    floor.addColorStop(0, '#9e3828');
    floor.addColorStop(0.4, '#591b22');
    floor.addColorStop(1, '#260b14');
    ctx.fillStyle = floor;
    ctx.fillRect(-40, horizonY, W + 80, H - horizonY + 20);
    ctx.fillStyle = '#ffe600';
    ctx.fillRect(-40, horizonY - 2, W + 80, 4);
  }

  _renderFactoryBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, feverLevel) {
    const horizonY = 482;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#120b18');
    sky.addColorStop(0.45, feverLevel >= 1 ? '#3b182c' : '#261426');
    sky.addColorStop(0.8, '#4d2719');
    sky.addColorStop(1, '#1a0f14');
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Giant Rotating Mechanical Gears in the background (kick on beat!)
    const gears = [
      { x: 260, y: 230, r: 105, teeth: 12, dir: 1, col: '#2d1c33', rim: '#ff9f1c' },
      { x: 425, y: 310, r: 78, teeth: 10, dir: -1, col: '#24162b', rim: '#00f0ff' },
      { x: 960, y: 215, r: 122, teeth: 14, dir: 1, col: '#2d1c33', rim: '#ffe600' },
      { x: 1125, y: 320, r: 72, teeth: 9, dir: -1, col: '#24162b', rim: '#ff2a85' }
    ];
    for (const g of gears) {
      const gx = (((g.x - cameraX * 0.08) % (W + 300)) + (W + 300)) % (W + 300) - 150;
      ctx.save();
      ctx.translate(gx, g.y);
      ctx.rotate(g.dir * (songTime * 0.55 + kickPulse * 0.08));
      ctx.fillStyle = g.col;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      for (let t = 0; t < g.teeth * 2; t++) {
        const a = (t / (g.teeth * 2)) * Math.PI * 2;
        const rad = t % 2 === 0 ? g.r + 14 : g.r - 4;
        if (t === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
        else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, g.r * 0.52, 0, Math.PI * 2);
      ctx.strokeStyle = g.rim;
      ctx.lineWidth = 4;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, g.r * 0.24, 0, Math.PI * 2);
      ctx.fillStyle = '#140a1a';
      ctx.fill();
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3.5;
      ctx.stroke();
      ctx.restore();
    }

    // Far Layer: Factory Smokestacks & Equalizer Silos
    const facSpan = 520;
    const facScroll = cameraX * 0.22;
    const fStart = Math.floor((facScroll - 160) / facSpan);
    const fEnd = Math.floor((facScroll + W + 160) / facSpan);
    for (let tile = fStart; tile <= fEnd; tile++) {
      const fx = tile * facSpan - facScroll;
      const eq = this._sampleSpectrum(spectrum, Math.abs(tile * 4) % 40, songTime);
      const bh = 135 + eq * 50;

      // Main factory warehouse with sawtooth roof
      ctx.fillStyle = '#1e1326';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(fx + 20, horizonY + 15);
      ctx.lineTo(fx + 20, horizonY - bh);
      ctx.lineTo(fx + 100, horizonY - bh + 28);
      ctx.lineTo(fx + 100, horizonY - bh);
      ctx.lineTo(fx + 180, horizonY - bh + 28);
      ctx.lineTo(fx + 250, horizonY - bh + 28);
      ctx.lineTo(fx + 250, horizonY + 15);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing amber factory windows
      ctx.fillStyle = '#ff9f1c';
      for (let w = 0; w < 4; w++) {
        ctx.fillRect(fx + 42 + w * 48, horizonY - bh + 44, 26, 22);
      }

      // Tall smokestack with rising neon steam puffs
      const sx = fx + 310;
      const sh = 210 + kickPulse * 14;
      ctx.fillStyle = '#291a33';
      ctx.fillRect(sx, horizonY - sh, 34, sh + 15);
      ctx.strokeRect(sx, horizonY - sh, 34, sh + 15);
      // Hazard stripe collar on chimney
      ctx.fillStyle = '#ffe600';
      ctx.fillRect(sx + 2, horizonY - sh + 16, 30, 10);

      for (let p = 0; p < 3; p++) {
        const puffPhase = ((songTime * 0.65 + p * 0.33 + tile * 0.17) % 1);
        const py = horizonY - sh - 14 - puffPhase * 95;
        const px2 = sx + 17 + puffPhase * 42;
        ctx.save();
        ctx.globalAlpha = (1 - puffPhase) * 0.45;
        ctx.fillStyle = '#ff9f1c';
        ctx.beginPath();
        ctx.arc(px2, py, 14 + puffPhase * 22, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Industrial steel floor + hazard stripes at horizon
    const floor = ctx.createLinearGradient(0, horizonY, 0, H + 20);
    floor.addColorStop(0, '#332028');
    floor.addColorStop(0.5, '#1c121a');
    floor.addColorStop(1, '#0f090f');
    ctx.fillStyle = floor;
    ctx.fillRect(-40, horizonY, W + 80, H - horizonY + 20);

    // Scrolling yellow/black hazard caution strip
    const stripeW = 36;
    const off = ((cameraX * 0.5) % (stripeW * 2));
    ctx.fillStyle = '#ffe600';
    ctx.fillRect(-40, horizonY - 4, W + 80, 10);
    ctx.fillStyle = INK;
    for (let hx = -stripeW * 2 - off; hx < W + stripeW * 2; hx += stripeW * 2) {
      ctx.beginPath();
      ctx.moveTo(hx, horizonY - 4);
      ctx.lineTo(hx + stripeW, horizonY - 4);
      ctx.lineTo(hx + stripeW - 10, horizonY + 6);
      ctx.lineTo(hx - 10, horizonY + 6);
      ctx.closePath();
      ctx.fill();
    }
  }

  _renderSpaceBg(ctx, songTime, cameraX, spectrum, beatPhase, kickPulse, snarePulse, hatPulse, feverLevel) {
    const horizonY = 482;
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#03020d');
    sky.addColorStop(0.45, feverLevel >= 1 ? '#170a3d' : '#09092b');
    sky.addColorStop(0.8, '#190e45');
    sky.addColorStop(1, '#060417');
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Colorful cosmic nebula clouds
    ctx.save();
    ctx.globalAlpha = 0.24 + kickPulse * 0.08;
    const neb1 = ctx.createRadialGradient(300, 180, 20, 300, 180, 340);
    neb1.addColorStop(0, '#00f0ff');
    neb1.addColorStop(0.5, '#7b2cbf');
    neb1.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb1;
    ctx.fillRect(0, 0, W, horizonY);
    const neb2 = ctx.createRadialGradient(980, 250, 20, 980, 250, 360);
    neb2.addColorStop(0, '#ff2a85');
    neb2.addColorStop(0.5, '#3a0ca3');
    neb2.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = neb2;
    ctx.fillRect(0, 0, W, horizonY);
    ctx.restore();

    // Twinkling stars
    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      const sx = (((st.x - cameraX * st.parallax) % (W + 160)) + (W + 160)) % (W + 160) - 80;
      const r = st.size * (0.65 + snarePulse * 0.4 + 0.25 * Math.sin(songTime * 5 + st.phase));
      ctx.fillStyle = i % 3 === 0 ? '#00f0ff' : i % 3 === 1 ? '#ffffff' : '#ffe600';
      ctx.beginPath();
      ctx.arc(sx, st.y, Math.max(1.8, r * 0.45), 0, Math.PI * 2);
      ctx.fill();
    }

    // Giant Ringed Neon Planet
    const px = 830 - ((cameraX * 0.015) % 200);
    const py = 215;
    const pr = 110 * (1 + kickPulse * 0.08);
    ctx.save();
    ctx.translate(px, py);

    // Back half of Saturn ring
    ctx.save();
    ctx.rotate(-0.26);
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.95, pr * 0.42, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Planet sphere
    const pGrad = ctx.createLinearGradient(-pr, -pr, pr, pr);
    pGrad.addColorStop(0, '#00f0ff');
    pGrad.addColorStop(0.5, '#7b2cbf');
    pGrad.addColorStop(1, '#ff2a85');
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.fillStyle = pGrad;
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Front half of Saturn ring
    ctx.save();
    ctx.rotate(-0.26);
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 1.95, pr * 0.42, 0, 0, Math.PI);
    ctx.stroke();
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 0, pr * 2.12, pr * 0.48, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    // Far Layer: Orbital Station Domes & Radio Equalizer Towers
    const stSpan = 560;
    const stScroll = cameraX * 0.20;
    const sStart = Math.floor((stScroll - 160) / stSpan);
    const sEnd = Math.floor((stScroll + W + 160) / stSpan);
    for (let tile = sStart; tile <= sEnd; tile++) {
      const sx = tile * stSpan - stScroll;
      const eq = this._sampleSpectrum(spectrum, Math.abs(tile * 5) % 40, songTime);
      // Station dome
      ctx.beginPath();
      ctx.arc(sx + 140, horizonY + 8, 86, Math.PI, 0);
      ctx.fillStyle = '#14123b';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#00f0ff';
      ctx.stroke();
      // Equalizer antenna mast
      const mastH = 120 + eq * 95 + kickPulse * 14;
      ctx.fillStyle = '#1e194d';
      ctx.fillRect(sx + 340, horizonY - mastH, 24, mastH + 10);
      ctx.strokeStyle = INK;
      ctx.strokeRect(sx + 340, horizonY - mastH, 24, mastH + 10);
      ctx.fillStyle = '#ff2a85';
      ctx.beginPath();
      ctx.arc(sx + 352, horizonY - mastH - 8, 9 + snarePulse * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Holographic cyan space-deck perspective grid
    this._renderSynthPerspectiveGrid(ctx, songTime, cameraX, beatPhase, kickPulse, 2);
  }

  _renderSkyAndSun(ctx, songTime, cameraX, kickPulse, snarePulse, hatPulse, feverLevel) {
    // Synth-night vertical gradient sky
    const skyGrad = ctx.createLinearGradient(0, 0, 0, H);
    skyGrad.addColorStop(0, CONFIG.COLORS.BG_TOP);
    skyGrad.addColorStop(0.48, feverLevel >= 1 ? '#2b0b57' : CONFIG.COLORS.BG_BOTTOM);
    skyGrad.addColorStop(0.76, feverLevel >= 2 ? '#4c127a' : '#3d0e6b');
    skyGrad.addColorStop(1, '#16072e');
    ctx.fillStyle = skyGrad;
    ctx.fillRect(-40, -40, W + 80, H + 80);

    // Subtle diagonal neon aurora ribbons
    ctx.save();
    ctx.globalAlpha = 0.16 + feverLevel * 0.08 + kickPulse * 0.08;
    const waveOffset = Math.sin(songTime * 1.4) * 35;
    ctx.fillStyle = feverLevel >= 2 ? '#00f0ff' : '#ff2a85';
    ctx.beginPath();
    ctx.moveTo(0, 170 + waveOffset);
    ctx.bezierCurveTo(380, 70 - waveOffset, 860, 260 + waveOffset, W, 120 - waveOffset);
    ctx.lineTo(W, 210 - waveOffset);
    ctx.bezierCurveTo(860, 340 + waveOffset, 380, 150 - waveOffset, 0, 245 + waveOffset);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // Floating Diamond Stars pulsing on Snare & Hat
    for (let i = 0; i < this.stars.length; i++) {
      const st = this.stars[i];
      const sx = (((st.x - cameraX * st.parallax) % (W + 160)) + (W + 160)) % (W + 160) - 80;
      const pulse =
        1 +
        snarePulse * (i % 2 === 0 ? 0.65 : 0.25) +
        hatPulse * 0.25 +
        0.2 * Math.sin(songTime * 4 + st.phase);
      const r = st.size * pulse;

      ctx.save();
      ctx.translate(sx, st.y);
      ctx.fillStyle =
        st.band === 'cyan' ? '#00f0ff' : st.band === 'pink' ? '#ff7eb6' : '#ffe600';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.2;

      ctx.beginPath();
      ctx.moveTo(0, -r);
      ctx.quadraticCurveTo(r * 0.18, -r * 0.18, r, 0);
      ctx.quadraticCurveTo(r * 0.18, r * 0.18, 0, r);
      ctx.quadraticCurveTo(-r * 0.18, r * 0.18, -r, 0);
      ctx.quadraticCurveTo(-r * 0.18, -r * 0.18, 0, -r);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Giant Pulsing Neon Vinyl / Cassette Sun
    const sunX = 780 - ((cameraX * 0.015) % 180);
    const sunY = 262;
    const sunScale = 1 + kickPulse * 0.11;
    const sunR = 148 * sunScale;

    ctx.save();
    ctx.translate(sunX, sunY);

    // Outer ambient neon halo
    const halo = ctx.createRadialGradient(0, 0, sunR * 0.55, 0, 0, sunR * 1.65);
    halo.addColorStop(0, 'rgba(255, 42, 133, 0.48)');
    halo.addColorStop(0.55, 'rgba(255, 159, 28, 0.2)');
    halo.addColorStop(1, 'rgba(255, 42, 133, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, sunR * 1.65, 0, Math.PI * 2);
    ctx.fill();

    // Main sun disc gradient
    const sunGrad = ctx.createLinearGradient(0, -sunR, 0, sunR);
    sunGrad.addColorStop(0, '#ffe600');
    sunGrad.addColorStop(0.45, '#ff7b00');
    sunGrad.addColorStop(0.85, '#ff2a85');
    sunGrad.addColorStop(1, '#b5179e');

    ctx.beginPath();
    ctx.arc(0, 0, sunR, 0, Math.PI * 2);
    ctx.fillStyle = sunGrad;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Synthwave horizontal scan-stripes across lower sun
    ctx.fillStyle = '#260b4e';
    for (let s = 0; s < 5; s++) {
      const sy = sunR * (0.24 + s * 0.145);
      const sh = 4 + s * 2.4;
      const halfChord = Math.sqrt(Math.max(0, sunR * sunR - sy * sy));
      if (halfChord > 6) {
        ctx.fillRect(-halfChord + 3, sy, (halfChord - 3) * 2, sh);
      }
    }

    // Rotating Stylized Vinyl / Cassette Reel Core inside the sun!
    ctx.save();
    ctx.rotate(songTime * 0.85);

    // Vinyl dark ring
    ctx.beginPath();
    ctx.arc(0, 0, sunR * 0.52, 0, Math.PI * 2);
    ctx.fillStyle = '#1b0b36';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Specular vinyl groove arcs
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, sunR * 0.41, -0.5, 0.65);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, sunR * 0.41, Math.PI - 0.5, Math.PI + 0.65);
    ctx.stroke();

    // Cassette reel teeth & hot-pink center label
    ctx.beginPath();
    ctx.arc(0, 0, sunR * 0.25, 0, Math.PI * 2);
    ctx.fillStyle = '#ff2a85';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // 6 cassette sprocket teeth around spindle
    ctx.fillStyle = '#fff6ff';
    for (let k = 0; k < 6; k++) {
      const ka = (k / 6) * Math.PI * 2;
      ctx.save();
      ctx.rotate(ka);
      ctx.fillRect(-3.5, -sunR * 0.18, 7, 8);
      ctx.restore();
    }

    ctx.beginPath();
    ctx.arc(0, 0, sunR * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe600';
    ctx.fill();
    ctx.stroke();

    ctx.restore(); // End reel rotation
    ctx.restore(); // End sun transform
  }

  _renderEqualizerCity(ctx, songTime, cameraX, spectrum, kickPulse, snarePulse) {
    const horizonY = 482;

    // Layer A: Far Silhouette Skyline + Live FFT Equalizer Towers
    const farScroll = cameraX * 0.16;
    const startFarTile = Math.floor((farScroll - 160) / this.farCitySpan);
    const endFarTile = Math.floor((farScroll + W + 160) / this.farCitySpan);

    for (let tile = startFarTile; tile <= endFarTile; tile++) {
      const baseTileX = tile * this.farCitySpan - farScroll;
      for (let i = 0; i < this.farBuildings.length; i++) {
        const b = this.farBuildings[i];
        const bx = baseTileX + b.x;
        if (bx + b.w < -80 || bx > W + 80) continue;

        const eqAmp = this._sampleSpectrum(spectrum, b.specBin, songTime);
        const dynamicH = b.h + eqAmp * 78 + kickPulse * 14;
        const by = horizonY - dynamicH;

        ctx.fillStyle = '#1b0b3a';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.rect(bx, by, b.w, dynamicH + 20);
        ctx.fill();
        ctx.stroke();

        // Top neon equalizer cap bar
        ctx.fillStyle = b.accent;
        ctx.fillRect(bx + 4, by + 4, b.w - 8, 6);

        // Floating peak-hold equalizer brick above building
        const peakY = by - 10 - eqAmp * 26;
        ctx.fillRect(bx + 8, peakY, b.w - 16, 5);
      }
    }

    // Layer B: Mid-Parallax Pop-Neon Buildings with Rooftop Signs & Beat Windows
    const midScroll = cameraX * 0.34;
    const startMidTile = Math.floor((midScroll - 200) / this.midCitySpan);
    const endMidTile = Math.floor((midScroll + W + 200) / this.midCitySpan);

    for (let tile = startMidTile; tile <= endMidTile; tile++) {
      const baseTileX = tile * this.midCitySpan - midScroll;
      for (let i = 0; i < this.midBuildings.length; i++) {
        const b = this.midBuildings[i];
        const bx = baseTileX + b.x;
        if (bx + b.w < -120 || bx > W + 120) continue;

        const eqAmp = this._sampleSpectrum(spectrum, b.specBin + 4, songTime);
        const bh = b.h + eqAmp * 46;
        const by = horizonY - bh + 18;

        ctx.save();
        // Skewed cartoon building silhouette
        ctx.fillStyle = '#25104d';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(bx, horizonY + 25);
        ctx.lineTo(bx + b.tilt * 0.4, by + 10);
        ctx.lineTo(bx + b.w + b.tilt * 0.4, by);
        ctx.lineTo(bx + b.w, horizonY + 25);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Vertical equalizer bars glowing inside building facade
        const cols = 3;
        const pad = 12;
        const colW = (b.w - pad * 2 - (cols - 1) * 6) / cols;
        for (let c = 0; c < cols; c++) {
          const cAmp = this._sampleSpectrum(spectrum, b.specBin + c * 3, songTime);
          const barH = Math.max(12, (bh - 34) * clamp(cAmp * 1.15, 0.15, 0.95));
          const cx = bx + pad + c * (colW + 6);
          const cy = horizonY + 8 - barH;
          ctx.fillStyle = b.accent;
          ctx.globalAlpha = 0.72;
          ctx.fillRect(cx, cy, colW, barH);
        }
        ctx.globalAlpha = 1;

        // Rooftop Neon Signboard
        if (b.hasSign) {
          const sw = Math.min(b.w - 6, 86);
          const sx = bx + (b.w - sw) * 0.5 + b.tilt * 0.4;
          const sy = by - 28 - snarePulse * 4;

          ctx.fillStyle = INK;
          ctx.fillRect(sx + 10, sy + 22, 4, 10);
          ctx.fillRect(sx + sw - 14, sy + 22, 4, 10);

          roundRectPath(ctx, sx, sy, sw, 23, 5);
          ctx.fillStyle = '#140828';
          ctx.fill();
          ctx.lineWidth = 2.6;
          ctx.strokeStyle = b.accent;
          ctx.stroke();

          ctx.font = '900 13px "Chakra Petch", "Arial Black", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = b.accent;
          ctx.fillText(b.signText, sx + sw * 0.5, sy + 12);
        }

        ctx.restore();
      }
    }
  }

  _renderSynthPerspectiveGrid(ctx, songTime, cameraX, beatPhase, kickPulse, feverLevel) {
    const horizonY = 482;
    const bottomY = H + 20;

    // Base horizon floor gradient
    const floorGrad = ctx.createLinearGradient(0, horizonY, 0, bottomY);
    floorGrad.addColorStop(0, '#3a0d63');
    floorGrad.addColorStop(0.35, '#1e0a3d');
    floorGrad.addColorStop(1, '#100521');
    ctx.fillStyle = floorGrad;
    ctx.fillRect(-40, horizonY, W + 80, bottomY - horizonY);

    // Scrolling perspective grid lines
    ctx.save();
    ctx.beginPath();
    ctx.rect(-40, horizonY, W + 80, bottomY - horizonY);
    ctx.clip();

    const gridColor = feverLevel >= 2 ? '#00f0ff' : '#ff2a85';
    ctx.strokeStyle = gridColor;
    ctx.globalAlpha = 0.28 + kickPulse * 0.18;
    ctx.lineWidth = 2;

    const spacing = 84;
    const scrollX = (cameraX * 0.62) % spacing;
    const vanishX = W * 0.5;
    for (let gx = -spacing * 8; gx <= W + spacing * 8; gx += spacing) {
      const xTop = gx - scrollX;
      const dx = xTop - vanishX;
      const xBot = vanishX + dx * 2.55;
      ctx.beginPath();
      ctx.moveTo(xTop, horizonY);
      ctx.lineTo(xBot, bottomY);
      ctx.stroke();
    }

    // Horizontal depth bars pulsing forward on beatPhase
    const rows = 6;
    for (let r = 0; r < rows; r++) {
      const norm = ((r + (1 - beatPhase)) / rows) % 1;
      const py = horizonY + Math.pow(norm, 1.85) * (bottomY - horizonY);
      ctx.globalAlpha = (0.12 + norm * 0.34) * (1 + kickPulse * 0.3);
      ctx.beginPath();
      ctx.moveTo(-40, py);
      ctx.lineTo(W + 40, py);
      ctx.stroke();
    }

    ctx.restore();

    // Glowing horizon laser divider line
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(-40, horizonY - 2, W + 80, 4);
    ctx.fillStyle = INK;
    ctx.fillRect(-40, horizonY + 2, W + 80, 3);
  }

  // ===========================================================================
  // 2. FINALE STAGE, TERRAIN, PITS, PLATFORMS, OBSTACLES & GIANT PIÑATA
  // ===========================================================================

  _renderFinaleStageBackdrop(ctx, levelData, cameraX, songTime, kickPulse, snarePulse) {
    const stageStartX = levelData.stageStartX;
    const finishX = levelData.finishX;
    if (typeof stageStartX !== 'number' || stageStartX > cameraX + W + 300) return;

    const stageEnd = (finishX || stageStartX + 900) + 600;
    if (stageEnd < cameraX - 200) return;

    const groundY = CONFIG.BASE_GROUND_Y;

    ctx.save();

    // Rising sweeping concert spotlights
    const spotColors = [
      'rgba(0, 240, 255, 0.20)',
      'rgba(255, 42, 133, 0.22)',
      'rgba(255, 230, 0, 0.20)',
      'rgba(57, 255, 20, 0.16)'
    ];
    for (let i = 0; i < 6; i++) {
      const lx = stageStartX + 90 + i * 165;
      if (lx < cameraX - 350 || lx > cameraX + W + 350) continue;
      const sway = Math.sin(songTime * 2.3 + i * 1.15) * 145;
      const beamW = 95 + kickPulse * 35;

      const grad = ctx.createLinearGradient(lx, groundY, lx + sway, 20);
      grad.addColorStop(0, spotColors[i % spotColors.length]);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(lx - 18, groundY);
      ctx.lineTo(lx + sway - beamW, 0);
      ctx.lineTo(lx + sway + beamW, 0);
      ctx.lineTo(lx + 18, groundY);
      ctx.closePath();
      ctx.fill();
    }

    // Grand Finale Concert Entrance Arch Banner at stageStartX
    if (stageStartX > cameraX - 300 && stageStartX < cameraX + W + 300) {
      const archH = 290;
      const archY = groundY - archH;

      // Twin truss speaker pillars
      for (const side of [-1, 1]) {
        const px = stageStartX + side * 120 - 18;
        ctx.fillStyle = '#240e4a';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 4.5;
        roundRectPath(ctx, px, archY, 36, archH, 6);
        ctx.fill();
        ctx.stroke();

        // Pulsing speaker cones inside pillar
        for (let s = 0; s < 3; s++) {
          const cy = archY + 55 + s * 76;
          const r = 13 + kickPulse * 3.5;
          ctx.beginPath();
          ctx.arc(px + 18, cy, r, 0, Math.PI * 2);
          ctx.fillStyle = s % 2 === 0 ? '#ff2a85' : '#00f0ff';
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = INK;
          ctx.stroke();
        }
      }

      // Top skewed neon marquee banner
      ctx.save();
      ctx.translate(stageStartX, archY + 8);
      ctx.scale(1 + kickPulse * 0.04, 1 + snarePulse * 0.04);
      roundRectPath(ctx, -152, -28, 304, 56, 12);
      ctx.fillStyle = '#140828';
      ctx.fill();
      ctx.lineWidth = 5;
      ctx.strokeStyle = INK;
      ctx.stroke();

      roundRectPath(ctx, -145, -21, 290, 42, 8);
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffd60a';
      ctx.stroke();

      ctx.font = '900 25px "Bangers", "Impact", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#ffe600';
      ctx.fillText('★ ¡GRAN FINAL! ★', 0, 1);
      ctx.restore();
    }

    ctx.restore();
  }

  _renderTerrainAndPits(ctx, levelData, cameraX, songTime, spectrum, kickPulse) {
    const segments = levelData.groundSegments;
    if (!Array.isArray(segments) || segments.length === 0) return;

    const minVisX = cameraX - 160;
    const maxVisX = cameraX + W + 160;
    const bottomY = H + 70;
    const stageStartX = levelData.stageStartX ?? Infinity;

    // 1. Render glowing danger plasma inside Pit Gaps between ground segments
    for (let i = 0; i < segments.length - 1; i++) {
      const cur = segments[i];
      const next = segments[i + 1];
      const gapX1 = cur.x2;
      const gapX2 = next.x1;
      if (gapX2 <= gapX1 + 2 || gapX2 < minVisX || gapX1 > maxVisX) continue;

      const topY = Math.min(cur.y, next.y);
      const pitGrad = ctx.createLinearGradient(0, topY + 8, 0, bottomY);
      pitGrad.addColorStop(0, 'rgba(255, 30, 86, 0.0)');
      pitGrad.addColorStop(0.35, 'rgba(255, 30, 86, 0.35)');
      pitGrad.addColorStop(1, 'rgba(255, 0, 95, 0.88)');
      ctx.fillStyle = pitGrad;
      ctx.fillRect(gapX1, topY + 8, gapX2 - gapX1, bottomY - topY);

      // Rising warning chevrons inside pit
      ctx.save();
      ctx.strokeStyle = '#ff477e';
      ctx.lineWidth = 3;
      const midGap = (gapX1 + gapX2) * 0.5;
      for (let c = 0; c < 3; c++) {
        const lift = ((songTime * 75 + c * 42) % 115);
        const cy = bottomY - 40 - lift;
        ctx.globalAlpha = clamp(1 - lift / 115, 0, 0.8);
        ctx.beginPath();
        ctx.moveTo(midGap - 18, cy + 10);
        ctx.lineTo(midGap, cy);
        ctx.lineTo(midGap + 18, cy + 10);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. Render stylized cel-shaded Ground Segments
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.x2 < minVisX || seg.x1 > maxVisX) continue;

      const drawX1 = Math.max(seg.x1, minVisX - 80);
      const drawX2 = Math.min(seg.x2, maxVisX + 80);
      const drawW = drawX2 - drawX1;
      if (drawW <= 0) continue;

      const gy = seg.y;
      const gh = bottomY - gy;

      // Subterranean dark violet body fill
      ctx.fillStyle = CONFIG.COLORS.GROUND_FILL;
      ctx.fillRect(drawX1, gy, drawW, gh);

      // Vertical Neon Equalizer Bars inside subterranean fill
      const barStep = 32;
      const firstBarX = Math.ceil((drawX1 + 8) / barStep) * barStep;
      for (let bx = firstBarX; bx < drawX2 - 14; bx += barStep) {
        const binIdx = Math.abs(Math.floor(bx / barStep)) % 36;
        const amp = this._sampleSpectrum(spectrum, binIdx, songTime);
        const barH = 22 + amp * 82 + kickPulse * 14;
        const isStage = bx >= stageStartX;

        ctx.fillStyle = isStage
          ? binIdx % 2 === 0
            ? 'rgba(255, 214, 10, 0.36)'
            : 'rgba(0, 240, 255, 0.34)'
          : binIdx % 2 === 0
            ? 'rgba(255, 42, 133, 0.30)'
            : 'rgba(0, 240, 255, 0.24)';
        roundRectPath(ctx, bx, gy + 22, 14, barH, 4);
        ctx.fill();
      }

      // Beveled cel-shaded mid-band below lip
      ctx.fillStyle = '#2d1659';
      ctx.fillRect(drawX1, gy + 12, drawW, 10);

      // Glowing hot-pink top lip (or checkered stardust floor on Finale Stage!)
      ctx.fillStyle = CONFIG.COLORS.GROUND_TOP;
      ctx.fillRect(drawX1, gy, drawW, 13);

      if (drawX2 > stageStartX) {
        const checkStart = Math.max(drawX1, stageStartX);
        const tileW = 28;
        const firstTile = Math.floor(checkStart / tileW) * tileW;
        for (let tx = firstTile; tx < drawX2; tx += tileW) {
          const cx1 = Math.max(tx, checkStart);
          const cx2 = Math.min(tx + tileW, drawX2);
          if (cx2 <= cx1) continue;
          const tIdx = Math.floor(tx / tileW);
          ctx.fillStyle =
            tIdx % 3 === 0 ? '#ffd60a' : tIdx % 3 === 1 ? '#00f0ff' : '#ff2a85';
          ctx.fillRect(cx1, gy, cx2 - cx1, 13);
        }
      }

      // Crisp white/pink cartoon specular dash highlights along top edge
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      const dashStep = 64;
      const firstDash = Math.ceil(drawX1 / dashStep) * dashStep;
      for (let dx = firstDash; dx < drawX2 - 26; dx += dashStep) {
        ctx.fillRect(dx, gy + 2.5, 22, 3);
      }

      // Thick #12081f cel-shaded ink outlines (top lip, inner lip divider, and cliff walls)
      ctx.strokeStyle = INK;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(drawX1, gy);
      ctx.lineTo(drawX2, gy);
      ctx.stroke();

      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(drawX1, gy + 13);
      ctx.lineTo(drawX2, gy + 13);
      ctx.stroke();

      if (seg.x1 >= drawX1 - 2 && seg.x1 <= drawX2 + 2) {
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(seg.x1, gy);
        ctx.lineTo(seg.x1, bottomY);
        ctx.stroke();
      }
      if (seg.x2 >= drawX1 - 2 && seg.x2 <= drawX2 + 2) {
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(seg.x2, gy);
        ctx.lineTo(seg.x2, bottomY);
        ctx.stroke();
      }
    }
  }

  _renderPlatforms(ctx, platforms, cameraX, songTime, kickPulse) {
    if (!Array.isArray(platforms)) return;
    const minX = cameraX - 120;
    const maxX = cameraX + W + 120;

    for (let i = 0; i < platforms.length; i++) {
      const p = platforms[i];
      if (p.x + p.w < minX || p.x > maxX) continue;

      const ph = Math.max(16, p.h || 18);
      const bob = Math.sin(songTime * 5 + i) * 1.5;
      const py = p.y + bob;

      // Downward cyan plasma hover-thrusters
      const thrusterOffsets = [p.x + 22, p.x + p.w - 22];
      for (const tx of thrusterOffsets) {
        if (tx < p.x + 8 || tx > p.x + p.w - 8) continue;
        const flameH = 16 + kickPulse * 12 + Math.sin(songTime * 28 + tx) * 4;
        const grad = ctx.createLinearGradient(tx, py + ph, tx, py + ph + flameH);
        grad.addColorStop(0, 'rgba(0, 245, 212, 0.9)');
        grad.addColorStop(1, 'rgba(0, 245, 212, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(tx - 10, py + ph - 2);
        ctx.lineTo(tx, py + ph + flameH);
        ctx.lineTo(tx + 10, py + ph - 2);
        ctx.closePath();
        ctx.fill();
      }

      // Hoverboard main body
      roundRectPath(ctx, p.x, py, p.w, ph, 8);
      ctx.fillStyle = '#1b1138';
      ctx.fill();

      // Top glowing #00f5d4 neon deck strip
      roundRectPath(ctx, p.x + 2, py + 1, p.w - 4, ph * 0.56, 6);
      ctx.fillStyle = CONFIG.COLORS.PLATFORM_TOP;
      ctx.fill();

      // Crisp specular highlight
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(p.x + 14, py + 3, Math.max(12, p.w * 0.25), 2.5);

      // Thick cel-shaded outline
      roundRectPath(ctx, p.x, py, p.w, ph, 8);
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
  }

  _renderObstacles(ctx, obstacles, cameraX, songTime, kickPulse, snarePulse) {
    if (!Array.isArray(obstacles)) return;
    const minX = cameraX - 180;
    const maxX = cameraX + W + 180;

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (!obs || obs.broken) continue;
      if (obs.x + obs.w < minX || obs.x > maxX) continue;

      if (obs.type === 'crate') {
        this._drawCrateObstacle(ctx, obs, kickPulse);
      } else if (obs.type === 'crystal_crate') {
        this._drawCrystalCrateObstacle(ctx, obs, songTime, kickPulse);
      } else if (obs.type === 'trampoline') {
        this._drawTrampolineObstacle(ctx, obs, songTime, kickPulse);
      } else if (obs.type === 'low_barrier') {
        this._drawLowBarrierObstacle(ctx, obs, songTime, kickPulse);
      } else if (obs.type === 'high_gate') {
        this._drawHighGateObstacle(ctx, obs, songTime, snarePulse);
      }
    }
  }

  _drawTrampolineObstacle(ctx, obs, songTime, kickPulse) {
    const { x, y, w, h } = obs;
    if (obs.bounceAnim > 0) {
      obs.bounceAnim = Math.max(0, obs.bounceAnim - 0.06);
    }
    const springStretch = Math.sin((obs.bounceAnim || 0) * Math.PI) * 14;
    const padY = y - springStretch;

    ctx.save();
    // Coiled neon spring legs underneath
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 4;
    for (const sx of [x + 14, x + w - 14]) {
      ctx.beginPath();
      ctx.moveTo(sx, y + h);
      ctx.lineTo(sx - 6, y + h * 0.55 - springStretch * 0.4);
      ctx.lineTo(sx + 6, padY + 8);
      ctx.stroke();
    }

    // Base metal plate
    roundRectPath(ctx, x + 4, y + h - 7, w - 8, 7, 3);
    ctx.fillStyle = '#2b134d';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Bouncy glowing cyan-yellow launch pad!
    roundRectPath(ctx, x, padY, w, 12, 6);
    ctx.fillStyle = '#00f5d4';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Upward neon chevrons above pad
    const bob = Math.sin(songTime * 10) * 3;
    ctx.strokeStyle = '#ffe600';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.5 - 9, padY - 5 + bob);
    ctx.lineTo(x + w * 0.5, padY - 13 + bob);
    ctx.lineTo(x + w * 0.5 + 9, padY - 5 + bob);
    ctx.stroke();
    ctx.restore();
  }

  _drawCrystalCrateObstacle(ctx, obs, songTime, kickPulse) {
    const { x, y, w, h } = obs;
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const pulse = 1 + kickPulse * 0.08;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);

    // Shimmering cyan-magenta crystal outer glow
    ctx.fillStyle = 'rgba(0, 240, 255, 0.25)';
    ctx.beginPath();
    ctx.arc(0, 0, w * 0.72, 0, Math.PI * 2);
    ctx.fill();

    // Faceted translucent crystal crate body
    const hw = w * 0.5;
    const hh = h * 0.5;
    roundRectPath(ctx, -hw, -hh, w, h, 9);
    const grad = ctx.createLinearGradient(-hw, -hh, hw, hh);
    grad.addColorStop(0, '#8cf8ff');
    grad.addColorStop(0.5, '#00f0ff');
    grad.addColorStop(1, '#ff7eb6');
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Inner diagonal crystal facets
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-hw + 6, -hh + 14);
    ctx.lineTo(0, -hh + 5);
    ctx.lineTo(hw - 6, -hh + 16);
    ctx.moveTo(-hw + 8, hh - 8);
    ctx.lineTo(hw - 10, -hh + 8);
    ctx.stroke();

    // Spinning glowing star core signifying Special Spin-Flip Charge!
    ctx.rotate(songTime * 3.2);
    this._drawMiniStar(ctx, 0, 0, 12, '#ffffff');

    ctx.restore();
  }

  _drawCrateObstacle(ctx, obs, kickPulse) {
    const { x, y, w, h } = obs;
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    const pulse = 1 + kickPulse * 0.05;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(pulse, pulse);
    ctx.translate(-w * 0.5, -h * 0.5);

    // Chunky orange-neon beat crate body
    roundRectPath(ctx, 0, 0, w, h, 8);
    ctx.fillStyle = CONFIG.COLORS.CRATE;
    ctx.fill();

    // Inner darker recessed panel
    const inset = 7;
    roundRectPath(ctx, inset, inset, w - inset * 2, h - inset * 2, 4);
    ctx.fillStyle = '#cc6b00';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Diagonal comic cross plank stripe
    ctx.beginPath();
    ctx.moveTo(inset + 2, h - inset - 8);
    ctx.lineTo(w - inset - 8, inset + 2);
    ctx.lineTo(w - inset - 2, inset + 8);
    ctx.lineTo(inset + 8, h - inset - 2);
    ctx.closePath();
    ctx.fillStyle = '#ffd166';
    ctx.fill();
    ctx.stroke();

    // Center woofer disc + eighth-note emblem
    const r = Math.min(w, h) * 0.27;
    ctx.beginPath();
    ctx.arc(w * 0.5, h * 0.5, r, 0, Math.PI * 2);
    ctx.fillStyle = '#1b0b38';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.font = `900 ${Math.round(r * 1.35)}px "Fredoka", "Arial Black", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffe600';
    ctx.fillText('♪', w * 0.5, h * 0.5 + 1);

    // Outer thick ink frame + top-left specular highlight
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.fillRect(6, 4, w - 18, 3);

    roundRectPath(ctx, 0, 0, w, h, 8);
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.restore();
  }

  _drawLowBarrierObstacle(ctx, obs, songTime, kickPulse) {
    const { x, y, w, h } = obs;
    const spikeH = Math.min(18, h * 0.34);
    const bodyY = y + spikeH;
    const bodyH = Math.max(14, h - spikeH);

    ctx.save();

    // Danger red-magenta aura pulsing on kicks
    const glowR = 14 + kickPulse * 14;
    ctx.fillStyle = `rgba(255, 30, 86, ${0.22 + kickPulse * 0.2})`;
    roundRectPath(ctx, x - 6, y - 6, w + 12, h + 10, glowR);
    ctx.fill();

    // Spiked crown along top of hazard box
    const spikeCount = Math.max(3, Math.round(w / 18));
    const spikeW = w / spikeCount;
    ctx.beginPath();
    ctx.moveTo(x, bodyY + 3);
    for (let s = 0; s < spikeCount; s++) {
      const sx = x + s * spikeW;
      ctx.lineTo(sx + spikeW * 0.5, y - kickPulse * 4);
      ctx.lineTo(sx + spikeW, bodyY + 3);
    }
    ctx.closePath();
    ctx.fillStyle = '#ff1e56';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Heavy menacing amp body
    roundRectPath(ctx, x, bodyY, w, bodyH, 6);
    ctx.fillStyle = '#29092d';
    ctx.fill();
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Glowing crimson inner amp face
    roundRectPath(ctx, x + 5, bodyY + 5, w - 10, Math.max(8, bodyH - 10), 4);
    ctx.fillStyle = CONFIG.COLORS.BARRIER_DANGER;
    ctx.fill();

    // Thumping subwoofer grill circle
    const gr = Math.min(w, bodyH) * 0.28 * (1 + kickPulse * 0.2);
    ctx.beginPath();
    ctx.arc(x + w * 0.5, bodyY + bodyH * 0.5, gr, 0, Math.PI * 2);
    ctx.fillStyle = '#12081f';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#ffe600';
    ctx.stroke();

    ctx.restore();
  }

  _drawHighGateObstacle(ctx, obs, songTime, snarePulse) {
    const { x, y, w, h } = obs;
    // Floating horizontal laser beam: jump over the top (Space) OR crouch underneath (S)!
    const bottomY = y + h;

    ctx.save();

    // Subtle floating hover glow around the beam
    ctx.fillStyle = 'rgba(181, 23, 158, 0.32)';
    roundRectPath(ctx, x + 6, y + 2, w - 12, h - 4, 6);
    ctx.fill();

    // Crackling horizontal & zigzag laser beams strictly inside [y .. bottomY]
    const beamCount = Math.max(2, Math.min(3, Math.floor(h / 15)));
    for (let b = 0; b < beamCount; b++) {
      const by = y + ((b + 0.5) / beamCount) * h;
      ctx.beginPath();
      ctx.moveTo(x + 12, by);
      const segs = 5;
      for (let s = 1; s < segs; s++) {
        const sx = x + 12 + ((w - 24) * s) / segs;
        const jitter = Math.sin(songTime * 42 + b * 7 + s * 13) * 4;
        ctx.lineTo(sx, clamp(by + jitter, y + 4, bottomY - 4));
      }
      ctx.lineTo(x + w - 12, by);
      ctx.lineWidth = 5 + snarePulse * 2;
      ctx.strokeStyle = CONFIG.COLORS.GATE_LASER;
      ctx.stroke();

      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ff9ef5';
      ctx.stroke();
    }

    // Crisp top & bottom laser hazard boundary lines
    for (const edgeY of [y + 3, bottomY - 3]) {
      ctx.beginPath();
      ctx.moveTo(x + 10, edgeY);
      ctx.lineTo(x + w - 10, edgeY);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#ff2a85';
      ctx.stroke();
    }

    // Sleek floating hover emitter pods flanking left & right (no sky-blocking pylons!)
    ctx.fillStyle = '#2b0f4e';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    roundRectPath(ctx, x, y, 14, h, 5);
    ctx.fill();
    ctx.stroke();
    roundRectPath(ctx, x + w - 14, y, 14, h, 5);
    ctx.fill();
    ctx.stroke();

    // Glowing cyan/pink emitter cores on pods
    ctx.fillStyle = '#ff7eb6';
    ctx.fillRect(x + 4, y + h * 0.35, 6, h * 0.3);
    ctx.fillRect(x + w - 10, y + h * 0.35, 6, h * 0.3);

    // Helpful animated "↓ S" crouch neon prompt floating just in front/under the gate!
    const bob = Math.sin(songTime * 9) * 4;
    const hintX = x - 34;
    const hintY = bottomY + 18 + bob;

    ctx.save();
    ctx.translate(hintX, hintY);
    roundRectPath(ctx, -26, -15, 52, 30, 8);
    ctx.fillStyle = 'rgba(18, 8, 31, 0.88)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = '#00f0ff';
    ctx.stroke();

    ctx.font = '900 16px "Chakra Petch", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#00f0ff';
    ctx.fillText('↓ S', 0, 1);
    ctx.restore();

    ctx.restore();
  }

  _renderBonusTargets(ctx, bonusTargets, cameraX, songTime, kickPulse) {
    if (!Array.isArray(bonusTargets) || bonusTargets.length === 0) return;

    for (let i = 0; i < bonusTargets.length; i++) {
      const bt = bonusTargets[i];
      if (!bt || bt.collected) continue;
      if (bt.x + 90 < cameraX || bt.x - 90 > cameraX + W) continue;

      const bob = Math.sin(songTime * 5.2 + i * 1.7) * 8;
      const cx = bt.x;
      const cy = bt.y + bob;
      const r = (bt.radius || 34) * (1 + kickPulse * 0.12);

      ctx.save();
      ctx.translate(cx, cy);

      // Pulsing golden neon outer halo
      const haloGrad = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, r * 1.9);
      haloGrad.addColorStop(0, 'rgba(255, 214, 10, 0.55)');
      haloGrad.addColorStop(0.6, 'rgba(255, 42, 133, 0.22)');
      haloGrad.addColorStop(1, 'rgba(255, 214, 10, 0)');
      ctx.fillStyle = haloGrad;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
      ctx.fill();

      // Rotating 8-point golden disco star
      ctx.save();
      ctx.rotate(songTime * 1.8);
      ctx.beginPath();
      const spikes = 8;
      for (let s = 0; s < spikes * 2; s++) {
        const a = (s / (spikes * 2)) * Math.PI * 2;
        const rad = s % 2 === 0 ? r : r * 0.54;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = '#ffd60a';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Inner bright core diamond
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.38, 0, Math.PI * 2);
      ctx.fillStyle = '#fff6ff';
      ctx.fill();
      ctx.lineWidth = 2.6;
      ctx.strokeStyle = '#ff2a85';
      ctx.stroke();
      ctx.restore();

      // Floating comic callout badge above star
      ctx.font = '900 13px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.strokeText('★ ¡PREMIO! ★', 0, -r - 12);
      ctx.fillStyle = '#ffe600';
      ctx.fillText('★ ¡PREMIO! ★', 0, -r - 12);

      ctx.restore();
    }
  }

  _renderPinata(ctx, pinata, cameraX, songTime, bpm, kickPulse) {
    if (!pinata) return;
    if (pinata.x < cameraX - 280 || pinata.x > cameraX + W + 280) return;

    const r = pinata.radius || 72;
    const anchorX = pinata.x;
    const anchorY = -30;

    if (pinata.smashed) {
      // Snapped festive tether ribbon swaying after smash!
      const snapSway = Math.sin(songTime * 5) * 18;
      ctx.strokeStyle = '#ffd60a';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.quadraticCurveTo(anchorX + snapSway, pinata.y * 0.45, anchorX + snapSway * 1.3, pinata.y - r * 0.6);
      ctx.stroke();
      return;
    }

    const swayAngle = Math.sin((songTime * bpm) / 60 * Math.PI) * 0.14;
    const ropeLen = Math.max(80, pinata.y - anchorY);
    const px = anchorX + Math.sin(swayAngle) * (ropeLen * 0.18);
    const py = pinata.y + Math.sin(songTime * 6) * 5 - kickPulse * 6;

    ctx.save();

    // Glowing candy suspension rope
    ctx.lineWidth = 8;
    ctx.strokeStyle = INK;
    ctx.beginPath();
    ctx.moveTo(anchorX, anchorY);
    ctx.lineTo(px, py - r * 0.55);
    ctx.stroke();

    ctx.lineWidth = 4;
    ctx.strokeStyle = '#00f0ff';
    ctx.stroke();

    ctx.translate(px, py);
    ctx.rotate(swayAngle);
    const scale = 1 + kickPulse * 0.1;
    ctx.scale(scale, scale);

    // Golden pulsing aura rings behind Piñata
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.28, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 214, 10, 0.20)';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 10]);
    ctx.strokeStyle = '#ffd60a';
    ctx.stroke();
    ctx.setLineDash([]);

    // 7-Pointed Giant Star-Bell Candy Piñata!
    const points = 7;
    const coneColors = ['#ff2a85', '#00f0ff', '#ffd60a', '#39ff14', '#ff9f1c', '#b5179e', '#ff4791'];
    for (let i = 0; i < points; i++) {
      const a = (i / points) * Math.PI * 2 - Math.PI * 0.5;
      const spread = Math.PI / points;
      const tipX = Math.cos(a) * r * 1.22;
      const tipY = Math.sin(a) * r * 1.22;
      const b1x = Math.cos(a - spread * 0.78) * r * 0.52;
      const b1y = Math.sin(a - spread * 0.78) * r * 0.52;
      const b2x = Math.cos(a + spread * 0.78) * r * 0.52;
      const b2y = Math.sin(a + spread * 0.78) * r * 0.52;

      // Fluttering tassels at cone tip
      for (let t = -1; t <= 1; t++) {
        const ta = a + t * 0.25 + Math.sin(songTime * 12 + i + t) * 0.18;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(tipX + Math.cos(ta) * 20, tipY + Math.sin(ta) * 20);
        ctx.lineWidth = 4;
        ctx.strokeStyle = coneColors[(i + t + points) % points];
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(b1x, b1y);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(b2x, b2y);
      ctx.closePath();
      ctx.fillStyle = coneColors[i % coneColors.length];
      ctx.fill();

      // Candy stripe band halfway up cone
      ctx.beginPath();
      ctx.moveTo((b1x + tipX) * 0.5, (b1y + tipY) * 0.5);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo((b2x + tipX) * 0.5, (b2y + tipY) * 0.5);
      ctx.closePath();
      ctx.fillStyle = '#ffe600';
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(b1x, b1y);
      ctx.lineTo(tipX, tipY);
      ctx.lineTo(b2x, b2y);
      ctx.closePath();
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Center Golden Star-Bell Medallion Body
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.56, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.PINATA_GOLD;
    ctx.fill();
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Candy stripes across center sphere
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.44, 0.2, Math.PI - 0.2);
    ctx.lineWidth = 7;
    ctx.strokeStyle = '#ff2a85';
    ctx.stroke();

    // Cool neon shades & cheeky cartoon smile on Piñata!
    ctx.fillStyle = INK;
    roundRectPath(ctx, -24, -13, 20, 13, 3);
    ctx.fill();
    roundRectPath(ctx, 4, -13, 20, 13, 3);
    ctx.fill();
    ctx.fillRect(-4, -9, 8, 4);

    // Specular shine on shades
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(-21, -10, 7, 3);
    ctx.fillRect(7, -10, 7, 3);

    // Cheeky smile
    ctx.beginPath();
    ctx.arc(0, 5, 11, 0.15, Math.PI - 0.15);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.restore();

    // Bouncing "¡BATEA!" comic prompt sticker above Piñata
    ctx.save();
    const promptY = py - r * 1.42 + Math.sin(songTime * 10) * 6;
    ctx.translate(px, promptY);
    ctx.transform(1, 0, -0.14, 1, 0, 0);

    roundRectPath(ctx, -68, -20, 136, 40, 10);
    ctx.fillStyle = '#ff2a85';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.font = '900 24px "Bangers", "Impact", "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 5;
    ctx.strokeStyle = INK;
    ctx.strokeText('¡BATEA! ★', 0, 2);
    ctx.fillStyle = '#ffe600';
    ctx.fillText('¡BATEA! ★', 0, 2);
    ctx.restore();
  }

  // ===========================================================================
  // 3. RHYTHM ENEMIES (COLOR + SILHOUETTE CODED + BATTED COMET STATE)
  // ===========================================================================

  _renderEnemies(ctx, enemyManager, cameraX, songTime, kickPulse, snarePulse) {
    const list =
      enemyManager?.enemies ||
      enemyManager?.activeEnemies ||
      (Array.isArray(enemyManager) ? enemyManager : []);
    if (!list || list.length === 0) return;

    const minX = cameraX - 240;
    const maxX = cameraX + W + 260;

    for (let i = 0; i < list.length; i++) {
      const enemy = list[i];
      if (!enemy || enemy.dead || enemy.active === false || enemy.state === 'dead') continue;
      if (enemy.x < minX || enemy.x > maxX) continue;

      const ex = enemy.x;
      const ey = enemy.y;
      const r = enemy.radius || (enemy.w ? enemy.w * 0.5 : 26);
      const isBatted = enemy.state === 'batted' || Boolean(enemy.batted);
      const telegraph = Number(enemy.telegraph ?? enemy.attackTelegraph ?? 0);

      const primaryColor = this._getEnemyPrimaryColor(enemy);

      // 1. Snare Lancer / Offbeat Lancer Horizontal Laser Sight Telegraph
      if (
        !isBatted &&
        (enemy.type === 'snare_lancer' || enemy.type === 'offbeat_lancer') &&
        (enemy.aimingLaser || telegraph > 0.55)
      ) {
        const dirX = enemy.facing === 1 || (enemy.vx && enemy.vx > 30) ? 1 : -1;
        const laserLen = 580;
        const isOffbeat = enemy.type === 'offbeat_lancer';
        ctx.save();
        const alpha = 0.45 + 0.45 * Math.sin(songTime * 36);
        ctx.globalAlpha = clamp(alpha, 0.25, 0.95);
        ctx.strokeStyle = isOffbeat ? '#c77dff' : CONFIG.COLORS.SNARE_PRIMARY;
        ctx.lineWidth = telegraph > 0.8 ? 4 : 2.5;
        ctx.setLineDash(isOffbeat ? [10, 10] : [16, 10]);
        ctx.beginPath();
        ctx.moveTo(ex + dirX * r * 0.8, ey);
        ctx.lineTo(ex + dirX * laserLen, ey);
        ctx.stroke();
        ctx.setLineDash([]);

        // Lock-on crosshair glint at muzzle
        ctx.beginPath();
        ctx.arc(ex + dirX * (r + 8), ey, 6 + snarePulse * 4, 0, Math.PI * 2);
        ctx.fillStyle = isOffbeat ? '#ffe600' : '#ffffff';
        ctx.fill();
        ctx.restore();
      }

      // 2. Subtle Expanding Telegraph Ring (starts earlier at fast Hardcore BPMs so every beat is readable!)
      const isFastCadence = Boolean(enemyManager?.hardcore) || (enemyManager?.effectiveBeatInterval || 0.5) < 0.42;
      const ringStart = isFastCadence ? 0.22 : 0.45;
      const bangStart = isFastCadence ? 0.55 : 0.72;
      if (!isBatted && telegraph > ringStart) {
        const normT = clamp((telegraph - ringStart) / (1 - ringStart), 0, 1);
        const ringR = r * (1.18 + normT * 0.65);
        ctx.save();
        ctx.globalAlpha = 0.35 + normT * 0.55;
        ctx.beginPath();
        ctx.arc(ex, ey, ringR, 0, Math.PI * 2);
        ctx.lineWidth = 3 + normT * 3;
        ctx.strokeStyle = primaryColor;
        ctx.stroke();

        if (telegraph > bangStart) {
          ctx.font = '900 20px "Bangers", "Arial Black", sans-serif';
          ctx.textAlign = 'center';
          ctx.lineWidth = 4;
          ctx.strokeStyle = INK;
          ctx.strokeText('!', ex, ey - r - 14);
          ctx.fillStyle = '#ffe600';
          ctx.fillText('!', ex, ey - r - 14);
        }
        ctx.restore();
      }

      // 3. Blazing Comet Tail & Bright Neon Halo when BATTED!
      if (isBatted) {
        this._drawBattedCometTrail(ctx, enemy, primaryColor, r);
      }

      // 4. Draw Specific Enemy Cartoon Silhouette
      const freezeJitterX = enemy.freezeShakeTimer > 0 ? Math.sin(songTime * 120) * 3 : 0;
      const glitchOx = Number(enemy.glitchOffsetX ?? enemy.glitchOffset ?? 0);
      const glitchOy = Number(enemy.glitchOffsetY ?? 0);

      ctx.save();
      ctx.translate(ex + freezeJitterX + glitchOx, ey + glitchOy);

      if (isBatted) {
        // Bright neon halo behind spinning body
        ctx.beginPath();
        ctx.arc(0, 0, r * 1.42, 0, Math.PI * 2);
        ctx.fillStyle = primaryColor;
        ctx.globalAlpha = 0.38;
        ctx.fill();
        ctx.globalAlpha = 1;

        const spin = enemy.angle ?? enemy.rotation ?? songTime * 22;
        ctx.rotate(spin);
        const bsx = enemy.squashX ?? 1;
        const bsy = enemy.squashY ?? 1;
        ctx.scale(bsx, bsy);
      } else {
        const beatGlow = Number(enemy.beatFlash || 0);
        if (beatGlow > 0.08) {
          ctx.beginPath();
          ctx.arc(0, 0, r * (1.12 + beatGlow * 0.28), 0, Math.PI * 2);
          ctx.fillStyle = primaryColor;
          ctx.globalAlpha = beatGlow * 0.3;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        const sx = enemy.squashX ?? enemy.scaleX ?? 1;
        const sy = enemy.squashY ?? enemy.scaleY ?? 1;
        ctx.scale(sx, sy);
      }

      switch (enemy.type) {
        case 'kick_hopper':
          this._drawKickHopper(ctx, r, songTime, kickPulse, isBatted);
          break;
        case 'snare_drone':
          this._drawSnareDrone(ctx, r, songTime, snarePulse, isBatted);
          break;
        case 'snare_lancer':
          this._drawSnareLancer(ctx, enemy, r, songTime, snarePulse, isBatted, false);
          break;
        case 'offbeat_lancer':
          this._drawSnareLancer(ctx, enemy, r, songTime, snarePulse, isBatted, true);
          break;
        case 'glitch_gremlin':
          this._drawGlitchGremlin(ctx, r, songTime, isBatted);
          break;
        case 'chaos_pogo':
          this._drawChaosPogo(ctx, r, songTime, isBatted);
          break;
        case 'sky_healer':
          this._drawSkyHealer(ctx, r, songTime, kickPulse, isBatted);
          break;
        case 'hover_turret':
          this._drawHoverTurret(ctx, enemy, r, songTime, kickPulse, isBatted);
          break;
        case 'batted_spike':
          this._drawBattedSpike(ctx, r);
          break;
        case 'green_stomper':
          this._drawKickStomper(ctx, r, songTime, kickPulse, isBatted, true);
          break;
        case 'kick_stomper':
        default:
          this._drawKickStomper(ctx, r, songTime, kickPulse, isBatted, false);
          break;
      }

      ctx.restore();
    }

    // 5. Render enemy-fired rhythm plasma orbs (from hover_turret)
    const projs = enemyManager?.projectiles;
    if (Array.isArray(projs)) {
      for (let i = 0; i < projs.length; i++) {
        const p = projs[i];
        if (!p || p.dead) continue;
        if (p.x + 30 < cameraX || p.x - 30 > cameraX + W) continue;
        ctx.save();
        ctx.translate(p.x, p.y);
        // Outer glowing halo (blazing cyan when deflected back at turret, fiery orange when hostile!)
        ctx.beginPath();
        ctx.arc(0, 0, p.radius * (p.deflected ? 1.85 : 1.55), 0, Math.PI * 2);
        ctx.fillStyle = p.deflected ? 'rgba(0, 240, 255, 0.45)' : 'rgba(255, 80, 30, 0.38)';
        ctx.fill();
        // Core orb
        ctx.beginPath();
        ctx.arc(0, 0, p.radius, 0, Math.PI * 2);
        ctx.fillStyle = p.deflected ? '#00f0ff' : '#ff3864';
        ctx.fill();
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(-2, -2, p.radius * 0.45, 0, Math.PI * 2);
        ctx.fillStyle = p.deflected ? '#ffffff' : '#ffe600';
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _drawSkyHealer(ctx, r, songTime, kickPulse, isBatted) {
    // Winged neon pink & gold heart-angel critter (+1 life when batted!)
    const flap = Math.sin(songTime * 16) * 0.45;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * r * 0.65, -4);
      ctx.rotate(side * (-0.3 + flap));
      ctx.beginPath();
      ctx.ellipse(side * 12, 0, 15, 7, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#fff6ff';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }
    // Glowing golden halo above head
    ctx.strokeStyle = '#ffd60a';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.ellipse(0, -r - 6, 13, 4.5, 0, 0, Math.PI * 2);
    ctx.stroke();

    // Heart-shaped body
    const s = r * 0.92;
    ctx.beginPath();
    ctx.moveTo(0, s * 0.85);
    ctx.bezierCurveTo(-s * 1.35, s * 0.1, -s * 1.15, -s * 1.05, 0, -s * 0.35);
    ctx.bezierCurveTo(s * 1.15, -s * 1.05, s * 1.35, s * 0.1, 0, s * 0.85);
    ctx.closePath();
    ctx.fillStyle = '#ff4791';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // White "+" heal cross emblem
    ctx.fillStyle = '#fff6ff';
    ctx.fillRect(-3.5, -6, 7, 16);
    ctx.fillRect(-8, -1.5, 16, 7);
  }

  _drawHoverTurret(ctx, enemy, r, songTime, kickPulse, isBatted) {
    // Sleek right-side hovering plasma cannon drone!
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.95, 0, Math.PI * 2);
    ctx.fillStyle = '#2d1259';
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Left-facing plasma cannon barrel
    roundRectPath(ctx, -r - 12, -9, 20, 18, 5);
    ctx.fillStyle = '#ff3864';
    ctx.fill();
    ctx.stroke();

    // Glowing charge orb & dotted ground-aiming laser telegraph on beat 1!
    if (enemy.chargingShot && !isBatted) {
      if (typeof enemy.aimShootAngle === 'number') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 42, 133, 0.65)';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([10, 8]);
        ctx.beginPath();
        ctx.moveTo(-r - 14, 0);
        ctx.lineTo(-r - 14 + Math.cos(enemy.aimShootAngle) * 780, Math.sin(enemy.aimShootAngle) * 780);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      const cr = 8 + Math.sin(songTime * 38) * 3;
      ctx.beginPath();
      ctx.arc(-r - 14, 0, cr, 0, Math.PI * 2);
      ctx.fillStyle = '#ffe600';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#ff1e56';
      ctx.stroke();
    }

    // Angry glowing yellow visor eye
    roundRectPath(ctx, -12, -8, 24, 14, 5);
    ctx.fillStyle = '#ffe600';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    if (isBatted) {
      this._drawDizzyEyes(ctx, -5, 5, -1, 4.5);
    } else {
      ctx.fillStyle = '#ff1e56';
      ctx.beginPath();
      ctx.arc(-3, -1, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawBattedSpike(ctx, r) {
    // Spinning spiky neon hazard projectile launched from a batted low_barrier!
    ctx.beginPath();
    const teeth = 8;
    for (let i = 0; i < teeth * 2; i++) {
      const a = (i / (teeth * 2)) * Math.PI * 2;
      const rad = i % 2 === 0 ? r * 1.15 : r * 0.58;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = '#ff1e56';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.35, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe600';
    ctx.fill();
  }

  _getEnemyPrimaryColor(enemy) {
    if (enemy.type === 'offbeat_lancer') {
      return '#c77dff';
    }
    if (enemy.type === 'green_stomper') {
      return '#39ff14';
    }
    if (enemy.band === 'snare' || enemy.type === 'snare_drone' || enemy.type === 'snare_lancer') {
      return CONFIG.COLORS.SNARE_PRIMARY;
    }
    if (enemy.band === 'chaos' || enemy.type === 'glitch_gremlin' || enemy.type === 'chaos_pogo') {
      return CONFIG.COLORS.CHAOS_PRIMARY;
    }
    return CONFIG.COLORS.KICK_PRIMARY;
  }

  _drawBattedCometTrail(ctx, enemy, color, r) {
    const trail = enemy.trail;
    ctx.save();

    if (Array.isArray(trail) && trail.length >= 2) {
      for (let i = 0; i < trail.length - 1; i++) {
        const p0 = trail[i];
        const p1 = trail[i + 1];
        const x0 = Array.isArray(p0) ? p0[0] : p0.x;
        const y0 = Array.isArray(p0) ? p0[1] : p0.y;
        const x1 = Array.isArray(p1) ? p1[0] : p1.x;
        const y1 = Array.isArray(p1) ? p1[1] : p1.y;
        const frac = (i + 1) / trail.length;

        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = r * 1.55 * frac;
        ctx.strokeStyle = color;
        ctx.globalAlpha = frac * 0.65;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.lineWidth = r * 0.65 * frac;
        ctx.strokeStyle = '#ffffff';
        ctx.globalAlpha = frac * 0.85;
        ctx.stroke();
      }
    } else if (enemy.vx || enemy.vy) {
      // Immediate frame-1 velocity flame cone fallback
      const spd = Math.hypot(enemy.vx || 0, enemy.vy || 0) || 1;
      const tx = enemy.x - ((enemy.vx || 0) / spd) * r * 3.6;
      const ty = enemy.y - ((enemy.vy || 0) / spd) * r * 3.6;
      const nx = -((enemy.vy || 0) / spd) * r * 0.85;
      const ny = ((enemy.vx || 0) / spd) * r * 0.85;

      ctx.beginPath();
      ctx.moveTo(enemy.x + nx, enemy.y + ny);
      ctx.lineTo(tx, ty);
      ctx.lineTo(enemy.x - nx, enemy.y - ny);
      ctx.closePath();
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.72;
      ctx.fill();
    }

    ctx.restore();
  }

  _drawDizzyEyes(ctx, leftX, rightX, eyeY, size = 5.5) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3;
    for (const ex of [leftX, rightX]) {
      ctx.beginPath();
      ctx.moveTo(ex - size, eyeY - size);
      ctx.lineTo(ex + size, eyeY + size);
      ctx.moveTo(ex + size, eyeY - size);
      ctx.lineTo(ex - size, eyeY + size);
      ctx.stroke();
    }
  }

  // MAGENTA/GREEN STOMPER: Chunky horned boom-slime (Red = upbeat, Green = downbeat!)
  _drawKickStomper(ctx, r, songTime, kickPulse, isBatted, isGreen = false) {
    const pulse = isBatted ? 1 : 1 + kickPulse * 0.14;
    ctx.scale(pulse, 2 - pulse * 0.92);

    // Curving devilish neon horns
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * r * 0.45, -r * 0.65);
      ctx.quadraticCurveTo(side * r * 1.05, -r * 1.15, side * r * 0.82, -r * 1.32);
      ctx.quadraticCurveTo(side * r * 0.55, -r * 1.05, side * r * 0.2, -r * 0.78);
      ctx.closePath();
      ctx.fillStyle = isGreen ? '#00f5d4' : '#ffe600';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Chunky stomp feet
    ctx.fillStyle = isGreen ? '#168a2e' : '#b5179e';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    roundRectPath(ctx, -r * 0.85, r * 0.62, r * 0.62, r * 0.38, 6);
    ctx.fill();
    ctx.stroke();
    roundRectPath(ctx, r * 0.23, r * 0.62, r * 0.62, r * 0.38, 6);
    ctx.fill();
    ctx.stroke();

    // Wide rounded boom-golem torso
    roundRectPath(ctx, -r * 0.98, -r * 0.85, r * 1.96, r * 1.62, r * 0.68);
    ctx.fillStyle = isGreen ? '#39ff14' : CONFIG.COLORS.KICK_PRIMARY;
    ctx.fill();

    // Specular highlight arc
    ctx.beginPath();
    ctx.arc(-r * 0.36, -r * 0.42, r * 0.28, Math.PI, Math.PI * 1.65);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = isGreen ? '#b7ff9e' : CONFIG.COLORS.KICK_GLOW;
    ctx.stroke();

    roundRectPath(ctx, -r * 0.98, -r * 0.85, r * 1.96, r * 1.62, r * 0.68);
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Face: Angry eyes or X_X dizzy eyes
    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.36, r * 0.36, -r * 0.32, 6);
    } else {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(side * r * 0.36, -r * 0.3, r * 0.21, 0, Math.PI * 2);
        ctx.fillStyle = '#ffe600';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = INK;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(side * r * 0.32, -r * 0.28, r * 0.08, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
      }
      // Heavy V-brow
      ctx.beginPath();
      ctx.moveTo(-r * 0.62, -r * 0.52);
      ctx.lineTo(0, -r * 0.32);
      ctx.lineTo(r * 0.62, -r * 0.52);
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Pulsing Subwoofer Mouth!
    const wooferR = r * (0.36 + kickPulse * 0.12);
    ctx.beginPath();
    ctx.arc(0, r * 0.24, wooferR, 0, Math.PI * 2);
    ctx.fillStyle = '#19082e';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, r * 0.24, wooferR * 0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ff7eb6';
    ctx.fill();
  }

  // MAGENTA KICK 2: Cute-mean round spring-critter with coiled spring legs & antenna
  _drawKickHopper(ctx, r, songTime, kickPulse, isBatted) {
    // Coiled metallic neon spring underneath
    const springStretch = isBatted ? 0.6 : 0.75 + Math.sin(songTime * 14) * 0.22;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(0, r * 0.52);
    ctx.lineTo(-r * 0.34, r * (0.52 + 0.22 * springStretch));
    ctx.lineTo(r * 0.34, r * (0.52 + 0.44 * springStretch));
    ctx.lineTo(-r * 0.28, r * (0.52 + 0.66 * springStretch));
    ctx.lineTo(r * 0.28, r * (0.52 + 0.85 * springStretch));
    ctx.stroke();

    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Bouncing antenna on head
    const antSway = Math.sin(songTime * 16) * 7;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.75);
    ctx.quadraticCurveTo(antSway, -r * 1.1, antSway * 1.3, -r * 1.32);
    ctx.lineWidth = 4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(antSway * 1.3, -r * 1.35, 6 + kickPulse * 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffe600';
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Spherical magenta critter body
    ctx.beginPath();
    ctx.arc(0, -r * 0.05, r * 0.82, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.KICK_PRIMARY;
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Gloss highlight
    ctx.beginPath();
    ctx.ellipse(-r * 0.32, -r * 0.42, r * 0.22, r * 0.11, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffc2dd';
    ctx.fill();

    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.3, r * 0.3, -r * 0.12, 5.5);
    } else {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(side * r * 0.3, -r * 0.12, r * 0.18, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2.8;
        ctx.strokeStyle = INK;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(side * r * 0.26, -r * 0.12, r * 0.08, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
      }

      // Cheeky fanged grin
      ctx.beginPath();
      ctx.arc(0, r * 0.16, r * 0.34, 0.1, Math.PI - 0.1);
      ctx.fillStyle = '#19082e';
      ctx.fill();
      ctx.lineWidth = 2.8;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(-r * 0.2, r * 0.2);
      ctx.lineTo(-r * 0.12, r * 0.36);
      ctx.lineTo(-r * 0.04, r * 0.2);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(r * 0.04, r * 0.2);
      ctx.lineTo(r * 0.12, r * 0.36);
      ctx.lineTo(r * 0.2, r * 0.2);
      ctx.fill();
    }
  }

  // ELECTRIC CYAN SNARE 1: Sharp angular cyber-bat / shuriken flyer
  _drawSnareDrone(ctx, r, songTime, snarePulse, isBatted) {
    const flap = isBatted ? 0.2 : Math.sin(songTime * 28) * 0.48;

    // Flapping angular neon cyber-wings
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.rotate(flap);
      ctx.beginPath();
      ctx.moveTo(r * 0.35, -r * 0.1);
      ctx.lineTo(r * 1.48, -r * 0.72);
      ctx.lineTo(r * 1.18, r * 0.08);
      ctx.lineTo(r * 1.36, r * 0.45);
      ctx.lineTo(r * 0.45, r * 0.28);
      ctx.closePath();
      ctx.fillStyle = CONFIG.COLORS.SNARE_PRIMARY;
      ctx.fill();
      ctx.lineWidth = 3.8;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }

    // Diamond shuriken core chassis
    const coreScale = 1 + snarePulse * 0.14;
    ctx.save();
    ctx.scale(coreScale, coreScale);
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.92);
    ctx.lineTo(r * 0.78, 0);
    ctx.lineTo(0, r * 0.86);
    ctx.lineTo(-r * 0.78, 0);
    ctx.closePath();
    ctx.fillStyle = '#18244a';
    ctx.fill();
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Inner electric cyan trim
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.65);
    ctx.lineTo(r * 0.54, 0);
    ctx.lineTo(0, r * 0.6);
    ctx.lineTo(-r * 0.54, 0);
    ctx.closePath();
    ctx.fillStyle = CONFIG.COLORS.SNARE_PRIMARY;
    ctx.fill();

    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.22, r * 0.22, 0, 5);
    } else {
      // Glowing hot-pink cyber visor slit
      ctx.beginPath();
      ctx.moveTo(-r * 0.46, -r * 0.1);
      ctx.lineTo(0, r * 0.08);
      ctx.lineTo(r * 0.46, -r * 0.1);
      ctx.lineTo(0, -r * 0.24);
      ctx.closePath();
      ctx.fillStyle = '#ff2a85';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
    ctx.restore();
  }

  // ELECTRIC CYAN SNARE 2 (and ELECTRIC VIOLET OFFBEAT LANCER): Sleek triangular mecha-dart spaceship
  _drawSnareLancer(ctx, enemy, r, songTime, snarePulse, isBatted, isOffbeat = false) {
    const dir = !isBatted && (enemy.facing === 1 || (enemy.vx && enemy.vx > 30)) ? 1 : -1;
    ctx.save();
    if (dir === 1) ctx.scale(-1, 1); // Base art faces left (-X) toward Michi

    // Rear jet exhaust flame
    if (!isBatted) {
      const jetLen = r * (0.85 + snarePulse * 0.65 + Math.sin(songTime * 40) * 0.2);
      ctx.beginPath();
      ctx.moveTo(r * 0.85, -r * 0.28);
      ctx.lineTo(r * 0.85 + jetLen, 0);
      ctx.lineTo(r * 0.85, r * 0.28);
      ctx.closePath();
      ctx.fillStyle = isOffbeat ? '#00f0ff' : '#ff2a85';
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(r * 0.85, -r * 0.14);
      ctx.lineTo(r * 0.85 + jetLen * 0.65, 0);
      ctx.lineTo(r * 0.85, r * 0.14);
      ctx.closePath();
      ctx.fillStyle = '#ffe600';
      ctx.fill();
    }

    // Swept dorsal & ventral cyber fins
    ctx.fillStyle = isOffbeat ? '#7b2cbf' : '#0096c7';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.8;
    ctx.beginPath();
    ctx.moveTo(-r * 0.1, -r * 0.35);
    ctx.lineTo(r * 0.92, -r * 0.92);
    ctx.lineTo(r * 0.72, -r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-r * 0.1, r * 0.35);
    ctx.lineTo(r * 0.92, r * 0.86);
    ctx.lineTo(r * 0.72, r * 0.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Sleek triangular dart fuselage
    ctx.beginPath();
    ctx.moveTo(-r * 1.32, 0);
    ctx.lineTo(r * 0.92, -r * 0.56);
    ctx.lineTo(r * 0.72, 0);
    ctx.lineTo(r * 0.92, r * 0.56);
    ctx.closePath();
    ctx.fillStyle = isOffbeat ? '#c77dff' : CONFIG.COLORS.SNARE_PRIMARY;
    ctx.fill();
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Crisp specular nose highlight
    ctx.beginPath();
    ctx.moveTo(-r * 1.1, 0);
    ctx.lineTo(r * 0.5, -r * 0.36);
    ctx.lineTo(r * 0.4, -r * 0.18);
    ctx.closePath();
    ctx.fillStyle = isOffbeat ? '#f3d9ff' : '#d4fcff';
    ctx.fill();

    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.2, r * 0.25, 0, 5);
    } else {
      // Aggressive glowing mecha eye (cyan on offbeat violet ship, yellow on cyan ship)
      ctx.beginPath();
      ctx.moveTo(-r * 0.55, -r * 0.04);
      ctx.lineTo(r * 0.05, -r * 0.22);
      ctx.lineTo(r * 0.02, r * 0.1);
      ctx.closePath();
      ctx.fillStyle = isOffbeat ? '#00f0ff' : '#ffe600';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    ctx.restore();
  }

  // ACID YELLOW CHAOS 1: Jagged pixel-horned imp with RGB chromatic split & mischievous grin
  _drawGlitchGremlin(ctx, r, songTime, isBatted) {
    const jitterX = isBatted ? 0 : Math.round(Math.sin(songTime * 37) * 3.5);
    const jitterY = isBatted ? 0 : Math.round(Math.cos(songTime * 29) * 2.5);

    const traceImp = () => {
      ctx.beginPath();
      ctx.moveTo(-r * 0.85, -r * 1.12); // Left jagged pixel horn
      ctx.lineTo(-r * 0.32, -r * 0.62);
      ctx.lineTo(0, -r * 0.85);
      ctx.lineTo(r * 0.32, -r * 0.62);
      ctx.lineTo(r * 0.92, -r * 1.18);  // Right jagged pixel horn
      ctx.lineTo(r * 0.82, -r * 0.15);
      ctx.lineTo(r * 1.02, r * 0.25);
      ctx.lineTo(r * 0.68, r * 0.82);
      ctx.lineTo(0, r * 0.64);
      ctx.lineTo(-r * 0.68, r * 0.82);
      ctx.lineTo(-r * 0.98, r * 0.22);
      ctx.lineTo(-r * 0.78, -r * 0.18);
      ctx.closePath();
    };

    // Chromatic RGB split silhouettes!
    if (!isBatted) {
      ctx.save();
      ctx.translate(-5 - jitterX, jitterY);
      traceImp();
      ctx.fillStyle = 'rgba(255, 42, 133, 0.72)';
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(5 + jitterX, -jitterY);
      traceImp();
      ctx.fillStyle = 'rgba(0, 240, 255, 0.72)';
      ctx.fill();
      ctx.restore();
    }

    // Main Acid Yellow Imp Body
    ctx.save();
    ctx.translate(jitterX * 0.5, 0);
    traceImp();
    ctx.fillStyle = CONFIG.COLORS.CHAOS_PRIMARY;
    ctx.fill();
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.32, r * 0.32, -r * 0.12, 5.5);
    } else {
      // Asymmetric manic neon-green pixel eyes
      ctx.fillStyle = CONFIG.COLORS.CHAOS_SECONDARY;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.6;
      ctx.fillRect(-r * 0.52, -r * 0.28, r * 0.34, r * 0.28);
      ctx.strokeRect(-r * 0.52, -r * 0.28, r * 0.34, r * 0.28);

      ctx.beginPath();
      ctx.arc(r * 0.34, -r * 0.14, r * 0.21, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = INK;
      ctx.fillRect(-r * 0.4, -r * 0.18, 5, 5);
      ctx.fillRect(r * 0.31, -r * 0.17, 5, 5);

      // Sawtooth mischievous grin
      ctx.beginPath();
      ctx.moveTo(-r * 0.5, r * 0.24);
      ctx.lineTo(-r * 0.25, r * 0.45);
      ctx.lineTo(0, r * 0.26);
      ctx.lineTo(r * 0.25, r * 0.45);
      ctx.lineTo(r * 0.5, r * 0.24);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Floating pixel glitch artifacts
    if (!isBatted) {
      ctx.fillStyle = CONFIG.COLORS.CHAOS_SECONDARY;
      ctx.fillRect(-r * 1.15, -r * 0.35 + jitterY * 2, 9, 5);
      ctx.fillStyle = '#ff2a85';
      ctx.fillRect(r * 0.9, r * 0.4 - jitterY * 2, 11, 5);
    }
    ctx.restore();
  }

  // ACID YELLOW CHAOS 2: Hazard-striped yellow bomb-imp bouncing on a glowing green pogo stick
  _drawChaosPogo(ctx, r, songTime, isBatted) {
    // Glowing Neon Green Pogo Stick
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.3);
    ctx.lineTo(0, r * 1.25);
    ctx.stroke();

    ctx.strokeStyle = CONFIG.COLORS.CHAOS_SECONDARY;
    ctx.lineWidth = 4;
    ctx.stroke();

    // Pogo handlebars & foot pegs
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(-r * 0.48, r * 0.65);
    ctx.lineTo(r * 0.48, r * 0.65);
    ctx.stroke();

    // Pogo rubber bounce tip
    ctx.beginPath();
    ctx.arc(0, r * 1.25, 6, 0, Math.PI * 2);
    ctx.fillStyle = '#ff2a85';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Bomb-imp round body
    ctx.beginPath();
    ctx.arc(0, -r * 0.08, r * 0.78, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.CHAOS_PRIMARY;
    ctx.fill();

    // Clip hazard diagonal black stripes onto lower bomb belly
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, -r * 0.08, r * 0.76, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = INK;
    for (let sx = -r * 1.4; sx < r * 1.4; sx += 18) {
      ctx.beginPath();
      ctx.moveTo(sx, r * 0.12);
      ctx.lineTo(sx + 9, r * 0.12);
      ctx.lineTo(sx - 5, r * 0.8);
      ctx.lineTo(sx - 14, r * 0.8);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.beginPath();
    ctx.arc(0, -r * 0.08, r * 0.78, 0, Math.PI * 2);
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Sizzling bomb fuse on top
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.86);
    ctx.quadraticCurveTo(r * 0.25, -r * 1.2, r * 0.42, -r * 1.15);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    const sparkR = 5 + Math.sin(songTime * 35) * 2.5;
    ctx.beginPath();
    ctx.arc(r * 0.45, -r * 1.15, sparkR, 0, Math.PI * 2);
    ctx.fillStyle = '#39ff14';
    ctx.fill();

    // Manic Goggles or Dizzy Eyes
    if (isBatted) {
      this._drawDizzyEyes(ctx, -r * 0.28, r * 0.28, -r * 0.2, 5.5);
    } else {
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(side * r * 0.28, -r * 0.2, r * 0.22, 0, Math.PI * 2);
        ctx.fillStyle = '#39ff14';
        ctx.fill();
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = INK;
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(side * r * 0.28, -r * 0.2, r * 0.08, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
      }
    }
  }

  // ===========================================================================
  // 4. PROTAGONIST ("MICHI BATEADOR" — STREET KITTY WITH NEON SCARF & BAT)
  // ===========================================================================

  _renderPlayer(ctx, player, combat, levelData, songTime, kickPulse, feverLevel) {
    const px = player.x;
    const feetY = player.y; // IMPORTANT: player.x is center X, player.y is FEET Y!

    const crouching = Boolean(player.crouching || player.isCrouching);
    const hurtTimer = Number(player.hurtTimer || 0);
    const invulnTimer = Number(player.invulnTimer || 0);
    const victory = Boolean(player.victory);
    const onGround = player.onGround ?? player.grounded ?? true;
    const vx = Number(player.vx || 0);
    const vy = Number(player.vy || 0);

    // Clean high-frequency arcade blink during post-hit invulnerability
    if (invulnTimer > 0 && hurtTimer <= 0) {
      if (Math.floor(invulnTimer * 18) % 2 === 1) {
        return;
      }
    }

    const facing = player.facing === -1 || player.facing === 'left' ? -1 : 1;
    const aimDir = player.aimDir || (crouching ? 'down_crouch' : facing === -1 ? 'left' : 'right');
    const swingTimer = Number(
      player.swingVisualTimer ?? combat?.swingVisualTimer ?? player.swingTimer ?? 0
    );
    const swingDir = player.swingDir ?? combat?.swingDir ?? aimDir;

    // 1. Ground Drop Shadow for crisp platforming spatial readability
    if (levelData && typeof levelData.getGroundYAt === 'function') {
      const gy = levelData.getGroundYAt(px);
      if (typeof gy === 'number' && gy >= feetY - 4) {
        const dist = clamp(gy - feetY, 0, 240);
        const shadowScale = 1 - (dist / 240) * 0.62;
        ctx.save();
        ctx.fillStyle = 'rgba(12, 4, 24, 0.48)';
        ctx.beginPath();
        ctx.ellipse(px, gy + 3, 25 * shadowScale, 6 * shadowScale, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2. Flowing Magenta Neon Scarf (world-space ribbon behind Michi)
    const neckY = feetY - (crouching ? 20 : 38);
    this._drawMichiScarf(ctx, player, px, neckY, facing, songTime, feverLevel);

    // 3. Fever / Overdrive, Crystal Special Charge & Hold-Click Charge Ring!
    if (player.isCharging && player.chargeProgress > 0.12) {
      ctx.save();
      const cy = feetY - (crouching ? 18 : 32);
      const r = 45;
      ctx.beginPath();
      ctx.arc(px, cy, r, -Math.PI * 0.5, -Math.PI * 0.5 + Math.PI * 2 * player.chargeProgress);
      ctx.lineWidth = player.chargeReady ? 7 : 5;
      ctx.strokeStyle = player.chargeReady ? '#ffe600' : '#00f0ff';
      ctx.stroke();
      if (player.chargeReady) {
        ctx.beginPath();
        ctx.arc(px, cy, r + 5 + Math.sin(songTime * 34) * 3, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(0, 240, 255, 0.75)';
        ctx.lineWidth = 3;
        ctx.stroke();
      }
      ctx.restore();
    }
    if (player.waveCharge || player.specialCharge || (player.trampolineSpecialReady && !onGround)) {
      ctx.save();
      const cy = feetY - (crouching ? 18 : 32);
      const hasComboMega = Boolean(
        player.waveCharge && (player.chargeReady || (player.trampolineSpecialReady && !onGround))
      );
      ctx.strokeStyle = hasComboMega ? '#ff2a85' : '#00f0ff';
      ctx.lineWidth = hasComboMega ? 4.5 : 3.5;
      ctx.setLineDash(player.waveCharge ? [12, 5] : [8, 6]);
      ctx.beginPath();
      ctx.arc(px, cy, 42 + Math.sin(songTime * 14) * 3, songTime * 4, songTime * 4 + Math.PI * 2);
      ctx.stroke();
      if (player.waveCharge) {
        ctx.strokeStyle = hasComboMega ? '#ffe600' : '#8cf8ff';
        ctx.lineWidth = 2.5;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(px, cy, 48 + Math.cos(songTime * 16) * 2.5, -songTime * 3, -songTime * 3 + Math.PI * 1.25);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.restore();
    }
    if (feverLevel >= 1) {
      ctx.save();
      const auraColor = feverLevel >= 2 ? 'rgba(0, 240, 255, 0.25)' : 'rgba(255, 42, 133, 0.24)';
      const cy = feetY - (crouching ? 18 : 32);
      ctx.beginPath();
      ctx.arc(px, cy, 38 + kickPulse * 8, 0, Math.PI * 2);
      ctx.fillStyle = auraColor;
      ctx.fill();
      ctx.restore();
    }

    // 4. Directional Aim Chevron Indicator (supports 360° Mouse Aim AND 8-Way Keyboard Aim!)
    if (!victory) {
      this._drawAimChevron(
        ctx,
        px,
        feetY - (crouching ? 18 : 34),
        aimDir,
        feverLevel,
        songTime,
        typeof player.aimAngle === 'number' && Number.isFinite(player.aimAngle) ? player.aimAngle : null
      );
    }

    // 5. Squash-and-Stretch Character Transform anchored at (px, feetY)
    let sx = Number(player.squashX ?? player.scaleX ?? 1);
    let sy = Number(player.squashY ?? player.scaleY ?? 1);
    if (sx === 1 && sy === 1) {
      if (!onGround) {
        const airStretch = clamp(Math.abs(vy) / 1400, 0, 0.16);
        sx = 1 - airStretch * 0.65;
        sy = 1 + airStretch;
      } else if (crouching) {
        sx = 1.12;
        sy = 0.92;
      } else {
        // Gentle idle/run beat bounce
        sx = 1 + kickPulse * 0.04;
        sy = 1 - kickPulse * 0.03;
      }
    }

    ctx.save();
    ctx.translate(px, feetY);
    if (victory) {
      const hop = Math.abs(Math.sin(songTime * 9)) * 16;
      ctx.translate(0, -hop);
    }
    // Tight 360° forward somersault during Crystal Special "Giro Miau"!
    if ((player.spinFlipTimer || 0) > 0) {
      const p = 1 - clamp(player.spinFlipTimer / CONFIG.BAT.VISUAL_TIME, 0, 1);
      const midY = crouching ? -18 : -32;
      ctx.translate(0, midY);
      ctx.rotate(facing * p * Math.PI * 2);
      ctx.translate(0, -midY);
    }
    ctx.scale(facing * sx, sy);

    // Tail: ONLY Gato Michi (curved cat tail) and Perro Punk (pointy Shiba tail) have tails!
    const activeChar = player.character || this.character || 'michi';
    if (activeChar === 'michi') {
      // Bouncy S-Curved Cat Tail (white fur + hot-pink dipped tip)
      const tailWag = Math.sin(songTime * 11) * (crouching ? 4 : 9);
      const tailBaseY = crouching ? -10 : -18;
      ctx.lineWidth = 11;
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.moveTo(-10, tailBaseY);
      ctx.bezierCurveTo(-28, tailBaseY - 4, -26, tailBaseY - 26 + tailWag, -38, tailBaseY - 22 + tailWag);
      ctx.stroke();

      ctx.lineWidth = 6;
      ctx.strokeStyle = CONFIG.COLORS.KITTY_FUR;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(-38, tailBaseY - 22 + tailWag, 5, 0, Math.PI * 2);
      ctx.fillStyle = CONFIG.COLORS.KITTY_ACCENT;
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    } else if (activeChar === 'dog') {
      // Pointy wagging Punk Shiba Dog Tail (golden-tan + cream pointy tip)
      const dogWag = Math.sin(songTime * 16) * (crouching ? 0.16 : 0.28);
      const tailBaseY = crouching ? -11 : -19;
      ctx.save();
      ctx.translate(-11, tailBaseY);
      ctx.rotate(-0.42 + dogWag);
      // Pointy triangular-curved dog tail silhouette
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.quadraticCurveTo(-14, 1, -26, -12);
      ctx.quadraticCurveTo(-10, -10, 0, -4);
      ctx.closePath();
      ctx.fillStyle = '#f4a261';
      ctx.fill();
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Cream pointy tip highlight
      ctx.beginPath();
      ctx.moveTo(-15, -4);
      ctx.lineTo(-26, -12);
      ctx.lineTo(-14, -9);
      ctx.closePath();
      ctx.fillStyle = '#fff1d6';
      ctx.fill();
      ctx.restore();
    }

    // Angel Wings on Michi's back when an air-jump is available (flaps dramatically on use!)
    const airJumpsCount = Number(player.airJumps || 0);
    const wingFlapTimer = Number(player.wingFlapTimer || 0);
    if (airJumpsCount > 0 || wingFlapTimer > 0) {
      const flapProg = wingFlapTimer > 0 ? clamp(1 - wingFlapTimer / 0.30, 0, 1) : 0;
      const flapAngle =
        wingFlapTimer > 0
          ? -0.75 + Math.sin(flapProg * Math.PI) * 1.45
          : -0.22 + Math.sin(songTime * 10) * 0.14;
      const wingScale = wingFlapTimer > 0 ? 1.18 + Math.sin(flapProg * Math.PI) * 0.28 : 1.0;
      const wingAlpha = airJumpsCount > 0 ? 1.0 : clamp(wingFlapTimer / 0.18, 0, 1);
      const wingAnchorX = -10;
      const wingAnchorY = crouching ? -18 : -29;

      ctx.save();
      ctx.globalAlpha = wingAlpha;
      // Draw far wing slightly higher/smaller behind, then near wing in front
      const wingSpecs = [
        { ox: -3, oy: -4, rotOff: -0.22, sc: 0.84, fill: '#d6f8ff' },
        { ox: 0, oy: 0, rotOff: 0, sc: 1.0, fill: '#ffffff' }
      ];
      for (const ws of wingSpecs) {
        ctx.save();
        ctx.translate(wingAnchorX + ws.ox, wingAnchorY + ws.oy);
        ctx.rotate(flapAngle + ws.rotOff);
        ctx.scale(wingScale * ws.sc, wingScale * ws.sc);
        // Soft angelic cyan-gold glow
        ctx.fillStyle = 'rgba(0, 240, 255, 0.28)';
        ctx.beginPath();
        ctx.ellipse(-19, -5, 22, 13, -0.2, 0, Math.PI * 2);
        ctx.fill();

        // Layered feathered angel wing silhouette
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.quadraticCurveTo(-14, -22, -36, -18);
        ctx.quadraticCurveTo(-28, -8, -32, -5);
        ctx.quadraticCurveTo(-20, -2, -26, 4);
        ctx.quadraticCurveTo(-14, 5, -18, 10);
        ctx.quadraticCurveTo(-6, 9, 0, 6);
        ctx.closePath();
        ctx.fillStyle = ws.fill;
        ctx.fill();
        ctx.lineWidth = 3.2;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Cyan feather accent rib
        ctx.strokeStyle = '#00f0ff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(-4, -1);
        ctx.quadraticCurveTo(-16, -11, -28, -11);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    if (crouching) {
      // --- SLEEK AERODYNAMIC SLIDE / CROUCH POSE (~34px tall) ---
      // Skid sparks behind sneakers when sliding fast!
      if (onGround && Math.abs(vx) > 60) {
        ctx.fillStyle = '#00f0ff';
        ctx.beginPath();
        ctx.arc(-24, -3, 3 + (songTime * 30) % 4, 0, Math.PI * 2);
        ctx.fill();
      }

      // Outstretched slide sneakers
      roundRectPath(ctx, 4, -10, 18, 10, 5);
      ctx.fillStyle = CONFIG.COLORS.KITTY_ACCENT;
      ctx.fill();
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = INK;
      ctx.stroke();

      roundRectPath(ctx, -20, -9, 15, 9, 4);
      ctx.fillStyle = '#25104a';
      ctx.fill();
      ctx.stroke();

      // Low crouched hoodie torso
      roundRectPath(ctx, -16, -22, 30, 15, 7);
      ctx.fillStyle = '#25104a';
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(-10, -16, 18, 3.5);

      // Tucked cat head at y = -22 (top around -36)
      this._drawMichiHead(ctx, 4, -23, true, hurtTimer, feverLevel, victory, songTime, player.lives);
    } else {
      // --- STANDING / RUNNING / JUMPING POSE (~62px tall) ---
      const cyclePhase = typeof player.runCycle === 'number' ? player.runCycle : songTime * 22;
      const runCycle = onGround && Math.abs(vx) > 25 ? Math.sin(cyclePhase) * 7 : 0;
      const airTuck = onGround ? 0 : -4;

      // Left & Right Street Sneakers
      for (const leg of [-1, 1]) {
        const lx = leg * 7 + (leg === 1 ? runCycle : -runCycle);
        const ly = -11 + airTuck * (leg === 1 ? 1 : 0.4);
        roundRectPath(ctx, lx - 8, ly, 16, 11, 5);
        ctx.fillStyle = leg === 1 ? CONFIG.COLORS.KITTY_ACCENT : '#b5179e';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(lx - 7, ly + 7, 14, 3);
        roundRectPath(ctx, lx - 8, ly, 16, 11, 5);
        ctx.lineWidth = 3.4;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }

      // Oversized Pop-Neon Street Hoodie Torso
      roundRectPath(ctx, -14, -36, 28, 26, 9);
      ctx.fillStyle = '#25104a';
      ctx.fill();
      ctx.lineWidth = 3.8;
      ctx.strokeStyle = INK;
      ctx.stroke();

      // Neon cyan & pink chest stripe
      ctx.fillStyle = '#00f0ff';
      ctx.fillRect(-11, -26, 22, 4);
      ctx.fillStyle = CONFIG.COLORS.KITTY_ACCENT;
      ctx.fillRect(-11, -22, 22, 3);

      // Cute Chibi Cat Head centered at (1, -46) -> top ears reach ~ -64
      this._drawMichiHead(ctx, 1, -46, false, hurtTimer, feverLevel, victory, songTime, player.lives);
    }

    // 6. Oversized Cel-Shaded Slugger Baseball Bat!
    this._drawMichiBat(
      ctx,
      crouching,
      facing,
      swingTimer,
      swingDir,
      feverLevel,
      victory,
      songTime
    );

    // 7. Stacked Air-Jump Badge when > 1 extra air-jump banked
    if ((player.airJumps || 0) > 1) {
      ctx.save();
      ctx.scale(facing, 1); // Keep text unmirrored
      ctx.font = '900 14px "Chakra Petch", sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      const badgeX = -26 * facing;
      const badgeY = crouching ? -40 : -62;
      ctx.strokeText(`🪽+${player.airJumps}`, badgeX, badgeY);
      ctx.fillStyle = '#00f0ff';
      ctx.fillText(`🪽+${player.airJumps}`, badgeX, badgeY);
      ctx.restore();
    }

    ctx.restore();
  }

  _renderCombatWaves(ctx, waves, songTime) {
    for (let i = 0; i < waves.length; i++) {
      const w = waves[i];
      if (!w || w.dead) continue;

      if (w.type === 'radial') {
        // 360° Full-Screen Mega Wave shockwave ring!
        const frac = clamp(w.radius / Math.max(1, w.maxRadius), 0, 1);
        const alpha = clamp(1 - frac * 0.65, 0.25, 1);
        ctx.save();
        ctx.translate(w.x, w.y);

        // Outer neon cyan blast ring
        ctx.globalAlpha = alpha * 0.5;
        ctx.beginPath();
        ctx.arc(0, 0, w.radius, 0, Math.PI * 2);
        ctx.lineWidth = 38 * (1 - frac * 0.45);
        ctx.strokeStyle = '#00f0ff';
        ctx.stroke();

        // Mid hot-magenta ring
        ctx.globalAlpha = alpha * 0.85;
        ctx.beginPath();
        ctx.arc(0, 0, Math.max(4, w.radius - 10), 0, Math.PI * 2);
        ctx.lineWidth = 16 * (1 - frac * 0.3);
        ctx.strokeStyle = '#ff2a85';
        ctx.stroke();

        // Crisp blazing white-gold leading edge
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(0, 0, w.radius + 4, 0, Math.PI * 2);
        ctx.lineWidth = 6;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.restore();
      } else {
        // Directional Crescent Energy Wave!
        const alpha = clamp(w.life / 0.22, 0, 1);
        const r = w.radius || 64;
        ctx.save();
        ctx.translate(w.x, w.y);
        ctx.rotate(w.angle || 0);
        ctx.globalAlpha = alpha;

        // Soft cyan energy wake behind crescent
        ctx.fillStyle = 'rgba(0, 240, 255, 0.30)';
        ctx.beginPath();
        ctx.arc(-10, 0, r * 1.15, -Math.PI * 0.48, Math.PI * 0.48);
        ctx.closePath();
        ctx.fill();

        // Bold outer neon crescent blade
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI * 0.46, Math.PI * 0.46);
        ctx.quadraticCurveTo(r * 0.22, 0, Math.cos(-Math.PI * 0.46) * r, Math.sin(-Math.PI * 0.46) * r);
        ctx.closePath();
        const grad = ctx.createLinearGradient(-r * 0.2, -r, r, r);
        grad.addColorStop(0, '#8cf8ff');
        grad.addColorStop(0.5, '#00f0ff');
        grad.addColorStop(1, '#ff2a85');
        ctx.fillStyle = grad;
        ctx.fill();
        ctx.lineWidth = 4;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Blazing white leading arc + shimmer
        ctx.beginPath();
        ctx.arc(4, 0, r * 0.92, -Math.PI * 0.38, Math.PI * 0.38);
        ctx.lineWidth = 5 + Math.sin(songTime * 40) * 1.5;
        ctx.strokeStyle = '#ffffff';
        ctx.stroke();

        ctx.restore();
      }
    }
  }

  _renderInteractiveTutorialBanner(ctx, ts, songTime) {
    if (!ts || !ts.title) return;
    const isCleared = Boolean(ts.stepCleared);
    const boxW = 860;
    const hasChecks = Array.isArray(ts.checks) && ts.checks.length > 0;
    const boxH = hasChecks ? 104 : 78;
    const bx = (W - boxW) * 0.5;
    const by = 78;

    ctx.save();
    // Main panel
    roundRectPath(ctx, bx, by, boxW, boxH, 16);
    ctx.fillStyle = isCleared ? 'rgba(10, 46, 30, 0.92)' : 'rgba(16, 7, 34, 0.92)';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = isCleared ? '#39ff14' : '#00f0ff';
    ctx.stroke();

    // Top thin progress bar across all steps
    const total = Math.max(1, ts.totalSteps || 10);
    const stepNum = Math.min(total, (ts.stepIndex || 0) + (isCleared ? 1 : 0));
    const progW = ((boxW - 36) * stepNum) / total;
    roundRectPath(ctx, bx + 18, by + 10, boxW - 36, 5, 3);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fill();
    if (progW > 2) {
      roundRectPath(ctx, bx + 18, by + 10, progW, 5, 3);
      ctx.fillStyle = isCleared ? '#39ff14' : '#ffe600';
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Title
    ctx.font = '900 20px "Fredoka", "Arial Black", sans-serif';
    ctx.fillStyle = isCleared ? '#39ff14' : '#ffe600';
    ctx.fillText(isCleared ? `✓ ¡BIEN HECHO! · ${ts.title}` : ts.title, W * 0.5, by + 32);

    // Body / sub-instruction
    ctx.font = '700 15px "Chakra Petch", "Segoe UI", sans-serif';
    ctx.fillStyle = '#f8f0ff';
    ctx.fillText(ts.hint || ts.body || '', W * 0.5, by + 56);

    // Interactive checklist pills
    if (hasChecks) {
      const checks = ts.checks;
      ctx.font = '800 13px "Chakra Petch", "Segoe UI", sans-serif';
      const gap = 12;
      const pillWidths = checks.map((c) => Math.max(110, ctx.measureText((c.done ? '✓ ' : '○ ') + c.label).width + 26));
      const totalW = pillWidths.reduce((a, b) => a + b, 0) + gap * (checks.length - 1);
      let curX = W * 0.5 - totalW * 0.5;
      const pillY = by + 72;
      for (let i = 0; i < checks.length; i++) {
        const c = checks[i];
        const pw = pillWidths[i];
        roundRectPath(ctx, curX, pillY, pw, 24, 12);
        ctx.fillStyle = c.done ? 'rgba(57, 255, 20, 0.22)' : 'rgba(255, 255, 255, 0.08)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = c.done ? '#39ff14' : 'rgba(0, 240, 255, 0.5)';
        ctx.stroke();

        ctx.fillStyle = c.done ? '#39ff14' : '#d7e6ff';
        ctx.fillText((c.done ? '✓ ' : '○ ') + c.label, curX + pw * 0.5, pillY + 12.5);
        curX += pw + gap;
      }
    }

    // Subtle skip-step tip in bottom-right corner of banner
    ctx.font = '700 11px "Chakra Petch", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(200, 190, 235, 0.65)';
    ctx.fillText('TAB: saltar paso', bx + boxW - 16, by + boxH - 11);

    ctx.restore();
  }

  _renderTutorialBanner(ctx, cues, songTime) {
    let active = null;
    for (let i = 0; i < cues.length; i++) {
      if (songTime >= cues[i].start && songTime < cues[i].end) {
        active = cues[i];
        break;
      }
    }
    if (!active) return;

    const fadeIn = clamp((songTime - active.start) / 0.25, 0, 1);
    const fadeOut = clamp((active.end - songTime) / 0.25, 0, 1);
    const alpha = Math.min(fadeIn, fadeOut);

    const boxW = 780;
    const boxH = 66;
    const bx = (W - boxW) * 0.5;
    const by = 82;

    ctx.save();
    ctx.globalAlpha = alpha * 0.95;
    roundRectPath(ctx, bx, by, boxW, boxH, 14);
    ctx.fillStyle = 'rgba(18, 8, 36, 0.88)';
    ctx.fill();
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#00f0ff';
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = '900 20px "Fredoka", "Arial Black", sans-serif';
    ctx.fillStyle = '#ffe600';
    ctx.fillText(active.title, W * 0.5, by + 22);

    ctx.font = '700 15px "Chakra Petch", "Segoe UI", sans-serif';
    ctx.fillStyle = '#f8f0ff';
    ctx.fillText(active.body, W * 0.5, by + 46);
    ctx.restore();
  }

  _drawMichiScarf(ctx, player, px, neckY, facing, songTime, feverLevel) {
    const rawTrail = player.scarfTrail;
    ctx.save();

    const scarfFill = feverLevel >= 2 ? '#00f0ff' : CONFIG.COLORS.KITTY_ACCENT;

    if (Array.isArray(rawTrail) && rawTrail.length >= 2) {
      ctx.beginPath();
      ctx.moveTo(px - facing * 4, neckY);
      for (let i = 0; i < rawTrail.length; i++) {
        const pt = rawTrail[i];
        const tx = Array.isArray(pt) ? pt[0] : pt.x;
        const ty = Array.isArray(pt) ? pt[1] : pt.y;
        ctx.lineTo(tx, ty);
      }
      ctx.lineWidth = 14;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.lineWidth = 8;
      ctx.strokeStyle = scarfFill;
      ctx.stroke();
    } else {
      // Dynamic procedural waving twin-tail anime scarf
      const wave1 = Math.sin(songTime * 15) * 9;
      const wave2 = Math.cos(songTime * 13) * 7;
      const dir = -facing;

      for (let tail = 0; tail < 2; tail++) {
        const spreadY = tail === 0 ? -4 : 6;
        const len = tail === 0 ? 44 : 34;
        const wv = tail === 0 ? wave1 : wave2;

        ctx.beginPath();
        ctx.moveTo(px + dir * 4, neckY + 2);
        ctx.quadraticCurveTo(
          px + dir * (len * 0.55),
          neckY + spreadY + wv * 0.6,
          px + dir * len,
          neckY + spreadY + wv
        );
        ctx.lineWidth = tail === 0 ? 13 : 10;
        ctx.strokeStyle = INK;
        ctx.stroke();

        ctx.lineWidth = tail === 0 ? 7.5 : 5.5;
        ctx.strokeStyle = tail === 0 ? scarfFill : '#ff2a85';
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  _drawMichiHead(ctx, hx, hy, isCrouching, hurtTimer, feverLevel, victory, songTime, lives = 5) {
    const isLowHp = lives === 1 && !victory;
    ctx.save();
    const jitterX = isLowHp ? Math.sin(songTime * 48) * 1.1 : 0;
    ctx.translate(hx + jitterX, hy);
    if (isCrouching) ctx.rotate(0.14);

    if (this.character === 'dog') {
      this._drawDogHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp);
      ctx.restore();
      return;
    }
    if (this.character === 'pigeon') {
      this._drawPigeonHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp);
      ctx.restore();
      return;
    }
    if (this.character === 'robot') {
      this._drawRobotHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp);
      ctx.restore();
      return;
    }
    if (this.character === 'frog') {
      this._drawFrogHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp);
      ctx.restore();
      return;
    }

    // Backwards Electric Cyan Street Snapback Cap Brim (jutting backward!)
    roundRectPath(ctx, -26, -12, 16, 7, 3.5);
    ctx.fillStyle = CONFIG.COLORS.KITTY_CAP;
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Pointy Cat Ears (Back ear, Cap dome, Front ear)
    const drawEar = (ex, tilt) => {
      ctx.save();
      ctx.translate(ex, -12);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(-8, 4);
      ctx.lineTo(0, -13);
      ctx.lineTo(8, 4);
      ctx.closePath();
      ctx.fillStyle = CONFIG.COLORS.KITTY_FUR;
      ctx.fill();
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(-4, 2);
      ctx.lineTo(0, -7.5);
      ctx.lineTo(4, 2);
      ctx.closePath();
      ctx.fillStyle = '#ff7eb6';
      ctx.fill();
      ctx.restore();
    };

    drawEar(-9, -0.24);

    // Fluffy Chibi Cat Head
    ctx.beginPath();
    ctx.ellipse(0, 0, 17.5, 15, 0, 0, Math.PI * 2);
    ctx.fillStyle = CONFIG.COLORS.KITTY_FUR;
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Backwards Cyan Cap Crown sitting snugly over top-back of head
    ctx.beginPath();
    ctx.arc(-2, -4, 15, Math.PI * 0.98, Math.PI * 1.92);
    ctx.closePath();
    ctx.fillStyle = CONFIG.COLORS.KITTY_CAP;
    ctx.fill();
    ctx.lineWidth = 3.4;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Front pointy cat ear poking through cap cutout
    drawEar(8, 0.18);

    // Cute pink cheek blush & whiskers
    ctx.fillStyle = 'rgba(255, 71, 145, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-4, 4.5, 3.5, 2, 0, 0, Math.PI * 2);
    ctx.ellipse(12, 4.5, 3.2, 2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = INK;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(15, 2);
    ctx.lineTo(22, 0.5);
    ctx.moveTo(15, 5);
    ctx.lineTo(22, 6);
    ctx.stroke();

    // Expressive Anime Eyes!
    if (hurtTimer > 0) {
      // Wincing > _ < hurt eyes
      ctx.strokeStyle = INK;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-6, -3);
      ctx.lineTo(-1, 0);
      ctx.lineTo(-6, 3);
      ctx.moveTo(13, -3);
      ctx.lineTo(8, 0);
      ctx.lineTo(13, 3);
      ctx.stroke();

      // Comic sweat drop
      ctx.fillStyle = '#00f0ff';
      ctx.beginPath();
      ctx.arc(-13, -5, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (isLowHp) {
      // Stressed / panicked face at 1 life remaining: wide shaky eyes + tiny pupils + worried brows!
      for (const ex of [-2, 10]) {
        ctx.beginPath();
        ctx.ellipse(ex, 0, 4.4, 5.2, 0, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = INK;
        ctx.stroke();

        // Tiny trembling pupil
        const pxOff = Math.sin(songTime * 34 + ex) * 0.9;
        ctx.beginPath();
        ctx.arc(ex + 0.8 + pxOff, 0.4, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
      }

      // Worried slanted eyebrows
      ctx.strokeStyle = INK;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(-7, -5.5);
      ctx.lineTo(1, -7.5);
      ctx.moveTo(15, -5.5);
      ctx.lineTo(7, -7.5);
      ctx.stroke();
    } else if (feverLevel >= 1 || victory) {
      // Sparkling ★ Star Eyes!
      const starColor = feverLevel >= 2 ? '#00f0ff' : '#ffe600';
      for (const ex of [-2, 10]) {
        ctx.beginPath();
        ctx.arc(ex, 0, 4.8, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();
        this._drawMiniStar(ctx, ex, 0, 4.5, starColor);
      }
    } else {
      // Big Glossy Anime Kitty Eyes with specular catchlights
      for (const ex of [-2, 10]) {
        ctx.beginPath();
        ctx.ellipse(ex, 0, 3.4, 4.4, 0, 0, Math.PI * 2);
        ctx.fillStyle = INK;
        ctx.fill();

        ctx.beginPath();
        ctx.arc(ex + 1, -1.6, 1.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
      }
    }

    // Mouth: tense wavy grimace at 1 life, otherwise cute :3 kitty smirk
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.2;
    if (isLowHp && hurtTimer <= 0) {
      ctx.beginPath();
      ctx.moveTo(0, 7);
      ctx.quadraticCurveTo(2.5, 4.5, 5, 7);
      ctx.quadraticCurveTo(7.5, 9.5, 10, 7);
      ctx.quadraticCurveTo(12, 5, 13.5, 7);
      ctx.stroke();

      // Animated flying anime sweat drops popping off temple!
      for (let d = 0; d < 2; d++) {
        const cycle = (songTime * 2.4 + d * 0.5) % 1;
        const sx = -14 - cycle * 11 - d * 3;
        const sy = -9 + cycle * 10 - Math.sin(cycle * Math.PI) * 7;
        const alpha = 1 - cycle * 0.85;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(sx, sy);
        ctx.rotate(-0.45);
        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.quadraticCurveTo(4, 1, 0, 5);
        ctx.quadraticCurveTo(-4, 1, 0, -5);
        ctx.closePath();
        ctx.fillStyle = '#00f0ff';
        ctx.fill();
        ctx.lineWidth = 1.8;
        ctx.strokeStyle = INK;
        ctx.stroke();
        ctx.restore();
      }
    } else {
      ctx.beginPath();
      ctx.moveTo(2, 5.5);
      ctx.quadraticCurveTo(4, 8, 6, 5.5);
      ctx.quadraticCurveTo(8, 8, 10, 5.5);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawMiniStar(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI * 0.5;
      const rad = i % 2 === 0 ? r : r * 0.42;
      const px = Math.cos(a) * rad;
      const py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  _drawMichiBat(ctx, crouching, facing, swingTimer, swingDir, feverLevel, victory, songTime) {
    // Note: ctx is already flipped horizontally by `facing` (so +X is Michi's forward direction!)
    const shoulderX = crouching ? 6 : 2;
    const shoulderY = crouching ? -16 : -27;

    let batAngle = -2.25 + Math.sin(songTime * 8) * 0.08; // Resting cocked over shoulder
    const isSwinging = swingTimer > 0;

    if (victory) {
      // Joyful continuous overhead bat twirl!
      batAngle = songTime * 15;
    } else if (isSwinging) {
      const total = CONFIG.BAT.VISUAL_TIME || 0.2;
      const progress = 1 - clamp(swingTimer / total, 0, 1);
      const ease = 1 - Math.pow(1 - progress, 3);

      let targetCenter = 0; // Forward (+X in local facing space)
      if (swingDir === 'up') {
        targetCenter = -Math.PI * 0.5;
      } else if (swingDir === 'down_air' || swingDir === 'down') {
        targetCenter = Math.PI * 0.5;
      } else if (swingDir === 'down_crouch') {
        targetCenter = 0.35;
      } else if (
        (swingDir === 'left' && facing === 1) ||
        (swingDir === 'right' && facing === -1)
      ) {
        targetCenter = Math.PI;
      }

      batAngle = targetCenter - 1.15 + ease * 2.15;
    }

    let batColor = CONFIG.COLORS.BAT_CORE;
    let auraColor = null;
    if (feverLevel >= 2) {
      batColor = CONFIG.COLORS.BAT_OVERDRIVE;
      auraColor = 'rgba(0, 240, 255, 0.48)';
    } else if (feverLevel >= 1) {
      batColor = CONFIG.COLORS.BAT_FEVER;
      auraColor = 'rgba(255, 42, 133, 0.48)';
    }

    ctx.save();
    ctx.translate(shoulderX, shoulderY);
    if (victory) {
      ctx.translate(0, -28);
    }
    ctx.rotate(batAngle);

    const batLen = 54;

    // Blazing Fever / Overdrive Bat Aura
    if (auraColor) {
      ctx.save();
      ctx.fillStyle = auraColor;
      ctx.beginPath();
      ctx.ellipse(batLen * 0.58, 0, batLen * 0.62, 14 + Math.sin(songTime * 35) * 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Motion-blur ghost bat during active swing
    if (isSwinging) {
      ctx.save();
      ctx.rotate(-0.34);
      ctx.globalAlpha = 0.32;
      this._traceBatShape(ctx, batLen);
      ctx.fillStyle = feverLevel > 0 ? '#ffffff' : batColor;
      ctx.fill();
      ctx.restore();
    }

    // Cute Character Hand/Paw holding handle
    const pawColors = {
      michi: CONFIG.COLORS.KITTY_FUR,
      dog: '#f4a261',
      pigeon: '#9bb1c9',
      robot: '#00f0ff',
      frog: '#39ff14'
    };
    const pawColor = pawColors[this.character] || CONFIG.COLORS.KITTY_FUR;

    if (this.weapon === 'allen') {
      // Giant L-shaped Hexagonal Allen Key!
      ctx.beginPath();
      ctx.moveTo(2, -4.5);
      ctx.lineTo(batLen - 2, -4.5);
      ctx.lineTo(batLen - 2, -22);
      ctx.lineTo(batLen + 7, -22);
      ctx.lineTo(batLen + 7, 5);
      ctx.lineTo(2, 5);
      ctx.closePath();
      ctx.fillStyle = feverLevel >= 2 ? '#00f0ff' : feverLevel >= 1 ? '#ffe600' : '#d8e2ef';
      ctx.fill();
      // Metallic bevel highlight along hex shaft
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(6, -2.5, batLen - 10, 2.2);
      ctx.fillRect(batLen, -20, 2.5, 18);
      ctx.lineWidth = 3.6;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Grip wrap
      ctx.fillStyle = '#ff2a85';
      ctx.fillRect(3, -4, 12, 8.5);
      ctx.strokeRect(3, -4, 12, 8.5);
    } else if (this.weapon === 'sword') {
      // Cyber Neon Katana / Laser Sword!
      const bladeColor = feverLevel >= 2 ? '#ffe600' : feverLevel >= 1 ? '#ff2a85' : '#00f0ff';
      // Glowing laser blade
      ctx.beginPath();
      ctx.moveTo(15, -5.5);
      ctx.lineTo(batLen + 10, -4.5);
      ctx.lineTo(batLen + 18, 0);
      ctx.lineTo(batLen + 10, 4.5);
      ctx.lineTo(15, 5.5);
      ctx.closePath();
      ctx.fillStyle = bladeColor;
      ctx.fill();
      // Hot white plasma core
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(17, -1.8, batLen - 6, 3.6);
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Golden cyber crossguard + dark hilt
      roundRectPath(ctx, 12, -12, 6, 24, 2);
      ctx.fillStyle = '#ffe600';
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, -2, -4, 15, 8, 2);
      ctx.fillStyle = '#25104a';
      ctx.fill();
      ctx.stroke();
    } else if (this.weapon === 'guitar') {
      // Pop-Neon Flying-V Electric Guitar!
      // Guitar neck
      roundRectPath(ctx, 2, -3.5, 30, 7, 2);
      ctx.fillStyle = '#2b134d';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Flying-V neon body at barrel end
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(batLen + 8, -17);
      ctx.lineTo(batLen + 4, -7);
      ctx.lineTo(batLen - 6, 0);
      ctx.lineTo(batLen + 4, 7);
      ctx.lineTo(batLen + 8, 17);
      ctx.closePath();
      ctx.fillStyle = feverLevel >= 1 ? '#ffe600' : '#ff2a85';
      ctx.fill();
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // White pickguard & cyan strings
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, -1.5);
      ctx.lineTo(batLen - 6, -1.5);
      ctx.moveTo(4, 1.5);
      ctx.lineTo(batLen - 6, 1.5);
      ctx.stroke();
    } else if (this.weapon === 'frying_pan') {
      // Heavy Arcade Cast-Iron Frying Pan (Ultimate BONK!)
      roundRectPath(ctx, 0, -4, 30, 8, 3);
      ctx.fillStyle = '#2d2a3d';
      ctx.fill();
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Round cast-iron skillet head
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 17, 0, Math.PI * 2);
      ctx.fillStyle = '#3b3752';
      ctx.fill();
      ctx.lineWidth = 4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      // Inner cooking rim & glossy metallic shine
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = feverLevel >= 1 ? '#ff9f1c' : '#1e1b2e';
      ctx.fill();
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 13.5, -2.3, -1.0);
      ctx.stroke();
    } else {
      // Default: Tapered Oversized Slugger Baseball Bat
      this._traceBatShape(ctx, batLen);
      ctx.fillStyle = batColor;
      ctx.fill();

      // Grip tape wrap near handle
      ctx.fillStyle = '#2b134d';
      ctx.fillRect(3, -3.5, 13, 7);

      // Barrel power stripe & glossy specular shine
      ctx.fillStyle = feverLevel >= 1 ? '#ffe600' : '#ff2a85';
      ctx.fillRect(batLen * 0.64, -7.5, 6, 15);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.fillRect(18, -5.5, batLen * 0.56, 2.8);

      // Thick cel-shaded ink outline + pommel knob
      this._traceBatShape(ctx, batLen);
      ctx.lineWidth = 3.8;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }

    // Character Paw/Hand holding handle
    ctx.beginPath();
    ctx.arc(8, 0, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = pawColor;
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.restore();
  }

  _drawDogHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp) {
    // Punk Shiba Dog: golden-tan fur, pointy ears, red punk bandana, cute snout!
    // Ears
    for (const [ex, tilt] of [[-11, -0.22], [11, 0.22]]) {
      ctx.save();
      ctx.translate(ex, -13);
      ctx.rotate(tilt);
      ctx.beginPath();
      ctx.moveTo(-7, 5);
      ctx.lineTo(0, -12);
      ctx.lineTo(7, 5);
      ctx.closePath();
      ctx.fillStyle = '#f4a261';
      ctx.fill();
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.restore();
    }
    // Head base
    ctx.beginPath();
    ctx.ellipse(0, 0, 18.5, 16, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#f4a261';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();
    // Cream snout & cheeks
    ctx.beginPath();
    ctx.ellipse(6, 5, 11.5, 8.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#fff1d6';
    ctx.fill();
    // Red punk bandana across forehead
    roundRectPath(ctx, -18, -11, 36, 7.5, 3);
    ctx.fillStyle = '#ff1e56';
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = INK;
    ctx.stroke();
    // Eyes
    ctx.fillStyle = INK;
    if (hurtTimer > 0) {
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.beginPath();
      ctx.moveTo(-6, -3); ctx.lineTo(0, 2); ctx.moveTo(0, -3); ctx.lineTo(-6, 2);
      ctx.moveTo(5, -3); ctx.lineTo(11, 2); ctx.moveTo(11, -3); ctx.lineTo(5, 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(-2, -1, 3.2, 0, Math.PI * 2);
      ctx.arc(9, -1, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(-1, -2, 1.2, 0, Math.PI * 2);
      ctx.arc(10, -2, 1.2, 0, Math.PI * 2);
      ctx.fill();
    }
    // Cute black dog nose & happy tongue
    ctx.beginPath();
    ctx.ellipse(13, 3.5, 4, 2.8, 0, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(10, 9, 3.6, 0, Math.PI);
    ctx.fillStyle = '#ff5ca8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = INK;
    ctx.stroke();
    if (isLowHp) {
      ctx.fillStyle = '#00f0ff';
      ctx.beginPath();
      ctx.arc(-14, -4 + ((songTime * 18) % 6), 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawPigeonHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp) {
    // Urban Neon Pigeon: blue-grey plumage, iridescent green/magenta neck band, orange beak!
    // Iridescent neck collar
    roundRectPath(ctx, -12, 8, 24, 9, 4);
    ctx.fillStyle = '#00f5d4';
    ctx.fill();
    ctx.fillStyle = '#ff2a85';
    ctx.fillRect(-10, 12, 20, 4);
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = INK;
    ctx.strokeRect(-12, 8, 24, 9);

    // Round pigeon head
    ctx.beginPath();
    ctx.ellipse(0, -1, 16, 15, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#9bb1c9';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Little spiky street feather tuft on top
    ctx.beginPath();
    ctx.moveTo(-4, -15);
    ctx.lineTo(-1, -24);
    ctx.lineTo(4, -15);
    ctx.closePath();
    ctx.fillStyle = '#738ba6';
    ctx.fill();
    ctx.stroke();

    // Sharp yellow-orange beak
    ctx.beginPath();
    ctx.moveTo(13, -3);
    ctx.lineTo(26, 2);
    ctx.lineTo(13, 6);
    ctx.closePath();
    ctx.fillStyle = '#ff9f1c';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
    // White pigeon cere bump on beak
    ctx.beginPath();
    ctx.arc(15, -2, 3, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.stroke();

    // Big expressive orange/black pigeon eye
    ctx.beginPath();
    ctx.arc(6, -3, 5.2, 0, Math.PI * 2);
    ctx.fillStyle = feverLevel >= 1 ? '#ffe600' : '#ff5900';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(7, -3, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = INK;
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(8, -4.2, 1.1, 0, Math.PI * 2);
    ctx.fill();
  }

  _drawRobotHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp) {
    // Arcade Bot-Beat: sleek cyan/silver chassis, pulsing antenna, LED visor screen!
    // Antenna + glowing beat orb
    ctx.strokeStyle = INK;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(0, -15);
    ctx.lineTo(0, -25);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -27, 4.5 + Math.sin(songTime * 12) * 0.8, 0, Math.PI * 2);
    ctx.fillStyle = isLowHp ? '#ff1e56' : '#ffe600';
    ctx.fill();
    ctx.stroke();

    // Metallic cube-rounded head
    roundRectPath(ctx, -18, -16, 36, 31, 8);
    ctx.fillStyle = '#dce6f2';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Side headphone/ear bolts
    roundRectPath(ctx, -22, -6, 6, 12, 2);
    ctx.fillStyle = '#ff2a85';
    ctx.fill();
    ctx.stroke();

    // Dark LED visor screen
    roundRectPath(ctx, -12, -10, 28, 18, 5);
    ctx.fillStyle = '#12081f';
    ctx.fill();
    ctx.lineWidth = 2.6;
    ctx.strokeStyle = '#00f0ff';
    ctx.stroke();

    // Glowing LED eyes inside visor
    const eyeCol = isLowHp ? '#ff1e56' : feverLevel >= 1 ? '#ffe600' : '#00f0ff';
    ctx.strokeStyle = eyeCol;
    ctx.fillStyle = eyeCol;
    ctx.lineWidth = 3;
    if (hurtTimer > 0) {
      ctx.beginPath();
      ctx.moveTo(-7, -5); ctx.lineTo(-1, 1); ctx.moveTo(-1, -5); ctx.lineTo(-7, 1);
      ctx.moveTo(5, -5); ctx.lineTo(11, 1); ctx.moveTo(11, -5); ctx.lineTo(5, 1);
      ctx.stroke();
    } else if (victory) {
      ctx.beginPath();
      ctx.arc(-4, -1, 4, Math.PI, 0);
      ctx.arc(8, -1, 4, Math.PI, 0);
      ctx.stroke();
    } else {
      roundRectPath(ctx, -7, -5, 6, 8, 2);
      ctx.fill();
      roundRectPath(ctx, 5, -5, 6, 8, 2);
      ctx.fill();
    }
  }

  _drawFrogHead(ctx, hurtTimer, feverLevel, victory, songTime, isLowHp) {
    // Neon DJ Frog: vibrant lime head, big pop-up frog eyes on top, magenta DJ headphones!
    // Main round frog face
    ctx.beginPath();
    ctx.ellipse(0, 1, 19, 14, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#39ff14';
    ctx.fill();
    ctx.lineWidth = 3.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Lighter belly/chin patch
    ctx.beginPath();
    ctx.ellipse(3, 8, 12, 5.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#d4ff9e';
    ctx.fill();

    // Two big frog eyes perched on top of head!
    for (const ex of [-8, 8]) {
      ctx.beginPath();
      ctx.arc(ex, -12, 7.5, 0, Math.PI * 2);
      ctx.fillStyle = '#39ff14';
      ctx.fill();
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(ex + 1, -12, 4.8, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(ex + 2.2, -12, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = INK;
      ctx.fill();
    }

    // Magenta DJ Headphones cup on side
    roundRectPath(ctx, -21, -7, 8, 14, 4);
    ctx.fillStyle = '#ff2a85';
    ctx.fill();
    ctx.lineWidth = 2.8;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Wide cheeky frog smile & rosy cheeks
    ctx.fillStyle = 'rgba(255, 42, 133, 0.55)';
    ctx.beginPath();
    ctx.arc(-9, 4, 3.2, 0, Math.PI * 2);
    ctx.arc(13, 4, 3.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.arc(3, 3, 9, 0.15, Math.PI - 0.15);
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();
  }

  _traceBatShape(ctx, len) {
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(4, -3.2);
    ctx.lineTo(len - 10, -8.8);
    ctx.arc(len - 8, 0, 8.8, -Math.PI * 0.5, Math.PI * 0.5);
    ctx.lineTo(4, 3.2);
    ctx.lineTo(0, 5);
    ctx.closePath();
  }

  _drawAimChevron(ctx, cx, cy, aimDir, feverLevel, songTime, exactAngle = null) {
    let angle = 0;
    if (typeof exactAngle === 'number' && Number.isFinite(exactAngle)) {
      angle = exactAngle;
    } else if (aimDir === 'left') angle = Math.PI;
    else if (aimDir === 'up') angle = -Math.PI * 0.5;
    else if (aimDir === 'down_air' || aimDir === 'down') angle = Math.PI * 0.5;
    else if (aimDir === 'down_crouch') angle = 0.25;

    const dist = 52 + Math.sin(songTime * 10) * 3;
    ctx.save();
    ctx.translate(cx + Math.cos(angle) * dist, cy + Math.sin(angle) * dist);
    ctx.rotate(angle);
    ctx.globalAlpha = typeof exactAngle === 'number' ? 0.88 : aimDir === 'up' || aimDir === 'down_air' ? 0.85 : 0.45;

    ctx.beginPath();
    ctx.moveTo(-6, -9);
    ctx.lineTo(6, 0);
    ctx.lineTo(-6, 9);
    ctx.lineWidth = 6;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.lineWidth = 3;
    ctx.strokeStyle = feverLevel >= 2 ? '#00f0ff' : feverLevel >= 1 ? '#ff2a85' : '#ffe600';
    ctx.stroke();
    ctx.restore();
  }

  // ===========================================================================
  // 5. LEFT AUTO-SCROLL GLITCH WALL ("MURO DE RUIDO") & BEAT RETICLE
  // ===========================================================================

  _renderSweepLasers(ctx, sweepLasers, songTime, kickPulse) {
    for (let i = 0; i < sweepLasers.length; i++) {
      const laser = sweepLasers[i];
      if (!laser) continue;
      if (songTime < laser.warnBeatTime || songTime > laser.endTime) continue;

      const { bandY, bandH, warnBeatTime, fireTime, endTime } = laser;
      const midY = bandY + bandH * 0.5;

      ctx.save();
      if (songTime < fireTime) {
        // 2-beat Jetpack Joyride-style charging telegraph across the entire screen!
        const chargeDur = Math.max(0.05, fireTime - warnBeatTime);
        const chargeProg = clamp((songTime - warnBeatTime) / chargeDur, 0, 1);
        const speedScale = clamp(1.0 / chargeDur, 1.0, 2.2);
        const blinkFreq = (chargeProg > 0.5 ? 28 : 14) * speedScale;
        const flash = 0.5 + 0.5 * Math.sin(songTime * blinkFreq);

        // Translucent danger lane
        ctx.fillStyle = `rgba(255, 30, 86, ${(0.12 + 0.16 * flash).toFixed(3)})`;
        ctx.fillRect(0, bandY, W, bandH);

        // Dashed top/bottom boundary rails
        ctx.strokeStyle = chargeProg > 0.5 ? '#ffe600' : '#ff2a85';
        ctx.lineWidth = 3;
        ctx.setLineDash([16, 10]);
        ctx.beginPath();
        ctx.moveTo(0, bandY);
        ctx.lineTo(W, bandY);
        ctx.moveTo(0, bandY + bandH);
        ctx.lineTo(W, bandY + bandH);
        ctx.stroke();
        ctx.setLineDash([]);

        // Tightening center targeting beam as fireTime approaches
        const coreH = 2 + chargeProg * 8;
        ctx.fillStyle = `rgba(255, 230, 0, ${(0.45 + 0.45 * flash).toFixed(3)})`;
        ctx.fillRect(0, midY - coreH * 0.5, W, coreH);

        // Warning badges on right & left edges
        for (const bx of [CONFIG.SCROLL_WALL_WIDTH + 54, W - 70]) {
          roundRectPath(ctx, bx - 44, midY - 22, 88, 44, 10);
          ctx.fillStyle = chargeProg > 0.5 ? '#ff1e56' : '#240b4c';
          ctx.fill();
          ctx.lineWidth = 3.5;
          ctx.strokeStyle = INK;
          ctx.stroke();

          ctx.font = '900 16px "Chakra Petch", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#ffe600';
          ctx.fillText(chargeProg > 0.5 ? '⚠️ ¡YA!' : '⚠️ LÁSER', bx, midY);
        }
      } else {
        // BEAT 3: BLAZING FULL-WIDTH HORIZONTAL LASER FIRE!
        const fireFrac = clamp((songTime - fireTime) / Math.max(0.05, endTime - fireTime), 0, 1);
        const beamScale = 1 - fireFrac * 0.35;
        const curH = bandH * beamScale;

        // Outer neon magenta-red glow
        ctx.fillStyle = 'rgba(255, 30, 86, 0.88)';
        ctx.fillRect(0, midY - curH * 0.5, W, curH);

        // Hot white-yellow core
        ctx.fillStyle = '#fff6ff';
        ctx.fillRect(0, midY - curH * 0.24, W, curH * 0.48);

        // Crackling electric edges
        ctx.strokeStyle = '#ffe600';
        ctx.lineWidth = 4;
        ctx.beginPath();
        for (let sx = 0; sx <= W; sx += 48) {
          const jy = midY + Math.sin(songTime * 90 + sx * 0.08) * (curH * 0.36);
          if (sx === 0) ctx.moveTo(sx, jy);
          else ctx.lineTo(sx, jy);
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _renderNoiseWall(ctx, songTime, kickPulse, snarePulse, scrollDanger) {
    const wallW = CONFIG.SCROLL_WALL_WIDTH;

    ctx.save();

    // Rightward danger radiation aura along wall boundary
    const glowW = 36 + scrollDanger * 46 + kickPulse * 14;
    const aura = ctx.createLinearGradient(wallW - 10, 0, wallW + glowW, 0);
    aura.addColorStop(0, `rgba(255, 20, 86, ${0.65 + scrollDanger * 0.25})`);
    aura.addColorStop(1, 'rgba(255, 20, 86, 0)');
    ctx.fillStyle = aura;
    ctx.fillRect(wallW - 10, 0, glowW + 10, H);

    // Dark void core
    ctx.fillStyle = '#0d041c';
    ctx.fillRect(0, 0, wallW - 10, H);

    // Horizontal jittering RGB static & equalizer hazard bars
    const barH = 18;
    const tick = Math.floor(songTime * 24);
    for (let y = 0; y < H; y += barH) {
      const row = Math.floor(y / barH);
      const hash = (row * 73 + tick * 37) % 100;
      const bw = 18 + (hash / 100) * (wallW - 22) + kickPulse * 10;

      ctx.fillStyle =
        hash % 4 === 0
          ? '#ff1e56'
          : hash % 4 === 1
            ? '#00f0ff'
            : hash % 4 === 2
              ? '#ffe600'
              : '#2b0d4c';
      ctx.fillRect(0, y + 1, bw, barH - 3);
    }

    // Chomping Sawtooth Equalizer Jaws biting rightward at x = wallW!
    const toothH = 36;
    const scrollTeeth = (songTime * 130) % toothH;
    const chomp = Math.sin(songTime * 22) * 5 + kickPulse * 8 + scrollDanger * 6;

    ctx.beginPath();
    ctx.moveTo(0, -toothH);
    ctx.lineTo(wallW - 16, -toothH);
    for (let ty = -toothH + scrollTeeth; ty < H + toothH; ty += toothH) {
      ctx.lineTo(wallW + chomp, ty + toothH * 0.5);
      ctx.lineTo(wallW - 18, ty + toothH);
    }
    ctx.lineTo(0, H + toothH);
    ctx.closePath();

    ctx.fillStyle = 'rgba(20, 6, 38, 0.72)';
    ctx.fill();

    // Crackling lightning teeth edge
    ctx.beginPath();
    for (let ty = -toothH + scrollTeeth; ty < H + toothH; ty += toothH) {
      if (ty === -toothH + scrollTeeth) ctx.moveTo(wallW - 18, ty);
      ctx.lineTo(wallW + chomp, ty + toothH * 0.5);
      ctx.lineTo(wallW - 18, ty + toothH);
    }
    ctx.lineWidth = 6;
    ctx.strokeStyle = INK;
    ctx.stroke();

    ctx.lineWidth = 3;
    ctx.strokeStyle = snarePulse > 0.4 ? '#00f0ff' : '#ff1e56';
    ctx.stroke();

    // Bold comic warning stamps: "¡CORRE! >>"
    const stampYs = [190, 390, 575];
    for (let i = 0; i < stampYs.length; i++) {
      const sy = stampYs[i];
      ctx.save();
      ctx.translate(34, sy);
      ctx.rotate(-Math.PI * 0.5);

      roundRectPath(ctx, -48, -13, 96, 26, 6);
      ctx.fillStyle = scrollDanger > 0.25 && i === 1 ? '#ff1e56' : '#ffe600';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();

      ctx.font = '900 14px "Chakra Petch", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = scrollDanger > 0.25 && i === 1 ? '#ffffff' : INK;
      ctx.fillText('¡CORRE! >>', 0, 1);
      ctx.restore();
    }

    ctx.restore();
  }

  _renderBeatReticle(ctx, songTime, beatPhase, beatInterval, kickPulse, feverLevel, windowMult = 1) {
    const cx = W * 0.5;
    const cy = 688;
    const trackW = 148;

    // Proximity to exact beat (0 or 1)
    const distToBeat = Math.min(beatPhase, 1 - beatPhase) * beatInterval;
    const inSweetWindow = distToBeat <= CONFIG.ON_BEAT_WINDOW_SEC * (windowMult || 1);

    ctx.save();
    ctx.translate(cx, cy);

    // Subtle dark pill backing so reticle reads cleanly without cluttering stage
    roundRectPath(ctx, -trackW - 18, -16, (trackW + 18) * 2, 32, 16);
    ctx.fillStyle = 'rgba(15, 6, 30, 0.72)';
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Left & Right guide tracks
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-trackW, 0);
    ctx.lineTo(-22, 0);
    ctx.moveTo(22, 0);
    ctx.lineTo(trackW, 0);
    ctx.stroke();

    // Sweet-spot window brackets around center
    const winColor = inSweetWindow ? '#ffe600' : feverLevel >= 2 ? '#00f0ff' : '#ff2a85';
    ctx.strokeStyle = winColor;
    ctx.lineWidth = 2.5;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 22, -8);
      ctx.lineTo(side * 16, 0);
      ctx.lineTo(side * 22, 8);
      ctx.stroke();
    }

    // Symmetrical converging beat pips (current beat + upcoming beat)
    for (let k = 0; k < 2; k++) {
      const d = ((1 - beatPhase + k) * 0.5); // 0..1 along track
      if (d < 0 || d > 1) continue;
      const px = d * trackW;
      const alpha = clamp(1.15 - d * 0.85, 0.2, 1);
      const pipH = 9 + (1 - d) * 6;

      ctx.globalAlpha = alpha;
      for (const side of [-1, 1]) {
        roundRectPath(ctx, side * px - 3.5, -pipH * 0.5, 7, pipH, 3);
        ctx.fillStyle = d < 0.14 ? '#ffe600' : '#00f0ff';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = INK;
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;

    // Pulsing Center Cat-Paw Emblem locked directly to the exact enemy beatPhase (NOT noisy kickPulse!)
    const exactBeatPulse = Math.exp(-beatPhase * 7);
    const pawScale = 1 + (inSweetWindow ? 0.18 : 0) + exactBeatPulse * 0.22;
    ctx.save();
    ctx.scale(pawScale, pawScale);

    ctx.beginPath();
    ctx.arc(0, 0, 12.5, 0, Math.PI * 2);
    ctx.fillStyle = inSweetWindow ? '#ffe600' : feverLevel >= 1 ? '#ff2a85' : '#2c1254';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = INK;
    ctx.stroke();

    // Cute 4-pad cat paw icon inside center emblem
    const padColor = inSweetWindow ? INK : '#fff6ff';
    ctx.fillStyle = padColor;
    ctx.beginPath();
    ctx.ellipse(0, 2.5, 4.2, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();
    for (const [tx, ty] of [[-4.2, -2.5], [0, -4.4], [4.2, -2.5]]) {
      ctx.beginPath();
      ctx.arc(tx, ty, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
    ctx.restore();
  }

  // ===========================================================================
  // 6. LOBBY CAROUSEL LIVE CANVAS PREVIEWS (CHARACTER, WEAPON, THEME)
  // ===========================================================================

  renderCharacterPreview(targetCanvas, charId, time = 0) {
    if (!targetCanvas || typeof targetCanvas.getContext !== 'function') return;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;
    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    ctx.clearRect(0, 0, cw, ch);

    // Pop-Neon radial portrait backdrop
    const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.45, 6, cw * 0.5, ch * 0.5, cw * 0.62);
    const tintMap = {
      michi: '#ff2a85',
      dog: '#ff9f1c',
      pigeon: '#00f5d4',
      frog: '#39ff14',
      robot: '#00f0ff'
    };
    const accent = tintMap[charId] || '#ff2a85';
    grad.addColorStop(0, accent);
    grad.addColorStop(0.55, '#25104d');
    grad.addColorStop(1, '#110624');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);

    // Subtle comic halftone ring
    ctx.save();
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(cw * 0.5, ch * 0.5, Math.min(cw, ch) * 0.41, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();

    const prevChar = this.character;
    this.character = charId || 'michi';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.translate(cw * 0.5, ch * 0.56);
    const scale = Math.min(cw, ch) / 56;
    ctx.scale(scale, scale);
    this._drawMichiHead(ctx, 0, 0, false, 0, 0, false, time, 5);
    ctx.restore();
    this.character = prevChar;
  }

  renderWeaponPreview(targetCanvas, weaponId, time = 0) {
    if (!targetCanvas || typeof targetCanvas.getContext !== 'function') return;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;
    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    ctx.clearRect(0, 0, cw, ch);

    const grad = ctx.createRadialGradient(cw * 0.5, ch * 0.5, 4, cw * 0.5, ch * 0.5, cw * 0.65);
    grad.addColorStop(0, '#3e1678');
    grad.addColorStop(1, '#120624');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, cw, ch);

    const prevWeapon = this.weapon;
    this.weapon = weaponId || 'bat';
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.translate(cw * 0.24, ch * 0.68);
    const scale = Math.min(cw, ch) / 62;
    ctx.scale(scale, scale);
    ctx.rotate(-0.55 + Math.sin(time * 3) * 0.08);

    const batLen = 54;
    if (this.weapon === 'allen') {
      ctx.beginPath();
      ctx.moveTo(2, -4.5);
      ctx.lineTo(batLen - 2, -4.5);
      ctx.lineTo(batLen - 2, -22);
      ctx.lineTo(batLen + 7, -22);
      ctx.lineTo(batLen + 7, 5);
      ctx.lineTo(2, 5);
      ctx.closePath();
      ctx.fillStyle = '#d8e2ef';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(6, -2.5, batLen - 10, 2.2);
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.fillStyle = '#ff2a85';
      ctx.fillRect(3, -4, 12, 8.5);
      ctx.strokeRect(3, -4, 12, 8.5);
    } else if (this.weapon === 'sword') {
      ctx.beginPath();
      ctx.moveTo(15, -5.5);
      ctx.lineTo(batLen + 10, -4.5);
      ctx.lineTo(batLen + 18, 0);
      ctx.lineTo(batLen + 10, 4.5);
      ctx.lineTo(15, 5.5);
      ctx.closePath();
      ctx.fillStyle = '#00f0ff';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(17, -1.8, batLen - 6, 3.6);
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = INK;
      ctx.stroke();
      roundRectPath(ctx, 12, -12, 6, 24, 2);
      ctx.fillStyle = '#ffe600';
      ctx.fill();
      ctx.stroke();
      roundRectPath(ctx, -2, -4, 15, 8, 2);
      ctx.fillStyle = '#25104a';
      ctx.fill();
      ctx.stroke();
    } else if (this.weapon === 'guitar') {
      roundRectPath(ctx, 2, -3.5, 30, 7, 2);
      ctx.fillStyle = '#2b134d';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(26, 0);
      ctx.lineTo(batLen + 8, -17);
      ctx.lineTo(batLen + 4, -7);
      ctx.lineTo(batLen - 6, 0);
      ctx.lineTo(batLen + 4, 7);
      ctx.lineTo(batLen + 8, 17);
      ctx.closePath();
      ctx.fillStyle = '#ff2a85';
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(4, -1.5);
      ctx.lineTo(batLen - 6, -1.5);
      ctx.moveTo(4, 1.5);
      ctx.lineTo(batLen - 6, 1.5);
      ctx.stroke();
    } else if (this.weapon === 'frying_pan') {
      roundRectPath(ctx, 0, -4, 30, 8, 3);
      ctx.fillStyle = '#2d2a3d';
      ctx.fill();
      ctx.lineWidth = 3.2;
      ctx.strokeStyle = INK;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 17, 0, Math.PI * 2);
      ctx.fillStyle = '#3b3752';
      ctx.fill();
      ctx.lineWidth = 3.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 11.5, 0, Math.PI * 2);
      ctx.fillStyle = '#1e1b2e';
      ctx.fill();
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(batLen - 8, 0, 13.5, -2.3, -1.0);
      ctx.stroke();
    } else {
      this._traceBatShape(ctx, batLen);
      ctx.fillStyle = CONFIG.COLORS.BAT_CORE;
      ctx.fill();
      ctx.fillStyle = '#2b134d';
      ctx.fillRect(3, -3.5, 13, 7);
      ctx.fillStyle = '#ff2a85';
      ctx.fillRect(batLen * 0.64, -7.5, 6, 15);
      ctx.fillStyle = 'rgba(255,255,255,0.7)';
      ctx.fillRect(18, -5.5, batLen * 0.56, 2.8);
      this._traceBatShape(ctx, batLen);
      ctx.lineWidth = 3.5;
      ctx.strokeStyle = INK;
      ctx.stroke();
    }
    ctx.restore();
    this.weapon = prevWeapon;
  }

  renderThemePreview(targetCanvas, themeId, time = 0) {
    if (!targetCanvas || typeof targetCanvas.getContext !== 'function') return;
    const ctx = targetCanvas.getContext('2d');
    if (!ctx) return;
    const cw = targetCanvas.width;
    const ch = targetCanvas.height;
    const prevTheme = this.theme;
    this.theme = themeId || 'neon_city';
    ctx.save();
    ctx.clearRect(0, 0, cw, ch);
    ctx.scale(cw / W, ch / H);
    this._renderBackground(ctx, time, 180, null, 0.25, 0.35, 0.2, 0.1, 0);
    ctx.restore();
    this.theme = prevTheme;
  }
}
