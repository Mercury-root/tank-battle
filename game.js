/* ==========================================================================
   坦克大战 / TANK BATTLE
   A dependency-free HTML5 canvas survival game.
   ========================================================================== */

(() => {
  'use strict';

  // ------------------------------------------------------------------------
  // Utilities
  // ------------------------------------------------------------------------

  const W = 960;
  const H = 600;
  const BORDER = 24;
  const TAU = Math.PI * 2;
  const ARENA = {
    left: BORDER,
    top: BORDER,
    right: W - BORDER,
    bottom: H - BORDER,
    width: W - BORDER * 2,
    height: H - BORDER * 2,
  };

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const rand = (min, max) => min + Math.random() * (max - min);
  const randInt = (min, max) => Math.floor(rand(min, max + 1));
  const choose = (list) => list[Math.floor(Math.random() * list.length)];
  const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
  const lerp = (a, b, t) => a + (b - a) * t;
  const approach = (value, target, delta) => {
    if (value < target) return Math.min(value + delta, target);
    return Math.max(value - delta, target);
  };

  function angleDiff(a, b) {
    let d = (b - a + Math.PI) % TAU;
    if (d < 0) d += TAU;
    return d - Math.PI;
  }

  function turnToward(current, target, maxStep) {
    const diff = angleDiff(current, target);
    return current + clamp(diff, -maxStep, maxStep);
  }

  function pointInRect(x, y, r) {
    return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  }

  function mulberry32(seed) {
    return function rng() {
      seed |= 0;
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function roundRectPath(g, x, y, w, h, radius) {
    const r = Math.min(radius, Math.abs(w) / 2, Math.abs(h) / 2);
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
  }

  function safeStorageGet(key) {
    try { return window.localStorage.getItem(key); } catch (error) { return null; }
  }

  function safeStorageSet(key, value) {
    try { window.localStorage.setItem(key, value); } catch (error) { /* private mode */ }
  }

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const full = clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean;
    const n = parseInt(full, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }

  // ------------------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------------------

  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const screens = [...document.querySelectorAll('.screen')];
  const scoreEl = document.getElementById('score');
  const waveEl = document.getElementById('wave');
  const bestEl = document.getElementById('best');
  const menuBestEl = document.getElementById('menuBest');
  const armorEl = document.querySelector('.armor');
  const armorTextEl = document.getElementById('armorText');
  const armorFillEl = document.getElementById('armorFill');
  const soundBtn = document.getElementById('soundBtn');
  const pauseBtn = document.getElementById('pauseBtn');
  const finalScoreEl = document.getElementById('finalScore');
  const finalWaveEl = document.getElementById('finalWave');
  const finalKillsEl = document.getElementById('finalKills');
  const newRecordEl = document.getElementById('newRecord');
  const gameoverDescEl = document.getElementById('gameoverDesc');
  const liveRegion = document.getElementById('liveRegion');
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let dpr = 1;

  function setupCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    floorCanvas = buildFloor();
  }

  // ------------------------------------------------------------------------
  // Sound — small synthesized arcade kit (no assets, no dependencies)
  // ------------------------------------------------------------------------

  const Sound = {
    audio: null,
    master: null,
    noiseBuffer: null,
    muted: safeStorageGet('tank-battle-muted') === '1',
    lastEnemyShot: 0,

    init() {
      if (this.audio) {
        if (this.audio.state === 'suspended') this.audio.resume().catch(() => {});
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        this.audio = new AudioCtx();
        this.master = this.audio.createGain();
        this.master.gain.value = 0.22;
        this.master.connect(this.audio.destination);
        this.makeNoiseBuffer();
      } catch (error) {
        this.audio = null;
      }
    },

    makeNoiseBuffer() {
      const length = Math.floor(this.audio.sampleRate * 0.55);
      const buffer = this.audio.createBuffer(1, length, this.audio.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / length);
      }
      this.noiseBuffer = buffer;
    },

    get enabled() { return !this.muted; },

    setMuted(value) {
      this.muted = value;
      safeStorageSet('tank-battle-muted', value ? '1' : '0');
      if (!value) {
        this.init();
        if (this.audio && this.audio.state === 'suspended') this.audio.resume().catch(() => {});
        this.ui();
      }
      refreshSoundButton();
    },

    tone(freq, duration, type = 'square', volume = 0.08, endFreq = null, delay = 0) {
      if (!this.enabled || !this.audio) return;
      const t = this.audio.currentTime + delay;
      const osc = this.audio.createOscillator();
      const gain = this.audio.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t);
      if (endFreq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t + duration);
      }
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(volume, t + Math.min(0.015, duration * 0.2));
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain);
      gain.connect(this.master);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    },

    noise(duration = 0.1, volume = 0.08, cutoff = 1000, delay = 0) {
      if (!this.enabled || !this.audio || !this.noiseBuffer) return;
      const t = this.audio.currentTime + delay;
      const source = this.audio.createBufferSource();
      source.buffer = this.noiseBuffer;
      const filter = this.audio.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, t);
      filter.frequency.exponentialRampToValueAtTime(Math.max(90, cutoff * 0.35), t + duration);
      const gain = this.audio.createGain();
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(this.master);
      source.start(t);
      source.stop(t + duration + 0.02);
    },

    shoot() {
      this.tone(210, 0.075, 'triangle', 0.075, 82);
      this.noise(0.045, 0.028, 1800);
    },

    enemyShoot() {
      const now = performance.now();
      if (now - this.lastEnemyShot < 100) return;
      this.lastEnemyShot = now;
      this.tone(125, 0.06, 'sawtooth', 0.028, 70);
    },

    hit() {
      this.tone(320, 0.055, 'square', 0.035, 130);
      this.noise(0.04, 0.025, 1500);
    },

    wallHit(type) {
      if (type === 'steel') this.tone(780 + rand(-90, 90), 0.045, 'triangle', 0.025, 460);
      else this.noise(0.07, 0.035, 900);
    },

    explode(big = false) {
      this.noise(big ? 0.55 : 0.26, big ? 0.2 : 0.1, big ? 700 : 1200);
      this.tone(big ? 90 : 140, big ? 0.5 : 0.24, 'sine', big ? 0.16 : 0.08, 32);
      if (big) this.tone(60, 0.7, 'triangle', 0.08, 24, 0.03);
    },

    hurt() {
      this.tone(95, 0.24, 'sawtooth', 0.1, 40);
      this.noise(0.18, 0.07, 500);
    },

    shieldHit() {
      this.tone(760, 0.11, 'sine', 0.055, 1080);
    },

    pickup() {
      this.tone(520, 0.08, 'square', 0.045);
      this.tone(780, 0.1, 'square', 0.04, null, 0.075);
      this.tone(1040, 0.14, 'triangle', 0.035, null, 0.15);
    },

    wave() {
      this.tone(160, 0.18, 'sawtooth', 0.05, 220);
      this.tone(240, 0.24, 'triangle', 0.055, 320, 0.15);
      this.tone(360, 0.32, 'triangle', 0.045, 480, 0.32);
    },

    waveClear() {
      this.tone(392, 0.12, 'triangle', 0.05);
      this.tone(523, 0.12, 'triangle', 0.05, null, 0.1);
      this.tone(659, 0.24, 'triangle', 0.055, null, 0.2);
    },

    boss() {
      this.tone(55, 0.8, 'sawtooth', 0.09, 42);
      this.tone(82, 0.6, 'square', 0.035, 70, 0.05);
    },

    ui() {
      this.tone(640, 0.035, 'square', 0.022, 880);
    },
  };

  // ------------------------------------------------------------------------
  // Input
  // ------------------------------------------------------------------------

  const input = {
    keys: new Set(),
    mouse: { x: W / 2, y: H / 2, down: false, seen: false },
    moveStick: { active: false, x: 0, y: 0, magnitude: 0 },
    aimStick: { active: false, x: 0, y: 0, magnitude: 0 },
    isTouch: window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window,
  };

  const MOVE_KEYS = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD',
    'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight',
  ]);

  window.addEventListener('keydown', (event) => {
    if (event.code === 'Enter' && (game.mode === 'menu' || game.mode === 'gameover')) {
      const focused = document.activeElement;
      if (!focused || focused.tagName !== 'BUTTON') {
        event.preventDefault();
        startGame();
      }
      return;
    }

    if (event.code === 'KeyP' || event.code === 'Escape') {
      if (game.mode === 'playing' || game.mode === 'paused') {
        event.preventDefault();
        togglePause();
      }
      return;
    }

    if (MOVE_KEYS.has(event.code) || event.code === 'Space') {
      if (game.mode === 'playing') event.preventDefault();
      input.keys.add(event.code);
    }
  });

  window.addEventListener('keyup', (event) => {
    input.keys.delete(event.code);
  });

  function updateMouseFromEvent(event) {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    input.mouse.x = clamp((event.clientX - rect.left) / rect.width * W, 0, W);
    input.mouse.y = clamp((event.clientY - rect.top) / rect.height * H, 0, H);
  }

  canvas.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    updateMouseFromEvent(event);
    if (game.mode === 'playing') input.mouse.seen = true;
  });

  canvas.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') return;
    if (event.button !== 0) return;
    Sound.init();
    updateMouseFromEvent(event);
    input.mouse.down = true;
    if (game.mode === 'playing') {
      input.mouse.seen = true;
      event.preventDefault();
    }
  });

  window.addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'touch' && event.button === 0) input.mouse.down = false;
  });

  window.addEventListener('pointercancel', () => {
    input.mouse.down = false;
  });

  canvas.addEventListener('pointerleave', () => {
    input.mouse.down = false;
  });

  canvas.addEventListener('contextmenu', (event) => event.preventDefault());

  function clearHeldInput() {
    input.keys.clear();
    input.mouse.down = false;
    resetStick(input.moveStick, document.getElementById('moveZone'));
    resetStick(input.aimStick, document.getElementById('aimZone'));
  }

  // Touch joysticks ---------------------------------------------------------

  function resetStick(stick, zone) {
    stick.active = false;
    stick.x = 0;
    stick.y = 0;
    stick.magnitude = 0;
    stick.pointerId = null;
    if (zone) {
      zone.classList.remove('is-active');
      const knob = zone.querySelector('.touch-knob');
      if (knob) knob.style.transform = 'translate(-50%, -50%)';
    }
  }

  function bindStick(zoneId, stick) {
    const zone = document.getElementById(zoneId);
    if (!zone) return;
    const base = zone.querySelector('.touch-base');
    const knob = zone.querySelector('.touch-knob');

    const update = (event) => {
      if (!stick.active || event.pointerId !== stick.pointerId) return;
      const rect = base.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = event.clientX - cx;
      let dy = event.clientY - cy;
      const maxRadius = rect.width * 0.32;
      const length = Math.hypot(dx, dy);
      if (length > maxRadius) {
        dx = dx / length * maxRadius;
        dy = dy / length * maxRadius;
      }
      stick.x = dx / maxRadius;
      stick.y = dy / maxRadius;
      stick.magnitude = Math.min(1, length / maxRadius);
      knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
    };

    zone.addEventListener('pointerdown', (event) => {
      if (stick.active) return;
      event.preventDefault();
      Sound.init();
      stick.active = true;
      stick.pointerId = event.pointerId;
      zone.classList.add('is-active');
      try { zone.setPointerCapture(event.pointerId); } catch (error) { /* ignore */ }
      update(event);
    });

    zone.addEventListener('pointermove', (event) => {
      if (stick.active) {
        event.preventDefault();
        update(event);
      }
    });

    const end = (event) => {
      if (!stick.active || event.pointerId !== stick.pointerId) return;
      resetStick(stick, zone);
    };

    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    zone.addEventListener('lostpointercapture', end);
  }

  bindStick('moveZone', input.moveStick);
  bindStick('aimZone', input.aimStick);

  if (input.isTouch) document.body.classList.add('is-touch');

  // ------------------------------------------------------------------------
  // Audio controls + overlay UI
  // ------------------------------------------------------------------------

  function refreshSoundButton() {
    soundBtn.classList.toggle('is-off', Sound.muted);
    soundBtn.setAttribute('aria-pressed', String(!Sound.muted));
    soundBtn.setAttribute('aria-label', Sound.muted ? '开启音效' : '关闭音效');
  }

  soundBtn.addEventListener('click', () => {
    Sound.setMuted(!Sound.muted);
  });

  pauseBtn.addEventListener('click', () => {
    if (game.mode === 'playing' || game.mode === 'paused') togglePause();
  });

  overlay.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    Sound.ui();
    if (action === 'start' || action === 'restart') startGame();
    else if (action === 'resume') resumeGame();
    else if (action === 'menu') goToMenu();
  });

  function showScreen(name) {
    screens.forEach((screen) => {
      screen.classList.toggle('is-active', screen.dataset.screen === name);
    });
    overlay.classList.remove('is-hidden');
    document.body.classList.remove('is-playing');
    if (name === 'paused' || name === 'gameover' || name === 'menu') {
      const focusTarget = overlay.querySelector(`.screen[data-screen="${name}"] .btn`);
      if (focusTarget) setTimeout(() => focusTarget.focus({ preventScroll: true }), 60);
    }
  }

  function hideOverlay() {
    overlay.classList.add('is-hidden');
    document.body.classList.add('is-playing');
    canvas.focus({ preventScroll: true });
  }

  // ------------------------------------------------------------------------
  // Map
  // ------------------------------------------------------------------------

  function addBlocks(list, x, y, width, height, type) {
    for (let by = y; by < y + height; by += 40) {
      for (let bx = x; bx < x + width; bx += 40) {
        list.push({
          x: bx,
          y: by,
          w: 40,
          h: 40,
          type,
          hp: type === 'brick' ? 2 : Infinity,
          maxHp: type === 'brick' ? 2 : 1,
          flash: 0,
          seed: (bx * 73856093) ^ (by * 19349663),
        });
      }
    }
  }

  function buildWalls() {
    const walls = [];

    // Dense, mirrored urban cover.
    addBlocks(walls, 160, 120, 120, 40, 'brick');
    addBlocks(walls, 680, 120, 120, 40, 'brick');
    addBlocks(walls, 320, 200, 40, 120, 'brick');
    addBlocks(walls, 600, 200, 40, 120, 'brick');
    addBlocks(walls, 120, 320, 120, 40, 'brick');
    addBlocks(walls, 720, 320, 120, 40, 'brick');
    addBlocks(walls, 240, 440, 80, 40, 'brick');
    addBlocks(walls, 640, 440, 80, 40, 'brick');
    addBlocks(walls, 440, 200, 80, 40, 'brick');

    addBlocks(walls, 440, 80, 80, 40, 'steel');
    addBlocks(walls, 240, 240, 40, 80, 'steel');
    addBlocks(walls, 680, 240, 40, 80, 'steel');
    addBlocks(walls, 440, 300, 80, 40, 'steel');
    addBlocks(walls, 80, 200, 40, 80, 'steel');
    addBlocks(walls, 840, 200, 40, 80, 'steel');

    return walls;
  }

  const SPAWN_POINTS = [
    { x: 88, y: 88 },
    { x: 872, y: 88 },
    { x: 88, y: 512 },
    { x: 872, y: 512 },
  ];

  function circleHitsWalls(x, y, radius) {
    for (let i = 0; i < game.walls.length; i += 1) {
      const wall = game.walls[i];
      const nx = clamp(x, wall.x, wall.x + wall.w);
      const ny = clamp(y, wall.y, wall.y + wall.h);
      const dx = x - nx;
      const dy = y - ny;
      if (dx * dx + dy * dy < radius * radius) return true;
    }
    return false;
  }

  function insideArena(x, y, radius) {
    return x >= ARENA.left + radius && x <= ARENA.right - radius
      && y >= ARENA.top + radius && y <= ARENA.bottom - radius;
  }

  function canStand(x, y, radius) {
    return insideArena(x, y, radius) && !circleHitsWalls(x, y, radius);
  }

  // ------------------------------------------------------------------------
  // Cached environmental art
  // ------------------------------------------------------------------------

  let floorCanvas = null;

  function buildFloor() {
    const c = document.createElement('canvas');
    c.width = Math.round(W * dpr);
    c.height = Math.round(H * dpr);
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rng = mulberry32(0x7a4b13);

    // Deep concrete base.
    g.fillStyle = '#04090b';
    g.fillRect(0, 0, W, H);

    const arenaGradient = g.createLinearGradient(0, BORDER, 0, H - BORDER);
    arenaGradient.addColorStop(0, '#0d1d22');
    arenaGradient.addColorStop(0.55, '#0a181d');
    arenaGradient.addColorStop(1, '#081318');
    g.fillStyle = arenaGradient;
    g.fillRect(BORDER, BORDER, ARENA.width, ARENA.height);

    g.save();
    g.beginPath();
    g.rect(BORDER, BORDER, ARENA.width, ARENA.height);
    g.clip();

    // Grid.
    g.strokeStyle = 'rgba(101, 158, 150, 0.075)';
    g.lineWidth = 1;
    for (let x = BORDER + 40; x < W - BORDER; x += 40) {
      g.beginPath();
      g.moveTo(x + 0.5, BORDER);
      g.lineTo(x + 0.5, H - BORDER);
      g.stroke();
    }
    for (let y = BORDER + 40; y < H - BORDER; y += 40) {
      g.beginPath();
      g.moveTo(BORDER, y + 0.5);
      g.lineTo(W - BORDER, y + 0.5);
      g.stroke();
    }

    // Major grid marks.
    g.strokeStyle = 'rgba(112, 172, 163, 0.095)';
    for (let x = BORDER; x <= W - BORDER; x += 160) {
      g.beginPath();
      g.moveTo(x + 0.5, BORDER);
      g.lineTo(x + 0.5, H - BORDER);
      g.stroke();
    }
    for (let y = BORDER; y <= H - BORDER; y += 160) {
      g.beginPath();
      g.moveTo(BORDER, y + 0.5);
      g.lineTo(W - BORDER, y + 0.5);
      g.stroke();
    }

    // Concrete wear, stains and faint tire tracks.
    for (let i = 0; i < 62; i += 1) {
      const x = rand(BORDER, W - BORDER);
      const y = rand(BORDER, H - BORDER);
      const radius = rand(2, 18);
      g.fillStyle = `rgba(0, 0, 0, ${rand(0.035, 0.11)})`;
      g.beginPath();
      g.ellipse(x, y, radius, radius * rand(0.35, 0.8), rand(0, TAU), 0, TAU);
      g.fill();
    }

    for (let i = 0; i < 18; i += 1) {
      const x = rand(BORDER + 30, W - BORDER - 100);
      const y = rand(BORDER + 30, H - BORDER - 30);
      const length = rand(20, 80);
      const angle = rand(-Math.PI, Math.PI);
      g.strokeStyle = `rgba(0, 0, 0, ${rand(0.05, 0.12)})`;
      g.lineWidth = rand(1, 4);
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo(
        x + Math.cos(angle) * length * 0.5 + rand(-8, 8),
        y + Math.sin(angle) * length * 0.5 + rand(-8, 8),
        x + Math.cos(angle) * length,
        y + Math.sin(angle) * length,
      );
      g.stroke();
    }

    // Cracks.
    g.strokeStyle = 'rgba(0, 0, 0, 0.2)';
    g.lineWidth = 1;
    for (let i = 0; i < 11; i += 1) {
      let x = rand(BORDER + 40, W - BORDER - 40);
      let y = rand(BORDER + 40, H - BORDER - 40);
      g.beginPath();
      g.moveTo(x, y);
      for (let s = 0; s < randInt(2, 5); s += 1) {
        x += rand(-18, 18);
        y += rand(8, 24);
        g.lineTo(x, y);
      }
      g.stroke();
    }

    // Center calibration emblem.
    g.save();
    g.translate(W / 2, H / 2 + 72);
    g.strokeStyle = 'rgba(108, 173, 164, 0.09)';
    g.lineWidth = 1;
    g.beginPath();
    g.arc(0, 0, 74, 0, TAU);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 58, 0, TAU);
    g.stroke();
    g.beginPath();
    g.moveTo(-92, 0); g.lineTo(-52, 0);
    g.moveTo(52, 0); g.lineTo(92, 0);
    g.moveTo(0, -92); g.lineTo(0, -52);
    g.moveTo(0, 52); g.lineTo(0, 92);
    g.stroke();
    g.fillStyle = 'rgba(113, 175, 165, 0.1)';
    g.font = '600 8px "Cascadia Mono", Consolas, monospace';
    g.textAlign = 'center';
    g.fillText('SECTOR 07', 0, -80);
    g.fillText('OPERATION GROUND', 0, 88);
    g.restore();

    // Scattered debris marks.
    for (let i = 0; i < 40; i += 1) {
      g.fillStyle = `rgba(134, 164, 153, ${rand(0.025, 0.08)})`;
      const x = rand(BORDER + 8, W - BORDER - 8);
      const y = rand(BORDER + 8, H - BORDER - 8);
      g.fillRect(x, y, rand(1, 3), rand(1, 2));
    }

    g.restore();

    // Border hazard bands.
    const hazard = (x, y, width, height) => {
      g.save();
      g.beginPath();
      g.rect(x, y, width, height);
      g.clip();
      g.fillStyle = '#0c1415';
      g.fillRect(x, y, width, height);
      g.strokeStyle = 'rgba(240, 180, 58, 0.2)';
      g.lineWidth = 10;
      for (let i = -height; i < width + height; i += 30) {
        g.beginPath();
        g.moveTo(x + i, y + height);
        g.lineTo(x + i + height, y);
        g.stroke();
      }
      g.restore();
    };

    hazard(0, 0, W, BORDER);
    hazard(0, H - BORDER, W, BORDER);
    hazard(0, 0, BORDER, H);
    hazard(W - BORDER, 0, BORDER, H);

    g.strokeStyle = 'rgba(144, 191, 182, 0.26)';
    g.lineWidth = 1;
    g.strokeRect(BORDER + 0.5, BORDER + 0.5, ARENA.width - 1, ARENA.height - 1);
    g.strokeStyle = 'rgba(240, 180, 58, 0.22)';
    g.strokeRect(6.5, 6.5, W - 13, H - 13);

    // Corner brackets.
    const bracket = (x, y, sx, sy) => {
      g.strokeStyle = 'rgba(240, 180, 58, 0.55)';
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(x + sx * 17, y);
      g.lineTo(x, y);
      g.lineTo(x, y + sy * 17);
      g.stroke();
    };
    bracket(10, 10, 1, 1);
    bracket(W - 10, 10, -1, 1);
    bracket(10, H - 10, 1, -1);
    bracket(W - 10, H - 10, -1, -1);

    // Border microtext.
    g.fillStyle = 'rgba(151, 186, 177, 0.22)';
    g.font = '600 7px "Cascadia Mono", Consolas, monospace';
    g.textAlign = 'left';
    g.fillText('TANK COMBAT ZONE', 36, 15);
    g.textAlign = 'right';
    g.fillText('NO MERCY', W - 36, 15);
    g.textAlign = 'left';
    g.fillText('07 // STEEL DISTRICT', 36, H - 7);
    g.textAlign = 'right';
    g.fillText('LOCAL SIMULATION', W - 36, H - 7);

    return c;
  }

  // ------------------------------------------------------------------------
  // Game state
  // ------------------------------------------------------------------------

  const ENEMY_TYPES = {
    grunt: {
      hp: 28,
      speed: 72,
      radius: 18,
      fireMin: 1.55,
      fireMax: 2.35,
      bulletSpeed: 235,
      damage: 12,
      score: 100,
      color: '#e35a52',
      accent: '#ffb0a3',
      range: 225,
      label: '轻型战车',
    },
    raider: {
      hp: 24,
      speed: 104,
      radius: 16,
      fireMin: 1.2,
      fireMax: 1.95,
      bulletSpeed: 270,
      damage: 9,
      score: 150,
      color: '#e99134',
      accent: '#ffd391',
      range: 170,
      label: '突袭战车',
    },
    heavy: {
      hp: 72,
      speed: 47,
      radius: 23,
      fireMin: 2.05,
      fireMax: 2.9,
      bulletSpeed: 215,
      damage: 17,
      score: 260,
      color: '#b269d9',
      accent: '#e6c2ff',
      range: 265,
      burst: 3,
      spread: 0.13,
      label: '重装战车',
    },
    boss: {
      hp: 280,
      speed: 39,
      radius: 31,
      fireMin: 1.8,
      fireMax: 2.5,
      bulletSpeed: 225,
      damage: 15,
      score: 1200,
      color: '#e93f83',
      accent: '#ffc0d9',
      range: 235,
      burst: 5,
      spread: 0.2,
      boss: true,
      label: '指挥战车',
    },
  };

  const POWERUPS = {
    shield: { label: '护盾', color: '#5fe3d0', duration: 9 },
    rapid: { label: '速射', color: '#f0b43a', duration: 9 },
    triple: { label: '三连炮', color: '#ff8bc8', duration: 10 },
    repair: { label: '装甲修复', color: '#8ee06d', duration: 0 },
  };

  const game = {
    mode: 'menu',
    time: 0,
    score: 0,
    best: parseInt(safeStorageGet('tank-battle-best') || '0', 10) || 0,
    bestAtStart: 0,
    kills: 0,
    wave: 1,
    player: null,
    walls: [],
    enemies: [],
    bullets: [],
    particles: [],
    texts: [],
    drops: [],
    pending: [],
    spawnQueue: [],
    spawnTimer: 0,
    introTimer: 0,
    aliveCap: 4,
    waveClear: 0,
    banner: null,
    shake: 0,
    hurtFlash: 0,
    lowHealthPulse: 0,
    sinceDrop: 0,
    deathTimer: 0,
    demo: null,
  };

  game.walls = buildWalls();
  game.demo = createDemoTank();

  function makePlayer() {
    return {
      x: W / 2,
      y: 518,
      radius: 20,
      velocity: { x: 0, y: 0 },
      hp: 100,
      maxHp: 100,
      hullAngle: -Math.PI / 2,
      turretAngle: -Math.PI / 2,
      aimAngle: -Math.PI / 2,
      speed: 194,
      fireCooldown: 0,
      muzzle: 0,
      invulnerable: 1.3,
      tread: 0,
      power: { shield: 0, rapid: 0, triple: 0 },
      recoil: 0,
      moving: false,
    };
  }

  function createDemoTank() {
    return {
      x: 808,
      y: 502,
      radius: 22,
      hullAngle: -Math.PI * 0.34,
      turretAngle: -Math.PI * 0.38,
      color: '#e0a832',
      accent: '#ffe1a1',
      tread: 0,
      player: true,
    };
  }

  function createEnemy(typeKey, x, y) {
    const base = ENEMY_TYPES[typeKey];
    const waveScale = 1 + (game.wave - 1) * 0.1;
    const hp = Math.round(base.hp * (base.boss ? 1 + (game.wave - 5) * 0.05 : waveScale));
    const speed = base.speed * Math.min(1.32, 1 + (game.wave - 1) * 0.018);
    return {
      type: typeKey,
      x,
      y,
      radius: base.radius,
      hp,
      maxHp: hp,
      speed,
      color: base.color,
      accent: base.accent,
      hullAngle: Math.atan2(game.player.y - y, game.player.x - x),
      turretAngle: Math.atan2(game.player.y - y, game.player.x - x),
      aimAngle: 0,
      fireCooldown: rand(base.fireMin * 0.65, base.fireMax),
      fireMin: Math.max(0.7, base.fireMin - game.wave * 0.025),
      fireMax: Math.max(1, base.fireMax - game.wave * 0.03),
      bulletSpeed: base.bulletSpeed,
      damage: base.damage,
      score: base.score + game.wave * 10,
      range: base.range,
      burst: base.burst || 1,
      spread: base.spread || 0,
      boss: Boolean(base.boss),
      spawnProtect: 0.9,
      hitFlash: 0,
      dead: false,
      stuck: 0,
      strafe: Math.random() < 0.5 ? -1 : 1,
      phase: rand(0, TAU),
      tread: 0,
      velocity: { x: 0, y: 0 },
      muzzle: 0,
      turretSpeed: base.boss ? 2.4 : rand(2.7, 3.8),
      radiusBase: base.radius,
      label: base.label,
    };
  }

  function makeParticle(x, y, options) {
    const life = options.life || 0.5;
    game.particles.push({
      x,
      y,
      vx: options.vx || 0,
      vy: options.vy || 0,
      life,
      maxLife: life,
      size: options.size || 3,
      color: options.color || '#ffffff',
      kind: options.kind || 'spark',
      gravity: options.gravity || 0,
      drag: options.drag || 0.95,
      rotation: options.rotation || 0,
      spin: options.spin || 0,
      maxRadius: options.maxRadius || 30,
    });
    if (game.particles.length > 520) game.particles.splice(0, game.particles.length - 520);
  }

  function addText(x, y, value, color = '#ffd572', size = 12) {
    game.texts.push({ x, y, value, color, size, life: 0.9, maxLife: 0.9 });
  }

  // ------------------------------------------------------------------------
  // HUD / game lifecycle
  // ------------------------------------------------------------------------

  let lastHudState = '';

  function addScore(amount) {
    game.score += amount;
    if (game.score > game.best) {
      game.best = game.score;
      safeStorageSet('tank-battle-best', String(game.best));
    }
    updateHUD();
  }

  function updateHUD(force = false) {
    const score = game.score;
    const wave = game.wave;
    const hp = game.player ? Math.max(0, Math.ceil(game.player.hp)) : 100;
    const displayBest = Math.max(game.best, game.score);
    const state = `${score}|${wave}|${hp}|${displayBest}`;
    if (!force && state === lastHudState) return;
    lastHudState = state;

    scoreEl.textContent = String(score).padStart(6, '0');
    waveEl.textContent = String(wave).padStart(2, '0');
    bestEl.textContent = String(displayBest).padStart(6, '0');
    menuBestEl.textContent = String(displayBest).padStart(6, '0');
    armorTextEl.textContent = String(hp);
    armorFillEl.style.width = `${clamp(hp / 100 * 100, 0, 100)}%`;
    armorEl.classList.toggle('is-low', hp <= 30);
  }

  function announce(message) {
    liveRegion.textContent = '';
    setTimeout(() => { liveRegion.textContent = message; }, 20);
  }

  function showBanner(title, sub, duration = 2.2, kind = 'wave') {
    game.banner = { title, sub, time: duration, max: duration, kind };
  }

  function startGame() {
    Sound.init();
    Sound.wave();

    game.walls = buildWalls();
    game.bestAtStart = game.best;
    game.score = 0;
    game.kills = 0;
    game.wave = 1;
    game.enemies = [];
    game.bullets = [];
    game.particles = [];
    game.texts = [];
    game.drops = [];
    game.pending = [];
    game.spawnQueue = [];
    game.spawnTimer = 0;
    game.introTimer = 0;
    game.waveClear = 0;
    game.banner = null;
    game.shake = 0;
    game.hurtFlash = 0;
    game.sinceDrop = 0;
    game.deathTimer = 0;
    game.player = makePlayer();
    input.mouse.seen = false;
    input.mouse.down = false;
    input.keys.clear();
    game.mode = 'playing';

    hideOverlay();
    pauseBtn.classList.remove('is-hidden');
    startWave(1);
    updateHUD(true);
    announce('战斗开始，第 1 波敌军接近。');
  }

  function beginWaveClear() {
    const bonus = 250 * game.wave;
    addScore(bonus);
    game.waveClear = 2.8;
    game.player.hp = Math.min(game.player.maxHp, game.player.hp + 10);
    Sound.waveClear();
    showBanner('区域肃清', `波次奖励 +${bonus}  ·  装甲修复 +10`, 2.4, 'clear');
    updateHUD(true);
    announce(`第 ${game.wave} 波已清除，奖励 ${bonus} 分。`);

    if (game.player.hp < 55 && game.drops.length === 0) {
      spawnDrop('repair', game.player.x, game.player.y - 70);
    }
  }

  function startWave(waveNumber) {
    game.wave = waveNumber;
    game.waveClear = 0;
    game.spawnQueue = buildWave(waveNumber);
    game.aliveCap = Math.min(3 + Math.ceil(waveNumber / 2), 8);
    game.spawnTimer = 1.5;
    game.introTimer = 0.9;
    game.pending = [];

    const bossWave = waveNumber % 5 === 0;
    showBanner(
      `第 ${String(waveNumber).padStart(2, '0')} 波`,
      bossWave ? '警告：指挥战车进入战区' : `${game.spawnQueue.length} 台敌军正在接近`,
      2.15,
      bossWave ? 'boss' : 'wave',
    );

    if (bossWave) {
      Sound.boss();
      announce(`警告，第 ${waveNumber} 波出现指挥战车。`);
    } else {
      announce(`第 ${waveNumber} 波开始。`);
    }
    updateHUD(true);
  }

  function buildWave(waveNumber) {
    const count = Math.min(3 + waveNumber * 2, 20);
    const queue = [];

    for (let i = 0; i < count; i += 1) {
      const roll = Math.random();
      if (waveNumber === 1) {
        queue.push('grunt');
      } else if (waveNumber === 2) {
        queue.push(roll < 0.68 ? 'grunt' : 'raider');
      } else if (waveNumber <= 4) {
        if (roll < 0.36) queue.push('grunt');
        else if (roll < 0.82) queue.push('raider');
        else queue.push('heavy');
      } else {
        if (roll < 0.27) queue.push('grunt');
        else if (roll < 0.68) queue.push('raider');
        else queue.push('heavy');
      }
    }

    if (waveNumber % 5 === 0) queue.push('boss');

    // Shuffle so heavy units don't always arrive last.
    for (let i = queue.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [queue[i], queue[j]] = [queue[j], queue[i]];
    }

    return queue;
  }

  function togglePause() {
    if (game.mode === 'playing') {
      game.mode = 'paused';
      clearHeldInput();
      Sound.ui();
      showScreen('paused');
      announce('游戏已暂停。');
    } else if (game.mode === 'paused') {
      resumeGame();
    }
  }

  function resumeGame() {
    if (game.mode !== 'paused') return;
    game.mode = 'playing';
    input.keys.clear();
    input.mouse.down = false;
    hideOverlay();
    Sound.ui();
    announce('继续战斗。');
  }

  function goToMenu() {
    game.mode = 'menu';
    game.player = null;
    game.enemies = [];
    game.bullets = [];
    game.pending = [];
    game.drops = [];
    game.banner = null;
    game.waveClear = 0;
    input.keys.clear();
    input.mouse.down = false;
    clearHeldInput();
    pauseBtn.classList.add('is-hidden');
    showScreen('menu');
    game.demo = createDemoTank();
    updateHUD(true);
  }

  function endGame() {
    if (game.mode !== 'playing') return;
    game.mode = 'dying';
    game.deathTimer = 1.15;
    clearHeldInput();
    pauseBtn.classList.add('is-hidden');
    Sound.explode(true);
    Sound.hurt();
    const p = game.player;
    createExplosion(p.x, p.y, '#ffb347', 2.4);
    addExplosionRing(p.x, p.y, '#ff8a45', 95);
    game.shake = 16;
    game.hurtFlash = 0.7;
    document.body.classList.remove('is-playing');
  }

  function finishGameOver() {
    game.mode = 'gameover';
    const isRecord = game.score > game.bestAtStart;
    if (game.score > game.best) {
      game.best = game.score;
      safeStorageSet('tank-battle-best', String(game.best));
    }
    finalScoreEl.textContent = String(game.score);
    finalWaveEl.textContent = String(game.wave).padStart(2, '0');
    finalKillsEl.textContent = String(game.kills);
    newRecordEl.hidden = !isRecord;
    gameoverDescEl.innerHTML = game.score > 0
      ? `你坚守到了第 <b>${game.wave}</b> 波，摧毁了 <b>${game.kills}</b> 台敌军战车。`
      : '装甲归零。调整战术，再来一次。';
    pauseBtn.classList.add('is-hidden');
    showScreen('gameover');
    updateHUD(true);
    announce(`战车损毁。最终得分 ${game.score}，抵达第 ${game.wave} 波。`);
  }

  // ------------------------------------------------------------------------
  // Spawning
  // ------------------------------------------------------------------------

  function chooseSpawnPoint() {
    const player = game.player;
    const occupied = [...game.enemies, ...game.pending];
    const valid = SPAWN_POINTS.filter((point) => {
      if (occupied.some((unit) => dist(point.x, point.y, unit.x, unit.y) < 92)) return false;
      return canStand(point.x, point.y, 32);
    });
    const pool = valid.length ? valid : SPAWN_POINTS;
    const sorted = pool
      .map((point) => ({ point, d: dist(point.x, point.y, player.x, player.y) }))
      .sort((a, b) => b.d - a.d);
    const slice = sorted.slice(0, Math.min(2, sorted.length));
    return choose(slice).point;
  }

  function queueSpawn() {
    if (!game.spawnQueue.length) return;
    const point = chooseSpawnPoint();
    const type = game.spawnQueue.shift();
    game.pending.push({
      type,
      x: point.x,
      y: point.y,
      time: 0.85,
      maxTime: 0.85,
    });
  }

  function spawnEnemy(type, x, y) {
    const enemy = createEnemy(type, x, y);
    game.enemies.push(enemy);
    for (let i = 0; i < 15; i += 1) {
      const angle = rand(0, TAU);
      const speed = rand(30, 120);
      makeParticle(x, y, {
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: rand(0.3, 0.7),
        size: rand(1, 3),
        color: enemy.color,
        drag: 0.92,
      });
    }
    addExplosionRing(x, y, enemy.color, 38);
  }

  // ------------------------------------------------------------------------
  // Combat helpers
  // ------------------------------------------------------------------------

  function playerBullet(angle) {
    const p = game.player;
    const muzzle = p.radius + 20;
    const x = p.x + Math.cos(angle) * muzzle;
    const y = p.y + Math.sin(angle) * muzzle;
    game.bullets.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(angle) * 560,
      vy: Math.sin(angle) * 560,
      radius: 3.4,
      team: 'player',
      damage: 15,
      life: 1.6,
      color: '#ffd572',
      dead: false,
    });
    makeParticle(x, y, {
      vx: Math.cos(angle) * 95,
      vy: Math.sin(angle) * 95,
      life: 0.16,
      size: 8,
      color: '#ffe7a6',
      kind: 'flash',
      drag: 0.9,
    });
    game.shake = Math.max(game.shake, 1.1);
    p.muzzle = 0.08;
    p.recoil = 1;
    Sound.shoot();
  }

  function firePlayer() {
    const p = game.player;
    if (p.power.triple > 0) {
      playerBullet(p.turretAngle - 0.11);
      playerBullet(p.turretAngle);
      playerBullet(p.turretAngle + 0.11);
    } else {
      playerBullet(p.turretAngle);
    }
    p.fireCooldown = p.power.rapid > 0 ? 0.105 : 0.225;
  }

  function enemyBullet(enemy, angle) {
    const origin = enemy.radius + 13;
    const x = enemy.x + Math.cos(angle) * origin;
    const y = enemy.y + Math.sin(angle) * origin;
    game.bullets.push({
      x,
      y,
      prevX: x,
      prevY: y,
      vx: Math.cos(angle) * enemy.bulletSpeed,
      vy: Math.sin(angle) * enemy.bulletSpeed,
      radius: enemy.boss ? 4.4 : 3,
      team: 'enemy',
      damage: enemy.damage,
      life: 2.1,
      color: enemy.boss ? '#ff78ac' : '#ff816c',
      dead: false,
    });
    makeParticle(x, y, {
      vx: Math.cos(angle) * 40,
      vy: Math.sin(angle) * 40,
      life: 0.13,
      size: enemy.boss ? 10 : 6,
      color: enemy.boss ? '#ff9fc3' : '#ff9e83',
      kind: 'flash',
      drag: 0.9,
    });
    enemy.muzzle = 0.08;
    Sound.enemyShoot();
  }

  function fireEnemy(enemy) {
    enemy.fireCooldown = rand(enemy.fireMin, enemy.fireMax);
    const shots = enemy.burst || 1;
    for (let i = 0; i < shots; i += 1) {
      const offset = shots > 1 ? (i - (shots - 1) / 2) * enemy.spread : 0;
      enemyBullet(enemy, enemy.turretAngle + offset + rand(-0.018, 0.018));
    }
    if (enemy.boss) game.shake = Math.max(game.shake, 2.2);
  }

  function hitWall(bullet) {
    for (let i = 0; i < game.walls.length; i += 1) {
      const wall = game.walls[i];
      if (!pointInRect(bullet.x, bullet.y, wall)) continue;

      if (wall.type === 'brick') {
        wall.hp -= 1;
        wall.flash = 0.12;
        Sound.wallHit('brick');
        if (wall.hp <= 0) {
          game.walls.splice(i, 1);
          createBrickBurst(wall.x + wall.w / 2, wall.y + wall.h / 2);
          game.shake = Math.max(game.shake, 1.8);
        } else {
          makeParticle(bullet.x, bullet.y, {
            vx: rand(-50, 50),
            vy: rand(-60, 20),
            life: 0.3,
            size: 2.5,
            color: '#d18a5f',
            gravity: 70,
          });
        }
      } else {
        Sound.wallHit('steel');
        for (let s = 0; s < 5; s += 1) {
          makeParticle(bullet.x, bullet.y, {
            vx: rand(-130, 130),
            vy: rand(-130, 90),
            life: rand(0.15, 0.32),
            size: rand(1, 2.4),
            color: '#c6e1dc',
            gravity: 80,
          });
        }
      }
      return true;
    }
    return false;
  }

  function damageEnemy(enemy, amount, hitX, hitY) {
    if (enemy.dead) return;
    enemy.hp -= amount;
    enemy.hitFlash = 0.14;
    Sound.hit();
    for (let i = 0; i < 4; i += 1) {
      makeParticle(hitX, hitY, {
        vx: rand(-90, 90),
        vy: rand(-90, 40),
        life: rand(0.15, 0.36),
        size: rand(1, 2.7),
        color: i % 2 ? '#fff1c1' : enemy.color,
        gravity: 70,
      });
    }

    if (enemy.hp <= 0) {
      enemy.dead = true;
      game.kills += 1;
      addScore(enemy.score);
      addText(enemy.x, enemy.y - enemy.radius - 10, `+${enemy.score}`, enemy.boss ? '#ff9fc3' : '#ffd572', enemy.boss ? 18 : 12);
      createExplosion(enemy.x, enemy.y, enemy.color, enemy.boss ? 2.5 : 1);
      addExplosionRing(enemy.x, enemy.y, enemy.color, enemy.boss ? 110 : 48);
      game.shake = Math.max(game.shake, enemy.boss ? 14 : 5);
      Sound.explode(enemy.boss);
      maybeDrop(enemy);
      if (enemy.boss) announce('指挥战车已摧毁。');
    }
  }

  function hurtPlayer(amount) {
    const p = game.player;
    if (!p || game.mode !== 'playing') return;
    if (p.invulnerable > 0) return;

    if (p.power.shield > 0) {
      p.invulnerable = 0.16;
      Sound.shieldHit();
      addExplosionRing(p.x, p.y, '#5fe3d0', 44);
      return;
    }

    p.hp -= amount;
    p.invulnerable = 0.75;
    game.hurtFlash = 0.5;
    game.shake = Math.max(game.shake, 9);
    Sound.hurt();
    addText(p.x, p.y - 34, `-${amount}`, '#ff6b6b', 14);
    updateHUD();

    if (p.hp <= 0) {
      p.hp = 0;
      updateHUD(true);
      endGame();
    }
  }

  // ------------------------------------------------------------------------
  // Effects
  // ------------------------------------------------------------------------

  function createExplosion(x, y, color, scale = 1) {
    const count = Math.floor(16 * scale);
    for (let i = 0; i < count; i += 1) {
      const angle = rand(0, TAU);
      const speed = rand(40, 190) * scale;
      makeParticle(x, y, {
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: rand(0.25, 0.75) * Math.min(scale, 1.6),
        size: rand(1.2, 4.2) * Math.min(scale, 1.5),
        color: Math.random() < 0.55 ? color : (Math.random() < 0.5 ? '#ffdda0' : '#ffffff'),
        drag: 0.93,
        gravity: 40,
      });
    }
    for (let i = 0; i < Math.floor(6 * scale); i += 1) {
      const angle = rand(0, TAU);
      makeParticle(x + rand(-8, 8), y + rand(-8, 8), {
        vx: Math.cos(angle) * rand(10, 45),
        vy: Math.sin(angle) * rand(10, 45) - 16,
        life: rand(0.5, 1.2),
        size: rand(7, 15) * Math.min(scale, 1.7),
        color: 'rgba(77, 91, 89, 0.55)',
        kind: 'smoke',
        drag: 0.96,
      });
    }
    makeParticle(x, y, {
      life: 0.22,
      size: 18 * scale,
      color: '#fff1cf',
      kind: 'flash',
    });
  }

  function createBrickBurst(x, y) {
    for (let i = 0; i < 9; i += 1) {
      makeParticle(x + rand(-15, 15), y + rand(-15, 15), {
        vx: rand(-100, 100),
        vy: rand(-120, 40),
        life: rand(0.35, 0.8),
        size: rand(2, 5),
        color: i % 3 === 0 ? '#d98a62' : '#8e4f39',
        kind: 'debris',
        gravity: 280,
        rotation: rand(0, TAU),
        spin: rand(-9, 9),
        drag: 0.98,
      });
    }
    for (let i = 0; i < 4; i += 1) {
      makeParticle(x, y, {
        vx: rand(-25, 25),
        vy: rand(-40, 15),
        life: rand(0.3, 0.7),
        size: rand(3, 7),
        color: 'rgba(120, 126, 116, 0.45)',
        kind: 'smoke',
        drag: 0.96,
      });
    }
  }

  function addExplosionRing(x, y, color, maxRadius) {
    makeParticle(x, y, {
      life: 0.45,
      size: 2,
      maxRadius,
      color,
      kind: 'ring',
    });
  }

  // ------------------------------------------------------------------------
  // Player update
  // ------------------------------------------------------------------------

  function nearestEnemy() {
    let nearest = null;
    let nearestDist = Infinity;
    for (const enemy of game.enemies) {
      if (enemy.dead) continue;
      const d = dist(game.player.x, game.player.y, enemy.x, enemy.y);
      if (d < nearestDist) {
        nearestDist = d;
        nearest = enemy;
      }
    }
    return nearest;
  }

  function getAimAngle() {
    const p = game.player;
    if (input.aimStick.active && input.aimStick.magnitude > 0.18) {
      return Math.atan2(input.aimStick.y, input.aimStick.x);
    }
    if (input.mouse.seen) {
      return Math.atan2(input.mouse.y - p.y, input.mouse.x - p.x);
    }
    const target = nearestEnemy();
    if (target) return Math.atan2(target.y - p.y, target.x - p.x);
    return p.hullAngle;
  }

  function moveEntity(entity, dx, dy) {
    let blockedX = false;
    let blockedY = false;
    const nx = entity.x + dx;
    if (insideArena(nx, entity.y, entity.radius) && !circleHitsWalls(nx, entity.y, entity.radius)) {
      entity.x = nx;
    } else {
      blockedX = true;
    }
    const ny = entity.y + dy;
    if (insideArena(entity.x, ny, entity.radius) && !circleHitsWalls(entity.x, ny, entity.radius)) {
      entity.y = ny;
    } else {
      blockedY = true;
    }
    return { blockedX, blockedY };
  }

  function updatePlayer(dt) {
    const p = game.player;
    if (!p) return;

    p.invulnerable = Math.max(0, p.invulnerable - dt);
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    p.muzzle = Math.max(0, p.muzzle - dt);
    p.recoil = Math.max(0, p.recoil - dt * 11);
    for (const key of Object.keys(p.power)) {
      if (p.power[key] > 0) p.power[key] = Math.max(0, p.power[key] - dt);
    }

    let mx = 0;
    let my = 0;
    if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) mx -= 1;
    if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) mx += 1;
    if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) my -= 1;
    if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) my += 1;
    mx += input.moveStick.x;
    my += input.moveStick.y;

    const length = Math.hypot(mx, my);
    if (length > 1) {
      mx /= length;
      my /= length;
    }
    if (length < 0.08) {
      mx = 0;
      my = 0;
    }

    p.moving = Math.hypot(mx, my) > 0.08;
    const targetVx = mx * p.speed;
    const targetVy = my * p.speed;
    const accel = (p.moving ? 1550 : 2100) * dt;
    p.velocity.x = approach(p.velocity.x, targetVx, accel);
    p.velocity.y = approach(p.velocity.y, targetVy, accel);

    const moved = moveEntity(p, p.velocity.x * dt, p.velocity.y * dt);
    if (moved.blockedX) p.velocity.x = 0;
    if (moved.blockedY) p.velocity.y = 0;
    if (Math.abs(p.velocity.x) + Math.abs(p.velocity.y) > 8) {
      p.tread += Math.hypot(p.velocity.x, p.velocity.y) * dt * 0.28;
    }

    if (p.moving) {
      const moveAngle = Math.atan2(targetVy, targetVx);
      p.hullAngle = turnToward(p.hullAngle, moveAngle, 7 * dt);
    }

    const aim = getAimAngle();
    p.aimAngle = aim;
    p.turretAngle = turnToward(p.turretAngle, aim, 11 * dt);

    const wantsFire = input.mouse.down
      || input.keys.has('Space')
      || (input.aimStick.active && input.aimStick.magnitude > 0.34);

    if (wantsFire && p.fireCooldown <= 0 && game.introTimer <= 0) {
      firePlayer();
    }
  }

  // ------------------------------------------------------------------------
  // Enemy AI
  // ------------------------------------------------------------------------

  function directionClear(enemy, angle, distance) {
    const probe = Math.max(30, enemy.radius + 14);
    const x = enemy.x + Math.cos(angle) * (distance || probe);
    const y = enemy.y + Math.sin(angle) * (distance || probe);
    return canStand(x, y, enemy.radius + 3);
  }

  function findEnemyDirection(enemy, desiredAngle) {
    const offsets = [0, 0.48, -0.48, 0.95, -0.95, 1.45, -1.45, 2.05, -2.05, Math.PI];
    for (const offset of offsets) {
      const angle = desiredAngle + offset;
      if (directionClear(enemy, angle, Math.max(36, enemy.radius + 24))) return angle;
    }
    return desiredAngle + Math.PI;
  }

  function updateEnemy(enemy, dt) {
    if (enemy.dead) return;
    const p = game.player;
    if (!p) return;

    enemy.spawnProtect = Math.max(0, enemy.spawnProtect - dt);
    enemy.hitFlash = Math.max(0, enemy.hitFlash - dt);
    enemy.muzzle = Math.max(0, enemy.muzzle - dt);
    enemy.fireCooldown -= dt;

    const dx = p.x - enemy.x;
    const dy = p.y - enemy.y;
    const distance = Math.hypot(dx, dy) || 0.001;
    const toPlayer = Math.atan2(dy, dx);

    // Desired aim with a little prediction, then turret tracking.
    const lead = Math.min(0.55, distance / enemy.bulletSpeed) * 0.42;
    const aimX = p.x + p.velocity.x * lead;
    const aimY = p.y + p.velocity.y * lead;
    enemy.aimAngle = Math.atan2(aimY - enemy.y, aimX - enemy.x) + Math.sin(game.time * 0.8 + enemy.phase) * 0.035;
    enemy.turretAngle = turnToward(enemy.turretAngle, enemy.aimAngle, enemy.turretSpeed * dt);

    let desiredAngle;
    if (distance > enemy.range + 65) {
      desiredAngle = toPlayer;
    } else if (distance < enemy.range - 70) {
      desiredAngle = toPlayer + Math.PI;
    } else {
      desiredAngle = toPlayer + enemy.strafe * (Math.PI / 2) + Math.sin(game.time * 0.65 + enemy.phase) * 0.24;
    }

    // Occasionally circle the player in the opposite direction.
    if (Math.random() < dt * 0.11) enemy.strafe *= -1;

    desiredAngle = findEnemyDirection(enemy, desiredAngle);
    enemy.hullAngle = turnToward(enemy.hullAngle, desiredAngle, 4.4 * dt);

    const speed = enemy.speed * (enemy.spawnProtect > 0 ? 0.35 : 1);
    const oldX = enemy.x;
    const oldY = enemy.y;
    const blocked = moveEntity(
      enemy,
      Math.cos(desiredAngle) * speed * dt,
      Math.sin(desiredAngle) * speed * dt,
    );
    const moved = dist(oldX, oldY, enemy.x, enemy.y);
    if (moved < speed * dt * 0.3) {
      enemy.stuck += dt;
      if (enemy.stuck > 0.32) {
        enemy.strafe *= -1;
        enemy.stuck = 0;
        enemy.phase += rand(1, 2.4);
      }
    } else {
      enemy.stuck = Math.max(0, enemy.stuck - dt * 1.8);
      if (blocked.blockedX || blocked.blockedY) enemy.phase += dt;
      enemy.tread += moved * 0.28;
    }

    // Fire when the turret has a reasonably clear line.
    const aimDelta = Math.abs(angleDiff(enemy.turretAngle, enemy.aimAngle));
    if (enemy.fireCooldown <= 0 && distance < 660 && aimDelta < 0.23) {
      fireEnemy(enemy);
    }
  }

  function separateTanks() {
    const p = game.player;
    for (const enemy of game.enemies) {
      if (enemy.dead) continue;

      // Player is immovable; push the enemy out of its chassis.
      const dx = enemy.x - p.x;
      const dy = enemy.y - p.y;
      const d = Math.hypot(dx, dy) || 0.001;
      const minDist = enemy.radius + p.radius;
      if (d < minDist) {
        const push = (minDist - d) * 0.85;
        const nx = enemy.x + dx / d * push;
        const ny = enemy.y + dy / d * push;
        if (canStand(nx, enemy.y, enemy.radius)) enemy.x = nx;
        if (canStand(enemy.x, ny, enemy.radius)) enemy.y = ny;
      }
    }

    for (let i = 0; i < game.enemies.length; i += 1) {
      const a = game.enemies[i];
      if (a.dead) continue;
      for (let j = i + 1; j < game.enemies.length; j += 1) {
        const b = game.enemies[j];
        if (b.dead) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const minDist = a.radius + b.radius + 3;
        if (d < minDist) {
          const overlap = (minDist - d) * 0.5;
          const ux = dx / d;
          const uy = dy / d;
          if (canStand(a.x - ux * overlap, a.y - uy * overlap, a.radius)) {
            a.x -= ux * overlap;
            a.y -= uy * overlap;
          }
          if (canStand(b.x + ux * overlap, b.y + uy * overlap, b.radius)) {
            b.x += ux * overlap;
            b.y += uy * overlap;
          }
        }
      }
    }
  }

  // ------------------------------------------------------------------------
  // Bullets, powerups, effects update
  // ------------------------------------------------------------------------

  function updateWalls(dt) {
    for (const wall of game.walls) {
      if (wall.flash > 0) wall.flash = Math.max(0, wall.flash - dt);
    }
  }

  function updateBullets(dt) {
    const p = game.player;
    for (const bullet of game.bullets) {
      if (bullet.dead) continue;
      bullet.prevX = bullet.x;
      bullet.prevY = bullet.y;
      bullet.life -= dt;
      bullet.x += bullet.vx * dt;
      bullet.y += bullet.vy * dt;

      if (bullet.life <= 0 || !insideArena(bullet.x, bullet.y, 0)) {
        bullet.dead = true;
        if (insideArena(bullet.x, bullet.y, 0)) {
          for (let i = 0; i < 2; i += 1) {
            makeParticle(bullet.x, bullet.y, {
              vx: rand(-40, 40),
              vy: rand(-40, 20),
              life: 0.18,
              size: 1.5,
              color: bullet.color,
            });
          }
        }
        continue;
      }

      if (hitWall(bullet)) {
        bullet.dead = true;
        continue;
      }

      if (bullet.team === 'player') {
        for (const enemy of game.enemies) {
          if (enemy.dead) continue;
          if (dist(bullet.x, bullet.y, enemy.x, enemy.y) < enemy.radius + bullet.radius) {
            damageEnemy(enemy, bullet.damage, bullet.x, bullet.y);
            bullet.dead = true;
            break;
          }
        }
      } else if (p) {
        if (dist(bullet.x, bullet.y, p.x, p.y) < p.radius + bullet.radius) {
          hurtPlayer(bullet.damage);
          bullet.dead = true;
          for (let i = 0; i < 5; i += 1) {
            makeParticle(bullet.x, bullet.y, {
              vx: rand(-110, 110),
              vy: rand(-110, 70),
              life: rand(0.16, 0.35),
              size: rand(1.2, 2.8),
              color: p.power.shield > 0 ? '#5fe3d0' : '#ffc29d',
              gravity: 60,
            });
          }
        }
      }
    }

    game.bullets = game.bullets.filter((bullet) => !bullet.dead);
  }

  function maybeDrop(enemy) {
    game.sinceDrop += 1;
    const chance = Math.min(0.52, 0.17 + game.sinceDrop * 0.036);
    if (Math.random() > chance && !enemy.boss) return;

    let type;
    if (enemy.boss) {
      type = choose(['shield', 'rapid', 'triple']);
    } else {
      const pool = ['shield', 'rapid', 'triple'];
      if (game.player.hp < 65) pool.push('repair', 'repair');
      else pool.push('repair');
      type = choose(pool);
    }
    spawnDrop(type, enemy.x, enemy.y);
    game.sinceDrop = 0;
  }

  function spawnDrop(type, x, y) {
    let px = clamp(x, ARENA.left + 22, ARENA.right - 22);
    let py = clamp(y, ARENA.top + 22, ARENA.bottom - 22);
    if (!canStand(px, py, 13)) {
      for (let i = 0; i < 12; i += 1) {
        const angle = rand(0, TAU);
        const radius = rand(8, 46);
        const tx = clamp(x + Math.cos(angle) * radius, ARENA.left + 22, ARENA.right - 22);
        const ty = clamp(y + Math.sin(angle) * radius, ARENA.top + 22, ARENA.bottom - 22);
        if (canStand(tx, ty, 13)) {
          px = tx;
          py = ty;
          break;
        }
      }
    }
    game.drops.push({
      type,
      x: px,
      y: py,
      life: 15,
      phase: rand(0, TAU),
    });
  }

  function collectDrop(drop) {
    const p = game.player;
    const power = POWERUPS[drop.type];
    if (drop.type === 'repair') {
      p.hp = Math.min(p.maxHp, p.hp + 38);
      addText(p.x, p.y - 38, '+38 装甲', '#8ee06d', 12);
    } else {
      p.power[drop.type] = Math.max(p.power[drop.type], power.duration);
      addText(p.x, p.y - 38, power.label, power.color, 13);
    }
    Sound.pickup();
    addExplosionRing(drop.x, drop.y, power.color, 48);
    for (let i = 0; i < 12; i += 1) {
      const angle = rand(0, TAU);
      makeParticle(drop.x, drop.y, {
        vx: Math.cos(angle) * rand(30, 100),
        vy: Math.sin(angle) * rand(30, 100),
        life: rand(0.25, 0.55),
        size: rand(1, 2.5),
        color: power.color,
        drag: 0.93,
      });
    }
    updateHUD(true);
  }

  function updateDrops(dt) {
    const p = game.player;
    for (const drop of game.drops) {
      drop.life -= dt;
      drop.phase += dt;
      if (drop.life > 0 && p && dist(drop.x, drop.y, p.x, p.y) < p.radius + 19) {
        collectDrop(drop);
        drop.life = 0;
      }
    }
    game.drops = game.drops.filter((drop) => drop.life > 0);
  }

  function updateParticles(dt) {
    for (const particle of game.particles) {
      particle.life -= dt;
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= Math.pow(particle.drag, dt * 60);
      particle.vy = particle.vy * Math.pow(particle.drag, dt * 60) + particle.gravity * dt;
      particle.rotation += particle.spin * dt;
    }
    game.particles = game.particles.filter((particle) => particle.life > 0);

    for (const text of game.texts) {
      text.life -= dt;
      text.y -= dt * 24;
    }
    game.texts = game.texts.filter((text) => text.life > 0);
  }

  // ------------------------------------------------------------------------
  // Wave / main update
  // ------------------------------------------------------------------------

  function updateSpawning(dt) {
    if (game.introTimer > 0) {
      game.introTimer -= dt;
      return;
    }

    game.spawnTimer -= dt;
    const alive = game.enemies.length + game.pending.length;
    if (game.spawnQueue.length && alive < game.aliveCap && game.spawnTimer <= 0) {
      queueSpawn();
      game.spawnTimer = Math.max(0.62, 1.25 - game.wave * 0.025) + rand(0.1, 0.65);
    }

    for (const pending of game.pending) pending.time -= dt;
    const ready = game.pending.filter((pending) => pending.time <= 0);
    if (ready.length) {
      for (const pending of ready) spawnEnemy(pending.type, pending.x, pending.y);
      game.pending = game.pending.filter((pending) => pending.time > 0);
    }
  }

  function updateWaveState(dt) {
    const p = game.player;
    if (!p) return;

    if (game.waveClear > 0) {
      game.waveClear -= dt;
      if (game.waveClear <= 0) {
        startWave(game.wave + 1);
      }
      return;
    }

    if (
      game.introTimer <= 0
      && game.spawnQueue.length === 0
      && game.pending.length === 0
      && game.enemies.length === 0
    ) {
      beginWaveClear();
    }
  }

  function updatePlaying(dt) {
    game.time += dt;

    updatePlayer(dt);

    for (const enemy of game.enemies) updateEnemy(enemy, dt);
    separateTanks();
    game.enemies = game.enemies.filter((enemy) => !enemy.dead);

    updateSpawning(dt);
    updateBullets(dt);
    updateDrops(dt);
    updateWalls(dt);
    updateParticles(dt);
    updateWaveState(dt);

    if (game.banner) {
      game.banner.time -= dt;
      if (game.banner.time <= 0) game.banner = null;
    }

    game.shake = Math.max(0, game.shake - dt * 26);
    game.hurtFlash = Math.max(0, game.hurtFlash - dt * 1.8);

    if (game.player && game.player.hp < 30) {
      game.lowHealthPulse += dt * 4.2;
    } else {
      game.lowHealthPulse = 0;
    }
  }

  function updateDying(dt) {
    game.time += dt;
    game.deathTimer -= dt;
    updateParticles(dt);
    game.shake = Math.max(0, game.shake - dt * 20);
    game.hurtFlash = Math.max(0, game.hurtFlash - dt * 1.2);
    if (game.banner) {
      game.banner.time -= dt;
      if (game.banner.time <= 0) game.banner = null;
    }
    if (game.deathTimer <= 0) finishGameOver();
  }

  function updateMenu(dt) {
    game.time += dt;
    if (game.demo) {
      game.demo.tread += dt * 7;
      game.demo.turretAngle = -Math.PI * 0.38 + Math.sin(game.time * 0.45) * 0.16;
    }
    updateParticles(dt);
  }

  // ------------------------------------------------------------------------
  // Rendering helpers
  // ------------------------------------------------------------------------

  function withRoundRect(x, y, w, h, r, fill, stroke, lineWidth = 1) {
    roundRectPath(ctx, x, y, w, h, r);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  function drawFloor() {
    if (!floorCanvas) return;
    ctx.drawImage(floorCanvas, 0, 0, W, H);
  }

  function drawWall(wall) {
    const x = wall.x;
    const y = wall.y;
    const w = wall.w;
    const h = wall.h;
    const rng = mulberry32(wall.seed);

    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(x + 4, y + 5, w, h);

    if (wall.type === 'steel') {
      ctx.fillStyle = wall.flash > 0 ? '#d4e9e4' : '#27393e';
      ctx.fillRect(x + 1, y + 1, w - 2, h - 2);
      ctx.fillStyle = 'rgba(132, 174, 168, 0.13)';
      ctx.fillRect(x + 1, y + 1, w - 2, 4);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
      ctx.fillRect(x + 1, y + h - 7, w - 2, 6);
      ctx.strokeStyle = 'rgba(6, 12, 14, 0.75)';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
      ctx.strokeStyle = 'rgba(160, 197, 189, 0.17)';
      ctx.strokeRect(x + 5.5, y + 5.5, w - 11, h - 11);

      // Rivets and panel line.
      ctx.fillStyle = 'rgba(10, 20, 22, 0.65)';
      for (const [rx, ry] of [[7, 7], [w - 7, 7], [7, h - 7], [w - 7, h - 7]]) {
        ctx.beginPath();
        ctx.arc(x + rx, y + ry, 1.7, 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(170, 207, 197, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + 8, y + h / 2 + 0.5);
      ctx.lineTo(x + w - 8, y + h / 2 + 0.5);
      ctx.stroke();

      // Deterministic scratches.
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.18)';
      for (let i = 0; i < 3; i += 1) {
        const sx = x + 8 + rng() * (w - 16);
        const sy = y + 8 + rng() * (h - 16);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + rng() * 10 - 5, sy + rng() * 9);
        ctx.stroke();
      }
    } else {
      const damaged = wall.hp < wall.maxHp;
      ctx.fillStyle = wall.flash > 0 ? '#f8d8b1' : (damaged ? '#733d2c' : '#984b32');
      ctx.fillRect(x, y, w, h);

      // Brick courses.
      const brickH = 10;
      const brickW = 20;
      for (let row = 0; row < h / brickH; row += 1) {
        const offset = row % 2 ? -brickW / 2 : 0;
        for (let col = 0; col < w / brickW + 1; col += 1) {
          const bx = x + offset + col * brickW;
          const by = y + row * brickH;
          const shade = 0.05 + rng() * 0.12;
          ctx.fillStyle = `rgba(${Math.floor(130 + rng() * 55)}, ${Math.floor(67 + rng() * 40)}, ${Math.floor(44 + rng() * 25)}, ${shade + 0.5})`;
          ctx.fillRect(bx + 1, by + 1, brickW - 2, brickH - 2);
          ctx.strokeStyle = 'rgba(35, 18, 14, 0.55)';
          ctx.lineWidth = 1;
          ctx.strokeRect(bx + 0.5, by + 0.5, brickW - 1, brickH - 1);
        }
      }

      ctx.strokeStyle = 'rgba(22, 11, 8, 0.7)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
      ctx.fillStyle = 'rgba(255, 192, 126, 0.09)';
      ctx.fillRect(x + 2, y + 2, w - 4, 2);

      if (damaged) {
        ctx.strokeStyle = 'rgba(26, 11, 8, 0.8)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        const crackX = x + w * (0.3 + rng() * 0.4);
        ctx.moveTo(crackX, y + 2);
        ctx.lineTo(crackX + rng() * 9 - 4.5, y + h * 0.35);
        ctx.lineTo(crackX + rng() * 14 - 7, y + h * 0.62);
        ctx.lineTo(crackX + rng() * 16 - 8, y + h);
        ctx.stroke();
        ctx.fillStyle = 'rgba(18, 9, 7, 0.25)';
        ctx.fillRect(x, y, w, h);
      }
    }

    ctx.restore();
  }

  function drawTrack(x, y, length, width, treadOffset, color) {
    withRoundRect(x, y, length, width, width * 0.35, color, 'rgba(0, 0, 0, 0.65)', 1.5);
    const count = Math.max(4, Math.floor(length / 7));
    ctx.save();
    roundRectPath(ctx, x, y, length, width, width * 0.35);
    ctx.clip();
    ctx.strokeStyle = 'rgba(196, 212, 200, 0.15)';
    ctx.lineWidth = 1;
    for (let i = 0; i < count; i += 1) {
      const tx = x + ((i * 7 + treadOffset) % length);
      ctx.beginPath();
      ctx.moveTo(tx, y + 2);
      ctx.lineTo(tx + 3, y + width - 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTank(tank, options = {}) {
    const r = tank.radius * 1.2;
    const isPlayer = options.player || tank.player;
    const alpha = options.alpha || 1;
    const color = tank.color || (isPlayer ? '#e0a832' : '#e35a52');
    const accent = tank.accent || (isPlayer ? '#ffe1a1' : '#ffb0a3');
    const angle = tank.hullAngle;
    const treadOffset = tank.tread || 0;

    ctx.save();
    ctx.globalAlpha = alpha;

    if (tank.spawnProtect > 0) {
      ctx.globalAlpha = alpha * (0.55 + Math.sin(game.time * 24) * 0.25);
    }

    // Soft team-colored halo lifts the unit off the concrete.
    const halo = ctx.createRadialGradient(
      tank.x, tank.y, r * 0.2,
      tank.x, tank.y, r * 2.8,
    );
    halo.addColorStop(0, hexToRgba(color, isPlayer ? 0.16 : 0.11));
    halo.addColorStop(0.55, hexToRgba(color, isPlayer ? 0.06 : 0.04));
    halo.addColorStop(1, hexToRgba(color, 0));
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(tank.x, tank.y, r * 2.8, 0, TAU);
    ctx.fill();

    // Player ground marker.
    if (isPlayer) {
      ctx.save();
      ctx.translate(tank.x, tank.y);
      ctx.strokeStyle = hexToRgba(accent, 0.24);
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 7]);
      ctx.lineDashOffset = -game.time * 10;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.32, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Shadow.
    ctx.save();
    ctx.translate(tank.x + 4, tank.y + 6);
    ctx.rotate(angle);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    roundRectPath(ctx, -r * 0.98, -r * 0.86, r * 1.96, r * 1.72, r * 0.22);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.translate(tank.x, tank.y);
    ctx.rotate(angle);

    // Tracks.
    drawTrack(-r * 0.94, -r * 0.94, r * 1.9, r * 0.36, treadOffset, '#090d0e');
    drawTrack(-r * 0.94, r * 0.58, r * 1.9, r * 0.36, treadOffset + 3, '#090d0e');

    // Hull.
    ctx.beginPath();
    ctx.moveTo(-r * 0.92, -r * 0.58);
    ctx.lineTo(r * 0.56, -r * 0.58);
    ctx.lineTo(r * 0.92, -r * 0.33);
    ctx.lineTo(r * 0.92, r * 0.33);
    ctx.lineTo(r * 0.56, r * 0.58);
    ctx.lineTo(-r * 0.92, r * 0.58);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.stroke();

    // Upper armor highlight.
    ctx.fillStyle = hexToRgba(accent, 0.24);
    ctx.beginPath();
    ctx.moveTo(-r * 0.76, -r * 0.46);
    ctx.lineTo(r * 0.38, -r * 0.46);
    ctx.lineTo(r * 0.62, -r * 0.27);
    ctx.lineTo(-r * 0.76, -r * 0.27);
    ctx.closePath();
    ctx.fill();

    // Front plate.
    ctx.fillStyle = hexToRgba('#000000', 0.19);
    ctx.fillRect(r * 0.55, -r * 0.38, r * 0.24, r * 0.76);
    ctx.strokeStyle = hexToRgba(accent, 0.25);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-r * 0.72, 0);
    ctx.lineTo(r * 0.42, 0);
    ctx.stroke();

    // Rivets.
    ctx.fillStyle = hexToRgba(accent, 0.55);
    for (const px of [-r * 0.7, r * 0.35]) {
      for (const py of [-r * 0.43, r * 0.43]) {
        ctx.beginPath();
        ctx.arc(px, py, 1.1, 0, TAU);
        ctx.fill();
      }
    }

    if (tank.boss) {
      ctx.strokeStyle = 'rgba(25, 7, 18, 0.7)';
      ctx.lineWidth = 2;
      ctx.strokeRect(-r * 0.85, -r * 0.68, r * 0.4, r * 1.36);
      ctx.fillStyle = hexToRgba(accent, 0.35);
      ctx.fillRect(-r * 1.02, -r * 0.16, r * 1.9, r * 0.32);
    }

    ctx.restore();

    // Turret (independent of hull).
    ctx.save();
    ctx.translate(tank.x, tank.y);
    ctx.rotate(tank.turretAngle);

    // Barrel.
    const barrelLength = r * (tank.boss ? 1.95 : 1.82);
    const barrelWidth = tank.boss ? r * 0.27 : r * 0.22;
    const recoilOffset = isPlayer ? (tank.recoil || 0) * 2.2 : 0;
    ctx.fillStyle = 'rgba(0, 0, 0, 0.52)';
    roundRectPath(
      ctx,
      -barrelLength * 0.08 - recoilOffset,
      -barrelWidth / 2 - 1.4,
      barrelLength + 2,
      barrelWidth + 2.8,
      barrelWidth / 2,
    );
    ctx.fill();
    ctx.fillStyle = '#26353a';
    roundRectPath(
      ctx,
      -barrelLength * 0.08 - recoilOffset,
      -barrelWidth / 2,
      barrelLength,
      barrelWidth,
      barrelWidth / 2,
    );
    ctx.fill();
    ctx.strokeStyle = hexToRgba(accent, 0.48);
    ctx.lineWidth = Math.max(1, r * 0.035);
    ctx.stroke();
    ctx.fillStyle = hexToRgba(accent, 0.4);
    ctx.fillRect(r * 0.28 - recoilOffset, -barrelWidth * 0.14, barrelLength * 0.58, barrelWidth * 0.28);
    ctx.fillStyle = hexToRgba('#ffffff', 0.16);
    ctx.fillRect(-r * 0.03 - recoilOffset, -barrelWidth * 0.36, barrelLength * 0.78, Math.max(1, r * 0.04));

    // Muzzle brake.
    ctx.fillStyle = '#172327';
    roundRectPath(
      ctx,
      barrelLength * 0.84 - recoilOffset,
      -barrelWidth * 0.82,
      barrelLength * 0.15,
      barrelWidth * 1.64,
      barrelWidth * 0.22,
    );
    ctx.fill();
    ctx.strokeStyle = hexToRgba(accent, 0.55);
    ctx.lineWidth = Math.max(1, r * 0.035);
    ctx.stroke();
    ctx.fillStyle = hexToRgba(accent, 0.22);
    ctx.fillRect(barrelLength * 0.84 - recoilOffset, -barrelWidth * 0.35, barrelLength * 0.15, barrelWidth * 0.2);

    // Turret dome.
    ctx.fillStyle = hexToRgba(color, 1);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
    ctx.lineWidth = Math.max(1.5, r * 0.08);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.55, 0, TAU);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = hexToRgba(accent, 0.24);
    ctx.beginPath();
    ctx.arc(-r * 0.08, -r * 0.09, r * 0.4, 0, TAU);
    ctx.fill();

    // Hatch.
    ctx.strokeStyle = 'rgba(17, 24, 24, 0.58)';
    ctx.lineWidth = Math.max(1, r * 0.055);
    ctx.beginPath();
    ctx.arc(-r * 0.12, -r * 0.06, r * 0.25, 0.3, Math.PI * 1.45);
    ctx.stroke();
    ctx.fillStyle = 'rgba(8, 14, 15, 0.52)';
    ctx.beginPath();
    ctx.arc(-r * 0.12, -r * 0.06, r * 0.1, 0, TAU);
    ctx.fill();

    if (tank.boss) {
      ctx.strokeStyle = '#ffb6d2';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.42, 0, TAU);
      ctx.stroke();
    }

    // Muzzle flash glow.
    if (tank.muzzle > 0) {
      const muzzleX = barrelLength + 2;
      const glow = ctx.createRadialGradient(muzzleX, 0, 1, muzzleX, 0, r * 0.85);
      glow.addColorStop(0, 'rgba(255, 247, 201, 0.95)');
      glow.addColorStop(0.28, hexToRgba(color, 0.75));
      glow.addColorStop(1, hexToRgba(color, 0));
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(muzzleX, 0, r * 0.85, 0, TAU);
      ctx.fill();
    }

    ctx.restore();

    // Turret rivet color dot / player identity.
    ctx.save();
    ctx.translate(tank.x, tank.y);
    if (isPlayer) {
      ctx.fillStyle = hexToRgba('#fff6d8', 0.9);
      ctx.beginPath();
      ctx.arc(0, 0, 1.6, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // Hit flash.
    if (tank.hitFlash > 0) {
      ctx.save();
      ctx.globalAlpha = alpha * (tank.hitFlash / 0.14) * 0.55;
      ctx.translate(tank.x, tank.y);
      ctx.rotate(angle);
      ctx.fillStyle = '#ffffff';
      roundRectPath(ctx, -r, -r * 0.8, r * 2, r * 1.6, r * 0.3);
      ctx.fill();
      ctx.restore();
    }

    // Shield.
    if (isPlayer && tank.power && tank.power.shield > 0) {
      const pulse = 0.76 + Math.sin(game.time * 5.5) * 0.12;
      ctx.save();
      ctx.translate(tank.x, tank.y);
      ctx.strokeStyle = `rgba(95, 227, 208, ${0.45 * pulse})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.lineDashOffset = -game.time * 24;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(95, 227, 208, 0.12)';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(0, 0, r + 9, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    // Enemy health pip.
    if (!isPlayer && !tank.boss && tank.hp < tank.maxHp) {
      const bw = Math.max(28, r * 1.8);
      ctx.fillStyle = 'rgba(0, 0, 0, 0.5)';
      ctx.fillRect(tank.x - bw / 2, tank.y - r - 13, bw, 3);
      ctx.fillStyle = tank.color;
      ctx.fillRect(tank.x - bw / 2, tank.y - r - 13, bw * clamp(tank.hp / tank.maxHp, 0, 1), 3);
    }

    ctx.restore();
  }

  function drawBullet(bullet) {
    const tailX = bullet.x - bullet.vx * 0.019;
    const tailY = bullet.y - bullet.vy * 0.019;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const gradient = ctx.createLinearGradient(tailX, tailY, bullet.x, bullet.y);
    gradient.addColorStop(0, hexToRgba(bullet.color, 0));
    gradient.addColorStop(1, hexToRgba(bullet.color, 0.75));
    ctx.strokeStyle = gradient;
    ctx.lineWidth = bullet.radius * 1.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tailX, tailY);
    ctx.lineTo(bullet.x, bullet.y);
    ctx.stroke();

    ctx.shadowColor = bullet.color;
    ctx.shadowBlur = 12;
    ctx.fillStyle = '#fff8df';
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, bullet.radius, 0, TAU);
    ctx.fill();
    ctx.fillStyle = hexToRgba(bullet.color, 0.7);
    ctx.beginPath();
    ctx.arc(bullet.x, bullet.y, bullet.radius * 1.8, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawDrop(drop) {
    const power = POWERUPS[drop.type];
    const pulse = 0.72 + Math.sin(game.time * 4 + drop.phase) * 0.22;
    const blink = drop.life < 4 && Math.sin(drop.life * 14) < 0;
    if (blink) ctx.globalAlpha = 0.35;

    ctx.save();
    ctx.translate(drop.x, drop.y);
    ctx.rotate(Math.sin(drop.phase * 1.4) * 0.16);

    // Hover halo.
    ctx.globalCompositeOperation = 'lighter';
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
    glow.addColorStop(0, hexToRgba(power.color, 0.25 * pulse));
    glow.addColorStop(1, hexToRgba(power.color, 0));
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, TAU);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    ctx.scale(1, 0.62 + Math.sin(drop.phase * 1.4) * 0.04);
    ctx.rotate(drop.phase * 0.5);
    ctx.fillStyle = 'rgba(7, 17, 20, 0.9)';
    ctx.strokeStyle = power.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.lineTo(16, 0);
    ctx.lineTo(0, 16);
    ctx.lineTo(-16, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.rotate(-drop.phase * 0.5);
    ctx.scale(1, 1 / (0.62 + Math.sin(drop.phase * 1.4) * 0.04));

    // Icons.
    ctx.strokeStyle = power.color;
    ctx.fillStyle = power.color;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (drop.type === 'shield') {
      ctx.beginPath();
      ctx.moveTo(0, -7);
      ctx.lineTo(6, -4.5);
      ctx.lineTo(5, 2.5);
      ctx.quadraticCurveTo(2, 7, 0, 8);
      ctx.quadraticCurveTo(-2, 7, -5, 2.5);
      ctx.lineTo(-6, -4.5);
      ctx.closePath();
      ctx.stroke();
    } else if (drop.type === 'rapid') {
      ctx.beginPath();
      ctx.moveTo(1, -8);
      ctx.lineTo(-5, 1);
      ctx.lineTo(-0.5, 1);
      ctx.lineTo(-1, 8);
      ctx.lineTo(5, -1);
      ctx.lineTo(0.5, -1);
      ctx.closePath();
      ctx.fill();
    } else if (drop.type === 'triple') {
      for (let i = -1; i <= 1; i += 1) {
        ctx.beginPath();
        ctx.arc(i * 5, i === 0 ? -4 : 2, 2.3, 0, TAU);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.moveTo(0, 6);
      ctx.lineTo(-3, 10);
      ctx.lineTo(3, 10);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(-2.4, -7, 4.8, 14);
      ctx.fillRect(-7, -2.4, 14, 4.8);
    }

    ctx.restore();
    ctx.globalAlpha = 1;

    // Ground shadow.
    ctx.save();
    ctx.globalAlpha = 0.25;
    ctx.fillStyle = '#000000';
    ctx.beginPath();
    ctx.ellipse(drop.x + 2, drop.y + 14, 13, 4, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawParticles() {
    for (const particle of game.particles) {
      const t = clamp(particle.life / particle.maxLife, 0, 1);
      ctx.save();

      if (particle.kind === 'ring') {
        const radius = lerp(particle.maxRadius, 4, t);
        ctx.globalAlpha = t * 0.75;
        ctx.strokeStyle = particle.color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, radius, 0, TAU);
        ctx.stroke();
      } else if (particle.kind === 'smoke') {
        ctx.globalAlpha = t * 0.48;
        ctx.fillStyle = particle.color;
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.size * (1.5 - t * 0.5), 0, TAU);
        ctx.fill();
      } else if (particle.kind === 'flash') {
        ctx.globalAlpha = t;
        ctx.globalCompositeOperation = 'lighter';
        const glow = ctx.createRadialGradient(
          particle.x, particle.y, 0,
          particle.x, particle.y, particle.size * (1.4 - t * 0.4),
        );
        glow.addColorStop(0, particle.color);
        glow.addColorStop(1, hexToRgba('#ffffff', 0));
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(particle.x, particle.y, particle.size * (1.4 - t * 0.4), 0, TAU);
        ctx.fill();
      } else if (particle.kind === 'debris') {
        ctx.globalAlpha = Math.min(1, t * 2);
        ctx.translate(particle.x, particle.y);
        ctx.rotate(particle.rotation);
        ctx.fillStyle = particle.color;
        ctx.fillRect(-particle.size / 2, -particle.size / 2, particle.size, particle.size * 0.7);
      } else {
        ctx.globalAlpha = t;
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = particle.color;
        ctx.lineWidth = Math.max(1, particle.size * t);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(particle.x, particle.y);
        ctx.lineTo(particle.x - particle.vx * 0.022, particle.y - particle.vy * 0.022);
        ctx.stroke();
      }
      ctx.restore();
    }

    for (const text of game.texts) {
      const alpha = clamp(text.life / text.maxLife, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = text.color;
      ctx.font = `700 ${text.size}px "Cascadia Mono", Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.8)';
      ctx.shadowBlur = 4;
      ctx.fillText(text.value, text.x, text.y);
      ctx.restore();
    }
  }

  function drawSpawnWarnings() {
    for (const pending of game.pending) {
      const progress = 1 - pending.time / pending.maxTime;
      const radius = 24 + Math.sin(game.time * 7) * 3;
      ctx.save();
      ctx.translate(pending.x, pending.y);
      ctx.rotate(game.time * 1.5);
      ctx.strokeStyle = `rgba(255, 87, 88, ${0.3 + progress * 0.55})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.rotate(-game.time * 1.5);
      ctx.fillStyle = `rgba(255, 91, 95, ${0.4 + progress * 0.5})`;
      ctx.font = '800 16px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('!', 0, 1);
      ctx.restore();

      ctx.save();
      ctx.strokeStyle = `rgba(255, 91, 95, ${0.35 + progress * 0.45})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pending.x, pending.y, radius + 7 + progress * 7, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawHUDCanvas() {
    const p = game.player;

    // Active powerups.
    if (p && (p.power.shield > 0 || p.power.rapid > 0 || p.power.triple > 0)) {
      let x = 40;
      const y = 42;
      const active = [];
      if (p.power.shield > 0) active.push(['shield', p.power.shield]);
      if (p.power.rapid > 0) active.push(['rapid', p.power.rapid]);
      if (p.power.triple > 0) active.push(['triple', p.power.triple]);

      for (const [type, time] of active) {
        const power = POWERUPS[type];
        const width = 79;
        ctx.save();
        ctx.fillStyle = 'rgba(4, 12, 15, 0.72)';
        roundRectPath(ctx, x, y, width, 23, 2);
        ctx.fill();
        ctx.fillStyle = hexToRgba(power.color, 0.75);
        ctx.fillRect(x, y, 2, 23);
        ctx.fillStyle = power.color;
        ctx.beginPath();
        ctx.arc(x + 12, y + 11.5, 3, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#d8e4df';
        ctx.font = '600 9px "Microsoft YaHei", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(power.label, x + 21, y + 12);
        ctx.fillStyle = 'rgba(221, 235, 230, 0.62)';
        ctx.font = '700 8px "Cascadia Mono", Consolas, monospace';
        ctx.textAlign = 'right';
        ctx.fillText(`${time.toFixed(1)}s`, x + width - 8, y + 12);
        ctx.restore();
        x += width + 6;
      }
    }

    // Boss health bar.
    const boss = game.enemies.find((enemy) => enemy.boss && !enemy.dead);
    if (boss) {
      const barW = 350;
      const barH = 7;
      const bx = (W - barW) / 2;
      const by = 44;
      ctx.save();
      ctx.fillStyle = 'rgba(5, 12, 15, 0.62)';
      roundRectPath(ctx, bx - 12, by - 21, barW + 24, 43, 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(233, 63, 131, 0.26)';
      ctx.lineWidth = 1;
      roundRectPath(ctx, bx - 12, by - 21, barW + 24, 43, 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(243, 210, 224, 0.7)';
      ctx.font = '700 8px "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('BOSS // 指挥战车', bx, by - 8);
      ctx.textAlign = 'right';
      ctx.fillStyle = 'rgba(233, 63, 131, 0.8)';
      ctx.fillText(`${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`, bx + barW, by - 8);

      ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.fillRect(bx, by, barW, barH);
      const bossFill = ctx.createLinearGradient(bx, 0, bx + barW, 0);
      bossFill.addColorStop(0, '#a92e64');
      bossFill.addColorStop(1, '#ff7eb1');
      ctx.fillStyle = bossFill;
      ctx.fillRect(bx, by, barW * clamp(boss.hp / boss.maxHp, 0, 1), barH);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.fillRect(bx, by, barW * clamp(boss.hp / boss.maxHp, 0, 1), 1);
      ctx.restore();
    }

    // Wave / event banner.
    if (game.banner) {
      const b = game.banner;
      const age = b.max - b.time;
      const alphaIn = clamp(age / 0.2, 0, 1);
      const alphaOut = clamp(b.time / 0.4, 0, 1);
      const alpha = Math.min(alphaIn, alphaOut);
      const y = boss ? 164 : 142;
      const color = b.kind === 'clear' ? '#5fe3d0' : (b.kind === 'boss' ? '#ff6b9d' : '#f0b43a');
      const titleSize = b.kind === 'boss' ? 32 : 34;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.fillStyle = hexToRgba(color, 0.13);
      ctx.fillRect(W / 2 - 190, y - 36, 380, 74);
      ctx.strokeStyle = hexToRgba(color, 0.22);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(W / 2 - 280, y - 36);
      ctx.lineTo(W / 2 - 190, y - 36);
      ctx.moveTo(W / 2 + 190, y - 36);
      ctx.lineTo(W / 2 + 280, y - 36);
      ctx.moveTo(W / 2 - 280, y + 38);
      ctx.lineTo(W / 2 - 190, y + 38);
      ctx.moveTo(W / 2 + 190, y + 38);
      ctx.lineTo(W / 2 + 280, y + 38);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.font = `900 ${titleSize}px "Microsoft YaHei", "Bahnschrift", sans-serif`;
      ctx.fillText(b.title, W / 2, y + 2);
      ctx.fillStyle = hexToRgba(color, 0.78);
      ctx.font = '600 9px "Cascadia Mono", Consolas, "Microsoft YaHei", monospace';
      ctx.fillText(b.sub, W / 2, y + 25);
      ctx.restore();
    }

    // Low-health edge warning.
    if (p && p.hp > 0 && p.hp < 30 && game.mode !== 'gameover') {
      const pulse = (Math.sin(game.lowHealthPulse) + 1) * 0.5;
      const edge = ctx.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, H * 0.78);
      edge.addColorStop(0, 'rgba(255, 30, 45, 0)');
      edge.addColorStop(1, `rgba(255, 26, 44, ${0.08 + pulse * 0.1})`);
      ctx.fillStyle = edge;
      ctx.fillRect(BORDER, BORDER, ARENA.width, ARENA.height);
    }
  }

  function drawVignette() {
    const grad = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.83);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(0.7, 'rgba(0, 0, 0, 0.11)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0.52)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    if (game.hurtFlash > 0) {
      const flashGrad = ctx.createRadialGradient(W / 2, H / 2, H * 0.16, W / 2, H / 2, H * 0.75);
      flashGrad.addColorStop(0, 'rgba(255, 50, 55, 0)');
      flashGrad.addColorStop(1, `rgba(255, 32, 42, ${game.hurtFlash * 0.42})`);
      ctx.fillStyle = flashGrad;
      ctx.fillRect(0, 0, W, H);
    }
  }

  function drawMenuScene() {
    const demo = game.demo;
    if (!demo) return;

    // A little atmospheric floating dust.
    if (!reduceMotion) {
      ctx.save();
      for (let i = 0; i < 15; i += 1) {
        const seed = i * 137.7;
        const x = (seed * 7.3 + game.time * (5 + i % 4)) % W;
        const y = (seed * 3.1 - game.time * (2 + i % 3) + H) % H;
        ctx.globalAlpha = 0.08 + (i % 5) * 0.025;
        ctx.fillStyle = '#b9e5da';
        ctx.beginPath();
        ctx.arc(x, y, 0.8 + i % 2, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }

    drawTank(demo, { player: true, alpha: 0.8 });
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.translate(280, 310);
    ctx.rotate(0.4);
    drawTank({
      x: 0, y: 0, radius: 20, hullAngle: 0, turretAngle: 0,
      color: '#4d2526', accent: '#7b4847', hp: 1, maxHp: 10,
    }, { alpha: 0.62 });
    ctx.restore();
  }

  function render() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawFloor();

    const shaking = game.mode === 'playing' || game.mode === 'dying';
    ctx.save();
    if (shaking && game.shake > 0.1) {
      ctx.translate(rand(-game.shake, game.shake) * 0.55, rand(-game.shake, game.shake) * 0.55);
    }

    if (game.mode === 'menu') {
      drawMenuScene();
    } else if (game.player) {
      drawSpawnWarnings();
      for (const drop of game.drops) drawDrop(drop);

      // Enemy tanks.
      for (const enemy of game.enemies) {
        drawTank(enemy);
      }

      // Walls (before bullets, after tanks so the field reads top-down).
      for (const wall of game.walls) drawWall(wall);

      // Player above the field.
      if (game.player.hp > 0) {
        drawTank(game.player, { player: true });
      }

      for (const bullet of game.bullets) drawBullet(bullet);
      drawParticles();
    } else {
      for (const wall of game.walls) drawWall(wall);
      drawParticles();
    }

    drawHUDCanvas();
    ctx.restore();

    drawVignette();
  }

  // ------------------------------------------------------------------------
  // Main loop
  // ------------------------------------------------------------------------

  function update(dt) {
    if (game.mode === 'playing') updatePlaying(dt);
    else if (game.mode === 'dying') updateDying(dt);
    else if (game.mode === 'menu') updateMenu(dt);
    // Paused and gameover are intentionally frozen.
  }

  let lastTime = performance.now();

  function frame(now) {
    const dt = Math.min(0.033, Math.max(0, (now - lastTime) / 1000));
    lastTime = now;
    if (!document.hidden) {
      update(dt);
      render();
    }
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------------
  // Lifecycle / global listeners
  // ------------------------------------------------------------------------

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && game.mode === 'playing') {
      game.mode = 'paused';
      clearHeldInput();
      showScreen('paused');
    }
  });

  window.addEventListener('blur', () => {
    if (game.mode === 'playing') {
      game.mode = 'paused';
      clearHeldInput();
      showScreen('paused');
    }
  });

  window.addEventListener('resize', () => {
    const newDpr = Math.min(window.devicePixelRatio || 1, 2);
    if (newDpr !== dpr) setupCanvas();
  });

  // Boot.
  refreshSoundButton();
  setupCanvas();
  pauseBtn.classList.add('is-hidden');
  updateHUD(true);
  if (input.isTouch) document.body.classList.add('is-touch');
  requestAnimationFrame(frame);
})();
