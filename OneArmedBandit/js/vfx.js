/* ==========================================================================
   One-Armed Bandit — Multi-Canvas Arcade Visual Effects & Stage Lighting
   Exposes window.BanditVFX (and CommonJS export for Node verification).
   Pure Arcade Glamour: stars, faceted gems, royal crowns, lightning bolts,
   holographic ribbons, multi-shell fireworks, chromatic shockwaves, concert
   searchlights/lasers, and rotating sunburst god-rays.
   ========================================================================== */
(function (root) {
  'use strict';

  var MAX_PARTICLES = 750;
  var MAX_SHOCKWAVES = 36;
  var MAX_ROCKETS = 28;
  var MAX_LIGHTNING = 22;
  var AMBIENT_MOTE_COUNT = 52;
  var DEFAULT_BULB_COUNT = 32;
  var TAU = Math.PI * 2;

  /*Rich Arcade Neon & Vegas Showtime Palettes*/
  var PALETTES = {
    gold: ['#ffd700', '#fff3a1', '#ffb703', '#fb923c'],
    neon: ['#38bdf8', '#f43f5e', '#ffd700', '#c084fc', '#34d399', '#fb7185'],
    fever: ['#38bdf8', '#ec4899', '#ffd700', '#a855f7', '#22d3ee'],
    rubyGold: ['#ffd700', '#ff2a5f', '#fff7cc', '#fb923c', '#fda4af'],
    rainbow: ['#ff2a5f', '#ff8c00', '#ffd700', '#34d399', '#38bdf8', '#a855f7', '#f472b6'],
    willow: ['#ffd700', '#fde68a', '#fffbeb', '#f59e0b', '#fbbf24']
  };

  var COL_COLORS = ['#38bdf8', '#f472b6', '#34d399'];

  /*Internal Engine State*/
  var state = {
    initialized: false,
    bgCanvas: null,
    fgCanvas: null,
    bgCtx: null,
    fgCtx: null,
    cabinetEl: null,
    stageEl: null,
    bulbsContainerEl: null,
    bulbs: [],
    createdBulbs: false,
    bulbsPositioned: false,

    vw: 1440,
    vh: 900,
    dpr: 1,

    rafId: 0,
    lastTs: 0,
    elapsed: 0,
    bulbUpdateAccum: 0,

    isSpinning: false,
    feverMode: false,
    winTier: 0,

    /*Near-miss spotlight state*/
    nearMissActive: false,
    nearMissAlpha: 0,
    nearMissRect: null,
    nearMissSparkAccum: 0,

    /*Celebration overlays & active emitters*/
    godRayIntensity: 0,
    godRayTarget: 0,
    godRayAngle: 0,

    laserMode: 0,
    laserTimer: 0,
    laserDuration: 0,

    flashAlpha: 0,
    flashColor: '255, 215, 0',

    cabinetPulseAlpha: 0,
    cabinetPulseFreq: 4,

    shakeAmp: 0,
    shakeTimer: 0,
    shakeDuration: 0.25,
    shakeWasApplied: false,

    /*Continuous celebration emitters*/
    fountains: [],
    timers: [],

    /*Visual pools*/
    particles: [],
    shockwaves: [],
    rockets: [],
    lightningArcs: [],
    ambientMotes: [],

    /*Offscreen radial glow cache*/
    glowCache: {}
  };

  /* ------------------------------------------------------------------------
     Utility Helpers
     ------------------------------------------------------------------------ */
  function clamp(v, min, max) {
    return v < min ? min : (v > max ? max : v);
  }

  function rand(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[(Math.random() * arr.length) | 0];
  }

  function resolveEl(ref, fallbackId) {
    if (ref && typeof ref === 'object') return ref;
    if (typeof document === 'undefined') return null;
    if (typeof ref === 'string') {
      var found = document.querySelector(ref);
      if (found) return found;
    }
    return fallbackId ? document.getElementById(fallbackId) : null;
  }

  function getViewportSize() {
    if (typeof window !== 'undefined' && window.innerWidth > 0 && window.innerHeight > 0) {
      return { w: window.innerWidth, h: window.innerHeight };
    }
    if (state.fgCanvas && state.fgCanvas.clientWidth > 0 && state.fgCanvas.clientHeight > 0) {
      return { w: state.fgCanvas.clientWidth, h: state.fgCanvas.clientHeight };
    }
    return { w: 1440, h: 900 };
  }

  function normalizeRect(rect, fallbackSelector) {
    var r = rect;
    if ((!r || !(r.width > 0)) && typeof document !== 'undefined' && fallbackSelector) {
      var el = document.querySelector(fallbackSelector);
      if (el && typeof el.getBoundingClientRect === 'function') {
        r = el.getBoundingClientRect();
      }
    }
    if (!r || !(r.width > 0)) {
      if (state.cabinetEl && typeof state.cabinetEl.getBoundingClientRect === 'function') {
        var cr = state.cabinetEl.getBoundingClientRect();
        if (cr && cr.width > 0) r = cr;
      }
    }
    var left, top, width, height;
    if (r && r.width > 0 && r.height > 0) {
      left = typeof r.left === 'number' ? r.left : (r.x || 0);
      top = typeof r.top === 'number' ? r.top : (r.y || 0);
      width = r.width;
      height = r.height;
    } else {
      width = state.vw * 0.42;
      height = state.vh * 0.34;
      left = (state.vw - width) * 0.5;
      top = state.vh * 0.28;
    }
    return {
      left: left,
      top: top,
      width: width,
      height: height,
      right: left + width,
      bottom: top + height,
      cx: left + width * 0.5,
      cy: top + height * 0.5
    };
  }

  function hexToRgbString(hex) {
    if (!hex || typeof hex !== 'string') return '255, 215, 0';
    var clean = hex.replace('#', '');
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    var num = parseInt(clean, 16);
    if (isNaN(num)) return '255, 215, 0';
    var r = (num >> 16) & 255;
    var g = (num >> 8) & 255;
    var b = num & 255;
    return r + ', ' + g + ', ' + b;
  }

  function getGlowSprite(hexColor) {
    var key = hexColor || '#ffd700';
    if (state.glowCache[key]) return state.glowCache[key];
    if (typeof document === 'undefined') return null;
    try {
      var c = document.createElement('canvas');
      c.width = 64;
      c.height = 64;
      var gctx = c.getContext('2d');
      if (!gctx) return null;
      var rgb = hexToRgbString(key);
      var grad = gctx.createRadialGradient(32, 32, 1, 32, 32, 31);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      grad.addColorStop(0.22, 'rgba(' + rgb + ', 0.78)');
      grad.addColorStop(0.55, 'rgba(' + rgb + ', 0.26)');
      grad.addColorStop(1, 'rgba(' + rgb + ', 0)');
      gctx.fillStyle = grad;
      gctx.fillRect(0, 0, 64, 64);
      state.glowCache[key] = c;
      return c;
    } catch (e) {
      return null;
    }
  }

  function scheduleWave(delayMs, fn) {
    var id = setTimeout(function () {
      var idx = state.timers.indexOf(id);
      if (idx !== -1) state.timers.splice(idx, 1);
      fn();
    }, delayMs);
    state.timers.push(id);
    return id;
  }

  function clearScheduledWaves() {
    for (var i = 0; i < state.timers.length; i++) {
      clearTimeout(state.timers[i]);
    }
    state.timers.length = 0;
  }

  /* ------------------------------------------------------------------------
     Canvas Sizing & Ambient Bokeh Initialization
     ------------------------------------------------------------------------ */
  function resizeCanvases() {
    var vp = getViewportSize();
    state.vw = Math.max(320, vp.w);
    state.vh = Math.max(240, vp.h);
    var rawDpr = (typeof window !== 'undefined' && window.devicePixelRatio) ? window.devicePixelRatio : 1;
    state.dpr = clamp(rawDpr, 1, 2);

    var canvases = [
      { canvas: state.bgCanvas, ctxKey: 'bgCtx' },
      { canvas: state.fgCanvas, ctxKey: 'fgCtx' }
    ];

    for (var i = 0; i < canvases.length; i++) {
      var c = canvases[i].canvas;
      if (!c) continue;
      c.width = Math.max(1, Math.round(state.vw * state.dpr));
      c.height = Math.max(1, Math.round(state.vh * state.dpr));
      var ctx = state[canvases[i].ctxKey];
      if (ctx && typeof ctx.setTransform === 'function') {
        ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      }
    }
  }

  function initAmbientMotes() {
    state.ambientMotes.length = 0;
    for (var i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      state.ambientMotes.push({
        x: Math.random() * state.vw,
        y: Math.random() * state.vh,
        r: rand(2.5, 16),
        vy: rand(-14, -42),
        vx: rand(-10, 10),
        phase: rand(0, TAU),
        freq: rand(0.8, 2.4),
        hueIdx: i % PALETTES.neon.length,
        isStar: (i % 4) === 0
      });
    }
  }

  /* ------------------------------------------------------------------------
     Marquee Chasing Bulbs Setup & Programmatic Choreography
     ------------------------------------------------------------------------ */
  function setupMarqueeBulbs() {
    state.bulbs = [];
    state.createdBulbs = false;
    state.bulbsPositioned = false;
    var container = state.bulbsContainerEl;
    if (!container || typeof document === 'undefined') return;

    var existing = typeof container.querySelectorAll === 'function'
      ? container.querySelectorAll('.marquee-bulb')
      : [];
    if (!existing || existing.length === 0) {
      state.createdBulbs = true;
      for (var i = 0; i < DEFAULT_BULB_COUNT; i++) {
        var span = document.createElement('span');
        span.className = 'marquee-bulb';
        if (typeof span.setAttribute === 'function') {
          span.setAttribute('data-index', String(i));
          span.setAttribute('data-bulb-index', String(i));
        }
        if (span.style && typeof span.style.setProperty === 'function') {
          span.style.setProperty('--b-idx', String(i));
          span.style.setProperty('--bulb-i', String(i));
        }
        if (typeof container.appendChild === 'function') {
          container.appendChild(span);
        }
        state.bulbs.push(span);
      }
    } else {
      for (var j = 0; j < existing.length; j++) {
        state.bulbs.push(existing[j]);
      }
    }

    for (var m = 0; m < state.bulbs.length; m++) {
      if (state.bulbs[m] && state.bulbs[m].style) {
        state.bulbs[m].style.animation = 'none';
      }
    }

    ensureBulbsPerimeterFallback();
  }

  function ensureBulbsPerimeterFallback() {
    if (!state.createdBulbs || state.bulbsPositioned || state.bulbs.length < 4 || !state.bulbsContainerEl) {
      state.bulbsPositioned = true;
      return;
    }
    var b0 = state.bulbs[0];
    var b1 = state.bulbs[1];
    var b2 = state.bulbs[2];
    if (!b0 || !b1 || !b2 || typeof b0.offsetLeft !== 'number') return;

    var cw = state.bulbsContainerEl.clientWidth || 0;
    var ch = state.bulbsContainerEl.clientHeight || 0;
    if (cw <= 0 && ch <= 0) return;

    var allStacked = (
      b0.offsetLeft === b1.offsetLeft &&
      b0.offsetTop === b1.offsetTop &&
      b0.offsetLeft === b2.offsetLeft &&
      b0.offsetTop === b2.offsetTop
    );

    if (allStacked) {
      var total = state.bulbs.length;
      var topCount = Math.round(total * 0.3125);
      var sideCount = Math.round(total * 0.1875);
      var bottomCount = total - topCount - sideCount * 2;
      if (bottomCount < 2) {
        topCount = Math.floor(total / 4);
        sideCount = Math.floor(total / 4);
        bottomCount = total - topCount - sideCount * 2;
      }

      var idx = 0;
      var k;
      /*Top edge left -> right*/
      for (k = 0; k < topCount && idx < total; k++, idx++) {
        placeBulbPct(state.bulbs[idx], (k / Math.max(1, topCount - 1)) * 100, 0);
      }
      /*Right edge top -> bottom*/
      for (k = 1; k <= sideCount && idx < total; k++, idx++) {
        placeBulbPct(state.bulbs[idx], 100, (k / (sideCount + 1)) * 100);
      }
      /*Bottom edge right -> left*/
      for (k = 0; k < bottomCount && idx < total; k++, idx++) {
        placeBulbPct(state.bulbs[idx], (1 - k / Math.max(1, bottomCount - 1)) * 100, 100);
      }
      /*Left edge bottom -> top*/
      var rem = total - idx;
      for (k = 1; k <= rem && idx < total; k++, idx++) {
        placeBulbPct(state.bulbs[idx], 0, (1 - k / (rem + 1)) * 100);
      }
    }
    state.bulbsPositioned = true;
  }

  function placeBulbPct(bulb, xPct, yPct) {
    bulb.style.position = 'absolute';
    bulb.style.left = xPct.toFixed(2) + '%';
    bulb.style.top = yPct.toFixed(2) + '%';
  }

  function getBulbMode() {
    if (state.winTier >= 1) return 'win-' + state.winTier;
    if (state.nearMissActive) return 'nearmiss';
    if (state.feverMode) return 'fever';
    if (state.isSpinning) return 'spin';
    return 'idle';
  }

  function updateMarqueeBulbs(t) {
    var count = state.bulbs.length;
    if (count === 0) return;
    if (!state.bulbsPositioned) ensureBulbsPerimeterFallback();

    var mode = getBulbMode();
    for (var i = 0; i < count; i++) {
      var bulb = state.bulbs[i];
      var norm = i / count;
      var color = '#ffd700';
      var brightness = 0.35;

      if (mode === 'idle') {
        /*Warm Vegas theater marquee wave*/
        var wave = 0.5 + 0.5 * Math.sin(norm * TAU * 4 - t * 3.2);
        var slowHue = (i % 3 === 0) ? '#fb7185' : ((i % 2 === 0) ? '#ffd700' : '#fef08a');
        color = slowHue;
        brightness = 0.25 + 0.75 * Math.pow(wave, 1.8);
      } else if (mode === 'spin') {
        /*Fast dual-comet chase opposite around perimeter*/
        var pos1 = ((norm - t * 1.45) % 1 + 1) % 1;
        var pos2 = ((norm - t * 1.45 + 0.5) % 1 + 1) % 1;
        var comet1 = Math.max(0, 1 - pos1 * 5.2);
        var comet2 = Math.max(0, 1 - pos2 * 5.2);
        if (comet1 >= comet2) {
          color = comet1 > 0.75 ? '#fffbeb' : '#ffd700';
          brightness = 0.18 + 0.82 * comet1;
        } else {
          color = comet2 > 0.75 ? '#e0f2fe' : '#38bdf8';
          brightness = 0.18 + 0.82 * comet2;
        }
      } else if (mode === 'nearmiss') {
        /*Urgent crimson/gold heartbeat double-time strobe*/
        var beat = Math.pow(0.5 + 0.5 * Math.sin(t * 15), 2.2);
        var alt = ((i + Math.floor(t * 9)) % 2) === 0;
        color = alt ? '#ff1e56' : '#ffd700';
        brightness = alt ? (0.3 + 0.7 * beat) : (0.25 + 0.65 * (1 - beat * 0.5));
      } else if (mode === 'fever') {
        /*Electric cyan / hot magenta / molten gold overdrive helix*/
        var fPhase = ((norm * 3 - t * 1.9) % 1 + 1) % 1;
        var band = i % 3;
        color = band === 0 ? '#38bdf8' : (band === 1 ? '#ec4899' : '#ffd700');
        var pulse = 0.5 + 0.5 * Math.sin(fPhase * TAU);
        var sparkle = Math.sin(i * 19.7 + t * 24) > 0.88 ? 1 : 0;
        if (sparkle) color = '#ffffff';
        brightness = clamp(0.32 + 0.68 * pulse + sparkle * 0.4, 0.25, 1);
      } else if (mode === 'win-1') {
        var w1 = 0.5 + 0.5 * Math.sin(norm * TAU * 6 - t * 9);
        color = (i % 2 === 0) ? '#ffd700' : '#34d399';
        brightness = 0.3 + 0.7 * w1;
      } else if (mode === 'win-2') {
        var w2 = 0.5 + 0.5 * Math.sin(norm * TAU * 5 - t * 12) * Math.cos(t * 6 + i);
        var c2Idx = (i + Math.floor(t * 8)) % 3;
        color = c2Idx === 0 ? '#38bdf8' : (c2Idx === 1 ? '#f43f5e' : '#ffd700');
        brightness = 0.35 + 0.65 * w2;
      } else if (mode === 'win-3') {
        var strobe3 = Math.sin(t * 18 + (i % 4) * 1.57) > -0.15;
        color = PALETTES.neon[(i + Math.floor(t * 12)) % PALETTES.neon.length];
        brightness = strobe3 ? 1.0 : 0.26;
      } else if (mode === 'win-4') {
        var flash4 = Math.sin(t * 22) > 0.72;
        color = flash4 ? '#fffbeb' : PALETTES.rainbow[(i + Math.floor(t * 16)) % PALETTES.rainbow.length];
        var chase4 = 0.5 + 0.5 * Math.sin(norm * TAU * 4 - t * 16);
        brightness = flash4 ? 1.0 : (0.42 + 0.58 * chase4);
      } else {
        /*win-5: Ultimate 777 Grand Jackpot rainbow diamond rave + white-gold strobes*/
        var grandFlash = Math.sin(t * 26) > 0.68;
        var rbIdx = (i + Math.floor(t * 22)) % PALETTES.rainbow.length;
        color = grandFlash ? ((i % 2 === 0) ? '#ffffff' : '#ffd700') : PALETTES.rainbow[rbIdx];
        var diamondWave = 0.5 + 0.5 * Math.cos(norm * TAU * 8 - t * 20);
        brightness = grandFlash ? 1.0 : (0.52 + 0.48 * diamondWave);
      }

      var isLit = brightness > 0.52;
      if (bulb.classList) {
        bulb.classList.toggle('is-lit', isLit);
      }
      var rgb = hexToRgbString(color);
      var glowRadius = (6 + brightness * 14).toFixed(1);
      var outerRadius = (12 + brightness * 24).toFixed(1);
      bulb.style.setProperty('--bulb-color', color);
      bulb.style.setProperty('--bulb-alpha', brightness.toFixed(2));
      bulb.style.opacity = (0.38 + brightness * 0.62).toFixed(2);
      bulb.style.backgroundColor = color;
      bulb.style.boxShadow =
        '0 0 ' + glowRadius + 'px rgba(' + rgb + ', ' + (brightness * 0.95).toFixed(2) + '), ' +
        '0 0 ' + outerRadius + 'px rgba(' + rgb + ', ' + (brightness * 0.55).toFixed(2) + ')';
    }
  }

  /* ------------------------------------------------------------------------
     Particle, Shockwave, Rocket & Lightning Spawners (Capped & Recycled)
     ------------------------------------------------------------------------ */
  function allocParticle() {
    if (state.particles.length < MAX_PARTICLES) {
      var p = {};
      state.particles.push(p);
      return p;
    }
    /*Recycle the particle closest to expiring so new bursts always appear crisp*/
    var bestIdx = 0;
    var lowestLife = 999;
    for (var i = 0; i < state.particles.length; i += 3) {
      var rem = state.particles[i].life;
      if (rem < lowestLife) {
        lowestLife = rem;
        bestIdx = i;
      }
    }
    return state.particles[bestIdx];
  }

  function spawnParticle(opts) {
    var p = allocParticle();
    p.shape = opts.shape || 'star4';
    p.x = opts.x || 0;
    p.y = opts.y || 0;
    p.prevX = p.x;
    p.prevY = p.y;
    p.vx = opts.vx || 0;
    p.vy = opts.vy || 0;
    p.gravity = typeof opts.gravity === 'number' ? opts.gravity : 380;
    p.drag = typeof opts.drag === 'number' ? opts.drag : 0.985;
    p.size = opts.size || 10;
    p.color = opts.color || '#ffd700';
    p.accent = opts.accent || '#ffffff';
    p.life = 1.0;
    p.decay = opts.decay || 0.9;
    p.rot = typeof opts.rot === 'number' ? opts.rot : rand(0, TAU);
    p.vRot = typeof opts.vRot === 'number' ? opts.vRot : rand(-6, 6);
    p.tumble = rand(0, TAU);
    p.vTumble = rand(4, 11);
    p.twinkleFreq = rand(10, 26);
    p.phase = rand(0, TAU);
    p.flutter = opts.flutter || 0;
    p.additive = opts.additive !== false;
    p.crackle = !!opts.crackle;
    p.glitter = !!opts.glitter;
    p.trailScale = opts.trailScale || 1.0;
    return p;
  }

  function spawnShockwave(x, y, opts) {
    if (state.shockwaves.length >= MAX_SHOCKWAVES) {
      state.shockwaves.shift();
    }
    var o = opts || {};
    state.shockwaves.push({
      x: x,
      y: y,
      r: o.startRadius || 16,
      maxR: o.maxRadius || 320,
      width: o.lineWidth || 6,
      color: o.color || '#ffd700',
      chromatic: !!o.chromatic,
      rainbow: !!o.rainbow,
      life: 1.0,
      decay: o.decay || 1.65
    });
  }

  function spawnLightningArc(x1, y1, x2, y2, color, duration) {
    if (state.lightningArcs.length >= MAX_LIGHTNING) {
      state.lightningArcs.shift();
    }
    var segs = 7;
    var pts = [{ x: x1, y: y1 }];
    var dx = x2 - x1;
    var dy = y2 - y1;
    var len = Math.hypot(dx, dy) || 1;
    var nx = -dy / len;
    var ny = dx / len;
    for (var i = 1; i < segs; i++) {
      var u = i / segs;
      var jitter = rand(-1, 1) * Math.min(24, len * 0.18);
      pts.push({
        x: x1 + dx * u + nx * jitter,
        y: y1 + dy * u + ny * jitter
      });
    }
    pts.push({ x: x2, y: y2 });
    state.lightningArcs.push({
      pts: pts,
      color: color || '#ffd700',
      life: 1.0,
      decay: 1 / Math.max(0.06, duration || 0.14)
    });
  }

  function triggerScreenShake(amplitude, durationMs) {
    state.shakeAmp = Math.max(state.shakeAmp, amplitude || 5);
    state.shakeDuration = Math.max(0.12, (durationMs || 240) / 1000);
    state.shakeTimer = state.shakeDuration;
  }

  function triggerFlash(rgbString, alpha) {
    state.flashColor = rgbString || '255, 215, 0';
    state.flashAlpha = Math.max(state.flashAlpha, clamp(alpha || 0.2, 0, 0.32));
  }

  /* ------------------------------------------------------------------------
     Aerial Firework Rockets & Multi-Shell Detonations
     ------------------------------------------------------------------------ */
  function launchFireworkShell(opts) {
    if (state.rockets.length >= MAX_ROCKETS) {
      state.rockets.shift();
    }
    var o = opts || {};
    var targetX = typeof o.targetX === 'number' ? o.targetX : rand(state.vw * 0.14, state.vw * 0.86);
    var targetY = typeof o.targetY === 'number' ? o.targetY : rand(state.vh * 0.13, state.vh * 0.40);
    var startX = typeof o.startX === 'number' ? o.startX : clamp(targetX + rand(-90, 90), state.vw * 0.08, state.vw * 0.92);
    var startY = typeof o.startY === 'number' ? o.startY : state.vh * 0.92;
    var flightDur = o.flightDuration || rand(0.26, 0.42);

    state.rockets.push({
      x: startX,
      y: startY,
      startX: startX,
      startY: startY,
      targetX: targetX,
      targetY: targetY,
      age: 0,
      duration: flightDur,
      style: o.style || 'chrysanthemum',
      palette: o.palette || PALETTES.neon,
      intensity: o.intensity || 1.0,
      onPop: o.onPop || null,
      trailAccum: 0
    });
  }

  function detonateFireworkShell(rocket) {
    var x = rocket.targetX;
    var y = rocket.targetY;
    var intensity = rocket.intensity || 1.0;
    var palette = rocket.palette || PALETTES.neon;
    var primary = pick(palette);
    var secondary = pick(palette);
    if (secondary === primary) secondary = '#ffd700';

    /*Stereo pan in -0.8..0.8 for BanditAudio sync*/
    var pan = clamp(((x / Math.max(1, state.vw)) * 2 - 1) * 0.8, -0.8, 0.8);
    if (typeof rocket.onPop === 'function') {
      try {
        rocket.onPop(Number(pan.toFixed(3)), Number(intensity.toFixed(2)));
      } catch (e) {
        /*Ignore callback exception safely*/
      }
    }

    /*Expanding detonation halo ring*/
    spawnShockwave(x, y, {
      startRadius: 8,
      maxRadius: (95 + 75 * intensity),
      lineWidth: 3.5 * intensity,
      color: primary,
      chromatic: intensity >= 1.05,
      decay: 2.3
    });

    /*Bright core flash star*/
    spawnParticle({
      shape: 'star4',
      x: x,
      y: y,
      vx: 0,
      vy: 0,
      gravity: 0,
      size: 28 * intensity,
      color: '#ffffff',
      accent: primary,
      decay: 3.4,
      additive: true
    });

    var style = rocket.style;
    var count, i, angle, speed;

    if (style === 'willow') {
      /*Golden Willow / Brocade Crown with lingering gold glitter trails*/
      count = Math.round(48 * intensity);
      for (i = 0; i < count; i++) {
        angle = (i / count) * TAU + rand(-0.05, 0.05);
        speed = rand(120, 310) * intensity;
        spawnParticle({
          shape: 'ember',
          x: x,
          y: y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 25,
          gravity: 210,
          drag: 0.968,
          size: rand(3.5, 6.2),
          color: pick(PALETTES.willow),
          accent: '#ffffff',
          decay: rand(0.52, 0.78),
          additive: true,
          glitter: true,
          crackle: (i % 5 === 0),
          trailScale: 2.2
        });
      }
    } else if (style === 'ring') {
      /*Double Neon Geometric Star & Prismatic Gem Ring*/
      var outerCount = 26;
      var ringSpeed = 245 * intensity;
      for (i = 0; i < outerCount; i++) {
        angle = (i / outerCount) * TAU;
        spawnParticle({
          shape: (i % 2 === 0) ? 'star5' : 'star4',
          x: x,
          y: y,
          vx: Math.cos(angle) * ringSpeed,
          vy: Math.sin(angle) * ringSpeed,
          gravity: 140,
          drag: 0.962,
          size: rand(8, 12),
          color: primary,
          accent: '#ffffff',
          decay: rand(0.78, 1.05),
          additive: true,
          crackle: (i % 4 === 0)
        });
      }
      var innerCount = 16;
      var innerSpeed = 135 * intensity;
      for (i = 0; i < innerCount; i++) {
        angle = (i / innerCount) * TAU + 0.18;
        spawnParticle({
          shape: 'ember',
          x: x,
          y: y,
          vx: Math.cos(angle) * innerSpeed,
          vy: Math.sin(angle) * innerSpeed,
          gravity: 120,
          drag: 0.965,
          size: 5,
          color: secondary,
          accent: '#fffbeb',
          decay: 0.95,
          additive: true,
          trailScale: 1.7
        });
      }
    } else {
      /*Chrysanthemum & Crossette Crackle Shell*/
      count = Math.round(44 * intensity);
      for (i = 0; i < count; i++) {
        angle = (i / count) * TAU + rand(-0.08, 0.08);
        speed = rand(110, 330) * intensity;
        var isCore = speed < 185 * intensity;
        spawnParticle({
          shape: (i % 7 === 0) ? 'star4' : 'ember',
          x: x,
          y: y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 240,
          drag: 0.966,
          size: isCore ? rand(4, 7) : rand(5, 9),
          color: isCore ? secondary : primary,
          accent: '#ffffff',
          decay: rand(0.68, 1.08),
          additive: true,
          crackle: (style === 'crackle') || (i % 4 === 0),
          glitter: (i % 3 === 0),
          trailScale: 1.85
        });
      }
    }
  }

  /* ------------------------------------------------------------------------
     Glamour Shape Vector Renderers (Pure Arcade Showtime Art!)
     ------------------------------------------------------------------------ */
  function drawStar4Path(ctx, r) {
    var inner = r * 0.23;
    ctx.beginPath();
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(inner, -inner, r, 0);
    ctx.quadraticCurveTo(inner, inner, 0, r);
    ctx.quadraticCurveTo(-inner, inner, -r, 0);
    ctx.quadraticCurveTo(-inner, -inner, 0, -r);
    ctx.closePath();
  }

  function drawStar5Path(ctx, r) {
    var inner = r * 0.42;
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var rad = (i % 2 === 0) ? r : inner;
      var a = (i * Math.PI) / 5 - Math.PI * 0.5;
      var px = Math.cos(a) * rad;
      var py = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  function drawDiamondGem(ctx, p, alpha) {
    var s = p.size;
    var tumbleScale = 0.38 + 0.62 * Math.abs(Math.cos(p.tumble));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.scale(tumbleScale, 1);
    ctx.globalAlpha = alpha;

    var topY = -s * 0.72;
    var girdleY = -s * 0.20;
    var tipY = s * 0.92;
    var halfW = s * 0.86;
    var tableW = s * 0.46;

    /*Outer gem body*/
    ctx.beginPath();
    ctx.moveTo(-tableW, topY);
    ctx.lineTo(tableW, topY);
    ctx.lineTo(halfW, girdleY);
    ctx.lineTo(0, tipY);
    ctx.lineTo(-halfW, girdleY);
    ctx.closePath();
    ctx.fillStyle = p.color;
    ctx.fill();

    /*Crown specular table facet*/
    ctx.beginPath();
    ctx.moveTo(-tableW, topY);
    ctx.lineTo(tableW, topY);
    ctx.lineTo(tableW * 0.55, girdleY);
    ctx.lineTo(-tableW * 0.55, girdleY);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.globalAlpha = alpha * 0.78;
    ctx.fill();

    /*Left bright facet*/
    ctx.beginPath();
    ctx.moveTo(-halfW, girdleY);
    ctx.lineTo(-tableW * 0.55, girdleY);
    ctx.lineTo(0, tipY);
    ctx.closePath();
    ctx.fillStyle = p.accent || '#e0f2fe';
    ctx.globalAlpha = alpha * 0.55;
    ctx.fill();

    /*Girdle & crisp rim stroke*/
    ctx.beginPath();
    ctx.moveTo(-halfW, girdleY);
    ctx.lineTo(halfW, girdleY);
    ctx.moveTo(-tableW, topY);
    ctx.lineTo(tableW, topY);
    ctx.lineTo(halfW, girdleY);
    ctx.lineTo(0, tipY);
    ctx.lineTo(-halfW, girdleY);
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.lineWidth = 1.1;
    ctx.globalAlpha = alpha * 0.9;
    ctx.stroke();

    ctx.restore();
  }

  function drawRoyalCrown(ctx, p, alpha) {
    var s = p.size;
    var flip = 0.55 + 0.45 * Math.abs(Math.cos(p.tumble * 0.7));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot * 0.45);
    ctx.scale(flip, 1);
    ctx.globalAlpha = alpha;

    var w = s * 0.95;
    var h = s * 0.75;

    /*Golden crown silhouette with 3 regal spires*/
    ctx.beginPath();
    ctx.moveTo(-w * 0.78, h * 0.62);
    ctx.lineTo(-w, -h * 0.42);
    ctx.lineTo(-w * 0.42, h * 0.05);
    ctx.lineTo(0, -h * 0.78);
    ctx.lineTo(w * 0.42, h * 0.05);
    ctx.lineTo(w, -h * 0.42);
    ctx.lineTo(w * 0.78, h * 0.62);
    ctx.closePath();

    var grad = ctx.createLinearGradient(0, -h * 0.8, 0, h * 0.65);
    grad.addColorStop(0, '#fff9c4');
    grad.addColorStop(0.45, '#ffd700');
    grad.addColorStop(1, '#d97706');
    ctx.fillStyle = grad;
    ctx.fill();

    ctx.strokeStyle = '#fffbeb';
    ctx.lineWidth = 1.25;
    ctx.stroke();

    /*Spire pearl tips*/
    ctx.fillStyle = '#ffffff';
    var tips = [
      [-w, -h * 0.48, s * 0.13],
      [0, -h * 0.85, s * 0.16],
      [w, -h * 0.48, s * 0.13]
    ];
    for (var i = 0; i < tips.length; i++) {
      ctx.beginPath();
      ctx.arc(tips[i][0], tips[i][1], tips[i][2], 0, TAU);
      ctx.fill();
    }

    /*Embedded headband jewels (ruby & cyan diamond accents)*/
    ctx.fillStyle = '#ff2a5f';
    ctx.beginPath();
    ctx.arc(0, h * 0.34, s * 0.15, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(-w * 0.42, h * 0.36, s * 0.11, 0, TAU);
    ctx.arc(w * 0.42, h * 0.36, s * 0.11, 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  function drawHolographicRibbon(ctx, p, alpha) {
    var s = p.size;
    var pitch = Math.cos(p.tumble);
    var roll = Math.sin(p.tumble * 0.8);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = alpha;

    var rw = s * 1.15;
    var rh = Math.max(2.2, s * 0.52 * Math.abs(pitch));
    var skew = roll * s * 0.35;

    ctx.beginPath();
    ctx.moveTo(-rw * 0.5 + skew, -rh * 0.5);
    ctx.lineTo(rw * 0.5 + skew, -rh * 0.5);
    ctx.lineTo(rw * 0.5 - skew, rh * 0.5);
    ctx.lineTo(-rw * 0.5 - skew, rh * 0.5);
    ctx.closePath();

    /*Iridescent specular flash when facing stage lights*/
    var specular = Math.pow(Math.abs(pitch), 3);
    ctx.fillStyle = specular > 0.72 ? '#ffffff' : p.color;
    ctx.fill();

    if (specular > 0.35) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawLightningBoltParticle(ctx, p, alpha) {
    var s = p.size;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot);
    ctx.globalAlpha = alpha;

    ctx.beginPath();
    ctx.moveTo(s * 0.25, -s);
    ctx.lineTo(-s * 0.52, -s * 0.06);
    ctx.lineTo(-s * 0.04, -s * 0.06);
    ctx.lineTo(-s * 0.32, s);
    ctx.lineTo(s * 0.56, s * 0.06);
    ctx.lineTo(s * 0.06, s * 0.06);
    ctx.closePath();

    ctx.fillStyle = p.color;
    ctx.fill();

    ctx.scale(0.56, 0.56);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.restore();
  }

  /* ------------------------------------------------------------------------
     Background Stage Renderer (bgCanvas)
     ------------------------------------------------------------------------ */
  function renderBackgroundStage(ctx, t, dt) {
    if (!ctx) return;
    var w = state.vw;
    var h = state.vh;
    ctx.clearRect(0, 0, w, h);

    var cx = w * 0.5;
    var cy = h * 0.48;
    if (state.cabinetEl && typeof state.cabinetEl.getBoundingClientRect === 'function') {
      var cr = state.cabinetEl.getBoundingClientRect();
      if (cr && cr.width > 0) {
        cx = cr.left + cr.width * 0.5;
        cy = cr.top + cr.height * 0.48;
      }
    }

    /*1. Deep Casino Stage Radial Neon Aura*/
    var auraRadius = Math.max(w, h) * 0.62;
    var breathe = 0.88 + 0.12 * Math.sin(t * (state.feverMode ? 5.5 : 2.1));
    var auraGrad = ctx.createRadialGradient(cx, cy, 20, cx, cy, auraRadius * breathe);

    if (state.winTier >= 4) {
      var hueShift = (Math.floor(t * 3) % 2) === 0;
      auraGrad.addColorStop(0, 'rgba(255, 215, 0, 0.36)');
      auraGrad.addColorStop(0.38, hueShift ? 'rgba(244, 63, 94, 0.26)' : 'rgba(56, 189, 248, 0.26)');
      auraGrad.addColorStop(0.72, 'rgba(168, 85, 247, 0.14)');
      auraGrad.addColorStop(1, 'rgba(8, 3, 18, 0)');
    } else if (state.nearMissActive) {
      var pulse = 0.5 + 0.5 * Math.sin(t * 11);
      auraGrad.addColorStop(0, 'rgba(255, 30, 86, ' + (0.22 + 0.18 * pulse).toFixed(3) + ')');
      auraGrad.addColorStop(0.48, 'rgba(255, 183, 3, 0.14)');
      auraGrad.addColorStop(1, 'rgba(8, 3, 18, 0)');
    } else if (state.feverMode) {
      auraGrad.addColorStop(0, 'rgba(56, 189, 248, 0.30)');
      auraGrad.addColorStop(0.42, 'rgba(236, 72, 153, 0.24)');
      auraGrad.addColorStop(0.75, 'rgba(255, 215, 0, 0.11)');
      auraGrad.addColorStop(1, 'rgba(8, 3, 18, 0)');
    } else if (state.isSpinning || state.winTier >= 1) {
      auraGrad.addColorStop(0, 'rgba(236, 72, 153, 0.24)');
      auraGrad.addColorStop(0.46, 'rgba(56, 189, 248, 0.16)');
      auraGrad.addColorStop(1, 'rgba(8, 3, 18, 0)');
    } else {
      auraGrad.addColorStop(0, 'rgba(192, 38, 211, 0.17)');
      auraGrad.addColorStop(0.48, 'rgba(255, 215, 0, 0.08)');
      auraGrad.addColorStop(1, 'rgba(8, 3, 18, 0)');
    }

    ctx.fillStyle = auraGrad;
    ctx.fillRect(0, 0, w, h);

    /*2. Rotating God-Ray Sunburst Behind Cabinet (Fever + Tier 3..5)*/
    var bgRaysAlpha = state.godRayIntensity;
    if (state.feverMode && bgRaysAlpha < 0.24) bgRaysAlpha = 0.24;
    if (bgRaysAlpha > 0.01) {
      drawSunburstRays(ctx, cx, cy, Math.max(w, h) * 0.92, state.godRayAngle, bgRaysAlpha, false);
    }

    /*3. Sweeping Concert Searchlight Cones*/
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var speedMult = 1.0;
    if (state.isSpinning) speedMult = 2.3;
    if (state.feverMode) speedMult = 3.1;
    if (state.winTier >= 3) speedMult = 3.8;

    var beamCount = (state.feverMode || state.winTier >= 3) ? 6 : 4;
    var beamLen = Math.max(w, h) * 1.15;

    for (var b = 0; b < beamCount; b++) {
      var fromLeft = (b % 2) === 0;
      var isTop = b >= 4;
      var bx = fromLeft ? w * (0.06 + (b * 0.05)) : w * (0.94 - (b * 0.05));
      var by = isTop ? -20 : h + 20;

      var baseAngle = isTop
        ? (fromLeft ? 0.95 : Math.PI - 0.95)
        : (fromLeft ? -1.12 : -Math.PI + 1.12);
      var sweep = Math.sin(t * (0.65 + b * 0.17) * speedMult + b * 1.4) * 0.36;
      var angle = baseAngle + sweep;
      var spread = 0.09 + (state.winTier >= 4 ? 0.035 : 0);

      var bColor = state.feverMode
        ? PALETTES.fever[b % PALETTES.fever.length]
        : (state.winTier >= 3 ? PALETTES.rainbow[b % PALETTES.rainbow.length] : PALETTES.neon[b % PALETTES.neon.length]);
      var bRgb = hexToRgbString(bColor);
      var bAlpha = state.winTier >= 4 ? 0.17 : (state.feverMode ? 0.14 : (state.isSpinning ? 0.10 : 0.065));

      var endX1 = bx + Math.cos(angle - spread) * beamLen;
      var endY1 = by + Math.sin(angle - spread) * beamLen;
      var endX2 = bx + Math.cos(angle + spread) * beamLen;
      var endY2 = by + Math.sin(angle + spread) * beamLen;
      var midX = bx + Math.cos(angle) * beamLen;
      var midY = by + Math.sin(angle) * beamLen;

      var coneGrad = ctx.createLinearGradient(bx, by, midX, midY);
      coneGrad.addColorStop(0, 'rgba(' + bRgb + ', ' + (bAlpha * 1.6).toFixed(3) + ')');
      coneGrad.addColorStop(0.55, 'rgba(' + bRgb + ', ' + (bAlpha * 0.65).toFixed(3) + ')');
      coneGrad.addColorStop(1, 'rgba(' + bRgb + ', 0)');

      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.lineTo(endX1, endY1);
      ctx.lineTo(endX2, endY2);
      ctx.closePath();
      ctx.fillStyle = coneGrad;
      ctx.fill();
    }

    /*4. Drifting Bokeh Dust & High-Voltage Fever Plasma Embers*/
    var moteSpeedMult = state.feverMode ? 2.8 : (state.isSpinning ? 1.7 : 1.0);
    for (var m = 0; m < state.ambientMotes.length; m++) {
      var mote = state.ambientMotes[m];
      mote.y += mote.vy * moteSpeedMult * dt;
      mote.x += (mote.vx + Math.sin(t * mote.freq + mote.phase) * (state.feverMode ? 36 : 12)) * dt;

      if (mote.y < -30) {
        mote.y = h + 25;
        mote.x = Math.random() * w;
      }
      if (mote.x < -30) mote.x = w + 25;
      if (mote.x > w + 30) mote.x = -25;

      var mColor = state.feverMode
        ? PALETTES.fever[mote.hueIdx % PALETTES.fever.length]
        : PALETTES.neon[mote.hueIdx % PALETTES.neon.length];
      var mAlpha = (0.14 + 0.14 * Math.sin(t * mote.freq * 1.5 + mote.phase)) * (state.feverMode ? 1.85 : 1.0);

      if (state.feverMode || mote.isStar) {
        var sprite = getGlowSprite(mColor);
        var drawR = state.feverMode ? Math.max(8, mote.r * 1.4) : mote.r * 1.8;
        if (sprite) {
          ctx.globalAlpha = clamp(mAlpha * 1.5, 0, 0.75);
          ctx.drawImage(sprite, mote.x - drawR, mote.y - drawR, drawR * 2, drawR * 2);
        }
      } else {
        ctx.globalAlpha = clamp(mAlpha, 0, 0.45);
        ctx.fillStyle = mColor;
        ctx.beginPath();
        ctx.arc(mote.x, mote.y, mote.r, 0, TAU);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  function drawSunburstRays(ctx, cx, cy, radius, baseAngle, intensity, centerFeather) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    var rayCount = 24;
    var step = TAU / rayCount;

    for (var pass = 0; pass < 2; pass++) {
      var rot = pass === 0 ? baseAngle : -baseAngle * 0.65 + 0.13;
      var rayWidth = pass === 0 ? step * 0.34 : step * 0.22;
      for (var i = 0; i < rayCount; i++) {
        var a = rot + i * step;
        var isGold = (i % 2) === 0;
        var colorRgb = isGold
          ? '255, 215, 0'
          : (state.winTier >= 5 ? hexToRgbString(PALETTES.rainbow[i % PALETTES.rainbow.length]) : '244, 63, 94');

        var innerR = centerFeather ? Math.min(state.vw, state.vh) * 0.22 : 12;
        var grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, radius);
        if (centerFeather) {
          grad.addColorStop(0, 'rgba(' + colorRgb + ', 0)');
          grad.addColorStop(0.22, 'rgba(' + colorRgb + ', ' + (intensity * 0.18).toFixed(3) + ')');
          grad.addColorStop(0.62, 'rgba(' + colorRgb + ', ' + (intensity * 0.11).toFixed(3) + ')');
          grad.addColorStop(1, 'rgba(' + colorRgb + ', 0)');
        } else {
          grad.addColorStop(0, 'rgba(255, 250, 210, ' + (intensity * 0.34).toFixed(3) + ')');
          grad.addColorStop(0.35, 'rgba(' + colorRgb + ', ' + (intensity * 0.22).toFixed(3) + ')');
          grad.addColorStop(1, 'rgba(' + colorRgb + ', 0)');
        }

        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a - rayWidth) * innerR, cy + Math.sin(a - rayWidth) * innerR);
        ctx.lineTo(cx + Math.cos(a - rayWidth) * radius, cy + Math.sin(a - rayWidth) * radius);
        ctx.lineTo(cx + Math.cos(a + rayWidth) * radius, cy + Math.sin(a + rayWidth) * radius);
        ctx.lineTo(cx + Math.cos(a + rayWidth) * innerR, cy + Math.sin(a + rayWidth) * innerR);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /* ------------------------------------------------------------------------
     Foreground Showtime Renderer (fgCanvas)
     ------------------------------------------------------------------------ */
  function renderNearMissOverlay(ctx, t) {
    if (state.nearMissAlpha <= 0.005) return;

    /*Keep tracking #reel-2 dynamically if mounted in DOM*/
    var rect = normalizeRect(state.nearMissRect, '#reel-2');
    var alpha = state.nearMissAlpha;
    var w = state.vw;
    var h = state.vh;
    var pulse = 0.5 + 0.5 * Math.sin(t * 13);

    /*1. Dramatic outer pulsing vignette leaving Reel 3 crystal-clear*/
    ctx.save();
    var innerClear = Math.max(rect.width, rect.height) * 0.58;
    var outerDark = Math.max(w, h) * 0.78;
    var vig = ctx.createRadialGradient(rect.cx, rect.cy, innerClear, rect.cx, rect.cy, outerDark);
    vig.addColorStop(0, 'rgba(10, 3, 18, 0)');
    vig.addColorStop(0.28, 'rgba(22, 4, 28, ' + (alpha * 0.34).toFixed(3) + ')');
    vig.addColorStop(0.7, 'rgba(14, 2, 20, ' + (alpha * (0.54 + 0.10 * pulse)).toFixed(3) + ')');
    vig.addColorStop(1, 'rgba(6, 1, 12, ' + (alpha * (0.72 + 0.10 * pulse)).toFixed(3) + ')');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);

    /*2. Twin Overhead Stage Spotlight Cones converging onto Reel 3*/
    ctx.globalCompositeOperation = 'lighter';
    var anchors = [
      { x: w * 0.22 + Math.sin(t * 3.1) * 32, y: -30, rgb: '255, 215, 0' },
      { x: w * 0.78 + Math.cos(t * 2.8) * 32, y: -30, rgb: '56, 189, 248' }
    ];

    var targetHalfW = rect.width * 0.62;
    for (var i = 0; i < anchors.length; i++) {
      var anc = anchors[i];
      var beamGrad = ctx.createLinearGradient(anc.x, anc.y, rect.cx, rect.bottom);
      beamGrad.addColorStop(0, 'rgba(' + anc.rgb + ', ' + (alpha * 0.28).toFixed(3) + ')');
      beamGrad.addColorStop(0.65, 'rgba(' + anc.rgb + ', ' + (alpha * 0.18).toFixed(3) + ')');
      beamGrad.addColorStop(1, 'rgba(' + anc.rgb + ', 0.02)');

      ctx.beginPath();
      ctx.moveTo(anc.x - 16, anc.y);
      ctx.lineTo(anc.x + 16, anc.y);
      ctx.lineTo(rect.cx + targetHalfW, rect.bottom + 14);
      ctx.lineTo(rect.cx - targetHalfW, rect.bottom + 14);
      ctx.closePath();
      ctx.fillStyle = beamGrad;
      ctx.fill();
    }

    /*3. Illuminated Electric Target Rim Halo around Reel 3*/
    var pad = 6 + pulse * 4;
    ctx.strokeStyle = 'rgba(255, 215, 0, ' + (alpha * (0.65 + 0.3 * pulse)).toFixed(3) + ')';
    ctx.lineWidth = 2.6;
    ctx.strokeRect(rect.left - pad, rect.top - pad, rect.width + pad * 2, rect.height + pad * 2);

    ctx.strokeStyle = 'rgba(255, 42, 95, ' + (alpha * 0.48).toFixed(3) + ')';
    ctx.lineWidth = 6;
    ctx.strokeRect(rect.left - pad - 2, rect.top - pad - 2, rect.width + (pad + 2) * 2, rect.height + (pad + 2) * 2);

    ctx.restore();
  }

  function renderConcertLasers(ctx, t) {
    if (state.laserMode <= 0 || state.laserTimer <= 0) return;

    var fade = clamp(state.laserTimer / Math.min(0.55, state.laserDuration || 1), 0, 1);
    var beamCount = state.laserMode === 3 ? 4 : (state.laserMode === 4 ? 6 : 8);
    var w = state.vw;
    var h = state.vh;
    var diag = Math.hypot(w, h) * 1.15;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (var i = 0; i < beamCount; i++) {
      var isBottom = i < (beamCount / 2);
      var slot = isBottom ? i : (i - beamCount / 2);
      var perRow = beamCount / 2;
      var u = (slot + 0.5) / perRow;

      var ox = w * (0.08 + u * 0.84);
      var oy = isBottom ? h + 6 : -6;

      var centerAngle = isBottom ? (-Math.PI * 0.5) : (Math.PI * 0.5);
      var fanOffset = (u - 0.5) * (isBottom ? -0.95 : 0.95);
      var wave = Math.sin(t * (3.6 + (i % 3) * 0.85) + i * 1.15) * 0.48;
      var angle = centerAngle + fanOffset + wave;

      var ex = ox + Math.cos(angle) * diag;
      var ey = oy + Math.sin(angle) * diag;

      var color = PALETTES.rainbow[(i + Math.floor(t * 4)) % PALETTES.rainbow.length];
      var rgb = hexToRgbString(color);

      /*Outer neon laser sheath*/
      var sheathGrad = ctx.createLinearGradient(ox, oy, ex, ey);
      sheathGrad.addColorStop(0, 'rgba(' + rgb + ', ' + (0.42 * fade).toFixed(3) + ')');
      sheathGrad.addColorStop(0.55, 'rgba(' + rgb + ', ' + (0.20 * fade).toFixed(3) + ')');
      sheathGrad.addColorStop(1, 'rgba(' + rgb + ', 0)');

      ctx.strokeStyle = sheathGrad;
      ctx.lineWidth = state.laserMode >= 5 ? 16 : 12;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      /*Razor-sharp hot laser core*/
      var coreGrad = ctx.createLinearGradient(ox, oy, ex, ey);
      coreGrad.addColorStop(0, 'rgba(255, 255, 255, ' + (0.85 * fade).toFixed(3) + ')');
      coreGrad.addColorStop(0.45, 'rgba(' + rgb + ', ' + (0.65 * fade).toFixed(3) + ')');
      coreGrad.addColorStop(1, 'rgba(' + rgb + ', 0)');

      ctx.strokeStyle = coreGrad;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      /*Emitter flare star*/
      var sprite = getGlowSprite(color);
      if (sprite) {
        ctx.globalAlpha = 0.85 * fade;
        ctx.drawImage(sprite, ox - 24, oy - 24, 48, 48);
        ctx.globalAlpha = 1;
      }
    }

    ctx.restore();
  }

  function updateAndRenderShockwaves(ctx, dt) {
    if (state.shockwaves.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (var i = state.shockwaves.length - 1; i >= 0; i--) {
      var sw = state.shockwaves[i];
      sw.life -= sw.decay * dt;
      if (sw.life <= 0) {
        state.shockwaves.splice(i, 1);
        continue;
      }
      var prog = 1 - sw.life;
      var eased = 1 - Math.pow(1 - prog, 2.6);
      var r = sw.r + (sw.maxR - sw.r) * eased;
      var alpha = Math.pow(sw.life, 1.35);

      if (sw.rainbow) {
        var rb = ['#ff2a5f', '#ffd700', '#38bdf8'];
        for (var k = 0; k < 3; k++) {
          var rk = Math.max(2, r - k * 8);
          ctx.beginPath();
          ctx.arc(sw.x, sw.y, rk, 0, TAU);
          ctx.strokeStyle = 'rgba(' + hexToRgbString(rb[k]) + ', ' + (alpha * 0.78).toFixed(3) + ')';
          ctx.lineWidth = Math.max(1.5, sw.width * sw.life * 0.85);
          ctx.stroke();
        }
      } else if (sw.chromatic) {
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, Math.max(2, r + 4), 0, TAU);
        ctx.strokeStyle = 'rgba(56, 189, 248, ' + (alpha * 0.7).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.4, sw.width * sw.life * 0.75);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sw.x, sw.y, Math.max(2, r - 4), 0, TAU);
        ctx.strokeStyle = 'rgba(244, 63, 94, ' + (alpha * 0.7).toFixed(3) + ')';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sw.x, sw.y, r, 0, TAU);
        ctx.strokeStyle = 'rgba(255, 245, 200, ' + (alpha * 0.9).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.6, sw.width * sw.life);
        ctx.stroke();
      } else {
        var rgb = hexToRgbString(sw.color);
        ctx.beginPath();
        ctx.arc(sw.x, sw.y, r, 0, TAU);
        ctx.strokeStyle = 'rgba(' + rgb + ', ' + (alpha * 0.85).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.5, sw.width * sw.life * 1.4);
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(sw.x, sw.y, r, 0, TAU);
        ctx.strokeStyle = 'rgba(255, 255, 255, ' + (alpha * 0.65).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1, sw.width * sw.life * 0.45);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  function updateAndRenderRockets(ctx, dt) {
    if (state.rockets.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    for (var i = state.rockets.length - 1; i >= 0; i--) {
      var rk = state.rockets[i];
      rk.age += dt;
      var u = clamp(rk.age / rk.duration, 0, 1);
      var eased = 1 - Math.pow(1 - u, 1.85);

      var prevX = rk.x;
      var prevY = rk.y;
      rk.x = rk.startX + (rk.targetX - rk.startX) * eased;
      rk.y = rk.startY + (rk.targetY - rk.startY) * eased;

      /*Emit ascending golden comet sparks*/
      rk.trailAccum += dt;
      if (rk.trailAccum >= 0.014) {
        rk.trailAccum = 0;
        spawnParticle({
          shape: 'ember',
          x: rk.x + rand(-2, 2),
          y: rk.y + rand(-2, 2),
          vx: rand(-32, 32),
          vy: rand(25, 85),
          gravity: 160,
          size: rand(3, 5),
          color: '#ffd700',
          accent: '#ffffff',
          decay: 2.6,
          additive: true
        });
      }

      /*Draw glowing rocket head & streak*/
      ctx.strokeStyle = 'rgba(255, 230, 138, 0.92)';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(prevX, prevY);
      ctx.lineTo(rk.x, rk.y);
      ctx.stroke();

      var sprite = getGlowSprite('#ffd700');
      if (sprite) {
        ctx.drawImage(sprite, rk.x - 16, rk.y - 16, 32, 32);
      }

      if (u >= 1) {
        state.rockets.splice(i, 1);
        detonateFireworkShell(rk);
      }
    }

    ctx.restore();
  }

  function updateAndRenderLightning(ctx, dt) {
    if (state.lightningArcs.length === 0) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (var i = state.lightningArcs.length - 1; i >= 0; i--) {
      var arc = state.lightningArcs[i];
      arc.life -= arc.decay * dt;
      if (arc.life <= 0) {
        state.lightningArcs.splice(i, 1);
        continue;
      }
      var rgb = hexToRgbString(arc.color);
      ctx.beginPath();
      for (var j = 0; j < arc.pts.length; j++) {
        if (j === 0) ctx.moveTo(arc.pts[j].x, arc.pts[j].y);
        else ctx.lineTo(arc.pts[j].x, arc.pts[j].y);
      }
      ctx.strokeStyle = 'rgba(' + rgb + ', ' + (arc.life * 0.75).toFixed(3) + ')';
      ctx.lineWidth = 5;
      ctx.stroke();

      ctx.strokeStyle = 'rgba(255, 255, 255, ' + (arc.life * 0.95).toFixed(3) + ')';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    ctx.restore();
  }

  function updateAndRenderParticles(ctx, t, dt) {
    var list = state.particles;
    if (list.length === 0) return;

    var dragPow = dt * 60;

    /*Step physics & prune expired particles (O(1) swap-remove)*/
    for (var i = list.length - 1; i >= 0; i--) {
      var p = list[i];
      p.life -= p.decay * dt;
      if (p.life <= 0) {
        /*Secondary crackle burst right at expiry*/
        if (p.crackle && list.length < MAX_PARTICLES - 6) {
          var cx = p.x;
          var cy = p.y;
          var cColor = p.color;
          list[i] = list[list.length - 1];
          list.pop();
          for (var c = 0; c < 3; c++) {
            var ca = rand(0, TAU);
            var cs = rand(45, 105);
            spawnParticle({
              shape: 'star4',
              x: cx,
              y: cy,
              vx: Math.cos(ca) * cs,
              vy: Math.sin(ca) * cs,
              gravity: 90,
              size: rand(4, 6.5),
              color: '#fffbeb',
              accent: cColor,
              decay: 3.1,
              additive: true
            });
          }
        } else {
          list[i] = list[list.length - 1];
          list.pop();
        }
        continue;
      }

      p.prevX = p.x;
      p.prevY = p.y;

      var d = Math.pow(p.drag, dragPow);
      p.vx *= d;
      p.vy = p.vy * d + p.gravity * dt;

      if (p.flutter > 0) {
        p.vx += Math.sin(t * 7 + p.phase) * p.flutter * dt;
      }

      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vRot * dt;
      p.tumble += p.vTumble * dt;
    }

    /*Pass 1: Opaque / Faceted Glamour Objects ('source-over') — Diamonds, Crowns, Ribbons*/
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    for (var j = 0; j < list.length; j++) {
      var pj = list[j];
      if (pj.additive) continue;
      var aj = clamp(pj.life * 1.25, 0, 1);
      if (pj.shape === 'diamond') {
        drawDiamondGem(ctx, pj, aj);
      } else if (pj.shape === 'crown') {
        drawRoyalCrown(ctx, pj, aj);
      } else if (pj.shape === 'ribbon') {
        drawHolographicRibbon(ctx, pj, aj);
      }
    }
    ctx.restore();

    /*Pass 2: Additive Luminous Energy ('lighter') — Stars, Bolts, Firework Trails & Sparks*/
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (var k = 0; k < list.length; k++) {
      var pk = list[k];
      if (!pk.additive) continue;

      var twinkle = pk.glitter
        ? (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(t * 34 + pk.phase), 2))
        : (0.72 + 0.28 * Math.sin(t * pk.twinkleFreq + pk.phase));
      var ak = clamp(pk.life * 1.2 * twinkle, 0, 1);
      if (ak <= 0.01) continue;

      if (pk.shape === 'ember') {
        var dx = pk.x - pk.prevX;
        var dy = pk.y - pk.prevY;
        var tx = pk.x - dx * (1.8 * pk.trailScale);
        var ty = pk.y - dy * (1.8 * pk.trailScale);
        var rgb = hexToRgbString(pk.color);

        ctx.strokeStyle = 'rgba(' + rgb + ', ' + (ak * 0.85).toFixed(3) + ')';
        ctx.lineWidth = pk.size * 0.9;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(pk.x, pk.y);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(255, 255, 255, ' + (ak * 0.92).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.2, pk.size * 0.36);
        ctx.beginPath();
        ctx.moveTo(pk.x - dx * 0.7, pk.y - dy * 0.7);
        ctx.lineTo(pk.x, pk.y);
        ctx.stroke();
      } else if (pk.shape === 'bolt') {
        drawLightningBoltParticle(ctx, pk, ak);
      } else if (pk.shape === 'star5') {
        var sp5 = getGlowSprite(pk.color);
        if (sp5) {
          ctx.globalAlpha = ak * 0.55;
          var gr5 = pk.size * 2.1;
          ctx.drawImage(sp5, pk.x - gr5, pk.y - gr5, gr5 * 2, gr5 * 2);
        }
        ctx.save();
        ctx.translate(pk.x, pk.y);
        ctx.rotate(pk.rot);
        ctx.globalAlpha = ak;
        drawStar5Path(ctx, pk.size);
        ctx.fillStyle = pk.color;
        ctx.fill();
        ctx.scale(0.52, 0.52);
        drawStar5Path(ctx, pk.size);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
      } else {
        /*star4 radiant arcade cross-star*/
        var sp4 = getGlowSprite(pk.color);
        if (sp4) {
          ctx.globalAlpha = ak * 0.58;
          var gr4 = pk.size * 2.0;
          ctx.drawImage(sp4, pk.x - gr4, pk.y - gr4, gr4 * 2, gr4 * 2);
        }
        ctx.save();
        ctx.translate(pk.x, pk.y);
        ctx.rotate(pk.rot * 0.35);
        ctx.globalAlpha = ak;
        drawStar4Path(ctx, pk.size);
        ctx.fillStyle = pk.color;
        ctx.fill();
        ctx.scale(0.48, 0.48);
        drawStar4Path(ctx, pk.size);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  /* ------------------------------------------------------------------------
     Continuous Celebration Fountain Emitters & Near-Miss Sparks
     ------------------------------------------------------------------------ */
  function stepContinuousEmitters(dt) {
    /*Near-Miss Reel 3 electric rim sparks & crackling mini-lightning*/
    if (state.nearMissActive) {
      state.nearMissSparkAccum += dt;
      if (state.nearMissSparkAccum >= 0.032) {
        state.nearMissSparkAccum = 0;
        var rr = normalizeRect(state.nearMissRect, '#reel-2');
        for (var s = 0; s < 2; s++) {
          var edge = (Math.random() * 4) | 0;
          var sx, sy, svx, svy;
          if (edge === 0) {
            sx = rand(rr.left, rr.right);
            sy = rr.top;
            svx = rand(-50, 50);
            svy = rand(-120, -40);
          } else if (edge === 1) {
            sx = rr.right;
            sy = rand(rr.top, rr.bottom);
            svx = rand(35, 110);
            svy = rand(-90, 30);
          } else if (edge === 2) {
            sx = rand(rr.left, rr.right);
            sy = rr.bottom;
            svx = rand(-50, 50);
            svy = rand(20, 95);
          } else {
            sx = rr.left;
            sy = rand(rr.top, rr.bottom);
            svx = rand(-110, -35);
            svy = rand(-90, 30);
          }
          spawnParticle({
            shape: (Math.random() < 0.3) ? 'bolt' : ((Math.random() < 0.5) ? 'star4' : 'ember'),
            x: sx,
            y: sy,
            vx: svx,
            vy: svy,
            gravity: 220,
            size: rand(5, 9),
            color: (Math.random() < 0.55) ? '#ffd700' : '#ff2a5f',
            decay: rand(1.9, 2.8),
            additive: true
          });
        }

        /*Occasional crackling electric arc jumping along Reel 3 border*/
        if (Math.random() < 0.38) {
          var leftSide = Math.random() < 0.5;
          var ax = leftSide ? rr.left : rr.right;
          var ay1 = rand(rr.top, rr.bottom - 45);
          var ay2 = Math.min(rr.bottom, ay1 + rand(35, 80));
          spawnLightningArc(ax, ay1, ax + rand(-6, 6), ay2, leftSide ? '#ffd700' : '#38bdf8', 0.11);
        }
      }
    }

    /*Active Tier 3 / 4 / 5 glamour fountains (gems, crowns, stars, ribbons, bolts)*/
    for (var i = state.fountains.length - 1; i >= 0; i--) {
      var f = state.fountains[i];
      f.remaining -= dt;
      if (f.remaining <= 0) {
        state.fountains.splice(i, 1);
        continue;
      }
      f.accum += dt * f.rate;
      while (f.accum >= 1) {
        f.accum -= 1;
        var angle = f.baseAngle + rand(-f.spread, f.spread);
        var speed = rand(f.minSpeed, f.maxSpeed);
        var shape = pick(f.shapes);
        var isOpaqueGlamour = (shape === 'diamond' || shape === 'crown' || shape === 'ribbon');
        var color = shape === 'crown' ? '#ffd700' : pick(f.palette);

        spawnParticle({
          shape: shape,
          x: f.x + rand(-14, 14),
          y: f.y + rand(-10, 10),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: shape === 'ribbon' ? 240 : 510,
          drag: shape === 'ribbon' ? 0.978 : 0.992,
          flutter: shape === 'ribbon' ? 210 : 0,
          size: shape === 'crown' ? rand(11, 15.5) : (shape === 'diamond' ? rand(9.5, 14) : rand(8, 13.5)),
          color: color,
          accent: '#ffffff',
          decay: rand(0.34, 0.56),
          additive: !isOpaqueGlamour
        });
      }
    }
  }

  /* ------------------------------------------------------------------------
     Master 60fps Animation Frame Loop
     ------------------------------------------------------------------------ */
  function stepFrame(ts) {
    if (!state.initialized) return;
    if (!state.lastTs) state.lastTs = ts;
    var dt = clamp((ts - state.lastTs) / 1000, 0.001, 0.05);
    state.lastTs = ts;
    state.elapsed += dt;
    var t = state.elapsed;

    /*Smooth state transitions*/
    var nmTarget = state.nearMissActive ? 1 : 0;
    state.nearMissAlpha += (nmTarget - state.nearMissAlpha) * clamp(dt * 8.5, 0, 1);

    state.godRayIntensity += (state.godRayTarget - state.godRayIntensity) * clamp(dt * 4.5, 0, 1);
    state.godRayAngle += dt * (state.winTier >= 5 ? 0.52 : 0.28);

    if (state.laserTimer > 0) {
      state.laserTimer = Math.max(0, state.laserTimer - dt);
      if (state.laserTimer === 0) state.laserMode = 0;
    }

    if (state.flashAlpha > 0) {
      state.flashAlpha = Math.max(0, state.flashAlpha - dt * 1.15);
    }

    if (state.cabinetPulseAlpha > 0) {
      state.cabinetPulseAlpha = Math.max(0, state.cabinetPulseAlpha - dt * 0.35);
    }

    /*Camera punch on stageEl via independent CSS translate property*/
    if (state.shakeTimer > 0) {
      state.shakeTimer = Math.max(0, state.shakeTimer - dt);
      var sRatio = state.shakeTimer / state.shakeDuration;
      var curAmp = state.shakeAmp * sRatio * sRatio;
      if (state.stageEl && curAmp > 0.15) {
        var dx = Math.sin(t * 68) * curAmp;
        var dy = Math.cos(t * 59) * curAmp * 0.85;
        state.stageEl.style.translate = dx.toFixed(1) + 'px ' + dy.toFixed(1) + 'px';
        state.shakeWasApplied = true;
      } else if (state.stageEl && state.shakeWasApplied) {
        state.stageEl.style.translate = '';
        state.shakeWasApplied = false;
      }
      if (state.shakeTimer === 0) state.shakeAmp = 0;
    } else if (state.stageEl && state.shakeWasApplied) {
      state.stageEl.style.translate = '';
      state.shakeWasApplied = false;
    }

    /*Step continuous emitters*/
    stepContinuousEmitters(dt);

    /*Update marquee LED bulbs (~30Hz crisp DOM style updates)*/
    state.bulbUpdateAccum += dt;
    if (state.bulbUpdateAccum >= 0.032) {
      state.bulbUpdateAccum = 0;
      updateMarqueeBulbs(t);
    }

    /*Render Background Stage Canvas*/
    renderBackgroundStage(state.bgCtx, t, dt);

    /*Render Foreground Spectacle Canvas*/
    var fg = state.fgCtx;
    if (fg) {
      fg.clearRect(0, 0, state.vw, state.vh);

      /*1. Near-Miss Vignette & Twin Spotlights*/
      renderNearMissOverlay(fg, t);

      /*2. Center-feathered Foreground Sunburst Halo for Tier 4 & Tier 5*/
      if (state.godRayIntensity > 0.05) {
        var cabRect = normalizeRect(null, '#bandit-cabinet');
        drawSunburstRays(
          fg,
          cabRect.cx,
          cabRect.cy,
          Math.max(state.vw, state.vh) * 0.9,
          -state.godRayAngle * 0.85,
          state.godRayIntensity * 0.62,
          true
        );
      }

      /*3. Rhythmic Cabinet Rim Glow Pulse (Tier 3+)*/
      if (state.cabinetPulseAlpha > 0.01) {
        var cRect = normalizeRect(null, '#bandit-cabinet');
        var beat = 0.5 + 0.5 * Math.sin(t * state.cabinetPulseFreq * TAU);
        fg.save();
        fg.globalCompositeOperation = 'lighter';
        var haloGrad = fg.createRadialGradient(
          cRect.cx, cRect.cy, Math.min(cRect.width, cRect.height) * 0.35,
          cRect.cx, cRect.cy, Math.max(cRect.width, cRect.height) * 0.88
        );
        haloGrad.addColorStop(0, 'rgba(255, 215, 0, 0)');
        haloGrad.addColorStop(0.55, 'rgba(255, 215, 0, ' + (state.cabinetPulseAlpha * 0.16 * beat).toFixed(3) + ')');
        haloGrad.addColorStop(1, 'rgba(244, 63, 94, 0)');
        fg.fillStyle = haloGrad;
        fg.fillRect(0, 0, state.vw, state.vh);
        fg.restore();
      }

      /*4. Sweeping Concert Laser Lightshow*/
      renderConcertLasers(fg, t);

      /*5. Chromatic & Rainbow Expanding Shockwaves*/
      updateAndRenderShockwaves(fg, dt);

      /*6. Ascending Aerial Firework Rockets*/
      updateAndRenderRockets(fg, dt);

      /*7. Crackling Electric Lightning Arcs*/
      updateAndRenderLightning(fg, dt);

      /*8. Pooled Glamour Particles (Gems, Crowns, Ribbons, Stars, Sparks, Fireworks)*/
      updateAndRenderParticles(fg, t, dt);

      /*9. Brief Theatrical Impact Flash*/
      if (state.flashAlpha > 0.005) {
        fg.save();
        fg.globalCompositeOperation = 'lighter';
        var flashGrad = fg.createRadialGradient(
          state.vw * 0.5, state.vh * 0.45, 30,
          state.vw * 0.5, state.vh * 0.45, Math.max(state.vw, state.vh) * 0.78
        );
        flashGrad.addColorStop(0, 'rgba(' + state.flashColor + ', ' + state.flashAlpha.toFixed(3) + ')');
        flashGrad.addColorStop(1, 'rgba(' + state.flashColor + ', ' + (state.flashAlpha * 0.25).toFixed(3) + ')');
        fg.fillStyle = flashGrad;
        fg.fillRect(0, 0, state.vw, state.vh);
        fg.restore();
      }
    }

    if (typeof requestAnimationFrame === 'function') {
      state.rafId = requestAnimationFrame(stepFrame);
    }
  }

  function handleWindowResize() {
    resizeCanvases();
    state.bulbsPositioned = false;
    ensureBulbsPerimeterFallback();
  }

  /* ------------------------------------------------------------------------
     Public BanditVFX API
     ------------------------------------------------------------------------ */
  var BanditVFX = {
    init: function (opts) {
      var o = opts || {};
      if (state.rafId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(state.rafId);
        state.rafId = 0;
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', handleWindowResize);
      }

      state.bgCanvas = resolveEl(o.bgCanvas, 'vfx-bg-canvas');
      state.fgCanvas = resolveEl(o.fgCanvas, 'vfx-fg-canvas');
      state.cabinetEl = resolveEl(o.cabinetEl, 'bandit-cabinet');
      state.stageEl = resolveEl(o.stageEl, 'bandit-stage');
      state.bulbsContainerEl = resolveEl(o.bulbsContainerEl, 'marquee-bulbs');

      state.bgCtx = (state.bgCanvas && typeof state.bgCanvas.getContext === 'function')
        ? state.bgCanvas.getContext('2d')
        : null;
      state.fgCtx = (state.fgCanvas && typeof state.fgCanvas.getContext === 'function')
        ? state.fgCanvas.getContext('2d')
        : null;

      resizeCanvases();
      initAmbientMotes();
      setupMarqueeBulbs();

      state.initialized = true;
      state.lastTs = 0;
      updateMarqueeBulbs(0);
      renderBackgroundStage(state.bgCtx, 0, 0.016);

      if (typeof window !== 'undefined') {
        window.addEventListener('resize', handleWindowResize);
      }
      if (typeof requestAnimationFrame === 'function') {
        state.rafId = requestAnimationFrame(stepFrame);
      }
      return BanditVFX;
    },

    setFeverMode: function (active) {
      var next = !!active;
      var risingEdge = next && !state.feverMode;
      state.feverMode = next;

      if (risingEdge) {
        var rect = normalizeRect(null, '#bandit-cabinet');
        spawnShockwave(rect.cx, rect.cy, {
          startRadius: 40,
          maxRadius: Math.max(rect.width, rect.height) * 0.95,
          lineWidth: 7,
          chromatic: true,
          decay: 1.5
        });
        /*Burst electric bolts & stars around cabinet bezel*/
        for (var i = 0; i < 36; i++) {
          var a = (i / 36) * TAU;
          var spd = rand(180, 420);
          spawnParticle({
            shape: (i % 3 === 0) ? 'bolt' : ((i % 2 === 0) ? 'star4' : 'diamond'),
            x: rect.cx + Math.cos(a) * (rect.width * 0.35),
            y: rect.cy + Math.sin(a) * (rect.height * 0.32),
            vx: Math.cos(a) * spd,
            vy: Math.sin(a) * spd - 60,
            gravity: 260,
            size: rand(8, 13),
            color: pick(PALETTES.fever),
            decay: rand(0.9, 1.4),
            additive: (i % 3 === 0) || (i % 2 === 0)
          });
        }
        triggerFlash('56, 189, 248', 0.16);
      }
      updateMarqueeBulbs(state.elapsed);
    },

    setSpinState: function (isSpinning) {
      state.isSpinning = !!isSpinning;
      updateMarqueeBulbs(state.elapsed);
    },

    triggerLeverSparks: function (rect) {
      var r = normalizeRect(rect, '#lever-knob');
      spawnShockwave(r.cx, r.cy, {
        startRadius: 6,
        maxRadius: 85,
        lineWidth: 4,
        color: '#ffd700',
        decay: 2.8
      });

      /*34 bright golden, ruby & white-hot arcade lever sparks*/
      var count = 34;
      for (var i = 0; i < count; i++) {
        var angle = rand(-Math.PI * 0.92, Math.PI * 0.45);
        var speed = rand(140, 410);
        var shape = (i % 4 === 0) ? 'star4' : ((i % 6 === 0) ? 'star5' : 'ember');
        spawnParticle({
          shape: shape,
          x: r.cx + rand(-6, 6),
          y: r.cy + rand(-6, 6),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 75,
          gravity: 560,
          drag: 0.975,
          size: shape === 'ember' ? rand(4, 7) : rand(7, 11.5),
          color: pick(PALETTES.rubyGold),
          accent: '#ffffff',
          decay: rand(1.4, 2.3),
          additive: true,
          trailScale: 1.6
        });
      }
    },

    triggerReelStopImpact: function (colIndex, rect, isTease) {
      var col = clamp(Number(colIndex) || 0, 0, 2);
      var r = normalizeRect(rect, '#reel-' + col);
      var baseColor = isTease ? '#ffd700' : COL_COLORS[col];

      /*Expanding neon shockwave ring*/
      spawnShockwave(r.cx, r.cy, {
        startRadius: 18,
        maxRadius: isTease ? Math.max(r.width, r.height) * 1.35 : Math.max(r.width, r.height) * 0.85,
        lineWidth: isTease ? 7 : 4.5,
        color: baseColor,
        chromatic: !!isTease,
        decay: isTease ? 1.85 : 2.35
      });

      if (isTease) {
        spawnShockwave(r.cx, r.cy, {
          startRadius: 10,
          maxRadius: Math.max(r.width, r.height) * 1.05,
          lineWidth: 5,
          color: '#ff2a5f',
          decay: 2.1
        });
        triggerFlash('255, 195, 0', 0.14);
        triggerScreenShake(3.5, 160);
        spawnLightningArc(r.left, r.cy - 35, r.left, r.cy + 35, '#ffd700', 0.16);
        spawnLightningArc(r.right, r.cy - 35, r.right, r.cy + 35, '#ff2a5f', 0.16);
      }

      /*Crisp upward & outward spark spray from reel bottom/top lock latch*/
      var sparkCount = isTease ? 38 : 20;
      for (var i = 0; i < sparkCount; i++) {
        var fromBottom = (i % 2) === 0;
        var sx = rand(r.left + 8, r.right - 8);
        var sy = fromBottom ? (r.bottom - 4) : (r.top + 4);
        var angle = fromBottom ? rand(-Math.PI * 0.85, -Math.PI * 0.15) : rand(-Math.PI * 0.88, -Math.PI * 0.12);
        var speed = rand(110, isTease ? 360 : 230);

        spawnParticle({
          shape: (isTease && i % 4 === 0) ? 'bolt' : ((i % 3 === 0) ? 'star4' : 'ember'),
          x: sx,
          y: sy,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 480,
          size: isTease ? rand(6, 11) : rand(4.5, 8.5),
          color: isTease ? pick(PALETTES.rubyGold) : ((i % 2 === 0) ? baseColor : '#ffd700'),
          decay: rand(1.6, 2.5),
          additive: true,
          trailScale: 1.5
        });
      }
    },

    startNearMissSpotlight: function (reelRect) {
      state.nearMissActive = true;
      state.nearMissRect = reelRect || null;
      state.nearMissSparkAccum = 0.04;
      updateMarqueeBulbs(state.elapsed);
    },

    stopNearMissSpotlight: function () {
      state.nearMissActive = false;
      updateMarqueeBulbs(state.elapsed);
    },

    celebrateWin: function (tier, evalResult, reelWindowRect, opts) {
      var tLevel = clamp(Math.round(Number(tier) || 0), 0, 5);
      if (tLevel <= 0) return;

      /*Clean previous celebration timers/emitters before choreographing new tier*/
      clearScheduledWaves();
      state.fountains.length = 0;
      state.nearMissActive = false;

      state.winTier = tLevel;
      updateMarqueeBulbs(state.elapsed);

      var rw = normalizeRect(reelWindowRect, '#reel-window');
      var o = opts || {};
      var onPop = typeof o.onFireworkPop === 'function' ? o.onFireworkPop : null;

      /*Payline cell sparkle accents for all winning tiers*/
      var cells = (evalResult && Array.isArray(evalResult.winningCells)) ? evalResult.winningCells : [];
      for (var c = 0; c < cells.length; c++) {
        var cell = cells[c];
        var cellX = rw.left + (( clamp(cell.col || 0, 0, 2) + 0.5) / 3) * rw.width;
        var cellY = rw.top + (( clamp(cell.row || 0, 0, 2) + 0.5) / 3) * rw.height;
        spawnShockwave(cellX, cellY, {
          startRadius: 10,
          maxRadius: Math.min(rw.width, rw.height) * 0.36,
          lineWidth: 3.5,
          color: '#ffd700',
          decay: 2.2
        });
        for (var sp = 0; sp < 6; sp++) {
          var sa = (sp / 6) * TAU + rand(-0.2, 0.2);
          spawnParticle({
            shape: (sp % 2 === 0) ? 'star4' : 'star5',
            x: cellX,
            y: cellY,
            vx: Math.cos(sa) * rand(80, 190),
            vy: Math.sin(sa) * rand(80, 190) - 35,
            gravity: 240,
            size: rand(7, 11),
            color: pick(PALETTES.neon),
            decay: rand(1.1, 1.7),
            additive: true
          });
        }
      }

      /* ====================================================================
         TIER 1: SWEET SPARK!
         Crisp neon shockwave ring, 55+ glowing stars & holographic confetti
         sparks, and twinkling payline burst.
         ==================================================================== */
      if (tLevel === 1) {
        spawnShockwave(rw.cx, rw.cy, {
          startRadius: 28,
          maxRadius: Math.max(rw.width, rw.height) * 0.85,
          lineWidth: 5.5,
          color: '#ffd700',
          decay: 1.75
        });
        spawnShockwave(rw.cx, rw.cy, {
          startRadius: 16,
          maxRadius: Math.max(rw.width, rw.height) * 0.65,
          lineWidth: 4,
          color: '#38bdf8',
          decay: 2.0
        });

        for (var i1 = 0; i1 < 56; i1++) {
          var a1 = rand(0, TAU);
          var spd1 = rand(110, 340);
          var isRibbon1 = (i1 % 3) === 0;
          spawnParticle({
            shape: isRibbon1 ? 'ribbon' : ((i1 % 2 === 0) ? 'star4' : 'star5'),
            x: rw.cx + rand(-rw.width * 0.35, rw.width * 0.35),
            y: rw.cy + rand(-rw.height * 0.25, rw.height * 0.25),
            vx: Math.cos(a1) * spd1,
            vy: Math.sin(a1) * spd1 - 95,
            gravity: isRibbon1 ? 230 : 340,
            flutter: isRibbon1 ? 180 : 0,
            size: isRibbon1 ? rand(8, 12) : rand(7.5, 12.5),
            color: pick(PALETTES.neon),
            decay: rand(0.75, 1.25),
            additive: !isRibbon1
          });
        }
        scheduleWave(1650, function () {
          if (state.winTier === 1) {
            state.winTier = 0;
            updateMarqueeBulbs(state.elapsed);
          }
        });
        return;
      }

      /* ====================================================================
         TIER 2: NEON COMBO!
         Twin side confetti bursts, 105+ spinning faceted gems & stars with
         gravity/shimmer, 2 multi-color aerial firework shells, screen punch.
         ==================================================================== */
      if (tLevel === 2) {
        triggerScreenShake(4.2, 220);
        spawnShockwave(rw.cx, rw.cy, {
          startRadius: 30,
          maxRadius: Math.max(rw.width, rw.height) * 1.08,
          lineWidth: 6.5,
          chromatic: true,
          decay: 1.55
        });

        /*Twin side bursts + 105 faceted gems, stars & holographic ribbons*/
        for (var i2 = 0; i2 < 108; i2++) {
          var fromLeft2 = (i2 % 2) === 0;
          var sx2 = fromLeft2 ? (rw.left - 8) : (rw.right + 8);
          var sy2 = rw.cy + rand(-rw.height * 0.35, rw.height * 0.35);
          var ang2 = fromLeft2 ? rand(-1.35, -0.35) : rand(-Math.PI + 0.35, -Math.PI + 1.35);
          var spd2 = rand(210, 520);
          var mod2 = i2 % 3;
          var shape2 = mod2 === 0 ? 'diamond' : (mod2 === 1 ? 'star5' : 'ribbon');

          spawnParticle({
            shape: shape2,
            x: sx2,
            y: sy2,
            vx: Math.cos(ang2) * spd2,
            vy: Math.sin(ang2) * spd2 - 60,
            gravity: shape2 === 'ribbon' ? 240 : 450,
            flutter: shape2 === 'ribbon' ? 200 : 0,
            size: shape2 === 'diamond' ? rand(9.5, 13.5) : rand(8.5, 13),
            color: pick(PALETTES.neon),
            decay: rand(0.55, 0.92),
            additive: shape2 === 'star5'
          });
        }

        /*2 multi-color aerial firework shells above the cabinet*/
        scheduleWave(30, function () {
          launchFireworkShell({
            targetX: state.vw * 0.32,
            targetY: state.vh * 0.24,
            style: 'chrysanthemum',
            palette: PALETTES.neon,
            intensity: 0.95,
            flightDuration: 0.28,
            onPop: onPop
          });
        });
        scheduleWave(260, function () {
          launchFireworkShell({
            targetX: state.vw * 0.68,
            targetY: state.vh * 0.22,
            style: 'ring',
            palette: PALETTES.neon,
            intensity: 1.0,
            flightDuration: 0.30,
            onPop: onPop
          });
        });
        scheduleWave(2350, function () {
          if (state.winTier === 2) {
            state.winTier = 0;
            updateMarqueeBulbs(state.elapsed);
          }
        });
        return;
      }

      /* ====================================================================
         TIER 3: SUPER FLASH!
         Dual bottom-corner stage cannons blasting holographic ribbons &
         prismatic diamonds high across viewport, 6 staggered aerial firework
         shells with crackle trails, sweeping neon lasers, cabinet glow pulse.
         ==================================================================== */
      if (tLevel === 3) {
        triggerScreenShake(5.2, 270);
        triggerFlash('244, 63, 94', 0.14);
        state.godRayTarget = 0.28;
        state.laserMode = 3;
        state.laserDuration = 2.6;
        state.laserTimer = 2.6;
        state.cabinetPulseAlpha = 0.95;
        state.cabinetPulseFreq = 3.5;

        spawnShockwave(rw.cx, rw.cy, {
          startRadius: 32,
          maxRadius: Math.max(state.vw, state.vh) * 0.52,
          lineWidth: 8,
          chromatic: true,
          decay: 1.35
        });

        /*Dual bottom-corner stage cannons*/
        state.fountains.push(
          {
            x: state.vw * 0.05,
            y: state.vh * 0.95,
            baseAngle: -1.02,
            spread: 0.24,
            minSpeed: 540,
            maxSpeed: 880,
            rate: 58,
            accum: 8,
            remaining: 1.45,
            shapes: ['diamond', 'ribbon', 'star5', 'star4'],
            palette: PALETTES.neon
          },
          {
            x: state.vw * 0.95,
            y: state.vh * 0.95,
            baseAngle: -Math.PI + 1.02,
            spread: 0.24,
            minSpeed: 540,
            maxSpeed: 880,
            rate: 58,
            accum: 8,
            remaining: 1.45,
            shapes: ['diamond', 'ribbon', 'star5', 'star4'],
            palette: PALETTES.neon
          }
        );

        /*6 staggered aerial firework shells with secondary crackle trails*/
        var t3Targets = [
          [0.22, 0.24, 'chrysanthemum'],
          [0.78, 0.22, 'crackle'],
          [0.42, 0.18, 'ring'],
          [0.60, 0.19, 'crackle'],
          [0.16, 0.30, 'chrysanthemum'],
          [0.84, 0.28, 'willow']
        ];
        for (var f3 = 0; f3 < t3Targets.length; f3++) {
          (function (idx, cfg) {
            scheduleWave(idx * 270 + 20, function () {
              launchFireworkShell({
                targetX: state.vw * cfg[0],
                targetY: state.vh * cfg[1],
                style: cfg[2],
                palette: PALETTES.neon,
                intensity: 1.05,
                flightDuration: 0.28,
                onPop: onPop
              });
            });
          })(f3, t3Targets[f3]);
        }

        scheduleWave(2500, function () {
          if (state.winTier === 3) state.godRayTarget = 0;
        });
        scheduleWave(3150, function () {
          if (state.winTier === 3) {
            state.winTier = 0;
            updateMarqueeBulbs(state.elapsed);
          }
        });
        return;
      }

      /* ====================================================================
         TIER 4: MEGA SPECTACLE! (~3.6s Multi-Wave Show)
         Warm flash pulse + double chromatic shockwave rings, continuous gem &
         star fountains, 12 chrysanthemum/ring fireworks, 6 crisscrossing
         concert laser beams, energetic camera shake pulses!
         ==================================================================== */
      if (tLevel === 4) {
        triggerFlash('255, 190, 40', 0.22);
        triggerScreenShake(6.2, 300);
        state.godRayTarget = 0.55;
        state.laserMode = 4;
        state.laserDuration = 3.6;
        state.laserTimer = 3.6;
        state.cabinetPulseAlpha = 1.15;
        state.cabinetPulseFreq = 4.5;

        var fireDoubleChromatic = function () {
          spawnShockwave(rw.cx, rw.cy, {
            startRadius: 30,
            maxRadius: Math.max(state.vw, state.vh) * 0.68,
            lineWidth: 9,
            chromatic: true,
            decay: 1.25
          });
          scheduleWave(130, function () {
            spawnShockwave(rw.cx, rw.cy, {
              startRadius: 24,
              maxRadius: Math.max(state.vw, state.vh) * 0.58,
              lineWidth: 7,
              chromatic: true,
              decay: 1.35
            });
          });
        };
        fireDoubleChromatic();

        scheduleWave(1450, function () {
          fireDoubleChromatic();
          triggerScreenShake(5.5, 240);
        });
        scheduleWave(2600, function () {
          triggerScreenShake(5.0, 220);
        });

        /*Continuous twin gem, crown, lightning bolt & star fountains (~2.9s)*/
        state.fountains.push(
          {
            x: Math.max(40, rw.left - 45),
            y: state.vh * 0.92,
            baseAngle: -1.18,
            spread: 0.28,
            minSpeed: 560,
            maxSpeed: 910,
            rate: 56,
            accum: 10,
            remaining: 2.95,
            shapes: ['diamond', 'diamond', 'star5', 'star4', 'crown', 'bolt', 'ribbon'],
            palette: PALETTES.rainbow
          },
          {
            x: Math.min(state.vw - 40, rw.right + 45),
            y: state.vh * 0.92,
            baseAngle: -Math.PI + 1.18,
            spread: 0.28,
            minSpeed: 560,
            maxSpeed: 910,
            rate: 56,
            accum: 10,
            remaining: 2.95,
            shapes: ['diamond', 'diamond', 'star5', 'star4', 'crown', 'bolt', 'ribbon'],
            palette: PALETTES.rainbow
          }
        );

        /*12 staggered chrysanthemum, ring, crackle & willow fireworks across the sky*/
        var styles4 = ['chrysanthemum', 'ring', 'crackle', 'willow'];
        for (var f4 = 0; f4 < 12; f4++) {
          (function (idx) {
            scheduleWave(idx * 245 + 20, function () {
              var lane = (idx % 4);
              var tx = state.vw * (0.13 + lane * 0.245 + rand(-0.04, 0.04));
              var ty = state.vh * rand(0.14, 0.34);
              launchFireworkShell({
                targetX: tx,
                targetY: ty,
                style: styles4[idx % styles4.length],
                palette: PALETTES.rainbow,
                intensity: 1.1,
                flightDuration: 0.27,
                onPop: onPop
              });
            });
          })(f4);
        }

        scheduleWave(3450, function () {
          if (state.winTier === 4) state.godRayTarget = 0;
        });
        scheduleWave(3950, function () {
          if (state.winTier === 4) {
            state.winTier = 0;
            updateMarqueeBulbs(state.elapsed);
          }
        });
        return;
      }

      /* ====================================================================
         TIER 5: 777 GRAND JACKPOT! (~5.5s Maximum Vegas Sensory Overload!)
         Impact flash + triple expanding rainbow shockwaves, rotating golden
         god-ray sunburst on bgCanvas & fgCanvas, continuous twin mortar
         volleys of multi-ring & golden willow fireworks with glitter trails,
         twin high-arc fountains raining faceted diamonds, golden crowns &
         radiant stars, full-spectrum 8-beam concert laser lightshow, and
         rhythmic camera punch!
         ==================================================================== */
      triggerFlash('255, 215, 0', 0.26);
      triggerScreenShake(7.0, 340);
      state.godRayTarget = 0.95;
      state.laserMode = 5;
      state.laserDuration = 5.4;
      state.laserTimer = 5.4;
      state.cabinetPulseAlpha = 1.6;
      state.cabinetPulseFreq = 5.5;

      var fireTripleRainbowShockwave = function (scale) {
        for (var rIdx = 0; rIdx < 3; rIdx++) {
          (function (k) {
            scheduleWave(k * 120, function () {
              spawnShockwave(rw.cx, rw.cy, {
                startRadius: 24 + k * 10,
                maxRadius: Math.max(state.vw, state.vh) * (0.76 - k * 0.07) * scale,
                lineWidth: 10 - k * 1.5,
                rainbow: true,
                decay: 1.15 + k * 0.1
              });
            });
          })(rIdx);
        }
      };

      fireTripleRainbowShockwave(1.0);

      /*Rhythmic multi-wave shockwave & camera punch accents across 5.5s show*/
      var beatWaves = [1050, 2150, 3250, 4300];
      for (var bw = 0; bw < beatWaves.length; bw++) {
        (function (delay, idx) {
          scheduleWave(delay, function () {
            fireTripleRainbowShockwave(0.88);
            triggerScreenShake(5.8, 250);
            if (idx % 2 === 1) triggerFlash('255, 215, 0', 0.14);
          });
        })(beatWaves[bw], bw);
      }

      /*Immediate initial starburst eruption of crowns, diamonds & lightning bolts*/
      for (var b5 = 0; b5 < 64; b5++) {
        var ang5 = (b5 / 64) * TAU + rand(-0.04, 0.04);
        var spd5 = rand(240, 660);
        var sh5 = (b5 % 5 === 0) ? 'crown' : ((b5 % 3 === 0) ? 'diamond' : ((b5 % 4 === 0) ? 'bolt' : 'star5'));
        var opaque5 = (sh5 === 'crown' || sh5 === 'diamond');
        spawnParticle({
          shape: sh5,
          x: rw.cx + Math.cos(ang5) * 40,
          y: rw.cy + Math.sin(ang5) * 30,
          vx: Math.cos(ang5) * spd5,
          vy: Math.sin(ang5) * spd5 - 90,
          gravity: 420,
          size: sh5 === 'crown' ? rand(12, 16) : rand(9.5, 14.5),
          color: sh5 === 'crown' ? '#ffd700' : pick(PALETTES.rainbow),
          decay: rand(0.45, 0.8),
          additive: !opaque5
        });
      }

      /*Twin high-arc glamour fountains raining diamonds, golden crowns & stars across whole screen*/
      state.fountains.push(
        {
          x: state.vw * 0.07,
          y: state.vh * 0.94,
          baseAngle: -1.10,
          spread: 0.30,
          minSpeed: 640,
          maxSpeed: 1040,
          rate: 64,
          accum: 14,
          remaining: 4.75,
          shapes: ['diamond', 'crown', 'star5', 'star4', 'diamond', 'crown', 'ribbon', 'bolt'],
          palette: PALETTES.rainbow
        },
        {
          x: state.vw * 0.93,
          y: state.vh * 0.94,
          baseAngle: -Math.PI + 1.10,
          spread: 0.30,
          minSpeed: 640,
          maxSpeed: 1040,
          rate: 64,
          accum: 14,
          remaining: 4.75,
          shapes: ['diamond', 'crown', 'star5', 'star4', 'diamond', 'crown', 'ribbon', 'bolt'],
          palette: PALETTES.rainbow
        }
      );

      /*Continuous twin mortar volleys: 22 multi-ring, golden willow & chrysanthemum shells over 4.85s*/
      var styles5 = ['willow', 'ring', 'chrysanthemum', 'willow', 'crackle', 'ring'];
      for (var f5 = 0; f5 < 22; f5++) {
        (function (idx) {
          scheduleWave(idx * 215 + 15, function () {
            var leftVolley = (idx % 2) === 0;
            var zoneX = leftVolley
              ? rand(state.vw * 0.10, state.vw * 0.44)
              : rand(state.vw * 0.56, state.vw * 0.90);
            /*Every 5th shell crowns the upper center sky above the marquee*/
            if (idx % 5 === 2) {
              zoneX = rand(state.vw * 0.38, state.vw * 0.62);
            }
            var zoneY = rand(state.vh * 0.11, state.vh * 0.36);
            var shellStyle = styles5[idx % styles5.length];

            launchFireworkShell({
              startX: leftVolley ? state.vw * 0.18 : state.vw * 0.82,
              startY: state.vh * 0.95,
              targetX: zoneX,
              targetY: zoneY,
              style: shellStyle,
              palette: shellStyle === 'willow' ? PALETTES.willow : PALETTES.rainbow,
              intensity: 1.18,
              flightDuration: 0.26,
              onPop: onPop
            });
          });
        })(f5);
      }

      /*Grand Finale Synchronized 3-Shell Golden Willow Crown Volley at 4.75s*/
      scheduleWave(4750, function () {
        var finaleX = [0.24, 0.50, 0.76];
        for (var g = 0; g < 3; g++) {
          launchFireworkShell({
            targetX: state.vw * finaleX[g],
            targetY: state.vh * (g === 1 ? 0.15 : 0.20),
            style: 'willow',
            palette: PALETTES.willow,
            intensity: 1.25,
            flightDuration: 0.24,
            onPop: onPop
          });
        }
      });

      scheduleWave(5350, function () {
        if (state.winTier === 5) state.godRayTarget = 0;
      });
      scheduleWave(5550, function () {
        if (state.winTier === 5) {
          state.winTier = 0;
          updateMarqueeBulbs(state.elapsed);
        }
      });
    },

    clearCelebration: function () {
      clearScheduledWaves();
      state.fountains.length = 0;
      state.rockets.length = 0;

      state.winTier = 0;
      state.nearMissActive = false;
      state.nearMissAlpha = 0;
      state.godRayTarget = 0;
      state.godRayIntensity = 0;
      state.laserMode = 0;
      state.laserTimer = 0;
      state.flashAlpha = 0;
      state.cabinetPulseAlpha = 0;
      state.shakeTimer = 0;
      state.shakeAmp = 0;

      if (state.stageEl) {
        state.stageEl.style.translate = '';
        state.shakeWasApplied = false;
      }

      /*Let existing airborne particles fade out gracefully instead of abrupt pop*/
      for (var i = 0; i < state.particles.length; i++) {
        state.particles[i].crackle = false;
        state.particles[i].decay = Math.max(state.particles[i].decay * 2.4, 2.2);
      }

      updateMarqueeBulbs(state.elapsed);
    },

    /*Read-only diagnostics for automated browser & test harnesses*/
    getParticleCount: function () {
      return state.particles.length + state.rockets.length + state.shockwaves.length;
    },

    getState: function () {
      return {
        initialized: state.initialized,
        feverMode: state.feverMode,
        isSpinning: state.isSpinning,
        nearMissActive: state.nearMissActive,
        winTier: state.winTier,
        bulbCount: state.bulbs.length,
        particleCount: state.particles.length
      };
    }
  };

  root.BanditVFX = BanditVFX;
  if (typeof window !== 'undefined') {
    window.BanditVFX = BanditVFX;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BanditVFX;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
