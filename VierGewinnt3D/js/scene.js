import * as THREE from 'three';

const SIZE = 4;
const LIGHT = 1;
const DARK = 2;

const GRID_STEP = 1.42;
const BASE_SIZE = 6.32;
const BASE_BODY_H = 0.36;
const BASE_BEVEL_T = 0.09;
const BASE_BEVEL_S = 0.1;
const BASE_TOP_Y = 0;
const BASE_BOTTOM_Y = -(BASE_BODY_H + BASE_BEVEL_T * 2);

const PEG_RADIUS = 0.132;
const PEG_TIP_CLEARANCE = 0.25;

const BEAD_RADIUS = 0.54;
const BEAD_HEIGHT = 0.90;
const LAYER_STEP_COMPACT = BEAD_HEIGHT;
const EXPLODE_FACTOR = 1.68;

const HIT_RADIUS = 0.56;
const CLICK_DRAG_THRESHOLD = 6;

const UP = new THREE.Vector3(0, 1, 0);

const CAMERA_PRESETS = {
  iso: { theta: 0.64, phi: 0.94, radius: 12.2 },
  top: { theta: 0.0, phi: 0.15, radius: 12.8 },
  side: { theta: 0.02, phi: 1.38, radius: 11.4 },
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createWoodTextures({
  seed = 1337,
  baseHex = '#cfa87a',
  grainDarkHex = '#9e7346',
  grainLightHex = '#e6c99d',
  rayHex = '#7c5630',
  rayAlpha = 0.14,
  rayCount = 190,
  ringFreq = 22,
  contrast = 1.0,
  size = 512,
  horizontalRings = false,
} = {}) {
  const rng = mulberry32(seed);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d');

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d');

  const baseColor = new THREE.Color(baseHex);
  const darkColor = new THREE.Color(grainDarkHex);
  const lightColor = new THREE.Color(grainLightHex);
  const cImg = ctx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);

  const phaseA = rng() * Math.PI * 2;
  const phaseB = rng() * Math.PI * 2;
  const phaseC = rng() * Math.PI * 2;
  const warpAmp = 1.6 + rng() * 1.4;

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const u = horizontalRings ? ny : nx;
      const v = horizontalRings ? nx : ny;

      // Seamless low-frequency warp so wood fibers flow organically around turned beads & boards
      const warp =
        Math.sin(v * Math.PI * 2 + phaseA) * 0.42 * warpAmp +
        Math.sin(v * Math.PI * 4 - u * Math.PI * 2 + phaseB) * 0.22 * warpAmp +
        Math.cos((u * 2 + v) * Math.PI * 2 + phaseC) * 0.12 * warpAmp;

      const ringCoord = u * ringFreq + warp * 0.28;
      const ring = 0.5 + 0.5 * Math.sin(ringCoord * Math.PI * 2);
      const sharp = Math.pow(ring, 1.35);
      const fineFiber = 0.5 + 0.5 * Math.sin((u * ringFreq * 4.5 + Math.sin(v * Math.PI * 10 + phaseA) * 0.3) * Math.PI * 2);
      const microNoise = (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1;
      const noise = (microNoise < 0 ? microNoise + 1 : microNoise) - 0.5;

      const tone = clamp((sharp * 0.68 + fineFiber * 0.22 + noise * 0.08 - 0.45) * contrast + 0.5, 0, 1);

      let r;
      let g;
      let b;
      if (tone < 0.5) {
        const t = tone * 2;
        r = darkColor.r + (baseColor.r - darkColor.r) * t;
        g = darkColor.g + (baseColor.g - darkColor.g) * t;
        b = darkColor.b + (baseColor.b - darkColor.b) * t;
      } else {
        const t = (tone - 0.5) * 2;
        r = baseColor.r + (lightColor.r - baseColor.r) * t;
        g = baseColor.g + (lightColor.g - baseColor.g) * t;
        b = baseColor.b + (lightColor.b - baseColor.b) * t;
      }

      const idx = (y * size + x) * 4;
      cImg.data[idx] = Math.round(clamp(r, 0, 1) * 255);
      cImg.data[idx + 1] = Math.round(clamp(g, 0, 1) * 255);
      cImg.data[idx + 2] = Math.round(clamp(b, 0, 1) * 255);
      cImg.data[idx + 3] = 255;

      const bumpVal = Math.round(clamp(0.45 + (tone - 0.5) * 0.72 + noise * 0.14, 0, 1) * 255);
      bImg.data[idx] = bumpVal;
      bImg.data[idx + 1] = bumpVal;
      bImg.data[idx + 2] = bumpVal;
      bImg.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(cImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);

  // Subtle beechwood medullary ray flecks / wood pores
  ctx.strokeStyle = rayHex;
  bCtx.strokeStyle = 'rgba(40,40,40,0.22)';
  ctx.lineCap = 'round';
  bCtx.lineCap = 'round';
  for (let i = 0; i < rayCount; i++) {
    const px = rng() * size;
    const py = rng() * size;
    const len = 6 + rng() * 18;
    const thickness = 0.8 + rng() * 1.4;
    ctx.globalAlpha = rayAlpha * (0.45 + rng() * 0.65);
    ctx.lineWidth = thickness;
    bCtx.lineWidth = thickness;

    ctx.beginPath();
    bCtx.beginPath();
    if (horizontalRings) {
      ctx.moveTo(px, py);
      ctx.lineTo(px + len, py + (rng() - 0.5) * 1.5);
      bCtx.moveTo(px, py);
      bCtx.lineTo(px + len, py + (rng() - 0.5) * 1.5);
    } else {
      ctx.moveTo(px, py);
      ctx.lineTo(px + (rng() - 0.5) * 1.5, py + len);
      bCtx.moveTo(px, py);
      bCtx.lineTo(px + (rng() - 0.5) * 1.5, py + len);
    }
    ctx.stroke();
    bCtx.stroke();
  }
  ctx.globalAlpha = 1;

  const map = new THREE.CanvasTexture(colorCanvas);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = 4;

  return { map, bumpMap };
}

function createStudioBackdropTexture() {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // GreenThumbGames deep matte emerald-forest studio vignette
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.44, w * 0.04, w * 0.5, h * 0.5, w * 0.68);
  grad.addColorStop(0.0, '#1f4537');
  grad.addColorStop(0.38, '#163328');
  grad.addColorStop(0.75, '#0f221a');
  grad.addColorStop(1.0, '#091410');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // Subtle top studio bounce sheen
  const topLift = ctx.createRadialGradient(w * 0.5, h * 0.08, 10, w * 0.5, h * 0.08, w * 0.55);
  topLift.addColorStop(0, 'rgba(130, 198, 168, 0.08)');
  topLift.addColorStop(1, 'rgba(130, 198, 168, 0)');
  ctx.fillStyle = topLift;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBeadGeometry() {
  const halfH = BEAD_HEIGHT * 0.5;
  const boreInnerR = PEG_RADIUS * 1.07;
  const boreOuterR = PEG_RADIUS * 1.48;
  const flatShoulderR = BEAD_RADIUS * 0.44;
  const pts = [];

  // Bottom inner bore wall
  pts.push(new THREE.Vector2(boreInnerR, -halfH + 0.14));
  pts.push(new THREE.Vector2(boreInnerR, -halfH + 0.032));
  pts.push(new THREE.Vector2(boreOuterR, -halfH));
  pts.push(new THREE.Vector2(flatShoulderR, -halfH));

  // Smooth lathe-turned slightly oblate wooden outer profile
  const arcSteps = 22;
  for (let i = 1; i < arcSteps; i++) {
    const t = i / arcSteps;
    const angle = -Math.PI * 0.5 + t * Math.PI;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const r = Math.max(flatShoulderR, Math.abs(cosA) * BEAD_RADIUS);
    const blendedR = flatShoulderR + (BEAD_RADIUS - flatShoulderR) * Math.pow(Math.max(0, cosA), 0.78);
    const y = Math.sign(sinA) * Math.pow(Math.abs(sinA), 0.88) * halfH;
    pts.push(new THREE.Vector2(Math.max(r * 0.01 + blendedR * 0.99, boreOuterR), y));
  }

  // Top flat shoulder & chamfered bore opening
  pts.push(new THREE.Vector2(flatShoulderR, halfH));
  pts.push(new THREE.Vector2(boreOuterR, halfH));
  pts.push(new THREE.Vector2(boreInnerR, halfH - 0.032));
  pts.push(new THREE.Vector2(boreInnerR, halfH - 0.14));

  const geo = new THREE.LatheGeometry(pts, 44);
  geo.computeVertexNormals();
  return geo;
}

function createRoundedSquareShape(size, radius) {
  const s = size * 0.5;
  const r = Math.min(radius, s * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-s + r, -s);
  shape.lineTo(s - r, -s);
  shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r);
  shape.quadraticCurveTo(s, s, s - r, s);
  shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r);
  shape.lineTo(-s, -s + r);
  shape.quadraticCurveTo(-s, -s, -s + r, -s);
  return shape;
}

function normalizeCoord(coord) {
  if (!coord) return null;
  if (Array.isArray(coord) && coord.length >= 3) {
    return { x: Number(coord[0]), y: Number(coord[1]), z: Number(coord[2]) };
  }
  if (typeof coord === 'object' && 'x' in coord && 'y' in coord && 'z' in coord) {
    return { x: Number(coord.x), y: Number(coord.y), z: Number(coord.z) };
  }
  return null;
}

function coordKey(x, y, z) {
  return `${x},${y},${z}`;
}

function readCell(state, x, y, z) {
  if (!state) return 0;
  if (typeof state.getCell === 'function') return state.getCell(x, y, z) || 0;
  const board = state.grid ?? state.board ?? state.cells;
  if (!board) return 0;
  if (board.length === SIZE && Array.isArray(board[0])) {
    return board[x]?.[y]?.[z] ?? 0;
  }
  if (board.length >= 64) {
    return board[y * 16 + z * 4 + x] ?? 0;
  }
  return 0;
}

export class VierGewinntScene {
  constructor(canvas, { onPegClick, onPegHover } = {}) {
    if (!canvas) throw new Error('VierGewinntScene requires a canvas element');
    this.canvas = canvas;
    this.onPegClick = typeof onPegClick === 'function' ? onPegClick : null;
    this.onPegHover = typeof onPegHover === 'function' ? onPegHover : null;

    this._disposed = false;
    this._interactive = true;
    this._state = null;
    this._heights = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
    this._winCoords = [];
    this._winKeys = new Set();
    this._lastMove = null;
    this._lastMoveSignature = null;
    this._hoveredPeg = null;
    this._dropAnim = null;

    this._explodeTarget = 0;
    this._explodeCurrent = 0;

    // Spherical orbit camera state
    this._camTarget = { ...CAMERA_PRESETS.iso };
    this._camCurrent = { ...CAMERA_PRESETS.iso };
    this._targetYTarget = 1.82;
    this._targetYCurrent = 1.82;
    this._lookAtVec = new THREE.Vector3(0, this._targetYCurrent, 0);

    // Input tracking
    this._pointers = new Map();
    this._dragStart = null;
    this._dragMoved = false;
    this._lastPinchDist = null;
    this._isDragging = false;
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._clockTime = 0;
    this._lastFrameMs = 0;
    this._rafId = null;

    // Three.js scene objects
    this._beads = new Map();
    this._pegs = [];
    this._hitTargets = [];

    this._initRenderer();
    this._initScene();
    this._initTexturesAndMaterials();
    this._initLighting();
    this._initBoard();
    this._initHoverVisuals();
    this._initLastMoveRing();
    this._initWinGroup();
    this._bindEvents();

    this.resize();
    this._updateCamera(1);
    this._applySpreadLayout(1);

    this._lastFrameMs = performance.now();
    this._tick(this._lastFrameMs);
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.canvas.style.touchAction = 'none';
    this.canvas.style.cursor = 'grab';
  }

  _initScene() {
    this.scene = new THREE.Scene();
    this._backdropTex = createStudioBackdropTexture();
    this.scene.background = this._backdropTex;

    this.camera = new THREE.PerspectiveCamera(36, 1, 0.25, 80);

    this._boardRoot = new THREE.Group();
    this.scene.add(this._boardRoot);
  }

  _initTexturesAndMaterials() {
    const baseTex = createWoodTextures({
      seed: 4219,
      baseHex: '#d3ad80',
      grainDarkHex: '#a57c4f',
      grainLightHex: '#e8cba0',
      rayHex: '#7d5630',
      rayAlpha: 0.16,
      rayCount: 220,
      ringFreq: 20,
      contrast: 0.92,
      horizontalRings: true,
    });

    const pegTex = createWoodTextures({
      seed: 7811,
      baseHex: '#d7b285',
      grainDarkHex: '#aa8050',
      grainLightHex: '#ebd1a7',
      rayHex: '#845b32',
      rayAlpha: 0.13,
      rayCount: 110,
      ringFreq: 14,
      contrast: 0.85,
      horizontalRings: false,
    });

    const lightBeadTex = createWoodTextures({
      seed: 2089,
      baseHex: '#e8c489',
      grainDarkHex: '#be8c4d',
      grainLightHex: '#f6dfaf',
      rayHex: '#94622b',
      rayAlpha: 0.14,
      rayCount: 150,
      ringFreq: 15,
      contrast: 1.0,
      horizontalRings: true,
    });

    const darkBeadTex = createWoodTextures({
      seed: 9371,
      baseHex: '#352f2a',
      grainDarkHex: '#1b1714',
      grainLightHex: '#574c43',
      rayHex: '#0d0b0a',
      rayAlpha: 0.24,
      rayCount: 190,
      ringFreq: 17,
      contrast: 1.25,
      horizontalRings: true,
    });

    this._baseWoodMat = new THREE.MeshStandardMaterial({
      map: baseTex.map,
      bumpMap: baseTex.bumpMap,
      bumpScale: 0.016,
      roughness: 0.56,
      metalness: 0.02,
    });

    this._pegWoodMat = new THREE.MeshStandardMaterial({
      map: pegTex.map,
      bumpMap: pegTex.bumpMap,
      bumpScale: 0.012,
      roughness: 0.5,
      metalness: 0.02,
    });

    this._socketMat = new THREE.MeshStandardMaterial({
      color: 0x3b2716,
      roughness: 0.72,
      metalness: 0.08,
    });

    this._inlayMat = new THREE.MeshStandardMaterial({
      color: 0x7c5734,
      roughness: 0.65,
      metalness: 0.04,
    });

    this._feltMat = new THREE.MeshStandardMaterial({
      color: 0x1e251e,
      roughness: 0.96,
      metalness: 0.0,
    });

    this._boreMat = new THREE.MeshStandardMaterial({
      color: 0x1c140e,
      roughness: 0.85,
      metalness: 0.04,
    });

    this._beadMats = {
      [LIGHT]: {
        normal: new THREE.MeshStandardMaterial({
          map: lightBeadTex.map,
          bumpMap: lightBeadTex.bumpMap,
          bumpScale: 0.015,
          roughness: 0.34,
          metalness: 0.03,
          side: THREE.DoubleSide,
        }),
        dim: new THREE.MeshStandardMaterial({
          map: lightBeadTex.map,
          bumpMap: lightBeadTex.bumpMap,
          bumpScale: 0.01,
          color: 0x6f685f,
          roughness: 0.72,
          metalness: 0.02,
          side: THREE.DoubleSide,
        }),
        win: new THREE.MeshStandardMaterial({
          map: lightBeadTex.map,
          bumpMap: lightBeadTex.bumpMap,
          bumpScale: 0.014,
          color: 0xfff0c4,
          emissive: new THREE.Color(0xeab03e),
          emissiveIntensity: 0.65,
          roughness: 0.24,
          metalness: 0.08,
          side: THREE.DoubleSide,
        }),
        preview: new THREE.MeshStandardMaterial({
          map: lightBeadTex.map,
          color: 0xf7dca2,
          emissive: new THREE.Color(0xdca24a),
          emissiveIntensity: 0.26,
          roughness: 0.32,
          metalness: 0.02,
          transparent: true,
          opacity: 0.56,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      },
      [DARK]: {
        normal: new THREE.MeshStandardMaterial({
          map: darkBeadTex.map,
          bumpMap: darkBeadTex.bumpMap,
          bumpScale: 0.018,
          roughness: 0.42,
          metalness: 0.04,
          side: THREE.DoubleSide,
        }),
        dim: new THREE.MeshStandardMaterial({
          map: darkBeadTex.map,
          bumpMap: darkBeadTex.bumpMap,
          bumpScale: 0.012,
          color: 0x5c5c5c,
          roughness: 0.78,
          metalness: 0.02,
          side: THREE.DoubleSide,
        }),
        win: new THREE.MeshStandardMaterial({
          map: darkBeadTex.map,
          bumpMap: darkBeadTex.bumpMap,
          bumpScale: 0.015,
          color: 0x61503c,
          emissive: new THREE.Color(0xf0b53e),
          emissiveIntensity: 0.72,
          roughness: 0.28,
          metalness: 0.1,
          side: THREE.DoubleSide,
        }),
        preview: new THREE.MeshStandardMaterial({
          map: darkBeadTex.map,
          color: 0x685c51,
          emissive: new THREE.Color(0x88b8a8),
          emissiveIntensity: 0.14,
          roughness: 0.42,
          metalness: 0.04,
          transparent: true,
          opacity: 0.58,
          depthWrite: false,
          side: THREE.DoubleSide,
        }),
      },
    };

    this._beadGeo = createBeadGeometry();
    this._boreRingGeo = new THREE.RingGeometry(PEG_RADIUS * 1.02, PEG_RADIUS * 1.48, 32);
    this._hitMat = new THREE.MeshBasicMaterial({
      visible: false,
    });
  }

  _initLighting() {
    const hemi = new THREE.HemisphereLight(0xf6f0e2, 0x162b22, 0.96);
    this.scene.add(hemi);

    // Warm primary studio key light
    const key = new THREE.DirectionalLight(0xfff0d4, 2.2);
    key.position.set(7.6, 12.2, 6.8);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.near = 2.0;
    key.shadow.camera.far = 30.0;
    const frustum = 6.2;
    key.shadow.camera.left = -frustum;
    key.shadow.camera.right = frustum;
    key.shadow.camera.top = frustum;
    key.shadow.camera.bottom = -frustum;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.025;
    key.shadow.radius = 3.2;
    this.scene.add(key);

    // Cool emerald-tinted rim light to define charcoal-ebony beads
    const rim = new THREE.DirectionalLight(0xa3e6d3, 1.15);
    rim.position.set(-7.5, 5.8, -7.2);
    this.scene.add(rim);

    // Soft front-left bounce fill
    const fill = new THREE.DirectionalLight(0xdde9e2, 0.48);
    fill.position.set(-6.0, 4.2, 6.4);
    this.scene.add(fill);

    // Matte floor contact shadow catcher beneath board feet
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(36, 36),
      new THREE.ShadowMaterial({ color: 0x030806, opacity: 0.44 })
    );
    floor.rotation.x = -Math.PI * 0.5;
    floor.position.y = BASE_BOTTOM_Y - 0.062;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  _initBoard() {
    // 1. Beveled natural beechwood square base board
    const shape = createRoundedSquareShape(BASE_SIZE - BASE_BEVEL_S * 2, 0.42);
    const baseGeo = new THREE.ExtrudeGeometry(shape, {
      depth: BASE_BODY_H,
      bevelEnabled: true,
      bevelThickness: BASE_BEVEL_T,
      bevelSize: BASE_BEVEL_S,
      bevelSegments: 4,
      curveSegments: 16,
    });

    // Remap planar top-down UVs cleanly across the entire board face
    const pos = baseGeo.attributes.position;
    const uv = baseGeo.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      uv.setXY(i, (px + BASE_SIZE * 0.5) / BASE_SIZE, (py + BASE_SIZE * 0.5 + pz * 0.18) / BASE_SIZE);
    }
    uv.needsUpdate = true;
    baseGeo.computeVertexNormals();

    const baseMesh = new THREE.Mesh(baseGeo, this._baseWoodMat);
    // Rotate so extrusion axis +Z points downward along -Y and top bevel sits cleanly at y = 0
    baseMesh.rotation.x = Math.PI * 0.5;
    baseMesh.position.y = -BASE_BEVEL_T;
    baseMesh.castShadow = true;
    baseMesh.receiveShadow = true;
    this._boardRoot.add(baseMesh);

    // Subtle dark recessed felt base plinth + 4 corner feet
    const footGeo = new THREE.CylinderGeometry(0.42, 0.46, 0.062, 24);
    const footOffset = BASE_SIZE * 0.38;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const foot = new THREE.Mesh(footGeo, this._feltMat);
        foot.position.set(sx * footOffset, BASE_BOTTOM_Y - 0.031, sz * footOffset);
        foot.castShadow = true;
        foot.receiveShadow = true;
        this._boardRoot.add(foot);
      }
    }

    // Subtle wooden inlay border framing the 4x4 playing field
    const inlaySize = GRID_STEP * 3 + 1.38;
    const inlayThickness = 0.035;
    const inlayH = 0.008;
    const hEdgeGeo = new THREE.BoxGeometry(inlaySize, inlayH, inlayThickness);
    const vEdgeGeo = new THREE.BoxGeometry(inlayThickness, inlayH, inlaySize);
    for (const s of [-1, 1]) {
      const hEdge = new THREE.Mesh(hEdgeGeo, this._inlayMat);
      hEdge.position.set(0, BASE_TOP_Y + 0.002, s * inlaySize * 0.5);
      hEdge.receiveShadow = true;
      this._boardRoot.add(hEdge);

      const vEdge = new THREE.Mesh(vEdgeGeo, this._inlayMat);
      vEdge.position.set(s * inlaySize * 0.5, BASE_TOP_Y + 0.002, 0);
      vEdge.receiveShadow = true;
      this._boardRoot.add(vEdge);
    }

    // 2. 16 vertical turned beechwood pegs with socket collars, rounded tips & generous hit targets
    const pegCylGeo = new THREE.CylinderGeometry(PEG_RADIUS, PEG_RADIUS, 1, 24);
    // Shift geometry up so y = 0 sits right at the peg bottom for effortless vertical scaling
    pegCylGeo.translate(0, 0.5, 0);

    const pegTipGeo = new THREE.SphereGeometry(PEG_RADIUS, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
    const socketGeo = new THREE.CylinderGeometry(PEG_RADIUS * 1.48, PEG_RADIUS * 1.62, 0.042, 24);
    const hitGeo = new THREE.CylinderGeometry(HIT_RADIUS, HIT_RADIUS, 1, 12);
    hitGeo.translate(0, 0.5, 0);

    for (let z = 0; z < SIZE; z++) {
      for (let x = 0; x < SIZE; x++) {
        const wx = this._gridToWorld(x);
        const wz = this._gridToWorld(z);

        const group = new THREE.Group();
        group.position.set(wx, BASE_TOP_Y, wz);

        const socket = new THREE.Mesh(socketGeo, this._socketMat);
        socket.position.y = 0.012;
        socket.receiveShadow = true;
        group.add(socket);

        const shaft = new THREE.Mesh(pegCylGeo, this._pegWoodMat);
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        group.add(shaft);

        const tip = new THREE.Mesh(pegTipGeo, this._pegWoodMat);
        tip.castShadow = true;
        tip.receiveShadow = true;
        group.add(tip);

        const hitMesh = new THREE.Mesh(hitGeo, this._hitMat);
        hitMesh.userData = { x, z };
        group.add(hitMesh);

        this._boardRoot.add(group);
        this._hitTargets.push(hitMesh);
        this._pegs.push({ x, z, wx, wz, group, shaft, tip, hitMesh });
      }
    }
  }

  _initHoverVisuals() {
    // Translucent preview bead floating above hovered peg tip
    this._hoverBeadGroup = new THREE.Group();
    this._hoverBeadGroup.visible = false;
    this._hoverBeadMesh = new THREE.Mesh(this._beadGeo, this._beadMats[LIGHT].preview);
    this._hoverBeadMesh.renderOrder = 4;
    this._hoverBeadGroup.add(this._hoverBeadMesh);
    this._boardRoot.add(this._hoverBeadGroup);

    // Subtle warm base highlight ring around hovered peg
    const ringGeo = new THREE.RingGeometry(PEG_RADIUS * 1.9, PEG_RADIUS * 3.15, 36);
    ringGeo.rotateX(-Math.PI * 0.5);
    this._hoverRingMat = new THREE.MeshBasicMaterial({
      color: 0xf6d58f,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._hoverRingMesh = new THREE.Mesh(ringGeo, this._hoverRingMat);
    this._hoverRingMesh.position.y = BASE_TOP_Y + 0.014;
    this._hoverRingMesh.visible = false;
    this._hoverRingMesh.renderOrder = 2;
    this._boardRoot.add(this._hoverRingMesh);
  }

  _initLastMoveRing() {
    const ringGeo = new THREE.TorusGeometry(BEAD_RADIUS + 0.055, 0.022, 12, 48);
    ringGeo.rotateX(Math.PI * 0.5);
    this._lastMoveRingMat = new THREE.MeshBasicMaterial({
      color: 0xf7d794,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    this._lastMoveRing = new THREE.Mesh(ringGeo, this._lastMoveRingMat);
    this._lastMoveRing.visible = false;
    this._lastMoveRing.renderOrder = 3;
    this._boardRoot.add(this._lastMoveRing);
  }

  _initWinGroup() {
    this._winGroup = new THREE.Group();
    this._winGroup.visible = false;

    const coreGeo = new THREE.CylinderGeometry(0.055, 0.055, 1, 20);
    this._winCoreMat = new THREE.MeshBasicMaterial({
      color: 0xffe49c,
      transparent: true,
      opacity: 0.95,
    });
    this._winCoreBeam = new THREE.Mesh(coreGeo, this._winCoreMat);
    this._winCoreBeam.renderOrder = 5;
    this._winGroup.add(this._winCoreBeam);

    const haloGeo = new THREE.CylinderGeometry(0.16, 0.16, 1, 20, 1, true);
    this._winHaloMat = new THREE.MeshBasicMaterial({
      color: 0xf6b93b,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._winHaloBeam = new THREE.Mesh(haloGeo, this._winHaloMat);
    this._winHaloBeam.renderOrder = 6;
    this._winGroup.add(this._winHaloBeam);

    // End cap orbs so the golden beam terminates gracefully
    const capGeo = new THREE.SphereGeometry(0.09, 18, 12);
    this._winCapA = new THREE.Mesh(capGeo, this._winCoreMat);
    this._winCapB = new THREE.Mesh(capGeo, this._winCoreMat);
    this._winCapA.renderOrder = 5;
    this._winCapB.renderOrder = 5;
    this._winGroup.add(this._winCapA, this._winCapB);

    // 4 soft golden equatorial halos wrapping each winning bead
    const beadHaloGeo = new THREE.TorusGeometry(BEAD_RADIUS + 0.068, 0.028, 12, 48);
    beadHaloGeo.rotateX(Math.PI * 0.5);
    this._winBeadRingMat = new THREE.MeshBasicMaterial({
      color: 0xffdd78,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this._winBeadRings = [];
    for (let i = 0; i < 4; i++) {
      const r = new THREE.Mesh(beadHaloGeo, this._winBeadRingMat);
      r.renderOrder = 5;
      this._winBeadRings.push(r);
      this._winGroup.add(r);
    }

    this._boardRoot.add(this._winGroup);
  }

  _gridToWorld(index) {
    return (index - 1.5) * GRID_STEP;
  }

  _getSpreadFactor() {
    return 1 + (EXPLODE_FACTOR - 1) * this._explodeCurrent;
  }

  _beadCenterY(layerY, spread = this._getSpreadFactor()) {
    return BEAD_HEIGHT * 0.5 + layerY * LAYER_STEP_COMPACT * spread;
  }

  _pegShaftLength(spread = this._getSpreadFactor()) {
    const topOfFourthBead = this._beadCenterY(3, spread) + BEAD_HEIGHT * 0.5;
    return topOfFourthBead + PEG_TIP_CLEARANCE - PEG_RADIUS;
  }

  _pegTopY(spread = this._getSpreadFactor()) {
    return this._pegShaftLength(spread) + PEG_RADIUS;
  }

  _createBeadMesh(player) {
    const group = new THREE.Group();
    const mat = this._beadMats[player === DARK ? DARK : LIGHT].normal;

    const body = new THREE.Mesh(this._beadGeo, mat);
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Subtle dark bore collar rings so the hole around the peg reads crisply from every angle
    const topBore = new THREE.Mesh(this._boreRingGeo, this._boreMat);
    topBore.rotation.x = -Math.PI * 0.5;
    topBore.position.y = BEAD_HEIGHT * 0.5 + 0.003;
    group.add(topBore);

    const botBore = new THREE.Mesh(this._boreRingGeo, this._boreMat);
    botBore.rotation.x = Math.PI * 0.5;
    botBore.position.y = -BEAD_HEIGHT * 0.5 - 0.003;
    group.add(botBore);

    group.userData = { player, body };
    return group;
  }

  _updateBeadMaterials() {
    const hasWin = this._winKeys.size === 4;
    for (const [key, bead] of this._beads.entries()) {
      const palette = this._beadMats[bead.player === DARK ? DARK : LIGHT];
      if (!hasWin) {
        bead.body.material = palette.normal;
      } else if (this._winKeys.has(key)) {
        bead.body.material = palette.win;
      } else {
        bead.body.material = palette.dim;
      }
    }
  }

  _applySpreadLayout(spread = this._getSpreadFactor()) {
    const shaftLen = this._pegShaftLength(spread);
    const hitHeight = shaftLen + PEG_RADIUS + BEAD_HEIGHT * 0.55;

    for (const peg of this._pegs) {
      peg.shaft.scale.set(1, shaftLen, 1);
      peg.tip.position.y = shaftLen;
      peg.hitMesh.scale.set(1, hitHeight, 1);
    }

    for (const [key, bead] of this._beads.entries()) {
      if (this._dropAnim && this._dropAnim.key === key) continue;
      bead.group.position.y = this._beadCenterY(bead.y, spread);
    }

    if (this._lastMove && this._lastMoveRing.visible) {
      const key = coordKey(this._lastMove.x, this._lastMove.y, this._lastMove.z);
      const bead = this._beads.get(key);
      if (bead) {
        this._lastMoveRing.position.set(
          bead.group.position.x,
          bead.group.position.y,
          bead.group.position.z
        );
      }
    }

    if (this._winCoords.length === 4) {
      this._updateWinBeam(spread);
    }

    this._targetYTarget = 1.82 + this._explodeTarget * 0.92;
  }

  _updateWinBeam(spread = this._getSpreadFactor()) {
    if (this._winCoords.length !== 4) {
      this._winGroup.visible = false;
      return;
    }

    const pts = this._winCoords.map(
      (c) => new THREE.Vector3(this._gridToWorld(c.x), this._beadCenterY(c.y, spread), this._gridToWorld(c.z))
    );

    const start = pts[0].clone();
    const end = pts[3].clone();
    const dir = new THREE.Vector3().subVectors(end, start);
    const dist = dir.length();
    if (dist < 0.001) return;

    dir.normalize();
    const extend = 0.28;
    start.addScaledVector(dir, -extend);
    end.addScaledVector(dir, extend);

    const totalLen = start.distanceTo(end);
    const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(UP, dir);

    this._winCoreBeam.position.copy(mid);
    this._winCoreBeam.quaternion.copy(quat);
    this._winCoreBeam.scale.set(1, totalLen, 1);

    this._winHaloBeam.position.copy(mid);
    this._winHaloBeam.quaternion.copy(quat);
    this._winHaloBeam.scale.set(1, totalLen, 1);

    this._winCapA.position.copy(start);
    this._winCapB.position.copy(end);

    for (let i = 0; i < 4; i++) {
      this._winBeadRings[i].position.copy(pts[i]);
    }
    this._winGroup.visible = true;
  }

  syncState(state, { animateLastMove = true, interactive = true } = {}) {
    if (this._disposed) return;
    this._state = state;
    this._interactive = Boolean(interactive);

    // Track winning coordinates
    this._winCoords = [];
    this._winKeys.clear();
    if (Array.isArray(state?.winLine) && state.winLine.length === 4) {
      for (const raw of state.winLine) {
        const c = normalizeCoord(raw);
        if (c) {
          this._winCoords.push(c);
          this._winKeys.add(coordKey(c.x, c.y, c.z));
        }
      }
    }

    // Track last move
    const normalizedLast = normalizeCoord(state?.lastMove);
    const lastPlayer = normalizedLast
      ? readCell(state, normalizedLast.x, normalizedLast.y, normalizedLast.z) ||
        state?.lastMove?.player ||
        0
      : 0;
    const newSignature = normalizedLast
      ? `${normalizedLast.x},${normalizedLast.y},${normalizedLast.z}:${lastPlayer}`
      : null;
    const isNewMove = Boolean(animateLastMove && newSignature && newSignature !== this._lastMoveSignature);

    this._lastMove = normalizedLast;
    this._lastMoveSignature = newSignature;

    // Recompute heights & sync all 64 cells
    const seen = new Set();
    for (let x = 0; x < SIZE; x++) {
      for (let z = 0; z < SIZE; z++) {
        let h = 0;
        for (let y = 0; y < SIZE; y++) {
          const val = readCell(state, x, y, z);
          if (val === LIGHT || val === DARK) {
            h = y + 1;
            const key = coordKey(x, y, z);
            seen.add(key);

            let entry = this._beads.get(key);
            if (entry && entry.player !== val) {
              this._boardRoot.remove(entry.group);
              this._beads.delete(key);
              entry = null;
            }
            if (!entry) {
              const group = this._createBeadMesh(val);
              group.position.set(
                this._gridToWorld(x),
                this._beadCenterY(y),
                this._gridToWorld(z)
              );
              this._boardRoot.add(group);
              entry = { x, y, z, player: val, group, body: group.userData.body };
              this._beads.set(key, entry);
            }
          }
        }
        this._heights[x][z] = h;
      }
    }

    // Remove beads that are no longer present (e.g., reset / undo)
    for (const [key, entry] of this._beads.entries()) {
      if (!seen.has(key)) {
        this._boardRoot.remove(entry.group);
        this._beads.delete(key);
        if (this._dropAnim && this._dropAnim.key === key) {
          this._dropAnim = null;
        }
      }
    }

    // Trigger gravity drop animation for the newest placed bead
    if (isNewMove && normalizedLast) {
      const dropKey = coordKey(normalizedLast.x, normalizedLast.y, normalizedLast.z);
      const entry = this._beads.get(dropKey);
      if (entry) {
        const startY = this._pegTopY() + BEAD_HEIGHT * 1.1;
        entry.group.position.y = startY;
        this._dropAnim = {
          key: dropKey,
          x: normalizedLast.x,
          y: normalizedLast.y,
          z: normalizedLast.z,
          posY: startY,
          velY: 0,
          bounced: false,
        };
      }
    }

    this._updateBeadMaterials();
    this._applySpreadLayout(this._getSpreadFactor());

    // Update last-move ring visibility
    if (normalizedLast && !this._winKeys.size) {
      this._lastMoveRing.visible = true;
      const key = coordKey(normalizedLast.x, normalizedLast.y, normalizedLast.z);
      const entry = this._beads.get(key);
      if (entry) {
        this._lastMoveRing.position.set(
          entry.group.position.x,
          entry.group.position.y,
          entry.group.position.z
        );
      }
    } else {
      this._lastMoveRing.visible = false;
    }

    // Update hover preview bead color to match current player
    const activePlayer = state?.currentPlayer ?? state?.turn ?? LIGHT;
    this._hoverBeadMesh.material = this._beadMats[activePlayer === DARK ? DARK : LIGHT].preview;

    if (!this._interactive || this._winKeys.size > 0) {
      this._setHoveredPeg(null);
    } else if (this._hoveredPeg) {
      const h = this._heights[this._hoveredPeg.x][this._hoveredPeg.z];
      if (h >= SIZE) {
        this._setHoveredPeg(null);
      } else {
        this._hoveredPeg.y = h;
      }
    }

    this._updateWinBeam(this._getSpreadFactor());
  }

  setExplode(enabled) {
    this._explodeTarget = enabled ? 1 : 0;
    this._targetYTarget = 1.82 + this._explodeTarget * 0.92;
  }

  setCameraPreset(preset) {
    const p = CAMERA_PRESETS[preset] || CAMERA_PRESETS.iso;
    // Take shortest angular wraparound for azimuth theta
    let dTheta = p.theta - this._camCurrent.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    this._camTarget.theta = this._camCurrent.theta + dTheta;
    this._camTarget.phi = p.phi;
    this._camTarget.radius = p.radius;
  }

  resetCamera() {
    this.setCameraPreset('iso');
  }

  resize() {
    if (this._disposed) return;
    const parent = this.canvas.parentElement;
    const rect = parent ? parent.getBoundingClientRect() : this.canvas.getBoundingClientRect();
    const width = Math.max(1, Math.floor(rect.width || window.innerWidth));
    const height = Math.max(1, Math.floor(rect.height || window.innerHeight));

    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  _bindEvents() {
    this._onPointerDown = (e) => {
      if (this._disposed) return;
      this.canvas.setPointerCapture?.(e.pointerId);
      this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this._pointers.size === 1) {
        this._dragStart = { x: e.clientX, y: e.clientY, button: e.button };
        this._dragMoved = false;
        this._isDragging = true;
        this._lastPinchDist = null;
        this.canvas.style.cursor = 'grabbing';
      } else if (this._pointers.size === 2) {
        this._dragMoved = true;
        this._lastPinchDist = this._getPinchDistance();
      }
    };

    this._onPointerMove = (e) => {
      if (this._disposed) return;
      const prev = this._pointers.get(e.pointerId);

      if (prev) {
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this._pointers.size === 2) {
          const dist = this._getPinchDistance();
          if (this._lastPinchDist !== null && dist > 0) {
            const delta = this._lastPinchDist - dist;
            this._camTarget.radius = clamp(this._camTarget.radius + delta * 0.032, 6.8, 19.5);
          }
          this._lastPinchDist = dist;
          this._dragMoved = true;
          return;
        }

        if (this._pointers.size === 1 && this._dragStart) {
          const totalDist = Math.hypot(e.clientX - this._dragStart.x, e.clientY - this._dragStart.y);
          if (totalDist >= CLICK_DRAG_THRESHOLD) {
            this._dragMoved = true;
          }
          this._camTarget.theta -= dx * 0.0072;
          this._camTarget.phi = clamp(this._camTarget.phi - dy * 0.0068, 0.1, Math.PI * 0.49);
          this._setHoveredPeg(null);
          return;
        }
      }

      // Passive hover raycast when not dragging
      if (!this._isDragging) {
        this._updateHoverFromClient(e.clientX, e.clientY);
      }
    };

    this._onPointerUp = (e) => {
      if (this._disposed) return;
      const hadPointer = this._pointers.delete(e.pointerId);
      this.canvas.releasePointerCapture?.(e.pointerId);

      if (hadPointer && this._pointers.size === 0) {
        const wasTap =
          !this._dragMoved &&
          this._dragStart &&
          (this._dragStart.button === 0 || e.pointerType === 'touch');

        this._isDragging = false;
        this._dragStart = null;
        this._lastPinchDist = null;
        this.canvas.style.cursor = 'grab';

        if (wasTap && this._interactive && this._winKeys.size === 0) {
          const hit = this._raycastPeg(e.clientX, e.clientY);
          if (hit) {
            const h = this._heights[hit.x][hit.z];
            if (h < SIZE && this.onPegClick) {
              this.onPegClick(hit.x, hit.z);
            }
          }
        } else if (!this._isDragging && e.pointerType === 'mouse') {
          this._updateHoverFromClient(e.clientX, e.clientY);
        }
      } else if (this._pointers.size === 1) {
        this._lastPinchDist = null;
      }
    };

    this._onPointerLeave = () => {
      if (!this._isDragging) {
        this._setHoveredPeg(null);
      }
    };

    this._onWheel = (e) => {
      if (this._disposed) return;
      e.preventDefault();
      this._camTarget.radius = clamp(this._camTarget.radius + e.deltaY * 0.0085, 6.8, 19.5);
    };

    this._onResize = () => this.resize();
    this._onContextMenu = (e) => e.preventDefault();

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this.canvas.addEventListener('pointerleave', this._onPointerLeave);
    this.canvas.addEventListener('wheel', this._onWheel, { passive: false });
    this.canvas.addEventListener('contextmenu', this._onContextMenu);
    window.addEventListener('resize', this._onResize);
  }

  _getPinchDistance() {
    const pts = Array.from(this._pointers.values());
    if (pts.length < 2) return 0;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }

  _raycastPeg(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hits = this._raycaster.intersectObjects(this._hitTargets, false);
    if (!hits.length) return null;

    // Prefer the closest hit peg that isn't completely full if another non-full peg is right behind it
    for (const hit of hits) {
      const { x, z } = hit.object.userData;
      if (this._heights[x]?.[z] < SIZE) {
        return { x, z, y: this._heights[x][z] };
      }
    }
    return null;
  }

  _updateHoverFromClient(clientX, clientY) {
    if (!this._interactive || this._winKeys.size > 0) {
      this._setHoveredPeg(null);
      return;
    }
    const peg = this._raycastPeg(clientX, clientY);
    this._setHoveredPeg(peg);
  }

  _setHoveredPeg(peg) {
    const prev = this._hoveredPeg;
    const changed =
      (prev === null) !== (peg === null) ||
      (prev && peg && (prev.x !== peg.x || prev.z !== peg.z || prev.y !== peg.y));

    this._hoveredPeg = peg;

    if (peg) {
      const wx = this._gridToWorld(peg.x);
      const wz = this._gridToWorld(peg.z);
      this._hoverBeadGroup.visible = true;
      this._hoverBeadGroup.position.set(wx, this._pegTopY() + BEAD_HEIGHT * 0.62, wz);
      this._hoverRingMesh.visible = true;
      this._hoverRingMesh.position.set(wx, BASE_TOP_Y + 0.015, wz);
      this.canvas.style.cursor = this._isDragging ? 'grabbing' : 'pointer';
    } else {
      this._hoverBeadGroup.visible = false;
      this._hoverRingMesh.visible = false;
      this.canvas.style.cursor = this._isDragging ? 'grabbing' : 'grab';
    }

    if (changed && this.onPegHover) {
      this.onPegHover(peg ? { x: peg.x, z: peg.z, y: peg.y } : null);
    }
  }

  _updateCamera(dt) {
    const k = 1 - Math.exp(-10 * dt);
    this._camCurrent.theta += (this._camTarget.theta - this._camCurrent.theta) * k;
    this._camCurrent.phi += (this._camTarget.phi - this._camCurrent.phi) * k;
    this._camCurrent.radius += (this._camTarget.radius - this._camCurrent.radius) * k;
    this._targetYCurrent += (this._targetYTarget - this._targetYCurrent) * k;

    const { theta, phi, radius } = this._camCurrent;
    const sinPhi = Math.sin(phi);
    this.camera.position.set(
      Math.sin(theta) * sinPhi * radius,
      this._targetYCurrent + Math.cos(phi) * radius,
      Math.cos(theta) * sinPhi * radius
    );
    this._lookAtVec.set(0, this._targetYCurrent, 0);
    this.camera.lookAt(this._lookAtVec);
  }

  _updateDropAnimation(dt) {
    if (!this._dropAnim) return;
    const anim = this._dropAnim;
    const entry = this._beads.get(anim.key);
    if (!entry) {
      this._dropAnim = null;
      return;
    }

    const restY = this._beadCenterY(anim.y);
    const gravity = 40;
    anim.velY -= gravity * dt;
    anim.posY += anim.velY * dt;

    if (anim.posY <= restY) {
      anim.posY = restY;
      if (!anim.bounced && Math.abs(anim.velY) > 2.2) {
        anim.velY = -anim.velY * 0.24;
        anim.bounced = true;
      } else {
        entry.group.position.y = restY;
        this._dropAnim = null;
        return;
      }
    }

    entry.group.position.y = anim.posY;
    if (this._lastMove && this._lastMoveRing.visible) {
      if (this._lastMove.x === anim.x && this._lastMove.y === anim.y && this._lastMove.z === anim.z) {
        this._lastMoveRing.position.y = anim.posY;
      }
    }
  }

  _tick = (nowMs) => {
    if (this._disposed) return;
    this._rafId = requestAnimationFrame(this._tick);

    const rawDt = (nowMs - this._lastFrameMs) / 1000;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this._lastFrameMs = nowMs;
    this._clockTime += dt;

    // Smoothly interpolate explode/spread factor
    const prevExplode = this._explodeCurrent;
    const expLerp = 1 - Math.exp(-8.5 * dt);
    this._explodeCurrent += (this._explodeTarget - this._explodeCurrent) * expLerp;
    if (Math.abs(this._explodeCurrent - this._explodeTarget) < 0.0008) {
      this._explodeCurrent = this._explodeTarget;
    }
    if (this._explodeCurrent !== prevExplode) {
      this._applySpreadLayout(this._getSpreadFactor());
    }

    this._updateDropAnimation(dt);
    this._updateCamera(dt);

    // Subtle floating hover preview bead & pulsing ring
    if (this._hoverBeadGroup.visible && this._hoveredPeg) {
      const bob = Math.sin(this._clockTime * 3.8) * 0.065;
      this._hoverBeadGroup.position.y = this._pegTopY() + BEAD_HEIGHT * 0.62 + bob;
      this._hoverRingMat.opacity = 0.5 + 0.16 * Math.sin(this._clockTime * 4.2);
    }

    // Subtle pulse on last-move amber indicator ring
    if (this._lastMoveRing.visible) {
      const pulse = 0.56 + 0.24 * Math.sin(this._clockTime * 3.2);
      this._lastMoveRingMat.opacity = pulse;
      const s = 1 + 0.028 * Math.sin(this._clockTime * 3.2);
      this._lastMoveRing.scale.set(s, 1, s);
    }

    // Golden pulse on win highlight beam & winning wood beads
    if (this._winGroup.visible) {
      const w = 0.5 + 0.5 * Math.sin(this._clockTime * 3.6);
      this._winHaloMat.opacity = 0.26 + w * 0.22;
      this._winBeadRingMat.opacity = 0.62 + w * 0.34;
      this._beadMats[LIGHT].win.emissiveIntensity = 0.5 + w * 0.34;
      this._beadMats[DARK].win.emissiveIntensity = 0.56 + w * 0.38;
    }

    this.renderer.render(this.scene, this.camera);
  };

  dispose() {
    if (this._disposed) return;
    this._disposed = true;

    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }

    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.canvas.removeEventListener('pointerleave', this._onPointerLeave);
    this.canvas.removeEventListener('wheel', this._onWheel);
    this.canvas.removeEventListener('contextmenu', this._onContextMenu);
    window.removeEventListener('resize', this._onResize);

    const geometries = new Set();
    const materials = new Set();
    const textures = new Set();

    this.scene.traverse((obj) => {
      if (obj.geometry) geometries.add(obj.geometry);
      if (obj.material) {
        const list = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of list) {
          materials.add(mat);
          if (mat.map) textures.add(mat.map);
          if (mat.bumpMap) textures.add(mat.bumpMap);
          if (mat.roughnessMap) textures.add(mat.roughnessMap);
        }
      }
    });

    // Also dispose cached materials & textures that may not currently be attached to a mesh
    const extraMats = [
      this._baseWoodMat,
      this._pegWoodMat,
      this._socketMat,
      this._inlayMat,
      this._feltMat,
      this._boreMat,
      this._hitMat,
      this._hoverRingMat,
      this._lastMoveRingMat,
      this._winCoreMat,
      this._winHaloMat,
      this._winBeadRingMat,
      ...Object.values(this._beadMats[LIGHT]),
      ...Object.values(this._beadMats[DARK]),
    ];
    for (const mat of extraMats) {
      if (!mat) continue;
      materials.add(mat);
      if (mat.map) textures.add(mat.map);
      if (mat.bumpMap) textures.add(mat.bumpMap);
      if (mat.roughnessMap) textures.add(mat.roughnessMap);
    }

    if (this._backdropTex) textures.add(this._backdropTex);
    geometries.add(this._beadGeo);
    geometries.add(this._boreRingGeo);

    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();

    this.renderer.dispose();
  }
}
