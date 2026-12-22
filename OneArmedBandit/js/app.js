(function () {
  'use strict';

  const STATES = Object.freeze({
    IDLE: 'IDLE',
    PULLING: 'PULLING',
    SPINNING: 'SPINNING',
    CELEBRATING: 'CELEBRATING'
  });

  const STORAGE_KEY_TROPHIES = 'gt_bandit_trophies_v1';
  const FEVER_MAX_CHARGE = 100;
  const FEVER_BONUS_SPINS = 3;
  const CELEBRATE_HOLD_MS = [0, 1500, 2200, 3000, 3800, 5200];

  const TIER_BADGES = {
    1: 'TIER 1 · SWEET SPARK',
    2: 'TIER 2 · NEON COMBO',
    3: 'TIER 3 · SUPER FLASH',
    4: 'TIER 4 · MEGA SPECTACLE',
    5: 'TIER 5 · GRAND JACKPOT'
  };

  let initialized = false;
  let state = STATES.IDLE;
  let isTurbo = false;
  let drawerOpen = false;
  let fallbackMuted = false;

  let feverCharge = 0;
  let feverSpinsLeft = 0;
  let isFeverActive = false;

  let totalSpins = 0;
  let currentStreak = 0;
  let bestTier = 0;
  let trophies = Object.create(null);

  let queuedForcedTier = null;
  let queuedForcedNearMiss = false;
  let pendingSpinAfterCurrent = false;

  let currentSpinId = 0;
  let celebrationTimer = null;
  let leverAnimFrame = null;
  let reelsController = null;

  const els = Object.create(null);

  function byId(id) {
    return document.getElementById(id);
  }

  function clamp(val, min, max) {
    return val < min ? min : val > max ? max : val;
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function unlockAudio() {
    if (window.BanditAudio && typeof window.BanditAudio.unlock === 'function') {
      try {
        window.BanditAudio.unlock();
      } catch (_) {
        /* headless-safe */
      }
    }
  }

  function safeAudio(method, ...args) {
    const api = window.BanditAudio;
    if (api && typeof api[method] === 'function') {
      try {
        return api[method](...args);
      } catch (_) {
        return undefined;
      }
    }
    return undefined;
  }

  function safeVfx(method, ...args) {
    const api = window.BanditVFX;
    if (api && typeof api[method] === 'function') {
      try {
        return api[method](...args);
      } catch (_) {
        return undefined;
      }
    }
    return undefined;
  }

  function loadTrophies() {
    const symbols = (window.BanditSymbols && Array.isArray(window.BanditSymbols.SYMBOLS))
      ? window.BanditSymbols.SYMBOLS
      : [];
    let parsed = null;
    try {
      const raw = window.localStorage ? window.localStorage.getItem(STORAGE_KEY_TROPHIES) : null;
      if (raw) {
        parsed = JSON.parse(raw);
      }
    } catch (_) {
      parsed = null;
    }

    trophies = Object.create(null);
    for (let i = 0; i < symbols.length; i += 1) {
      const sym = symbols[i];
      const val = parsed && Object.prototype.hasOwnProperty.call(parsed, sym.id)
        ? Number(parsed[sym.id])
        : 0;
      trophies[sym.id] = Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
    }
  }

  function saveTrophies() {
    try {
      if (window.localStorage) {
        window.localStorage.setItem(STORAGE_KEY_TROPHIES, JSON.stringify(trophies));
      }
    } catch (_) {
      /* storage blocked or private mode */
    }
  }

  function renderTrophyGrid(newlyHitIds) {
    if (!els.trophyGrid || !window.BanditSymbols) return;
    const symbols = Array.isArray(window.BanditSymbols.SYMBOLS) ? window.BanditSymbols.SYMBOLS : [];
    const hitSet = new Set(Array.isArray(newlyHitIds) ? newlyHitIds : []);

    let existingCards = els.trophyGrid.querySelectorAll('[data-trophy-id]');
    if (existingCards.length !== symbols.length) {
      const htmlParts = [];
      for (let i = 0; i < symbols.length; i += 1) {
        const sym = symbols[i];
        const count = trophies[sym.id] || 0;
        const unlocked = count > 0;
        const svg = typeof window.BanditSymbols.renderSymbolSVG === 'function'
          ? window.BanditSymbols.renderSymbolSVG(sym.id)
          : '';
        htmlParts.push(
          `<div class="trophy-slot${unlocked ? ' is-unlocked unlocked' : ''}" ` +
          `data-trophy-id="${escapeHtml(sym.id)}" ` +
          `data-count="${count}" ` +
          `style="--trophy-color:${escapeHtml(sym.color || '#ffd700')};--trophy-accent:${escapeHtml(sym.accent || '#ffffff')};" ` +
          `title="${escapeHtml(sym.name)} (${unlocked ? 'Freigeschaltet' : 'Noch nicht getroffen'})">` +
            `${svg}` +
            `<span class="trophy-name">${escapeHtml(sym.name)}</span>` +
            `<strong class="trophy-count trophy-badge" data-trophy-count="${escapeHtml(sym.id)}">&times;${count}</strong>` +
          `</div>`
        );
      }
      els.trophyGrid.innerHTML = htmlParts.join('');
      existingCards = els.trophyGrid.querySelectorAll('[data-trophy-id]');
    }

    for (let i = 0; i < existingCards.length; i += 1) {
      const card = existingCards[i];
      const symId = card.getAttribute('data-trophy-id');
      const count = trophies[symId] || 0;
      const unlocked = count > 0;
      const sym = typeof window.BanditSymbols.getSymbolById === 'function'
        ? window.BanditSymbols.getSymbolById(symId)
        : null;

      card.classList.toggle('is-unlocked', unlocked);
      card.classList.toggle('unlocked', unlocked);
      card.setAttribute('data-count', String(count));
      if (sym) {
        card.setAttribute('title', `${sym.name} (${unlocked ? `Treffer: ${count}` : 'Noch nicht getroffen'})`);
      }

      const badge = card.querySelector('[data-trophy-count]') || card.querySelector('.trophy-count');
      if (badge) {
        badge.textContent = `\u00d7${count}`;
      }

      if (hitSet.has(symId)) {
        card.classList.remove('is-hit', 'just-hit', 'pop');
        void card.offsetWidth;
        card.classList.add('is-hit', 'just-hit', 'pop');
      }
    }
  }

  function setMarquee(bannerText, subText) {
    if (els.marqueeBanner && bannerText != null) {
      els.marqueeBanner.textContent = bannerText;
    }
    if (els.marqueeSub && subText != null) {
      els.marqueeSub.textContent = subText;
    }
  }

  function updateStatsUI() {
    if (els.statSpins) {
      els.statSpins.textContent = String(totalSpins);
    }
    if (els.statStreak) {
      els.statStreak.textContent = String(currentStreak);
      els.statStreak.classList.toggle('is-hot', currentStreak >= 2);
    }
    if (els.statBestTier) {
      els.statBestTier.textContent = bestTier > 0 ? `TIER ${bestTier}` : '\u2014';
    }
  }

  function updateFeverUI() {
    if (!els.feverMeterFill || !els.feverStatusText) return;
    if (isFeverActive && feverSpinsLeft > 0) {
      const pct = Math.round((feverSpinsLeft / FEVER_BONUS_SPINS) * 100);
      els.feverMeterFill.style.width = `${clamp(pct, 10, 100)}%`;
      const spinWord = feverSpinsLeft === 1 ? 'SPIN' : 'SPINS';
      els.feverStatusText.textContent = `\u26a1 FEVER OVERDRIVE \u00b7 ${feverSpinsLeft} ${spinWord}!`;
    } else {
      const pct = clamp(Math.round(feverCharge), 0, FEVER_MAX_CHARGE);
      els.feverMeterFill.style.width = `${pct}%`;
      els.feverStatusText.textContent = `FEVER CHARGE ${pct}%`;
    }
  }

  function activateFeverOverdrive() {
    feverCharge = FEVER_MAX_CHARGE;
    feverSpinsLeft = FEVER_BONUS_SPINS;
    isFeverActive = true;

    if (els.cabinet) {
      els.cabinet.classList.add('is-fever');
    }
    if (els.feverPanel) {
      els.feverPanel.classList.add('is-fever', 'is-active');
    }

    safeVfx('setFeverMode', true);
    safeAudio('playFeverActivate');
    safeAudio('setFeverLoop', true);
    updateFeverUI();

    if (state === STATES.IDLE) {
      setMarquee('\u26a1 FEVER OVERDRIVE! \u26a1', '3 High-Voltage-Spins mit maximaler Symbol-Power bereit!');
    }
  }

  function deactivateFeverOverdrive() {
    feverCharge = 0;
    feverSpinsLeft = 0;
    isFeverActive = false;

    if (els.cabinet) {
      els.cabinet.classList.remove('is-fever');
    }
    if (els.feverPanel) {
      els.feverPanel.classList.remove('is-fever', 'is-active');
    }

    safeVfx('setFeverMode', false);
    safeAudio('setFeverLoop', false);
    updateFeverUI();
  }

  function clearWinTierClasses() {
    if (els.cabinet) {
      for (let t = 1; t <= 5; t += 1) {
        els.cabinet.classList.remove(`win-tier-${t}`);
      }
    }
    const pips = document.querySelectorAll('.payline-pip');
    for (let i = 0; i < pips.length; i += 1) {
      pips[i].classList.remove('is-active', 'active');
    }
  }

  function hideWinBanner() {
    if (!els.winBannerOverlay) return;
    els.winBannerOverlay.classList.remove('is-active', 'active');
    els.winBannerOverlay.setAttribute('aria-hidden', 'true');
  }

  function cancelCelebration(clearVisualHighlights) {
    if (celebrationTimer) {
      clearTimeout(celebrationTimer);
      celebrationTimer = null;
    }
    safeVfx('clearCelebration');
    safeAudio('stopFanfare');
    hideWinBanner();

    if (clearVisualHighlights) {
      clearWinTierClasses();
      if (reelsController && typeof reelsController.clearHighlights === 'function') {
        reelsController.clearHighlights();
      }
    }

    if (state === STATES.CELEBRATING) {
      state = STATES.IDLE;
    }
  }

  function setLeverPullProgress(progress) {
    const p = clamp(Number(progress) || 0, 0, 1);
    const formatted = p.toFixed(3);
    if (els.leverAssembly) {
      els.leverAssembly.style.setProperty('--lever-pull', formatted);
      els.leverAssembly.classList.toggle('is-pulled', p >= 0.45);
    }
    if (els.cabinet) {
      els.cabinet.style.setProperty('--lever-pull', formatted);
    }
  }

  function cancelLeverAnimation() {
    if (leverAnimFrame) {
      cancelAnimationFrame(leverAnimFrame);
      leverAnimFrame = null;
    }
  }

  function animateLeverValue(fromVal, toVal, durationMs, easingFn, onDone) {
    cancelLeverAnimation();
    const start = performance.now();
    const dur = Math.max(16, durationMs);

    function step(now) {
      const t = clamp((now - start) / dur, 0, 1);
      const eased = easingFn ? easingFn(t) : t;
      setLeverPullProgress(fromVal + (toVal - fromVal) * eased);
      if (t < 1) {
        leverAnimFrame = requestAnimationFrame(step);
      } else {
        leverAnimFrame = null;
        setLeverPullProgress(toVal);
        if (typeof onDone === 'function') onDone();
      }
    }

    leverAnimFrame = requestAnimationFrame(step);
  }

  function easeOutBackSubtle(t) {
    const c1 = 1.35;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
  }

  function easeInOutQuad(t) {
    return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
  }

  function getLeverSparkRect() {
    const target = els.leverKnob || els.leverArm || els.leverAssembly;
    if (target && typeof target.getBoundingClientRect === 'function') {
      return target.getBoundingClientRect();
    }
    return { left: window.innerWidth * 0.78, top: window.innerHeight * 0.42, width: 44, height: 44 };
  }

  function getReelRect(col) {
    const reelEl = byId(`reel-${col}`);
    if (reelEl && typeof reelEl.getBoundingClientRect === 'function') {
      return reelEl.getBoundingClientRect();
    }
    const container = els.reelsStage || els.reelWindow || els.cabinet;
    if (container && typeof container.getBoundingClientRect === 'function') {
      const r = container.getBoundingClientRect();
      const colW = r.width / 3;
      return {
        left: r.left + col * colW,
        right: r.left + (col + 1) * colW,
        top: r.top,
        bottom: r.bottom,
        width: colW,
        height: r.height,
        x: r.left + col * colW,
        y: r.top
      };
    }
    return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  }

  function runQuickLeverPullAndSpin() {
    unlockAudio();
    if (state === STATES.SPINNING || state === STATES.PULLING) return;
    if (state === STATES.CELEBRATING) {
      cancelCelebration(true);
    }

    state = STATES.PULLING;
    safeAudio('playLeverPull', 0.35);
    setTimeout(() => {
      if (state === STATES.PULLING) safeAudio('playLeverPull', 0.85);
    }, 70);

    animateLeverValue(0, 1, 150, easeInOutQuad, () => {
      safeAudio('playLeverRelease');
      safeVfx('triggerLeverSparks', getLeverSparkRect());
      animateLeverValue(1, 0, 190, (t) => clamp(easeOutBackSubtle(t), 0, 1));
      state = STATES.IDLE;
      executeSpin();
    });
  }

  function bindLeverControls() {
    const lever = els.leverAssembly;
    if (!lever) return;

    let pointerActive = false;
    let activePointerId = null;
    let startY = 0;
    let maxMovedPx = 0;
    let currentPull = 0;
    let lastRatchetStep = 0;
    let lastPointerUpTime = 0;

    lever.addEventListener('pointerdown', (e) => {
      if (e.button != null && e.button !== 0) return;
      unlockAudio();

      if (state === STATES.SPINNING || state === STATES.PULLING) return;
      if (state === STATES.CELEBRATING) {
        cancelCelebration(true);
      }

      cancelLeverAnimation();
      pointerActive = true;
      activePointerId = e.pointerId;
      startY = e.clientY;
      maxMovedPx = 0;
      currentPull = 0;
      lastRatchetStep = 0;
      state = STATES.PULLING;
      lever.classList.add('is-dragging');

      try {
        lever.setPointerCapture(e.pointerId);
      } catch (_) {
        /* synthetic event safe */
      }
    });

    lever.addEventListener('pointermove', (e) => {
      if (!pointerActive || e.pointerId !== activePointerId) return;
      const dy = e.clientY - startY;
      maxMovedPx = Math.max(maxMovedPx, Math.abs(dy));

      const rect = lever.getBoundingClientRect();
      const dragSpan = clamp((rect.height || 160) * 0.72, 85, 180);
      currentPull = clamp(dy / dragSpan, 0, 1);
      setLeverPullProgress(currentPull);

      const stepIndex = Math.floor(currentPull * 6);
      if (stepIndex > lastRatchetStep) {
        lastRatchetStep = stepIndex;
        safeAudio('playLeverPull', currentPull);
      } else if (stepIndex < lastRatchetStep) {
        lastRatchetStep = stepIndex;
      }
    });

    function finishPointerInteraction(e, cancelled) {
      if (!pointerActive) return;
      if (e && activePointerId != null && e.pointerId != null && e.pointerId !== activePointerId) return;

      pointerActive = false;
      lever.classList.remove('is-dragging');
      try {
        if (e && e.pointerId != null) lever.releasePointerCapture(e.pointerId);
      } catch (_) {
        /* ignore */
      }
      activePointerId = null;
      lastPointerUpTime = performance.now();

      if (cancelled) {
        animateLeverValue(currentPull, 0, 160, easeInOutQuad);
        state = STATES.IDLE;
        return;
      }

      if (maxMovedPx < 8) {
        state = STATES.IDLE;
        runQuickLeverPullAndSpin();
        return;
      }

      if (currentPull >= 0.5) {
        safeAudio('playLeverRelease');
        safeVfx('triggerLeverSparks', getLeverSparkRect());
        animateLeverValue(currentPull, 0, 200, (t) => clamp(easeOutBackSubtle(t), 0, 1));
        state = STATES.IDLE;
        executeSpin();
      } else {
        safeAudio('playUiClick');
        animateLeverValue(currentPull, 0, 180, easeInOutQuad);
        state = STATES.IDLE;
      }
    }

    lever.addEventListener('pointerup', (e) => finishPointerInteraction(e, false));
    lever.addEventListener('pointercancel', (e) => finishPointerInteraction(e, true));

    lever.addEventListener('click', (e) => {
      if (performance.now() - lastPointerUpTime < 420) return;
      e.preventDefault();
      runQuickLeverPullAndSpin();
    });

    lever.addEventListener('keydown', (e) => {
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        runQuickLeverPullAndSpin();
      }
    });
  }

  function computeIsTeaseStop(col, outcome, evalResult) {
    const grid = outcome && outcome.grid;
    if (!Array.isArray(grid) || !Array.isArray(grid[col])) return false;

    if (col === 0) {
      return grid[0].some((id) => id === 'seven' || id === 'wild' || id === 'diamond');
    }
    if (col === 1) {
      if (outcome.isNearMiss) return true;
      return Boolean(evalResult && evalResult.isWin && evalResult.tier >= 3);
    }
    return Boolean(evalResult && evalResult.isWin && evalResult.tier >= 3);
  }

  function populateWinBanner(evalResult) {
    if (!els.winBannerOverlay || !evalResult) return;
    const tier = clamp(Number(evalResult.tier) || 1, 1, 5);

    els.winBannerOverlay.setAttribute('data-tier', String(tier));
    els.winBannerOverlay.setAttribute('aria-hidden', 'false');

    if (els.winTierBadge) {
      els.winTierBadge.textContent = TIER_BADGES[tier] || `TIER ${tier}`;
    }
    if (els.winTitle) {
      els.winTitle.textContent = evalResult.title || 'SHOWTIME WIN!';
    }
    if (els.winCombosList) {
      const lines = Array.isArray(evalResult.winningLines) ? evalResult.winningLines : [];
      const pills = [];
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const sym = (window.BanditSymbols && typeof window.BanditSymbols.getSymbolById === 'function')
          ? window.BanditSymbols.getSymbolById(line.symbolId)
          : null;
        const svg = (window.BanditSymbols && typeof window.BanditSymbols.renderSymbolSVG === 'function')
          ? window.BanditSymbols.renderSymbolSVG(line.symbolId)
          : '';
        const symName = sym ? sym.name : line.symbolId;
        const countLabel = line.isFullLine === false ? '2\u00d7 Spark' : '3\u00d7 Linie';
        const lineColor = line.color || (sym && sym.color) || '#ffd700';

        pills.push(
          `<li class="win-combo-pill win-combo-item" style="--combo-color:${escapeHtml(lineColor)};border-color:${escapeHtml(lineColor)};">` +
            `${svg}` +
            `<span class="win-combo-text">${escapeHtml(countLabel)} \u00b7 ${escapeHtml(symName)}</span>` +
            `<span class="win-combo-line" style="color:${escapeHtml(lineColor)};">${escapeHtml(line.name || line.paylineId)}</span>` +
          `</li>`
        );
      }
      els.winCombosList.innerHTML = pills.join('');
    }

    els.winBannerOverlay.classList.add('is-active');
  }

  function requestSpin() {
    unlockAudio();
    if (state === STATES.PULLING) return;
    if (state === STATES.SPINNING) {
      if (queuedForcedTier != null || queuedForcedNearMiss) {
        pendingSpinAfterCurrent = true;
      }
      return;
    }
    if (state === STATES.CELEBRATING) {
      cancelCelebration(true);
    }
    executeSpin();
  }

  async function executeSpin() {
    if (state === STATES.SPINNING || state === STATES.PULLING) return;
    if (!window.BanditSymbols || !reelsController) return;

    const spinId = ++currentSpinId;
    const spinFeverMode = isFeverActive && feverSpinsLeft > 0;
    const forcedTier = queuedForcedTier;
    const forcedNearMiss = queuedForcedNearMiss;
    queuedForcedTier = null;
    queuedForcedNearMiss = false;
    pendingSpinAfterCurrent = false;

    const outcome = window.BanditSymbols.generateOutcome({
      feverMode: spinFeverMode,
      forcedTier: forcedTier,
      forcedNearMiss: forcedNearMiss
    });
    const evalResult = window.BanditSymbols.evaluateGrid(outcome.grid);

    clearWinTierClasses();
    if (els.cabinet) {
      els.cabinet.classList.remove('is-nearmiss');
      els.cabinet.classList.add('is-spinning');
    }
    if (els.btnSpin) {
      els.btnSpin.classList.add('is-spinning');
      els.btnSpin.setAttribute('aria-busy', 'true');
    }
    hideWinBanner();
    if (typeof reelsController.clearHighlights === 'function') {
      reelsController.clearHighlights();
    }
    safeVfx('clearCelebration');
    safeAudio('stopFanfare');

    state = STATES.SPINNING;
    safeVfx('setSpinState', true);
    safeAudio('startReelSpin', { feverMode: spinFeverMode });

    if (spinFeverMode) {
      setMarquee('\u26a1 FEVER OVERDRIVE SPIN! \u26a1', 'Maximale Neon-Energie auf allen 5 Show-Linien!');
    } else {
      setMarquee('SHOWTIME IN MOTION!', 'Alle 5 Neon-Linien rotieren unter Hochspannung!');
    }

    let nearMissActive = false;

    try {
      await reelsController.spinTo(outcome.grid, {
        turbo: isTurbo,
        nearMiss: Boolean(outcome.isNearMiss),
        feverMode: spinFeverMode,
        onSpinTick: (col) => {
          safeAudio('playSpinTick', col);
        },
        onReelStop: (col, colSyms) => {
          const isTease = computeIsTeaseStop(col, outcome, evalResult);
          safeAudio('playReelStop', col, isTease);
          safeVfx('triggerReelStopImpact', col, getReelRect(col), isTease);
          void colSyms;
        },
        onNearMissStart: () => {
          nearMissActive = true;
          if (els.cabinet) {
            els.cabinet.classList.add('is-nearmiss');
          }
          setMarquee('\u26a1 JACKPOT-ALARM AUF WALZE 3! \u26a1', 'Zwei Symbole stehen bereit \u2014 rastet Walze 3 ein?!');
          safeAudio('startNearMissSuspense');
          safeVfx('startNearMissSpotlight', getReelRect(2));
        }
      });
    } catch (_) {
      /* ensure clean recovery even if interrupted */
    }

    if (spinId !== currentSpinId) return;

    if (els.cabinet) {
      els.cabinet.classList.remove('is-spinning', 'is-nearmiss');
    }
    if (els.btnSpin) {
      els.btnSpin.classList.remove('is-spinning');
      els.btnSpin.removeAttribute('aria-busy');
    }

    safeVfx('setSpinState', false);
    safeAudio('stopReelSpin');
    if (nearMissActive) {
      safeAudio('stopNearMissSuspense', Boolean(evalResult.isWin));
      safeVfx('stopNearMissSpotlight');
    }

    totalSpins += 1;
    if (evalResult.isWin) {
      currentStreak += 1;
      if (evalResult.tier > bestTier) {
        bestTier = evalResult.tier;
      }
    } else {
      currentStreak = 0;
    }
    updateStatsUI();

    const matchedIds = Array.isArray(evalResult.matchedSymbols) ? evalResult.matchedSymbols : [];
    if (matchedIds.length > 0) {
      for (let i = 0; i < matchedIds.length; i += 1) {
        const id = matchedIds[i];
        trophies[id] = (trophies[id] || 0) + 1;
      }
      saveTrophies();
      renderTrophyGrid(matchedIds);
    }

    let eruptedIntoFeverThisSpin = false;
    if (spinFeverMode) {
      feverSpinsLeft = Math.max(0, feverSpinsLeft - 1);
      if (feverSpinsLeft === 0) {
        deactivateFeverOverdrive();
      } else {
        updateFeverUI();
      }
    } else if (!isFeverActive) {
      const gain = Number.isFinite(Number(evalResult.feverGain)) ? Number(evalResult.feverGain) : 20;
      feverCharge = clamp(feverCharge + gain, 0, FEVER_MAX_CHARGE);
      updateFeverUI();
      if (feverCharge >= FEVER_MAX_CHARGE) {
        eruptedIntoFeverThisSpin = true;
        activateFeverOverdrive();
      }
    }

    if (evalResult.isWin) {
      state = STATES.CELEBRATING;
      const tier = clamp(Number(evalResult.tier) || 1, 1, 5);
      if (els.cabinet) {
        els.cabinet.classList.add(`win-tier-${tier}`);
      }

      const streakBadge = currentStreak >= 2 ? ` \u00b7 \ud83d\udd25 ${currentStreak}\u00d7 STREAK!` : '';
      const feverBadge = eruptedIntoFeverThisSpin ? ' \u00b7 \u26a1 FEVER OVERDRIVE BEREIT!' : '';
      setMarquee(
        evalResult.title || 'SHOWTIME WIN!',
        `${evalResult.subtitle || 'Brillante Linien-Kombination!'}${streakBadge}${feverBadge}`
      );

      if (typeof reelsController.highlightWin === 'function') {
        reelsController.highlightWin(evalResult);
      }
      if (Array.isArray(evalResult.winningLines)) {
        for (let i = 0; i < evalResult.winningLines.length; i += 1) {
          const plId = evalResult.winningLines[i].paylineId;
          const pips = document.querySelectorAll(`.payline-pip[data-payline="${plId}"]`);
          for (let j = 0; j < pips.length; j += 1) {
            pips[j].classList.add('is-active', 'active');
          }
        }
      }

      populateWinBanner(evalResult);

      const reelWinEl = els.reelWindow || els.reelsStage || els.cabinet;
      const reelWinRect = reelWinEl && typeof reelWinEl.getBoundingClientRect === 'function'
        ? reelWinEl.getBoundingClientRect()
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

      safeVfx('celebrateWin', tier, evalResult, reelWinRect, {
        onFireworkPop: (pan, intensity) => {
          safeAudio('playFireworkBurst', pan, intensity);
        }
      });
      safeAudio('playWinFanfare', tier);

      const baseHold = CELEBRATE_HOLD_MS[tier] || 2200;
      const holdDuration = isTurbo ? Math.round(baseHold * 0.65) : baseHold;

      celebrationTimer = setTimeout(() => {
        if (spinId !== currentSpinId || state !== STATES.CELEBRATING) return;
        celebrationTimer = null;
        hideWinBanner();
        state = STATES.IDLE;
        if (pendingSpinAfterCurrent) {
          pendingSpinAfterCurrent = false;
          requestSpin();
        }
      }, holdDuration);
    } else {
      state = STATES.IDLE;
      if (eruptedIntoFeverThisSpin) {
        setMarquee('\u26a1 FEVER OVERDRIVE ENTFESSELT! \u26a1', 'Volle Ladung erreicht \u2014 3 aufgeladene Show-Spins starten jetzt!');
      } else if (outcome.isNearMiss) {
        setMarquee('SO CLOSE! PULL AGAIN FOR SPARKS!', 'Haarscharf am großen Treffer vorbei \u2014 zieh gleich nochmal!');
      } else if (isFeverActive && feverSpinsLeft > 0) {
        const leftText = feverSpinsLeft === 1 ? '1 Fever-Spin wartet' : `${feverSpinsLeft} Fever-Spins warten`;
        setMarquee('\u26a1 FEVER OVERDRIVE AKTIV! \u26a1', `${leftText} \u2014 das Lichtspektakel läuft heiß!`);
      } else {
        setMarquee('READY FOR THE NEXT SHOW!', 'Zieh am Hebel oder drück SPIN für die nächste Licht-Explosion!');
      }

      if (pendingSpinAfterCurrent) {
        pendingSpinAfterCurrent = false;
        requestSpin();
      }
    }
  }

  function setTurbo(nextTurbo) {
    isTurbo = Boolean(nextTurbo);
    if (els.btnTurbo) {
      els.btnTurbo.classList.toggle('is-active', isTurbo);
      els.btnTurbo.classList.toggle('active', isTurbo);
      els.btnTurbo.setAttribute('aria-pressed', String(isTurbo));
    }
    if (els.cabinet) {
      els.cabinet.classList.toggle('is-turbo', isTurbo);
    }
    return isTurbo;
  }

  function toggleTurbo() {
    unlockAudio();
    const next = setTurbo(!isTurbo);
    safeAudio('playUiClick');
    return next;
  }

  function syncMuteIcon(muted) {
    if (els.iconMute) {
      els.iconMute.classList.toggle('fa-volume-high', !muted);
      els.iconMute.classList.toggle('fa-volume-xmark', muted);
    }
    if (els.btnMute) {
      els.btnMute.classList.toggle('is-muted', muted);
      els.btnMute.classList.toggle('is-active', muted);
      els.btnMute.setAttribute('aria-pressed', String(muted));
    }
  }

  function toggleMute() {
    unlockAudio();
    let muted;
    if (window.BanditAudio && typeof window.BanditAudio.toggleMute === 'function') {
      muted = Boolean(window.BanditAudio.toggleMute());
    } else {
      fallbackMuted = !fallbackMuted;
      muted = fallbackMuted;
    }
    syncMuteIcon(muted);
    if (!muted) {
      safeAudio('playUiClick');
    }
    return muted;
  }

  function toggleShowtimeDrawer(forceState) {
    unlockAudio();
    drawerOpen = typeof forceState === 'boolean' ? forceState : !drawerOpen;
    if (els.showtimeDrawer) {
      els.showtimeDrawer.classList.toggle('hidden', !drawerOpen);
      els.showtimeDrawer.classList.toggle('is-open', drawerOpen);
      els.showtimeDrawer.classList.toggle('open', drawerOpen);
      els.showtimeDrawer.classList.toggle('is-active', drawerOpen);
      els.showtimeDrawer.setAttribute('aria-hidden', String(!drawerOpen));
      if (drawerOpen && els.showtimeDrawer.hasAttribute('hidden')) {
        els.showtimeDrawer.removeAttribute('hidden');
        els.showtimeDrawer.dataset.managedHidden = '1';
      } else if (!drawerOpen && els.showtimeDrawer.dataset.managedHidden === '1') {
        els.showtimeDrawer.setAttribute('hidden', '');
      }
    }
    if (els.btnShowtimeMenu) {
      els.btnShowtimeMenu.classList.toggle('is-active', drawerOpen);
      els.btnShowtimeMenu.classList.toggle('active', drawerOpen);
      els.btnShowtimeMenu.setAttribute('aria-expanded', String(drawerOpen));
    }
    safeAudio('playUiClick');
    return drawerOpen;
  }

  function forceTier(tier) {
    const numericTier = clamp(Math.floor(Number(tier) || 1), 1, 5);
    queuedForcedTier = numericTier;
    queuedForcedNearMiss = false;
    requestSpin();
  }

  function forceNearMiss() {
    queuedForcedNearMiss = true;
    queuedForcedTier = null;
    requestSpin();
  }

  function bindControls() {
    window.addEventListener('pointerdown', unlockAudio, { passive: true });

    if (els.btnSpin) {
      els.btnSpin.addEventListener('click', () => {
        unlockAudio();
        safeAudio('playUiClick');
        requestSpin();
      });
    }

    if (els.btnTurbo) {
      els.btnTurbo.addEventListener('click', () => {
        toggleTurbo();
      });
    }

    if (els.btnMute) {
      els.btnMute.addEventListener('click', () => {
        toggleMute();
      });
    }

    if (els.btnShowtimeMenu) {
      els.btnShowtimeMenu.addEventListener('click', () => {
        toggleShowtimeDrawer();
      });
    }

    if (els.btnTriggerFever) {
      els.btnTriggerFever.addEventListener('click', () => {
        unlockAudio();
        activateFeverOverdrive();
      });
    }

    const tierButtons = document.querySelectorAll('[data-force-tier]');
    for (let i = 0; i < tierButtons.length; i += 1) {
      const btn = tierButtons[i];
      btn.addEventListener('click', () => {
        unlockAudio();
        safeAudio('playUiClick');
        const t = Number(btn.getAttribute('data-force-tier') || btn.dataset.forceTier);
        if (Number.isFinite(t) && t >= 1 && t <= 5) {
          forceTier(t);
        }
      });
    }

    const nearMissButtons = document.querySelectorAll('[data-force-nearmiss]');
    for (let i = 0; i < nearMissButtons.length; i += 1) {
      const btn = nearMissButtons[i];
      btn.addEventListener('click', () => {
        unlockAudio();
        safeAudio('playUiClick');
        forceNearMiss();
      });
    }

    if (els.winBannerOverlay) {
      els.winBannerOverlay.addEventListener('click', () => {
        if (state === STATES.CELEBRATING) {
          safeAudio('playUiClick');
          cancelCelebration(false);
        }
      });
    }

    window.addEventListener('keydown', (e) => {
      if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.key !== ' ' && e.key !== 'Enter') return;

      const active = document.activeElement;
      if (active && active !== document.body && active !== document.documentElement) {
        if (active === els.btnSpin || active === els.leverAssembly) {
          return;
        }
        const tag = active.tagName ? active.tagName.toUpperCase() : '';
        if (
          tag === 'BUTTON' ||
          tag === 'A' ||
          tag === 'INPUT' ||
          tag === 'SELECT' ||
          tag === 'TEXTAREA' ||
          active.getAttribute('role') === 'button'
        ) {
          return;
        }
      }

      e.preventDefault();
      unlockAudio();
      requestSpin();
    });

    bindLeverControls();
  }

  function cacheElements() {
    els.bgCanvas = byId('vfx-bg-canvas');
    els.fgCanvas = byId('vfx-fg-canvas');
    els.stage = byId('bandit-stage');
    els.cabinet = byId('bandit-cabinet');
    els.marqueeBulbs = byId('marquee-bulbs');
    els.marqueeBanner = byId('marquee-banner-text');
    els.marqueeSub = byId('marquee-sub-text');
    els.reelWindow = byId('reel-window');
    els.reelsStage = byId('reels-stage');
    els.paylineOverlay = byId('payline-overlay');
    els.leverAssembly = byId('lever-assembly');
    els.leverArm = byId('lever-arm');
    els.leverKnob = byId('lever-knob');
    els.feverPanel = byId('fever-panel');
    els.feverMeterFill = byId('fever-meter-fill');
    els.feverStatusText = byId('fever-status-text');
    els.btnSpin = byId('btn-spin');
    els.statSpins = byId('stat-spins');
    els.statStreak = byId('stat-streak');
    els.statBestTier = byId('stat-best-tier');
    els.trophyGrid = byId('trophy-grid');
    els.btnTurbo = byId('btn-turbo');
    els.btnShowtimeMenu = byId('btn-showtime-menu');
    els.btnMute = byId('btn-mute');
    els.iconMute = byId('icon-mute');
    els.showtimeDrawer = byId('showtime-drawer');
    els.btnTriggerFever = byId('btn-trigger-fever');
    els.winBannerOverlay = byId('win-banner-overlay');
    els.winTierBadge = byId('win-tier-badge');
    els.winTitle = byId('win-title');
    els.winCombosList = byId('win-combos-list');
  }

  function init() {
    if (initialized) return;
    initialized = true;

    cacheElements();

    if (window.BanditVFX && typeof window.BanditVFX.init === 'function') {
      window.BanditVFX.init({
        bgCanvas: els.bgCanvas,
        fgCanvas: els.fgCanvas,
        cabinetEl: els.cabinet,
        stageEl: els.stage,
        bulbsContainerEl: els.marqueeBulbs
      });
    }

    if (window.BanditReels && typeof window.BanditReels.create === 'function') {
      const instance = window.BanditReels.create(els.reelsStage, els.paylineOverlay);
      reelsController = (instance && typeof instance.spinTo === 'function')
        ? instance
        : window.BanditReels;
    } else if (window.BanditReels) {
      reelsController = window.BanditReels;
    }

    if (els.showtimeDrawer) {
      drawerOpen = els.showtimeDrawer.classList.contains('is-open') ||
        els.showtimeDrawer.classList.contains('open');
    }

    loadTrophies();
    renderTrophyGrid([]);
    updateStatsUI();
    updateFeverUI();
    setLeverPullProgress(0);

    if (window.BanditAudio && typeof window.BanditAudio.isMuted === 'function') {
      syncMuteIcon(Boolean(window.BanditAudio.isMuted()));
    }

    bindControls();
  }

  const BanditApp = {
    STATES,
    init,
    spin: requestSpin,
    pullLever: runQuickLeverPullAndSpin,
    triggerFever: () => {
      unlockAudio();
      activateFeverOverdrive();
    },
    setTurbo,
    toggleTurbo,
    toggleMute,
    toggleShowtimeDrawer,
    forceTier,
    forceNearMiss,
    skipCelebration: () => cancelCelebration(false),
    getState: () => ({
      state,
      turbo: isTurbo,
      drawerOpen,
      spins: totalSpins,
      streak: currentStreak,
      bestTier,
      feverCharge,
      feverSpinsLeft,
      isFever: isFeverActive,
      trophies: Object.assign({}, trophies)
    })
  };

  window.BanditApp = BanditApp;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', init);
    } else {
      init();
    }
  }
})();
