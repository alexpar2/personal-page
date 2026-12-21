// BEAT BONK! — main integration: game loop, input, state machine, wiring of all subsystems.
import { CONFIG } from './config.js';
import { decodeAndAnalyzeFile, loadDemoSong, loadMetronomeTestSong } from './audio/analyzer.js';
import { SoundEngine } from './audio/soundEngine.js';
import { generateLevel } from './world/levelGenerator.js';
import { TutorialController } from './world/tutorialController.js';
import { EnemyManager } from './entities/enemies.js';
import { Player } from './entities/player.js';
import { CombatSystem } from './combat/combatSystem.js';
import { VFXManager } from './render/vfx.js';
import { Renderer } from './render/renderer.js';
import { GameUI } from './ui/hud.js';

const MAX_SUBSTEP = 1 / 120;
const DEATH_DELAY = 1.3;
const VICTORY_DELAY = 3.0;

const canvas = document.getElementById('game-canvas');
const renderer = new Renderer(canvas);
const sound = new SoundEngine();
const vfx = new VFXManager();
const combat = new CombatSystem();
const player = new Player();
const tutorial = new TutorialController();
const spectrum = new Uint8Array(64);

const game = {
  state: 'menu', // menu | loading | playing | paused | dying | celebrating | results | gameover
  audioBuffer: null,
  beatmap: null,
  levelData: null,
  enemyManager: null,
  seedOffset: 0,
  cameraX: 0,
  postEndTime: 0,
  deathSongTime: 0,
  stateTimer: 0,
  fireworkTimer: 0,
  scrollStartedCallout: false,
  climaxAnnounced: false,
  lastFrame: performance.now(),
  menuTime: 0
};

// ---------------------------------------------------------------------------
// INPUT
// ---------------------------------------------------------------------------
const keys = new Set();
const edges = { jump: false, attack: false, attackHeld: false, attackReleased: false };
const mouse = { canvasX: CONFIG.VIEWPORT_WIDTH * 0.65, canvasY: CONFIG.VIEWPORT_HEIGHT * 0.55 };

function updateMousePos(e) {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return;
  mouse.canvasX = ((e.clientX - rect.left) / rect.width) * CONFIG.VIEWPORT_WIDTH;
  mouse.canvasY = ((e.clientY - rect.top) / rect.height) * CONFIG.VIEWPORT_HEIGHT;
}
window.addEventListener('pointermove', updateMousePos);

function isTypingTarget(t) {
  return t && (t.tagName === 'INPUT' && t.type !== 'checkbox' && t.type !== 'range');
}

window.addEventListener('keydown', (e) => {
  if (isTypingTarget(e.target)) return;
  const k = e.code;
  if (game.state === 'playing' || game.state === 'paused') {
    if (['Space', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k)) {
      e.preventDefault();
    }
  }
  if (k === 'Escape' || k === 'KeyP') {
    if (game.state === 'playing' || game.state === 'paused') togglePause();
    return;
  }
  if (e.repeat) return;
  keys.add(k);
  if (game.state !== 'playing') return;
  if (k === 'Space') edges.jump = true;
  if (k === 'Tab' && game.levelData?.isInteractiveTutorial) {
    e.preventDefault();
    tutorial.skipStep({ levelData: game.levelData, enemyManager: game.enemyManager, player, sound });
    return;
  }
  if (ui.getAttackKeyCodes().includes(k)) {
    edges.attack = true;
    edges.attackHeld = true;
    e.preventDefault();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (ui.getAttackKeyCodes().includes(e.code) && edges.attackHeld) {
    edges.attackHeld = false;
    if (game.state === 'playing') {
      edges.attackReleased = true;
    }
  }
});
window.addEventListener('blur', () => {
  keys.clear();
  edges.attackHeld = false;
  edges.attackReleased = false;
  if (game.state === 'playing') togglePause();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && game.state === 'playing') togglePause();
});

window.addEventListener('pointerdown', (e) => {
  updateMousePos(e);
  if (game.state !== 'playing' || e.button !== 0) return;
  // Ignore clicks on HUD buttons (pause button etc.)
  if (e.target && e.target.closest && e.target.closest('button, input, label, a')) return;
  edges.attack = true;
  edges.attackHeld = true;
  e.preventDefault();
});
window.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  if (edges.attackHeld) {
    edges.attackHeld = false;
    if (game.state === 'playing') {
      edges.attackReleased = true;
    }
  }
});
window.addEventListener('contextmenu', (e) => {
  if (game.state === 'playing') e.preventDefault();
});

function readInput() {
  const bpm = Number(game.beatmap?.bpm) || 120;
  const beatInt = Number(game.beatmap?.beatInterval) || 60 / bpm;
  const chargeTargetSec = bpm > CONFIG.ENEMY_FAST_BPM_THRESHOLD ? beatInt * 2 : beatInt;
  return {
    left: keys.has('KeyA') || keys.has('ArrowLeft'),
    right: keys.has('KeyD') || keys.has('ArrowRight'),
    up: keys.has('KeyW') || keys.has('ArrowUp'),
    down: keys.has('KeyS') || keys.has('ArrowDown'),
    jumpPressed: edges.jump,
    jumpHeld: keys.has('Space'),
    attackPressed: edges.attack,
    attackHeld: edges.attackHeld,
    attackReleased: edges.attackReleased,
    chargeTargetSec,
    aimMode: ui.getAimMode(),
    mouseWorldX: game.cameraX + mouse.canvasX,
    mouseWorldY: mouse.canvasY
  };
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------
const ui = new GameUI({
  onPlayDemo: (remix) => startDemo(remix),
  onPlayTutorial: () => startTutorial(),
  onPlayMetronome: () => startMetronomeTest(),
  onSelectFile: () => {},
  onStartUploadedFile: (file, remix) => startFile(file, remix),
  onRetry: (remix) => restartLevel(Boolean(remix)),
  onRemix: () => restartLevel(true),
  onBackToMenu: () => backToMenu(),
  onTogglePause: () => togglePause(),
  onVolumeChange: (kind, value) => applyVolume(kind, value),
  onOptionsChange: (opts) => {
    if (opts && typeof opts.audioOffsetMs === 'number') {
      sound.setAudioOffsetMs(opts.audioOffsetMs);
    }
    if (opts) {
      renderer.setCosmetics(opts);
      if (opts.character) player.setCharacter(opts.character);
      refreshCarouselPreviews(game.menuTime);
    }
  },
  onCosmeticsPreviewRefresh: () => refreshCarouselPreviews(game.menuTime),
  onUiSfx: (kind, param) => {
    if (kind === 'hover') sound.playUiHover();
    else if (kind === 'click') sound.playUiClick();
    else if (kind === 'switch') sound.playUiSwitch(param);
    else if (kind === 'back') sound.playUiBack();
    else if (kind === 'confirm') sound.playUiConfirm();
    else if (kind === 'error') sound.playUiError();
  }
});
sound.setAudioOffsetMs(ui.getAudioOffsetMs());
const initCosmetics = ui.getCosmetics();
renderer.setCosmetics(initCosmetics);
player.setCharacter(initCosmetics.character);

function refreshCarouselPreviews(t = 0) {
  const canvases = ui.getPreviewCanvases?.();
  if (!canvases) return;
  const c = ui.getCosmetics();
  renderer.renderCharacterPreview(canvases.character, c.character, t);
  renderer.renderWeaponPreview(canvases.weapon, c.weapon, t);
  renderer.renderThemePreview(canvases.theme, c.theme, t);
}
refreshCarouselPreviews(0);

function applyVolume(kind, value) {
  // Accept both (kind, value) and ({music, sfx}) shapes
  if (kind && typeof kind === 'object') {
    if (typeof kind.music === 'number') sound.setMusicVolume(kind.music);
    if (typeof kind.sfx === 'number') sound.setSfxVolume(kind.sfx);
    return;
  }
  if (kind === 'music') sound.setMusicVolume(value);
  else if (kind === 'sfx') sound.setSfxVolume(value);
}

function syncVolumesFromUI() {
  const v = ui.getVolumes();
  sound.setMusicVolume(v.music);
  sound.setSfxVolume(v.sfx);
}

// ---------------------------------------------------------------------------
// LOADING
// ---------------------------------------------------------------------------
async function startDemo(remix) {
  if (game.state === 'loading') return;
  game.state = 'loading';
  try {
    const ctx = await sound.ensureContextReady();
    syncVolumesFromUI();
    ui.showLoading('Sintetizando la canción demo...', 5);
    await nextFrame();
    const manualBpm = ui.getManualBpm();
    const { audioBuffer, beatmap } = await loadDemoSong(
      ctx,
      (pct, label) => ui.updateLoading(label, pct),
      { manualBpm }
    );
    await beginSong(audioBuffer, beatmap, remix);
  } catch (err) {
    console.error(err);
    failLoading(err);
  }
}

async function startTutorial() {
  if (game.state === 'loading') return;
  game.state = 'loading';
  try {
    const ctx = await sound.ensureContextReady();
    syncVolumesFromUI();
    ui.showLoading('Preparando Tutorial Interactivo (60 BPM)...', 20);
    await nextFrame();

    const duration = 240.0;
    const bpm = 60;
    const beatInterval = 1.0;
    const sr = ctx.sampleRate || 44100;
    const totalSamples = Math.floor(duration * sr);
    const audioBuffer = ctx.createBuffer(1, totalSamples, sr);
    const ch = audioBuffer.getChannelData(0);

    // Synthesize crisp 60 BPM metronome clicks with downbeat accent every 4 beats
    // + soft half-beat hi-hat tick so players feel the turn-based rhythm (enemy moves on half-beat, player hits on beat!)
    const beats = [];
    const energyCurve = new Float32Array(Math.ceil(duration / 0.5));
    energyCurve.fill(0.45);
    for (let b = 0; b < Math.floor(duration); b++) {
      beats.push(b);
      const isDownbeat = b % 4 === 0;
      const startSample = Math.floor(b * sr);
      const clickLen = Math.floor(0.055 * sr);
      const freq = isDownbeat ? 1120 : 780;
      const gain = isDownbeat ? 0.42 : 0.26;
      for (let k = 0; k < clickLen && startSample + k < totalSamples; k++) {
        const t = k / sr;
        const env = Math.exp(-t * 68);
        ch[startSample + k] += Math.sin(2 * Math.PI * freq * t) * env * gain;
      }
      const halfStart = Math.floor((b + 0.5) * sr);
      const hatLen = Math.floor(0.022 * sr);
      for (let k = 0; k < hatLen && halfStart + k < totalSamples; k++) {
        const t = k / sr;
        const env = Math.exp(-t * 150);
        ch[halfStart + k] += Math.sin(2 * Math.PI * 2400 * t) * env * 0.11;
      }
    }

    const beatmap = {
      title: '🎓 Tutorial Interactivo (60 BPM)',
      duration,
      bpm,
      beatInterval,
      beatOffset: 0,
      beats,
      kickEvents: beats.map((t) => ({ time: t, strength: 0.8 })),
      snareEvents: beats.map((t) => ({ time: t, strength: 0.7 })),
      hatEvents: beats.map((t) => ({ time: t + 0.5, strength: 0.4 })),
      energyCurve,
      energyBinSec: 0.5,
      sections: [{ start: 0, end: duration, kind: 'verse', energy: 0.42 }],
      climax: null,
      songHash: 0x70707060,
      beatEngine: 'metronome',
      isTutorial: true,
      isDemo: false
    };

    await beginSong(audioBuffer, beatmap, false);
  } catch (err) {
    console.error(err);
    failLoading(err);
  }
}

async function startMetronomeTest() {
  if (game.state === 'loading') return;
  game.state = 'loading';
  try {
    const ctx = await sound.ensureContextReady();
    syncVolumesFromUI();
    ui.showLoading('Generando nivel de prueba Metrónomo 60 BPM...', 15);
    await nextFrame();
    const { audioBuffer, beatmap } = await loadMetronomeTestSong(ctx, (pct, label) =>
      ui.updateLoading(label, pct)
    );
    await beginSong(audioBuffer, beatmap, false);
  } catch (err) {
    console.error(err);
    failLoading(err);
  }
}

async function startFile(file, remix) {
  if (game.state === 'loading') return;
  game.state = 'loading';
  try {
    const ctx = await sound.ensureContextReady();
    syncVolumesFromUI();
    ui.showLoading('Decodificando tu MP3...', 5);
    await nextFrame();
    const manualBpm = ui.getManualBpm();
    const beatTracker = ui.getBeatTracker();
    const { audioBuffer, beatmap } = await decodeAndAnalyzeFile(
      file,
      ctx,
      (pct, label) => ui.updateLoading(label, pct),
      { manualBpm, beatTracker }
    );
    await beginSong(audioBuffer, beatmap, remix);
  } catch (err) {
    console.error(err);
    failLoading(err);
  }
}

function failLoading(err) {
  game.state = 'menu';
  ui.hideLoading();
  ui.showLobby();
  let msg = err && err.message ? err.message : 'No se pudo cargar el audio.';
  if (err && !err.code && /decode|Unable|EncodingError/i.test(String(err.name) + msg)) {
    msg = 'No se pudo decodificar el archivo. ¿Seguro que es un MP3 válido?';
  }
  ui.showError(msg);
}

function nextFrame() {
  return new Promise((r) => requestAnimationFrame(() => r()));
}

async function beginSong(audioBuffer, beatmap, remix) {
  game.audioBuffer = audioBuffer;
  game.beatmap = beatmap;
  ui.updateLoading('Construyendo el nivel...', 96);
  await startLevel(remix);
}

// ---------------------------------------------------------------------------
// LEVEL LIFECYCLE
// ---------------------------------------------------------------------------
async function startLevel(remix) {
  const beatmap = game.beatmap;
  game.seedOffset = remix ? (Math.floor(Math.random() * 0xffffffff) >>> 0) || 1 : 0;

  const hardcore = ui.isHardcoreEnabled();
  const difficulty = ui.getDifficulty();
  const levelData = generateLevel(beatmap, game.seedOffset, { hardcore, difficulty });
  levelData.beatmap = beatmap; // renderer reads bpm/beat grid from here
  levelData.bpm = beatmap.bpm;
  game.levelData = levelData;

  if (game.enemyManager) {
    game.enemyManager.setLevel(levelData, beatmap, { hardcore });
    game.enemyManager.reset();
  } else {
    game.enemyManager = new EnemyManager(levelData, beatmap, { hardcore });
  }

  const startY = levelData.getGroundYAt(levelData.startX) ?? CONFIG.BASE_GROUND_Y;
  const curCosmetics = ui.getCosmetics();
  renderer.setCosmetics(curCosmetics);
  player.setCharacter(curCosmetics.character);
  player.reset(levelData.startX, startY);
  combat.reset();
  vfx.reset();
  keys.clear();
  edges.jump = false;
  edges.attack = false;
  edges.attackHeld = false;
  edges.attackReleased = false;

  game.cameraX = 0;
  game.postEndTime = 0;
  game.deathSongTime = 0;
  game.stateTimer = 0;
  game.fireworkTimer = 0;
  game.scrollStartedCallout = Boolean(levelData.isInteractiveTutorial);
  game.climaxAnnounced = false;

  if (levelData.isInteractiveTutorial) {
    tutorial.reset();
    tutorial.enterStep(0, { levelData, enemyManager: game.enemyManager, player });
  }

  ui.hideLoading();
  ui.showHUD();
  if (hardcore) ui.showToast('💀 ¡MODO HARDCORE ACTIVO (ENEMIGOS 2x)!', 'error', 2800);
  else if (remix) ui.showToast('🎲 Remix: ¡nivel nuevo con la misma canción!', 'info', 2600);

  await sound.ensureContextReady();
  // Guarantee the browser paints the hidden loading overlay & live stage BEFORE audio & gameplay start!
  await nextFrame();
  sound.stopSong();
  sound.startSong(game.audioBuffer, beatmap, 0);
  game.state = 'playing';
  game.lastFrame = performance.now();
}

async function restartLevel(remix) {
  if (!game.beatmap || !game.audioBuffer) {
    backToMenu();
    return;
  }
  await sound.ensureContextReady();
  await startLevel(remix);
}

function backToMenu() {
  sound.stopSong();
  game.state = 'menu';
  game.levelData = null;
  ui.showLobby();
}

function togglePause() {
  if (game.state === 'playing') {
    game.state = 'paused';
    sound.pauseSong();
    keys.clear();
    ui.setPaused(true, game.beatmap?.title);
  } else if (game.state === 'paused') {
    game.state = 'playing';
    sound.resumeSong();
    ui.setPaused(false);
    game.lastFrame = performance.now();
  }
}

// ---------------------------------------------------------------------------
// GAMEPLAY CALLBACKS
// ---------------------------------------------------------------------------
const playerCallbacks = {
  onJump: () => {
    sound.playJump();
    if (game.levelData?.isInteractiveTutorial) tutorial.onJump();
  },
  onTrampoline: (tramp) => {
    sound.playTrampoline();
    vfx.addShake(7, 0.12, 0, -1);
    vfx.spawnHitBurst(tramp.x + tramp.w * 0.5, tramp.y, '#00f5d4', false, 'up');
    vfx.spawnCallout(player.x, player.y - 75, '¡BOING! ↑', '#00f5d4', 1.15);
  },
  onChargeReady: () => {
    sound.playChargeReady();
    vfx.spawnTrailParticle(player.x, player.y - 35, '#ffe600', 14);
  },
  onAirJump: () => {
    sound.playAirJump();
    if (game.levelData?.isInteractiveTutorial) tutorial.onAirJump();
    vfx.spawnTrailParticle(player.x, player.y - 16, '#ffffff', 14);
    vfx.spawnTrailParticle(player.x - 16, player.y - 12, '#00f0ff', 10);
    vfx.spawnTrailParticle(player.x + 16, player.y - 12, '#ffffff', 10);
    vfx.spawnTrailParticle(player.x - 8, player.y + 4, '#8cf8ff', 8);
    vfx.spawnTrailParticle(player.x + 8, player.y + 4, '#00f0ff', 8);
  },
  onSwing: (dir, angle) => {
    sound.playSwing(dir, combat.feverLevel);
    if (game.levelData?.isInteractiveTutorial) tutorial.onSwing();
    vfx.addSwingArc(
      player.x,
      player.y - player.height * 0.5,
      dir,
      combat.feverLevel,
      false,
      typeof angle === 'number' && Number.isFinite(angle) ? angle : null
    );
  },
  onWaveSwing: (dir, angle) => {
    sound.playWaveSwing();
    if (game.levelData?.isInteractiveTutorial) tutorial.onWaveSwing();
    const cy = player.y - player.height * 0.5;
    vfx.addSwingArc(
      player.x,
      cy,
      dir,
      combat.feverLevel,
      true,
      typeof angle === 'number' && Number.isFinite(angle) ? angle : null
    );
    vfx.addShake(9, 0.14, Math.cos(angle), Math.sin(angle));
    vfx.spawnCallout(player.x, player.y - 88, '🌊 ¡ONDA! 🌊', '#00f0ff', 1.25);
    combat.spawnDirectionalWave(player.x + Math.cos(angle) * 28, cy + Math.sin(angle) * 28, angle);
  },
  onSpecialSwing: () => {
    sound.playMeowSpecial();
    if (game.levelData?.isInteractiveTutorial) tutorial.onSpecialSwing();
    vfx.addSpinSmear(player.x, player.y - player.height * 0.5, player.getSpecialRadius(), combat.feverLevel);
    vfx.addShake(11, 0.16, 0, -0.5);
    vfx.spawnCallout(player.x, player.y - 95, '🐱 ¡GIRO MIAU! ✨', '#00f0ff', 1.32);
  },
  onMegaWave: () => {
    sound.playMegaWave();
    if (game.levelData?.isInteractiveTutorial) tutorial.onMegaWave();
    const cy = player.y - player.height * 0.5;
    vfx.addSpinSmear(player.x, cy, player.getSpecialRadius() * 1.45, 2);
    vfx.addImpactFlash('#00f0ff', 0.65);
    vfx.addShake(18, 0.30, 0, -0.5);
    vfx.spawnCallout(player.x, player.y - 105, '🌊🐱 ¡MEGA ONDA 360°! 💥', '#ffe600', 1.5);
    combat.spawnRadialMegaWave(player.x, cy);
  },
  onPitRescue: () => {
    sound.playHurt(player.lives);
    vfx.addImpactFlash('#ff1e56', 0.6);
    vfx.addShake(14, 0.25, 0, -1);
    vfx.spawnCallout(player.x, player.y - 90, '¡AL ABISMO! -1 ♥', '#ff1e56', 1.2);
    combat.combo = 0;
    combat.comboTimer = 0;
    combat.feverLevel = 0;
    combat.onBeatStreak = 0;
    combat.onBeatAirStreak = 0;
  },
  onScrollDeath: () => {
    vfx.addImpactFlash('#ff1e56', 0.9);
    vfx.addShake(24, 0.5, 1, 0);
  }
};

const enemyCallbacks = {
  onDominoKill: (victim, source) => combat.handleDominoKill(victim, source, sound, vfx, player),
  onCrateBreak: (crate, source) => combat.handleProjectileCrateBreak(crate, source, sound, vfx, player),
  onEnemyShoot: () => sound.playEnemyShoot(),
  onProjectileBounce: (enemy) => {
    vfx.addShake(4, 0.08, 0, 1);
    vfx.spawnTrailParticle(enemy.x, enemy.y + enemy.radius, '#ffffff', 8);
  }
};

const combatCallbacks = {
  onPinataSmashed: () => {
    if (game.levelData?.isInteractiveTutorial) tutorial.onPinataSmashed();
    if (game.state === 'playing') {
      game.state = 'celebrating';
      game.stateTimer = 0;
      game.fireworkTimer = 0.4;
    }
  },
  onEnemyHit: (enemy, info) => {
    if (game.levelData?.isInteractiveTutorial) tutorial.onEnemyHit(enemy, info);
  },
  onPogo: () => {
    if (game.levelData?.isInteractiveTutorial) tutorial.onPogo();
  },
  onCrystalBreak: () => {
    if (game.levelData?.isInteractiveTutorial) tutorial.onCrystalBreak();
  },
  onPlayerHurt: () => {}
};

// ---------------------------------------------------------------------------
// UPDATE
// ---------------------------------------------------------------------------
function currentGameTime() {
  return sound.getSongTime() + game.postEndTime;
}

function updatePlaying(rawDt) {
  const { levelData, enemyManager, beatmap } = game;
  if (sound.isSongEnded()) game.postEndTime += rawDt;
  const songTime = currentGameTime();

  // Camera follows the dynamic scroll timeline (also after the song ends, until the piñata)
  const maxCam = levelData.pinata.x - CONFIG.VIEWPORT_WIDTH * 0.62;
  game.cameraX = Math.min(levelData.timeline.getCameraX(songTime), Math.max(0, maxCam));

  if (!game.scrollStartedCallout && songTime >= CONFIG.SCROLL_GRACE_SEC) {
    game.scrollStartedCallout = true;
    vfx.spawnCallout(game.cameraX + 240, 210, '⚡ ¡A CORRER! >>', '#00f0ff', 1.25);
  }

  const climax = levelData.climax;
  if (!game.climaxAnnounced && climax && songTime >= climax.start && songTime <= climax.end) {
    game.climaxAnnounced = true;
    sound.playFeverActivate(2);
    vfx.triggerClimaxBanner(1.25);
    vfx.addImpactFlash('#00d4ff', 0.45);
    vfx.addShake(16, 0.34, 0, 0);
  }

  const { physicsDt } = combat.stepTime(rawDt);
  if (physicsDt > 0) {
    const input = readInput();
    let remaining = physicsDt;
    let first = true;
    while (remaining > 1e-6) {
      const step = Math.min(MAX_SUBSTEP, remaining);
      remaining -= step;
      const stepInput = first ? input : { ...input, jumpPressed: false, attackPressed: false, attackReleased: false };
      first = false;

      player.update(step, stepInput, levelData, game.cameraX, playerCallbacks);
      const enemyTime = songTime + CONFIG.ENEMY_VISUAL_LEAD_SEC;
      enemyManager.update(step, enemyTime, { cameraX: game.cameraX, player, callbacks: enemyCallbacks });
      combat.updateWaves(step, {
        player,
        enemyManager,
        levelData,
        soundEngine: sound,
        vfx,
        callbacks: combatCallbacks
      });
      combat.resolveFrame({
        songTime,
        player,
        enemyManager,
        levelData,
        soundEngine: sound,
        vfx,
        callbacks: combatCallbacks
      });
      if (levelData.isInteractiveTutorial) {
        tutorial.update(step, songTime, {
          input: stepInput,
          player,
          enemyManager,
          levelData,
          sound,
          vfx
        });
      }
      if (player.dead || game.state !== 'playing') break;
    }
    edges.jump = false;
    edges.attack = false;
    edges.attackReleased = false;
  }

  // Comet sparkle trails for batted enemies
  for (const e of enemyManager.enemies) {
    if (e.state === 'batted' && Math.random() < 0.6) {
      const c = e.band === 'kick' ? CONFIG.COLORS.KICK_GLOW : e.band === 'snare' ? CONFIG.COLORS.SNARE_GLOW : CONFIG.COLORS.CHAOS_PRIMARY;
      vfx.spawnTrailParticle(e.x, e.y, c, 5 + Math.random() * 4);
    }
  }

  if (player.dead && game.state === 'playing') {
    game.deathSongTime = songTime;
    game.state = 'dying';
    game.stateTimer = 0;
    sound.stopSong();
    sound.playGameOver(player.deathReason || 'lives');
    vfx.addImpactFlash('#ff1e56', 0.9);
    vfx.addShake(20, 0.45, 0, 0);
  }

  // Note: Final Piñata is NO LONGER auto-smashed! If you miss the leap over the void, you fall and lose!

  pushHUD(songTime, beatmap);
}

function updateCelebrating(rawDt) {
  game.stateTimer += rawDt;
  const { physicsDt } = combat.stepTime(rawDt);
  if (physicsDt > 0) {
    player.update(physicsDt, { left: false, right: false, up: false, down: false }, game.levelData, game.cameraX, {});
    game.enemyManager.update(physicsDt, currentGameTime(), game.cameraX, enemyCallbacks);
  }
  game.fireworkTimer -= rawDt;
  if (game.fireworkTimer <= 0) {
    game.fireworkTimer = 0.28 + Math.random() * 0.25;
    vfx.spawnFirework(game.cameraX + 200 + Math.random() * (CONFIG.VIEWPORT_WIDTH - 400), 120 + Math.random() * 240);
  }
  if (game.stateTimer >= VICTORY_DELAY) {
    showResults();
  }
  pushHUD(currentGameTime(), game.beatmap);
}

function showResults() {
  game.state = 'results';
  sound.playVictoryFanfare();
  const summary = combat.calculateFinalSummary(player, Math.max(1, game.levelData.enemySpawns.length));
  ui.showVictory({
    ...summary,
    maxLives: CONFIG.PLAYER.MAX_LIVES,
    songHash: game.beatmap.isDemo ? 'demo' : game.beatmap.songHash,
    songTitle: game.beatmap.title,
    isDemo: game.beatmap.isDemo
  });
}

function updateDying(rawDt) {
  game.stateTimer += rawDt;
  game.enemyManager.update(rawDt * 0.3, currentGameTime(), game.cameraX, enemyCallbacks);
  if (game.stateTimer >= DEATH_DELAY) {
    game.state = 'gameover';
    const progressPct = game.beatmap?.duration > 0
      ? Math.min(99, Math.round((game.deathSongTime / game.beatmap.duration) * 100))
      : 0;
    ui.showGameOver({
      reason: player.deathReason || 'lives',
      score: combat.score,
      maxCombo: combat.maxCombo,
      progressPct,
      currentTime: game.deathSongTime,
      duration: game.beatmap.duration
    });
  }
}

function pushHUD(songTime, beatmap) {
  ui.updateHUD({
    lives: player.lives,
    maxLives: CONFIG.PLAYER.MAX_LIVES,
    score: combat.score,
    combo: combat.combo,
    comboProgress: combat.combo > 0 ? combat.comboTimer / CONFIG.COMBO.WINDOW_SEC : 0,
    feverLevel: combat.feverLevel,
    songTitle: beatmap.title,
    bpm: beatmap.bpm,
    manualBpm: Boolean(beatmap.manualBpm),
    currentTime: Math.min(songTime, beatmap.duration),
    duration: beatmap.duration,
    scrollDanger: player.scrollDanger || 0
  });
}

// ---------------------------------------------------------------------------
// MAIN LOOP
// ---------------------------------------------------------------------------
function frame(now) {
  const rawDt = Math.min(0.05, Math.max(0, (now - game.lastFrame) / 1000));
  game.lastFrame = now;

  try {
    switch (game.state) {
      case 'playing':
        updatePlaying(rawDt);
        break;
      case 'celebrating':
        updateCelebrating(rawDt);
        break;
      case 'dying':
        updateDying(rawDt);
        break;
      default:
        break;
    }
    if (game.state !== 'paused') vfx.update(rawDt);
    draw(rawDt);
  } catch (err) {
    console.error('[BEAT BONK] frame error', err);
  }

  requestAnimationFrame(frame);
}

function getBeatPhase(t) {
  // Lock bottom beat reticle 100% to the EXACT beat timestamps the enemies move on!
  const emEvents = game.enemyManager?.normalBeatEvents;
  const beats =
    Array.isArray(emEvents) && emEvents.length >= 2
      ? emEvents.map((e) => e.time)
      : game.beatmap?.beats;
  if (!beats || beats.length < 2) return undefined;
  let lo = 0;
  let hi = beats.length - 1;
  if (t < beats[0] || t >= beats[hi]) {
    const iv = game.enemyManager?.effectiveBeatInterval || game.beatmap?.beatInterval || 0.5;
    const ref = t < beats[0] ? beats[0] : beats[hi];
    return ((((t - ref) / iv) % 1) + 1) % 1;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (beats[mid] <= t) lo = mid;
    else hi = mid;
  }
  return (t - beats[lo]) / Math.max(1e-3, beats[lo + 1] - beats[lo]);
}

function draw(rawDt) {
  const inLevel = game.levelData && game.state !== 'menu' && game.state !== 'loading';
  if (inLevel) {
    const songTime = currentGameTime();
    sound.getLiveSpectrum(spectrum);
    const climax = game.levelData?.climax;
    const inClimax = Boolean(climax && songTime >= climax.start && songTime <= climax.end);
    const effBeatInterval = game.enemyManager?.effectiveBeatInterval || game.beatmap.beatInterval;
    renderer.render({
      songTime,
      beatPulse: { ...sound.getBeatPulse(Math.min(songTime, game.beatmap.duration)), bpm: game.beatmap.bpm, beatInterval: effBeatInterval, beatOffset: game.beatmap.beatOffset, beatPhase: getBeatPhase(songTime) },
      spectrum,
      cameraX: game.cameraX,
      levelData: game.levelData,
      player,
      enemyManager: game.enemyManager,
      combat,
      vfx,
      inClimax,
      scrollDanger: player.scrollDanger || 0
    });
  } else {
    // Attract-mode background behind the lobby: animated sky/city with a fake beat
    game.menuTime += rawDt;
    const t = game.menuTime;
    const phase = (t * 128 / 60) % 1;
    spectrum.fill(0);
    for (let i = 0; i < spectrum.length; i++) {
      spectrum[i] = 90 + 80 * Math.sin(t * 2 + i * 0.5) * Math.exp(-phase * 3);
    }
    renderer.render({
      songTime: t,
      beatPulse: { kickPulse: Math.exp(-phase * 6), snarePulse: Math.exp(-((phase + 0.5) % 1) * 6), beatPulse: Math.exp(-phase * 5), bpm: 128 },
      spectrum,
      cameraX: t * 120,
      levelData: null,
      player: null,
      enemyManager: null,
      combat: null,
      vfx: null
    });
    if (game.state === 'menu' && ui.lobbyView === 'play') {
      refreshCarouselPreviews(t);
    }
  }
}

ui.showLobby();
requestAnimationFrame(frame);

// Debug handle
window.__beatBonk = { game, player, combat, sound, vfx };
