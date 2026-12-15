// Robotic Greenthumb – Main Controller (Fixed-Timestep Sim, Controls, Networking & Save/Load)
// Pure Vanilla ES6+ Module

import {
  TICK_DT,
  BUILDINGS,
  TEAM_SLOTS,
  ROCKET_RANGE_TILES,
  getBuildingDoorTile,
  getRotatedFootprint
} from './constants.js';
import { GameSimulation } from './simulation.js';
import {
  getMilitaryReach,
  getEnemyTargetsInReach,
  dispatchBattleAttack,
  fireBigRocket
} from './combat.js';
import { RoboticAI } from './ai.js';
import { RoboticNetClient } from './net.js';
import {
  listSaves,
  saveSlot,
  loadSlot,
  deleteSlot,
  exportSaveJson,
  parseImportedSave
} from './storage.js';
import { GameRenderer } from './renderer.js';
import { GameUI } from './ui.js';

// ============================================================================
// Lightweight Procedural Sound Effects (Web Audio, Zero External Files)
// ============================================================================
class SoundFX {
  constructor() {
    this.muted = false;
    this.ctx = null;
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx && typeof AudioContext !== 'undefined') {
      this.ctx = new AudioContext();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  play(kind) {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'build') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(240, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.09);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.start(now); osc.stop(now + 0.12);
    } else if (kind === 'road') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.07);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.start(now); osc.stop(now + 0.1);
    } else if (kind === 'rocket') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(160, now);
      osc.frequency.exponentialRampToValueAtTime(55, now + 0.35);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.start(now); osc.stop(now + 0.4);
    } else if (kind === 'capture') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.setValueAtTime(587, now + 0.09);
      osc.frequency.setValueAtTime(784, now + 0.18);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
      osc.start(now); osc.stop(now + 0.34);
    } else if (kind === 'error') {
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(170, now);
      osc.frequency.linearRampToValueAtTime(120, now + 0.1);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      osc.start(now); osc.stop(now + 0.13);
    }
  }
}

// ============================================================================
// Main Game Application Controller
// ============================================================================
class RoboticGreenthumbApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new GameRenderer(this.canvas);
    this.sfx = new SoundFX();

    this.sim = null;
    this.ais = new Map();
    this.net = null;
    this.isMultiplayer = false;
    this.isHost = true;
    this.pendingHostedSave = null;

    this.mySeat = 0;
    this.myTeam = 1;
    this.victoryShown = false;

    // Interactive tool & camera state
    this.viewState = {
      mySeat: 0,
      myTeam: 1,
      tool: 'analyze', // 'analyze' | 'build' | 'road' | 'removeRoad' | 'battle' | 'rocket'
      buildType: null,
      buildRot: 0,
      ghostTile: null,
      ghostNudged: false,
      ghostValid: false,
      ghostDoorConnected: false,
      roadStart: null,
      roadPath: [],
      roadCost: 0,
      selectedBuildingId: null,
      battleReach: null,
      battleTargets: null,
      selectedTargetId: null,
      rocketSourceBuilding: null,
      hoverTile: null,
      bannerText: ''
    };

    this.keys = new Set();
    this.drag = {
      active: false,
      button: -1,
      startX: 0,
      startY: 0,
      lastX: 0,
      lastY: 0,
      moved: false
    };
    this.roadRemoveDrag = {
      active: false,
      lastKey: null
    };

    this._rafId = null;
    this._lastFrameMs = 0;
    this._simAccum = 0;
    this._hudAccum = 0;
    this._netSnapAccum = 0;
    this._handledEventCount = 0;

    this.ui = new GameUI({
      onSelectBuild: (typeId) => this.selectBuildTool(typeId),
      onCategoryChange: () => this.refreshHUD(),
      onCloseInspector: () => {
        this.viewState.selectedBuildingId = null;
        if (this.viewState.tool === 'battle') this.setTool('analyze');
        this.refreshHUD();
      },
      onCancelTool: () => this.setTool('analyze'),
      onSetPriority: (buildingId, priority) => {
        this.dispatchCommand({ type: 'setPriority', buildingId, priority });
      },
      onSetRobotType: (buildingId, robotType) => {
        this.dispatchCommand({ type: 'setRobotProduction', buildingId, robotType });
      },
      onDeconstruct: (buildingId) => {
        this.dispatchCommand({ type: 'deconstruct', buildingId });
        this.viewState.selectedBuildingId = null;
      },
      onInstadestroy: (buildingId) => {
        this.dispatchCommand({ type: 'instadestroy', buildingId });
        this.viewState.selectedBuildingId = null;
      },
      onStartRocketTargeting: (buildingId) => {
        const b = this.sim?.getBuilding(buildingId);
        if (!b) return;
        this.viewState.tool = 'rocket';
        this.viewState.rocketSourceBuilding = b;
        this.viewState.bannerText = 'Rocket Targeting: Click an enemy building within 20 tiles to launch Big Rocket.';
        this.refreshHUD();
      },
      onSelectBattleTarget: (targetId) => {
        this.viewState.selectedTargetId = targetId;
        this.refreshHUD();
      },
      onDispatchAttack: (targetBuildingId, count) => {
        this.dispatchCommand({ type: 'battleAttack', targetBuildingId, count });
      }
    });

    this._bindLobbyControls();
    this._bindHudControls();
    this._bindCanvasControls();
    this._bindKeyboardControls();
    this._refreshSaveList();

    // Prefill room code if opened via ?code=XXXXX invite link
    if (window.GTMenu && typeof window.GTMenu.prefillCodeFromUrl === 'function') {
      window.GTMenu.prefillCodeFromUrl('join-code-input');
    }

    this.ui.showLobby(false);
    this._startLoop();
  }

  // --------------------------------------------------------------------------
  // Lobby & Saved Games Wiring
  // --------------------------------------------------------------------------
  _bindLobbyControls() {
    const nameInput = document.getElementById('player-name-input');
    const savedName = localStorage.getItem('gt_rg_player_name') || '';
    if (nameInput && savedName) nameInput.value = savedName;
    nameInput?.addEventListener('change', () => {
      localStorage.setItem('gt_rg_player_name', nameInput.value.trim());
    });

    document.getElementById('btn-start-solo')?.addEventListener('click', () => {
      const mode = document.getElementById('solo-mode')?.value || '1v1';
      const mapSize = document.getElementById('solo-map-size')?.value || 'medium';
      const difficulty = document.getElementById('solo-difficulty')?.value || 'medium';
      this.startSoloMatch({ mode, mapSize, difficulty });
    });

    document.getElementById('btn-create-room')?.addEventListener('click', () => {
      const mode = document.getElementById('mp-mode')?.value || '1v1';
      const mapSize = document.getElementById('mp-map-size')?.value || 'medium';
      const isPublic = (document.getElementById('mp-visibility')?.value || 'public') === 'public';
      this.pendingHostedSave = null;
      this._createMultiplayerRoom({ mode, mapSize, isPublic });
    });

    document.getElementById('btn-join-room')?.addEventListener('click', () => {
      const code = (document.getElementById('join-code-input')?.value || '').trim().toUpperCase();
      this._joinMultiplayerRoom(code);
    });

    document.getElementById('join-code-input')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const code = e.target.value.trim().toUpperCase();
        this._joinMultiplayerRoom(code);
      }
    });

    // Copy Code / Link buttons
    document.getElementById('btn-copy-code')?.addEventListener('click', (e) => {
      const code = this.net?.code || '';
      if (!code) return;
      if (window.GTMenu?.copyText) {
        window.GTMenu.copyText(code, e.currentTarget, 'Copied!');
      } else {
        navigator.clipboard?.writeText(code).catch(() => {});
      }
    });

    if (window.GTMenu?.bindCopyLink) {
      window.GTMenu.bindCopyLink('btn-copy-link', () => this.net?.code || '');
    } else {
      document.getElementById('btn-copy-link')?.addEventListener('click', () => {
        const code = this.net?.code || '';
        if (!code) return;
        const url = `${location.origin}${location.pathname}?code=${encodeURIComponent(code)}`;
        navigator.clipboard?.writeText(url).catch(() => {});
      });
    }

    document.getElementById('btn-toggle-visibility')?.addEventListener('click', () => {
      if (!this.net || !this.net.isHost) return;
      this.net.setPublic(!this.net.isPublic);
      this._renderCurrentLobby();
    });

    document.getElementById('btn-leave-room')?.addEventListener('click', () => {
      this._leaveMultiplayer();
      this.ui.showLobby(false);
    });

    document.getElementById('btn-start-match')?.addEventListener('click', () => {
      this._hostStartMultiplayerMatch();
    });

    // Import .json save
    const importInput = document.getElementById('import-save-file');
    document.getElementById('btn-import-save')?.addEventListener('click', () => {
      importInput?.click();
    });
    importInput?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = parseImportedSave(String(reader.result || ''));
          if (!parsed || !parsed.state) {
            this.ui.setLobbyError('Invalid save file format.');
            return;
          }
          saveSlot(parsed.name || file.name.replace(/\.json$/i, ''), parsed.state);
          this._refreshSaveList();
          this.ui.setLobbyError('');
        } catch (err) {
          this.ui.setLobbyError(err?.message || 'Failed to import save file.');
        }
      };
      reader.readAsText(file);
      importInput.value = '';
    });
  }

  _getPlayerName() {
    const val = document.getElementById('player-name-input')?.value?.trim();
    return val || 'Commander';
  }

  _refreshSaveList() {
    const saves = listSaves();
    this.ui.renderSaveSlots(saves, {
      onLoadSolo: (id) => {
        const slot = loadSlot(id);
        if (!slot || !slot.state) return;
        this.startSoloFromState(slot.state);
      },
      onHostSave: (id) => {
        const slot = loadSlot(id);
        if (!slot || !slot.state) return;
        this.pendingHostedSave = slot;
        this._createMultiplayerRoom({
          mode: slot.state.mode || '1v1',
          mapSize: slot.state.mapSize || 'medium',
          isPublic: true,
          savedGameMeta: { name: slot.name, simTime: slot.state.simTime || 0 }
        });
      },
      onExport: (id) => {
        const slot = loadSlot(id);
        if (!slot || !slot.state) return;
        exportSaveJson(slot.name, slot.state);
      },
      onDelete: (id) => {
        deleteSlot(id);
        this._refreshSaveList();
      }
    });
  }

  // --------------------------------------------------------------------------
  // Solo & Multiplayer Match Lifecycle
  // --------------------------------------------------------------------------
  startSoloMatch({ mode = '1v1', mapSize = 'medium', difficulty = 'medium' }) {
    this._leaveMultiplayer();
    this.isMultiplayer = false;
    this.isHost = true;

    const slots = TEAM_SLOTS[mode] || TEAM_SLOTS['1v1'];
    const seats = slots.map((s, idx) => ({
      seat: idx,
      name: idx === 0 ? this._getPlayerName() : `CPU ${s.label}`,
      isBot: idx !== 0
    }));

    this.sim = GameSimulation.createMatch({ mode, mapSize, seats });
    this._setupAIs(seats, difficulty);
    this._enterMatch(0);
  }

  startSoloFromState(serializedState) {
    this._leaveMultiplayer();
    this.isMultiplayer = false;
    this.isHost = true;

    this.sim = GameSimulation.deserialize(serializedState);
    const seats = (this.sim.players || []).map((p, idx) => ({
      seat: idx,
      isBot: idx !== 0
    }));
    this._setupAIs(seats, 'medium');
    this._enterMatch(0);
    this.ui.toast('Saved game loaded!', 'success');
  }

  _setupAIs(seats, difficulty = 'medium') {
    this.ais.clear();
    for (const s of seats) {
      if (s.isBot) {
        this.ais.set(s.seat, new RoboticAI(s.seat, difficulty));
      }
    }
  }

  _ensureNetClient() {
    if (this.net) this.net.close();
    this.net = new RoboticNetClient({
      onLobbyUpdate: () => this._renderCurrentLobby(),
      onError: (msg) => {
        this.ui.setLobbyError(msg);
        this.ui.toast(msg, 'error');
      },
      onMatchStart: (payload) => this._onMultiplayerMatchStart(payload),
      onCommand: (seat, cmd) => {
        if (this.isHost && this.sim) {
          this._executeAuthoritativeCommand(seat, cmd);
        }
      },
      onSnapshot: (snap) => {
        if (!this.isHost && this.sim && snap) {
          this._applyNetSnapshot(snap);
        }
      },
      onSeatDisconnect: (seatIdx) => {
        if (this.isHost && this.sim && !this.ais.has(seatIdx)) {
          this.ais.set(seatIdx, new RoboticAI(seatIdx, 'medium'));
          this.ui.toast(`Seat ${seatIdx + 1} disconnected — AI took over.`, 'info');
        }
      },
      onSeatReconnect: (seatIdx) => {
        if (this.isHost && this.ais.has(seatIdx)) {
          this.ais.delete(seatIdx);
          this.ui.toast(`Seat ${seatIdx + 1} reconnected!`, 'success');
        }
      }
    });
  }

  _createMultiplayerRoom({ mode, mapSize, isPublic, savedGameMeta = null }) {
    this.ui.setLobbyError('');
    this._ensureNetClient();
    this.net.hostRoom({
      name: this._getPlayerName(),
      mode,
      mapSize,
      isPublic,
      savedGameMeta
    });
    this.ui.showLobby(true);
    this._renderCurrentLobby();
  }

  _joinMultiplayerRoom(code) {
    this.ui.setLobbyError('');
    if (!code || code.length !== 5) {
      this.ui.setLobbyError('Please enter a 5-character room code.');
      return;
    }
    this._ensureNetClient();
    const ok = this.net.joinRoom({ code, name: this._getPlayerName() });
    if (ok) {
      this.ui.showLobby(true);
      this._renderCurrentLobby();
    }
  }

  _renderCurrentLobby() {
    if (!this.net) return;
    const state = this.net.getLobbyState();
    this.ui.renderLobbyRoom(state, {
      isPublic: this.net.isPublic,
      onToggleBot: (seatIdx, isBot) => this.net.setSeatBot(seatIdx, isBot)
    });
  }

  _hostStartMultiplayerMatch() {
    if (!this.net || !this.net.isHost) return;
    const settings = this.net.settings;

    // Auto-fill any empty seats with CPU bots
    for (const s of this.net.seats) {
      if (!s.occupied && !s.isHost) {
        this.net.setSeatBot(s.seat, true);
      }
    }

    const seed = Math.floor(Math.random() * 0x7fffffff) || 1337;
    let initialSerialized = null;
    if (this.pendingHostedSave && this.pendingHostedSave.state) {
      initialSerialized = this.pendingHostedSave.state;
    }

    this.net.startMatch({
      seed,
      mode: settings.mode,
      mapSize: settings.mapSize,
      initialSerialized
    });
  }

  _onMultiplayerMatchStart(payload) {
    this.isMultiplayer = true;
    this.isHost = Boolean(this.net?.isHost);
    const mySeat = this.net?.mySeat >= 0 ? this.net.mySeat : 0;

    if (payload.initialSerialized) {
      this.sim = GameSimulation.deserialize(payload.initialSerialized);
    } else {
      const mode = payload.mode || payload.settings?.mode || '1v1';
      const mapSize = payload.mapSize || payload.settings?.mapSize || 'medium';
      const seed = payload.seed || 1337;
      const seats = (payload.seats || []).map((s, idx) => ({
        seat: idx,
        name: s.name || s.label,
        isBot: Boolean(s.isBot)
      }));
      this.sim = GameSimulation.createMatch({ mode, mapSize, seed, seats });
    }

    this.ais.clear();
    if (this.isHost && payload.seats) {
      this._setupAIs(payload.seats, 'medium');
    }

    this._enterMatch(mySeat);
  }

  _leaveMultiplayer() {
    if (this.net) {
      this.net.close();
      this.net = null;
    }
    this.isMultiplayer = false;
    this.pendingHostedSave = null;
  }

  _enterMatch(seat) {
    this.mySeat = seat;
    const slots = TEAM_SLOTS[this.sim.mode || '1v1'] || TEAM_SLOTS['1v1'];
    this.myTeam = slots[seat]?.team || 1;
    this.victoryShown = false;
    this._handledEventCount = (this.sim.events || []).length;

    this.viewState.mySeat = this.mySeat;
    this.viewState.myTeam = this.myTeam;
    this.setTool('analyze');
    this.viewState.selectedBuildingId = null;

    this.ui.showGame();
    this.renderer.resize();
    this.centerCameraOnBase();
    this.refreshHUD();
  }

  centerCameraOnBase() {
    if (!this.sim) return;
    const base = this.sim.getPlayerBase?.(this.mySeat);
    if (base) {
      this.renderer.centerOnTile(base.x + 2, base.y + 2);
    } else if (this.sim.map) {
      this.renderer.centerOnTile(this.sim.map.width / 2, this.sim.map.height / 2);
    }
  }

  // --------------------------------------------------------------------------
  // Command Dispatch & Authoritative Execution
  // --------------------------------------------------------------------------
  dispatchCommand(cmd) {
    if (!this.sim || !cmd) return;
    if (this.isMultiplayer && this.net) {
      this.net.sendCommand(cmd);
    } else {
      this._executeAuthoritativeCommand(this.mySeat, cmd);
    }
  }

  _executeAuthoritativeCommand(seat, cmd) {
    if (!this.sim || !cmd) return { ok: false };
    let res;

    // Handle combat commands directly so positional args match combat.js cleanly
    if (cmd.type === 'battleAttack') {
      res = dispatchBattleAttack(this.sim, seat, cmd.targetBuildingId, cmd.count);
    } else if (cmd.type === 'fireBigRocket') {
      res = fireBigRocket(this.sim, seat, cmd.targetBuildingId);
      if (res?.ok && seat === this.mySeat) this.sfx.play('rocket');
    } else {
      res = this.sim.applyCommand(seat, cmd);
    }

    if (seat === this.mySeat) {
      if (res && res.ok === false) {
        this.sfx.play('error');
        this.ui.toast(res.reason || 'Action failed.', 'error');
      } else if (cmd.type === 'placeBuilding') {
        this.sfx.play('build');
      } else if (cmd.type === 'buildRoad' || cmd.type === 'removeRoad') {
        this.sfx.play('road');
      } else if (cmd.type === 'battleAttack' && res?.ok) {
        this.ui.toast(`Dispatched ${res.dispatchedCount} Battle Robot(s)!`, 'success');
      }
      this.refreshHUD();
    }
    return res;
  }

  _applyNetSnapshot(snap) {
    if (!this.sim || !snap) return;
    this.sim.tick = snap.tick ?? this.sim.tick;
    this.sim.simTime = snap.simTime ?? this.sim.simTime;
    this.sim.winnerTeam = snap.winnerTeam ?? null;
    this.sim.gameOver = Boolean(snap.gameOver);

    if (Array.isArray(snap.players)) {
      for (const sp of snap.players) {
        const lp = this.sim.players?.[sp.seat];
        if (lp) {
          lp.defeated = sp.defeated;
          lp.baseId = sp.baseId;
        }
      }
    }

    if (Array.isArray(snap.buildings)) {
      this.sim.buildings = snap.buildings.map(b => ({
        ...b,
        maxHp: b.maxHp || BUILDINGS[b.type]?.maxHp || 300
      }));
      this.sim._buildingById?.clear();
      for (const b of this.sim.buildings) {
        this.sim._buildingById?.set(b.id, b);
      }
    }

    if (Array.isArray(snap.robots)) {
      this.sim.robots = snap.robots;
      this.sim._robotById?.clear();
      for (const r of this.sim.robots) {
        this.sim._robotById?.set(r.id, r);
      }
    }

    if (Array.isArray(snap.projectiles)) {
      this.sim.projectiles = snap.projectiles;
    }

    // Apply road & powder overlays on client map
    if (this.sim.map) {
      for (const t of this.sim.map.tiles) {
        t.buildingId = null;
        t.road = false;
        t.roadOwner = null;
        t.roadTeam = null;
        t.powderTimer = 0;
      }
      for (const b of this.sim.buildings) {
        const def = BUILDINGS[b.type];
        if (!def) continue;
        const { w, h } = getRotatedFootprint(def, b.rot || 0);
        for (let dy = 0; dy < h; dy++) {
          for (let dx = 0; dx < w; dx++) {
            const tile = this.sim.map.getTile(b.x + dx, b.y + dy);
            if (tile) tile.buildingId = b.id;
          }
        }
      }
      if (Array.isArray(snap.roads)) {
        for (const [rx, ry, owner, team] of snap.roads) {
          const tile = this.sim.map.getTile(rx, ry);
          if (tile) { tile.road = true; tile.roadOwner = owner; tile.roadTeam = team; }
        }
      }
      if (Array.isArray(snap.powders)) {
        for (const [px, py, timer, color] of snap.powders) {
          const tile = this.sim.map.getTile(px, py);
          if (tile) { tile.powderTimer = timer; tile.powderColor = color; }
        }
      }
      this.sim.recomputeTerritory?.();
      this.sim.recomputeFog?.();
    }
  }

  // --------------------------------------------------------------------------
  // Tools & Placement Helpers
  // --------------------------------------------------------------------------
  setTool(tool) {
    this.viewState.tool = tool;
    this.viewState.buildType = tool === 'build' ? this.viewState.buildType : null;
    this.viewState.ghostNudged = false;
    this.viewState.roadStart = null;
    this.viewState.roadPath = [];
    this.viewState.roadCost = 0;
    this.viewState.rocketSourceBuilding = null;
    this.viewState.bannerText = '';
    this.roadRemoveDrag.active = false;
    this.roadRemoveDrag.lastKey = null;

    if (tool === 'road') {
      this.viewState.bannerText = 'Road Tool: Click start & destination to pave · Right-click an allied road tile to remove.';
    } else if (tool === 'removeRoad') {
      this.viewState.bannerText = 'Remove Road Tool (X): Click or drag over allied road tiles to remove (+0.05 Cement refund).';
    } else if (tool === 'battle') {
      this._refreshBattleInfo();
      this.viewState.bannerText = 'Battle Tool: Select a highlighted enemy building within 10 tiles to attack.';
    }

    this.refreshHUD();
  }

  selectBuildTool(typeId) {
    if (!BUILDINGS[typeId]) return;
    this.viewState.tool = 'build';
    this.viewState.buildType = typeId;
    this.viewState.ghostNudged = false;
    this.viewState.selectedBuildingId = null;
    this.viewState.bannerText = `Placing ${BUILDINGS[typeId].name}: Click to build · R to Rotate · Arrow Keys to Nudge`;
    this._updateGhostValidation();
    this.refreshHUD();
  }

  _updateGhostValidation() {
    if (!this.sim || this.viewState.tool !== 'build' || !this.viewState.buildType || !this.viewState.ghostTile) {
      this.viewState.ghostValid = false;
      this.viewState.ghostDoorConnected = false;
      return;
    }
    const { x, y } = this.viewState.ghostTile;
    const rot = this.viewState.buildRot;
    const res = this.sim.canPlaceBuilding(this.mySeat, this.viewState.buildType, x, y, rot);
    this.viewState.ghostValid = Boolean(res?.ok);

    // Check if door tile is adjacent to or on an existing team road
    const door = getBuildingDoorTile({ type: this.viewState.buildType, x, y, rot });
    const dt = this.sim.map?.getTile(door.x, door.y);
    let connected = Boolean(dt && dt.roadOwner !== null && dt.roadTeam === this.myTeam);
    if (!connected && this.sim.map) {
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      for (const [dx, dy] of dirs) {
        const nt = this.sim.map.getTile(door.x + dx, door.y + dy);
        if (nt && nt.roadOwner !== null && nt.roadTeam === this.myTeam) {
          connected = true;
          break;
        }
      }
    }
    this.viewState.ghostDoorConnected = connected;
  }

  _updateRoadPreview(endTile) {
    if (!this.sim || !this.viewState.roadStart || !endTile) {
      this.viewState.roadPath = [];
      this.viewState.roadCost = 0;
      return;
    }
    const preview = this.sim.previewRoadPath(
      this.mySeat,
      this.viewState.roadStart.x,
      this.viewState.roadStart.y,
      endTile.x,
      endTile.y
    );
    this.viewState.roadPath = preview.path || [];
    this.viewState.roadCost = preview.cementCost || 0;
  }

  _refreshBattleInfo() {
    if (!this.sim) return;
    this.viewState.battleReach = getMilitaryReach(this.sim, this.mySeat);
    this.viewState.battleTargets = getEnemyTargetsInReach(this.sim, this.mySeat);
    const list = this.viewState.battleTargets?.targets || [];
    if (list.length > 0 && !list.some(t => t.buildingId === this.viewState.selectedTargetId)) {
      this.viewState.selectedTargetId = list[0].buildingId;
    }
  }

  // --------------------------------------------------------------------------
  // HUD Buttons, Modals, Canvas Pointer & Keyboard Controls
  // --------------------------------------------------------------------------
  _bindHudControls() {
    document.getElementById('btn-tool-analyze')?.addEventListener('click', () => this.setTool('analyze'));
    document.getElementById('btn-tool-battle')?.addEventListener('click', () => {
      this.setTool(this.viewState.tool === 'battle' ? 'analyze' : 'battle');
    });
    document.getElementById('btn-tool-road')?.addEventListener('click', () => {
      this.setTool(this.viewState.tool === 'road' ? 'analyze' : 'road');
    });
    document.getElementById('btn-tool-remove-road')?.addEventListener('click', () => {
      this.setTool(this.viewState.tool === 'removeRoad' ? 'analyze' : 'removeRoad');
    });
    document.getElementById('btn-cam-home')?.addEventListener('click', () => this.centerCameraOnBase());
    document.getElementById('btn-mute')?.addEventListener('click', () => {
      this.sfx.muted = !this.sfx.muted;
      this.ui.setMuteIcon(this.sfx.muted);
    });

    // Pause / Save Modal
    document.getElementById('btn-pause')?.addEventListener('click', () => this._openPauseModal());
    document.getElementById('btn-save-game')?.addEventListener('click', () => this._openPauseModal());
    document.getElementById('btn-modal-resume')?.addEventListener('click', () => this._closePauseModal());

    document.getElementById('btn-modal-save')?.addEventListener('click', () => {
      if (!this.sim) return;
      const customName = document.getElementById('save-name-input')?.value?.trim();
      const defaultName = `${this.sim.mode.toUpperCase()} ${this.sim.mapSize} (${Math.floor(this.sim.simTime / 60)}m)`;
      saveSlot(customName || defaultName, this.sim.serialize());
      this._refreshSaveList();
      this.ui.toast('Game saved locally!', 'success');
      this._closePauseModal();
    });

    document.getElementById('btn-modal-export')?.addEventListener('click', () => {
      if (!this.sim) return;
      const name = document.getElementById('save-name-input')?.value?.trim() || `RoboticGreenthumb_${this.sim.mode}`;
      exportSaveJson(name, this.sim.serialize());
      this.ui.toast('Exported .json save file.', 'success');
    });

    const returnToLobby = () => {
      this._leaveMultiplayer();
      this.sim = null;
      this.ais.clear();
      this._refreshSaveList();
      this.ui.showLobby(false);
    };

    document.getElementById('btn-modal-lobby')?.addEventListener('click', returnToLobby);
    document.getElementById('btn-victory-lobby')?.addEventListener('click', returnToLobby);
  }

  _openPauseModal() {
    if (!this.sim) return;
    if (!this.isMultiplayer) this.sim.paused = true;
    this.ui.showPauseModal();
  }

  _closePauseModal() {
    if (this.sim && !this.isMultiplayer) this.sim.paused = false;
    this.ui.hidePauseModal();
  }

  _bindCanvasControls() {
    window.addEventListener('resize', () => this.renderer.resize());
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.sim) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (e.button === 1 || e.button === 2) {
        this.drag.active = true;
        this.drag.button = e.button;
        this.drag.startX = sx;
        this.drag.startY = sy;
        this.drag.lastX = sx;
        this.drag.lastY = sy;
        this.drag.moved = false;
        return;
      }

      if (e.button === 0) {
        const tile = this.renderer.screenToTile(sx, sy);
        if (this.viewState.tool === 'removeRoad') {
          this.roadRemoveDrag.active = true;
          this.roadRemoveDrag.lastKey = null;
          this._tryRemoveRoadAtTile(tile, false);
        } else {
          this._handleLeftClick(tile);
        }
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this.sim) return;
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;

      if (this.drag.active) {
        const dx = sx - this.drag.lastX;
        const dy = sy - this.drag.lastY;
        if (Math.hypot(sx - this.drag.startX, sy - this.drag.startY) > 4) {
          this.drag.moved = true;
        }
        this.renderer.panByScreenDelta(dx, dy);
        this.renderer.clampCamera(this.sim.map);
        this.drag.lastX = sx;
        this.drag.lastY = sy;
        return;
      }

      const tile = this.renderer.screenToTile(sx, sy);
      this.viewState.hoverTile = tile;

      if (this.roadRemoveDrag.active && this.viewState.tool === 'removeRoad') {
        this._tryRemoveRoadAtTile(tile, true);
        return;
      }

      if (this.viewState.tool === 'build' && this.viewState.buildType) {
        if (!this.viewState.ghostNudged) {
          const def = BUILDINGS[this.viewState.buildType];
          const { w, h } = getRotatedFootprint(def, this.viewState.buildRot);
          this.viewState.ghostTile = {
            x: tile.x - Math.floor(w / 2),
            y: tile.y - Math.floor(h / 2)
          };
          this._updateGhostValidation();
        }
      } else if (this.viewState.tool === 'road' && this.viewState.roadStart) {
        this._updateRoadPreview(tile);
      }
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0 && this.roadRemoveDrag.active) {
        this.roadRemoveDrag.active = false;
        this.roadRemoveDrag.lastKey = null;
      }
      if (this.drag.active && e.button === this.drag.button) {
        const wasRightClick = this.drag.button === 2 && !this.drag.moved;
        this.drag.active = false;
        if (wasRightClick) {
          if (this.viewState.tool === 'road' && this.sim) {
            const rect = this.canvas.getBoundingClientRect();
            const tile = this.renderer.screenToTile(e.clientX - rect.left, e.clientY - rect.top);
            if (this._isAlliedRoadTile(tile)) {
              this.dispatchCommand({ type: 'removeRoad', x: tile.x, y: tile.y });
              if (this.viewState.roadStart) {
                this._updateRoadPreview(this.viewState.hoverTile || tile);
              }
              return;
            }
          }
          if (this.viewState.tool !== 'analyze') {
            this.setTool('analyze');
          } else {
            this.viewState.selectedBuildingId = null;
            this.refreshHUD();
          }
        }
      }
    });

    this.canvas.addEventListener('wheel', (e) => {
      if (!this.sim) return;
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.renderer.zoomAtScreenPoint(factor, sx, sy);
      this.renderer.clampCamera(this.sim.map);
    }, { passive: false });
  }

  _isAlliedRoadTile(tile) {
    if (!this.sim || !tile || !this.sim.map?.inBounds(tile.x, tile.y)) return false;
    const t = this.sim.map.getTile(tile.x, tile.y);
    return Boolean(t && t.roadTeam === this.myTeam && (t.roadOwner !== null || t.road || t.roadTeam != null));
  }

  _tryRemoveRoadAtTile(tile, silentIfEmpty = false) {
    if (!this.sim || !tile || !this.sim.map?.inBounds(tile.x, tile.y)) return;
    const key = `${tile.x},${tile.y}`;
    if (this.roadRemoveDrag.lastKey === key) return;
    this.roadRemoveDrag.lastKey = key;

    if (!this._isAlliedRoadTile(tile)) {
      if (!silentIfEmpty) {
        this.sfx.play('error');
        this.ui.toast('Click an allied road tile to remove it.', 'error');
      }
      return;
    }
    this.dispatchCommand({ type: 'removeRoad', x: tile.x, y: tile.y });
  }

  _handleLeftClick(tile) {
    if (!this.sim || !this.sim.map?.inBounds(tile.x, tile.y)) return;
    const tool = this.viewState.tool;

    if (tool === 'build' && this.viewState.buildType && this.viewState.ghostTile) {
      this._updateGhostValidation();
      if (!this.viewState.ghostValid) {
        this.sfx.play('error');
        this.ui.toast('Invalid placement (needs flat territory, no obstacles).', 'error');
        return;
      }
      this.dispatchCommand({
        type: 'placeBuilding',
        buildingType: this.viewState.buildType,
        x: this.viewState.ghostTile.x,
        y: this.viewState.ghostTile.y,
        rot: this.viewState.buildRot
      });
      this.viewState.ghostNudged = false;
      return;
    }

    if (tool === 'road') {
      if (!this.viewState.roadStart) {
        this.viewState.roadStart = { x: tile.x, y: tile.y };
        this._updateRoadPreview(tile);
        this.viewState.bannerText = 'Road Tool: Click destination tile to pave road (Right-click to cancel).';
        this.refreshHUD();
      } else {
        this.dispatchCommand({
          type: 'buildRoad',
          startX: this.viewState.roadStart.x,
          startY: this.viewState.roadStart.y,
          endX: tile.x,
          endY: tile.y
        });
        this.viewState.roadStart = null;
        this.viewState.roadPath = [];
        this.viewState.roadCost = 0;
        this.viewState.bannerText = 'Road Tool: Click a start tile, then click destination to pave shortest path.';
        this.refreshHUD();
      }
      return;
    }

    if (tool === 'rocket' && this.viewState.rocketSourceBuilding) {
      const clickedTile = this.sim.map.getTile(tile.x, tile.y);
      const targetId = clickedTile?.buildingId;
      if (targetId == null) {
        this.sfx.play('error');
        this.ui.toast('Click directly on an enemy building to launch Big Rocket.', 'error');
        return;
      }
      this.dispatchCommand({ type: 'fireBigRocket', targetBuildingId: targetId });
      this.setTool('analyze');
      return;
    }

    if (tool === 'battle') {
      const clickedTile = this.sim.map.getTile(tile.x, tile.y);
      const targetId = clickedTile?.buildingId;
      if (targetId != null) {
        const valid = (this.viewState.battleTargets?.targets || []).find(t => t.buildingId === targetId);
        if (valid) {
          this.viewState.selectedTargetId = targetId;
          this.refreshHUD();
          return;
        }
      }
      return;
    }

    // Default: Analyze tool — select building on tile
    const t = this.sim.map.getTile(tile.x, tile.y);
    if (t && t.buildingId != null) {
      this.viewState.selectedBuildingId = t.buildingId;
    } else {
      this.viewState.selectedBuildingId = null;
    }
    this.refreshHUD();
  }

  _bindKeyboardControls() {
    window.addEventListener('keydown', (e) => {
      if (!this.sim) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const key = e.key.toLowerCase();
      this.keys.add(key);

      if (key === 'r' && this.viewState.tool === 'build') {
        this.viewState.buildRot = (this.viewState.buildRot + 1) % 4;
        this._updateGhostValidation();
        return;
      }

      if (this.viewState.tool === 'build' && this.viewState.ghostTile &&
          ['arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key)) {
        e.preventDefault();
        this.viewState.ghostNudged = true;
        if (key === 'arrowup') this.viewState.ghostTile.y -= 1;
        if (key === 'arrowdown') this.viewState.ghostTile.y += 1;
        if (key === 'arrowleft') this.viewState.ghostTile.x -= 1;
        if (key === 'arrowright') this.viewState.ghostTile.x += 1;
        this._updateGhostValidation();
        return;
      }

      if (key === 'b') {
        this.setTool(this.viewState.tool === 'battle' ? 'analyze' : 'battle');
      } else if (key === 'q') {
        this.setTool(this.viewState.tool === 'road' ? 'analyze' : 'road');
      } else if (key === 'x') {
        this.setTool(this.viewState.tool === 'removeRoad' ? 'analyze' : 'removeRoad');
      } else if (key === '1') {
        this.setTool('analyze');
      } else if (key === 'h') {
        this.centerCameraOnBase();
      } else if (key === 'escape') {
        if (!document.getElementById('pause-modal')?.classList.contains('hidden')) {
          this._closePauseModal();
        } else if (this.viewState.tool !== 'analyze' || this.viewState.selectedBuildingId != null) {
          this.setTool('analyze');
          this.viewState.selectedBuildingId = null;
          this.refreshHUD();
        } else {
          this._openPauseModal();
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.key.toLowerCase());
    });
  }

  // --------------------------------------------------------------------------
  // Auto Road-Placement on Building Capture & Event Polling
  // --------------------------------------------------------------------------
  _checkCaptureEvents() {
    if (!this.sim) return;

    // Check buildings owned by local player with `autoRoadPending`
    if (this.viewState.tool !== 'removeRoad') {
      for (const b of this.sim.buildings || []) {
        if (b.owner === this.mySeat && b.autoRoadPending && !b._disconnectedByRoadRemoval) {
          b.autoRoadPending = false;
          const door = getBuildingDoorTile(b);
          const isCaptured = b.state !== 'blueprint';
          this.viewState.tool = 'road';
          this.viewState.roadStart = { x: door.x, y: door.y };
          this.viewState.roadPath = [door];
          this.viewState.roadCost = 0;
          if (isCaptured) {
            this.viewState.bannerText = 'Building Captured! Click your road network to connect logistics.';
            this.sfx.play('capture');
            this.ui.toast('Enemy building captured! Auto Road Tool activated.', 'success');
          } else {
            this.viewState.bannerText = 'Road Tool: Click your road network to connect the new building (Esc to skip).';
          }
          this.refreshHUD();
          break;
        }
      }
    }

    // Drain any new simulation events for toast notifications
    const evs = this.sim.events || [];
    while (this._handledEventCount < evs.length) {
      const ev = evs[this._handledEventCount++];
      if (ev && ev.seat === this.mySeat && ev.message) {
        this.ui.toast(ev.message, 'info');
      }
    }
  }

  refreshHUD() {
    if (!this.sim) return;
    if (this.viewState.tool === 'battle') {
      this._refreshBattleInfo();
    }
    this.ui.updateHUD(this.sim, this.viewState);
  }

  // --------------------------------------------------------------------------
  // Fixed-Timestep Simulation Loop (20 Hz) + RequestAnimationFrame Renderer
  // --------------------------------------------------------------------------
  _startLoop() {
    this._lastFrameMs = performance.now();
    const tick = (nowMs) => {
      const rawDt = Math.min(0.1, Math.max(0, (nowMs - this._lastFrameMs) / 1000));
      this._lastFrameMs = nowMs;

      if (this.sim) {
        // Smooth WASD camera pan
        const panSpeed = 480 / this.renderer.camera.zoom;
        let dx = 0;
        let dy = 0;
        if (this.keys.has('w')) dy -= 1;
        if (this.keys.has('s')) dy += 1;
        if (this.keys.has('a')) dx -= 1;
        if (this.keys.has('d')) dx += 1;
        if (dx !== 0 || dy !== 0) {
          const len = Math.hypot(dx, dy);
          this.renderer.camera.x += (dx / len) * panSpeed * rawDt;
          this.renderer.camera.y += (dy / len) * panSpeed * rawDt;
          this.renderer.clampCamera(this.sim.map);
        }

        // Fixed-timestep simulation on Solo or Multiplayer Host
        if (!this.sim.paused && !this.sim.gameOver && (!this.isMultiplayer || this.isHost)) {
          this._simAccum += rawDt;
          let steps = 0;
          while (this._simAccum >= TICK_DT && steps < 4) {
            this.sim.step(TICK_DT);
            for (const ai of this.ais.values()) {
              ai.update(this.sim, TICK_DT);
            }
            this._simAccum -= TICK_DT;
            steps++;
          }
        }

        // Broadcast authoritative snapshot in Multiplayer Host mode (~6 Hz)
        if (this.isMultiplayer && this.isHost && this.net) {
          this._netSnapAccum += rawDt;
          if (this._netSnapAccum >= 0.16) {
            this._netSnapAccum = 0;
            this.net.broadcastSnapshot(this.sim.getNetSnapshot());
          }
        }

        // Check captures & victory
        this._checkCaptureEvents();

        if (this.sim.gameOver && !this.victoryShown) {
          this.victoryShown = true;
          const myBuildings = (this.sim.buildings || []).filter(b => b.owner === this.mySeat && b.hp > 0).length;
          this.ui.showVictoryModal({
            won: this.sim.winnerTeam === this.myTeam,
            winnerTeam: this.sim.winnerTeam,
            simTime: this.sim.simTime,
            buildingsCount: myBuildings
          });
        }

        // Throttled HUD refresh (~8 Hz)
        this._hudAccum += rawDt;
        if (this._hudAccum >= 0.12) {
          this._hudAccum = 0;
          this.refreshHUD();
        }

        // Render 2D Canvas
        this.renderer.render(this.sim, this.viewState, nowMs / 1000);
      }

      this._rafId = requestAnimationFrame(tick);
    };

    this._rafId = requestAnimationFrame(tick);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window._rgApp = new RoboticGreenthumbApp();
});
