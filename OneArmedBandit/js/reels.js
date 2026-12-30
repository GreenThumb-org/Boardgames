/* OneArmedBandit — High-DPI 3-Reel Cylindrical Drum Canvas & 60fps Physics Engine
 * Pure arcade light & motion spectacle — strictly zero currency references.
 */
(function (root, factory) {
  var api = factory(root);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.BanditReels = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (root) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  /* Flashy initial showcase grid with 777 blazing across the center row */
  var INITIAL_SHOWCASE_GRID = [
    ['diamond', 'seven', 'cherry'],
    ['crown', 'seven', 'bell'],
    ['clover', 'seven', 'watermelon']
  ];

  var activeInstance = null;

  function cloneGrid(grid) {
    return [
      grid[0].slice(0, 3),
      grid[1].slice(0, 3),
      grid[2].slice(0, 3)
    ];
  }

  function getSymbolsModule() {
    if (root && root.BanditSymbols) return root.BanditSymbols;
    if (typeof window !== 'undefined' && window.BanditSymbols) return window.BanditSymbols;
    if (typeof require === 'function') {
      try {
        return require('./symbols.js');
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  function pickFillerSymbolId(symbolsMod, feverMode, avoidId) {
    if (!symbolsMod || !symbolsMod.SYMBOLS || !symbolsMod.SYMBOLS.length) {
      return 'cherry';
    }
    var list = symbolsMod.SYMBOLS;
    var total = 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].id === avoidId) continue;
      total += feverMode ? list[i].feverWeight : list[i].weight;
    }
    var r = Math.random() * total;
    var acc = 0;
    for (var j = 0; j < list.length; j++) {
      if (list[j].id === avoidId) continue;
      acc += feverMode ? list[j].feverWeight : list[j].weight;
      if (r < acc) return list[j].id;
    }
    return list[0].id;
  }

  function buildReelStrip(startCol, targetCol, travelRows, symbolsMod, feverMode, includeNearMissTeasers) {
    /* Mapping: symbol at strip[idx] sits on screen at rowOnScreen = (4 - idx) + pos
     * At pos = 0:
     *   row 0 -> idx = 4 (startCol[0])
     *   row 1 -> idx = 3 (startCol[1])
     *   row 2 -> idx = 2 (startCol[2])
     *   idx 0, 1 -> buffer rows below row 2 (visible during upward pullback pos < 0)
     * At pos = travelRows (L):
     *   row 0 -> idx = L + 4 (targetCol[0])
     *   row 1 -> idx = L + 3 (targetCol[1])
     *   row 2 -> idx = L + 2 (targetCol[2])
     *   idx L + 5, L + 6 -> buffer rows above row 0 (visible during downward overshoot pos > L)
     */
    var totalLen = travelRows + 7;
    var strip = new Array(totalLen);
    var prev = null;

    for (var idx = 0; idx < totalLen; idx++) {
      var chosen;
      if (idx === 4) chosen = startCol[0];
      else if (idx === 3) chosen = startCol[1];
      else if (idx === 2) chosen = startCol[2];
      else if (idx === travelRows + 4) chosen = targetCol[0];
      else if (idx === travelRows + 3) chosen = targetCol[1];
      else if (idx === travelRows + 2) chosen = targetCol[2];
      else if (includeNearMissTeasers && idx > travelRows - 10 && idx < travelRows + 2 && idx % 4 === 0) {
        chosen = idx % 8 === 0 ? 'seven' : 'diamond';
      } else {
        chosen = pickFillerSymbolId(symbolsMod, feverMode, prev);
      }
      strip[idx] = chosen;
      prev = chosen;
    }
    return strip;
  }

  /* Computes { pos, velocity } for a single reel at elapsed ms */
  function sampleReelKinematics(cfg, elapsed) {
    var pullDur = cfg.pullDuration;
    var pullPeak = cfg.pullPeak; /* e.g. -0.38 rows upward */
    var impactTime = cfg.impactTime;
    var settleDur = cfg.settleDuration;
    var L = cfg.travelRows;

    if (elapsed <= 0) {
      return { pos: 0, velocity: 0, phase: 'idle' };
    }

    /* 1. Upward anticipation pullback coil */
    if (elapsed < pullDur) {
      var uPull = elapsed / pullDur;
      /* Smooth cubic coil out to pullPeak */
      var easedPull = 1 - Math.pow(1 - uPull, 2.4);
      var velPull = (pullPeak * 2.4 * Math.pow(1 - uPull, 1.4)) / pullDur;
      return {
        pos: pullPeak * easedPull,
        velocity: velPull,
        phase: 'pullback'
      };
    }

    /* 2. Downward high-velocity spin (or 2-stage near-miss crawl for Col 2) */
    if (elapsed < impactTime) {
      if (cfg.isNearMissCrawl && cfg.crawlStartTime < impactTime) {
        var t0 = pullDur;
        var t1 = cfg.crawlStartTime;
        var t2 = impactTime;
        var d1 = cfg.fastRows; /* rows covered during fast phase from pullPeak */
        var pAtCrawlStart = pullPeak + d1;
        var d2 = L - pAtCrawlStart;

        if (elapsed < t1) {
          var dtFast = t1 - t0;
          var uFast = (elapsed - t0) / dtFast;
          /* Quick 80ms ramp into steady high-velocity cruise */
          var accelFrac = Math.min(0.22, (85 * cfg.timeScale) / dtFast);
          var posFast;
          var velFast;
          /* Exact normalized integral with linear velocity ramp over [0, accelFrac] then constant 1 */
          var normArea = 1 - 0.5 * accelFrac;
          var vCruiseNorm = 1 / normArea;
          if (uFast < accelFrac) {
            var r = uFast / accelFrac;
            posFast = pullPeak + d1 * (0.5 * vCruiseNorm * accelFrac * r * r);
            velFast = (d1 * vCruiseNorm * r) / dtFast;
          } else {
            var areaAfter = 0.5 * vCruiseNorm * accelFrac + vCruiseNorm * (uFast - accelFrac);
            posFast = pullPeak + d1 * areaAfter;
            velFast = (d1 * vCruiseNorm) / dtFast;
          }
          return { pos: posFast, velocity: velFast, phase: 'spin' };
        } else {
          /* Dramatic decelerating suspense crawl from pAtCrawlStart -> L */
          var dtCrawl = t2 - t1;
          var uCrawl = Math.min(1, Math.max(0, (elapsed - t1) / dtCrawl));
          var dtFastRef = t1 - t0;
          var accelFracRef = Math.min(0.22, (85 * cfg.timeScale) / dtFastRef);
          var vEntry = d1 / ((1 - 0.5 * accelFracRef) * dtFastRef);
          /* Match C1 velocity at uCrawl = 0: (d2 * expK) / dtCrawl = vEntry */
          var expK = Math.max(2.1, Math.min(4.2, (vEntry * dtCrawl) / Math.max(1, d2)));
          var oneMinus = 1 - uCrawl;
          var posCrawl = pAtCrawlStart + d2 * (1 - Math.pow(oneMinus, expK));
          var velCrawl = (d2 * expK * Math.pow(oneMinus, expK - 1)) / dtCrawl;
          return { pos: posCrawl, velocity: velCrawl, phase: 'crawl' };
        }
      }

      /* Standard high-speed spin with crisp accel, steady cruise, and gentle pre-latch brake */
      var spinDur = impactTime - pullDur;
      var totalSpan = L - pullPeak;
      var uSpin = (elapsed - pullDur) / spinDur;

      var aEnd = 0.14;
      var bStart = 0.78;
      var endSpeedRatio = 0.42; /* hits latch with brisk momentum for snappy spring overshoot */

      /* Piecewise velocity profile v(u) in normalized u in [0..1]:
       * [0, aEnd]: 0 -> 1 (area = 0.5 * aEnd)
       * [aEnd, bStart]: 1 (area = bStart - aEnd)
       * [bStart, 1]: 1 -> endSpeedRatio (area = 0.5 * (1 + endSpeedRatio) * (1 - bStart))
       */
      var areaA = 0.5 * aEnd;
      var areaB = bStart - aEnd;
      var areaC = 0.5 * (1 + endSpeedRatio) * (1 - bStart);
      var totalArea = areaA + areaB + areaC;
      var vPeak = 1 / totalArea;

      var normPos;
      var normVel;
      if (uSpin < aEnd) {
        var ra = uSpin / aEnd;
        normPos = 0.5 * vPeak * aEnd * ra * ra;
        normVel = vPeak * ra;
      } else if (uSpin < bStart) {
        normPos = vPeak * (areaA + (uSpin - aEnd));
        normVel = vPeak;
      } else {
        var rc = (uSpin - bStart) / (1 - bStart);
        var curV = 1 - (1 - endSpeedRatio) * rc;
        var subArea = 0.5 * (1 + curV) * (uSpin - bStart);
        normPos = vPeak * (areaA + areaB + subArea);
        normVel = vPeak * curV;
      }

      return {
        pos: pullPeak + totalSpan * normPos,
        velocity: (totalSpan * normVel) / spinDur,
        phase: 'spin'
      };
    }

    /* 3. Damped mechanical spring overshoot & crisp latch settle */
    var sinceImpact = elapsed - impactTime;
    if (sinceImpact < settleDur) {
      var uSettle = sinceImpact / settleDur;
      var amp = cfg.overshootAmp;
      var envelope = Math.exp(-4.6 * uSettle) * (1 - uSettle);
      var osc = Math.sin(uSettle * Math.PI * 1.45);
      var posSettle = L + amp * envelope * osc;
      return {
        pos: posSettle,
        velocity: 0,
        phase: 'settle'
      };
    }

    return { pos: L, velocity: 0, phase: 'stopped' };
  }

  function createController(stageEl, paylineSvgEl, initOpts) {
    var options = initOpts || {};
    var currentGrid = options.initialGrid ? cloneGrid(options.initialGrid) : cloneGrid(INITIAL_SHOWCASE_GRID);
    var canvases = [];
    var contexts = [];
    var metrics = [
      { w: 180, h: 330, dpr: 1 },
      { w: 180, h: 330, dpr: 1 },
      { w: 180, h: 330, dpr: 1 }
    ];

    var activeHighlight = null; /* { evalResult, cellMap, startTime } */
    var spinState = null;
    var feverVisualActive = false;
    var reelImpactFlash = [0, 0, 0];
    var reel2SpotlightActive = false;
    var rafId = null;
    var hiddenTimerId = null;
    var resizeObserver = null;
    var destroyed = false;

    if (stageEl) {
      stageEl.innerHTML = '';
      for (var c = 0; c < 3; c++) {
        var cv = document.createElement('canvas');
        cv.id = 'reel-' + c;
        cv.className = 'reel-canvas';
        cv.setAttribute('data-col', String(c));
        cv.setAttribute('aria-hidden', 'true');
        cv.style.width = '100%';
        cv.style.height = '100%';
        cv.style.minWidth = '0';
        cv.style.minHeight = '0';
        cv.style.flex = '1 1 0%';
        cv.style.display = 'block';
        stageEl.appendChild(cv);
        canvases.push(cv);
        contexts.push(cv.getContext('2d'));
      }
    }

    function measureAndResize() {
      if (destroyed || !canvases.length) return;
      var dpr = Math.min((typeof window !== 'undefined' && window.devicePixelRatio) || 1, 2.5);
      var stageRect = stageEl && stageEl.getBoundingClientRect ? stageEl.getBoundingClientRect() : null;
      var fallbackW = stageRect && stageRect.width > 12 ? Math.floor(stageRect.width / 3) : 180;
      var fallbackH = stageRect && stageRect.height > 12 ? Math.floor(stageRect.height) : 330;

      for (var i = 0; i < 3; i++) {
        var cv = canvases[i];
        var rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
        var cssW = rect && rect.width > 4 ? rect.width : fallbackW;
        var cssH = rect && rect.height > 4 ? rect.height : fallbackH;
        var pxW = Math.max(60, Math.round(cssW * dpr));
        var pxH = Math.max(90, Math.round(cssH * dpr));

        if (cv.width !== pxW || cv.height !== pxH) {
          cv.width = pxW;
          cv.height = pxH;
        }
        metrics[i] = {
          w: pxW / dpr,
          h: pxH / dpr,
          dpr: dpr
        };
      }

      if (activeHighlight) {
        renderPaylineBeams(activeHighlight.evalResult);
      }
      renderFrame(typeof performance !== 'undefined' ? performance.now() : Date.now());
    }

    function drawSingleReelCanvas(col, now) {
      var ctx = contexts[col];
      if (!ctx) return;
      var m = metrics[col];
      var W = m.w;
      var H = m.h;
      var dpr = m.dpr;
      var rowH = H / 3;
      var symbolsMod = getSymbolsModule();

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      /* 1. Cylindrical 3D drum surface background */
      var drumGrad = ctx.createLinearGradient(0, 0, 0, H);
      if (feverVisualActive) {
        drumGrad.addColorStop(0, '#130722');
        drumGrad.addColorStop(0.18, '#281044');
        drumGrad.addColorStop(0.5, '#3f1966');
        drumGrad.addColorStop(0.82, '#281044');
        drumGrad.addColorStop(1, '#130722');
      } else {
        drumGrad.addColorStop(0, '#0f081c');
        drumGrad.addColorStop(0.18, '#1e1233');
        drumGrad.addColorStop(0.5, '#2e1c4d');
        drumGrad.addColorStop(0.82, '#1e1233');
        drumGrad.addColorStop(1, '#0f081c');
      }
      ctx.fillStyle = drumGrad;
      ctx.fillRect(0, 0, W, H);

      /* Subtle warm equator center sheen */
      var eqGlow = ctx.createRadialGradient(W * 0.5, H * 0.5, 4, W * 0.5, H * 0.5, Math.max(W, H) * 0.62);
      if (col === 2 && reel2SpotlightActive) {
        var spotWave = 0.5 + 0.5 * Math.sin(now * 0.018);
        eqGlow.addColorStop(0, 'rgba(255, 215, 0, ' + (0.28 + 0.16 * spotWave).toFixed(3) + ')');
        eqGlow.addColorStop(0.55, 'rgba(255, 42, 95, ' + (0.16 + 0.1 * spotWave).toFixed(3) + ')');
        eqGlow.addColorStop(1, 'rgba(15, 8, 28, 0)');
      } else {
        eqGlow.addColorStop(0, feverVisualActive ? 'rgba(244, 114, 182, 0.20)' : 'rgba(167, 139, 250, 0.13)');
        eqGlow.addColorStop(1, 'rgba(15, 8, 28, 0)');
      }
      ctx.fillStyle = eqGlow;
      ctx.fillRect(0, 0, W, H);

      /* 2. Determine reel scroll state & visible symbols */
      var reelSpin = spinState && spinState.reels[col] ? spinState.reels[col] : null;
      var pos = reelSpin ? reelSpin.pos : 0;
      var velocity = reelSpin ? reelSpin.velocity : 0;
      var blur = Math.min(1, Math.max(0, (Math.abs(velocity) - 0.0055) / 0.022));

      /* Subtle scrolling horizontal drum ribs for tactile motion sensation */
      var ribOffset = ((pos % 1) + 1) % 1;
      ctx.strokeStyle = 'rgba(255, 235, 180, 0.055)';
      ctx.lineWidth = 1;
      for (var rb = -1; rb <= 3; rb++) {
        var ribY = (rb + ribOffset) * rowH;
        if (ribY >= 0 && ribY <= H) {
          ctx.beginPath();
          ctx.moveTo(6, ribY);
          ctx.lineTo(W - 6, ribY);
          ctx.stroke();
        }
      }

      /* Fixed cell slot dividers */
      for (var div = 1; div <= 2; div++) {
        var divY = div * rowH;
        var divG = ctx.createLinearGradient(0, divY, W, divY);
        divG.addColorStop(0, 'rgba(255, 215, 0, 0.03)');
        divG.addColorStop(0.5, 'rgba(255, 215, 0, 0.18)');
        divG.addColorStop(1, 'rgba(255, 215, 0, 0.03)');
        ctx.strokeStyle = divG;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(4, divY);
        ctx.lineTo(W - 4, divY);
        ctx.stroke();
      }

      /* 3. Draw symbols with 3D cylindrical drum foreshortening */
      var baseSymSize = Math.min(W * 0.78, rowH * 0.84);

      if (symbolsMod && symbolsMod.drawSymbolToCanvas) {
        if (reelSpin && !reelSpin.settled) {
          var strip = reelSpin.strip;
          /* rowOnScreen = (4 - idx) + pos -> idx = 4 + pos - rowOnScreen */
          var minIdx = Math.max(0, Math.floor(4 + pos - 3.3));
          var maxIdx = Math.min(strip.length - 1, Math.ceil(4 + pos + 1.3));

          for (var idx = minIdx; idx <= maxIdx; idx++) {
            var screenRow = (4 - idx) + pos;
            if (screenRow < -1.25 || screenRow > 3.25) continue;
            var cy = (screenRow + 0.5) * rowH;
            var uCyl = (cy - H * 0.5) / (H * 0.5);
            var clampedU = Math.max(-1.35, Math.min(1.35, uCyl));
            var cylScaleY = Math.max(0.66, Math.cos(clampedU * 0.56));
            var cylScaleX = Math.max(0.86, 1 - 0.08 * clampedU * clampedU);
            var edgeAlpha = Math.max(0.32, 1 - 0.25 * clampedU * clampedU);

            ctx.save();
            ctx.translate(W * 0.5, cy);
            ctx.scale(cylScaleX, cylScaleY);
            symbolsMod.drawSymbolToCanvas(ctx, strip[idx], 0, 0, baseSymSize, {
              blur: blur,
              alpha: edgeAlpha,
              time: now
            });
            ctx.restore();
          }
        } else {
          /* Stationary 3 rows (with optional winning cell highlights / dimming) */
          var hasHighlight = Boolean(activeHighlight);
          for (var row = 0; row < 3; row++) {
            var symId = currentGrid[col][row];
            var cellCy = (row + 0.5) * rowH;
            var uStat = (cellCy - H * 0.5) / (H * 0.5);
            var statScaleY = Math.max(0.88, Math.cos(uStat * 0.36));
            var statScaleX = Math.max(0.94, 1 - 0.04 * uStat * uStat);

            var cellKey = col + ':' + row;
            var winCellInfo = hasHighlight ? activeHighlight.cellMap[cellKey] : null;

            if (winCellInfo) {
              /* Glowing cell backdrop spotlight */
              var pulse = 0.5 + 0.5 * Math.sin(now * 0.009 + col * 0.9 + row * 0.6);
              var cellGlow = ctx.createRadialGradient(W * 0.5, cellCy, 4, W * 0.5, cellCy, baseSymSize * 0.72);
              cellGlow.addColorStop(0, winCellInfo.color + '55');
              cellGlow.addColorStop(0.7, winCellInfo.color + '18');
              cellGlow.addColorStop(1, winCellInfo.color + '00');
              ctx.fillStyle = cellGlow;
              ctx.fillRect(2, row * rowH + 2, W - 4, rowH - 4);

              /* Rotating / pulsing outer dashed neon aura ring */
              ctx.save();
              ctx.translate(W * 0.5, cellCy);
              ctx.rotate(now * 0.0018 + col * 0.5);
              ctx.strokeStyle = winCellInfo.color;
              ctx.lineWidth = 2.2;
              ctx.setLineDash([8, 6]);
              ctx.globalAlpha = 0.65 + 0.35 * pulse;
              ctx.beginPath();
              ctx.arc(0, 0, baseSymSize * (0.49 + 0.03 * pulse), 0, Math.PI * 2);
              ctx.stroke();
              ctx.restore();
            }

            ctx.save();
            ctx.translate(W * 0.5, cellCy);
            ctx.scale(statScaleX, statScaleY);
            symbolsMod.drawSymbolToCanvas(ctx, symId, 0, 0, baseSymSize, {
              blur: 0,
              highlight: winCellInfo ? 1 : 0,
              haloColor: winCellInfo ? winCellInfo.color : undefined,
              dim: hasHighlight && !winCellInfo ? 0.54 : 0,
              time: now
            });
            ctx.restore();
          }
        }
      }

      /* 4. Stop-impact flash overlay */
      if (reelImpactFlash[col] > 0.01) {
        var flashAlpha = reelImpactFlash[col] * 0.34;
        var flashG = ctx.createLinearGradient(0, 0, 0, H);
        flashG.addColorStop(0, 'rgba(255, 215, 0, 0)');
        flashG.addColorStop(0.5, 'rgba(255, 245, 200, ' + flashAlpha.toFixed(3) + ')');
        flashG.addColorStop(1, 'rgba(255, 215, 0, 0)');
        ctx.fillStyle = flashG;
        ctx.fillRect(0, 0, W, H);
      }

      /* 5. Cylindrical top & bottom drum curvature shadows + glass reflection */
      var topShade = ctx.createLinearGradient(0, 0, 0, H * 0.25);
      topShade.addColorStop(0, 'rgba(5, 2, 12, 0.78)');
      topShade.addColorStop(0.55, 'rgba(5, 2, 12, 0.28)');
      topShade.addColorStop(1, 'rgba(5, 2, 12, 0)');
      ctx.fillStyle = topShade;
      ctx.fillRect(0, 0, W, H * 0.25);

      var botShade = ctx.createLinearGradient(0, H * 0.75, 0, H);
      botShade.addColorStop(0, 'rgba(5, 2, 12, 0)');
      botShade.addColorStop(0.45, 'rgba(5, 2, 12, 0.30)');
      botShade.addColorStop(1, 'rgba(5, 2, 12, 0.80)');
      ctx.fillStyle = botShade;
      ctx.fillRect(0, H * 0.75, W, H * 0.25);

      /* Curved glass specular band */
      var glassBand = ctx.createLinearGradient(0, H * 0.08, 0, H * 0.28);
      glassBand.addColorStop(0, 'rgba(255, 255, 255, 0)');
      glassBand.addColorStop(0.45, 'rgba(255, 255, 255, 0.065)');
      glassBand.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glassBand;
      ctx.fillRect(0, H * 0.08, W, H * 0.20);

      /* Side drum rail bevels & center payline notches */
      ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
      ctx.fillRect(0, 0, 2.5, H);
      ctx.fillRect(W - 2.5, 0, 2.5, H);
      ctx.fillStyle = 'rgba(255, 215, 0, 0.16)';
      ctx.fillRect(2.5, 0, 1, H);
      ctx.fillRect(W - 3.5, 0, 1, H);

      /* Center row gold guide ticks */
      ctx.fillStyle = 'rgba(255, 215, 0, 0.65)';
      ctx.beginPath();
      ctx.moveTo(0, H * 0.5 - 5);
      ctx.lineTo(6, H * 0.5);
      ctx.lineTo(0, H * 0.5 + 5);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(W, H * 0.5 - 5);
      ctx.lineTo(W - 6, H * 0.5);
      ctx.lineTo(W, H * 0.5 + 5);
      ctx.closePath();
      ctx.fill();

      /* Near-miss dramatic pulsing spotlight rim on #reel-2 */
      if (col === 2 && reel2SpotlightActive) {
        var rimPulse = 0.55 + 0.45 * Math.sin(now * 0.022);
        ctx.strokeStyle = 'rgba(255, 215, 0, ' + (0.55 + 0.4 * rimPulse).toFixed(3) + ')';
        ctx.lineWidth = 3.5;
        ctx.strokeRect(2, 2, W - 4, H - 4);
      }

      ctx.restore();
    }

    function updatePhysics(now) {
      for (var f = 0; f < 3; f++) {
        if (reelImpactFlash[f] > 0) {
          reelImpactFlash[f] = Math.max(0, reelImpactFlash[f] - 0.07);
        }
      }

      if (!spinState) return;

      var elapsed = Math.max(0, now - spinState.startTime);
      var allSettled = true;

      for (var c = 0; c < 3; c++) {
        var r = spinState.reels[c];
        var localElapsed = Math.max(0, elapsed - r.startDelay);
        var sample = sampleReelKinematics(r.cfg, localElapsed);
        r.pos = sample.pos;
        r.velocity = sample.velocity;

        /* Fire onSpinTick each time a symbol crosses center during downward spin */
        if (localElapsed < r.cfg.impactTime && r.pos > 0) {
          var tickIndex = Math.floor(r.pos);
          if (tickIndex > r.lastTickIndex) {
            r.lastTickIndex = tickIndex;
            if (typeof spinState.onSpinTick === 'function') {
              try {
                spinState.onSpinTick(c);
              } catch (err) {
                /* Keep physics loop resilient */
              }
            }
          }
        }

        /* Fire onReelStop right at impact moment */
        if (!r.impactFired && localElapsed >= r.cfg.impactTime) {
          r.impactFired = true;
          reelImpactFlash[c] = 1;
          currentGrid[c] = spinState.targetGrid[c].slice(0, 3);

          if (c === 2 && reel2SpotlightActive) {
            reel2SpotlightActive = false;
            if (canvases[2] && canvases[2].classList) {
              canvases[2].classList.remove('is-spotlight');
            }
          }

          if (typeof spinState.onReelStop === 'function') {
            try {
              spinState.onReelStop(c, currentGrid[c].slice());
            } catch (err) {
              /* Keep physics loop resilient */
            }
          }

          /* Trigger near-miss suspense right when Col 1 impacts */
          if (c === 1 && spinState.nearMiss && !spinState.nearMissStarted) {
            spinState.nearMissStarted = true;
            reel2SpotlightActive = true;
            if (canvases[2] && canvases[2].classList) {
              canvases[2].classList.add('is-spotlight');
            }
            if (typeof spinState.onNearMissStart === 'function') {
              try {
                spinState.onNearMissStart();
              } catch (err) {
                /* Keep physics loop resilient */
              }
            }
          }
        }

        if (localElapsed >= r.cfg.impactTime + r.cfg.settleDuration) {
          r.settled = true;
          r.pos = r.cfg.travelRows;
          r.velocity = 0;
        } else {
          allSettled = false;
        }
      }

      if (allSettled) {
        var doneSpin = spinState;
        spinState = null;
        feverVisualActive = false;
        reel2SpotlightActive = false;
        currentGrid = cloneGrid(doneSpin.targetGrid);
        if (typeof doneSpin.resolve === 'function') {
          doneSpin.resolve(cloneGrid(currentGrid));
        }
      }
    }

    function renderFrame(now) {
      if (destroyed) return;
      updatePhysics(now);
      for (var c = 0; c < 3; c++) {
        drawSingleReelCanvas(c, now);
      }
    }

    function tickLoop(ts) {
      if (destroyed) return;
      var now = ts || (typeof performance !== 'undefined' ? performance.now() : Date.now());
      renderFrame(now);
      if (typeof requestAnimationFrame === 'function') {
        rafId = requestAnimationFrame(tickLoop);
      }
    }

    /* Compute cell center coordinates in paylineSvgEl viewBox space */
    function getPaylineViewBoxCoords(col, row) {
      var vbW = 600;
      var vbH = 360;
      if (paylineSvgEl && paylineSvgEl.viewBox && paylineSvgEl.viewBox.baseVal && paylineSvgEl.viewBox.baseVal.width > 0) {
        vbW = paylineSvgEl.viewBox.baseVal.width;
        vbH = paylineSvgEl.viewBox.baseVal.height;
      }

      if (paylineSvgEl && canvases[col] && paylineSvgEl.getBoundingClientRect && canvases[col].getBoundingClientRect) {
        var svgRect = paylineSvgEl.getBoundingClientRect();
        var cvRect = canvases[col].getBoundingClientRect();
        if (svgRect.width > 8 && svgRect.height > 8 && cvRect.width > 8 && cvRect.height > 8) {
          var clientX = cvRect.left + cvRect.width * 0.5;
          var clientY = cvRect.top + cvRect.height * ((row + 0.5) / 3);
          return {
            x: ((clientX - svgRect.left) / svgRect.width) * vbW,
            y: ((clientY - svgRect.top) / svgRect.height) * vbH,
            vbW: vbW,
            vbH: vbH
          };
        }
      }

      return {
        x: ((col + 0.5) / 3) * vbW,
        y: ((row + 0.5) / 3) * vbH,
        vbW: vbW,
        vbH: vbH
      };
    }

    function createSvgEl(tag, attrs) {
      var el = document.createElementNS(SVG_NS, tag);
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, String(attrs[k]));
        }
      }
      return el;
    }

    function renderPaylineBeams(evalResult) {
      if (!paylineSvgEl) return;
      paylineSvgEl.innerHTML = '';
      if (!evalResult || !evalResult.isWin || !Array.isArray(evalResult.winningLines) || !evalResult.winningLines.length) {
        return;
      }

      /* Build SVG glow filter & flowing laser animation styles */
      var defs = createSvgEl('defs', {});
      var filter = createSvgEl('filter', {
        id: 'bandit-payline-glow',
        x: '-30%',
        y: '-30%',
        width: '160%',
        height: '160%'
      });
      filter.appendChild(createSvgEl('feGaussianBlur', { stdDeviation: '5.5', result: 'blur' }));
      var merge = createSvgEl('feMerge', {});
      merge.appendChild(createSvgEl('feMergeNode', { in: 'blur' }));
      merge.appendChild(createSvgEl('feMergeNode', { in: 'SourceGraphic' }));
      filter.appendChild(merge);
      defs.appendChild(filter);

      var styleEl = createSvgEl('style', {});
      styleEl.textContent =
        '@keyframes banditLaserFlow { from { stroke-dashoffset: 52; } to { stroke-dashoffset: 0; } }' +
        '@keyframes banditBeamPulse { 0%, 100% { opacity: 0.88; } 50% { opacity: 1; } }' +
        '.bandit-laser-core { animation: banditLaserFlow 0.55s linear infinite; }' +
        '.bandit-beam-group { animation: banditBeamPulse 0.7s ease-in-out infinite; }';
      defs.appendChild(styleEl);
      paylineSvgEl.appendChild(defs);

      for (var i = 0; i < evalResult.winningLines.length; i++) {
        var line = evalResult.winningLines[i];
        var color = line.color || '#ffd700';
        var maxCol = line.isFullLine ? 2 : 1;
        var pts = [];
        var nodeCoords = [];

        for (var col = 0; col <= maxCol; col++) {
          var row = line.rows[col];
          var pt = getPaylineViewBoxCoords(col, row);
          nodeCoords.push(pt);
        }

        if (nodeCoords.length >= 2) {
          /* Extend subtle laser lead-in and lead-out tips */
          var first = nodeCoords[0];
          var leadInX = Math.max(8, first.x - 42);
          pts.push(leadInX.toFixed(1) + ',' + first.y.toFixed(1));

          for (var n = 0; n < nodeCoords.length; n++) {
            pts.push(nodeCoords[n].x.toFixed(1) + ',' + nodeCoords[n].y.toFixed(1));
          }

          if (line.isFullLine) {
            var last = nodeCoords[nodeCoords.length - 1];
            var leadOutX = Math.min(last.vbW - 8, last.x + 42);
            pts.push(leadOutX.toFixed(1) + ',' + last.y.toFixed(1));
          }
        }

        var pointsStr = pts.join(' ');
        var group = createSvgEl('g', {
          class: 'bandit-beam-group',
          'data-payline': line.paylineId || ''
        });

        /* Outer neon aura polyline */
        group.appendChild(createSvgEl('polyline', {
          points: pointsStr,
          fill: 'none',
          stroke: color,
          'stroke-width': '13',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'stroke-opacity': '0.38',
          filter: 'url(#bandit-payline-glow)'
        }));

        /* Mid saturated laser beam */
        group.appendChild(createSvgEl('polyline', {
          points: pointsStr,
          fill: 'none',
          stroke: color,
          'stroke-width': '5.5',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'stroke-opacity': '0.96',
          filter: 'url(#bandit-payline-glow)'
        }));

        /* Inner flowing white-hot plasma core */
        group.appendChild(createSvgEl('polyline', {
          class: 'bandit-laser-core',
          points: pointsStr,
          fill: 'none',
          stroke: '#ffffff',
          'stroke-width': '2.3',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'stroke-dasharray': '16 10'
        }));

        /* Glowing junction rings on winning symbol centers */
        for (var cIdx = 0; cIdx < nodeCoords.length; cIdx++) {
          var nc = nodeCoords[cIdx];
          group.appendChild(createSvgEl('circle', {
            cx: nc.x.toFixed(1),
            cy: nc.y.toFixed(1),
            r: '10',
            fill: color,
            'fill-opacity': '0.24',
            stroke: '#ffffff',
            'stroke-width': '2.2',
            filter: 'url(#bandit-payline-glow)'
          }));
        }

        paylineSvgEl.appendChild(group);
      }
    }

    function clearHighlights() {
      activeHighlight = null;
      if (paylineSvgEl) {
        paylineSvgEl.innerHTML = '';
      }
    }

    function highlightWin(evalResult) {
      if (!evalResult || !evalResult.isWin) {
        clearHighlights();
        return;
      }

      var cellMap = {};
      var lines = Array.isArray(evalResult.winningLines) ? evalResult.winningLines : [];
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i];
        var colsCount = ln.isFullLine ? 3 : 2;
        for (var col = 0; col < colsCount; col++) {
          var key = col + ':' + ln.rows[col];
          if (!cellMap[key]) {
            cellMap[key] = { color: ln.color || '#ffd700' };
          }
        }
      }

      if (Array.isArray(evalResult.winningCells)) {
        for (var w = 0; w < evalResult.winningCells.length; w++) {
          var wc = evalResult.winningCells[w];
          var wKey = wc.col + ':' + wc.row;
          if (!cellMap[wKey]) {
            cellMap[wKey] = { color: '#ffd700' };
          }
        }
      }

      activeHighlight = {
        evalResult: evalResult,
        cellMap: cellMap,
        startTime: typeof performance !== 'undefined' ? performance.now() : Date.now()
      };

      renderPaylineBeams(evalResult);
    }

    function spinTo(targetGrid, opts) {
      var spinOpts = opts || {};
      var turbo = Boolean(spinOpts.turbo);
      var nearMiss = Boolean(spinOpts.nearMiss);
      var feverMode = Boolean(spinOpts.feverMode);
      var timeScale = turbo ? 0.52 : 1.0;
      var symbolsMod = getSymbolsModule();

      /* Cleanly finish any prior in-flight spin promise */
      if (spinState && typeof spinState.resolve === 'function') {
        var prevTarget = spinState.targetGrid;
        var prevResolve = spinState.resolve;
        spinState = null;
        currentGrid = cloneGrid(prevTarget);
        prevResolve(cloneGrid(currentGrid));
      }

      clearHighlights();
      reel2SpotlightActive = false;
      if (canvases[2] && canvases[2].classList) {
        canvases[2].classList.remove('is-spotlight');
      }
      feverVisualActive = feverMode;

      var safeTarget = (Array.isArray(targetGrid) && targetGrid.length >= 3)
        ? cloneGrid(targetGrid)
        : cloneGrid(INITIAL_SHOWCASE_GRID);

      var now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      var baseStops = [850, 1380, nearMiss ? 3050 : 1920];
      var baseTravel = [15, 25, nearMiss ? 42 : 35];
      var startDelays = [0, 22 * timeScale, 44 * timeScale];

      var reels = [];
      for (var c = 0; c < 3; c++) {
        var delay = startDelays[c];
        var impactTime = Math.max(220, baseStops[c] * timeScale - delay);
        var travelRows = baseTravel[c];
        var isCol2NearMiss = c === 2 && nearMiss;

        var cfg = {
          timeScale: timeScale,
          pullDuration: 110 * timeScale,
          pullPeak: -0.38,
          impactTime: impactTime,
          settleDuration: (isCol2NearMiss ? 175 : 190) * timeScale,
          travelRows: travelRows,
          overshootAmp: isCol2NearMiss ? 0.15 : 0.23,
          isNearMissCrawl: isCol2NearMiss,
          crawlStartTime: Math.max(150 * timeScale, 1380 * timeScale - delay),
          fastRows: 29
        };

        reels.push({
          col: c,
          startDelay: delay,
          cfg: cfg,
          strip: buildReelStrip(currentGrid[c], safeTarget[c], travelRows, symbolsMod, feverMode, isCol2NearMiss),
          pos: 0,
          velocity: 0,
          lastTickIndex: 0,
          impactFired: false,
          settled: false
        });
      }

      return new Promise(function (resolve) {
        spinState = {
          startTime: now,
          targetGrid: safeTarget,
          nearMiss: nearMiss,
          nearMissStarted: false,
          onSpinTick: spinOpts.onSpinTick,
          onReelStop: spinOpts.onReelStop,
          onNearMissStart: spinOpts.onNearMissStart,
          reels: reels,
          resolve: resolve
        };
      });
    }

    function getGrid() {
      return cloneGrid(currentGrid);
    }

    function destroy() {
      destroyed = true;
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (hiddenTimerId !== null) {
        clearInterval(hiddenTimerId);
        hiddenTimerId = null;
      }
      if (resizeObserver) {
        resizeObserver.disconnect();
        resizeObserver = null;
      }
    }

    /* Setup ResizeObserver + initial synchronous frame 1 render */
    measureAndResize();

    if (typeof ResizeObserver !== 'undefined' && stageEl) {
      resizeObserver = new ResizeObserver(function () {
        measureAndResize();
      });
      resizeObserver.observe(stageEl);
    } else if (typeof window !== 'undefined' && window.addEventListener) {
      window.addEventListener('resize', measureAndResize);
    }

    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(tickLoop);
    }

    /* Fallback heartbeat only when document is hidden so backgrounded tabs still resolve spinTo */
    if (typeof setInterval === 'function' && typeof document !== 'undefined') {
      hiddenTimerId = setInterval(function () {
        if (destroyed) return;
        if (document.hidden && spinState) {
          renderFrame(typeof performance !== 'undefined' ? performance.now() : Date.now());
        }
      }, 32);
    }

    return {
      canvases: canvases,
      spinTo: spinTo,
      highlightWin: highlightWin,
      clearHighlights: clearHighlights,
      getGrid: getGrid,
      resize: measureAndResize,
      destroy: destroy
    };
  }

  var BanditReels = {
    create: function (stageEl, paylineSvgEl, opts) {
      if (activeInstance) {
        activeInstance.destroy();
      }
      activeInstance = createController(stageEl, paylineSvgEl, opts);
      return activeInstance;
    },
    spinTo: function (targetGrid, opts) {
      if (!activeInstance) return Promise.resolve(cloneGrid(INITIAL_SHOWCASE_GRID));
      return activeInstance.spinTo(targetGrid, opts);
    },
    highlightWin: function (evalResult) {
      if (activeInstance) activeInstance.highlightWin(evalResult);
    },
    clearHighlights: function () {
      if (activeInstance) activeInstance.clearHighlights();
    },
    getGrid: function () {
      if (!activeInstance) return cloneGrid(INITIAL_SHOWCASE_GRID);
      return activeInstance.getGrid();
    },
    resize: function () {
      if (activeInstance) activeInstance.resize();
    }
  };

  return BanditReels;
});
