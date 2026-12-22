import * as THREE from 'three';
import { WorldNoise, RoadSystem } from './road.js';
import { TerrainManager } from './terrain.js';
import { SkySystem, SKY_PRESETS } from './sky.js';
import { CarController, RemoteCar, CAR_COLORS } from './car.js';
import { lerpAngleRad } from './drivingMath.js';
import { SoundEngine } from './audio.js';
import { MultiplayerClient, generateRoomCode } from './net.js';
import {
  computeCameraAzimuthDeg,
  computeCompassStripState,
  computeBearingDeg,
  computeRelativeAngleDeg
} from './compass.js';
import { MissionManager } from './mission.js';
import { EffectsSystem } from './effects.js';
import { WorldMarkers } from './worldMarkers.js';
import { HudController } from './ui.js';

const CAMERA_MODES = [
  { id: 'chase', label: 'Verfolger', dist: 8.4, height: 3.25, lookAhead: 10.5, fov: 62 },
  { id: 'far', label: 'Weitblick', dist: 14.5, height: 5.5, lookAhead: 13.5, fov: 58 },
  { id: 'hood', label: 'Motorhaube', dist: -0.35, height: 1.48, lookAhead: 19.0, fov: 70 }
];

const LS_SOLO_BEST = 'sr_best_score_solo';
const LS_COOP_BEST = 'sr_best_score_coop';
const LS_TOTAL_DELIVERIES = 'sr_total_deliveries';

function getSafeStorage(name) {
  try {
    return window[name] || null;
  } catch {
    return null;
  }
}

function readStringStorage(storage, key, fallback = '') {
  if (!storage) return fallback;
  try {
    return storage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function readIntStorage(storage, key) {
  if (!storage) return 0;
  try {
    const val = parseInt(storage.getItem(key) || '0', 10);
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function writeStorage(storage, key, value) {
  if (!storage) return;
  try {
    storage.setItem(key, String(value));
  } catch {}
}

class SlowRoadsApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 2800);
    this.camPos = new THREE.Vector3(0, 6, 12);
    this.camLook = new THREE.Vector3(0, 2, -10);
    this.camHeading = 0;
    this.camModeIdx = 0;

    this.sound = new SoundEngine();
    this.sky = new SkySystem(this.scene);
    this.hud = new HudController();

    // World state
    this.seed = 'alpine-' + Math.floor(100 + Math.random() * 899);
    this.worldNoise = null;
    this.road = null;
    this.terrain = null;
    this.car = null;
    this.effects = null;
    this.worldMarkers = null;
    this.mission = null;
    this._currentBiomeSample = null;
    this._announcedBiomeId = '';

    // Multiplayer
    this.net = null;
    this.remoteCars = new Map();
    this.lastNetSend = 0;
    const ls = getSafeStorage('localStorage');
    this.myName = readStringStorage(ls, 'sr_name', 'Fahrer');
    this.myColor = readStringStorage(ls, 'sr_color', CAR_COLORS[0].hex);

    // Score & mission tracking
    this.soloBest = readIntStorage(ls, LS_SOLO_BEST);
    this.coopBest = readIntStorage(ls, LS_COOP_BEST);
    this.totalDeliveries = readIntStorage(ls, LS_TOTAL_DELIVERIES);
    this._creditedMissionIds = new Set();
    this._lastGuestTriggerKey = '';
    this._lastGuestTriggerAt = -Infinity;
    this._lastMissionKey = '';

    // Input & timing
    this.keys = new Set();
    this.touchInput = { throttle: 0, steer: 0, handbrake: false };
    this.paused = true;
    this.startTime = performance.now();
    this.lastTime = this.startTime;
    this.accumulator = 0;
    this.fixedDt = 1 / 120;
    this._fxTimer = 0;
    this._ambientTimer = 0;
    this._reducedMotionMedia = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();

    this._initUI();
    this._bindEvents();
    this.hud.setGroupBestScore(this.soloBest, this.coopBest, false, this.totalDeliveries);
    this.buildWorld(this.seed, 'golden');

    requestAnimationFrame((t) => this._loop(t));
  }

  buildWorld(seed, skyKey = 'golden', options = {}) {
    if (this.terrain) {
      this.terrain.dispose();
      this.terrain = null;
    }
    if (this.road) {
      this.road.dispose();
      this.road = null;
    }
    if (this.effects) {
      this.effects.dispose();
      this.effects = null;
    }
    if (this.worldMarkers) {
      this.worldMarkers.dispose();
      this.worldMarkers = null;
    }
    if (this.car) {
      this.car.dispose?.();
      if (this.car.mesh?.root?.parent) {
        this.scene.remove(this.car.mesh.root);
      }
      this.car = null;
    }
    for (const rc of this.remoteCars.values()) {
      rc.dispose();
    }
    this.remoteCars.clear();

    this.seed = seed || 'slowroads';
    this.worldNoise = new WorldNoise(this.seed);
    this.road = new RoadSystem(this.worldNoise, this.scene);
    this.terrain = new TerrainManager(this.road, this.worldNoise, this.scene);
    this.effects = new EffectsSystem(this.scene);
    this.worldMarkers = new WorldMarkers(this.scene);
    this.car = new CarController(this.road, this.scene, this.myColor);

    this.sky.applyPreset(skyKey, true);
    this.renderer.toneMappingExposure = this.sky.getCurrentExposure();
    this.car.setHeadlights(this.sky.isNight());
    this._syncSkyButtons(skyKey);

    // Pre-warm initial road & terrain chunks around spawn
    this.road.ensureGeneratedAhead(40 + 950 + 400);
    this.road.updateChunks(40, 950);
    this.car.resetToRoad(40);
    this.terrain.update(this.car.position);

    this._currentBiomeSample = this.worldNoise.getBiome(this.car.position.x, this.car.position.z);
    this._announcedBiomeId = this._currentBiomeSample.dominantId;

    // Initialize MissionManager
    const isAuthoritative = options.isAuthoritative !== undefined ? !!options.isAuthoritative : true;
    this.mission = new MissionManager(this.road, {
      getColliders: (x, z) => this.terrain.getNearbyColliders(x, z),
      isAuthoritative
    });
    this._creditedMissionIds.clear();
    this._lastGuestTriggerKey = '';
    this._lastGuestTriggerAt = -Infinity;

    let snap = null;
    if (options.missionSnapshot) {
      snap = this.mission.applySnapshot(options.missionSnapshot);
    } else if (!options.skipMissionInit) {
      snap = this.mission.startInitialMission(this.car.roadS);
    }

    if (snap) {
      this._lastMissionKey = `${snap.missionId}:${snap.phase}`;
      this.car.setCarryingCargo(this.mission.isCarryingCargo());
      this.hud.renderMission(snap, this.car.position);
      this.worldMarkers.update(snap, 0);
    } else {
      this._lastMissionKey = '';
    }

    // Snap camera behind car
    this.camHeading = this.car.heading;
    const fx = -Math.sin(this.car.heading);
    const fz = -Math.cos(this.car.heading);
    this.camPos.set(
      this.car.position.x - fx * 9,
      this.car.position.y + 3.5,
      this.car.position.z - fz * 9
    );
    this.camLook.copy(this.car.position).add(new THREE.Vector3(fx * 8, 1.5, fz * 8));
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  _triggerResetToRoad() {
    if (!this.car || this.paused) return;
    const didReset = this.car.resetToRoad();
    if (didReset) {
      this.sound.playReset();
      this.accumulator = 0;
    }
  }

  _toggleCruiseControl() {
    if (!this.car || this.paused) return;
    const res = this.car.toggleCruiseControl();
    this.sound.playCruiseToggle(res.active);
  }

  _initUI() {
    const swatchBox = document.getElementById('color-swatches');
    swatchBox.innerHTML = '';
    for (const c of CAR_COLORS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'color-swatch' + (c.hex === this.myColor ? ' active' : '');
      btn.style.backgroundColor = c.hex;
      btn.title = c.name;
      btn.addEventListener('click', () => {
        this.myColor = c.hex;
        writeStorage(getSafeStorage('localStorage'), 'sr_color', c.hex);
        swatchBox.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        if (this.car) this.car.setColor(c.hex);
        if (this.net) this.net.myColor = c.hex;
      });
      swatchBox.appendChild(btn);
    }

    const nameInput = document.getElementById('player-name');
    nameInput.value = this.myName;
    nameInput.addEventListener('input', () => {
      this.myName = nameInput.value.trim() || 'Fahrer';
      writeStorage(getSafeStorage('localStorage'), 'sr_name', this.myName);
      if (this.net) this.net.myName = this.myName;
    });

    const seedInput = document.getElementById('world-seed');
    seedInput.value = this.seed;
    document.getElementById('btn-random-seed').addEventListener('click', () => {
      const prefixes = ['alpine', 'canyon', 'sakura', 'nord', 'wald', 'tour'];
      const p = prefixes[Math.floor(Math.random() * prefixes.length)];
      seedInput.value = `${p}-${Math.floor(1000 + Math.random() * 9000)}`;
    });

    // Sky selector in HUD
    const skySelect = document.getElementById('hud-sky-select');
    skySelect.innerHTML = '';
    for (const [key, preset] of Object.entries(SKY_PRESETS)) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = preset.label;
      skySelect.appendChild(opt);
    }
    skySelect.value = 'golden';
    skySelect.addEventListener('change', () => {
      const key = skySelect.value;
      this.sky.applyPreset(key, false);
      if (this.car) this.car.setHeadlights(this.sky.isNight());
      if (this.net) {
        this.net.sendSky(key);
      }
    });

    // Solo button
    document.getElementById('btn-solo').addEventListener('click', () => {
      this._disconnectNet();
      const s = document.getElementById('world-seed').value.trim() || 'slowroads';
      const skyKey = document.getElementById('lobby-sky').value;
      this.hud.setGroupBestScore(this.soloBest, this.coopBest, false, this.totalDeliveries);
      this.buildWorld(s, skyKey, { isAuthoritative: true });
      this._startDriving();
      const snap = this.mission.getSnapshot();
      this.hud.showToast('Neue Abholung', `Paket bei ${snap.pickup?.label || 'Wegpunkt'} abholen`, 'pickup');
    });

    // Host room button
    document.getElementById('btn-host').addEventListener('click', () => {
      const code = generateRoomCode();
      const s = document.getElementById('world-seed').value.trim() || 'slowroads';
      const skyKey = document.getElementById('lobby-sky').value;
      this.hud.setGroupBestScore(this.soloBest, this.coopBest, true, this.totalDeliveries);
      this.buildWorld(s, skyKey, { isAuthoritative: true });
      this._connectNet({ code, isHost: true, seed: s, sky: skyKey });
    });

    // Join room button
    document.getElementById('btn-join').addEventListener('click', () => {
      const code = document.getElementById('join-code').value.trim().toUpperCase();
      if (code.length < 4) {
        this._setNetStatus('Bitte gültigen Raum-Code eingeben.', true);
        return;
      }
      this._connectNet({ code, isHost: false });
    });

    // HUD buttons
    document.getElementById('btn-menu').addEventListener('click', () => this._openMenu());
    document.getElementById('btn-resume').addEventListener('click', () => this._startDriving());
    document.getElementById('btn-camera').addEventListener('click', () => this._cycleCamera());
    document.getElementById('btn-cruise').addEventListener('click', () => this._toggleCruiseControl());
    document.getElementById('btn-reset').addEventListener('click', () => this._triggerResetToRoad());
    document.getElementById('btn-lights').addEventListener('click', () => {
      if (this.car) this.car.setHeadlights(!this.car.headlightsOn);
    });
    document.getElementById('btn-mute').addEventListener('click', () => {
      this.sound.init();
      this.sound.setMuted(!this.sound.muted);
      document.getElementById('btn-mute').textContent = this.sound.muted ? '🔇' : '🔊';
    });
    document.getElementById('btn-copy-code').addEventListener('click', () => {
      if (!this.net) return;
      navigator.clipboard?.writeText(this.net.code).catch(() => {});
      const btn = document.getElementById('btn-copy-code');
      btn.textContent = 'Kopiert!';
      setTimeout(() => { btn.textContent = `Code: ${this.net?.code || ''}`; }, 1500);
    });

    const params = new URLSearchParams(window.location.search);
    const urlRoom = params.get('room');
    if (urlRoom) {
      document.getElementById('join-code').value = urlRoom.toUpperCase();
    }
  }

  _syncSkyButtons(skyKey) {
    const sel = document.getElementById('hud-sky-select');
    if (sel) sel.value = skyKey;
    const lobbySel = document.getElementById('lobby-sky');
    if (lobbySel) lobbySel.value = skyKey;
  }

  _setNetStatus(text, isError = false) {
    const el = document.getElementById('net-status');
    el.textContent = text;
    el.className = 'net-status' + (isError ? ' error' : '');
  }

  _connectNet({ code, isHost, seed, sky }) {
    this._disconnectNet();
    this._setNetStatus(isHost ? `Erstelle Raum ${code}...` : `Trete Raum ${code} bei...`);

    const initialMission = isHost && this.mission ? this.mission.getSnapshot() : null;

    this.net = new MultiplayerClient({
      code,
      isHost,
      name: this.myName,
      color: this.myColor,
      seed,
      sky,
      mission: initialMission,
      onStatus: (s) => this._setNetStatus(s),
      onError: (err) => this._setNetStatus(err, true),
      onConnected: () => {
        document.getElementById('hud-room-badge').classList.remove('hidden');
        document.getElementById('btn-copy-code').textContent = `Code: ${code}`;
        document.getElementById('players-panel').classList.remove('hidden');
        if (isHost) {
          this.hud.setGroupBestScore(this.soloBest, this.coopBest, true, this.totalDeliveries);
          if (this.mission) {
            this.net.sendMission(this.mission.getSnapshot());
          }
          this._updateRosterUI(Array.from(this.net.players.values()));
          this._startDriving();
          const snap = this.mission?.getSnapshot();
          if (snap) {
            this.hud.showToast(`Raum ${code} aktiv`, `Abholung bei ${snap.pickup?.label || 'Wegpunkt'}`, 'pickup');
          }
        }
      },
      onWelcome: (data) => {
        this.hud.setGroupBestScore(this.soloBest, this.coopBest, true, this.totalDeliveries);
        this.buildWorld(data.seed, data.sky, {
          isAuthoritative: false,
          skipMissionInit: !!data.mission,
          missionSnapshot: data.mission || null
        });
        this._updateRosterUI(data.players);
        this._startDriving();
        const snap = this.mission?.getSnapshot();
        if (snap) {
          const tgt = this.mission.getActiveTarget(snap);
          this.hud.showToast(
            'Koop-Mission synchronisiert',
            `${snap.phase === 'delivery' ? 'Lieferung nach' : 'Abholung bei'} ${tgt?.label || 'Ziel'}`,
            snap.phase === 'delivery' ? 'delivery' : 'pickup'
          );
        }
      },
      onRoster: (players) => {
        this._updateRosterUI(players);
      },
      onSkyChange: (skyKey) => {
        this.sky.applyPreset(skyKey, false);
        if (this.car) this.car.setHeadlights(this.sky.isNight());
        this._syncSkyButtons(skyKey);
      },
      onMissionState: (snapshot) => {
        if (!this.mission) return;
        if (this.net && !this.net.isHost && this.mission.isAuthoritative) {
          this.mission.setAuthoritative(false);
        }
        const prevSnap = this.mission.getSnapshot();
        const nextSnap = this.mission.applySnapshot(snapshot);
        this._applyMissionFeedback(prevSnap, nextSnap);
      },
      onMissionTrigger: (fromId, trigger) => {
        if (!this.mission || !this.mission.isAuthoritative) return;
        const event = this.mission.handleRemoteTrigger(
          fromId,
          trigger,
          this._buildParticipants(),
          Date.now()
        );
        if (event) {
          this._onMissionEvent(event);
        }
      },
      onHostPromoted: () => {
        if (this.mission) {
          this.mission.setAuthoritative(true);
          const snap = this.mission.getSnapshot();
          this.net?.sendMission(snap);
          this.hud.showToast('Host übernommen', 'Koop-Mission & Punktestand bleiben aktiv.', 'info');
        }
      },
      onHostSteppedDown: () => {
        this.mission?.setAuthoritative(false);
      },
      onRemoteState: (id, st, name, color) => {
        let rc = this.remoteCars.get(id);
        if (!rc) {
          const pInfo = this.net?.players.get(id);
          rc = new RemoteCar(this.scene, id, name || pInfo?.name || 'Fahrer', color || pInfo?.color || '#3b82f6');
          this.remoteCars.set(id, rc);
        }
        rc.pushState(st);
      },
      onPlayerLeave: (id) => {
        const rc = this.remoteCars.get(id);
        if (rc) {
          rc.dispose();
          this.remoteCars.delete(id);
        }
      }
    });
  }

  _disconnectNet() {
    if (this.net) {
      this.net.close();
      this.net = null;
    }
    for (const rc of this.remoteCars.values()) {
      rc.dispose();
    }
    this.remoteCars.clear();
    document.getElementById('hud-room-badge').classList.add('hidden');
    document.getElementById('players-panel').classList.add('hidden');
    this.hud.setGroupBestScore(this.soloBest, this.coopBest, false, this.totalDeliveries);
  }

  _updateRosterUI(players) {
    const list = document.getElementById('players-list');
    const countEl = document.getElementById('player-count');
    countEl.textContent = `${players.length}/4`;
    list.innerHTML = '';

    for (const p of players) {
      const row = document.createElement('div');
      row.className = 'player-row';

      const dot = document.createElement('span');
      dot.className = 'player-dot';
      dot.style.backgroundColor = p.color || '#3b82f6';

      const name = document.createElement('span');
      name.className = 'player-name';
      name.textContent = p.name + (p.id === this.net?.myId ? ' (Du)' : '');

      row.appendChild(dot);
      row.appendChild(name);

      if (p.id !== this.net?.myId) {
        const tp = document.createElement('button');
        tp.type = 'button';
        tp.className = 'tp-btn';
        tp.textContent = 'Hin';
        tp.title = `Zu ${p.name} springen`;
        tp.addEventListener('click', () => {
          const rc = this.remoteCars.get(p.id);
          if (rc && rc.hasState) {
            this.road.ensureGeneratedAhead(rc.roadS + 950);
            const fx = -Math.sin(rc.heading);
            const fz = -Math.cos(rc.heading);
            this.car.teleportTo(rc.pos.x - fx * 8, rc.pos.z - fz * 8, rc.heading);
            this.camHeading = rc.heading;
          }
        });
        row.appendChild(tp);
      }

      list.appendChild(row);
    }
  }

  _buildParticipants() {
    const list = [
      {
        id: this.net?.myId || 'local',
        name: this.myName,
        x: this.car.position.x,
        z: this.car.position.z
      }
    ];
    if (this.mission?.isAuthoritative) {
      for (const [id, rc] of this.remoteCars.entries()) {
        if (!rc.hasState) continue;
        const pInfo = this.net?.players.get(id);
        list.push({
          id,
          name: pInfo?.name || rc.name || 'Fahrer',
          x: rc.pos.x,
          z: rc.pos.z
        });
      }
    }
    return list;
  }

  _onMissionEvent(event) {
    if (!event) return;

    if (event.type === 'trigger') {
      const nowMs = Date.now();
      const key = `${event.missionId}:${event.phase}`;
      if (this._lastGuestTriggerKey === key && nowMs - this._lastGuestTriggerAt < 500) {
        return;
      }
      this._lastGuestTriggerKey = key;
      this._lastGuestTriggerAt = nowMs;
      this.net?.sendMissionTrigger(event);
      return;
    }

    const snap = event.snapshot || this.mission.getSnapshot();
    const prevFake = event.type === 'new_mission'
      ? { missionId: Math.max(0, snap.missionId - 1), phase: 'completed' }
      : {
          missionId: snap.missionId,
          phase: event.type === 'pickup' ? 'pickup' : (event.type === 'completed' ? 'delivery' : 'completed')
        };
    this._applyMissionFeedback(prevFake, snap);

    if (this.net && this.net.isHost) {
      this.net.sendMission(snap);
    }
  }

  _applyMissionFeedback(prevSnap, nextSnap) {
    if (!nextSnap) return;
    const nextKey = `${nextSnap.missionId}:${nextSnap.phase}`;
    const changed = nextKey !== this._lastMissionKey;
    this._lastMissionKey = nextKey;

    this.car?.setCarryingCargo(this.mission.isCarryingCargo());
    if (this.car) {
      this.hud.renderMission(nextSnap, this.car.position);
    }

    if (!changed) return;

    if (nextSnap.phase === 'delivery' && prevSnap?.missionId === nextSnap.missionId && prevSnap?.phase === 'pickup') {
      this.sound.playPickup();
      this.hud.showToast(
        `Paket geladen! (${nextSnap.carrierName || 'Gruppe'})`,
        `Liefern nach ${nextSnap.dropoff?.label || 'Zielort'} · +${nextSnap.potentialPoints.toLocaleString('de-DE')} Pkt`,
        'pickup'
      );
    } else if (nextSnap.phase === 'completed') {
      this.sound.playDelivery();
      if (nextSnap.dropoff && this.effects) {
        this.effects.emitCelebration(
          new THREE.Vector3(nextSnap.dropoff.x, nextSnap.dropoff.y + 1.2, nextSnap.dropoff.z)
        );
      }
      const pts = (nextSnap.lastAwardedPoints || nextSnap.potentialPoints || 0).toLocaleString('de-DE');
      this.hud.showToast(
        `Lieferung abgeschlossen! +${pts} Pkt`,
        `${nextSnap.carrierName || 'Gruppe'} · Gesamt: ${nextSnap.groupScore.toLocaleString('de-DE')} Pkt`,
        'delivery',
        4200
      );
      this._persistScores(nextSnap);
    } else if (nextSnap.phase === 'pickup' && prevSnap && nextSnap.missionId > prevSnap.missionId) {
      this.sound.playNewMission();
      this.hud.showToast(
        `Neue Mission #${nextSnap.missionId}`,
        `Abholung bei ${nextSnap.pickup?.label || 'Wegpunkt'} (${nextSnap.distanceM} m)`,
        'pickup'
      );
    }
  }

  _persistScores(snapshot) {
    if (!snapshot || !snapshot.missionId) return;
    if (this._creditedMissionIds.has(snapshot.missionId)) return;
    this._creditedMissionIds.add(snapshot.missionId);

    const ls = getSafeStorage('localStorage');
    const ss = getSafeStorage('sessionStorage');
    const isCoop = !!(this.net && !this.net.closed);
    this.totalDeliveries += 1;
    writeStorage(ls, LS_TOTAL_DELIVERIES, this.totalDeliveries);

    if (isCoop) {
      if (snapshot.groupScore > this.coopBest) {
        this.coopBest = snapshot.groupScore;
        writeStorage(ls, LS_COOP_BEST, this.coopBest);
      }
      writeStorage(
        ss,
        `sr_room_score_${this.net.code}`,
        JSON.stringify({
          groupScore: snapshot.groupScore,
          missionsCompleted: snapshot.missionsCompleted,
          updatedAt: Date.now()
        })
      );
    } else if (snapshot.groupScore > this.soloBest) {
      this.soloBest = snapshot.groupScore;
      writeStorage(ls, LS_SOLO_BEST, this.soloBest);
    }

    this.hud.setGroupBestScore(this.soloBest, this.coopBest, isCoop, this.totalDeliveries);
  }

  _startDriving() {
    this.paused = false;
    this.accumulator = 0;
    document.getElementById('lobby-overlay').classList.add('hidden');
    document.getElementById('hud').classList.remove('hidden');
    this.sound.init();
    if (this.sound.ctx && this.sound.ctx.state === 'suspended') {
      this.sound.ctx.resume().catch(() => {});
    }
  }

  _openMenu() {
    this.paused = true;
    this.keys.clear();
    document.getElementById('lobby-overlay').classList.remove('hidden');
    document.getElementById('btn-resume').classList.remove('hidden');
  }

  _cycleCamera() {
    this.camModeIdx = (this.camModeIdx + 1) % CAMERA_MODES.length;
    const mode = CAMERA_MODES[this.camModeIdx];
    this.camera.fov = mode.fov;
    this.camera.updateProjectionMatrix();
    document.getElementById('btn-camera').textContent = `Kamera: ${mode.label}`;
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
    });

    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      const code = e.code;
      this.keys.add(code);

      // Ignore key auto-repeat on discrete action triggers (prevents holding R spam)
      if (e.repeat) return;

      if (code === 'KeyR' && !this.paused) this._triggerResetToRoad();
      if (code === 'KeyQ' && !this.paused) this._toggleCruiseControl();
      if (code === 'KeyC' && !this.paused) this._cycleCamera();
      if (code === 'KeyL' && !this.paused && this.car) this.car.setHeadlights(!this.car.headlightsOn);
      if (code === 'Escape') {
        if (this.paused) this._startDriving();
        else this._openMenu();
      }
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('pagehide', () => {
      this.net?.close();
    });

    const bindTouch = (id, onStart, onEnd) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('pointerdown', (e) => { e.preventDefault(); onStart(); });
      el.addEventListener('pointerup', onEnd);
      el.addEventListener('pointercancel', onEnd);
      el.addEventListener('pointerleave', onEnd);
    };
    bindTouch('touch-left', () => { this.touchInput.steer = 1; }, () => { if (this.touchInput.steer > 0) this.touchInput.steer = 0; });
    bindTouch('touch-right', () => { this.touchInput.steer = -1; }, () => { if (this.touchInput.steer < 0) this.touchInput.steer = 0; });
    bindTouch('touch-gas', () => { this.touchInput.throttle = 1; }, () => { if (this.touchInput.throttle > 0) this.touchInput.throttle = 0; });
    bindTouch('touch-brake', () => { this.touchInput.throttle = -1; }, () => { if (this.touchInput.throttle < 0) this.touchInput.throttle = 0; });
  }

  _readInput() {
    let throttle = this.touchInput.throttle;
    let steer = this.touchInput.steer;
    const handbrake = this.keys.has('Space') || this.touchInput.handbrake;
    const boost = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;

    return {
      throttle: Math.max(-1, Math.min(1, throttle)),
      steer: Math.max(-1, Math.min(1, steer)),
      handbrake,
      boost
    };
  }

  _updateBiomeAndEffects(dt, input) {
    if (!this.effects || !this.car || !this.worldNoise) return;

    const biomeSample = this.worldNoise.getBiome(this.car.position.x, this.car.position.z);
    this._currentBiomeSample = biomeSample;

    // Gentle biome discovery toast when crossing firmly into a new landscape
    if (
      !this.paused &&
      biomeSample.dominantId !== this._announcedBiomeId &&
      biomeSample.dominance > 0.46 &&
      this.car.roadS > 120
    ) {
      this._announcedBiomeId = biomeSample.dominantId;
      this.hud.showToast(biomeSample.dominant.label, biomeSample.dominant.subtitle, 'biome', 2900);
    }

    // Ambient floating biome particles (petals, autumn leaves, snowflakes, canyon motes)
    const ambientKind = biomeSample.dominant.ambientParticle;
    if (ambientKind) {
      this._ambientTimer += dt;
      if (this._ambientTimer >= 0.085) {
        this._ambientTimer = 0;
        const fx = -Math.sin(this.car.renderHeading);
        const fz = -Math.cos(this.car.renderHeading);
        this._tmpVecA.set(fx, 0, fz);
        this.effects.emitAmbientBiome(this.car.renderPosition, this._tmpVecA, ambientKind);
      }
    }

    if (this.paused) return;

    // Landing impact feedback
    const landingImpact = this.car.consumeLandingImpact();
    if (landingImpact > 0) {
      this.sound.playLanding(landingImpact);
      this.effects.emitDust(this.car.renderPosition, this.car.velocity, 5, biomeSample.dustColor);
    }

    this._fxTimer += dt;
    if (this._fxTimer < 0.045) return;
    this._fxTimer = 0;

    const fx = -Math.sin(this.car.renderHeading);
    const fz = -Math.cos(this.car.renderHeading);
    const rx = Math.cos(this.car.renderHeading);
    const rz = -Math.sin(this.car.renderHeading);
    const absSpeed = Math.abs(this.car.speed);
    const vLateral = this.car.velocity.x * rx + this.car.velocity.z * rz;

    const rearCenter = this._tmpVecA.set(
      this.car.renderPosition.x - fx * 1.65,
      this.car.renderPosition.y + 0.2,
      this.car.renderPosition.z - fz * 1.65
    );

    if (this.car.offRoad && absSpeed > 3.5 && this.car.grounded) {
      const leftWheel = this._tmpVecB.copy(rearCenter).addScaledVector(new THREE.Vector3(rx, 0, rz), -0.82);
      this.effects.emitDust(leftWheel, this.car.velocity, 2, biomeSample.dustColor);
      const rightWheel = this._tmpVecB.copy(rearCenter).addScaledVector(new THREE.Vector3(rx, 0, rz), 0.82);
      this.effects.emitDust(rightWheel, this.car.velocity, 2, biomeSample.dustColor);
    }

    if ((input.handbrake && absSpeed > 3) || Math.abs(vLateral) > 3.5) {
      const leftWheel = this._tmpVecB.copy(rearCenter).addScaledVector(new THREE.Vector3(rx, 0, rz), -0.82);
      this.effects.emitTireSmoke(leftWheel, this.car.velocity, 2);
      const rightWheel = this._tmpVecB.copy(rearCenter).addScaledVector(new THREE.Vector3(rx, 0, rz), 0.82);
      this.effects.emitTireSmoke(rightWheel, this.car.velocity, 2);
    }

    if (this.car.boosting) {
      const exhaustPos = this._tmpVecB.set(
        this.car.renderPosition.x - fx * 2.15,
        this.car.renderPosition.y + 0.36,
        this.car.renderPosition.z - fz * 2.15
      );
      this.effects.emitBoost(exhaustPos, new THREE.Vector3(fx, 0, fz));
    }
  }

  _updateCamera(dt, elapsedSec) {
    const mode = CAMERA_MODES[this.camModeIdx];
    const reducedMotion = !!(this._reducedMotionMedia && this._reducedMotionMedia.matches);
    const rPos = this.car.renderPosition;
    const rHeading = this.car.renderHeading;
    const rPitch = this.car.renderGroundPitch;

    if (this.paused) {
      const orbitAngle = reducedMotion ? 0.45 : elapsedSec * 0.16;
      const orbitDist = 10.5;
      const desiredX = rPos.x + Math.sin(orbitAngle) * orbitDist;
      const desiredZ = rPos.z + Math.cos(orbitAngle) * orbitDist;
      const groundAtCam = this.road.getTerrainHeight(desiredX, desiredZ);
      const desiredY = Math.max(groundAtCam + 1.8, rPos.y + 3.4);

      const alpha = 1 - Math.exp(-4.5 * dt);
      this.camPos.lerp(this._tmpVecA.set(desiredX, desiredY, desiredZ), alpha);
      this.camLook.lerp(this._tmpVecB.set(rPos.x, rPos.y + 0.9, rPos.z), alpha);

      if (Math.abs(this.camera.fov - 56) > 0.05) {
        this.camera.fov += (56 - this.camera.fov) * Math.min(1, 5 * dt);
        this.camera.updateProjectionMatrix();
      }

      this.camera.position.copy(this.camPos);
      this.camera.lookAt(this.camLook);
      return;
    }

    if (mode.id === 'hood') {
      const fx = -Math.sin(rHeading);
      const fz = -Math.cos(rHeading);
      const targetPos = this._tmpVecA.set(
        rPos.x + fx * 0.4,
        rPos.y + mode.height,
        rPos.z + fz * 0.4
      );
      const targetLook = this._tmpVecB.set(
        rPos.x + fx * mode.lookAhead,
        rPos.y + 1.25 + Math.sin(rPitch) * 4.5,
        rPos.z + fz * mode.lookAhead
      );
      const hoodAlpha = 1 - Math.exp(-32 * dt);
      this.camPos.lerp(targetPos, hoodAlpha);
      this.camLook.lerp(targetLook, hoodAlpha);
      this.camHeading = rHeading;
    } else {
      // Velocity-blended orbit heading: filters out keyboard steering micro-taps so horizon stays serene
      let targetCamHeading = rHeading;
      const horizSpeed = Math.hypot(this.car.velocity.x, this.car.velocity.z);
      if (this.car.speed > 3.5 && horizSpeed > 3.5) {
        const velHeading = Math.atan2(-this.car.velocity.x, -this.car.velocity.z);
        targetCamHeading = lerpAngleRad(rHeading, velHeading, 0.38);
      }

      const headingAlpha = 1 - Math.exp(-7.2 * dt);
      this.camHeading = lerpAngleRad(this.camHeading, targetCamHeading, headingAlpha);

      const cfx = -Math.sin(this.camHeading);
      const cfz = -Math.cos(this.camHeading);
      const fx = -Math.sin(rHeading);
      const fz = -Math.cos(rHeading);

      const desiredX = rPos.x - cfx * mode.dist;
      const desiredZ = rPos.z - cfz * mode.dist;
      const groundAtCam = this.road.getTerrainHeight(desiredX, desiredZ);
      const slopeLift = Math.max(-0.6, -Math.sin(rPitch) * 1.6);
      const desiredY = Math.max(groundAtCam + 1.6, rPos.y + mode.height + slopeLift);

      const posAlpha = 1 - Math.exp(-10.5 * dt);
      const lookAlpha = 1 - Math.exp(-14.0 * dt);
      this.camPos.lerp(this._tmpVecA.set(desiredX, desiredY, desiredZ), posAlpha);

      // Look slightly up climbs and over crests so the road ahead stays cleanly framed
      const lookfx = 0.55 * cfx + 0.45 * fx;
      const lookfz = 0.55 * cfz + 0.45 * fz;
      const targetLook = this._tmpVecB.set(
        rPos.x + lookfx * mode.lookAhead,
        rPos.y + 1.38 + Math.sin(rPitch) * 3.2,
        rPos.z + lookfz * mode.lookAhead
      );
      this.camLook.lerp(targetLook, lookAlpha);
    }

    // Speed-linked dynamic FOV
    const speedRatio = Math.min(1, Math.abs(this.car.speed) / 54);
    const targetFov = reducedMotion ? mode.fov : mode.fov + Math.min(8.5, speedRatio * 8.5);
    if (Math.abs(this.camera.fov - targetFov) > 0.03) {
      this.camera.fov += (targetFov - this.camera.fov) * (1 - Math.exp(-6.5 * dt));
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  _updateCompassAndHud() {
    if (!this.mission || !this.car) return;

    const snap = this.mission.getSnapshot();
    const target = this.mission.getActiveTarget(snap) || (snap.phase === 'completed' ? snap.dropoff : null);
    const viewerAzimuthDeg = computeCameraAzimuthDeg(this.camPos, this.camLook, this.car.renderHeading);

    const compassState = computeCompassStripState({
      viewerX: this.car.renderPosition.x,
      viewerZ: this.car.renderPosition.z,
      viewerAzimuthDeg,
      targetX: target ? target.x : undefined,
      targetZ: target ? target.z : undefined,
      fovSpanDeg: 140
    });

    const teammatePips = [];
    for (const [id, rc] of this.remoteCars.entries()) {
      if (!rc.hasState) continue;
      if (teammatePips.length >= 3) break;
      const pInfo = this.net?.players.get(id);
      const bearing = computeBearingDeg(this.car.renderPosition.x, this.car.renderPosition.z, rc.pos.x, rc.pos.z);
      const relDeg = computeRelativeAngleDeg(viewerAzimuthDeg, bearing);
      teammatePips.push({
        relDeg,
        color: pInfo?.color || rc.colorHex || '#3b82f6',
        name: pInfo?.name || rc.name || 'Fahrer'
      });
    }

    this.hud.renderCompass(compassState, snap.phase, teammatePips);
    this.hud.renderMission(snap, this.car.renderPosition);
    this.hud.updateTelemetry({
      speedKmh: Math.abs(this.car.speed) * 3.6,
      roadKm: this.car.roadS / 1000,
      offRoad: this.car.offRoad,
      boostFuel: this.car.boostFuel ?? 1,
      biome: this._currentBiomeSample?.dominant || null,
      cruiseActive: this.car.cruiseActive,
      cruiseSpeedKmh: this.car.cruiseSpeedKmh,
      resetCooldown: this.car.resetCooldown
    });
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));

    const rawDt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    const elapsedSec = (now - this.startTime) / 1000;

    if (this.car && this.road && this.terrain) {
      const input = this._readInput();

      if (!this.paused) {
        this.accumulator += rawDt;
        let steps = 0;
        while (this.accumulator >= this.fixedDt && steps < 5) {
          this.car.step(this.fixedDt, input, this.terrain, this.remoteCars);
          this.accumulator -= this.fixedDt;
          steps++;
        }
        if (steps === 5) this.accumulator = 0;
        const interpAlpha = Math.max(0, Math.min(1, this.accumulator / this.fixedDt));
        this.car.syncMesh(interpAlpha);
      } else {
        this.car.syncMesh(1);
      }

      // Separate road spline generation from local mesh chunk streaming
      let maxRoadS = this.car.roadS;
      for (const rc of this.remoteCars.values()) {
        if (rc.hasState && rc.roadS > maxRoadS) maxRoadS = rc.roadS;
        rc.update(rawDt);
      }

      this.road.ensureGeneratedAhead(maxRoadS + 950 + 400);
      this.road.updateChunks(this.car.roadS, 950);
      this.terrain.update(this.car.position);

      this.sky.update(this.car.renderPosition, rawDt);
      this.renderer.toneMappingExposure = this.sky.getCurrentExposure();

      this._updateBiomeAndEffects(rawDt, input);
      this.effects?.update(rawDt);

      // Cooperative mission lifecycle tick
      if (this.mission && !this.paused) {
        const event = this.mission.tick(this._buildParticipants(), maxRoadS, Date.now());
        if (event) {
          this._onMissionEvent(event);
        }
      }

      if (this.worldMarkers && this.mission) {
        this.worldMarkers.update(this.mission.getSnapshot(), elapsedSec);
      }

      this._updateCamera(rawDt, elapsedSec);
      this.sound.update(
        this.paused ? 0 : this.car.speed,
        this.car.offRoad,
        !this.paused && !!this.car.boosting,
        this.paused ? 0 : this.car.lateralSpeed
      );
      this._updateCompassAndHud();

      // Broadcast multiplayer state at ~15 Hz
      if (this.net && !this.net.closed && now - this.lastNetSend > 66) {
        this.lastNetSend = now;
        this.net.sendState(this.car.getNetworkState());
      }
    }

    this.renderer.render(this.scene, this.camera);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new SlowRoadsApp();
});
