// ThumbParty – 10 Fast, Playable Wii-Party–Style Minigames + Bot Score Simulator

export function simulateBotScore(gameId, rng = Math.random) {
  switch (gameId) {
    case 'reaction':     return Math.round(450 + rng() * 420); // higher = faster (1000 - ms)
    case 'mash':         return Math.round(28 + rng() * 34);
    case 'bomb_stop':    return Math.round(620 + rng() * 350); // 1000 - errMs
    case 'color_rush':   return Math.round(4 + rng() * 4.5);
    case 'coin_rain':    return Math.round(14 + rng() * 20);
    case 'laser_dodge':  return Math.round(90 + rng() * 110);
    case 'number_hunt':  return Math.round(200 + rng() * 650);
    case 'memory_blitz': return Math.round(3 + rng() * 5.5);
    case 'tile_drop':    return Math.round(95 + rng() * 105);
    case 'target_drop':  return Math.round(240 + rng() * 230);
    default:             return Math.round(50 + rng() * 100);
  }
}

/**
 * Mounts and runs minigame `gameId` inside `stageEl`.
 * Calls `onFinish(rawScore, summaryText)` once finished.
 * Returns a `cleanup()` function to cancel timers/listeners safely.
 */
export function mountMinigame(stageEl, gameId, { audio, onFinish }) {
  stageEl.innerHTML = '';
  const cleanups = [];
  let finished = false;

  const done = (score, label) => {
    if (finished) return;
    finished = true;
    cleanups.forEach((fn) => { try { fn(); } catch {} });
    onFinish(Math.max(0, Math.round(score)), label);
  };

  const addCleanup = (fn) => cleanups.push(fn);

  switch (gameId) {
    case 'reaction':     runReaction(stageEl, audio, done, addCleanup); break;
    case 'mash':         runMash(stageEl, audio, done, addCleanup); break;
    case 'bomb_stop':    runBombStop(stageEl, audio, done, addCleanup); break;
    case 'color_rush':   runColorRush(stageEl, audio, done, addCleanup); break;
    case 'coin_rain':    runCoinRain(stageEl, audio, done, addCleanup); break;
    case 'laser_dodge':  runLaserDodge(stageEl, audio, done, addCleanup); break;
    case 'number_hunt':  runNumberHunt(stageEl, audio, done, addCleanup); break;
    case 'memory_blitz': runMemoryBlitz(stageEl, audio, done, addCleanup); break;
    case 'tile_drop':    runTileDrop(stageEl, audio, done, addCleanup); break;
    case 'target_drop':  runTargetDrop(stageEl, audio, done, addCleanup); break;
    default:             runMash(stageEl, audio, done, addCleanup); break;
  }

  return () => {
    finished = true;
    cleanups.forEach((fn) => { try { fn(); } catch {} });
  };
}

// 1. Reaktions-Duell
function runReaction(el, audio, done, addCleanup) {
  el.innerHTML = `
    <div id="react-pad" class="mg-pad waiting">
      <div class="mg-big">WARTE AUF GRÜN...</div>
      <div class="mg-sub">Klicke oder drücke Leertaste erst bei LOS!</div>
    </div>
  `;
  const pad = el.querySelector('#react-pad');
  let readyAt = 0;
  let falseStarts = 0;

  const delay = 1800 + Math.random() * 2800;
  const goTimer = setTimeout(() => {
    readyAt = performance.now();
    pad.className = 'mg-pad go';
    pad.innerHTML = `<div class="mg-big">LOS! KLICK!</div><div class="mg-sub">JETZT!</div>`;
    audio.playPoint();
  }, delay);

  const timeoutTimer = setTimeout(() => done(0, 'Zu langsam!'), delay + 4000);

  const trigger = () => {
    if (readyAt === 0) {
      falseStarts++;
      audio.playBad();
      pad.querySelector('.mg-sub').textContent = `Fehlstart #${falseStarts}! (-150 Pkt) Warte auf GRÜN...`;
      return;
    }
    const ms = Math.round(performance.now() - readyAt);
    const score = Math.max(50, 1000 - ms - falseStarts * 150);
    audio.playPickWinner();
    done(score, `${ms} ms Reaktion`);
  };

  const onKey = (e) => { if (e.code === 'Space') { e.preventDefault(); trigger(); } };
  pad.addEventListener('mousedown', trigger);
  window.addEventListener('keydown', onKey);
  addCleanup(() => {
    clearTimeout(goTimer);
    clearTimeout(timeoutTimer);
    window.removeEventListener('keydown', onKey);
  });
}

// 2. Raketen-Sprint (10s Mash)
function runMash(el, audio, done, addCleanup) {
  let taps = 0;
  let timeLeft = 10.0;
  el.innerHTML = `
    <div class="mg-center">
      <div class="mg-timer" id="m-time">10.0s</div>
      <div class="rocket-bar"><div id="m-fill" class="rocket-fill" style="width:0%">🚀</div></div>
      <button id="m-btn" class="mg-action-big" type="button">KLICK / LEERTASTE! (0)</button>
    </div>
  `;
  const timeEl = el.querySelector('#m-time');
  const fillEl = el.querySelector('#m-fill');
  const btn = el.querySelector('#m-btn');

  const hit = () => {
    taps++;
    btn.textContent = `KLICK / LEERTASTE! (${taps})`;
    fillEl.style.width = `${Math.min(100, (taps / 65) * 100)}%`;
    if (taps % 4 === 0) audio.playTick(500 + taps * 6);
  };

  const onKey = (e) => { if (e.code === 'Space' && !e.repeat) { e.preventDefault(); hit(); } };
  btn.addEventListener('mousedown', hit);
  window.addEventListener('keydown', onKey);

  const iv = setInterval(() => {
    timeLeft = Math.max(0, timeLeft - 0.1);
    timeEl.textContent = `${timeLeft.toFixed(1)}s`;
    if (timeLeft <= 0) {
      done(taps, `${taps} Klicks`);
    }
  }, 100);

  addCleanup(() => {
    clearInterval(iv);
    window.removeEventListener('keydown', onKey);
  });
}

// 3. Bomben-Stoppuhr (Target 7.00s, hidden after 3.0s)
function runBombStop(el, audio, done, addCleanup) {
  const start = performance.now();
  const targetMs = 7000;
  el.innerHTML = `
    <div class="mg-center">
      <div class="mg-sub">Stoppe so nah wie möglich an <strong>7,00 Sekunden</strong>!</div>
      <div id="bs-clock" class="mg-clock">0.00s</div>
      <button id="bs-btn" class="mg-action-big" type="button">STOPP! (Leertaste / Klick)</button>
    </div>
  `;
  const clockEl = el.querySelector('#bs-clock');
  const btn = el.querySelector('#bs-btn');

  const iv = setInterval(() => {
    const elapsed = (performance.now() - start) / 1000;
    if (elapsed < 3.0) {
      clockEl.textContent = `${elapsed.toFixed(2)}s`;
    } else {
      clockEl.textContent = '?.??s';
    }
    if (elapsed >= 11.0) {
      done(0, 'Explodiert (>11s)');
    }
  }, 40);

  const stop = () => {
    const ms = performance.now() - start;
    const err = Math.abs(ms - targetMs);
    const score = Math.max(0, Math.round(1000 - err * 0.45));
    audio.playPickWinner();
    done(score, `${(ms / 1000).toFixed(2)}s (Abw. ${Math.round(err)}ms)`);
  };

  const onKey = (e) => { if (e.code === 'Space') { e.preventDefault(); stop(); } };
  btn.addEventListener('mousedown', stop);
  window.addEventListener('keydown', onKey);

  addCleanup(() => {
    clearInterval(iv);
    window.removeEventListener('keydown', onKey);
  });
}

// 4. Farben-Chaos (Stroop, 8 rounds)
function runColorRush(el, audio, done, addCleanup) {
  const palette = [
    { name: 'ROT', hex: '#ef4444' },
    { name: 'BLAU', hex: '#3b82f6' },
    { name: 'GRÜN', hex: '#22c55e' },
    { name: 'GELB', hex: '#eab308' }
  ];
  let round = 0;
  let correct = 0;
  let targetColor = palette[0];

  el.innerHTML = `
    <div class="mg-center">
      <div id="cr-prog" class="mg-sub">Runde 1/8 – Klicke die SCHRIFTFARBE!</div>
      <div id="cr-word" class="mg-word">ROT</div>
      <div id="cr-btns" class="cr-grid"></div>
    </div>
  `;
  const progEl = el.querySelector('#cr-prog');
  const wordEl = el.querySelector('#cr-word');
  const btnsEl = el.querySelector('#cr-btns');

  const next = () => {
    if (round >= 8) {
      done(correct, `${correct}/8 richtig`);
      return;
    }
    round++;
    progEl.textContent = `Runde ${round}/8 – Klicke die SCHRIFTFARBE!`;
    const wordObj = palette[Math.floor(Math.random() * palette.length)];
    targetColor = palette[Math.floor(Math.random() * palette.length)];
    wordEl.textContent = wordObj.name;
    wordEl.style.color = targetColor.hex;
  };

  for (const p of palette) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cr-btn';
    b.style.background = p.hex;
    b.textContent = p.name;
    b.addEventListener('click', () => {
      if (p.name === targetColor.name) { correct++; audio.playPoint(); }
      else audio.playBad();
      next();
    });
    btnsEl.appendChild(b);
  }

  const limit = setTimeout(() => done(correct, `${correct}/8 richtig`), 16000);
  next();
  addCleanup(() => clearTimeout(limit));
}

// 5. Münzen-Regen (Canvas catch game, 18s)
function runCoinRain(el, audio, done, addCleanup) {
  el.innerHTML = `<canvas id="mg-c" class="mg-canvas" width="640" height="360"></canvas>`;
  const c = el.querySelector('#mg-c');
  const ctx = c.getContext('2d');
  let px = 320;
  let score = 0;
  let timeLeft = 18;
  const items = [];
  const keys = new Set();

  const onMove = (e) => {
    const r = c.getBoundingClientRect();
    px = Math.max(24, Math.min(616, ((e.clientX - r.left) / r.width) * 640));
  };
  const onKd = (e) => keys.add(e.code);
  const onKu = (e) => keys.delete(e.code);
  c.addEventListener('mousemove', onMove);
  window.addEventListener('keydown', onKd);
  window.addEventListener('keyup', onKu);

  let raf = 0;
  let prev = performance.now();
  let spawnCd = 0.2;

  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    timeLeft -= dt;
    if (timeLeft <= 0) {
      done(Math.max(0, score), `${Math.max(0, score)} Münz-Punkte`);
      return;
    }

    const dir = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    px = Math.max(24, Math.min(616, px + dir * 420 * dt));

    spawnCd -= dt;
    if (spawnCd <= 0) {
      spawnCd = 0.28;
      const roll = Math.random();
      items.push({
        x: 24 + Math.random() * 592,
        y: -16,
        vy: 155 + Math.random() * 115,
        kind: roll < 0.22 ? 'bomb' : (roll < 0.36 ? 'star' : 'coin')
      });
    }

    ctx.fillStyle = '#0ea5e9';
    ctx.fillRect(0, 0, 640, 360);
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(0, 326, 640, 34);

    // Player catcher
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(px - 28, 304, 56, 24, 12);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    ctx.font = '800 13px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('DU', px, 320);

    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      it.y += it.vy * dt;
      ctx.font = '24px sans-serif';
      ctx.fillText(it.kind === 'bomb' ? '💣' : (it.kind === 'star' ? '⭐' : '🪙'), it.x, it.y);

      if (Math.abs(it.x - px) < 34 && Math.abs(it.y - 310) < 24) {
        if (it.kind === 'bomb') { score = Math.max(0, score - 2); audio.playBad(); }
        else if (it.kind === 'star') { score += 3; audio.playPoint(); }
        else { score += 1; audio.playTick(760); }
        items.splice(i, 1);
      } else if (it.y > 380) {
        items.splice(i, 1);
      }
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Punkte: ${score}`, 16, 28);
    ctx.textAlign = 'right';
    ctx.fillText(`${timeLeft.toFixed(1)}s`, 624, 28);
  };
  raf = requestAnimationFrame(tick);

  addCleanup(() => {
    cancelAnimationFrame(raf);
    c.removeEventListener('mousemove', onMove);
    window.removeEventListener('keydown', onKd);
    window.removeEventListener('keyup', onKu);
  });
}

// 6. Laser-Arena (Survive rotating beams, 20s)
function runLaserDodge(el, audio, done, addCleanup) {
  el.innerHTML = `<canvas id="mg-c" class="mg-canvas" width="640" height="360"></canvas>`;
  const c = el.querySelector('#mg-c');
  const ctx = c.getContext('2d');
  let px = 320, py = 270;
  let elapsed = 0;
  const keys = new Set();

  const onKd = (e) => keys.add(e.code);
  const onKu = (e) => keys.delete(e.code);
  window.addEventListener('keydown', onKd);
  window.addEventListener('keyup', onKu);

  let raf = 0;
  let prev = performance.now();
  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    elapsed += dt;

    if (elapsed >= 20) {
      audio.playPickWinner();
      done(200, '20.0s überlebt!');
      return;
    }

    const mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const my = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
    if (mx || my) {
      const l = Math.hypot(mx, my);
      px += (mx / l) * 240 * dt;
      py += (my / l) * 240 * dt;
    }
    // Keep inside circular arena
    const dx = px - 320, dy = py - 180;
    const d = Math.hypot(dx, dy);
    if (d > 142) { px = 320 + (dx / d) * 142; py = 180 + (dy / d) * 142; }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 640, 360);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(320, 180, 154, 0, Math.PI * 2); ctx.stroke();

    // Rotating laser beam (starts active after 1.5s grace)
    const speed = 0.85 + elapsed * 0.06;
    const angle = elapsed * speed;
    const active = elapsed > 1.4;
    const lx = Math.cos(angle) * 152;
    const ly = Math.sin(angle) * 152;

    ctx.strokeStyle = active ? '#ef4444' : 'rgba(239, 68, 68, 0.35)';
    ctx.lineWidth = active ? 8 : 3;
    ctx.beginPath();
    ctx.moveTo(320 - lx, 180 - ly);
    ctx.lineTo(320 + lx, 180 + ly);
    ctx.stroke();

    // Player dot
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath(); ctx.arc(px, py, 12, 0, Math.PI * 2); ctx.fill();

    // Line-point distance check
    if (active) {
      const perp = Math.abs((px - 320) * Math.sin(angle) - (py - 180) * Math.cos(angle));
      if (perp < 15) {
        audio.playBad();
        done(Math.round(elapsed * 10), `${elapsed.toFixed(1)}s überlebt`);
        return;
      }
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Zeit: ${elapsed.toFixed(1)}s / 20s`, 16, 28);
  };
  raf = requestAnimationFrame(tick);

  addCleanup(() => {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKd);
    window.removeEventListener('keyup', onKu);
  });
}

// 7. Zahlen-Jagd (Click 1..16 fast)
function runNumberHunt(el, audio, done, addCleanup) {
  const nums = Array.from({ length: 16 }, (_, i) => i + 1).sort(() => Math.random() - 0.5);
  let nextNum = 1;
  const start = performance.now();

  el.innerHTML = `<div class="mg-sub">Klicke 1 bis 16 der Reihe nach! Nächste: <strong id="nh-next">1</strong></div><div id="nh-grid" class="nh-grid"></div>`;
  const nextEl = el.querySelector('#nh-next');
  const grid = el.querySelector('#nh-grid');

  for (const n of nums) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-btn';
    b.textContent = String(n);
    b.addEventListener('click', () => {
      if (n === nextNum) {
        b.classList.add('done');
        b.disabled = true;
        audio.playTick(480 + n * 24);
        nextNum++;
        if (nextNum > 16) {
          const sec = (performance.now() - start) / 1000;
          const score = Math.max(100, Math.round(1000 - sec * 45));
          audio.playPickWinner();
          done(score, `${sec.toFixed(2)}s für 1–16`);
        } else {
          nextEl.textContent = String(nextNum);
        }
      } else {
        audio.playBad();
      }
    });
    grid.appendChild(b);
  }

  const limit = setTimeout(() => done((nextNum - 1) * 20, `${nextNum - 1}/16 geschafft`), 18000);
  addCleanup(() => clearTimeout(limit));
}

// 8. Turbo-Memory (20s pairs)
function runMemoryBlitz(el, audio, done, addCleanup) {
  const icons = ['🍎', '⭐', '🚀', '💎', '🔥', '🍀', '🎯', '👑'];
  const deck = [...icons, ...icons].sort(() => Math.random() - 0.5);
  let flipped = [];
  let matches = 0;
  let lock = false;
  let timeLeft = 20;

  el.innerHTML = `<div class="mg-sub">Finde Paare! <strong id="mem-stat">0/8 Paare · 20s</strong></div><div id="mem-grid" class="nh-grid"></div>`;
  const statEl = el.querySelector('#mem-stat');
  const grid = el.querySelector('#mem-grid');
  const btns = [];

  deck.forEach((sym, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'nh-btn mem-card';
    b.textContent = '?';
    b.addEventListener('click', () => {
      if (lock || b.classList.contains('done') || flipped.includes(i)) return;
      b.textContent = sym;
      flipped.push(i);
      if (flipped.length === 2) {
        const [a, c] = flipped;
        if (deck[a] === deck[c]) {
          btns[a].classList.add('done');
          btns[c].classList.add('done');
          matches++;
          audio.playPoint();
          flipped = [];
          statEl.textContent = `${matches}/8 Paare · ${timeLeft}s`;
          if (matches === 8) done(matches + Math.round(timeLeft * 0.5), `Alle 8 Paare!`);
        } else {
          lock = true;
          setTimeout(() => {
            btns[a].textContent = '?';
            btns[c].textContent = '?';
            flipped = [];
            lock = false;
          }, 420);
        }
      }
    });
    grid.appendChild(b);
    btns.push(b);
  });

  const iv = setInterval(() => {
    timeLeft--;
    statEl.textContent = `${matches}/8 Paare · ${timeLeft}s`;
    if (timeLeft <= 0) done(matches, `${matches}/8 Paare`);
  }, 1000);
  addCleanup(() => clearInterval(iv));
}

// 9. Fall-Plattformen (6x6 tile drop, 20s)
function runTileDrop(el, audio, done, addCleanup) {
  el.innerHTML = `<canvas id="mg-c" class="mg-canvas" width="640" height="360"></canvas>`;
  const c = el.querySelector('#mg-c');
  const ctx = c.getContext('2d');
  const N = 6;
  const tileS = 50;
  const ox = 170, oy = 30;
  // 0 = safe, 1 = warning, 2 = fallen
  const tiles = Array.from({ length: N * N }, () => ({ st: 0, t: 0 }));
  let px = ox + tileS * 2.5;
  let py = oy + tileS * 2.5;
  let elapsed = 0;
  let dropCd = 0.8;
  const keys = new Set();

  const onKd = (e) => keys.add(e.code);
  const onKu = (e) => keys.delete(e.code);
  window.addEventListener('keydown', onKd);
  window.addEventListener('keyup', onKu);

  let raf = 0;
  let prev = performance.now();
  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    elapsed += dt;
    if (elapsed >= 20) {
      audio.playPickWinner();
      done(200, '20.0s überlebt!');
      return;
    }

    const mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    const my = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
    if (mx || my) {
      const l = Math.hypot(mx, my);
      px = Math.max(ox + 12, Math.min(ox + N * tileS - 12, px + (mx / l) * 230 * dt));
      py = Math.max(oy + 12, Math.min(oy + N * tileS - 12, py + (my / l) * 230 * dt));
    }

    dropCd -= dt;
    if (dropCd <= 0) {
      dropCd = Math.max(0.28, 0.72 - elapsed * 0.02);
      const safe = tiles.map((x, i) => (x.st === 0 ? i : -1)).filter((i) => i >= 0);
      if (safe.length > 3) {
        const pick = safe[Math.floor(Math.random() * safe.length)];
        tiles[pick].st = 1;
        tiles[pick].t = 1.05;
      }
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 640, 360);

    for (let i = 0; i < tiles.length; i++) {
      const ti = tiles[i];
      if (ti.st === 1) {
        ti.t -= dt;
        if (ti.t <= 0) ti.st = 2;
      }
      if (ti.st === 2) continue;
      const r = Math.floor(i / N), col = i % N;
      ctx.fillStyle = ti.st === 1 ? '#ef4444' : '#38bdf8';
      ctx.fillRect(ox + col * tileS + 2, oy + r * tileS + 2, tileS - 4, tileS - 4);
    }

    ctx.fillStyle = '#fef08a';
    ctx.beginPath(); ctx.arc(px, py, 11, 0, Math.PI * 2); ctx.fill();

    const pr = Math.floor((py - oy) / tileS);
    const pc = Math.floor((px - ox) / tileS);
    if (pr < 0 || pr >= N || pc < 0 || pc >= N || tiles[pr * N + pc].st === 2) {
      audio.playBad();
      done(Math.round(elapsed * 10), `${elapsed.toFixed(1)}s überlebt`);
      return;
    }

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 18px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`Zeit: ${elapsed.toFixed(1)}s / 20s`, 16, 28);
  };
  raf = requestAnimationFrame(tick);

  addCleanup(() => {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKd);
    window.removeEventListener('keyup', onKu);
  });
}

// 10. Punktlandung (5 bullseye timing shots)
function runTargetDrop(el, audio, done, addCleanup) {
  el.innerHTML = `
    <div class="mg-center">
      <div id="td-info" class="mg-sub">Schuss 1/5 – Triff die Mitte! (Klick / Leertaste)</div>
      <canvas id="mg-c" class="mg-canvas" width="560" height="140"></canvas>
      <button id="td-btn" class="mg-action-big" type="button">FEUER!</button>
    </div>
  `;
  const infoEl = el.querySelector('#td-info');
  const c = el.querySelector('#mg-c');
  const ctx = c.getContext('2d');
  const btn = el.querySelector('#td-btn');

  let shot = 0;
  let total = 0;
  let phase = 0;
  let raf = 0;
  let prev = performance.now();

  const tick = (now) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    phase += dt * (2.8 + shot * 0.55);

    const x = 280 + Math.sin(phase) * 230;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 560, 140);

    // Bullseye zones
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)'; ctx.fillRect(180, 30, 200, 80);
    ctx.fillStyle = 'rgba(52, 211, 153, 0.4)';  ctx.fillRect(240, 30, 80, 80);
    ctx.fillStyle = '#facc15';                  ctx.fillRect(274, 30, 12, 80);

    // Moving cursor
    ctx.fillStyle = '#f43f5e';
    ctx.fillRect(x - 4, 16, 8, 108);
  };
  raf = requestAnimationFrame(tick);

  const fire = () => {
    const x = 280 + Math.sin(phase) * 230;
    const err = Math.abs(x - 280);
    const pts = Math.max(0, Math.round(100 - err * 0.45));
    total += pts;
    shot++;
    if (pts >= 80) audio.playPoint();
    else audio.playTick(440);
    if (shot >= 5) {
      audio.playPickWinner();
      done(total, `${total}/500 Ziel-Punkte`);
    } else {
      infoEl.textContent = `Schuss ${shot + 1}/5 – Letzter: +${pts} Pkt (Gesamt: ${total})`;
    }
  };

  const onKey = (e) => { if (e.code === 'Space') { e.preventDefault(); fire(); } };
  btn.addEventListener('mousedown', fire);
  window.addEventListener('keydown', onKey);
  addCleanup(() => {
    cancelAnimationFrame(raf);
    window.removeEventListener('keydown', onKey);
  });
}
