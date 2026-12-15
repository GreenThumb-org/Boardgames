(function () {
  'use strict';

  /* ==========================================================================
   * 1. Curated German Color Dataset (60 distinct shades across tricky families)
   *    Calibrated sRGB hex values + perceptual hints revealed after each guess
   * ========================================================================== */
  const COLORS = [
    // Violett / Lila / Purpur
    { name: 'Lila', hex: '#8E44AD', family: 'purple', tier: 1, hint: 'Ausgewogenes Mittel-Violett mit warmem, rötlichem Unterton.' },
    { name: 'Violett', hex: '#5B2C98', family: 'purple', tier: 1, hint: 'Kühleres, deutlich blau-dominiertes Spektralviolett.' },
    { name: 'Flieder', hex: '#C39BD3', family: 'purple', tier: 1, hint: 'Helles, pastelliges Lila mit hohem Weißanteil.' },
    { name: 'Lavendel', hex: '#9B8FD9', family: 'purple', tier: 1, hint: 'Kühles, bläuliches Pastellviolett – weniger rosa als Flieder.' },
    { name: 'Purpur', hex: '#9B1B5A', family: 'purple', tier: 1, hint: 'Sattes, tiefes Rotviolett – klar röter als klassisches Lila.' },
    { name: 'Magenta', hex: '#D81B8A', family: 'purple', tier: 1, hint: 'Leuchtendes, hochgesättigtes Pink-Violett.' },
    { name: 'Aubergine', hex: '#4A193C', family: 'purple', tier: 1, hint: 'Sehr dunkles, bräunlich-rotes Schwarzviolett.' },
    { name: 'Pflaume', hex: '#703169', family: 'purple', tier: 2, hint: 'Gedämpftes, mittleres Rotviolett – heller als Aubergine.' },
    { name: 'Mauve', hex: '#A57C9A', family: 'purple', tier: 2, hint: 'Vergrautes, staubiges Alt-Violett mit geringer Sättigung.' },
    { name: 'Amethyst', hex: '#8854C0', family: 'purple', tier: 2, hint: 'Klares, leicht kühles Edelstein-Violett.' },
    { name: 'Indigo', hex: '#342E8C', family: 'purple', tier: 1, hint: 'Tiefes Blauviolett an der Grenze zwischen Blau und Violett.' },

    // Rot / Rosa / Koralle
    { name: 'Karminrot', hex: '#A81038', family: 'red', tier: 1, hint: 'Tiefes, leicht bläulich-kühles Rot.' },
    { name: 'Scharlachrot', hex: '#E0281E', family: 'red', tier: 1, hint: 'Leuchtendes, warmes Rot mit leichtem Orangestich.' },
    { name: 'Zinnober', hex: '#E34224', family: 'red', tier: 2, hint: 'Kräftiges Orangerot – deutlich wärmer als Karmin.' },
    { name: 'Bordeaux', hex: '#6D1426', family: 'red', tier: 1, hint: 'Dunkles, edles Weinrot mit braun-violetter Tiefe.' },
    { name: 'Weinrot', hex: '#821D35', family: 'red', tier: 1, hint: 'Sattes, dunkles Rot – etwas heller und fruchtiger als Bordeaux.' },
    { name: 'Himbeere', hex: '#C7245B', family: 'red', tier: 1, hint: 'Kräftiges, pinkstichiges Beerenrot.' },
    { name: 'Fuchsia', hex: '#E6229B', family: 'red', tier: 1, hint: 'Extrem grelles, neonartiges Pink-Magenta.' },
    { name: 'Altrosa', hex: '#C68A96', family: 'red', tier: 1, hint: 'Gedämpftes, leicht vergrautes Rosé.' },
    { name: 'Koralle', hex: '#EE6B5B', family: 'red', tier: 1, hint: 'Lebendige Mischung aus warmem Rosa und Orange.' },
    { name: 'Lachs', hex: '#F2937E', family: 'red', tier: 1, hint: 'Helleres, weicheres Orange-Rosa als Koralle.' },
    { name: 'Terrakotta', hex: '#C45C3E', family: 'red', tier: 1, hint: 'Erdiges, gebranntes Ton-Orangerot.' },
    { name: 'Rostrot', hex: '#9E3E22', family: 'red', tier: 2, hint: 'Dunkles, braunstichiges Eisenoxid-Rot.' },

    // Blau / Petrol / Türkis
    { name: 'Kobaltblau', hex: '#1B4FBD', family: 'blue', tier: 1, hint: 'Klares, intensives Mittelblau ohne Grünstich.' },
    { name: 'Ultramarin', hex: '#2434A6', family: 'blue', tier: 2, hint: 'Tiefes, leicht violettstichiges Pigmentblau.' },
    { name: 'Preußischblau', hex: '#103552', family: 'blue', tier: 2, hint: 'Sehr dunkles, kühles Blau mit minimalem Grünstich.' },
    { name: 'Nachtblau', hex: '#162146', family: 'blue', tier: 1, hint: 'Fast schwarzes, tiefes Dunkelblau.' },
    { name: 'Schieferblau', hex: '#556B8A', family: 'blue', tier: 2, hint: 'Stark vergrautes, ruhiges Graublau.' },
    { name: 'Kornblumenblau', hex: '#5C8AE6', family: 'blue', tier: 2, hint: 'Freundliches, mittelhelles Blau mit minimalem Violett-Hauch.' },
    { name: 'Himmelblau', hex: '#63B8E8', family: 'blue', tier: 1, hint: 'Helles, klares Taghimmel-Blau.' },
    { name: 'Eisblau', hex: '#AED8EC', family: 'blue', tier: 1, hint: 'Sehr blasses, kühles Frostblau.' },
    { name: 'Cyan', hex: '#00B8D9', family: 'blue', tier: 1, hint: 'Reines, leuchtendes Blaugrün aus dem CMYK-Druck.' },
    { name: 'Türkis', hex: '#28BDB2', family: 'blue', tier: 1, hint: 'Ausgewogenes, frisches Blaugrün – grüner als Cyan.' },
    { name: 'Aquamarin', hex: '#6ED6C4', family: 'blue', tier: 2, hint: 'Helles, pastellig-klares Meerwasser-Grünblau.' },
    { name: 'Petrol', hex: '#155D66', family: 'blue', tier: 1, hint: 'Tiefes, gedecktes Dunkel-Blaugrün.' },

    // Grün / Oliv / Gelbgrün
    { name: 'Smaragd', hex: '#14965C', family: 'green', tier: 1, hint: 'Kräftiges, klares Juwelengrün mit leichtem Blaustich.' },
    { name: 'Jade', hex: '#3CA37A', family: 'green', tier: 2, hint: 'Weicheres, leicht milchiges Blaugrün – matter als Smaragd.' },
    { name: 'Tannengrün', hex: '#1B4B36', family: 'green', tier: 1, hint: 'Sehr dunkles, kühles Nadelwald-Grün.' },
    { name: 'Waldgrün', hex: '#2D6A35', family: 'green', tier: 1, hint: 'Sattes, mittleres Naturgrün – wärmer als Tannengrün.' },
    { name: 'Salbei', hex: '#8CA38A', family: 'green', tier: 1, hint: 'Stark vergrautes, sanftes Silbergrün.' },
    { name: 'Minze', hex: '#88DDB5', family: 'green', tier: 1, hint: 'Helles, frisches Pastellgrün mit kühlem Ton.' },
    { name: 'Pistazie', hex: '#A5C96B', family: 'green', tier: 1, hint: 'Warmes, gelbliches Hellgrün.' },
    { name: 'Limette', hex: '#8FD62B', family: 'green', tier: 1, hint: 'Knalliges, spritziges Zitrus-Gelbgrün.' },
    { name: 'Chartreuse', hex: '#C6DC26', family: 'green', tier: 2, hint: 'Exakte Mitte zwischen Neongelb und Hellgrün.' },
    { name: 'Olivgrün', hex: '#6E742E', family: 'green', tier: 1, hint: 'Gedämpftes, dunkles Gelbgrün mit Braunstich.' },
    { name: 'Moosgrün', hex: '#4B6B32', family: 'green', tier: 2, hint: 'Erdiges, grüneres Naturgrün als Oliv.' },

    // Gelb / Orange / Gold
    { name: 'Zitronengelb', hex: '#F2E527', family: 'yellow', tier: 1, hint: 'Kühles, sehr helles Gelb ohne Orangestich.' },
    { name: 'Safran', hex: '#E8A81E', family: 'yellow', tier: 2, hint: 'Intensives, warmes Gewürz-Goldgelb.' },
    { name: 'Senfgelb', hex: '#C89E28', family: 'yellow', tier: 1, hint: 'Gedämpftes, leicht grünlich-bräunliches Gelb.' },
    { name: 'Ocker', hex: '#C4842E', family: 'yellow', tier: 1, hint: 'Erdiges Gelbbraun – bräunlicher als Senfgelb.' },
    { name: 'Bernstein', hex: '#D97B16', family: 'yellow', tier: 1, hint: 'Warmes, tiefes Honig-Gelborange.' },
    { name: 'Mandarine', hex: '#EE7B1C', family: 'yellow', tier: 1, hint: 'Kräftiges, fruchtiges Mittel-Orange.' },
    { name: 'Apricot', hex: '#F4A978', family: 'yellow', tier: 2, hint: 'Warmes, pastelliges Hellorange.' },
    { name: 'Pfirsich', hex: '#F6C29F', family: 'yellow', tier: 2, hint: 'Noch helleres, zartes Rosa-Orange.' },

    // Braun / Neutral / Metallisch
    { name: 'Kupfer', hex: '#B8663C', family: 'brown', tier: 1, hint: 'Rötliches, warmes Metall-Braunorange.' },
    { name: 'Bronze', hex: '#946F38', family: 'brown', tier: 2, hint: 'Gedämpftes, gelblich-olives Metallbraun.' },
    { name: 'Kastanie', hex: '#7A3B28', family: 'brown', tier: 1, hint: 'Warmes, mittel-dunkles Rotbraun.' },
    { name: 'Mahagoni', hex: '#5A211C', family: 'brown', tier: 2, hint: 'Sehr dunkles, tiefes Edelholz-Rotbraun.' },
    { name: 'Kaki', hex: '#9E9468', family: 'brown', tier: 2, hint: 'Grünlich-beiges Tarn-Sandbraun.' },
    { name: 'Sand', hex: '#D4C29A', family: 'brown', tier: 1, hint: 'Warmes, helles Gelb-Beige.' },
    { name: 'Beige', hex: '#DFD2B8', family: 'brown', tier: 1, hint: 'Sehr helles, neutrales Hellbraun.' },
    { name: 'Elfenbein', hex: '#F3ECD8', family: 'brown', tier: 1, hint: 'Fast weißes, leicht warmes Cremegelb.' },
    { name: 'Taupe', hex: '#85776E', family: 'brown', tier: 2, hint: 'Mischung aus Grau und Braun (Maulwurfsfarbe).' },
    { name: 'Anthrazit', hex: '#34383D', family: 'brown', tier: 1, hint: 'Sehr dunkles, leicht kühles Kohlegrau.' }
  ];

  /* ==========================================================================
   * 2. Perceptual Color Math (sRGB -> CIE Lab & Delta-E76 + Contrast)
   * ========================================================================== */
  function hexToRgb(hex) {
    const clean = hex.replace('#', '');
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function rgbToLab({ r, g, b }) {
    let sr = r / 255;
    let sg = g / 255;
    let sb = b / 255;
    sr = sr > 0.04045 ? Math.pow((sr + 0.055) / 1.055, 2.4) : sr / 12.92;
    sg = sg > 0.04045 ? Math.pow((sg + 0.055) / 1.055, 2.4) : sg / 12.92;
    sb = sb > 0.04045 ? Math.pow((sb + 0.055) / 1.055, 2.4) : sb / 12.92;

    const x = (sr * 0.4124564 + sg * 0.3575761 + sb * 0.1804375) / 0.95047;
    const y = (sr * 0.2126729 + sg * 0.7151522 + sb * 0.0721750) / 1.00000;
    const z = (sr * 0.0193339 + sg * 0.1191920 + sb * 0.9503041) / 1.08883;

    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f(x);
    const fy = f(y);
    const fz = f(z);

    return {
      L: 116 * fy - 16,
      a: 500 * (fx - fy),
      b: 200 * (fy - fz)
    };
  }

  function deltaE(lab1, lab2) {
    const dL = lab1.L - lab2.L;
    const da = lab1.a - lab2.a;
    const db = lab1.b - lab2.b;
    return Math.sqrt(dL * dL + da * da + db * db);
  }

  function isLightColor(hex) {
    const { r, g, b } = hexToRgb(hex);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    return lum > 0.62;
  }

  // Precompute Lab coordinates for fast perceptual neighbor queries
  const PALETTE = COLORS.map((c) => ({
    ...c,
    lab: rgbToLab(hexToRgb(c.hex))
  }));

  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  /**
   * Pick 3 perceptually close decoy colors for the target.
   * Ensures every question is genuinely tricky yet fair (no two indistinguishable tiles).
   */
  function pickDecoys(target, minDist, maxDist) {
    const candidates = PALETTE
      .filter((c) => c.name !== target.name)
      .map((c) => ({ color: c, dist: deltaE(target.lab, c.lab) }))
      .sort((a, b) => a.dist - b.dist);

    // Primary pool: inside desired perceptual band
    let pool = candidates.filter((x) => x.dist >= minDist && x.dist <= maxDist);
    // Fallback if color sits at an edge of the gamut: take closest 8 above minDist
    if (pool.length < 5) {
      pool = candidates.filter((x) => x.dist >= Math.max(7, minDist - 2)).slice(0, 9);
    }

    // Prefer same-family neighbors slightly for extra trickiness
    const weighted = shuffle(pool).sort((a, b) => {
      const aSame = a.color.family === target.family ? 0 : 1;
      const bSame = b.color.family === target.family ? 0 : 1;
      if (aSame !== bSame) return aSame - bSame;
      return a.dist - b.dist;
    });

    const chosen = [];
    for (const item of weighted) {
      if (chosen.length === 3) break;
      const tooCloseToExisting = chosen.some((c) => deltaE(c.lab, item.color.lab) < 8.5);
      if (!tooCloseToExisting) chosen.push(item.color);
    }

    // Safety fallback if pairwise filter was too strict
    for (const item of candidates) {
      if (chosen.length === 3) break;
      if (!chosen.includes(item.color)) chosen.push(item.color);
    }

    return chosen;
  }

  /* ==========================================================================
   * 3. Subtle Web Audio Feedback
   * ========================================================================== */
  let audioCtx = null;
  let muted = false;

  try {
    muted = localStorage.getItem('gt_colorquiz_muted') === '1';
  } catch (_) {}

  function playTone(type) {
    if (muted) return;
    try {
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return;
        audioCtx = new Ctx();
      }
      if (audioCtx.state === 'suspended') audioCtx.resume();

      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'correct') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.09);
        gain.gain.setValueAtTime(0.11, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.23);
      } else {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.exponentialRampToValueAtTime(145, now + 0.16);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.23);
      }
    } catch (_) {}
  }

  /* ==========================================================================
   * 4. Game State & Modes
   * ========================================================================== */
  const MODES = {
    hard: {
      label: 'Schwer',
      rounds: 12,
      timed: false,
      timeLimitMs: 0,
      lives: 0,
      minDist: 10,
      maxDist: 38
    },
    extreme: {
      label: 'Extrem',
      rounds: 12,
      timed: true,
      timeLimitMs: 8000,
      lives: 0,
      minDist: 7,
      maxDist: 26
    },
    endless: {
      label: 'Endlos',
      rounds: Infinity,
      timed: false,
      timeLimitMs: 0,
      lives: 3,
      minDist: 12,
      maxDist: 42
    }
  };

  const BEST_KEY = 'gt_colorquiz_best_v1';

  function loadBests() {
    try {
      return JSON.parse(localStorage.getItem(BEST_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function saveBest(mode, score) {
    const bests = loadBests();
    const prev = Number(bests[mode] || 0);
    if (score > prev) {
      bests[mode] = score;
      try { localStorage.setItem(BEST_KEY, JSON.stringify(bests)); } catch (_) {}
      return { best: score, isNew: true };
    }
    return { best: prev, isNew: false };
  }

  let selectedMode = 'hard';
  let state = null;
  let timerRaf = 0;

  /* ==========================================================================
   * 5. DOM References
   * ========================================================================== */
  const viewStart = document.getElementById('view-start');
  const viewGame = document.getElementById('view-game');
  const viewResult = document.getElementById('view-result');

  const btnMute = document.getElementById('btn-mute');
  const modeCards = Array.from(document.querySelectorAll('#mode-grid .mode-card'));
  const startBestScore = document.getElementById('start-best-score');
  const btnStart = document.getElementById('btn-start');

  const btnQuit = document.getElementById('btn-quit');
  const hudMode = document.getElementById('hud-mode');
  const hudProgressWrap = document.getElementById('hud-progress-wrap');
  const hudProgress = document.getElementById('hud-progress');
  const hudLivesWrap = document.getElementById('hud-lives-wrap');
  const hudLives = document.getElementById('hud-lives');
  const hudStreak = document.getElementById('hud-streak');
  const hudScore = document.getElementById('hud-score');
  const timerTrack = document.getElementById('timer-track');
  const timerFill = document.getElementById('timer-fill');
  const targetNameEl = document.getElementById('target-name');
  const swatchGrid = document.getElementById('swatch-grid');
  const feedbackBar = document.getElementById('feedback-bar');
  const feedbackTitle = document.getElementById('feedback-title');
  const feedbackDetail = document.getElementById('feedback-detail');
  const btnNext = document.getElementById('btn-next');

  const resultBadge = document.getElementById('result-badge');
  const resultRecordPill = document.getElementById('result-record-pill');
  const resultHeading = document.getElementById('result-heading');
  const resultSub = document.getElementById('result-sub');
  const resScore = document.getElementById('res-score');
  const resAccuracy = document.getElementById('res-accuracy');
  const resStreak = document.getElementById('res-streak');
  const resBest = document.getElementById('res-best');
  const mistakesSection = document.getElementById('mistakes-section');
  const mistakesList = document.getElementById('mistakes-list');
  const perfectBanner = document.getElementById('perfect-banner');
  const btnReplay = document.getElementById('btn-replay');
  const btnChangeMode = document.getElementById('btn-change-mode');

  /* ==========================================================================
   * 6. UI Helpers
   * ========================================================================== */
  function updateMuteIcon() {
    const icon = btnMute.querySelector('i');
    icon.className = muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
    btnMute.title = muted ? 'Ton einschalten' : 'Ton ausschalten';
  }

  function showView(view) {
    viewStart.classList.toggle('hidden', view !== 'start');
    viewGame.classList.toggle('hidden', view !== 'game');
    viewResult.classList.toggle('hidden', view !== 'result');
  }

  function refreshStartBest() {
    const bests = loadBests();
    startBestScore.textContent = String(bests[selectedMode] || 0);
  }

  function renderLives() {
    if (!state) return;
    const maxLives = MODES[state.mode].lives;
    let html = '';
    for (let i = 0; i < maxLives; i++) {
      const lost = i >= state.lives ? ' lost' : '';
      html += `<i class="fa-solid fa-heart${lost}" aria-hidden="true"></i>`;
    }
    hudLives.innerHTML = html;
  }

  function stopTimer() {
    if (timerRaf) {
      cancelAnimationFrame(timerRaf);
      timerRaf = 0;
    }
  }

  /* ==========================================================================
   * 7. Core Quiz Flow
   * ========================================================================== */
  function buildQuestionPool(mode) {
    if (mode === 'extreme') {
      // Prioritize tier 2 nuances mixed with tricky tier 1 colors
      const t2 = shuffle(PALETTE.filter((c) => c.tier === 2));
      const t1 = shuffle(PALETTE.filter((c) => c.tier === 1));
      return shuffle([...t2.slice(0, 8), ...t1.slice(0, 4)]);
    }
    return shuffle(PALETTE);
  }

  function startQuiz(mode) {
    stopTimer();
    const cfg = MODES[mode];
    state = {
      mode,
      cfg,
      pool: buildQuestionPool(mode),
      poolIndex: 0,
      round: 0,
      score: 0,
      correctCount: 0,
      streak: 0,
      bestStreak: 0,
      lives: cfg.lives,
      answered: false,
      currentQuestion: null,
      questionStartTs: 0,
      mistakes: []
    };

    hudMode.textContent = cfg.label;
    hudLivesWrap.classList.toggle('hidden', mode !== 'endless');
    timerTrack.classList.toggle('hidden', !cfg.timed);
    showView('game');
    nextQuestion();
  }

  function getNextTarget() {
    if (state.poolIndex >= state.pool.length) {
      state.pool = shuffle(PALETTE);
      state.poolIndex = 0;
    }
    return state.pool[state.poolIndex++];
  }

  function nextQuestion() {
    stopTimer();
    if (!state) return;

    const { cfg } = state;
    if (state.round >= cfg.rounds || (state.mode === 'endless' && state.lives <= 0)) {
      finishQuiz();
      return;
    }

    state.round += 1;
    state.answered = false;

    const target = getNextTarget();

    // In Endlos mode, tighten perceptual distance as round number rises
    let minD = cfg.minDist;
    let maxD = cfg.maxDist;
    if (state.mode === 'endless') {
      const tighten = Math.min(18, (state.round - 1) * 1.4);
      minD = Math.max(6.5, cfg.minDist - tighten * 0.3);
      maxD = Math.max(22, cfg.maxDist - tighten);
    }

    const decoys = pickDecoys(target, minD, maxD);
    const options = shuffle([target, ...decoys]);

    state.currentQuestion = { target, options };
    state.questionStartTs = performance.now();

    // Update HUD
    hudProgress.textContent = state.mode === 'endless'
      ? String(state.round)
      : `${state.round} / ${cfg.rounds}`;
    hudStreak.textContent = String(state.streak);
    hudScore.textContent = String(state.score);
    if (state.mode === 'endless') renderLives();

    targetNameEl.textContent = target.name;
    feedbackBar.classList.add('hidden');
    feedbackBar.classList.remove('correct', 'wrong');

    // Render 4 swatches
    swatchGrid.replaceChildren();
    options.forEach((opt, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn' + (isLightColor(opt.hex) ? ' light-ink' : '');
      btn.style.backgroundColor = opt.hex;
      btn.dataset.index = String(idx);
      btn.setAttribute('aria-label', `Farboption ${idx + 1}`);

      btn.innerHTML = `
        <div class="swatch-top">
          <span class="swatch-key">${idx + 1}</span>
          <span class="swatch-status-icon" aria-hidden="true"></span>
        </div>
        <div class="swatch-reveal">
          <span class="swatch-reveal-name">${opt.name}</span>
          <span class="swatch-reveal-hex">${opt.hex}</span>
        </div>
      `;

      btn.addEventListener('click', () => handleChoice(idx));
      swatchGrid.appendChild(btn);
    });

    if (cfg.timed) {
      startCountdown(cfg.timeLimitMs);
    }
  }

  function startCountdown(limitMs) {
    timerFill.classList.remove('danger');
    timerFill.style.width = '100%';
    const startTs = performance.now();

    const tick = (now) => {
      if (!state || state.answered) return;
      const elapsed = now - startTs;
      const pct = Math.max(0, 1 - elapsed / limitMs);
      timerFill.style.width = (pct * 100).toFixed(2) + '%';
      timerFill.classList.toggle('danger', pct < 0.3);
      if (pct <= 0) {
        handleChoice(-1); // Timeout
        return;
      }
      timerRaf = requestAnimationFrame(tick);
    };
    timerRaf = requestAnimationFrame(tick);
  }

  function handleChoice(chosenIdx) {
    if (!state || state.answered) return;
    state.answered = true;
    stopTimer();

    const { target, options } = state.currentQuestion;
    const chosen = chosenIdx >= 0 ? options[chosenIdx] : null;
    const isCorrect = chosen !== null && chosen.name === target.name;
    const elapsedMs = performance.now() - state.questionStartTs;

    const buttons = Array.from(swatchGrid.querySelectorAll('.swatch-btn'));
    buttons.forEach((btn, idx) => {
      const opt = options[idx];
      btn.disabled = true;
      btn.classList.add('revealed');

      const iconEl = btn.querySelector('.swatch-status-icon');
      if (opt.name === target.name) {
        btn.classList.add('is-correct');
        iconEl.innerHTML = '<i class="fa-solid fa-check"></i>';
      } else if (idx === chosenIdx) {
        btn.classList.add('is-wrong');
        iconEl.innerHTML = '<i class="fa-solid fa-xmark"></i>';
      } else {
        btn.classList.add('is-dimmed');
      }
    });

    if (isCorrect) {
      state.correctCount += 1;
      state.streak += 1;
      if (state.streak > state.bestStreak) state.bestStreak = state.streak;

      const base = state.mode === 'extreme' ? 150 : 100;
      const speedBonus = Math.max(0, Math.round((1 - Math.min(elapsedMs, 8000) / 8000) * 50));
      const streakBonus = Math.min(100, (state.streak - 1) * 15);
      const gained = base + speedBonus + streakBonus;
      state.score += gained;

      playTone('correct');
      feedbackBar.className = 'feedback-bar correct';
      feedbackTitle.textContent = `Richtig! +${gained} Punkte`;
      feedbackDetail.textContent = `${target.name} (${target.hex}): ${target.hint}`;
    } else {
      state.streak = 0;
      if (state.mode === 'endless') {
        state.lives = Math.max(0, state.lives - 1);
        renderLives();
      }
      state.mistakes.push({
        target,
        chosen
      });

      playTone('wrong');
      feedbackBar.className = 'feedback-bar wrong';
      if (chosen === null) {
        feedbackTitle.textContent = `Zeit abgelaufen! Gesucht war ${target.name}.`;
      } else {
        feedbackTitle.textContent = `Knapp daneben – das war ${chosen.name}!`;
      }
      feedbackDetail.textContent = `${target.name} (${target.hex}): ${target.hint}`;
    }

    hudStreak.textContent = String(state.streak);
    hudScore.textContent = String(state.score);

    const isLast =
      state.round >= state.cfg.rounds ||
      (state.mode === 'endless' && state.lives <= 0);

    btnNext.innerHTML = isLast
      ? 'Ergebnis ansehen <i class="fa-solid fa-flag-checkered" aria-hidden="true"></i>'
      : 'Nächste Farbe <i class="fa-solid fa-arrow-right" aria-hidden="true"></i>';

    feedbackBar.classList.remove('hidden');
  }

  function getRankTitle(accuracy) {
    if (accuracy >= 95) return 'Farb-Großmeister';
    if (accuracy >= 80) return 'Adlerauge';
    if (accuracy >= 60) return 'Farbkenner';
    if (accuracy >= 40) return 'Gutes Gespür';
    return 'Farb-Entdecker';
  }

  function finishQuiz() {
    stopTimer();
    const total = state.round;
    const accuracy = total > 0 ? Math.round((state.correctCount / total) * 100) : 0;
    const { best, isNew } = saveBest(state.mode, state.score);

    resultBadge.textContent = getRankTitle(accuracy);
    resultRecordPill.classList.toggle('hidden', !isNew || state.score === 0);
    resultHeading.textContent = `${state.correctCount} von ${total} richtig`;
    resultSub.textContent = `Modus: ${state.cfg.label} · ${accuracy}% Trefferquote`;

    resScore.textContent = String(state.score);
    resAccuracy.textContent = accuracy + '%';
    resStreak.textContent = String(state.bestStreak);
    resBest.textContent = String(best);

    mistakesList.replaceChildren();
    if (state.mistakes.length === 0) {
      mistakesSection.classList.add('hidden');
      perfectBanner.classList.remove('hidden');
    } else {
      perfectBanner.classList.add('hidden');
      mistakesSection.classList.remove('hidden');
      for (const m of state.mistakes) {
        const row = document.createElement('div');
        row.className = 'mistake-row';
        const chosenHtml = m.chosen
          ? `
            <div class="mistake-col">
              <span class="mistake-swatch" style="background:${m.chosen.hex}"></span>
              <div class="mistake-meta">
                <span class="mistake-tag wrong">Gewählt</span>
                <span class="mistake-name">${m.chosen.name} (${m.chosen.hex})</span>
              </div>
            </div>`
          : `
            <div class="mistake-col">
              <span class="mistake-swatch" style="background:#272a30"></span>
              <div class="mistake-meta">
                <span class="mistake-tag wrong">Zeit abgelaufen</span>
                <span class="mistake-name">Keine Auswahl</span>
              </div>
            </div>`;

        row.innerHTML = `
          <div class="mistake-col">
            <span class="mistake-swatch" style="background:${m.target.hex}"></span>
            <div class="mistake-meta">
              <span class="mistake-tag right">Gesucht</span>
              <span class="mistake-name">${m.target.name} (${m.target.hex})</span>
            </div>
          </div>
          ${chosenHtml}
        `;
        mistakesList.appendChild(row);
      }
    }

    refreshStartBest();
    showView('result');
  }

  /* ==========================================================================
   * 8. Event Listeners
   * ========================================================================== */
  btnMute.addEventListener('click', () => {
    muted = !muted;
    try { localStorage.setItem('gt_colorquiz_muted', muted ? '1' : '0'); } catch (_) {}
    updateMuteIcon();
  });

  modeCards.forEach((card) => {
    card.addEventListener('click', () => {
      selectedMode = card.dataset.mode || 'hard';
      modeCards.forEach((c) => {
        const active = c === card;
        c.classList.toggle('active', active);
        c.setAttribute('aria-checked', String(active));
      });
      refreshStartBest();
    });
  });

  btnStart.addEventListener('click', () => startQuiz(selectedMode));
  btnNext.addEventListener('click', () => nextQuestion());
  btnReplay.addEventListener('click', () => startQuiz(selectedMode));

  btnQuit.addEventListener('click', () => {
    stopTimer();
    state = null;
    refreshStartBest();
    showView('start');
  });

  btnChangeMode.addEventListener('click', () => {
    state = null;
    refreshStartBest();
    showView('start');
  });

  document.addEventListener('keydown', (e) => {
    if (viewGame.classList.contains('hidden') || !state) return;
    if (!state.answered && ['1', '2', '3', '4'].includes(e.key)) {
      e.preventDefault();
      handleChoice(Number(e.key) - 1);
    } else if (state.answered && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      nextQuestion();
    }
  });

  // Init
  updateMuteIcon();
  refreshStartBest();
})();
