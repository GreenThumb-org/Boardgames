import * as THREE from 'three';
import { WorldNoise, RoadSystem } from './road.js';
import { TerrainManager } from './terrain.js';
import { SkySystem, SKY_PRESETS } from './sky.js';
import { CarController, RemoteCar, CAR_COLORS } from './car.js';
import { SoundEngine } from './audio.js';
import { MultiplayerClient, generateRoomCode } from './net.js';

const CAMERA_MODES = [
  { id: 'chase', label: 'Verfolger', dist: 8.5, height: 3.3, lookAhead: 9.0, fov: 62 },
  { id: 'far', label: 'Weitblick', dist: 14.5, height: 5.5, lookAhead: 12.0, fov: 58 },
  { id: 'hood', label: 'Motorhaube', dist: -0.35, height: 1.48, lookAhead: 18.0, fov: 70 }
];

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
    this.camModeIdx = 0;

    this.sound = new SoundEngine();
    this.sky = new SkySystem(this.scene);

    // World state
    this.seed = 'alpine-' + Math.floor(100 + Math.random() * 899);
    this.worldNoise = null;
    this.road = null;
    this.terrain = null;
    this.car = null;

    // Multiplayer
    this.net = null;
    this.remoteCars = new Map();
    this.lastNetSend = 0;
    this.myName = localStorage.getItem('sr_name') || 'Fahrer';
    this.myColor = localStorage.getItem('sr_color') || CAR_COLORS[0].hex;

    // Input state
    this.keys = new Set();
    this.touchInput = { throttle: 0, steer: 0, handbrake: false };
    this.paused = true;

    // Timing
    this.lastTime = performance.now();
    this.accumulator = 0;
    this.fixedDt = 1 / 120;

    this._initUI();
    this._bindEvents();
    this.buildWorld(this.seed, 'golden');

    requestAnimationFrame((t) => this._loop(t));
  }

  buildWorld(seed, skyKey = 'golden') {
    // Clean previous world meshes if any
    if (this.terrain) {
      for (const group of this.terrain.chunks.values()) {
        this.scene.remove(group);
      }
      this.terrain.chunks.clear();
    }
    if (this.road) {
      for (const group of this.road.builtChunks.values()) {
        this.scene.remove(group);
      }
      this.road.builtChunks.clear();
    }
    if (this.car) {
      this.scene.remove(this.car.mesh.root);
    }
    for (const rc of this.remoteCars.values()) {
      rc.dispose();
    }
    this.remoteCars.clear();

    this.seed = seed || 'slowroads';
    this.worldNoise = new WorldNoise(this.seed);
    this.road = new RoadSystem(this.worldNoise, this.scene);
    this.terrain = new TerrainManager(this.road, this.worldNoise, this.scene);
    this.car = new CarController(this.road, this.scene, this.myColor);

    this.sky.applyPreset(skyKey);
    this.car.setHeadlights(this.sky.isNight());
    this._syncSkyButtons(skyKey);

    // Pre-warm initial road & terrain chunks around spawn
    this.road.updateChunks(40, 950);
    this.car.resetToRoad(40);
    this.terrain.update(this.car.position);

    // Snap camera behind car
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

  _initUI() {
    // Populate color swatches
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
        localStorage.setItem('sr_color', c.hex);
        swatchBox.querySelectorAll('.color-swatch').forEach((el) => el.classList.remove('active'));
        btn.classList.add('active');
        if (this.car) this.car.setColor(c.hex);
      });
      swatchBox.appendChild(btn);
    }

    const nameInput = document.getElementById('player-name');
    nameInput.value = this.myName;
    nameInput.addEventListener('input', () => {
      this.myName = nameInput.value.trim() || 'Fahrer';
      localStorage.setItem('sr_name', this.myName);
    });

    const seedInput = document.getElementById('world-seed');
    seedInput.value = this.seed;
    document.getElementById('btn-random-seed').addEventListener('click', () => {
      const s = 'road-' + Math.floor(1000 + Math.random() * 9000);
      seedInput.value = s;
    });

    // Sky selector buttons in HUD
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
      this.sky.applyPreset(key);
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
      this.buildWorld(s, skyKey);
      this._startDriving();
    });

    // Host room button
    document.getElementById('btn-host').addEventListener('click', () => {
      const code = generateRoomCode();
      const s = document.getElementById('world-seed').value.trim() || 'slowroads';
      const skyKey = document.getElementById('lobby-sky').value;
      this.buildWorld(s, skyKey);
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
    document.getElementById('btn-reset').addEventListener('click', () => this.car?.resetToRoad());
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

    // Check URL ?room=CODE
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

    this.net = new MultiplayerClient({
      code,
      isHost,
      name: this.myName,
      color: this.myColor,
      seed,
      sky,
      onStatus: (s) => this._setNetStatus(s),
      onError: (err) => this._setNetStatus(err, true),
      onConnected: () => {
        document.getElementById('hud-room-badge').classList.remove('hidden');
        document.getElementById('btn-copy-code').textContent = `Code: ${code}`;
        document.getElementById('players-panel').classList.remove('hidden');
        if (isHost) {
          this._updateRosterUI(Array.from(this.net.players.values()));
          this._startDriving();
        }
      },
      onWelcome: (data) => {
        this.buildWorld(data.seed, data.sky);
        this._updateRosterUI(data.players);
        this._startDriving();
      },
      onRoster: (players) => {
        this._updateRosterUI(players);
      },
      onSkyChange: (skyKey) => {
        this.sky.applyPreset(skyKey);
        if (this.car) this.car.setHeadlights(this.sky.isNight());
        this._syncSkyButtons(skyKey);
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
        tp.className = 'tp-btn';
        tp.textContent = 'Hin';
        tp.title = `Zu ${p.name} springen`;
        tp.addEventListener('click', () => {
          const rc = this.remoteCars.get(p.id);
          if (rc && rc.hasState) {
            const fx = -Math.sin(rc.heading);
            const fz = -Math.cos(rc.heading);
            this.car.teleportTo(rc.pos.x - fx * 8, rc.pos.z - fz * 8, rc.heading);
          }
        });
        row.appendChild(tp);
      }

      list.appendChild(row);
    }
  }

  _startDriving() {
    this.paused = false;
    document.getElementById('lobby-overlay').classList.add('hidden');
    document.getElementById('hud').classList.remove('hidden');
    this.sound.init();
    if (this.sound.ctx && this.sound.ctx.state === 'suspended') {
      this.sound.ctx.resume().catch(() => {});
    }
  }

  _openMenu() {
    this.paused = true;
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

    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      const code = e.code;
      this.keys.add(code);

      if (code === 'KeyR' && !this.paused) this.car?.resetToRoad();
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

    // Touch controls binding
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

    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) throttle += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) throttle -= 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) steer += 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) steer -= 1;

    return {
      throttle: Math.max(-1, Math.min(1, throttle)),
      steer: Math.max(-1, Math.min(1, steer)),
      handbrake
    };
  }

  _updateCamera(dt) {
    const mode = CAMERA_MODES[this.camModeIdx];
    const fx = -Math.sin(this.car.heading);
    const fz = -Math.cos(this.car.heading);

    if (mode.id === 'hood') {
      const targetPos = new THREE.Vector3(
        this.car.position.x + fx * 0.4,
        this.car.position.y + mode.height,
        this.car.position.z + fz * 0.4
      );
      const targetLook = new THREE.Vector3(
        this.car.position.x + fx * mode.lookAhead,
        this.car.position.y + 1.2 + Math.sin(this.car.groundPitch) * 3.0,
        this.car.position.z + fz * mode.lookAhead
      );
      this.camPos.lerp(targetPos, 1 - Math.exp(-26 * dt));
      this.camLook.lerp(targetLook, 1 - Math.exp(-26 * dt));
    } else {
      const desiredX = this.car.position.x - fx * mode.dist;
      const desiredZ = this.car.position.z - fz * mode.dist;
      const groundAtCam = this.road.getTerrainHeight(desiredX, desiredZ);
      const desiredY = Math.max(groundAtCam + 1.6, this.car.position.y + mode.height);

      const posAlpha = 1 - Math.exp(-8.5 * dt);
      const lookAlpha = 1 - Math.exp(-12.0 * dt);
      this.camPos.lerp(new THREE.Vector3(desiredX, desiredY, desiredZ), posAlpha);
      const targetLook = new THREE.Vector3(
        this.car.position.x + fx * mode.lookAhead,
        this.car.position.y + 1.35,
        this.car.position.z + fz * mode.lookAhead
      );
      this.camLook.lerp(targetLook, lookAlpha);
    }

    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLook);
  }

  _loop(now) {
    requestAnimationFrame((t) => this._loop(t));

    const rawDt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;

    if (this.car && this.road && this.terrain) {
      if (!this.paused) {
        const input = this._readInput();
        this.accumulator += rawDt;
        let steps = 0;
        while (this.accumulator >= this.fixedDt && steps < 4) {
          this.car.step(this.fixedDt, input, this.terrain, this.remoteCars);
          this.accumulator -= this.fixedDt;
          steps++;
        }
        if (steps === 4) this.accumulator = 0;
      }

      // Stream road & terrain around the furthest/local car
      let maxRoadS = this.car.roadS;
      for (const rc of this.remoteCars.values()) {
        if (rc.hasState && rc.roadS > maxRoadS) maxRoadS = rc.roadS;
        rc.update(rawDt);
      }

      this.road.updateChunks(maxRoadS, 950);
      this.terrain.update(this.car.position);
      this.sky.update(this.car.position);
      this._updateCamera(rawDt);
      this.sound.update(this.paused ? 0 : this.car.speed, this.car.offRoad);

      // Update HUD
      const kmh = Math.round(Math.abs(this.car.speed) * 3.6);
      document.getElementById('hud-speed').textContent = kmh;
      document.getElementById('hud-dist').textContent = (this.car.roadS / 1000).toFixed(2);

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
