// Robotic Greenthumb – HUD, Build Drawer, Inspector, Battle Panel & Lobby UI Controller
// Pure Vanilla ES6+ Module

import {
  RESOURCES,
  BUILDINGS,
  BUILDING_CATEGORIES,
  ROBOT_TYPES,
  ROBOT_TYPE_IDS,
  TEAM_SLOTS,
  MAX_BUFFER,
  BASE_MAX_BUFFER
} from './constants.js';

const TICKER_RESOURCE_IDS = [
  'wood',
  'stone',
  'cement',
  'steel',
  'silicon',
  'electronics',
  'oil',
  'smallAmmo',
  'bigRocket'
];

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export class GameUI {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.activeCategory = BUILDING_CATEGORIES[0];
    this.drawerCollapsed = false;
    this.battleRobotCount = 2;
    this._lastInspectorSig = '';
    this._lastBuildSig = '';

    // Cache DOM refs
    this.el = {
      lobbyOverlay: document.getElementById('lobby-overlay'),
      lobbyHome: document.getElementById('lobby-home'),
      lobbyRoom: document.getElementById('lobby-room'),
      lobbyError: document.getElementById('lobby-error'),
      saveSlotsList: document.getElementById('save-slots-list'),
      roomCodeDisplay: document.getElementById('room-code-display'),
      roomMetaMode: document.getElementById('room-meta-mode'),
      roomMetaSize: document.getElementById('room-meta-size'),
      roomMetaSave: document.getElementById('room-meta-save'),
      rosterTeam1: document.getElementById('roster-team-1'),
      rosterTeam2: document.getElementById('roster-team-2'),
      roomStatus: document.getElementById('room-status'),
      btnStartMatch: document.getElementById('btn-start-match'),
      btnToggleVis: document.getElementById('btn-toggle-visibility'),

      gameScreen: document.getElementById('game-screen'),
      hudTimer: document.getElementById('hud-timer'),
      hudTeamBadge: document.getElementById('hud-team-badge'),
      resourceTicker: document.getElementById('resource-ticker'),
      btnToolAnalyze: document.getElementById('btn-tool-analyze'),
      btnToolBattle: document.getElementById('btn-tool-battle'),
      btnToolRoad: document.getElementById('btn-tool-road'),
      btnToolRemoveRoad: document.getElementById('btn-tool-remove-road'),
      btnMute: document.getElementById('btn-mute'),

      buildDrawer: document.getElementById('build-drawer'),
      btnToggleDrawer: document.getElementById('btn-toggle-drawer'),
      btnExpandDrawer: document.getElementById('btn-expand-drawer'),
      buildTabs: document.getElementById('build-tabs'),
      buildList: document.getElementById('build-list'),

      rightPanel: document.getElementById('right-panel'),
      rightPanelTitle: document.getElementById('right-panel-title'),
      rightPanelBody: document.getElementById('right-panel-body'),
      btnCloseInspector: document.getElementById('btn-close-inspector'),

      toolBanner: document.getElementById('tool-banner'),
      toolBannerText: document.getElementById('tool-banner-text'),
      btnCancelTool: document.getElementById('btn-cancel-tool'),

      toastContainer: document.getElementById('toast-container'),

      pauseModal: document.getElementById('pause-modal'),
      saveNameInput: document.getElementById('save-name-input'),
      victoryModal: document.getElementById('victory-modal'),
      victoryIcon: document.getElementById('victory-icon'),
      victoryTitle: document.getElementById('victory-title'),
      victorySubtitle: document.getElementById('victory-subtitle'),
      victoryStats: document.getElementById('victory-stats')
    };

    this._initResourceTicker();
    this._initBuildTabs();
    this._bindStaticButtons();
  }

  _bindStaticButtons() {
    this.el.btnToggleDrawer?.addEventListener('click', () => this.setDrawerCollapsed(true));
    this.el.btnExpandDrawer?.addEventListener('click', () => this.setDrawerCollapsed(false));
    this.el.btnCloseInspector?.addEventListener('click', () => {
      this.cb.onCloseInspector?.();
    });
    this.el.btnCancelTool?.addEventListener('click', () => {
      this.cb.onCancelTool?.();
    });
  }

  _initResourceTicker() {
    if (!this.el.resourceTicker) return;
    this.el.resourceTicker.innerHTML = '';
    this._tickerVals = {};

    for (const id of TICKER_RESOURCE_IDS) {
      const def = RESOURCES[id];
      if (!def) continue;
      const chip = document.createElement('div');
      chip.className = 'rg-res-chip';
      chip.title = def.name;
      chip.innerHTML = `
        <span class="rg-res-dot" style="background:${def.color}"></span>
        <span class="rg-res-label">${escapeHtml(def.name)}</span>
        <span class="rg-res-val">0.0</span>
      `;
      this._tickerVals[id] = chip.querySelector('.rg-res-val');
      this.el.resourceTicker.appendChild(chip);
    }
  }

  _initBuildTabs() {
    if (!this.el.buildTabs) return;
    this.el.buildTabs.innerHTML = '';
    for (const cat of BUILDING_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `rg-tab-btn${cat === this.activeCategory ? ' active' : ''}`;
      btn.textContent = cat;
      btn.dataset.cat = cat;
      btn.addEventListener('click', () => {
        this.activeCategory = cat;
        this._lastBuildSig = '';
        for (const child of this.el.buildTabs.children) {
          child.classList.toggle('active', child.dataset.cat === cat);
        }
        this.cb.onCategoryChange?.(cat);
      });
      this.el.buildTabs.appendChild(btn);
    }
  }

  setDrawerCollapsed(collapsed) {
    this.drawerCollapsed = Boolean(collapsed);
    this.el.buildDrawer?.classList.toggle('collapsed', this.drawerCollapsed);
    this.el.btnExpandDrawer?.classList.toggle('hidden', !this.drawerCollapsed);
  }

  showLobby(inRoom = false) {
    document.body.classList.remove('rg-in-game');
    this.el.lobbyOverlay?.classList.remove('hidden');
    this.el.gameScreen?.classList.add('hidden');
    this.el.lobbyHome?.classList.toggle('hidden', inRoom);
    this.el.lobbyRoom?.classList.toggle('hidden', !inRoom);
    this.hidePauseModal();
    this.hideVictoryModal();
  }

  showGame() {
    document.body.classList.add('rg-in-game');
    this.el.lobbyOverlay?.classList.add('hidden');
    this.el.gameScreen?.classList.remove('hidden');
    this.hidePauseModal();
    this.hideVictoryModal();
  }

  setLobbyError(msg) {
    if (this.el.lobbyError) {
      this.el.lobbyError.textContent = msg || '';
    }
  }

  setMuteIcon(muted) {
    if (!this.el.btnMute) return;
    this.el.btnMute.innerHTML = muted
      ? '<i class="fa-solid fa-volume-xmark"></i>'
      : '<i class="fa-solid fa-volume-high"></i>';
  }

  // --------------------------------------------------------------------------
  // Lobby: Saved Games & Multiplayer Room Roster
  // --------------------------------------------------------------------------
  renderSaveSlots(saves = [], handlers = {}) {
    const container = this.el.saveSlotsList;
    if (!container) return;

    if (!saves.length) {
      container.innerHTML = '<div class="rg-save-empty">No saved games yet. Save any match from the top HUD bar.</div>';
      return;
    }

    container.innerHTML = '';
    for (const slot of saves) {
      const card = document.createElement('div');
      card.className = 'rg-save-card';
      const dateStr = slot.savedAt ? new Date(slot.savedAt).toLocaleString() : 'Unknown date';
      const meta = `${slot.mode || '1v1'} · ${slot.mapSize || 'medium'} · ${formatTime(slot.simTime || 0)} · ${dateStr}`;

      card.innerHTML = `
        <div class="rg-save-meta">
          <span class="rg-save-name">${escapeHtml(slot.name || 'Saved Match')}</span>
          <span class="rg-save-info">${escapeHtml(meta)}</span>
        </div>
        <div class="rg-save-actions">
          <button class="gt-btn sm primary" data-act="solo" type="button"><i class="fa-solid fa-play"></i> Load Solo</button>
          <button class="gt-btn sm" data-act="host" type="button"><i class="fa-solid fa-globe"></i> Host in Lobby</button>
          <button class="gt-btn sm ghost" data-act="export" type="button" title="Export JSON"><i class="fa-solid fa-download"></i></button>
          <button class="gt-btn sm danger" data-act="delete" type="button" title="Delete"><i class="fa-solid fa-trash"></i></button>
        </div>
      `;

      card.querySelector('[data-act="solo"]').addEventListener('click', () => handlers.onLoadSolo?.(slot.id));
      card.querySelector('[data-act="host"]').addEventListener('click', () => handlers.onHostSave?.(slot.id));
      card.querySelector('[data-act="export"]').addEventListener('click', () => handlers.onExport?.(slot.id));
      card.querySelector('[data-act="delete"]').addEventListener('click', () => handlers.onDelete?.(slot.id));
      container.appendChild(card);
    }
  }

  renderLobbyRoom(lobbyState, handlers = {}) {
    if (!lobbyState) return;
    if (this.el.roomCodeDisplay) this.el.roomCodeDisplay.textContent = lobbyState.code || '-----';
    if (this.el.roomMetaMode) this.el.roomMetaMode.textContent = lobbyState.settings?.mode || '1v1';
    if (this.el.roomMetaSize) this.el.roomMetaSize.textContent = `Map: ${lobbyState.settings?.mapSize || 'medium'}`;
    if (this.el.roomMetaSave) {
      this.el.roomMetaSave.classList.toggle('hidden', !lobbyState.settings?.savedGameMeta);
    }

    if (this.el.btnToggleVis) {
      this.el.btnToggleVis.classList.toggle('hidden', !lobbyState.isHost);
      const isPub = handlers.isPublic !== false;
      this.el.btnToggleVis.innerHTML = isPub
        ? '<i class="fa-solid fa-earth-americas"></i> Public'
        : '<i class="fa-solid fa-lock"></i> Private';
    }

    if (this.el.btnStartMatch) {
      this.el.btnStartMatch.classList.toggle('hidden', !lobbyState.isHost);
    }

    const renderTeam = (teamNum, targetEl) => {
      if (!targetEl) return;
      targetEl.innerHTML = '';
      const seats = (lobbyState.seats || []).filter(s => s.team === teamNum);
      for (const s of seats) {
        const row = document.createElement('div');
        row.className = 'rg-roster-slot';
        const isMe = s.seat === lobbyState.mySeat;
        const name = s.occupied ? (s.name || s.label) : 'Open Seat';
        const tag = s.isHost ? 'Host' : (s.isBot ? 'CPU' : (s.occupied ? (isMe ? 'You' : 'Player') : 'Empty'));

        row.innerHTML = `
          <div class="rg-roster-slot-left">
            <span class="rg-seat-dot" style="background:${s.color}"></span>
            <span class="rg-seat-name">${escapeHtml(name)}</span>
          </div>
          <div class="gt-btn-row" style="gap:6px;align-items:center;">
            <span class="rg-seat-tag${s.isBot ? ' bot' : ''}">${tag}</span>
          </div>
        `;

        if (lobbyState.isHost && !s.isHost) {
          const actions = row.querySelector('.gt-btn-row');
          const botBtn = document.createElement('button');
          botBtn.type = 'button';
          botBtn.className = 'gt-btn sm ghost';
          botBtn.textContent = s.isBot ? 'Open' : '+ Bot';
          botBtn.addEventListener('click', () => handlers.onToggleBot?.(s.seat, !s.isBot));
          actions.appendChild(botBtn);
        }
        targetEl.appendChild(row);
      }
    };

    renderTeam(1, this.el.rosterTeam1);
    renderTeam(2, this.el.rosterTeam2);

    if (this.el.roomStatus) {
      const filled = (lobbyState.seats || []).filter(s => s.occupied).length;
      const total = (lobbyState.seats || []).length;
      this.el.roomStatus.textContent = lobbyState.isHost
        ? `${filled}/${total} seats filled. Empty seats will auto-fill with CPU when you start.`
        : `Connected to room ${lobbyState.code}. Waiting for Host to start...`;
    }
  }

  // --------------------------------------------------------------------------
  // In-Game Top Bar, Build Drawer & Inspector / Battle Panel
  // --------------------------------------------------------------------------
  updateHUD(sim, viewState) {
    if (!sim) return;
    const seat = viewState.mySeat ?? 0;

    // Mode / Timer pill
    if (this.el.hudTimer) {
      this.el.hudTimer.textContent = `${sim.mode || '1v1'} · ${formatTime(sim.simTime || 0)}`;
    }

    // Team badge
    const slots = TEAM_SLOTS[sim.mode || '1v1'] || TEAM_SLOTS['1v1'];
    const slot = slots[seat] || slots[0];
    if (this.el.hudTeamBadge && slot) {
      this.el.hudTeamBadge.textContent = `${slot.label} · T${slot.team}`;
      this.el.hudTeamBadge.style.background = slot.color;
    }

    // Resource ticker
    const res = sim.getBaseResources ? sim.getBaseResources(seat) : {};
    for (const id of TICKER_RESOURCE_IDS) {
      const el = this._tickerVals?.[id];
      if (el) {
        el.textContent = Number(res[id] || 0).toFixed(1);
      }
    }

    // Tool button active classes
    const tool = viewState.tool || 'analyze';
    this.el.btnToolAnalyze?.classList.toggle('active', tool === 'analyze');
    this.el.btnToolBattle?.classList.toggle('battle-active', tool === 'battle');
    this.el.btnToolRoad?.classList.toggle('road-active', tool === 'road');
    this.el.btnToolRemoveRoad?.classList.toggle('battle-active', tool === 'removeRoad');
    this.el.btnToolRemoveRoad?.classList.toggle('remove-road-active', tool === 'removeRoad');

    // Tool banner
    if (viewState.bannerText) {
      this.el.toolBanner?.classList.remove('hidden');
      if (this.el.toolBannerText) this.el.toolBannerText.textContent = viewState.bannerText;
    } else {
      this.el.toolBanner?.classList.add('hidden');
    }

    // Build Drawer cards
    this._updateBuildList(sim, viewState, res);

    // Right Panel (Battle Tool or Inspector)
    this._updateRightPanel(sim, viewState);
  }

  _updateBuildList(sim, viewState, res) {
    if (!this.el.buildList) return;
    const cat = this.activeCategory;
    const selectedType = viewState.tool === 'build' ? viewState.buildType : null;

    // Build a cheap signature so we only rebuild DOM when affordability or selection changes
    const defs = Object.values(BUILDINGS).filter(d => d.category === cat);
    const sig = cat + '|' + (selectedType || '') + '|' + defs.map(d => {
      const ok = Object.entries(d.cost || {}).every(([k, v]) => (res[k] || 0) >= v - 0.001);
      return `${d.id}:${ok ? 1 : 0}`;
    }).join(',');

    if (sig === this._lastBuildSig) return;
    this._lastBuildSig = sig;

    this.el.buildList.innerHTML = '';
    for (const def of defs) {
      const costEntries = Object.entries(def.cost || {});
      const affordable = costEntries.every(([k, v]) => (res[k] || 0) >= v - 0.001);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `rg-build-card${selectedType === def.id ? ' selected' : ''}${affordable ? '' : ' unaffordable'}`;

      const costHtml = costEntries.map(([k, v]) => {
        const rDef = RESOURCES[k];
        const missing = (res[k] || 0) < v - 0.001;
        return `<span class="rg-cost-pill${missing ? ' missing' : ''}">
          <span class="rg-res-dot" style="background:${rDef?.color || '#fff'}"></span>
          ${v.toFixed(1)} ${escapeHtml(rDef?.name || k)}
        </span>`;
      }).join('');

      card.innerHTML = `
        <div class="rg-build-card-top">
          <span class="rg-build-name">${escapeHtml(def.name)}</span>
          <span class="rg-footprint-tag">${def.w}×${def.h}</span>
        </div>
        <div class="rg-build-desc">${escapeHtml(def.description)}</div>
        <div class="rg-cost-row">${costHtml}</div>
      `;

      card.addEventListener('click', () => {
        this.cb.onSelectBuild?.(def.id);
      });
      this.el.buildList.appendChild(card);
    }
  }

  _updateRightPanel(sim, viewState) {
    const panel = this.el.rightPanel;
    const body = this.el.rightPanelBody;
    const title = this.el.rightPanelTitle;
    if (!panel || !body || !title) return;

    if (viewState.tool === 'battle') {
      panel.classList.remove('hidden');
      title.innerHTML = '<i class="fa-solid fa-crosshairs"></i> Battle Tool';
      this._renderBattlePanel(sim, viewState, body);
      return;
    }

    const b = viewState.selectedBuildingId != null
      ? sim.getBuilding?.(viewState.selectedBuildingId)
      : null;

    if (!b || b.destroyed || b.hp <= 0) {
      panel.classList.add('hidden');
      this._lastInspectorSig = '';
      return;
    }

    panel.classList.remove('hidden');
    const def = BUILDINGS[b.type] || { name: b.type, maxHp: 300 };
    title.textContent = def.name;
    this._renderBuildingInspector(sim, viewState, b, def, body);
  }

  _renderBuildingInspector(sim, viewState, b, def, body) {
    const isOwn = b.owner === viewState.mySeat;
    const isComplete = b.completed || b.state === 'active' || (b.buildProgress ?? 0) >= 1;
    const maxHp = b.maxHp || def.maxHp || 300;
    const hp = Math.max(0, Math.round(b.hp ?? maxHp));
    const prog = Math.round(Math.max(0, Math.min(1, b.buildProgress ?? 0)) * 100);
    const maxBuf = b.type === 'base' ? BASE_MAX_BUFFER : MAX_BUFFER;

    const inKeys = Object.keys(b.inputs || {});
    const outKeys = Object.keys(b.outputs || {});
    const ioSig = inKeys.map(k => `${k}:${Number(b.inputs[k] || 0).toFixed(1)}`).join(',') + '|' +
                  outKeys.map(k => `${k}:${Number(b.outputs[k] || 0).toFixed(1)}`).join(',');

    const sig = `B|${b.id}|${hp}|${prog}|${b.priority}|${b.robotQueueType || ''}|${ioSig}|${isOwn}`;
    if (sig === this._lastInspectorSig) return;
    this._lastInspectorSig = sig;

    const hpPct = Math.round((hp / maxHp) * 100);
    const hpClass = hpPct > 50 ? '' : (hpPct > 25 ? ' hp-mid' : ' hp-low');

    let html = `
      <div class="rg-insp-section">
        <div class="rg-stat-row">
          <span class="rg-insp-label">Integrity</span>
          <span>${hp} / ${maxHp} HP</span>
        </div>
        <div class="rg-bar-track"><div class="rg-bar-fill${hpClass}" style="width:${hpPct}%"></div></div>
        ${!isComplete ? `
          <div class="rg-stat-row" style="margin-top:4px;">
            <span class="rg-insp-label">Construction</span>
            <span>${prog}%</span>
          </div>
          <div class="rg-bar-track"><div class="rg-bar-fill build" style="width:${prog}%"></div></div>
        ` : ''}
      </div>
    `;

    if (isOwn) {
      // Inputs / Outputs decimal readout
      if (inKeys.length > 0 || outKeys.length > 0) {
        html += `<div class="rg-insp-section"><span class="rg-insp-label">Buffers (0.0 – ${maxBuf.toFixed(1)})</span><div class="rg-io-grid">`;
        for (const k of inKeys) {
          const rDef = RESOURCES[k];
          html += `
            <div class="rg-io-row">
              <span class="rg-io-left"><span class="rg-res-dot" style="background:${rDef?.color || '#fff'}"></span>In: ${escapeHtml(rDef?.name || k)}</span>
              <strong>${Number(b.inputs[k] || 0).toFixed(1)}</strong>
            </div>`;
        }
        for (const k of outKeys) {
          const rDef = RESOURCES[k];
          html += `
            <div class="rg-io-row">
              <span class="rg-io-left"><span class="rg-res-dot" style="background:${rDef?.color || '#fff'}"></span>Out: ${escapeHtml(rDef?.name || k)}</span>
              <strong>${Number(b.outputs[k] || 0).toFixed(1)}</strong>
            </div>`;
        }
        html += `</div></div>`;
      }

      // Priority 1-5 selector
      const prio = b.priority ?? 3;
      html += `
        <div class="rg-insp-section">
          <span class="rg-insp-label">Supply Priority (1 Low – 5 Critical)</span>
          <div class="rg-priority-row">
            ${[1, 2, 3, 4, 5].map(p => `<button type="button" class="rg-prio-btn${prio === p ? ' active' : ''}" data-prio="${p}">${p}</button>`).join('')}
          </div>
        </div>
      `;

      // Robot Factory class selector
      if (b.type === 'robotFactory') {
        const curRobot = b.robotQueueType || 'carrier';
        html += `
          <div class="rg-insp-section">
            <span class="rg-insp-label">Robot Production</span>
            <div class="rg-robot-grid">
              ${ROBOT_TYPE_IDS.map(rid => {
                const rd = ROBOT_TYPES[rid];
                return `<button type="button" class="rg-robot-btn${curRobot === rid ? ' active' : ''}" data-robot="${rid}">
                  <span class="rg-res-dot" style="background:${rd.color}"></span>${escapeHtml(rd.name)}
                </button>`;
              }).join('')}
            </div>
          </div>
        `;
      }

      // Rocket Station Big Rocket Launch
      if (b.type === 'rocketStation') {
        const ready = isComplete && Number(b.inputs?.bigRocket || 0) >= 1.0;
        html += `
          <div class="rg-insp-section">
            <span class="rg-insp-label">Strategic Warhead (20-Tile Range)</span>
            <button type="button" class="rg-act-btn primary" data-act="fireRocket" ${ready ? '' : 'disabled'}>
              <i class="fa-solid fa-rocket"></i> ${ready ? 'Fire Big Rocket' : 'Needs 1.0 Big Rocket'}
            </button>
          </div>
        `;
      }

      // Deconstruct & Instadestroy (non-Base)
      if (b.type !== 'base') {
        html += `
          <div class="rg-insp-section">
            <span class="rg-insp-label">Demolition</span>
            <div class="rg-action-stack">
              <button type="button" class="rg-act-btn warn" data-act="deconstruct">
                <i class="fa-solid fa-recycle"></i> Deconstruct (50% Refund)
              </button>
              <button type="button" class="rg-act-btn danger" data-act="instadestroy">
                <i class="fa-solid fa-burst"></i> Instadestroy (45s Powder)
              </button>
            </div>
          </div>
        `;
      }
    } else {
      html += `
        <div class="rg-insp-section">
          <span class="rg-insp-label">Intel</span>
          <div class="rg-build-desc">${escapeHtml(def.description || 'Hostile structure.')}</div>
        </div>
      `;
    }

    body.innerHTML = html;

    // Bind events
    body.querySelectorAll('[data-prio]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.cb.onSetPriority?.(b.id, Number(btn.dataset.prio));
      });
    });
    body.querySelectorAll('[data-robot]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.cb.onSetRobotType?.(b.id, btn.dataset.robot);
      });
    });
    body.querySelector('[data-act="fireRocket"]')?.addEventListener('click', () => {
      this.cb.onStartRocketTargeting?.(b.id);
    });
    body.querySelector('[data-act="deconstruct"]')?.addEventListener('click', () => {
      this.cb.onDeconstruct?.(b.id);
    });
    body.querySelector('[data-act="instadestroy"]')?.addEventListener('click', () => {
      this.cb.onInstadestroy?.(b.id);
    });
  }

  _renderBattlePanel(sim, viewState, body) {
    const reach = viewState.battleReach || { stations: [], totalAvailableRobots: 0 };
    const targetsObj = viewState.battleTargets || { targets: [], availableRobots: 0 };
    const targets = targetsObj.targets || [];
    const selectedId = viewState.selectedTargetId;

    const selectedTarget = targets.find(t => t.buildingId === selectedId) || targets[0] || null;
    const maxRobots = selectedTarget ? selectedTarget.availableRobots : (reach.totalAvailableRobots || 0);
    if (maxRobots > 0 && this.battleRobotCount > maxRobots) this.battleRobotCount = maxRobots;
    if (this.battleRobotCount < 1) this.battleRobotCount = 1;

    const sig = `BAT|${reach.stations.length}|${reach.totalAvailableRobots}|${selectedTarget?.buildingId || ''}|${this.battleRobotCount}|` +
      targets.map(t => `${t.buildingId}:${Math.round(t.building.hp)}:${t.availableRobots}`).join(',');

    if (sig === this._lastInspectorSig) return;
    this._lastInspectorSig = sig;

    let html = `
      <div class="rg-insp-section">
        <div class="rg-stat-row">
          <span class="rg-insp-label">Military Stations</span>
          <strong>${reach.stations.length}</strong>
        </div>
        <div class="rg-stat-row">
          <span class="rg-insp-label">Ready Battle Robots</span>
          <strong>${reach.totalAvailableRobots}</strong>
        </div>
      </div>
    `;

    if (targets.length === 0) {
      html += `
        <div class="rg-insp-section">
          <div class="rg-build-desc">
            No enemy buildings within 10 tiles of your active Military Stations. Build a Military Station closer to the frontline!
          </div>
        </div>
      `;
      body.innerHTML = html;
      return;
    }

    html += `<div class="rg-insp-section"><span class="rg-insp-label">Targets in 10-Tile Reach (${targets.length})</span>`;
    for (const t of targets) {
      const b = t.building;
      const def = BUILDINGS[b.type] || { name: b.type, maxHp: 300 };
      const isSel = selectedTarget && selectedTarget.buildingId === t.buildingId;
      html += `
        <div class="rg-target-card${isSel ? ' selected' : ''}" data-target-id="${t.buildingId}">
          <div class="rg-stat-row">
            <strong>${escapeHtml(def.name)}</strong>
            <span>${Math.round(b.hp)} HP</span>
          </div>
          <div class="rg-stat-row" style="font-size:11px;color:var(--gt-muted);">
            <span>Dist: ${t.distance.toFixed(1)} tiles</span>
            <span>${t.availableRobots} bots in range</span>
          </div>
        </div>
      `;
    }
    html += `</div>`;

    const canAttack = selectedTarget && selectedTarget.availableRobots > 0;
    const sliderMax = Math.max(1, selectedTarget ? selectedTarget.availableRobots : 1);
    const countVal = Math.min(sliderMax, Math.max(1, this.battleRobotCount));

    html += `
      <div class="rg-insp-section">
        <span class="rg-insp-label">Dispatch Squad Size</span>
        <div class="rg-slider-row">
          <input id="battle-count-slider" type="range" min="1" max="${sliderMax}" value="${countVal}" ${canAttack ? '' : 'disabled'} />
          <strong id="battle-count-val">${countVal}</strong>
        </div>
        <button id="btn-dispatch-attack" type="button" class="rg-act-btn danger" ${canAttack ? '' : 'disabled'}>
          <i class="fa-solid fa-crosshairs"></i> Attack Target (${countVal} Robot${countVal > 1 ? 's' : ''})
        </button>
      </div>
    `;

    body.innerHTML = html;

    body.querySelectorAll('[data-target-id]').forEach(card => {
      card.addEventListener('click', () => {
        this.cb.onSelectBattleTarget?.(Number(card.dataset.targetId));
      });
    });

    const slider = body.querySelector('#battle-count-slider');
    const valEl = body.querySelector('#battle-count-val');
    const atkBtn = body.querySelector('#btn-dispatch-attack');

    slider?.addEventListener('input', () => {
      this.battleRobotCount = Number(slider.value);
      if (valEl) valEl.textContent = String(this.battleRobotCount);
      if (atkBtn) {
        atkBtn.innerHTML = `<i class="fa-solid fa-crosshairs"></i> Attack Target (${this.battleRobotCount} Robot${this.battleRobotCount > 1 ? 's' : ''})`;
      }
    });

    atkBtn?.addEventListener('click', () => {
      if (selectedTarget) {
        this.cb.onDispatchAttack?.(selectedTarget.buildingId, this.battleRobotCount);
      }
    });
  }

  // --------------------------------------------------------------------------
  // Modals & Toasts
  // --------------------------------------------------------------------------
  showPauseModal() {
    this.el.pauseModal?.classList.remove('hidden');
  }

  hidePauseModal() {
    this.el.pauseModal?.classList.add('hidden');
  }

  showVictoryModal({ won, winnerTeam, simTime, buildingsCount }) {
    if (!this.el.victoryModal) return;
    this.el.victoryModal.classList.remove('hidden');
    if (this.el.victoryIcon) {
      this.el.victoryIcon.innerHTML = won
        ? '<i class="fa-solid fa-trophy"></i>'
        : '<i class="fa-solid fa-skull"></i>';
      this.el.victoryIcon.style.color = won ? 'var(--gt-gold)' : '#ef4444';
    }
    if (this.el.victoryTitle) {
      this.el.victoryTitle.textContent = won ? 'Victory!' : 'Defeat';
    }
    if (this.el.victorySubtitle) {
      this.el.victorySubtitle.textContent = won
        ? `Team ${winnerTeam} secured the island and neutralized all enemy Main Bases.`
        : `Team ${winnerTeam} claimed the island. Your Main Base was destroyed.`;
    }
    if (this.el.victoryStats) {
      this.el.victoryStats.innerHTML = `
        <div class="rg-vstat">
          <div class="rg-vstat-val">${formatTime(simTime)}</div>
          <div class="rg-vstat-lbl">Match Duration</div>
        </div>
        <div class="rg-vstat">
          <div class="rg-vstat-val">${buildingsCount}</div>
          <div class="rg-vstat-lbl">Active Structures</div>
        </div>
      `;
    }
  }

  hideVictoryModal() {
    this.el.victoryModal?.classList.add('hidden');
  }

  toast(message, kind = 'info') {
    if (!this.el.toastContainer || !message) return;
    const t = document.createElement('div');
    t.className = `rg-toast${kind ? ' ' + kind : ''}`;
    t.textContent = message;
    this.el.toastContainer.appendChild(t);
    setTimeout(() => {
      t.remove();
    }, 2800);
  }
}
