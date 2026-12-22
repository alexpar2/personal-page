// Pop-Neon DOM Screen Controller, MP3 Drag-Drop Lobby, Live HUD & High-Score Manager for BEAT BONK!
import { CONFIG } from '../config.js';
import { fnv1aHashString } from '../rng.js';

const STORAGE_RECORDS_KEY = 'beat_bonk_records_v1';
const STORAGE_VOLUMES_KEY = 'beat_bonk_volumes_v1';

const RANK_WEIGHT = {
  'S+': 5,
  S: 4,
  A: 3,
  B: 2,
  C: 1
};

const RANK_QUIPS = {
  'S+': '★ ¡DIOS MICHI DEL RITMO! ★',
  S: '🔥 ¡REY DEL BATE NEÓN! 🔥',
  A: '⚡ ¡BATEADOR ESTELAR! ⚡',
  B: '🎵 ¡BUEN GOLPE Y FLOW! 🎵',
  C: '🐾 ¡PIÑATA REVENTADA! 🐾'
};

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function formatScore(num) {
  const n = Math.max(0, Math.round(Number(num) || 0));
  return n.toLocaleString('en-US');
}

function buildCatHeartSVG(active = true) {
  const fill = active ? 'url(#catHeartGrad)' : '#261245';
  const shine = active ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.08)';
  return `
    <svg viewBox="0 0 64 64" width="100%" height="100%" aria-hidden="true">
      <defs>
        <linearGradient id="catHeartGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#ff5ca8" />
          <stop offset="55%" stop-color="#ff2a85" />
          <stop offset="100%" stop-color="#c9186a" />
        </linearGradient>
      </defs>
      <path
        d="M11 23 L15 7 L27 17 Q32 15.5 37 17 L49 7 L53 23 C60 31 56 46 32 59 C8 46 4 31 11 23 Z"
        fill="${fill}"
        stroke="#12081f"
        stroke-width="5.5"
        stroke-linejoin="round"
      />
      <ellipse cx="22" cy="27" rx="5" ry="3" transform="rotate(-25 22 27)" fill="${shine}" />
    </svg>
  `;
}

export class GameUI {
  constructor(callbacks = {}) {
    this.callbacks = { ...callbacks };
    this.selectedFile = null;
    this.activeScreen = 'lobby';
    this.currentSongHash = 'demo';
    this.currentSongTitle = 'Canción Demo Synth';

    this.musicVolume = 0.85;
    this.sfxVolume = 0.90;
    this.aimMode = 'mouse'; // 'mouse' | 'wasd' (8-Dir Keyboard)
    this.attackKey = 'KeyJ'; // 'KeyJ' | 'KeyZ' | 'Enter' | 'ShiftRight'
    this.beatTracker = 'dsp'; // Lightweight DSP-only web demo
    this.audioOffsetMs = 0;
    this.difficulty = 'medium'; // 'easy' | 'medium' | 'hard'
    this.theme = 'neon_city';
    this.character = 'michi';
    this.weapon = 'bat';
    this.lobbyView = 'hub'; // 'hub' | 'play'

    this.lastLives = CONFIG.PLAYER.MAX_LIVES;
    this.maxLivesRendered = 0;
    this.lastScore = -1;
    this.lastCombo = 0;

    this._scoreRollRaf = 0;
    this._scorePopTimeout = 0;
    this._comboPopTimeout = 0;
    this._lastRetryTriggerAt = 0;

    this.els = {};

    if (typeof document !== 'undefined') {
      this._loadSavedVolumes();
      this._loadAimMode();
      this._loadOptions();
      this._cacheDOM();
      this._renderHearts(CONFIG.PLAYER.MAX_LIVES, CONFIG.PLAYER.MAX_LIVES, false);
      this._bindEvents();
      this._syncVolumeUI();
      this._syncAimModeUI();
      this._syncOptionsUI();
      this._syncDifficultyUI();
      this._syncCosmeticsUI();
      this.showLobbyView('hub');
      this.updateBestBadge('demo', 'CANCIÓN DEMO');
    }
  }

  setCallbacks(callbacks = {}) {
    this.callbacks = { ...this.callbacks, ...callbacks };
  }

  _sfx(kind, param) {
    this.callbacks.onUiSfx?.(kind, param);
  }

  get remixMode() {
    return this.isRemixEnabled();
  }

  isRemixEnabled() {
    return Boolean(this.els.chkRemix && this.els.chkRemix.checked);
  }

  setRemixEnabled(enabled) {
    if (this.els.chkRemix) {
      this.els.chkRemix.checked = Boolean(enabled);
    }
  }

  isHardcoreEnabled() {
    return Boolean(this.els.chkHardcore && this.els.chkHardcore.checked);
  }

  setHardcoreEnabled(enabled) {
    if (this.els.chkHardcore) {
      this.els.chkHardcore.checked = Boolean(enabled);
    }
  }

  getManualBpm() {
    const raw = this.els.inputManualBpm?.value?.trim();
    if (!raw) return null;
    const val = Number(raw);
    if (!Number.isFinite(val)) return null;
    return clamp(val, 40, 260);
  }

  setManualBpm(bpm) {
    if (!this.els.inputManualBpm) return;
    if (bpm === null || bpm === undefined || bpm === '') {
      this.els.inputManualBpm.value = '';
      this.els.btnClearBpm?.classList.add('hidden');
    } else {
      this.els.inputManualBpm.value = String(bpm);
      this.els.btnClearBpm?.classList.remove('hidden');
    }
  }

  getAimMode() {
    return this.aimMode === 'wasd' ? 'wasd' : 'mouse';
  }

  getBeatTracker() {
    return 'dsp';
  }

  getAudioOffsetMs() {
    return Number.isFinite(this.audioOffsetMs) ? this.audioOffsetMs : 0;
  }

  getDifficulty() {
    return this.difficulty === 'easy' || this.difficulty === 'hard' ? this.difficulty : 'medium';
  }

  setDifficulty(diff) {
    const valid = diff === 'easy' || diff === 'hard' ? diff : 'medium';
    this.difficulty = valid;
    try { localStorage.setItem('beatbonk_difficulty_v1', valid); } catch {}
    this._syncDifficultyUI();
  }

  _syncDifficultyUI() {
    const diff = this.getDifficulty();
    const idx = diff === 'easy' ? '0' : diff === 'hard' ? '2' : '1';
    const labels = { easy: 'Fácil', medium: 'Medio', hard: 'Difícil' };
    if (this.els.sliderDifficulty) this.els.sliderDifficulty.value = idx;
    if (this.els.valDifficulty) {
      this.els.valDifficulty.textContent = labels[diff] || 'Medio';
      this.els.valDifficulty.className = `diff-val diff-${diff}`;
    }
  }

  getCosmetics() {
    return {
      theme: this.theme || 'neon_city',
      character: this.character || 'michi',
      weapon: this.weapon || 'bat'
    };
  }

  getAttackKey() {
    return ['KeyJ', 'KeyZ', 'Enter', 'ShiftRight'].includes(this.attackKey) ? this.attackKey : 'KeyJ';
  }

  getAttackKeyCodes() {
    switch (this.getAttackKey()) {
      case 'KeyZ':
        return ['KeyZ', 'KeyX', 'KeyJ'];
      case 'Enter':
        return ['Enter', 'NumpadEnter', 'KeyJ'];
      case 'ShiftRight':
        return ['ShiftRight', 'KeyJ'];
      case 'KeyJ':
      default:
        return ['KeyJ', 'KeyK'];
    }
  }

  getPreviewCanvases() {
    return {
      character: this.els.previewCharacter || null,
      weapon: this.els.previewWeapon || null,
      theme: this.els.previewTheme || null
    };
  }

  showLobbyView(view = 'hub') {
    this.lobbyView = view === 'play' ? 'play' : 'hub';
    this.els.lobbyViewHub?.classList.toggle('hidden', this.lobbyView !== 'hub');
    this.els.lobbyViewPlay?.classList.toggle('hidden', this.lobbyView !== 'play');
    if (this.lobbyView === 'play') {
      this._syncCosmeticsUI();
      this.callbacks.onCosmeticsPreviewRefresh?.(this.getCosmetics());
    }
  }

  cycleCharacter(delta) {
    const list = CONFIG.CHARACTERS || [];
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((c) => c.id === this.character));
    const next = list[(idx + delta + list.length) % list.length];
    this.character = next.id;
    try { localStorage.setItem('beatbonk_character_v1', this.character); } catch {}
    this._sfx('switch', delta);
    this._syncCosmeticsUI();
    this._emitOptions();
  }

  cycleWeapon(delta) {
    const list = CONFIG.WEAPONS || [];
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((w) => w.id === this.weapon));
    const next = list[(idx + delta + list.length) % list.length];
    this.weapon = next.id;
    try { localStorage.setItem('beatbonk_weapon_v1', this.weapon); } catch {}
    this._sfx('switch', delta);
    this._syncCosmeticsUI();
    this._emitOptions();
  }

  cycleTheme(delta) {
    const list = CONFIG.THEMES || [];
    if (!list.length) return;
    const idx = Math.max(0, list.findIndex((t) => t.id === this.theme));
    const next = list[(idx + delta + list.length) % list.length];
    this.theme = next.id;
    try { localStorage.setItem('beatbonk_theme_v1', this.theme); } catch {}
    this._sfx('switch', delta);
    this._syncCosmeticsUI();
    this._emitOptions();
  }

  _syncCosmeticsUI() {
    const charObj = (CONFIG.CHARACTERS || []).find((c) => c.id === this.character) || CONFIG.CHARACTERS?.[0];
    const weapObj = (CONFIG.WEAPONS || []).find((w) => w.id === this.weapon) || CONFIG.WEAPONS?.[0];
    const themeObj = (CONFIG.THEMES || []).find((t) => t.id === this.theme) || CONFIG.THEMES?.[0];
    if (this.els.valCharacterName && charObj) this.els.valCharacterName.textContent = charObj.name;
    if (this.els.valCharacterBonus && charObj) this.els.valCharacterBonus.textContent = charObj.bonusText;
    if (this.els.valWeaponName && weapObj) this.els.valWeaponName.textContent = weapObj.name;
    if (this.els.valThemeName && themeObj) this.els.valThemeName.textContent = themeObj.name;
  }

  _emitOptions() {
    this.callbacks.onOptionsChange?.({
      beatTracker: this.beatTracker,
      audioOffsetMs: this.audioOffsetMs,
      attackKey: this.getAttackKey(),
      ...this.getCosmetics()
    });
  }

  _loadOptions() {
    try {
      const tr = localStorage.getItem('beatbonk_beat_tracker_v1');
      if (tr === 'dsp') this.beatTracker = tr;
      const off = localStorage.getItem('beatbonk_audio_offset_ms_v2');
      if (off !== null && Number.isFinite(Number(off))) {
        this.audioOffsetMs = clamp(Math.round(Number(off)), -150, 150);
      }
      const d = localStorage.getItem('beatbonk_difficulty_v1');
      if (d === 'easy' || d === 'medium' || d === 'hard') this.difficulty = d;
      const th = localStorage.getItem('beatbonk_theme_v1');
      if (['neon_city', 'jungle', 'desert', 'factory', 'space'].includes(th)) this.theme = th;
      const ch = localStorage.getItem('beatbonk_character_v1');
      if (['michi', 'dog', 'pigeon', 'robot', 'frog'].includes(ch)) this.character = ch;
      const wp = localStorage.getItem('beatbonk_weapon_v1');
      if (['bat', 'allen', 'sword', 'guitar', 'frying_pan'].includes(wp)) this.weapon = wp;
      const ak = localStorage.getItem('beatbonk_attack_key_v1');
      if (['KeyJ', 'KeyZ', 'Enter', 'ShiftRight'].includes(ak)) this.attackKey = ak;
    } catch {}
  }

  _syncOptionsUI() {
    const hints = {
      beat_this: 'Red neuronal CPJKU (ISMIR 2024) con interpolación sub-frame + regularizador continuo (auto-calibración +12 ms).',
      essentia: 'Essentia.js (MTG UPF) Degara en Web Worker WASM — 6x más rápido + rescate half-tempo (auto-calibración +6 ms).',
      dsp: 'Motor DSP clásico ligero (~100 ms): análisis 100% en navegador y sin descargar modelos pesados.'
    };
    const keyLabels = { KeyJ: 'J/K', KeyZ: 'Z/X', Enter: 'ENTER', ShiftRight: 'SHIFT' };
    if (this.els.selectAttackKey) this.els.selectAttackKey.value = this.getAttackKey();
    if (this.els.kbdAttackKey) this.els.kbdAttackKey.textContent = keyLabels[this.getAttackKey()] || 'J';
    if (this.els.selectBeatTracker) this.els.selectBeatTracker.value = this.getBeatTracker();
    if (this.els.optionsTrackerHint) this.els.optionsTrackerHint.textContent = hints[this.getBeatTracker()] || '';
    if (this.els.sliderAudioOffset) this.els.sliderAudioOffset.value = String(this.getAudioOffsetMs());
    if (this.els.valAudioOffset) {
      const v = this.getAudioOffsetMs();
      this.els.valAudioOffset.textContent = `${v > 0 ? '+' : ''}${v} ms`;
    }
  }

  toggleAimMode() {
    this.aimMode = this.aimMode === 'mouse' ? 'wasd' : 'mouse';
    try {
      localStorage.setItem('beatbonk_aim_mode_v1', this.aimMode);
    } catch {}
    this._sfx('switch', this.aimMode === 'wasd' ? 1 : -1);
    this._syncAimModeUI();
    this.callbacks.onAimModeChange?.(this.aimMode);
  }

  _loadAimMode() {
    try {
      const saved = localStorage.getItem('beatbonk_aim_mode_v1');
      if (saved === 'mouse' || saved === 'wasd') this.aimMode = saved;
    } catch {}
  }

  _syncAimModeUI() {
    const label = this.aimMode === 'wasd' ? 'Teclado 8-Dir' : 'Ratón 360°';
    if (this.els.valAimMode) this.els.valAimMode.textContent = label;
    if (this.els.pauseValAimMode) this.els.pauseValAimMode.textContent = label;
  }

  getVolumes() {
    return {
      music: this.musicVolume,
      sfx: this.sfxVolume,
      musicVolume: this.musicVolume,
      sfxVolume: this.sfxVolume
    };
  }

  _cacheDOM() {
    const byId = (id) => document.getElementById(id);
    this.els = {
      // Screens
      lobby: byId('screen-lobby'),
      loading: byId('screen-loading'),
      hud: byId('screen-hud'),
      pause: byId('screen-pause'),
      gameover: byId('screen-gameover'),
      victory: byId('screen-victory'),

      // Lobby Hub & Play Setup Views
      lobbyViewHub: byId('lobby-view-hub'),
      lobbyViewPlay: byId('lobby-view-play'),
      btnHubPlay: byId('btn-hub-play'),
      btnPlayBack: byId('btn-play-back'),
      btnPlayOptions: byId('btn-play-options'),

      // Lobby controls
      dropzone: byId('mp3-dropzone'),
      fileInput: byId('mp3-file-input'),
      errorBanner: byId('lobby-error-banner'),
      errorText: byId('lobby-error-text'),
      selectedCard: byId('selected-file-card'),
      selectedName: byId('selected-file-name'),
      btnStartMp3: byId('btn-start-mp3'),
      btnPlayDemo: byId('btn-play-demo'),
      btnPlayTutorial: byId('btn-play-tutorial'),
      btnPlayMetronome: byId('btn-play-metronome'),
      btnOpenOptions: byId('btn-open-options'),
      screenOptions: byId('screen-options'),
      selectAttackKey: byId('select-attack-key'),
      kbdAttackKey: byId('kbd-attack-key'),
      selectBeatTracker: byId('select-beat-tracker'),

      // Visual Carousel Selectors
      btnCharPrev: byId('btn-char-prev'),
      btnCharNext: byId('btn-char-next'),
      previewCharacter: byId('preview-character'),
      valCharacterName: byId('val-character-name'),
      valCharacterBonus: byId('val-character-bonus'),
      btnWeaponPrev: byId('btn-weapon-prev'),
      btnWeaponNext: byId('btn-weapon-next'),
      previewWeapon: byId('preview-weapon'),
      valWeaponName: byId('val-weapon-name'),
      btnThemePrev: byId('btn-theme-prev'),
      btnThemeNext: byId('btn-theme-next'),
      previewTheme: byId('preview-theme'),
      valThemeName: byId('val-theme-name'),
      optionsTrackerHint: byId('options-tracker-hint'),
      sliderAudioOffset: byId('slider-audio-offset'),
      valAudioOffset: byId('val-audio-offset'),
      btnResetOffset: byId('btn-reset-offset'),
      btnCloseOptions: byId('btn-close-options'),
      chkRemix: byId('chk-remix-mode'),
      chkHardcore: byId('chk-hardcore-mode'),
      sliderDifficulty: byId('slider-difficulty'),
      valDifficulty: byId('val-difficulty'),
      inputManualBpm: byId('input-manual-bpm'),
      btnClearBpm: byId('btn-clear-bpm'),
      btnAimMode: byId('btn-aim-mode'),
      valAimMode: byId('val-aim-mode'),
      btnPauseAimMode: byId('btn-pause-aim-mode'),
      pauseValAimMode: byId('pause-val-aim-mode'),
      bestBadge: byId('lobby-best-badge'),
      bestLabel: byId('lobby-best-label'),
      bestValue: byId('lobby-best-value'),
      bestRank: byId('lobby-best-rank'),

      // Volume sliders (Lobby + Pause)
      sliderMusic: byId('slider-music-vol'),
      valMusic: byId('val-music-vol'),
      sliderSfx: byId('slider-sfx-vol'),
      valSfx: byId('val-sfx-vol'),
      pauseMusic: byId('pause-music-vol'),
      pauseValMusic: byId('pause-val-music'),
      pauseSfx: byId('pause-sfx-vol'),
      pauseValSfx: byId('pause-val-sfx'),

      // Loading
      loadingLabel: byId('loading-label'),
      loadingBarFill: byId('loading-bar-fill'),
      loadingPct: byId('loading-pct'),

      // HUD
      hudHearts: byId('hud-hearts'),
      hudDangerPill: byId('hud-danger-pill'),
      hudSongTitle: byId('hud-song-title'),
      hudBpm: byId('hud-bpm'),
      hudTime: byId('hud-time'),
      hudProgressFill: byId('hud-progress-fill'),
      hudKittyRunner: byId('hud-kitty-runner'),
      hudScore: byId('hud-score'),
      btnHudPause: byId('btn-hud-pause'),
      hudComboBox: byId('hud-combo-box'),
      hudComboCount: byId('hud-combo-count'),
      hudComboFuse: byId('hud-combo-fuse'),
      hudFeverBadge: byId('hud-fever-badge'),

      // Pause modal
      pauseSongTitle: byId('pause-song-title'),
      btnPauseResume: byId('btn-pause-resume'),
      btnPauseRetry: byId('btn-pause-retry'),
      btnPauseMenu: byId('btn-pause-menu'),

      // Game Over modal
      gameoverCauseBadge: byId('gameover-cause-badge'),
      gameoverDesc: byId('gameover-desc'),
      goScore: byId('go-score'),
      goCombo: byId('go-combo'),
      goProgress: byId('go-progress'),
      btnGameoverRetry: byId('btn-gameover-retry'),
      btnGameoverMenu: byId('btn-gameover-menu'),

      // Victory modal
      victorySongTitle: byId('victory-song-title'),
      vicLives: byId('vic-lives'),
      vicEnemies: byId('vic-enemies'),
      vicCarambolas: byId('vic-carambolas'),
      vicPerfects: byId('vic-perfects'),
      vicMaxCombo: byId('vic-max-combo'),
      vicNoDamageRow: byId('vic-nodamage-row'),
      vicNoDamage: byId('vic-nodamage'),
      vicTotalScore: byId('vic-total-score'),
      vicNewRecord: byId('vic-new-record'),
      vicRankStamp: byId('vic-rank-stamp'),
      vicRankQuip: byId('vic-rank-quip'),
      btnVicRetry: byId('btn-vic-retry'),
      btnVicRemix: byId('btn-vic-remix'),
      btnVicMenu: byId('btn-vic-menu'),

      // Toasts
      toastContainer: byId('ui-toast-container')
    };
  }

  _bindEvents() {
    const { els } = this;

    // 0. Glitchy hover SFX on interactive menu/modal buttons
    const hoverRoots = [els.lobby, els.screenOptions, els.pause, els.gameover, els.victory];
    for (const root of hoverRoots) {
      if (!root) continue;
      root.addEventListener('pointerover', (e) => {
        const btn = e.target?.closest?.('button, .mp3-dropzone, .toggle-pill');
        if (!btn || btn.disabled) return;
        if (e.relatedTarget && btn.contains(e.relatedTarget)) return;
        this._sfx('hover');
      });
    }

    // 1. MP3 File Dropzone & Picker
    if (els.dropzone && els.fileInput) {
      els.dropzone.addEventListener('click', () => {
        this._sfx('click');
        els.fileInput.value = '';
        els.fileInput.click();
      });

      els.dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          els.fileInput.value = '';
          els.fileInput.click();
        }
      });

      els.fileInput.addEventListener('change', (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          this._handleSelectedFile(file);
        }
      });

      for (const evt of ['dragenter', 'dragover']) {
        els.dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          e.stopPropagation();
          els.dropzone.classList.add('drag-over');
        });
      }

      for (const evt of ['dragleave', 'dragend']) {
        els.dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          e.stopPropagation();
          els.dropzone.classList.remove('drag-over');
        });
      }

      els.dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        els.dropzone.classList.remove('drag-over');
        const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (file) {
          this._handleSelectedFile(file);
        }
      });
    }

    // Prevent full-window accidental file navigation when dropping onto the lobby stage
    if (typeof window !== 'undefined') {
      window.addEventListener('dragover', (e) => e.preventDefault());
      window.addEventListener('drop', (e) => {
        e.preventDefault();
        if (this.activeScreen === 'lobby') {
          const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
          if (file) {
            this._handleSelectedFile(file);
          }
        }
      });

      // Safe R shortcut on Game Over screen (debounced & activeScreen-guarded against double fire)
      // and Escape shortcut to close the Options modal
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && els.screenOptions && !els.screenOptions.classList.contains('hidden')) {
          this._sfx('back');
          els.screenOptions.classList.add('hidden');
          return;
        }
        if (this.activeScreen === 'gameover' && (e.key === 'r' || e.key === 'R')) {
          if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
          const now = performance.now();
          if (now - this._lastRetryTriggerAt < 350) return;
          this._lastRetryTriggerAt = now;
          this.callbacks.onRetry?.(this.isRemixEnabled());
        }
      });
    }

    // 2. Hub Navigation & Lobby CTA Buttons
    els.btnHubPlay?.addEventListener('click', () => {
      this._sfx('confirm');
      this.showLobbyView('play');
    });
    els.btnPlayBack?.addEventListener('click', () => {
      this._sfx('back');
      this.showLobbyView('hub');
    });
    els.btnPlayOptions?.addEventListener('click', () => {
      this._sfx('click');
      this._syncOptionsUI();
      els.screenOptions?.classList.remove('hidden');
    });

    // Visual Carousel Arrows (Character, Weapon, Theme)
    els.btnCharPrev?.addEventListener('click', () => this.cycleCharacter(-1));
    els.btnCharNext?.addEventListener('click', () => this.cycleCharacter(1));
    els.btnWeaponPrev?.addEventListener('click', () => this.cycleWeapon(-1));
    els.btnWeaponNext?.addEventListener('click', () => this.cycleWeapon(1));
    els.btnThemePrev?.addEventListener('click', () => this.cycleTheme(-1));
    els.btnThemeNext?.addEventListener('click', () => this.cycleTheme(1));

    els.btnStartMp3?.addEventListener('click', () => {
      if (!this.selectedFile) {
        this._sfx('error');
        this.showError('Primero arrastra o elige un archivo .MP3 de tu equipo.');
        return;
      }
      this._sfx('confirm');
      this.clearError();
      this.callbacks.onStartUploadedFile?.(this.selectedFile, this.isRemixEnabled());
    });

    els.btnPlayDemo?.addEventListener('click', () => {
      this._sfx('confirm');
      this.clearError();
      this.updateBestBadge('demo', 'CANCIÓN DEMO');
      this.callbacks.onPlayDemo?.(this.isRemixEnabled());
    });

    els.btnPlayTutorial?.addEventListener('click', () => {
      this._sfx('confirm');
      this.clearError();
      this.callbacks.onPlayTutorial?.();
    });

    els.btnPlayMetronome?.addEventListener('click', () => {
      this._sfx('confirm');
      this.clearError();
      this.callbacks.onPlayMetronome?.();
    });

    // Options modal (Controls, Sound, Beat Tracker Engine & Audio/Visual Offset)
    els.btnOpenOptions?.addEventListener('click', () => {
      this._sfx('click');
      this._syncOptionsUI();
      els.screenOptions?.classList.remove('hidden');
    });
    els.btnCloseOptions?.addEventListener('click', () => {
      this._sfx('back');
      els.screenOptions?.classList.add('hidden');
    });
    els.screenOptions?.addEventListener('click', (e) => {
      if (e.target === els.screenOptions) {
        this._sfx('back');
        els.screenOptions.classList.add('hidden');
      }
    });
    els.selectAttackKey?.addEventListener('change', () => {
      const ak = els.selectAttackKey.value;
      if (['KeyJ', 'KeyZ', 'Enter', 'ShiftRight'].includes(ak)) {
        this.attackKey = ak;
        try { localStorage.setItem('beatbonk_attack_key_v1', ak); } catch {}
        this._sfx('switch', 1);
        this._syncOptionsUI();
        this._emitOptions();
      }
    });
    els.selectBeatTracker?.addEventListener('change', () => {
      const val = els.selectBeatTracker.value;
      if (val === 'beat_this' || val === 'essentia' || val === 'dsp') {
        this.beatTracker = val;
        try { localStorage.setItem('beatbonk_beat_tracker_v1', val); } catch {}
        this._sfx('switch', 1);
        this._syncOptionsUI();
        this._emitOptions();
      }
    });
    els.sliderAudioOffset?.addEventListener('input', () => {
      this.audioOffsetMs = clamp(Math.round(Number(els.sliderAudioOffset.value) || 0), -150, 150);
      try { localStorage.setItem('beatbonk_audio_offset_ms_v2', String(this.audioOffsetMs)); } catch {}
      this._syncOptionsUI();
      this._emitOptions();
    });
    els.btnResetOffset?.addEventListener('click', () => {
      this.audioOffsetMs = 0;
      try { localStorage.setItem('beatbonk_audio_offset_ms_v2', '0'); } catch {}
      this._sfx('click');
      this._syncOptionsUI();
      this._emitOptions();
    });

    // Difficulty 3-step slider (Fácil / Medio / Difícil)
    els.sliderDifficulty?.addEventListener('input', () => {
      const v = Number(els.sliderDifficulty.value);
      const next = v <= 0 ? 'easy' : v >= 2 ? 'hard' : 'medium';
      const prev = this.getDifficulty();
      this.setDifficulty(next);
      if (next !== prev) this._sfx('switch', v >= 2 ? 1 : v <= 0 ? -1 : 1);
    });

    els.chkRemix?.addEventListener('change', () => this._sfx('switch', els.chkRemix.checked ? 1 : -1));
    els.chkHardcore?.addEventListener('change', () => this._sfx('switch', els.chkHardcore.checked ? 1 : -1));

    // Manual BPM input & Auto reset button
    els.inputManualBpm?.addEventListener('input', () => {
      const hasVal = Boolean(els.inputManualBpm.value.trim());
      els.btnClearBpm?.classList.toggle('hidden', !hasVal);
    });

    els.btnClearBpm?.addEventListener('click', () => {
      this._sfx('back');
      this.setManualBpm(null);
    });

    // Aim Mode toggle (Lobby + Pause)
    els.btnAimMode?.addEventListener('click', () => this.toggleAimMode());
    els.btnPauseAimMode?.addEventListener('click', () => this.toggleAimMode());

    // 3. Synced Volume Sliders (Lobby & Pause)
    const onMusicInput = (e) => {
      this.musicVolume = clamp((Number(e.target.value) || 0) / 100, 0, 1);
      this._syncVolumeUI();
      this._saveVolumes();
      this._emitVolumeChange('music', this.musicVolume);
    };

    const onSfxInput = (e) => {
      this.sfxVolume = clamp((Number(e.target.value) || 0) / 100, 0, 1);
      this._syncVolumeUI();
      this._saveVolumes();
      this._emitVolumeChange('sfx', this.sfxVolume);
    };

    els.sliderMusic?.addEventListener('input', onMusicInput);
    els.pauseMusic?.addEventListener('input', onMusicInput);
    els.sliderSfx?.addEventListener('input', onSfxInput);
    els.pauseSfx?.addEventListener('input', onSfxInput);

    // 4. HUD Pause & Pause Modal Buttons
    els.btnHudPause?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.callbacks.onTogglePause?.();
    });

    els.btnPauseResume?.addEventListener('click', () => {
      this.callbacks.onTogglePause?.();
    });

    els.btnPauseRetry?.addEventListener('click', () => {
      this._triggerRetry(this.isRemixEnabled());
    });

    els.btnPauseMenu?.addEventListener('click', () => {
      this.callbacks.onBackToMenu?.();
    });

    // 5. Game Over Buttons
    els.btnGameoverRetry?.addEventListener('click', () => {
      this._triggerRetry(this.isRemixEnabled());
    });

    els.btnGameoverMenu?.addEventListener('click', () => {
      this.callbacks.onBackToMenu?.();
    });

    // 6. Victory Celebration Buttons
    els.btnVicRetry?.addEventListener('click', () => {
      this._triggerRetry(false);
    });

    els.btnVicRemix?.addEventListener('click', () => {
      this.setRemixEnabled(true);
      if (typeof this.callbacks.onRemix === 'function') {
        this.callbacks.onRemix(true);
      } else {
        this._triggerRetry(true);
      }
    });

    els.btnVicMenu?.addEventListener('click', () => {
      this.callbacks.onBackToMenu?.();
    });
  }

  _triggerRetry(isRemix) {
    this._lastRetryTriggerAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.callbacks.onRetry?.(isRemix);
  }

  _handleSelectedFile(file) {
    this.clearError();

    const name = file.name || 'pista.mp3';
    const isAudioMime = typeof file.type === 'string' && file.type.startsWith('audio/');
    const isAudioExt = /\.(mp3|wav|ogg|flac|m4a|aac|webm|opus)$/i.test(name);

    if (!isAudioMime && !isAudioExt) {
      this._sfx('error');
      this.showError('Archivo no compatible. Por favor elige un archivo .MP3 o de audio válido.');
      return;
    }

    if (file.size === 0) {
      this._sfx('error');
      this.showError('El archivo seleccionado está vacío.');
      return;
    }

    this._sfx('confirm');
    this.selectedFile = file;
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);

    if (this.els.selectedName) {
      this.els.selectedName.textContent = `${name} (${sizeMb} MB)`;
      this.els.selectedName.title = name;
    }
    this.els.selectedCard?.classList.remove('hidden');
    if (this.els.btnStartMp3) {
      this.els.btnStartMp3.classList.remove('is-waiting');
      this.els.btnStartMp3.classList.add('is-ready');
      this.els.btnStartMp3.textContent = '▶ ¡A BATEAR!';
    }
    if (this.lobbyView !== 'play') {
      this.showLobbyView('play');
    }

    // Look up if this exact file has a mapped songHash record already
    const fileKey = this._fileAliasKey(file);
    this.updateBestBadge(fileKey, name.replace(/\.[^/.]+$/, ''));

    this.callbacks.onSelectFile?.(file, { remix: this.isRemixEnabled() });
  }

  _fileAliasKey(file) {
    return `file_${fnv1aHashString(`${file.name}:${file.size}`)}`;
  }

  // ===========================================================================
  // VOLUME PERSISTENCE & SYNC
  // ===========================================================================

  _loadSavedVolumes() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(STORAGE_VOLUMES_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (typeof parsed.music === 'number') this.musicVolume = clamp(parsed.music, 0, 1);
      if (typeof parsed.sfx === 'number') this.sfxVolume = clamp(parsed.sfx, 0, 1);
    } catch (_) {
      // Ignore storage access failures
    }
  }

  _saveVolumes() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(
        STORAGE_VOLUMES_KEY,
        JSON.stringify({ music: this.musicVolume, sfx: this.sfxVolume })
      );
    } catch (_) {
      // Ignore
    }
  }

  _syncVolumeUI() {
    const mPct = Math.round(this.musicVolume * 100);
    const sPct = Math.round(this.sfxVolume * 100);

    if (this.els.sliderMusic) this.els.sliderMusic.value = String(mPct);
    if (this.els.pauseMusic) this.els.pauseMusic.value = String(mPct);
    if (this.els.valMusic) this.els.valMusic.textContent = `${mPct}%`;
    if (this.els.pauseValMusic) this.els.pauseValMusic.textContent = `${mPct}%`;

    if (this.els.sliderSfx) this.els.sliderSfx.value = String(sPct);
    if (this.els.pauseSfx) this.els.pauseSfx.value = String(sPct);
    if (this.els.valSfx) this.els.valSfx.textContent = `${sPct}%`;
    if (this.els.pauseValSfx) this.els.pauseValSfx.textContent = `${sPct}%`;
  }

  _emitVolumeChange(kind, value) {
    this.callbacks.onVolumeChange?.({
      music: this.musicVolume,
      sfx: this.sfxVolume,
      musicVolume: this.musicVolume,
      sfxVolume: this.sfxVolume,
      kind,
      value
    });
  }

  // ===========================================================================
  // LOCALSTORAGE PER-SONG HIGH SCORES
  // ===========================================================================

  _readAllRecords() {
    try {
      if (typeof localStorage === 'undefined') return {};
      const raw = localStorage.getItem(STORAGE_RECORDS_KEY);
      return raw ? JSON.parse(raw) || {} : {};
    } catch (_) {
      return {};
    }
  }

  _writeAllRecords(map) {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(map));
    } catch (_) {
      // Ignore quota / private mode restrictions
    }
  }

  getBestRecord(songHash) {
    if (songHash === undefined || songHash === null) return null;
    const all = this._readAllRecords();
    const key = String(songHash);
    return all[key] || null;
  }

  saveRecord(songHash, summary = {}) {
    if (songHash === undefined || songHash === null) {
      return { isNewRecord: false, record: null };
    }

    const all = this._readAllRecords();
    const key = String(songHash);
    const prev = all[key] || null;

    const totalScore = Math.max(
      0,
      Math.round(Number(summary.totalScore ?? summary.finalScore ?? summary.score ?? 0))
    );
    const rank = summary.rank || this._computeFallbackRank(summary, totalScore);
    const maxCombo = Math.max(0, Math.round(Number(summary.maxCombo ?? summary.combo ?? 0)));
    const noDamage = Boolean(
      summary.noDamageBonus > 0 || summary.noDamage || summary.livesLost === 0
    );
    const title = summary.songTitle || summary.title || this.currentSongTitle || 'Pista';

    const isNewRecord = !prev || totalScore > (prev.bestScore || 0);

    const bestRank =
      !prev || (RANK_WEIGHT[rank] || 0) >= (RANK_WEIGHT[prev.bestRank] || 0)
        ? rank
        : prev.bestRank;

    const updated = {
      songHash: key,
      title,
      bestScore: prev ? Math.max(prev.bestScore || 0, totalScore) : totalScore,
      bestRank,
      maxCombo: prev ? Math.max(prev.maxCombo || 0, maxCombo) : maxCombo,
      noDamage: Boolean((prev && prev.noDamage) || noDamage),
      updatedAt: Date.now()
    };

    all[key] = updated;

    // Mirror under 'demo' or selected file alias so Lobby displays it immediately on future visits!
    if (summary.isDemo || key === 'demo') {
      all.demo = updated;
    } else if (this.selectedFile) {
      all[this._fileAliasKey(this.selectedFile)] = updated;
    }

    this._writeAllRecords(all);
    this.updateBestBadge(key, title);

    return { isNewRecord, record: updated };
  }

  updateBestBadge(songHash = 'demo', songTitle = 'CANCIÓN DEMO') {
    const rec = this.getBestRecord(songHash);
    const shortTitle = String(songTitle || 'PISTA').toUpperCase().slice(0, 22);

    if (this.els.bestLabel) {
      this.els.bestLabel.textContent = `RÉCORD (${shortTitle})`;
    }

    if (rec && rec.bestScore > 0) {
      if (this.els.bestValue) {
        this.els.bestValue.textContent = `${formatScore(rec.bestScore)} PTS`;
      }
      if (this.els.bestRank) {
        this.els.bestRank.textContent = rec.bestRank || 'B';
        this.els.bestRank.classList.remove('hidden');
      }
    } else {
      if (this.els.bestValue) {
        this.els.bestValue.textContent = 'SIN RÉCORD AÚN';
      }
      this.els.bestRank?.classList.add('hidden');
    }
  }

  // ===========================================================================
  // ERRORS & TOAST NOTIFICATIONS
  // ===========================================================================

  showError(msg) {
    const message = String(
      msg || 'No se pudo cargar el MP3. Recuerda el límite máximo de 10:00 min.'
    );

    if (this.els.errorBanner && this.els.errorText) {
      this.els.errorText.textContent = message;
      this.els.errorBanner.classList.remove('hidden', 'shake-anim');
      void this.els.errorBanner.offsetWidth;
      this.els.errorBanner.classList.add('shake-anim');
    }

    if (this.els.dropzone) {
      this.els.dropzone.classList.remove('shake-anim');
      void this.els.dropzone.offsetWidth;
      this.els.dropzone.classList.add('shake-anim');
    }

    if (this.activeScreen !== 'lobby') {
      this.showToast(message, 'error');
    }
  }

  clearError() {
    this.els.errorBanner?.classList.add('hidden');
  }

  showToast(msg, type = 'info', durationMs = 3400) {
    if (!this.els.toastContainer || typeof document === 'undefined') return;
    const toast = document.createElement('div');
    toast.className = `arcade-toast${type === 'error' ? ' toast-error' : ''}`;
    toast.textContent = String(msg);
    this.els.toastContainer.appendChild(toast);

    setTimeout(() => {
      toast.remove();
    }, durationMs);
  }

  // ===========================================================================
  // SCREEN TRANSITIONS: LOBBY, LOADING, HUD, PAUSE, GAME OVER, VICTORY
  // ===========================================================================

  _cancelScoreRoll() {
    if (this._scoreRollRaf && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._scoreRollRaf);
      this._scoreRollRaf = 0;
    }
  }

  hideAllOverlays() {
    this._cancelScoreRoll();
    this.els.lobby?.classList.add('hidden');
    this.els.loading?.classList.add('hidden');
    this.els.hud?.classList.add('hidden');
    this.els.pause?.classList.add('hidden');
    this.els.gameover?.classList.add('hidden');
    this.els.victory?.classList.add('hidden');
    this.els.screenOptions?.classList.add('hidden');
  }

  showScreen(name) {
    switch (name) {
      case 'lobby':
      case 'menu':
        this.showLobby();
        break;
      case 'loading':
        this.showLoading();
        break;
      case 'hud':
      case 'playing':
        this.showHUD();
        break;
      case 'pause':
        this.showPause();
        break;
      case 'gameover':
        this.showGameOver();
        break;
      case 'victory':
        this.showVictory();
        break;
      default:
        break;
    }
  }

  showLobby() {
    this.hideAllOverlays();
    this.activeScreen = 'lobby';
    this.els.lobby?.classList.remove('hidden');

    if (this.selectedFile) {
      this.updateBestBadge(
        this._fileAliasKey(this.selectedFile),
        this.selectedFile.name.replace(/\.[^/.]+$/, '')
      );
    } else {
      this.updateBestBadge('demo', 'CANCIÓN DEMO');
    }
  }

  showMenu() {
    this.showLobby();
  }

  showLoading(label = 'Analizando frecuencias y armando el escenario...', pct = 10) {
    this.els.lobby?.classList.add('hidden');
    this.els.pause?.classList.add('hidden');
    this.els.gameover?.classList.add('hidden');
    this.els.victory?.classList.add('hidden');
    this.els.loading?.classList.remove('hidden');
    this.activeScreen = 'loading';
    this.updateLoading(label, pct);
  }

  updateLoading(label, pct) {
    if (label && this.els.loadingLabel) {
      this.els.loadingLabel.textContent = String(label);
    }
    if (typeof pct === 'number' && Number.isFinite(pct)) {
      const p = Math.round(clamp(pct <= 1 && pct > 0 ? pct * 100 : pct, 0, 100));
      if (this.els.loadingBarFill) {
        this.els.loadingBarFill.style.width = `${p}%`;
      }
      if (this.els.loadingPct) {
        this.els.loadingPct.textContent = `${p}%`;
      }
    }
  }

  hideLoading() {
    this.els.loading?.classList.add('hidden');
  }

  showHUD() {
    this.hideAllOverlays();
    this.activeScreen = 'hud';
    this.lastScore = -1;
    this.lastCombo = 0;
    this.els.hud?.classList.remove('hidden');
  }

  hideHUD() {
    this.els.hud?.classList.add('hidden');
  }

  updateHUD({
    lives = CONFIG.PLAYER.MAX_LIVES,
    maxLives = CONFIG.PLAYER.MAX_LIVES,
    score = 0,
    combo = 0,
    comboProgress = 0,
    feverLevel = 0,
    songTitle = '',
    bpm = 128,
    manualBpm = false,
    currentTime = 0,
    duration = 1,
    scrollDanger = 0
  } = {}) {
    if (songTitle) {
      this.currentSongTitle = songTitle;
      if (this.els.hudSongTitle && this.els.hudSongTitle.textContent !== songTitle) {
        this.els.hudSongTitle.textContent = songTitle;
      }
    }

    // 1. 5 Animated SVG Cat-Hearts
    const safeMax = Math.max(1, Math.round(maxLives || CONFIG.PLAYER.MAX_LIVES));
    const safeLives = clamp(Math.round(lives), 0, safeMax);
    if (safeMax !== this.maxLivesRendered || safeLives !== this.lastLives) {
      this._renderHearts(safeLives, safeMax, safeLives < this.lastLives);
      this.lastLives = safeLives;
    }

    // 2. Noise Wall Danger Pill
    const dangerVal =
      typeof scrollDanger === 'boolean' ? (scrollDanger ? 1 : 0) : Number(scrollDanger) || 0;
    if (this.els.hudDangerPill) {
      this.els.hudDangerPill.classList.toggle('hidden', dangerVal < 0.26);
    }

    // 3. Song Progress Bar (Running Kitty -> Star Piñata Goal)
    if (this.els.hudBpm && bpm) {
      this.els.hudBpm.textContent = `${Math.round(bpm)} BPM${manualBpm ? ' ★' : ''}`;
    }
    const safeDur = Math.max(0.1, Number(duration) || 1);
    const pct = clamp((Number(currentTime) / safeDur) * 100, 0, 100);
    if (this.els.hudTime) {
      this.els.hudTime.textContent = `${formatTime(currentTime)} / ${formatTime(safeDur)}`;
    }
    if (this.els.hudProgressFill) {
      this.els.hudProgressFill.style.width = `${pct.toFixed(1)}%`;
    }
    if (this.els.hudKittyRunner) {
      this.els.hudKittyRunner.style.left = `${pct.toFixed(1)}%`;
    }

    // 4. Animated Score Counter
    const roundedScore = Math.max(0, Math.round(Number(score) || 0));
    if (roundedScore !== this.lastScore && this.els.hudScore) {
      const grew = this.lastScore >= 0 && roundedScore > this.lastScore;
      this.els.hudScore.textContent = String(roundedScore).padStart(6, '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      if (grew) {
        this.els.hudScore.classList.add('pop');
        clearTimeout(this._scorePopTimeout);
        this._scorePopTimeout = setTimeout(() => {
          this.els.hudScore?.classList.remove('pop');
        }, 110);
      }
      this.lastScore = roundedScore;
    }

    // 5. Skewed Combo Sticker + Depleting Fuse Bar
    const safeCombo = Math.max(0, Math.round(Number(combo) || 0));
    if (this.els.hudComboBox) {
      if (safeCombo > 0) {
        this.els.hudComboBox.classList.remove('hidden');
        if (this.els.hudComboCount) {
          this.els.hudComboCount.textContent = `${safeCombo}x`;
        }
        if (safeCombo > this.lastCombo) {
          this.els.hudComboBox.classList.add('combo-pop');
          clearTimeout(this._comboPopTimeout);
          this._comboPopTimeout = setTimeout(() => {
            this.els.hudComboBox?.classList.remove('combo-pop');
          }, 125);
        }
        if (this.els.hudComboFuse) {
          const fusePct = clamp(Number(comboProgress) || 0, 0, 1) * 100;
          this.els.hudComboFuse.style.width = `${fusePct.toFixed(1)}%`;
        }
      } else {
        this.els.hudComboBox.classList.add('hidden');
      }
      this.lastCombo = safeCombo;
    }

    // 6. Pulsing FEVER! / OVERDRIVE! Badge
    if (this.els.hudFeverBadge) {
      if (feverLevel >= 2) {
        this.els.hudFeverBadge.textContent = '⚡ OVERDRIVE! x2 ⚡';
        this.els.hudFeverBadge.className = 'fever-badge level-2';
      } else if (feverLevel === 1) {
        this.els.hudFeverBadge.textContent = '🔥 FEVER! 🔥';
        this.els.hudFeverBadge.className = 'fever-badge level-1';
      } else {
        this.els.hudFeverBadge.className = 'fever-badge hidden';
      }
    }
  }

  _renderHearts(lives, maxLives, animateLoss = false) {
    const container = this.els.hudHearts;
    if (!container || typeof document === 'undefined') return;

    if (this.maxLivesRendered !== maxLives || container.children.length !== maxLives) {
      container.innerHTML = '';
      for (let i = 0; i < maxLives; i++) {
        const slot = document.createElement('div');
        slot.className = 'cat-heart active';
        slot.innerHTML = buildCatHeartSVG(true);
        container.appendChild(slot);
      }
      this.maxLivesRendered = maxLives;
    }

    for (let i = 0; i < maxLives; i++) {
      const slot = container.children[i];
      if (!slot) continue;
      const isAlive = i < lives;
      const justLost = animateLoss && i === lives;
      slot.className = `cat-heart ${isAlive ? 'active' : 'lost'}${justLost ? ' just-lost' : ''}`;
      slot.innerHTML = buildCatHeartSVG(isAlive);
    }
  }

  showPause(songTitle = this.currentSongTitle) {
    if (this.els.pauseSongTitle && songTitle) {
      this.els.pauseSongTitle.textContent = `🎵 ${songTitle}`;
    }
    this._syncVolumeUI();
    this.els.hud?.classList.remove('hidden');
    this.els.pause?.classList.remove('hidden');
    this.activeScreen = 'pause';
  }

  hidePause() {
    this.els.pause?.classList.add('hidden');
    if (this.activeScreen === 'pause') {
      this.activeScreen = 'hud';
    }
  }

  setPaused(isPaused, songTitle) {
    if (isPaused) this.showPause(songTitle);
    else this.hidePause();
  }

  showGameOver(info = {}) {
    this._cancelScoreRoll();
    const data = typeof info === 'string' ? { reason: info } : info || {};
    const rawReason = String(data.reason || data.cause || data.deathReason || 'lives').toLowerCase();

    const isScrollWall = /scroll|wall|ruido|noise|left|crush/.test(rawReason);
    const isPit = /pit|fall|void|abismo|caida/.test(rawReason);

    if (this.els.gameoverCauseBadge && this.els.gameoverDesc) {
      if (isScrollWall) {
        this.els.gameoverCauseBadge.className = 'cause-badge cause-wall';
        this.els.gameoverCauseBadge.textContent = '⚡ ¡ATRAPADO POR EL MURO DE RUIDO!';
        this.els.gameoverDesc.textContent =
          '¡El Muro de Ruido del auto-scroll te alcanzó! Deslízate con [S] bajo los portales láser y rompe las cajas a batazos para no quedarte atrás.';
      } else if (isPit) {
        this.els.gameoverCauseBadge.className = 'cause-badge cause-lives';
        this.els.gameoverCauseBadge.textContent = '🕳️ ¡CAÍSTE AL VACÍO!';
        this.els.gameoverDesc.textContent =
          'Caer por un agujero (o fallar el salto final hacia la Piñata) es Game Over inmediato. ¡Usa saltos aéreos matando voladores y pogo para no tocar el vacío!';
      } else {
        this.els.gameoverCauseBadge.className = 'cause-badge cause-lives';
        this.els.gameoverCauseBadge.textContent = '💔 ¡PERDISTE TUS 5 VIDAS MICHI!';
        this.els.gameoverDesc.textContent =
          'Los enemigos agotaron tus 5 corazones. ¡Mantente en el aire para cargar el Giro Miau al doble de velocidad y encadena saltos aéreos matando voladores!';
      }
    }

    const score = Number(data.score ?? data.combatScore ?? 0);
    const maxCombo = Number(data.maxCombo ?? data.combo ?? 0);
    let pct = Number(data.progressPct ?? data.progress ?? 0);
    if (!pct && data.duration > 0 && typeof data.currentTime === 'number') {
      pct = (data.currentTime / data.duration) * 100;
    } else if (pct > 0 && pct <= 1 && data.progress !== undefined && data.progressPct === undefined) {
      pct *= 100;
    }

    if (this.els.goScore) this.els.goScore.textContent = formatScore(score);
    if (this.els.goCombo) this.els.goCombo.textContent = `${Math.round(maxCombo)}x`;
    if (this.els.goProgress) this.els.goProgress.textContent = `${clamp(Math.round(pct), 0, 99)}%`;

    this.els.loading?.classList.add('hidden');
    this.els.pause?.classList.add('hidden');
    this.els.victory?.classList.add('hidden');
    this.els.gameover?.classList.remove('hidden');
    this.activeScreen = 'gameover';
  }

  hideGameOver() {
    this.els.gameover?.classList.add('hidden');
  }

  showVictory(summary = {}) {
    this._cancelScoreRoll();

    const songTitle = summary.songTitle || summary.title || this.currentSongTitle || 'Pista Completada';
    const maxLives = Number(summary.maxLives ?? CONFIG.PLAYER.MAX_LIVES);
    const livesRemaining = clamp(
      Number(summary.livesRemaining ?? summary.lives ?? maxLives),
      0,
      maxLives
    );
    const livesBonus = Number(
      summary.livesBonus ?? livesRemaining * CONFIG.SCORE.LIFE_REMAINING_BONUS
    );
    const enemiesBatted = Number(
      summary.enemiesBatted ?? summary.enemiesKilled ?? summary.kills ?? 0
    );
    const carambolas = Number(
      summary.carambolas ?? summary.dominoKills ?? summary.dominos ?? 0
    );
    const perfectBeats = Number(
      summary.perfectBeats ?? summary.perfectHits ?? 0
    );
    const maxCombo = Number(summary.maxCombo ?? summary.combo ?? 0);

    const hasNoDamage =
      summary.noDamageBonus !== undefined
        ? summary.noDamageBonus > 0
        : Boolean(summary.noDamage ?? (summary.livesLost === 0 && livesRemaining === maxLives));
    const noDamageBonus = hasNoDamage
      ? Number(summary.noDamageBonus || CONFIG.SCORE.NO_DAMAGE_CLEAR_BONUS)
      : 0;

    const totalScore = Math.max(
      0,
      Math.round(Number(summary.totalScore ?? summary.finalScore ?? summary.score ?? 0))
    );
    const rank = summary.rank || this._computeFallbackRank(summary, totalScore);

    let isNewRecord = Boolean(summary.isNewRecord);
    if (summary.songHash !== undefined && summary.isNewRecord === undefined) {
      const saved = this.saveRecord(summary.songHash, {
        ...summary,
        songTitle,
        totalScore,
        rank
      });
      isNewRecord = saved.isNewRecord;
    }

    // Populate Victory DOM
    if (this.els.victorySongTitle) this.els.victorySongTitle.textContent = `🎵 ${songTitle}`;
    if (this.els.vicLives) {
      this.els.vicLives.textContent = `${livesRemaining} / ${maxLives} (+${formatScore(livesBonus)})`;
    }
    if (this.els.vicEnemies) this.els.vicEnemies.textContent = formatScore(enemiesBatted);
    if (this.els.vicCarambolas) this.els.vicCarambolas.textContent = formatScore(carambolas);
    if (this.els.vicPerfects) this.els.vicPerfects.textContent = `${formatScore(perfectBeats)} ★`;
    if (this.els.vicMaxCombo) this.els.vicMaxCombo.textContent = `${formatScore(maxCombo)}x`;

    if (this.els.vicNoDamage) {
      this.els.vicNoDamage.textContent = hasNoDamage ? `+${formatScore(noDamageBonus)}` : '—';
    }
    if (this.els.vicNoDamageRow) {
      this.els.vicNoDamageRow.classList.toggle('highlight-row', hasNoDamage);
    }

    if (this.els.vicNewRecord) {
      this.els.vicNewRecord.classList.toggle('hidden', !isNewRecord);
    }

    // Configure Giant Stamped Comic Rank
    if (this.els.vicRankStamp) {
      const rankClass =
        rank === 'S+'
          ? 'rank-s-plus'
          : rank === 'S'
            ? 'rank-s'
            : rank === 'A'
              ? 'rank-a'
              : rank === 'B'
                ? 'rank-b'
                : 'rank-c';
      this.els.vicRankStamp.textContent = rank;
      this.els.vicRankStamp.className = `rank-stamp ${rankClass}`;
      void this.els.vicRankStamp.offsetWidth;
      this.els.vicRankStamp.classList.add('stamp-slam');
    }

    if (this.els.vicRankQuip) {
      this.els.vicRankQuip.textContent = RANK_QUIPS[rank] || RANK_QUIPS.B;
    }

    // Show modal & start smooth animated score roll-up
    this.els.loading?.classList.add('hidden');
    this.els.pause?.classList.add('hidden');
    this.els.gameover?.classList.add('hidden');
    this.els.hud?.classList.add('hidden');
    this.els.victory?.classList.remove('hidden');
    this.activeScreen = 'victory';

    this._animateScoreRollup(totalScore);
  }

  showResults(summary = {}) {
    this.showVictory(summary);
  }

  hideVictory() {
    this._cancelScoreRoll();
    this.els.victory?.classList.add('hidden');
  }

  _animateScoreRollup(targetScore) {
    if (!this.els.vicTotalScore) return;
    if (typeof requestAnimationFrame !== 'function' || targetScore <= 0) {
      this.els.vicTotalScore.textContent = formatScore(targetScore);
      return;
    }

    const startTime = performance.now();
    const durationMs = 1050;

    const tick = (now) => {
      const t = clamp((now - startTime) / durationMs, 0, 1);
      const easeOut = 1 - Math.pow(1 - t, 3);
      const current = Math.round(targetScore * easeOut);
      if (this.els.vicTotalScore) {
        this.els.vicTotalScore.textContent = formatScore(current);
      }
      if (t < 1) {
        this._scoreRollRaf = requestAnimationFrame(tick);
      } else {
        this._scoreRollRaf = 0;
      }
    };

    this.els.vicTotalScore.textContent = '0';
    this._scoreRollRaf = requestAnimationFrame(tick);
  }

  _computeFallbackRank(summary, totalScore) {
    const livesLost = Number(summary.livesLost ?? 0);
    const maxCombo = Number(summary.maxCombo ?? 0);
    if (livesLost === 0 && (maxCombo >= 25 || totalScore >= 18000)) return 'S+';
    if (livesLost <= 1 && (maxCombo >= 18 || totalScore >= 13000)) return 'S';
    if (livesLost <= 2 && (maxCombo >= 10 || totalScore >= 9000)) return 'A';
    if (totalScore >= 5000) return 'B';
    return 'C';
  }
}
