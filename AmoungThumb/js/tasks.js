// Amoung Thumb – 8 Interactive Task Mini-Games, Lights Fix, Admin Map & Sabotage Map UI

import { ROOMS, getRoomAt } from './mapData.js';

/**
 * Opens an interactive task mini-game inside `containerEl`.
 * Calls `onComplete()` when finished or `onClose()` if cancelled.
 */
export function openTaskMiniGame(containerEl, station, { onComplete, onClose }) {
  containerEl.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'modal-head';
  header.innerHTML = `<h3>${station.name}</h3><button class="close-btn" type="button">&times;</button>`;
  header.querySelector('.close-btn').addEventListener('click', onClose);
  containerEl.appendChild(header);

  const body = document.createElement('div');
  body.className = 'task-body';
  containerEl.appendChild(body);

  const finish = () => {
    onComplete();
    onClose();
  };

  switch (station.type) {
    case 'wires':     renderWiresTask(body, finish); break;
    case 'swipe':     renderSwipeTask(body, finish); break;
    case 'download':  renderDownloadTask(body, finish); break;
    case 'asteroids': renderAsteroidsTask(body, finish); break;
    case 'keypad':    renderKeypadTask(body, finish); break;
    case 'shields':   renderShieldsTask(body, finish); break;
    case 'medscan':   renderMedScanTask(body, finish); break;
    case 'trash':     renderTrashTask(body, finish); break;
    default:          renderDownloadTask(body, finish); break;
  }
}

// 1. Fix Wiring: match 4 colored wires left -> right
function renderWiresTask(body, onDone) {
  const colors = ['#ef4444', '#3b82f6', '#facc15', '#ec4899'];
  const rightOrder = colors.slice().sort(() => Math.random() - 0.5);
  let selectedLeft = -1;
  const matched = new Set();

  body.innerHTML = `<p class="muted">Verbinde alle 4 farbigen Kabel (links wählen, dann rechts klicken).</p>`;
  const wrap = document.createElement('div');
  wrap.className = 'wires-grid';

  const leftCol = document.createElement('div');
  leftCol.className = 'wires-col';
  const rightCol = document.createElement('div');
  rightCol.className = 'wires-col';

  const leftBtns = [];
  const rightBtns = [];

  colors.forEach((col, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wire-node';
    b.style.background = col;
    b.textContent = String(i + 1);
    b.addEventListener('click', () => {
      if (matched.has(col)) return;
      selectedLeft = i;
      leftBtns.forEach((x, idx) => x.classList.toggle('selected', idx === i));
    });
    leftCol.appendChild(b);
    leftBtns.push(b);
  });

  rightOrder.forEach((col) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'wire-node';
    b.style.background = col;
    b.textContent = '●';
    b.addEventListener('click', () => {
      if (selectedLeft < 0 || matched.has(col)) return;
      if (colors[selectedLeft] === col) {
        matched.add(col);
        leftBtns[selectedLeft].classList.add('done');
        b.classList.add('done');
        b.textContent = '✓';
        selectedLeft = -1;
        if (matched.size === colors.length) setTimeout(onDone, 220);
      }
    });
    rightCol.appendChild(b);
    rightBtns.push(b);
  });

  wrap.append(leftCol, rightCol);
  body.appendChild(wrap);
}

// 2. Swipe Card: drag slider across at steady speed (0.35s - 1.4s)
function renderSwipeTask(body, onDone) {
  body.innerHTML = `
    <p class="muted">Ziehe den Ausweis gleichmäßig von links nach rechts durch den Leser!</p>
    <input id="swipe-slider" class="swipe-slider" type="range" min="0" max="100" value="0" />
    <div id="swipe-msg" class="task-status">Bereit zum Durchziehen...</div>
  `;
  const slider = body.querySelector('#swipe-slider');
  const msg = body.querySelector('#swipe-msg');
  let startTime = 0;

  slider.addEventListener('input', () => {
    const val = Number(slider.value);
    if (val > 5 && startTime === 0) startTime = performance.now();
    if (val >= 98) {
      const elapsed = performance.now() - startTime;
      if (elapsed < 260) {
        msg.textContent = 'Zu schnell! Nochmal versuchen.';
        slider.value = '0';
        startTime = 0;
      } else if (elapsed > 1700) {
        msg.textContent = 'Zu langsam! Nochmal versuchen.';
        slider.value = '0';
        startTime = 0;
      } else {
        msg.textContent = 'Akzeptiert! ✓';
        slider.disabled = true;
        setTimeout(onDone, 250);
      }
    }
  });
}

// 3. Download / Upload Data
function renderDownloadTask(body, onDone) {
  body.innerHTML = `
    <p class="muted">Starte die Datenübertragung und warte bis 100%.</p>
    <div class="progress-track"><div id="dl-fill" class="progress-fill" style="width:0%"></div></div>
    <button id="dl-btn" class="btn primary" type="button">Übertragung starten</button>
  `;
  const fill = body.querySelector('#dl-fill');
  const btn = body.querySelector('#dl-btn');
  btn.addEventListener('click', () => {
    btn.disabled = true;
    let pct = 0;
    const timer = setInterval(() => {
      pct += 5;
      fill.style.width = `${Math.min(100, pct)}%`;
      btn.textContent = `Lade... ${Math.min(100, pct)}%`;
      if (pct >= 100) {
        clearInterval(timer);
        setTimeout(onDone, 200);
      }
    }, 110);
  });
}

// 4. Clear Asteroids: click 8 asteroid targets
function renderAsteroidsTask(body, onDone) {
  let remaining = 8;
  body.innerHTML = `
    <p class="muted">Schieße alle Asteroiden ab! Verbleibend: <strong id="ast-rem">8</strong></p>
    <div id="ast-field" class="ast-field"></div>
  `;
  const remEl = body.querySelector('#ast-rem');
  const field = body.querySelector('#ast-field');

  function spawnOne() {
    if (remaining <= 0) return;
    const rock = document.createElement('button');
    rock.type = 'button';
    rock.className = 'asteroid-btn';
    rock.textContent = '☄️';
    rock.style.left = `${10 + Math.random() * 76}%`;
    rock.style.top = `${10 + Math.random() * 72}%`;
    rock.addEventListener('click', () => {
      rock.remove();
      remaining--;
      remEl.textContent = String(remaining);
      if (remaining <= 0) setTimeout(onDone, 200);
      else spawnOne();
    });
    field.appendChild(rock);
  }
  spawnOne();
  spawnOne();
}

// 5. Unlock Keypad: click 1..10 in order
function renderKeypadTask(body, onDone) {
  const nums = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].sort(() => Math.random() - 0.5);
  let nextExpected = 1;
  body.innerHTML = `<p class="muted">Tippe die Zahlen von 1 bis 10 in der richtigen Reihenfolge!</p>`;
  const grid = document.createElement('div');
  grid.className = 'keypad-grid';

  for (const n of nums) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'keypad-btn';
    b.textContent = String(n);
    b.addEventListener('click', () => {
      if (n === nextExpected) {
        b.classList.add('done');
        b.disabled = true;
        nextExpected++;
        if (nextExpected > 10) setTimeout(onDone, 200);
      } else {
        b.classList.add('wrong');
        setTimeout(() => b.classList.remove('wrong'), 250);
      }
    });
    grid.appendChild(b);
  }
  body.appendChild(grid);
}

// 6. Prime Shields: toggle all red hexagons green
function renderShieldsTask(body, onDone) {
  const states = [false, true, false, false, true, false, false];
  body.innerHTML = `<p class="muted">Aktiviere alle roten Schild-Segmente!</p>`;
  const grid = document.createElement('div');
  grid.className = 'shields-grid';

  states.forEach((isOn, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'shield-hex' + (isOn ? ' on' : '');
    b.textContent = isOn ? '✓' : '!';
    b.addEventListener('click', () => {
      states[idx] = !states[idx];
      b.classList.toggle('on', states[idx]);
      b.textContent = states[idx] ? '✓' : '!';
      if (states.every(Boolean)) setTimeout(onDone, 220);
    });
    grid.appendChild(b);
  });
  body.appendChild(grid);
}

// 7. MedBay Scan
function renderMedScanTask(body, onDone) {
  body.innerHTML = `
    <p class="muted">Bio-Scan läuft – andere Spieler können deinen grünen Scan sehen!</p>
    <div class="progress-track"><div id="scan-fill" class="progress-fill green" style="width:0%"></div></div>
    <div id="scan-info" class="task-status">Scanne Crewmate-Signatur...</div>
  `;
  const fill = body.querySelector('#scan-fill');
  const info = body.querySelector('#scan-info');
  let pct = 0;
  const timer = setInterval(() => {
    pct += 4;
    fill.style.width = `${Math.min(100, pct)}%`;
    if (pct >= 100) {
      clearInterval(timer);
      info.textContent = 'Scan abgeschlossen: 100% Crewmate! ✓';
      setTimeout(onDone, 300);
    }
  }, 120);
}

// 8. Empty Trash Chute
function renderTrashTask(body, onDone) {
  body.innerHTML = `
    <p class="muted">Halte den Hebel gedrückt, bis die Müllschleuse leer ist!</p>
    <div class="progress-track"><div id="trash-fill" class="progress-fill" style="width:0%"></div></div>
    <button id="trash-btn" class="btn accent" type="button">Hebel gedrückt halten</button>
  `;
  const fill = body.querySelector('#trash-fill');
  const btn = body.querySelector('#trash-btn');
  let pct = 0;
  let timer = null;

  const start = () => {
    if (timer) return;
    timer = setInterval(() => {
      pct += 6;
      fill.style.width = `${Math.min(100, pct)}%`;
      if (pct >= 100) {
        clearInterval(timer);
        timer = null;
        btn.disabled = true;
        setTimeout(onDone, 200);
      }
    }, 90);
  };
  const stop = () => {
    clearInterval(timer);
    timer = null;
  };
  btn.addEventListener('mousedown', start);
  btn.addEventListener('touchstart', (e) => { e.preventDefault(); start(); });
  window.addEventListener('mouseup', stop, { once: false });
  btn.addEventListener('mouseleave', stop);
  btn.addEventListener('touchend', stop);
}

/**
 * Lights Sabotage Repair Panel (5 switches)
 */
export function openLightsFixPanel(containerEl, switches, { onToggle, onClose }) {
  containerEl.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'modal-head';
  header.innerHTML = `<h3>⚡ Sicherungskasten (Licht)</h3><button class="close-btn" type="button">&times;</button>`;
  header.querySelector('.close-btn').addEventListener('click', onClose);
  containerEl.appendChild(header);

  const body = document.createElement('div');
  body.className = 'task-body';
  body.innerHTML = `<p class="muted">Schalte alle 5 Sicherungen auf GRÜN, um das Licht wieder einzuschalten!</p>`;

  const row = document.createElement('div');
  row.className = 'switches-row';
  switches.forEach((isOn, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'switch-btn' + (isOn ? ' on' : '');
    b.textContent = isOn ? 'AN' : 'AUS';
    b.addEventListener('click', () => onToggle(idx));
    row.appendChild(b);
  });
  body.appendChild(row);
  containerEl.appendChild(body);
}

/**
 * Admin Room Live Player-Count Map
 */
export function openAdminMapPanel(containerEl, playersMap, { onClose }) {
  containerEl.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'modal-head';
  header.innerHTML = `<h3>🗺️ Admin-Karte (Live-Belegung)</h3><button class="close-btn" type="button">&times;</button>`;
  header.querySelector('.close-btn').addEventListener('click', onClose);
  containerEl.appendChild(header);

  const counts = new Map();
  for (const r of ROOMS) counts.set(r.id, 0);
  for (const p of playersMap.values()) {
    if (!p.alive) continue;
    const room = getRoomAt(p.x, p.y);
    if (room) counts.set(room.id, (counts.get(room.id) || 0) + 1);
  }

  const grid = document.createElement('div');
  grid.className = 'admin-grid';
  for (const r of ROOMS) {
    const c = counts.get(r.id) || 0;
    const card = document.createElement('div');
    card.className = 'admin-room' + (c > 0 ? ' occupied' : '');
    card.innerHTML = `<span>${r.name}</span><strong>${c > 0 ? '👤'.repeat(Math.min(5, c)) + ` (${c})` : 'Leer'}</strong>`;
    grid.appendChild(card);
  }
  containerEl.appendChild(grid);
}

/**
 * Impostor Sabotage Panel (Lights, Reactor, Doors)
 */
export function openSabotagePanel(containerEl, { onSabotage, onClose }) {
  containerEl.innerHTML = '';
  const header = document.createElement('div');
  header.className = 'modal-head';
  header.innerHTML = `<h3>🚨 Sabotage-Steuerung</h3><button class="close-btn" type="button">&times;</button>`;
  header.querySelector('.close-btn').addEventListener('click', onClose);
  containerEl.appendChild(header);

  const body = document.createElement('div');
  body.className = 'task-body';
  body.innerHTML = `<p class="muted">Wähle eine System-Sabotage oder verriegle Raumtüren für 10 Sekunden:</p>`;

  const sysRow = document.createElement('div');
  sysRow.className = 'btn-row';
  const btnLights = document.createElement('button');
  btnLights.type = 'button';
  btnLights.className = 'btn danger';
  btnLights.textContent = '⚡ Licht sabotieren';
  btnLights.addEventListener('click', () => { onSabotage('lights', null); onClose(); });

  const btnReactor = document.createElement('button');
  btnReactor.type = 'button';
  btnReactor.className = 'btn danger';
  btnReactor.textContent = '☢️ Reaktor-Kernschmelze (40s)';
  btnReactor.addEventListener('click', () => { onSabotage('reactor', null); onClose(); });

  sysRow.append(btnLights, btnReactor);
  body.appendChild(sysRow);

  const doorsTitle = document.createElement('p');
  doorsTitle.className = 'muted';
  doorsTitle.style.marginTop = '12px';
  doorsTitle.textContent = 'Türen sperren (10s):';
  body.appendChild(doorsTitle);

  const doorsRow = document.createElement('div');
  doorsRow.className = 'doors-grid';
  const doorRooms = [
    { id: 'cafeteria', name: 'Cafeteria' },
    { id: 'medbay', name: 'MedBay' },
    { id: 'security', name: 'Sicherheit' },
    { id: 'electrical', name: 'Elektrik' },
    { id: 'storage', name: 'Lager' }
  ];
  for (const dr of doorRooms) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'mini-btn';
    b.textContent = `🚪 ${dr.name}`;
    b.addEventListener('click', () => { onSabotage('doors', dr.id); onClose(); });
    doorsRow.appendChild(b);
  }
  body.appendChild(doorsRow);
  containerEl.appendChild(body);
}
