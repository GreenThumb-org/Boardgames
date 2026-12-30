/* SketchRacer 3D – Main Game Orchestrator, High-FPS 3D Renderer & HUD */
(function (global) {
  'use strict';

  const SR = (global.SketchRacer = global.SketchRacer || {});

  const CUP_TRACKS = ['circuit', 'canyon', 'frost'];
  const BOT_NAMES = ['TurboBot', 'DriftKing', 'SketchAI', 'NeonVex', 'PixelRacer', 'ApexBot'];
  const CAR_COLORS = ['#ff4d6d', '#38bdf8', '#facc15', '#4ade80', '#c084fc', '#fb923c'];

  const $ = id => document.getElementById(id);

  function fmtTime(sec) {
    if (!sec || sec <= 0 || !isFinite(sec)) return '--:--.--';
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const cs = Math.floor((sec * 100) % 100);
    return (m > 0 ? m + ':' : '') + String(s).padStart(2, '0') + '.' + String(cs).padStart(2, '0');
  }

  function ordinal(n) {
    const s = ['th', 'st', 'nd', 'rd'];
    const v = n % 100;
    return n + (s[(v - 20) % 10] || s[v] || s[0]);
  }

  function toPhysicsStats(cbStats) {
    if (!cbStats || !cbStats.ui) return { speed: 1, accel: 1, grip: 1, boost: 1 };
    const u = cbStats.ui;
    return {
      speed: 0.85 + (u.speed / 100) * 0.35,
      accel: 0.85 + (u.accel / 100) * 0.35,
      grip: 0.85 + (u.grip / 100) * 0.35,
      boost: 0.85 + (u.boost / 100) * 0.35
    };
  }

  // ---------------------------------------------------------------------------
  // Pooled Particle System (Zero Per-Frame Allocations)
  // ---------------------------------------------------------------------------
  function createSparkPool(scene, maxCount) {
    const count = maxCount || 180;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const vx = new Float32Array(count);
    const vy = new Float32Array(count);
    const vz = new Float32Array(count);
    const life = new Float32Array(count);
    const maxLife = new Float32Array(count);
    let cursor = 0;

    for (let i = 0; i < count; i++) {
      positions[i * 3 + 1] = -9999;
      life[i] = 0;
    }

    const geo = new THREE.BufferGeometry();
    const posAttr = new THREE.BufferAttribute(positions, 3);
    const colAttr = new THREE.BufferAttribute(colors, 3);
    posAttr.setUsage(THREE.DynamicDrawUsage);
    colAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', posAttr);
    geo.setAttribute('color', colAttr);

    const mat = new THREE.PointsMaterial({
      size: 0.55,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false
    });

    const points = new THREE.Points(geo, mat);
    points.frustumCulled = false;
    scene.add(points);

    function spawn(x, y, z, dvx, dvy, dvz, r, g, b, ttl) {
      const i = cursor;
      cursor = (cursor + 1) % count;
      const i3 = i * 3;
      positions[i3] = x;
      positions[i3 + 1] = y;
      positions[i3 + 2] = z;
      colors[i3] = r;
      colors[i3 + 1] = g;
      colors[i3 + 2] = b;
      vx[i] = dvx;
      vy[i] = dvy;
      vz[i] = dvz;
      life[i] = ttl;
      maxLife[i] = ttl;
    }

    function update(dt) {
      let dirty = false;
      for (let i = 0; i < count; i++) {
        if (life[i] > 0) {
          life[i] -= dt;
          const i3 = i * 3;
          if (life[i] <= 0) {
            positions[i3 + 1] = -9999;
          } else {
            positions[i3] += vx[i] * dt;
            positions[i3 + 1] += vy[i] * dt;
            positions[i3 + 2] += vz[i] * dt;
            vy[i] -= 12 * dt;
          }
          dirty = true;
        }
      }
      if (dirty) {
        posAttr.needsUpdate = true;
        colAttr.needsUpdate = true;
      }
    }

    function dispose() {
      scene.remove(points);
      geo.dispose();
      mat.dispose();
    }

    return { spawn, update, dispose };
  }

  // ---------------------------------------------------------------------------
  // Main Game State
  // ---------------------------------------------------------------------------
  const state = {
    screen: 'lobby', // lobby | studio | race | results
    mode: 'solo', // solo | host | guest
    session: null,
    myId: 'local_p1',
    playerName: 'Racer',
    format: 'cup', // single | cup
    trackId: 'circuit',
    roundIndex: 0,
    fillBots: true,
    roster: [], // human players
    cupPoints: Object.create(null), // id -> total points
    blueprints: Object.create(null), // id -> bp

    // Studio
    studio: null,
    studioReady: false,
    studioTimerId: null,
    studioSecondsLeft: 60,
    myBlueprint: null,

    // Race
    renderer: null,
    scene: null,
    camera: null,
    trackHandle: null,
    track: null,
    sparkPool: null,
    cars: [],
    carMeshes: Object.create(null),
    localCar: null,
    rafId: null,
    lastFrameMs: 0,
    raceStartAt: 0,
    raceTime: 0,
    raceStarted: false,
    raceFinished: false,
    finishTimeoutId: null,
    lastNetSendMs: 0,
    lastBotSendMs: 0,
    lastHudMs: 0,
    minimapBounds: null,

    // Input
    keys: Object.create(null),
    touch: { left: false, right: false, gas: false, brake: false, boost: false, drift: false }
  };

  // ---------------------------------------------------------------------------
  // Screen Switching
  // ---------------------------------------------------------------------------
  function showScreen(name) {
    state.screen = name;
    ['lobby', 'studio', 'race', 'results'].forEach(s => {
      const el = $('screen-' + s);
      if (el) el.classList.toggle('active', s === name);
    });
    if (name !== 'studio' && state.studio) {
      state.studio.stopPreview();
    }
    if (name !== 'race') {
      stopRaceLoop();
    }
  }

  function setLobbyStatus(msg, isErr) {
    const el = $('lobby-status');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = isErr ? '#fb7185' : '';
  }

  // ---------------------------------------------------------------------------
  // Lobby UI & Networking
  // ---------------------------------------------------------------------------
  function renderLobbyRoster() {
    const list = $('lobby-player-list');
    if (!list) return;
    list.innerHTML = '';
    state.roster.forEach((p, idx) => {
      const li = document.createElement('li');
      const dot = document.createElement('span');
      dot.style.cssText = 'display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:8px;background:' + (p.color || CAR_COLORS[idx % CAR_COLORS.length]);
      li.appendChild(dot);
      const label = document.createTextNode(p.name + (p.isHost ? ' (Host)' : '') + (p.id === state.myId ? ' [You]' : ''));
      li.appendChild(label);
      list.appendChild(li);
    });
    updateStudioReadyCount();
  }

  function leaveOnlineRoom() {
    if (state.session) {
      state.session.close();
      state.session = null;
    }
    state.mode = 'solo';
    state.roster = [];
    const panel = $('lobby-room-panel');
    if (panel) panel.classList.add('hidden');
    setLobbyStatus('');
    showScreen('lobby');
  }

  function startOnlineSession(isHost, code) {
    if (state.session) state.session.close();
    state.playerName = ($('input-name') && $('input-name').value.trim()) || (isHost ? 'Host' : 'Racer');
    state.mode = isHost ? 'host' : 'guest';
    setLobbyStatus(isHost ? 'Creating room...' : 'Joining room ' + code + '...');

    const session = SR.Net.createSession({
      code: code,
      isHost: isHost,
      playerName: state.playerName,
      onConnected: (roomCode) => {
        state.myId = session.myId;
        setLobbyStatus(isHost ? 'Room open! Share the code.' : 'Connected to room ' + roomCode + '!');
        const panel = $('lobby-room-panel');
        if (panel) panel.classList.remove('hidden');
        const disp = $('room-code-display');
        if (disp) disp.textContent = roomCode;
        const hostSettings = $('host-settings');
        if (hostSettings) hostSettings.style.display = isHost ? '' : 'none';
        const btnStart = $('btn-start-match');
        if (btnStart) btnStart.style.display = isHost ? '' : 'none';
      },
      onRoster: (roster) => {
        state.roster = roster;
        roster.forEach(p => {
          if (typeof p.cupPoints === 'number') state.cupPoints[p.id] = p.cupPoints;
        });
        renderLobbyRoster();
        if (state.mode === 'host' && state.screen === 'studio') {
          checkAllReadyInStudio();
        }
      },
      onPhase: (phase, payload) => {
        handlePhaseTransition(phase, payload || {});
      },
      onBlueprint: (pid, bp) => {
        state.blueprints[pid] = SR.CarBuilder.sanitizeBlueprint(bp);
      },
      onCarState: (snap) => {
        if (state.screen !== 'race') return;
        const car = state.cars.find(c => c.id === snap.id);
        if (car && car !== state.localCar) {
          SR.Physics.applyRemoteSnapshot(car, snap, performance.now());
        }
      },
      onBotStates: (list) => {
        if (state.screen !== 'race' || state.mode === 'host') return;
        const now = performance.now();
        for (let i = 0; i < list.length; i++) {
          const snap = list[i];
          const car = state.cars.find(c => c.id === snap.id);
          if (car && car.isBot) {
            SR.Physics.applyRemoteSnapshot(car, snap, now);
          }
        }
      },
      onFinish: (pid, ft) => {
        const car = state.cars.find(c => c.id === pid);
        if (car && !car.finished) {
          car.finished = true;
          car.finishTime = ft || state.raceTime;
        }
        if (state.mode === 'host') checkRaceEnd();
      },
      onStatus: (status) => {
        if (status === 'reconnecting') setLobbyStatus('Reconnecting...');
        else if (status === 'connected' && state.screen === 'lobby') setLobbyStatus('Connected!');
      },
      onError: (errCode, msg) => {
        setLobbyStatus(msg || 'Connection error', true);
        if (!isHost && state.screen === 'lobby') {
          const panel = $('lobby-room-panel');
          if (panel) panel.classList.add('hidden');
        }
      },
      onPeerLeave: (pid) => {
        // If mid-race, remote car becomes inactive
        const car = state.cars.find(c => c.id === pid);
        if (car) car.disconnected = true;
      }
    });

    state.session = session;
    state.myId = session.myId;
    session.start();
  }

  // ---------------------------------------------------------------------------
  // Phase Orchestration
  // ---------------------------------------------------------------------------
  function handlePhaseTransition(phase, payload) {
    if (phase === 'studio') {
      state.format = payload.format || state.format;
      state.trackId = payload.trackId || state.trackId;
      state.roundIndex = typeof payload.roundIndex === 'number' ? payload.roundIndex : 0;
      state.fillBots = payload.fillBots !== undefined ? !!payload.fillBots : true;
      enterStudio(payload.duration || 60, payload.isTuning || false);
    } else if (phase === 'race') {
      state.trackId = payload.trackId || state.trackId;
      state.roundIndex = typeof payload.roundIndex === 'number' ? payload.roundIndex : state.roundIndex;
      state.fillBots = payload.fillBots !== undefined ? !!payload.fillBots : state.fillBots;
      // Ensure our latest blueprint is broadcast
      if (state.studio) {
        state.myBlueprint = state.studio.getBlueprint();
        state.blueprints[state.myId] = state.myBlueprint;
        if (state.session) state.session.sendBlueprint(state.myBlueprint);
      }
      enterRace(payload.startAt || (Date.now() + 3400));
    } else if (phase === 'results') {
      if (payload.cupPoints) {
        Object.assign(state.cupPoints, payload.cupPoints);
      }
      enterResults(payload.standings || null);
    } else if (phase === 'lobby') {
      showScreen('lobby');
    }
  }

  // ---------------------------------------------------------------------------
  // Studio Phase
  // ---------------------------------------------------------------------------
  function initStudioOnce() {
    if (state.studio) return;
    const canvasEl = $('draw-canvas');
    const previewEl = $('preview-3d');
    if (!canvasEl || !previewEl) return;

    state.studio = SR.CarBuilder.createStudio(canvasEl, previewEl, {
      onUpdate: (stats, inkPct, bp) => {
        state.myBlueprint = bp;
        const inkBar = $('ink-bar');
        const inkText = $('ink-text');
        if (inkBar) inkBar.style.width = Math.min(100, Math.round(inkPct)) + '%';
        if (inkText) inkText.textContent = Math.round(inkPct) + '%';
        if (stats && stats.ui) {
          const map = {
            'stat-speed': stats.ui.speed,
            'stat-accel': stats.ui.accel,
            'stat-grip': stats.ui.grip,
            'stat-stability': stats.ui.stability,
            'stat-boost': stats.ui.boost
          };
          Object.keys(map).forEach(id => {
            const el = $(id);
            if (el) el.style.width = Math.round(map[id]) + '%';
          });
        }
      },
      onToolChange: (tool) => {
        ['draw', 'erase', 'wheel', 'spoiler', 'booster'].forEach(t => {
          const btn = $('tool-' + t);
          if (btn) btn.classList.toggle('active', t === tool);
        });
      }
    });

    // Wire tool buttons
    ['draw', 'erase', 'wheel', 'spoiler', 'booster'].forEach(t => {
      const btn = $('tool-' + t);
      if (btn) btn.addEventListener('click', () => state.studio.setTool(t));
    });

    // Wire color swatches
    const swatches = document.querySelectorAll('#color-palette .color-swatch');
    swatches.forEach(sw => {
      sw.addEventListener('click', () => {
        swatches.forEach(s => s.classList.remove('active'));
        sw.classList.add('active');
        state.studio.setColor(sw.getAttribute('data-color'));
      });
    });

    if ($('btn-undo')) $('btn-undo').addEventListener('click', () => state.studio.undo());
    if ($('btn-clear')) $('btn-clear').addEventListener('click', () => state.studio.clear());
    if ($('btn-preset-racer')) $('btn-preset-racer').addEventListener('click', () => state.studio.loadPreset('racer'));
    if ($('btn-preset-monster')) $('btn-preset-monster').addEventListener('click', () => state.studio.loadPreset('monster'));
    if ($('btn-preset-wedge')) $('btn-preset-wedge').addEventListener('click', () => state.studio.loadPreset('wedge'));
  }

  function updateStudioReadyCount() {
    const el = $('studio-ready-count');
    if (!el) return;
    if (state.mode === 'solo') {
      el.textContent = state.studioReady ? '1 / 1 Ready' : 'Solo Mode';
      return;
    }
    const readyCount = state.roster.filter(p => p.ready).length;
    el.textContent = readyCount + ' / ' + state.roster.length + ' Ready';
  }

  function checkAllReadyInStudio() {
    if (state.mode !== 'host' || state.screen !== 'studio') return;
    if (state.roster.length > 0 && state.roster.every(p => p.ready)) {
      launchRaceFromStudio();
    }
  }

  function launchRaceFromStudio() {
    if (state.studioTimerId) {
      clearInterval(state.studioTimerId);
      state.studioTimerId = null;
    }
    if (state.studio) {
      state.myBlueprint = state.studio.getBlueprint();
      state.blueprints[state.myId] = state.myBlueprint;
      if (state.session) state.session.sendBlueprint(state.myBlueprint);
    }
    const startAt = Date.now() + 3400;
    if (state.mode === 'host' && state.session) {
      state.session.broadcastPhase('race', {
        trackId: state.trackId,
        roundIndex: state.roundIndex,
        fillBots: state.fillBots,
        startAt: startAt
      });
    } else if (state.mode === 'solo') {
      enterRace(startAt);
    }
  }

  function enterStudio(durationSec, isTuning) {
    initStudioOnce();
    showScreen('studio');
    state.studioReady = false;
    state.studioSecondsLeft = durationSec || 60;

    const track = SR.Tracks.getTrack(state.trackId);
    const titleEl = $('studio-title');
    if (titleEl) {
      titleEl.textContent = isTuning
        ? ('Pit Stop Tuning — Next: ' + (track ? track.name : state.trackId))
        : ('Sketch Your Racer — ' + (track ? track.name : state.trackId));
    }

    const readyBtn = $('btn-studio-ready');
    if (readyBtn) {
      readyBtn.textContent = 'Ready to Race!';
      readyBtn.classList.remove('is-ready');
    }

    if (state.studio) {
      state.studio.startPreview();
    }

    updateStudioReadyCount();
    const timerEl = $('studio-timer');
    if (timerEl) timerEl.textContent = state.studioSecondsLeft + 's';

    if (state.studioTimerId) clearInterval(state.studioTimerId);
    state.studioTimerId = setInterval(() => {
      state.studioSecondsLeft--;
      if (timerEl) timerEl.textContent = Math.max(0, state.studioSecondsLeft) + 's';
      if (state.studioSecondsLeft <= 0) {
        clearInterval(state.studioTimerId);
        state.studioTimerId = null;
        if (state.mode === 'solo' || state.mode === 'host') {
          launchRaceFromStudio();
        } else if (state.studio && state.session) {
          state.myBlueprint = state.studio.getBlueprint();
          state.session.sendBlueprint(state.myBlueprint);
        }
      }
    }, 1000);
  }

  // ---------------------------------------------------------------------------
  // Race Phase (High-FPS 3D Renderer + Physics + HUD + Minimap)
  // ---------------------------------------------------------------------------
  function ensureRenderer() {
    const container = $('race-container');
    if (!container) return;
    if (!state.renderer) {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(global.devicePixelRatio || 1, 1.5));
      renderer.setSize(container.clientWidth || global.innerWidth, container.clientHeight || global.innerHeight);
      renderer.shadowMap.enabled = false;
      container.innerHTML = '';
      container.appendChild(renderer.domElement);
      state.renderer = renderer;

      global.addEventListener('resize', () => {
        if (!state.renderer || !state.camera) return;
        const w = container.clientWidth || global.innerWidth;
        const h = container.clientHeight || global.innerHeight;
        state.camera.aspect = w / h;
        state.camera.updateProjectionMatrix();
        state.renderer.setSize(w, h);
      });
    } else {
      const w = container.clientWidth || global.innerWidth;
      const h = container.clientHeight || global.innerHeight;
      state.renderer.setSize(w, h);
    }
  }

  function disposeRaceScene() {
    if (state.sparkPool) {
      state.sparkPool.dispose();
      state.sparkPool = null;
    }
    if (state.trackHandle) {
      state.trackHandle.dispose();
      state.trackHandle = null;
    }
    Object.keys(state.carMeshes).forEach(id => {
      const m = state.carMeshes[id];
      if (m && m.userData && m.userData.dispose) m.userData.dispose();
      if (state.scene && m) state.scene.remove(m);
    });
    state.carMeshes = Object.create(null);
    state.cars = [];
    state.localCar = null;
  }

  function stopRaceLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
    if (state.finishTimeoutId) {
      clearTimeout(state.finishTimeoutId);
      state.finishTimeoutId = null;
    }
  }

  function computeMinimapBounds(track) {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const samples = track.samples;
    for (let i = 0; i < samples.length; i++) {
      const p = samples[i].pos;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const pad = 25;
    return {
      minX: minX - pad,
      maxX: maxX + pad,
      minZ: minZ - pad,
      maxZ: maxZ + pad
    };
  }

  function enterRace(startAtMs) {
    showScreen('race');
    ensureRenderer();
    disposeRaceScene();

    const scene = new THREE.Scene();
    state.scene = scene;

    const trackHandle = SR.Tracks.buildTrackScene(scene, state.trackId);
    state.trackHandle = trackHandle;
    state.track = trackHandle.track;
    state.minimapBounds = computeMinimapBounds(state.track);

    const theme = state.track.theme || {};
    scene.background = new THREE.Color(theme.skyColor || 0x1a2639);
    scene.fog = new THREE.Fog(theme.fogColor || theme.skyColor || 0x1a2639, 120, 460);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x334155, 0.95);
    scene.add(hemi);
    const dir = new THREE.DirectionalLight(0xfffbeb, 0.85);
    dir.position.set(80, 140, 60);
    scene.add(dir);

    const container = $('race-container');
    const w = (container && container.clientWidth) || global.innerWidth;
    const h = (container && container.clientHeight) || global.innerHeight;
    const camera = new THREE.PerspectiveCamera(62, w / h, 0.5, 650);
    state.camera = camera;

    state.sparkPool = createSparkPool(scene, 180);

    // Build participant list (humans + AI bots up to 6)
    const participants = [];
    if (state.mode === 'solo') {
      participants.push({
        id: state.myId,
        name: state.playerName,
        isBot: false,
        slot: 0,
        color: CAR_COLORS[0],
        bp: state.myBlueprint || SR.CarBuilder.getPreset('racer')
      });
    } else {
      state.roster.forEach((p, idx) => {
        participants.push({
          id: p.id,
          name: p.name,
          isBot: false,
          slot: typeof p.slot === 'number' ? p.slot : idx,
          color: p.color || CAR_COLORS[idx % CAR_COLORS.length],
          bp: state.blueprints[p.id] || SR.CarBuilder.getPreset('racer')
        });
      });
    }

    if (state.fillBots) {
      const usedSlots = new Set(participants.map(p => p.slot));
      let botIdx = 0;
      for (let slot = 0; slot < 6 && participants.length < 6; slot++) {
        if (usedSlots.has(slot)) continue;
        usedSlots.add(slot);
        participants.push({
          id: 'bot_' + slot,
          name: BOT_NAMES[botIdx % BOT_NAMES.length],
          isBot: true,
          slot: slot,
          color: CAR_COLORS[slot % CAR_COLORS.length],
          bp: SR.CarBuilder.generateBotBlueprint(slot + state.roundIndex * 3)
        });
        botIdx++;
      }
    }

    // Create car states and 3D meshes
    state.cars = [];
    participants.forEach(p => {
      const gridSlot = state.track.startGrid[p.slot % state.track.startGrid.length];
      const cbStats = SR.CarBuilder.computeStats(p.bp);
      const physStats = toPhysicsStats(cbStats);
      const car = SR.Physics.createCarState(p.id, p.name, p.isBot, p.bp, physStats, gridSlot);
      car.color = p.color;
      state.cars.push(car);
      if (p.id === state.myId) state.localCar = car;

      const mesh = SR.CarBuilder.buildCarMesh(p.bp, { name: p.name });
      mesh.position.set(car.x, car.y, car.z);
      mesh.rotation.y = car.yaw;
      scene.add(mesh);
      state.carMeshes[p.id] = mesh;
    });

    if (!state.localCar && state.cars.length > 0) {
      state.localCar = state.cars[0];
    }

    // Position camera behind local car immediately
    if (state.localCar) {
      const c = state.localCar;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      camera.position.set(c.x - fx * 11, c.y + 4.8, c.z - fz * 11);
      camera.lookAt(c.x + fx * 8, c.y + 1.5, c.z + fz * 8);
    }

    const hudTrack = $('hud-track');
    if (hudTrack) hudTrack.textContent = state.track.name;
    const hudWrong = $('hud-wrong-way');
    if (hudWrong) hudWrong.classList.add('hidden');

    state.raceStartAt = startAtMs;
    state.raceTime = 0;
    state.raceStarted = false;
    state.raceFinished = false;
    state.lastFrameMs = performance.now();
    state.lastNetSendMs = 0;
    state.lastBotSendMs = 0;
    state.lastHudMs = 0;

    state.rafId = requestAnimationFrame(raceLoop);
  }

  function readLocalInput() {
    const k = state.keys;
    const t = state.touch;
    let throttle = 0;
    if (k['KeyW'] || k['ArrowUp'] || t.gas) throttle += 1;
    if (k['KeyS'] || k['ArrowDown'] || t.brake) throttle -= 1;

    let steer = 0;
    if (k['KeyD'] || k['ArrowRight'] || t.right) steer += 1;
    if (k['KeyA'] || k['ArrowLeft'] || t.left) steer -= 1;

    const drift = !!(k['Space'] || t.drift);
    const boost = !!(k['ShiftLeft'] || k['ShiftRight'] || t.boost);
    return { throttle, steer, drift, boost };
  }

  function checkRaceEnd() {
    if (state.raceFinished) return;
    const humans = state.cars.filter(c => !c.isBot && !c.disconnected);
    const allHumansDone = humans.length > 0 && humans.every(c => c.finished);
    const anyHumanDone = humans.some(c => c.finished);

    if (allHumansDone) {
      finishRaceAndShowResults();
    } else if (anyHumanDone && !state.finishTimeoutId) {
      // Give remaining racers 12s after first human finishes
      state.finishTimeoutId = setTimeout(() => {
        finishRaceAndShowResults();
      }, 12000);
    }
  }

  function finishRaceAndShowResults() {
    if (state.raceFinished) return;
    state.raceFinished = true;
    if (state.finishTimeoutId) {
      clearTimeout(state.finishTimeoutId);
      state.finishTimeoutId = null;
    }

    const sorted = getSortedCars();
    const standings = sorted.map((c, idx) => {
      const pts = SR.Net.CUP_POINTS[idx] || 1;
      state.cupPoints[c.id] = (state.cupPoints[c.id] || 0) + pts;
      return {
        id: c.id,
        name: c.name,
        isBot: c.isBot,
        finished: c.finished,
        finishTime: c.finishTime || 0,
        racePoints: pts,
        cupPoints: state.cupPoints[c.id]
      };
    });

    if (state.mode === 'host' && state.session) {
      state.session.updateCupPoints(state.cupPoints);
      state.session.broadcastPhase('results', {
        standings: standings,
        cupPoints: state.cupPoints
      });
    } else if (state.mode === 'solo') {
      enterResults(standings);
    }
  }

  function getSortedCars() {
    return state.cars.slice().sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime || 9999) - (b.finishTime || 9999);
      if (a.finished) return -1;
      if (b.finished) return 1;
      return (b.totalProgress || 0) - (a.totalProgress || 0);
    });
  }

  function raceLoop(nowMs) {
    state.rafId = requestAnimationFrame(raceLoop);
    const rawDt = (nowMs - state.lastFrameMs) / 1000;
    state.lastFrameMs = nowMs;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);

    const wallNow = Date.now();
    const msToStart = state.raceStartAt - wallNow;
    const cdEl = $('hud-countdown');

    if (msToStart > 0) {
      const sec = Math.ceil(msToStart / 1000);
      if (cdEl) {
        cdEl.classList.remove('hidden');
        cdEl.textContent = sec <= 3 ? String(sec) : 'GET READY';
      }
    } else {
      if (!state.raceStarted) {
        state.raceStarted = true;
        if (cdEl) {
          cdEl.textContent = 'GO!';
          setTimeout(() => { if (cdEl) cdEl.classList.add('hidden'); }, 700);
        }
      }
      state.raceTime += dt;

      // 1. Step local car (full 60-FPS local physics, zero lag!)
      if (state.localCar) {
        const wasFinished = state.localCar.finished;
        const input = state.localCar.finished
          ? SR.Physics.computeBotInput(state.localCar, state.track, state.cars, dt)
          : readLocalInput();
        SR.Physics.stepCar(state.localCar, input, state.track, dt, state.raceTime);
        if (!wasFinished && state.localCar.finished) {
          if (state.session) state.session.sendFinish(state.localCar.finishTime);
          if (state.mode === 'solo' || state.mode === 'host') checkRaceEnd();
        }
      }

      // 2. Step AI bots (Solo or Host) OR interpolate remote cars
      const isHostOrSolo = (state.mode === 'solo' || state.mode === 'host');
      for (let i = 0; i < state.cars.length; i++) {
        const car = state.cars[i];
        if (car === state.localCar) continue;
        if (car.isBot && isHostOrSolo) {
          const botInput = SR.Physics.computeBotInput(car, state.track, state.cars, dt);
          SR.Physics.stepCar(car, botInput, state.track, dt, state.raceTime);
        } else {
          SR.Physics.interpolateRemoteCar(car, dt);
        }
      }

      // 3. Car-to-car collisions
      SR.Physics.resolveCarCollisions(state.cars);

      // 4. Network broadcasts (~15 Hz = every 66ms)
      if (state.session && state.localCar && nowMs - state.lastNetSendMs >= 66) {
        state.lastNetSendMs = nowMs;
        state.session.sendCarState(state.localCar);
      }
      if (state.session && state.mode === 'host' && nowMs - state.lastBotSendMs >= 75) {
        state.lastBotSendMs = nowMs;
        const bots = state.cars.filter(c => c.isBot);
        if (bots.length > 0) state.session.sendBotStates(bots);
      }
    }

    // 5. Sync 3D meshes + wheel spin + boost flames + sparks
    for (let i = 0; i < state.cars.length; i++) {
      const car = state.cars[i];
      const mesh = state.carMeshes[car.id];
      if (!mesh) continue;

      mesh.position.set(car.x, car.y, car.z);
      mesh.rotation.y = car.yaw + (car.driftAngle || 0) * 0.45;
      // Subtle pitch/roll
      mesh.rotation.z = -(car.driftAngle || 0) * 0.12;

      const ud = mesh.userData;
      if (ud && ud.wheels) {
        const spin = (car.speed || 0) * dt * 1.4;
        for (let w = 0; w < ud.wheels.length; w++) {
          ud.wheels[w].rotation.x += spin;
        }
      }
      if (ud && ud.boostFlames) {
        const showFlame = !!car.boosting;
        for (let f = 0; f < ud.boostFlames.length; f++) {
          ud.boostFlames[f].visible = showFlame;
          if (showFlame) {
            ud.boostFlames[f].scale.z = 0.8 + Math.random() * 0.6;
          }
        }
      }

      // Pooled sparks for boost or drift
      if (state.sparkPool && (car.boosting || Math.abs(car.driftAngle || 0) > 0.18)) {
        const fx = Math.sin(car.yaw);
        const fz = Math.cos(car.yaw);
        const sx = car.x - fx * 2.1 + (Math.random() - 0.5) * 1.0;
        const sy = car.y + 0.35;
        const sz = car.z - fz * 2.1 + (Math.random() - 0.5) * 1.0;
        if (car.boosting) {
          state.sparkPool.spawn(sx, sy, sz, -fx * 6, 1.5 + Math.random() * 2, -fz * 6, 0.2, 0.85, 1.0, 0.28);
        } else {
          state.sparkPool.spawn(sx, sy, sz, (Math.random() - 0.5) * 4, 2 + Math.random() * 2, (Math.random() - 0.5) * 4, 1.0, 0.65, 0.15, 0.25);
        }
      }
    }

    if (state.sparkPool) state.sparkPool.update(dt);

    // 6. Smooth chase camera with boost FOV kick
    if (state.localCar && state.camera) {
      const c = state.localCar;
      const fx = Math.sin(c.yaw);
      const fz = Math.cos(c.yaw);
      const targetX = c.x - fx * 11.2;
      const targetY = c.y + 4.9;
      const targetZ = c.z - fz * 11.2;
      const camLerp = 1 - Math.exp(-8.5 * dt);
      state.camera.position.x += (targetX - state.camera.position.x) * camLerp;
      state.camera.position.y += (targetY - state.camera.position.y) * camLerp;
      state.camera.position.z += (targetZ - state.camera.position.z) * camLerp;
      state.camera.lookAt(c.x + fx * 9, c.y + 1.4, c.z + fz * 9);

      const targetFov = c.boosting ? 74 : 62;
      if (Math.abs(state.camera.fov - targetFov) > 0.1) {
        state.camera.fov += (targetFov - state.camera.fov) * (1 - Math.exp(-7 * dt));
        state.camera.updateProjectionMatrix();
      }
    }

    // 7. Render 3D scene
    if (state.renderer && state.scene && state.camera) {
      state.renderer.render(state.scene, state.camera);
    }

    // 8. Throttled HUD + Minimap update (~15 Hz)
    if (nowMs - state.lastHudMs >= 66) {
      state.lastHudMs = nowMs;
      updateHud();
      drawMinimap();
    }
  }

  function updateHud() {
    if (!state.localCar) return;
    const c = state.localCar;
    const sorted = getSortedCars();
    const myRank = sorted.findIndex(x => x.id === c.id) + 1;

    const hudPos = $('hud-pos');
    if (hudPos) hudPos.textContent = ordinal(myRank) + ' / ' + sorted.length;

    const hudLap = $('hud-lap');
    if (hudLap) hudLap.textContent = 'LAP ' + Math.min(c.lap || 1, state.track.laps) + '/' + state.track.laps;

    const hudSpeed = $('hud-speed');
    if (hudSpeed) hudSpeed.textContent = String(Math.round(Math.abs(c.speed || 0) * 3.6));

    const hudBoost = $('hud-boost-bar');
    if (hudBoost) hudBoost.style.width = Math.round(Math.max(0, Math.min(1, c.boostFuel || 0)) * 100) + '%';

    const hudDrift = $('hud-drift');
    if (hudDrift) {
      const charge = c.driftCharge || 0;
      if (charge > 0.08) {
        hudDrift.textContent = charge > 0.75 ? 'TURBO READY!' : 'DRIFTING...';
        hudDrift.classList.remove('hidden');
      } else {
        hudDrift.classList.add('hidden');
      }
    }

    const hudWrong = $('hud-wrong-way');
    if (hudWrong) {
      hudWrong.classList.toggle('hidden', !c.wrongWay);
    }

    const hudStandings = $('hud-standings');
    if (hudStandings) {
      let html = '';
      for (let i = 0; i < sorted.length; i++) {
        const r = sorted[i];
        const isMe = r.id === state.myId;
        html += '<div style="display:flex;justify-content:space-between;gap:8px;font-weight:' + (isMe ? '700' : '400') + ';color:' + (isMe ? '#38bdf8' : '#e2e8f0') + '">' +
          '<span>' + (i + 1) + '. ' + r.name + '</span>' +
          '<span>' + (r.finished ? 'FIN' : 'L' + Math.min(r.lap || 1, state.track.laps)) + '</span></div>';
      }
      hudStandings.innerHTML = html;
    }
  }

  function drawMinimap() {
    const canvas = $('hud-minimap');
    if (!canvas || !state.track || !state.minimapBounds) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const b = state.minimapBounds;
    const spanX = b.maxX - b.minX || 1;
    const spanZ = b.maxZ - b.minZ || 1;
    const scale = Math.min((w - 16) / spanX, (h - 16) / spanZ);
    const ox = (w - spanX * scale) * 0.5;
    const oz = (h - spanZ * scale) * 0.5;

    const toX = x => ox + (x - b.minX) * scale;
    const toY = z => oz + (z - b.minZ) * scale;

    // Track outline
    const samples = state.track.samples;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i += 2) {
      const p = samples[i].pos;
      if (i === 0) ctx.moveTo(toX(p.x), toY(p.z));
      else ctx.lineTo(toX(p.x), toY(p.z));
    }
    ctx.closePath();
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Car dots
    for (let i = 0; i < state.cars.length; i++) {
      const c = state.cars[i];
      const isMe = c.id === state.myId;
      ctx.beginPath();
      ctx.arc(toX(c.x), toY(c.z), isMe ? 4.5 : 3.2, 0, Math.PI * 2);
      ctx.fillStyle = isMe ? '#ffffff' : (c.color || '#38bdf8');
      ctx.fill();
      if (isMe) {
        ctx.strokeStyle = '#0ea5e9';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Results Phase
  // ---------------------------------------------------------------------------
  function enterResults(standings) {
    showScreen('results');
    const isCup = state.format === 'cup';
    const hasNextCupTrack = isCup && (state.roundIndex + 1 < CUP_TRACKS.length);

    const titleEl = $('results-title');
    if (titleEl) {
      if (isCup && !hasNextCupTrack) {
        titleEl.textContent = 'Final Cup Podium!';
      } else {
        const track = SR.Tracks.getTrack(state.trackId);
        titleEl.textContent = 'Race Results — ' + (track ? track.name : state.trackId);
      }
    }

    const table = $('results-table');
    if (table && standings) {
      let html = '<table><thead><tr><th>#</th><th>Racer</th><th>Time</th><th>Pts</th>' + (isCup ? '<th>Cup Total</th>' : '') + '</tr></thead><tbody>';
      const displayList = (isCup && !hasNextCupTrack)
        ? standings.slice().sort((a, b) => (b.cupPoints || 0) - (a.cupPoints || 0))
        : standings;

      displayList.forEach((row, idx) => {
        const isMe = row.id === state.myId;
        html += '<tr' + (isMe ? ' style="color:#38bdf8;font-weight:700"' : '') + '>' +
          '<td>' + (idx + 1) + '</td>' +
          '<td>' + row.name + (row.isBot ? ' (AI)' : '') + '</td>' +
          '<td>' + (row.finished ? fmtTime(row.finishTime) : 'DNF') + '</td>' +
          '<td>+' + row.racePoints + '</td>' +
          (isCup ? '<td><strong>' + row.cupPoints + '</strong></td>' : '') +
          '</tr>';
      });
      html += '</tbody></table>';
      table.innerHTML = html;
    }

    const nextBtn = $('btn-results-next');
    if (nextBtn) {
      if (state.mode === 'guest') {
        nextBtn.textContent = 'Waiting for Host...';
        nextBtn.disabled = true;
      } else {
        nextBtn.disabled = false;
        nextBtn.textContent = hasNextCupTrack ? 'Next Cup Track (25s Pit Tuning)' : 'Back to Lobby';
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Input & Event Wiring
  // ---------------------------------------------------------------------------
  function bindInputs() {
    global.addEventListener('keydown', e => {
      state.keys[e.code] = true;
      if (state.screen === 'race' && ['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].indexOf(e.code) !== -1) {
        e.preventDefault();
      }
    });
    global.addEventListener('keyup', e => {
      state.keys[e.code] = false;
    });

    const touchMap = [
      ['touch-left', 'left'],
      ['touch-right', 'right'],
      ['touch-gas', 'gas'],
      ['touch-brake', 'brake'],
      ['touch-boost', 'boost'],
      ['touch-drift', 'drift']
    ];
    touchMap.forEach(([id, key]) => {
      const el = $(id);
      if (!el) return;
      const onDown = e => { e.preventDefault(); state.touch[key] = true; };
      const onUp = e => { e.preventDefault(); state.touch[key] = false; };
      el.addEventListener('pointerdown', onDown);
      el.addEventListener('pointerup', onUp);
      el.addEventListener('pointerleave', onUp);
      el.addEventListener('pointercancel', onUp);
    });
  }

  function bindUi() {
    // Solo
    if ($('btn-solo')) {
      $('btn-solo').addEventListener('click', () => {
        if (state.session) { state.session.close(); state.session = null; }
        state.mode = 'solo';
        state.myId = 'local_p1';
        state.playerName = ($('input-name') && $('input-name').value.trim()) || 'Racer';
        state.format = ($('select-format') && $('select-format').value) || 'cup';
        state.trackId = state.format === 'cup' ? CUP_TRACKS[0] : (($('select-track') && $('select-track').value) || 'circuit');
        state.roundIndex = 0;
        state.fillBots = $('check-bots') ? $('check-bots').checked : true;
        state.cupPoints = Object.create(null);
        enterStudio(60, false);
      });
    }

    // Host Online
    if ($('btn-host')) {
      $('btn-host').addEventListener('click', () => {
        const code = SR.Net.generateRoomCode();
        startOnlineSession(true, code);
      });
    }

    // Join Online
    if ($('btn-join')) {
      $('btn-join').addEventListener('click', () => {
        const input = $('input-room-code');
        const code = input ? input.value.trim().toUpperCase() : '';
        if (!code || code.length < 4) {
          setLobbyStatus('Please enter a valid room code.', true);
          return;
        }
        startOnlineSession(false, code);
      });
    }

    // Copy Room Code
    if ($('btn-copy-code')) {
      $('btn-copy-code').addEventListener('click', () => {
        const code = $('room-code-display') ? $('room-code-display').textContent : '';
        if (code && navigator.clipboard) {
          navigator.clipboard.writeText(code).then(() => setLobbyStatus('Room code copied!'));
        }
      });
    }

    // Leave Room
    if ($('btn-leave-room')) {
      $('btn-leave-room').addEventListener('click', leaveOnlineRoom);
    }

    // Host Start Match
    if ($('btn-start-match')) {
      $('btn-start-match').addEventListener('click', () => {
        if (state.mode !== 'host' || !state.session) return;
        state.format = ($('select-format') && $('select-format').value) || 'cup';
        state.trackId = state.format === 'cup' ? CUP_TRACKS[0] : (($('select-track') && $('select-track').value) || 'circuit');
        state.roundIndex = 0;
        state.fillBots = $('check-bots') ? $('check-bots').checked : true;
        state.cupPoints = Object.create(null);
        state.session.resetReadyStates();
        state.session.broadcastPhase('studio', {
          format: state.format,
          trackId: state.trackId,
          roundIndex: 0,
          fillBots: state.fillBots,
          duration: 60,
          isTuning: false
        });
      });
    }

    // Studio Ready
    if ($('btn-studio-ready')) {
      $('btn-studio-ready').addEventListener('click', () => {
        if (state.studio) {
          state.myBlueprint = state.studio.getBlueprint();
          state.blueprints[state.myId] = state.myBlueprint;
          if (state.session) state.session.sendBlueprint(state.myBlueprint);
        }
        if (state.mode === 'solo') {
          state.studioReady = true;
          launchRaceFromStudio();
          return;
        }
        state.studioReady = !state.studioReady;
        const btn = $('btn-studio-ready');
        if (btn) {
          btn.textContent = state.studioReady ? 'Ready! (Waiting...)' : 'Ready to Race!';
          btn.classList.toggle('is-ready', state.studioReady);
        }
        if (state.session) state.session.setReady(state.studioReady);
      });
    }

    // Results Next
    if ($('btn-results-next')) {
      $('btn-results-next').addEventListener('click', () => {
        const isCup = state.format === 'cup';
        const hasNext = isCup && (state.roundIndex + 1 < CUP_TRACKS.length);
        if (hasNext) {
          state.roundIndex++;
          state.trackId = CUP_TRACKS[state.roundIndex];
          if (state.mode === 'host' && state.session) {
            state.session.resetReadyStates();
            state.session.broadcastPhase('studio', {
              format: state.format,
              trackId: state.trackId,
              roundIndex: state.roundIndex,
              fillBots: state.fillBots,
              duration: 25,
              isTuning: true
            });
          } else if (state.mode === 'solo') {
            enterStudio(25, true);
          }
        } else {
          if (state.mode === 'host' && state.session) {
            state.session.broadcastPhase('lobby', {});
          } else {
            showScreen('lobby');
          }
        }
      });
    }
  }

  function init() {
    bindInputs();
    bindUi();
    showScreen('lobby');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  SR.Game = {
    state,
    showScreen,
    enterStudio,
    enterRace,
    enterResults
  };
})(typeof window !== 'undefined' ? window : globalThis);
