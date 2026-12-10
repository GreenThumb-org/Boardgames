import * as THREE from 'three';
import {
  STUD_SIZE,
  BRICK_H,
  GRID_HALF,
  BRICK_TYPES,
  getBrickDims,
} from './bricks.js';

const STUD_RADIUS = 0.295 * STUD_SIZE;
const STUD_HEIGHT = 0.16;
const BRICK_GAP = 0.028;
const BASEPLATE_THICKNESS = 0.28;
const GRID_SIZE = GRID_HALF * 2; // 12 studs

/**
 * Merges an array of non-indexed or indexed BufferGeometries that share
 * position + normal attributes into a single BufferGeometry.
 */
function mergeSimpleGeometries(geometries) {
  const normalized = geometries.map((g) => (g.index ? g.toNonIndexed() : g));
  let totalVerts = 0;
  for (const g of normalized) {
    totalVerts += g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  let offset = 0;

  for (const g of normalized) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    positions.set(pos.array, offset * 3);
    if (norm) {
      normals.set(norm.array, offset * 3);
    }
    offset += pos.count;
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));

  for (let i = 0; i < normalized.length; i++) {
    if (normalized[i] !== geometries[i]) {
      normalized[i].dispose();
    }
  }
  return merged;
}

/**
 * Creates a lightweight 4-band toon gradient map (nearest-neighbor).
 */
function createToonGradientTexture() {
  const data = new Uint8Array([
    82, 82, 82, 255,
    146, 146, 146, 255,
    206, 206, 206, 255,
    255, 255, 255, 255,
  ]);
  const tex = new THREE.DataTexture(data, 4, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a crisp blueprint-blue radial/vertical gradient backdrop texture.
 */
function createBlueprintBackdropTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d');

  // Vertical architectural blueprint gradient
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#0e498d');
  grad.addColorStop(0.52, '#0b3b75');
  grad.addColorStop(1, '#062146');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);

  // Soft center drafting-lamp glow
  const rad = ctx.createRadialGradient(256, 210, 20, 256, 230, 310);
  rad.addColorStop(0, 'rgba(125, 211, 252, 0.16)');
  rad.addColorStop(0.55, 'rgba(56, 189, 248, 0.05)');
  rad.addColorStop(1, 'rgba(4, 18, 40, 0.24)');
  ctx.fillStyle = rad;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle background drafting grid
  ctx.strokeStyle = 'rgba(226, 241, 255, 0.045)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 512; i += 32) {
    ctx.beginPath();
    ctx.moveTo(i + 0.5, 0);
    ctx.lineTo(i + 0.5, 512);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i + 0.5);
    ctx.lineTo(512, i + 0.5);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export class BausteineScene {
  constructor(canvas) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;

    this.scene = new THREE.Scene();
    this._backdropTex = createBlueprintBackdropTexture();
    this.scene.background = this._backdropTex;

    const width = canvas.clientWidth || window.innerWidth || 1280;
    const height = canvas.clientHeight || window.innerHeight || 720;
    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.1, 180);
    this.camera.position.set(10.5, 9.8, 12.2);
    this.camera.lookAt(0, 1.4, 0);

    // Shared toon gradient map & material pools
    this._gradientMap = createToonGradientTexture();
    this._toonMaterials = new Map();
    this._selectedToonMaterials = new Map();
    this._guideFillMaterials = new Map();

    // Shared auxiliary materials
    this._edgeMaterial = new THREE.LineBasicMaterial({
      color: 0xe8f5ff,
      transparent: true,
      opacity: 0.84,
    });
    this._selectedEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0x7dd3fc,
      transparent: true,
      opacity: 1.0,
    });
    this._topCapMaterial = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    this._guideEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.72,
    });
    this._guideDimEdgeMaterial = new THREE.LineBasicMaterial({
      color: 0xbae6fd,
      transparent: true,
      opacity: 0.24,
    });
    this._ghostValidMat = new THREE.MeshBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    this._ghostInvalidMat = new THREE.MeshBasicMaterial({
      color: 0xfb7185,
      transparent: true,
      opacity: 0.46,
      depthWrite: false,
    });
    this._ghostValidEdgeMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.96,
    });
    this._ghostInvalidEdgeMat = new THREE.LineBasicMaterial({
      color: 0xffd1dc,
      transparent: true,
      opacity: 0.96,
    });

    // Cached brick geometries keyed by brick type ('1x1', ..., '2x4')
    this._geoCache = new Map();
    this._brickGroups = new Map();
    this._pickableObjects = [];
    this._selectedBrickId = null;
    this._lastBricks = [];
    this._lastSyncOpts = { explode: 0, maxLayer: 99 };

    // Scene groups
    this._bricksRoot = new THREE.Group();
    this._bricksRoot.name = 'PlacedBricks';
    this.scene.add(this._bricksRoot);

    this._guideRoot = new THREE.Group();
    this._guideRoot.name = 'BlueprintGuide';
    this.scene.add(this._guideRoot);

    this._ghostRoot = new THREE.Group();
    this._ghostRoot.name = 'GhostPreview';
    this._ghostRoot.visible = false;
    this.scene.add(this._ghostRoot);
    this._ghostType = null;

    this._setupLights();
    this._buildBaseplate();
    this.resize();
  }

  _setupLights() {
    const hemi = new THREE.HemisphereLight(0xe0f2fe, 0x0a2549, 0.92);
    hemi.position.set(0, 20, 0);
    this.scene.add(hemi);

    const key = new THREE.DirectionalLight(0xffffff, 1.18);
    key.position.set(11, 20, 13);
    this.scene.add(key);

    const rim = new THREE.DirectionalLight(0x7dd3fc, 0.52);
    rim.position.set(-12, 9, -13);
    this.scene.add(rim);

    const ambient = new THREE.AmbientLight(0xdbeafe, 0.2);
    this.scene.add(ambient);
  }

  _buildBaseplate() {
    this._baseplateGroup = new THREE.Group();
    this._baseplateGroup.name = 'BlueprintBaseplate';

    // Solid 12x12 stud plate with top surface flush at y = 0
    const plateW = GRID_SIZE * STUD_SIZE;
    const plateGeo = new THREE.BoxGeometry(plateW, BASEPLATE_THICKNESS, plateW);
    const plateMat = new THREE.MeshToonMaterial({
      color: 0x0f478a,
      gradientMap: this._gradientMap,
    });
    this.baseplateMesh = new THREE.Mesh(plateGeo, plateMat);
    this.baseplateMesh.position.set(0, -BASEPLATE_THICKNESS * 0.5, 0);
    this.baseplateMesh.userData = { isBaseplate: true };
    this._baseplateGroup.add(this.baseplateMesh);

    // Subtle dark architectural plinth border underneath
    const plinthGeo = new THREE.BoxGeometry(plateW + 0.36, 0.12, plateW + 0.36);
    const plinthMat = new THREE.MeshToonMaterial({
      color: 0x082a54,
      gradientMap: this._gradientMap,
    });
    const plinth = new THREE.Mesh(plinthGeo, plinthMat);
    plinth.position.set(0, -BASEPLATE_THICKNESS - 0.06, 0);
    this._baseplateGroup.add(plinth);

    // Outer crisp white edge on the baseplate
    const plateEdges = new THREE.EdgesGeometry(plateGeo, 25);
    const plateOutline = new THREE.LineSegments(
      plateEdges,
      new THREE.LineBasicMaterial({ color: 0xe2f1ff, transparent: true, opacity: 0.78 })
    );
    plateOutline.position.copy(this.baseplateMesh.position);
    this._baseplateGroup.add(plateOutline);

    // Crisp white technical grid lines on top of baseplate (y = 0.004)
    const halfSpan = GRID_HALF * STUD_SIZE;
    const gridY = 0.004;
    const minorPts = [];
    const majorPts = [];

    for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
      const coord = i * STUD_SIZE;
      const isMajor = i === 0 || Math.abs(i) === GRID_HALF;
      const target = isMajor ? majorPts : minorPts;

      // Lines parallel to Z
      target.push(coord, gridY, -halfSpan, coord, gridY, halfSpan);
      // Lines parallel to X
      target.push(-halfSpan, gridY, coord, halfSpan, gridY, coord);
    }

    // Drafting ruler ticks along the perimeter
    for (let i = -GRID_HALF; i <= GRID_HALF; i++) {
      const coord = i * STUD_SIZE;
      const tickLen = i % 2 === 0 ? 0.32 : 0.16;
      const target = i === 0 ? majorPts : minorPts;
      // North & South ticks
      target.push(coord, gridY, -halfSpan - 0.04, coord, gridY, -halfSpan - tickLen);
      target.push(coord, gridY, halfSpan + 0.04, coord, gridY, halfSpan + tickLen);
      // West & East ticks
      target.push(-halfSpan - 0.04, gridY, coord, -halfSpan - tickLen, gridY, coord);
      target.push(halfSpan + 0.04, gridY, coord, halfSpan + tickLen, gridY, coord);
    }

    const minorGeo = new THREE.BufferGeometry();
    minorGeo.setAttribute('position', new THREE.Float32BufferAttribute(minorPts, 3));
    const minorLines = new THREE.LineSegments(
      minorGeo,
      new THREE.LineBasicMaterial({ color: 0xe2f1ff, transparent: true, opacity: 0.34 })
    );
    this._baseplateGroup.add(minorLines);

    const majorGeo = new THREE.BufferGeometry();
    majorGeo.setAttribute('position', new THREE.Float32BufferAttribute(majorPts, 3));
    const majorLines = new THREE.LineSegments(
      majorGeo,
      new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.72 })
    );
    this._baseplateGroup.add(majorLines);

    // Single InstancedMesh for all 144 baseplate studs (1 draw call!)
    const studGeo = new THREE.CylinderGeometry(STUD_RADIUS, STUD_RADIUS, STUD_HEIGHT, 14);
    const studMat = new THREE.MeshToonMaterial({
      color: 0x1659a8,
      gradientMap: this._gradientMap,
    });
    const studCount = GRID_SIZE * GRID_SIZE;
    this._baseStudsMesh = new THREE.InstancedMesh(studGeo, studMat, studCount);
    this._baseStudsMesh.userData = { isBaseplate: true };

    const dummy = new THREE.Object3D();
    let idx = 0;
    for (let gx = -GRID_HALF; gx < GRID_HALF; gx++) {
      for (let gz = -GRID_HALF; gz < GRID_HALF; gz++) {
        dummy.position.set(
          (gx + 0.5) * STUD_SIZE,
          STUD_HEIGHT * 0.5,
          (gz + 0.5) * STUD_SIZE
        );
        dummy.updateMatrix();
        this._baseStudsMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    this._baseStudsMesh.instanceMatrix.needsUpdate = true;
    this._baseplateGroup.add(this._baseStudsMesh);

    this.scene.add(this._baseplateGroup);
    this._rebuildPickableList();
  }

  _getToonMaterial(colorHex, selected = false) {
    const key = String(colorHex || '#38bdf8').toLowerCase();
    const map = selected ? this._selectedToonMaterials : this._toonMaterials;
    let mat = map.get(key);
    if (!mat) {
      mat = new THREE.MeshToonMaterial({
        color: new THREE.Color(key),
        gradientMap: this._gradientMap,
        emissive: selected ? new THREE.Color(0x38bdf8) : new THREE.Color(0x000000),
        emissiveIntensity: selected ? 0.32 : 0,
      });
      map.set(key, mat);
    }
    return mat;
  }

  _getGuideFillMaterial(colorHex, dim = false) {
    const key = `${String(colorHex || '#7dd3fc').toLowerCase()}:${dim ? 'd' : 'f'}`;
    let mat = this._guideFillMaterials.get(key);
    if (!mat) {
      mat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(colorHex || '#7dd3fc'),
        transparent: true,
        opacity: dim ? 0.06 : 0.16,
        depthWrite: false,
      });
      this._guideFillMaterials.set(key, mat);
    }
    return mat;
  }

  /**
   * Returns pooled geometries for a given brick type ('1x1', '2x4', etc.).
   */
  _getBrickGeometries(type) {
    let cached = this._geoCache.get(type);
    if (cached) return cached;

    const def = BRICK_TYPES[type] || BRICK_TYPES['1x1'];
    const bw = def.w * STUD_SIZE - BRICK_GAP;
    const bh = BRICK_H - 0.012;
    const bd = def.d * STUD_SIZE - BRICK_GAP;

    const bodyGeo = new THREE.BoxGeometry(bw, bh, bd);
    const edgesGeo = new THREE.EdgesGeometry(bodyGeo, 25);

    // Merge all studs of this brick type into 1 BufferGeometry
    const studParts = [];
    const baseStud = new THREE.CylinderGeometry(STUD_RADIUS, STUD_RADIUS, STUD_HEIGHT, 14);
    for (let ix = 0; ix < def.w; ix++) {
      for (let iz = 0; iz < def.d; iz++) {
        const clone = baseStud.clone();
        const sx = (ix - (def.w - 1) * 0.5) * STUD_SIZE;
        const sz = (iz - (def.d - 1) * 0.5) * STUD_SIZE;
        clone.translate(sx, BRICK_H * 0.5 + STUD_HEIGHT * 0.5 - 0.006, sz);
        studParts.push(clone);
      }
    }
    baseStud.dispose();
    const studsGeo = mergeSimpleGeometries(studParts);
    for (const p of studParts) p.dispose();

    // Flush top-surface raycast cap covering brick top + studs for easy top-grabbing
    const topCapGeo = new THREE.PlaneGeometry(def.w * STUD_SIZE, def.d * STUD_SIZE);
    topCapGeo.rotateX(-Math.PI / 2);
    topCapGeo.translate(0, BRICK_H * 0.5 + STUD_HEIGHT + 0.015, 0);

    cached = { bodyGeo, edgesGeo, studsGeo, topCapGeo };
    this._geoCache.set(type, cached);
    return cached;
  }

  _gridToWorld(brick, explode = 0) {
    const { w, d } = getBrickDims(brick.type, brick.rot || 0);
    const explodeOffset = explode > 0 ? brick.y * explode * BRICK_H * 0.85 : 0;
    return {
      x: (brick.x + w * 0.5) * STUD_SIZE,
      y: (brick.y + 0.5) * BRICK_H + explodeOffset,
      z: (brick.z + d * 0.5) * STUD_SIZE,
      rotY: -THREE.MathUtils.degToRad(brick.rot || 0),
    };
  }

  _createPlacedBrickGroup(brick) {
    const geos = this._getBrickGeometries(brick.type);
    const isSel = brick.id === this._selectedBrickId;
    const mat = this._getToonMaterial(brick.color, isSel);

    const group = new THREE.Group();
    group.userData = {
      brickId: brick.id,
      brickType: brick.type,
      brickColor: brick.color,
    };

    const bodyMesh = new THREE.Mesh(geos.bodyGeo, mat);
    bodyMesh.userData = { brickId: brick.id, isBrickBody: true };
    group.add(bodyMesh);

    const studsMesh = new THREE.Mesh(geos.studsGeo, mat);
    studsMesh.userData = { brickId: brick.id, isBrickStuds: true };
    group.add(studsMesh);

    const outline = new THREE.LineSegments(
      geos.edgesGeo,
      isSel ? this._selectedEdgeMaterial : this._edgeMaterial
    );
    outline.userData = { brickId: brick.id, isOutline: true };
    group.add(outline);

    const topCap = new THREE.Mesh(geos.topCapGeo, this._topCapMaterial);
    topCap.userData = { brickId: brick.id, isTopCap: true };
    group.add(topCap);

    group.userData._refs = { bodyMesh, studsMesh, outline, topCap };
    return group;
  }

  _applySelectionStyle(group, isSelected) {
    const refs = group.userData._refs;
    if (!refs) return;
    const mat = this._getToonMaterial(group.userData.brickColor, isSelected);
    refs.bodyMesh.material = mat;
    refs.studsMesh.material = mat;
    refs.outline.material = isSelected ? this._selectedEdgeMaterial : this._edgeMaterial;
  }

  _rebuildPickableList() {
    const list = [];
    for (const group of this._brickGroups.values()) {
      if (!group.visible) continue;
      const refs = group.userData._refs;
      if (refs) {
        list.push(refs.topCap, refs.bodyMesh, refs.studsMesh);
      }
    }
    if (this.baseplateMesh) {
      list.push(this.baseplateMesh);
    }
    this._pickableObjects = list;
  }

  /**
   * Diffs and updates placed brick meshes efficiently.
   * @param {Array} bricks
   * @param {{ explode?: number, maxLayer?: number }} opts
   */
  syncBricks(bricks, { explode = 0, maxLayer = 99 } = {}) {
    this._lastBricks = bricks || [];
    this._lastSyncOpts = { explode, maxLayer };

    const activeIds = new Set();
    for (const brick of this._lastBricks) {
      activeIds.add(brick.id);
      let group = this._brickGroups.get(brick.id);

      if (!group || group.userData.brickType !== brick.type) {
        if (group) {
          this._bricksRoot.remove(group);
        }
        group = this._createPlacedBrickGroup(brick);
        this._brickGroups.set(brick.id, group);
        this._bricksRoot.add(group);
      } else if (group.userData.brickColor !== brick.color) {
        group.userData.brickColor = brick.color;
        this._applySelectionStyle(group, brick.id === this._selectedBrickId);
      }

      const pos = this._gridToWorld(brick, explode);
      group.position.set(pos.x, pos.y, pos.z);
      group.rotation.set(0, pos.rotY, 0);
      group.visible = brick.y <= maxLayer;
    }

    for (const [id, group] of this._brickGroups.entries()) {
      if (!activeIds.has(id)) {
        this._bricksRoot.remove(group);
        this._brickGroups.delete(id);
      }
    }

    this._rebuildPickableList();
  }

  /**
   * Renders crisp white technical wireframe + subtle translucent blueprint guide.
   * @param {object|null} blueprint
   * @param {{ mode?: 'full'|'layer'|'off', activeLayer?: number }} opts
   */
  setBlueprintGuide(blueprint, { mode = 'full', activeLayer = 0 } = {}) {
    while (this._guideRoot.children.length > 0) {
      this._guideRoot.remove(this._guideRoot.children[0]);
    }

    if (!blueprint || !Array.isArray(blueprint.pieces) || mode === 'off') {
      this._guideRoot.visible = false;
      return;
    }

    this._guideRoot.visible = true;

    for (const piece of blueprint.pieces) {
      if (mode === 'layer' && piece.y > activeLayer) continue;

      const isDim = mode === 'layer' && piece.y < activeLayer;
      const geos = this._getBrickGeometries(piece.type);
      const pos = this._gridToWorld(piece, 0);

      const g = new THREE.Group();
      g.position.set(pos.x, pos.y, pos.z);
      g.rotation.set(0, pos.rotY, 0);

      const fillMesh = new THREE.Mesh(
        geos.bodyGeo,
        this._getGuideFillMaterial(piece.color, isDim)
      );
      fillMesh.renderOrder = 1;
      g.add(fillMesh);

      const wire = new THREE.LineSegments(
        geos.edgesGeo,
        isDim ? this._guideDimEdgeMaterial : this._guideEdgeMaterial
      );
      wire.renderOrder = 2;
      g.add(wire);

      this._guideRoot.add(g);
    }
  }

  /**
   * Renders translucent snapping ghost preview (green-white valid, coral-red invalid)
   * plus a crisp anchor-stud ring showing which stud is currently locking in!
   */
  setGhost(brickOrNull, isValid = true, anchorStud = null) {
    if (!brickOrNull) {
      this._ghostRoot.visible = false;
      if (this._anchorRing) this._anchorRing.visible = false;
      return;
    }

    const type = brickOrNull.type || '1x1';
    if (this._ghostType !== type) {
      while (this._ghostRoot.children.length > 0) {
        this._ghostRoot.remove(this._ghostRoot.children[0]);
      }
      const geos = this._getBrickGeometries(type);
      this._ghostBody = new THREE.Mesh(geos.bodyGeo, this._ghostValidMat);
      this._ghostStuds = new THREE.Mesh(geos.studsGeo, this._ghostValidMat);
      this._ghostEdges = new THREE.LineSegments(geos.edgesGeo, this._ghostValidEdgeMat);
      this._ghostBody.renderOrder = 4;
      this._ghostStuds.renderOrder = 4;
      this._ghostEdges.renderOrder = 5;
      this._ghostRoot.add(this._ghostBody, this._ghostStuds, this._ghostEdges);
      this._ghostType = type;
    }

    const fillMat = isValid ? this._ghostValidMat : this._ghostInvalidMat;
    const edgeMat = isValid ? this._ghostValidEdgeMat : this._ghostInvalidEdgeMat;
    this._ghostBody.material = fillMat;
    this._ghostStuds.material = fillMat;
    this._ghostEdges.material = edgeMat;

    const pos = this._gridToWorld(brickOrNull, 0);
    this._ghostRoot.position.set(pos.x, pos.y + 0.015, pos.z);
    this._ghostRoot.rotation.set(0, pos.rotY, 0);
    this._ghostRoot.visible = true;

    // Glowing anchor-stud indicator ring so player clearly sees which stud locks in
    if (anchorStud && Number.isFinite(anchorStud.x) && Number.isFinite(anchorStud.z)) {
      if (!this._anchorRing) {
        const ringGeo = new THREE.RingGeometry(0.28, 0.45, 24);
        ringGeo.rotateX(-Math.PI * 0.5);
        const ringMat = new THREE.MeshBasicMaterial({
          color: 0xfde047,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.95,
          depthTest: false
        });
        this._anchorRing = new THREE.Mesh(ringGeo, ringMat);
        this._anchorRing.renderOrder = 10;
        this.scene.add(this._anchorRing);
      }
      this._anchorRing.position.set(
        (anchorStud.x + 0.5) * STUD_SIZE,
        (brickOrNull.y + 1.0) * BRICK_H + 0.22,
        (anchorStud.z + 0.5) * STUD_SIZE
      );
      this._anchorRing.visible = true;
    } else if (this._anchorRing) {
      this._anchorRing.visible = false;
    }
  }

  /**
   * Highlights currently grabbed or hovered brick.
   */
  setSelectedBrick(brickIdOrNull) {
    const prevId = this._selectedBrickId;
    if (prevId === brickIdOrNull) return;
    this._selectedBrickId = brickIdOrNull || null;

    if (prevId != null) {
      const prevGroup = this._brickGroups.get(prevId);
      if (prevGroup) this._applySelectionStyle(prevGroup, false);
    }
    if (this._selectedBrickId != null) {
      const nextGroup = this._brickGroups.get(this._selectedBrickId);
      if (nextGroup) this._applySelectionStyle(nextGroup, true);
    }
  }

  getPickableObjects() {
    return this._pickableObjects;
  }

  getBaseplateMesh() {
    return this.baseplateMesh;
  }

  resize() {
    const parent = this.canvas.parentElement;
    const width = Math.max(1, parent ? parent.clientWidth : window.innerWidth);
    const height = Math.max(1, parent ? parent.clientHeight : window.innerHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    for (const geos of this._geoCache.values()) {
      geos.bodyGeo.dispose();
      geos.edgesGeo.dispose();
      geos.studsGeo.dispose();
      geos.topCapGeo.dispose();
    }
    this._geoCache.clear();

    for (const mat of this._toonMaterials.values()) mat.dispose();
    for (const mat of this._selectedToonMaterials.values()) mat.dispose();
    for (const mat of this._guideFillMaterials.values()) mat.dispose();
    this._toonMaterials.clear();
    this._selectedToonMaterials.clear();
    this._guideFillMaterials.clear();

    this._edgeMaterial.dispose();
    this._selectedEdgeMaterial.dispose();
    this._topCapMaterial.dispose();
    this._guideEdgeMaterial.dispose();
    this._guideDimEdgeMaterial.dispose();
    this._ghostValidMat.dispose();
    this._ghostInvalidMat.dispose();
    this._ghostValidEdgeMat.dispose();
    this._ghostInvalidEdgeMat.dispose();

    if (this._baseplateGroup) {
      this._baseplateGroup.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
    }

    this._gradientMap.dispose();
    this._backdropTex.dispose();
    this.renderer.dispose();
  }
}
