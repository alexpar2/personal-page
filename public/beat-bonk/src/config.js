// Shared configuration, tuning parameters, palette, and cross-module contracts for BEAT BONK!

export const CONFIG = {
  GAME_TITLE: 'BEAT BONK!',
  SUBTITLE: 'Michi vs. El Ritmo',

  // Virtual resolution (16:9 landscape, scaled cleanly to viewport)
  VIEWPORT_WIDTH: 1280,
  VIEWPORT_HEIGHT: 720,
  BASE_GROUND_Y: 580,

  // Audio & Song constraints
  MAX_SONG_DURATION_SEC: 600, // 10 minutes max limit
  MIN_SONG_DURATION_SEC: 8,
  ON_BEAT_WINDOW_SEC: 0.095, // +/- 95ms around the true beat for ON-BEAT homerun launches!
  ENEMY_VISUAL_LEAD_SEC: 0.045, // +45ms motion-onset lead ONLY for enemies so visible motion peaks right on the audio beat
  ENGINE_CALIBRATION_MS: {
    beat_this_small0: 12,    // Measured p-center bias with parabolic sub-frame interpolation: ~+12ms late
    essentia_rhythm2013: 6,  // Measured degara bias across 6 genres: ~+6ms late
    dsp: 4,                  // Measured IIR onset peak bias: ~+4ms late
    manual: 0,
    metronome: 0
  },
  ENEMY_FAST_BPM_THRESHOLD: 120, // Above 120 BPM, halve enemy speed so 1 swing per beat is plausible

  // Difficulty profiles (controls enemy/obstacle/laser density, independent of Hardcore 2x speed!)
  DIFFICULTY: {
    easy: {
      label: 'Fácil',
      obstacleChance: 0.32,
      obstacleSpacingMult: 1.55,
      highGateWeight: 0.06,
      enemySpawnScale: 0.62,
      enemyMinGapMult: 1.42,
      pairChanceMult: 0.25,
      climaxExtraMult: 0.40,
      laserGapMult: 1.55,
      laserChanceMult: 0.55,
      laserComboMult: 0.35,
      maxLaserCombo: 1,
      turretMax: 1
    },
    medium: {
      label: 'Medio',
      obstacleChance: 0.72,
      obstacleSpacingMult: 1.05,
      highGateWeight: 0.10,
      enemySpawnScale: 0.86,
      enemyMinGapMult: 1.12,
      pairChanceMult: 0.75,
      climaxExtraMult: 0.80,
      laserGapMult: 1.15,
      laserChanceMult: 0.85,
      laserComboMult: 0.80,
      maxLaserCombo: 2,
      turretMax: 2
    },
    hard: {
      label: 'Difícil',
      obstacleChance: 0.92,
      obstacleSpacingMult: 0.82,
      highGateWeight: 0.14,
      enemySpawnScale: 1.18,
      enemyMinGapMult: 0.82,
      pairChanceMult: 1.35,
      climaxExtraMult: 1.25,
      laserGapMult: 0.80,
      laserChanceMult: 1.22,
      laserComboMult: 1.25,
      maxLaserCombo: 3,
      turretMax: 4
    }
  },

  // Selectable Characters & Gameplay Bonuses
  CHARACTERS: [
    {
      id: 'michi',
      name: 'Gato Michi',
      bonusText: '🌀 Giro Miau con +24% rango y carga un 35% más rápida',
      specialRadiusMult: 1.24,
      chargeRateMult: 1.35,
      moveSpeedMult: 1.0,
      noCrouchSlowdown: false,
      jumpVelocityMult: 1.0,
      pogoVelocityMult: 1.0,
      onBeatWindowMult: 1.0,
      healAmount: 1,
      allEnemiesGrantAirJump: false,
      groundAirJumpCap: 1,
      airStreakDoubleHeal: false,
      omniPogo: false
    },
    {
      id: 'dog',
      name: 'Perro Punk',
      bonusText: '⚡ +22% velocidad y sin penalización al agacharse',
      specialRadiusMult: 1.0,
      chargeRateMult: 1.0,
      moveSpeedMult: 1.22,
      noCrouchSlowdown: true,
      jumpVelocityMult: 1.0,
      pogoVelocityMult: 1.0,
      onBeatWindowMult: 1.0,
      healAmount: 1,
      allEnemiesGrantAirJump: false,
      groundAirJumpCap: 1,
      airStreakDoubleHeal: false,
      omniPogo: false
    },
    {
      id: 'pigeon',
      name: 'Paloma Urbana',
      bonusText: '🪽 Todo enemigo da salto aéreo (2 en tierra), Pogo 360° y 5x aéreo = +2♥',
      specialRadiusMult: 1.0,
      chargeRateMult: 1.0,
      moveSpeedMult: 1.0,
      noCrouchSlowdown: false,
      jumpVelocityMult: 1.0,
      pogoVelocityMult: 1.0,
      onBeatWindowMult: 1.0,
      healAmount: 1,
      allEnemiesGrantAirJump: true,
      groundAirJumpCap: 2,
      airStreakDoubleHeal: true,
      omniPogo: true
    },
    {
      id: 'frog',
      name: 'Rana DJ',
      bonusText: '🐸 Saltos +13%, Pogo 360° (+18%) y racha 5x aérea = +2♥',
      specialRadiusMult: 1.0,
      chargeRateMult: 1.0,
      moveSpeedMult: 1.0,
      noCrouchSlowdown: false,
      jumpVelocityMult: 1.13,
      pogoVelocityMult: 1.18,
      onBeatWindowMult: 1.0,
      healAmount: 1,
      allEnemiesGrantAirJump: false,
      groundAirJumpCap: 1,
      airStreakDoubleHeal: true,
      omniPogo: true
    },
    {
      id: 'robot',
      name: 'Robot Bot-Beat',
      bonusText: '🤖 Ventana ON-BEAT +32% y curadores/premios dan +2 ♥ vidas',
      specialRadiusMult: 1.0,
      chargeRateMult: 1.0,
      moveSpeedMult: 1.0,
      noCrouchSlowdown: false,
      jumpVelocityMult: 1.0,
      pogoVelocityMult: 1.0,
      onBeatWindowMult: 1.32,
      healAmount: 2,
      allEnemiesGrantAirJump: false,
      groundAirJumpCap: 1,
      airStreakDoubleHeal: false,
      omniPogo: false
    }
  ],

  WEAPONS: [
    { id: 'bat', name: 'Bate Neón' },
    { id: 'allen', name: 'Llave Allen' },
    { id: 'sword', name: 'Espada Neón' },
    { id: 'guitar', name: 'Guitarra Flying-V' },
    { id: 'frying_pan', name: 'Sartén de Hierro' }
  ],

  THEMES: [
    { id: 'neon_city', name: 'Ciudad Neón' },
    { id: 'jungle', name: 'Jungla Cyber' },
    { id: 'desert', name: 'Desierto Dunas' },
    { id: 'factory', name: 'Fábrica Industrial' },
    { id: 'space', name: 'Estación Espacial' }
  ],

  // Auto-scroll speed bounds (modulated dynamically by song section energy)
  // SCROLL_SPEED_SCALE multiplies every per-section target speed in the level generator.
  SCROLL_SPEED_SCALE: 0.62,
  SCROLL_SPEED_MIN: 145,
  SCROLL_SPEED_BASE: 195,
  SCROLL_SPEED_MAX: 295,
  SCROLL_CLIMAX_MULT: 1.28, // Fast, thrilling blue Final Climax ("PRUEBA FINAL") with fair margin for error
  SCROLL_GRACE_SEC: 2.6,    // Margin at song start before auto-scroll begins moving
  SCROLL_RAMP_SEC: 1.0,     // Smooth acceleration ramp after grace period
  SCROLL_WALL_WIDTH: 74, // Visual width of the left Glitch/Noise hazard wall
  SCROLL_DANGER_DIST: 170, // Distance from left wall where warning sparks trigger

  // Player physics & movement
  PLAYER: {
    START_X: 360,
    WIDTH: 46,
    STANDING_HEIGHT: 62,
    CROUCH_HEIGHT: 34,
    MOVE_SPEED: 470,       // Faster than max scroll so player can traverse screen freely
    CROUCH_SPEED: 355,     // Fast enough to slide-keep-up with scroll under high_gate
    ACCEL_GROUND: 3600,
    ACCEL_AIR: 2500,
    GRAVITY: 2350,
    MAX_FALL_SPEED: 1150,
    JUMP_VELOCITY: -860,
    JUMP_CUT_MULTIPLIER: 0.48,
    POGO_VELOCITY: -790,
    TRAMPOLINE_VELOCITY: -1140,
    COYOTE_TIME: 0.11,
    JUMP_BUFFER_TIME: 0.13,
    MAX_LIVES: 5,
    INVULN_TIME: 1.35,
    PIT_DEATH_Y: 790
  },

  // Bat combat & game feel
  BAT: {
    COOLDOWN: 0.175,       // Snappy swing rate
    ACTIVE_TIME: 0.115,    // Active hitbox window
    VISUAL_TIME: 0.20,     // Total swing animation + smear duration
    REACH_X: 118,
    REACH_Y: 112,
    SPECIAL_RADIUS: 152,       // Circular AOE radius for Crystal Crate Spin-Flip attack
    HITSTOP_NORMAL: 0.052,
    HITSTOP_PERFECT: 0.072,
    HITSTOP_DOMINO: 0,         // Zero hitstop on enemy-vs-enemy collisions so movement never stalls
    HITSTOP_PINATA: 0.18,
    LAUNCH_SPEED: 2050,
    LAUNCH_SPEED_PERFECT: 2350,
    DOMINO_LAUNCH_SPEED: 2050,
    MAX_DOMINO_CHAIN: 1,       // Each batted enemy can hit at most 1 other enemy (both explode, no chain reaction)
    BATTED_MAX_LIFETIME: 0.95  // Seconds a batted enemy can stay alive before poofing
  },

  // Combo & Fever (tight window so high Fever / Overdrive feels genuinely earned & special)
  COMBO: {
    WINDOW_SEC: 1.65,
    FEVER_THRESHOLD: 14,
    OVERDRIVE_THRESHOLD: 32,
    ON_BEAT_HEAL_STREAK: 5
  },

  // Scoring
  SCORE: {
    ENEMY_KILL: 100,
    DOMINO_KILL: 160,
    CRATE_BREAK: 40,
    PERFECT_BEAT_BONUS: 75,
    POGO_BONUS: 50,
    BONUS_TARGET: 1500,
    BONUS_TARGET_FULL_HP_EXTRA: 500,
    PINATA_SMASH: 1500,
    LIFE_REMAINING_BONUS: 1000,
    NO_DAMAGE_CLEAR_BONUS: 2500
  },

  // Pop-Neon Cartoon Palette (Muse Dash x Hi-Fi Rush)
  COLORS: {
    BG_TOP: '#110726',
    BG_BOTTOM: '#240b4c',
    INK: '#12081f',         // Thick cel-shaded cartoon outline
    GROUND_FILL: '#1d103b',
    GROUND_TOP: '#ff3ca6',
    PLATFORM_TOP: '#00f5d4',

    // Rhythm color coding (locked in Grill Round 2)
    KICK_PRIMARY: '#ff2a85',     // Magenta / Hot Pink = Kick enemies
    KICK_GLOW: '#ff7eb6',
    SNARE_PRIMARY: '#00f0ff',    // Electric Cyan = Snare enemies
    SNARE_GLOW: '#8cf8ff',
    CHAOS_PRIMARY: '#ffe600',    // Acid Yellow Glitch = Unpredictable enemies
    CHAOS_SECONDARY: '#39ff14',

    // Protagonist (Pop-Neon Street Kitty)
    KITTY_FUR: '#fff6ff',
    KITTY_ACCENT: '#ff4791',
    KITTY_CAP: '#00f0ff',
    BAT_CORE: '#ffd166',
    BAT_FEVER: '#ff2a85',
    BAT_OVERDRIVE: '#00f0ff',

    // Obstacles & Goal
    CRATE: '#ff9f1c',
    BARRIER_DANGER: '#ff1e56',
    GATE_LASER: '#b5179e',
    PINATA_GOLD: '#ffd60a'
  }
};

/*
===============================================================================
CROSS-MODULE DATA CONTRACTS (ALL SUBAGENTS MUST ADHERE STRICTLY TO THESE)
===============================================================================

1. Beatmap (produced by `analyzeAudioBuffer` in `src/audio/analyzer.js`):
   {
     title: string,
     isDemo: boolean,
     duration: number,          // seconds (<= CONFIG.MAX_SONG_DURATION_SEC)
     bpm: number,               // estimated BPM in [85..185]
     beatInterval: number,      // 60 / bpm
     beatOffset: number,        // seconds of first beat grid pulse
     songHash: number,          // deterministic uint32 hash of PCM samples
     kicks: Array<{ time: number, strength: number }>,   // strength in [0..1]
     snares: Array<{ time: number, strength: number }>,  // strength in [0..1]
     hats: Array<{ time: number, strength: number }>,    // strength in [0..1]
     beats: Array<number>,                               // regular beat grid timestamps
     energyCurve: Float32Array | Array<number>,          // 2 samples/sec (0.5s bins), normalized [0..1]
     energyBinSec: number,                               // 0.5
     sections: Array<{ start: number, end: number, kind: 'intro'|'verse'|'buildup'|'drop'|'outro', energy: number }>
   }

2. LevelData (produced by `generateLevel(beatmap, seedOffset)` in `src/world/levelGenerator.js`):
   {
     seed: number,
     duration: number,
     startX: number,            // Player initial X (e.g. 260)
     stageStartX: number,       // Grand finale stage start X
     finishX: number,           // Exact Giant Pinata X reached near beatmap.duration
     timeline: {
       getCameraX(songTime: number): number,
       getScrollSpeed(songTime: number): number,
       getTimeAtX(worldX: number): number
     },
     groundSegments: Array<{ x1: number, x2: number, y: number }>, // sorted by x1; gaps between x2 and next x1 are pits
     platforms: Array<{ id: number, x: number, y: number, w: number, h: number }>, // one-way jump-through platforms
     obstacles: Array<{
       id: number,
       type: 'crate' | 'low_barrier' | 'high_gate',
       x: number,
       y: number,               // top-left Y of solid/hazard box
       w: number,
       h: number,
       clearanceY?: number,     // for high_gate: bottom of laser beam (crouched player passes safely underneath)
       broken: boolean
     }>,
     enemySpawns: Array<{
       id: number,
       type: 'kick_stomper' | 'kick_hopper' | 'snare_drone' | 'snare_lancer' | 'glitch_gremlin' | 'chaos_pogo',
       band: 'kick' | 'snare' | 'chaos',
       spawnTime: number,       // songTime when enemy activates / enters from right
       x: number,               // initial world X
       y: number                // initial world Y (center or feet consistently documented; use center X, center Y for entities!)
     }>,
     pinata: {
       x: number,
       y: number,
       radius: number,
       smashed: boolean
     },
     getGroundYAt(worldX: number): number | null // returns surface Y or null if over pit
   }

3. Bat Swing Direction (`swingDir`):
   'right' | 'left' | 'up' | 'down_air' | 'down_crouch'
===============================================================================
*/
