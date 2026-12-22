import * as THREE from 'three';
import { hash2D } from './alea.js';
import { ROAD_WIDTH, SHOULDER_WIDTH } from './road.js';
import { sampleBiome, computeBiomeTerrainColor } from './biomes.js';

export const CHUNK_SIZE = 120;
const CHUNK_SEGMENTS = 22; // ~5.45m per vertex for crisp strata & smooth hills
const VIEW_CHUNKS = 5;     // 5x120 = 600m radius

// Simple merged low-poly geometry helper (no external BufferGeometryUtils needed)
function mergeSimpleGeos(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
    if (!g.attributes.normal) g.computeVertexNormals();
    totalVerts += g.attributes.position.count;
    totalIdx += g.index ? g.index.count : g.attributes.position.count;
  }
  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const indices = new Uint32Array(totalIdx);

  let vOffset = 0;
  let iOffset = 0;
  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const col = g.attributes.color;
    positions.set(pos.array, vOffset * 3);
    if (norm) normals.set(norm.array, vOffset * 3);
    if (col) colors.set(col.array, vOffset * 3);

    if (g.index) {
      const idx = g.index.array;
      for (let i = 0; i < idx.length; i++) {
        indices[iOffset + i] = idx[i] + vOffset;
      }
      iOffset += idx.length;
    } else {
      for (let i = 0; i < pos.count; i++) {
        indices[iOffset + i] = vOffset + i;
      }
      iOffset += pos.count;
    }
    vOffset += pos.count;
    g.dispose();
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  out.setIndex(new THREE.BufferAttribute(indices, 1));
  return out;
}

function colorizeGeo(geo, hex) {
  const c = new THREE.Color(hex);
  const count = geo.attributes.position.count;
  const arr = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo;
}

function createPineGeometry() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  colorizeGeo(trunk, 0x6b472f);

  const c1 = new THREE.ConeGeometry(1.65, 2.9, 6);
  c1.translate(0, 3.0, 0);
  colorizeGeo(c1, 0x2c5c36);

  const c2 = new THREE.ConeGeometry(1.3, 2.55, 6);
  c2.rotateY(0.35);
  c2.translate(0, 4.45, 0);
  colorizeGeo(c2, 0x356d40);

  const c3 = new THREE.ConeGeometry(0.88, 2.15, 6);
  c3.rotateY(0.7);
  c3.translate(0, 5.75, 0);
  colorizeGeo(c3, 0x3f7c49);

  return mergeSimpleGeos([trunk, c1, c2, c3]);
}

function createSnowPineGeometry() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.28, 2.1, 5);
  trunk.translate(0, 1.05, 0);
  colorizeGeo(trunk, 0x523a2c);

  const c1 = new THREE.ConeGeometry(1.7, 2.6, 6);
  c1.translate(0, 2.8, 0);
  colorizeGeo(c1, 0x264b3e);

  const s1 = new THREE.ConeGeometry(1.42, 1.45, 6);
  s1.translate(0, 3.45, 0);
  colorizeGeo(s1, 0xeef6fc);

  const c2 = new THREE.ConeGeometry(1.3, 2.3, 6);
  c2.rotateY(0.4);
  c2.translate(0, 4.35, 0);
  colorizeGeo(c2, 0x2d5949);

  const s2 = new THREE.ConeGeometry(1.06, 1.35, 6);
  s2.rotateY(0.4);
  s2.translate(0, 4.92, 0);
  colorizeGeo(s2, 0xf4f9ff);

  const s3 = new THREE.ConeGeometry(0.82, 1.85, 6);
  s3.rotateY(0.8);
  s3.translate(0, 5.95, 0);
  colorizeGeo(s3, 0xffffff);

  return mergeSimpleGeos([trunk, c1, s1, c2, s2, s3]);
}

function createBroadleafGeometry() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.27, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  colorizeGeo(trunk, 0x704d34);

  const mainCrown = new THREE.DodecahedronGeometry(1.35, 0);
  mainCrown.scale(1.05, 0.92, 1.0);
  mainCrown.translate(0, 3.15, 0);
  colorizeGeo(mainCrown, 0x52883e);

  const leftLobe = new THREE.DodecahedronGeometry(0.92, 0);
  leftLobe.scale(1.0, 0.85, 0.95);
  leftLobe.translate(-0.78, 2.85, 0.35);
  colorizeGeo(leftLobe, 0x487c37);

  const rightLobe = new THREE.DodecahedronGeometry(0.88, 0);
  rightLobe.scale(0.95, 0.88, 1.0);
  rightLobe.translate(0.75, 3.05, -0.32);
  colorizeGeo(rightLobe, 0x5d9444);

  const topLobe = new THREE.DodecahedronGeometry(0.78, 0);
  topLobe.scale(1.0, 0.82, 0.92);
  topLobe.translate(0.1, 3.85, 0.12);
  colorizeGeo(topLobe, 0x679e4a);

  return mergeSimpleGeos([trunk, mainCrown, leftLobe, rightLobe, topLobe]);
}

function createBirchGeometry() {
  // Slender white birch trunk with dark bark band + golden-ready airy canopy
  const trunkLow = new THREE.CylinderGeometry(0.13, 0.19, 1.5, 5);
  trunkLow.translate(0, 0.75, 0);
  colorizeGeo(trunkLow, 0xe2e4e8);

  const band = new THREE.CylinderGeometry(0.128, 0.135, 0.28, 5);
  band.translate(0, 1.62, 0);
  colorizeGeo(band, 0x3b3532);

  const trunkTop = new THREE.CylinderGeometry(0.09, 0.125, 1.65, 5);
  trunkTop.translate(0, 2.55, 0);
  colorizeGeo(trunkTop, 0xf1f3f5);

  const crown1 = new THREE.DodecahedronGeometry(1.15, 0);
  crown1.scale(0.95, 1.25, 0.95);
  crown1.translate(0, 4.05, 0);
  colorizeGeo(crown1, 0xdca028);

  const crown2 = new THREE.DodecahedronGeometry(0.84, 0);
  crown2.scale(0.92, 1.1, 0.92);
  crown2.translate(-0.55, 3.45, 0.32);
  colorizeGeo(crown2, 0xe8b63b);

  const crown3 = new THREE.DodecahedronGeometry(0.76, 0);
  crown3.translate(0.48, 4.75, -0.22);
  colorizeGeo(crown3, 0xc97b1e);

  return mergeSimpleGeos([trunkLow, band, trunkTop, crown1, crown2, crown3]);
}

function createSakuraGeometry() {
  // Gnarled dark cherry-wood trunk + billowing pink & blossom-white canopy clouds
  const trunk = new THREE.CylinderGeometry(0.17, 0.30, 2.0, 5);
  trunk.rotateZ(0.08);
  trunk.translate(-0.08, 1.0, 0);
  colorizeGeo(trunk, 0x452b29);

  const bough = new THREE.CylinderGeometry(0.09, 0.14, 1.3, 5);
  bough.rotateZ(-0.55);
  bough.translate(0.32, 2.25, 0.1);
  colorizeGeo(bough, 0x4c302e);

  const cMain = new THREE.DodecahedronGeometry(1.45, 0);
  cMain.scale(1.22, 0.72, 1.18);
  cMain.translate(-0.1, 3.05, 0);
  colorizeGeo(cMain, 0xf6a6c1);

  const cRight = new THREE.DodecahedronGeometry(1.12, 0);
  cRight.scale(1.18, 0.68, 1.1);
  cRight.translate(0.95, 2.82, 0.28);
  colorizeGeo(cRight, 0xfbcfe8);

  const cLeft = new THREE.DodecahedronGeometry(1.05, 0);
  cLeft.scale(1.1, 0.7, 1.05);
  cLeft.translate(-1.02, 2.75, -0.3);
  colorizeGeo(cLeft, 0xf48fb1);

  const cTop = new THREE.DodecahedronGeometry(0.96, 0);
  cTop.scale(1.15, 0.66, 1.1);
  cTop.translate(0.18, 3.68, -0.08);
  colorizeGeo(cTop, 0xfde8f1);

  return mergeSimpleGeos([trunk, bough, cMain, cRight, cLeft, cTop]);
}

function createCypressGeometry() {
  // Tall slender Mediterranean cypress column
  const trunk = new THREE.CylinderGeometry(0.13, 0.2, 1.3, 5);
  trunk.translate(0, 0.65, 0);
  colorizeGeo(trunk, 0x5c4332);

  const bodyLow = new THREE.CylinderGeometry(0.68, 0.56, 2.4, 6);
  bodyLow.translate(0, 2.35, 0);
  colorizeGeo(bodyLow, 0x264a2e);

  const bodyMid = new THREE.CylinderGeometry(0.52, 0.68, 2.5, 6);
  bodyMid.rotateY(0.25);
  bodyMid.translate(0, 4.65, 0);
  colorizeGeo(bodyMid, 0x2f5a37);

  const tip = new THREE.ConeGeometry(0.52, 2.2, 6);
  tip.rotateY(0.5);
  tip.translate(0, 6.85, 0);
  colorizeGeo(tip, 0x396b41);

  return mergeSimpleGeos([trunk, bodyLow, bodyMid, tip]);
}

function createCactusGeometry() {
  // Classic multi-armed Saguaro desert cactus
  const stem = new THREE.CylinderGeometry(0.27, 0.33, 4.1, 6);
  stem.translate(0, 2.05, 0);
  colorizeGeo(stem, 0x3d7a47);

  const cap = new THREE.DodecahedronGeometry(0.27, 0);
  cap.translate(0, 4.1, 0);
  colorizeGeo(cap, 0x488b52);

  // Left arm
  const armLOut = new THREE.CylinderGeometry(0.18, 0.2, 0.85, 6);
  armLOut.rotateZ(Math.PI / 2);
  armLOut.translate(-0.55, 2.15, 0);
  colorizeGeo(armLOut, 0x366e3f);

  const armLUp = new THREE.CylinderGeometry(0.17, 0.19, 1.35, 6);
  armLUp.translate(-0.92, 2.78, 0);
  colorizeGeo(armLUp, 0x45864f);

  // Right arm (higher)
  const armROut = new THREE.CylinderGeometry(0.17, 0.19, 0.78, 6);
  armROut.rotateZ(Math.PI / 2);
  armROut.translate(0.52, 2.65, 0.08);
  colorizeGeo(armROut, 0x366e3f);

  const armRUp = new THREE.CylinderGeometry(0.16, 0.18, 1.15, 6);
  armRUp.translate(0.86, 3.18, 0.08);
  colorizeGeo(armRUp, 0x45864f);

  // Desert flower crown
  const bloom = new THREE.IcosahedronGeometry(0.12, 0);
  bloom.translate(0, 4.36, 0);
  colorizeGeo(bloom, 0xfbbf24);

  return mergeSimpleGeos([stem, cap, armLOut, armLUp, armROut, armRUp, bloom]);
}

function createHoodooGeometry() {
  // Stratified red-rock canyon hoodoo pillar with overhanging caprock
  const base = new THREE.CylinderGeometry(1.15, 1.65, 1.8, 6);
  base.translate(0, 0.9, 0);
  colorizeGeo(base, 0x9c472b);

  const neck = new THREE.CylinderGeometry(0.76, 1.12, 2.1, 6);
  neck.rotateY(0.3);
  neck.translate(0.06, 2.75, -0.04);
  colorizeGeo(neck, 0xb85d38);

  const band = new THREE.CylinderGeometry(1.05, 0.78, 0.85, 6);
  band.translate(0.08, 4.15, -0.04);
  colorizeGeo(band, 0xd48453);

  const capRock = new THREE.DodecahedronGeometry(1.22, 0);
  capRock.scale(1.18, 0.44, 1.05);
  capRock.translate(0.1, 4.78, -0.02);
  colorizeGeo(capRock, 0xa84b2d);

  return mergeSimpleGeos([base, neck, band, capRock]);
}

function createCrystalGeometry() {
  // Clustered glacial quartz / ice crystal prisms
  const main = new THREE.ConeGeometry(0.46, 2.65, 5);
  main.rotateZ(0.08);
  main.translate(0, 1.25, 0);
  colorizeGeo(main, 0x7dd3fc);

  const left = new THREE.ConeGeometry(0.34, 1.85, 5);
  left.rotateZ(0.36);
  left.rotateX(-0.15);
  left.translate(-0.48, 0.82, 0.14);
  colorizeGeo(left, 0xbae6fd);

  const right = new THREE.ConeGeometry(0.32, 1.65, 5);
  right.rotateZ(-0.42);
  right.rotateX(0.2);
  right.translate(0.46, 0.74, -0.16);
  colorizeGeo(right, 0x38bdf8);

  const base = new THREE.DodecahedronGeometry(0.65, 0);
  base.scale(1.2, 0.55, 1.1);
  base.translate(0, 0.22, 0);
  colorizeGeo(base, 0x64748b);

  return mergeSimpleGeos([base, main, left, right]);
}

function createRockGeometry() {
  const rock = new THREE.DodecahedronGeometry(0.95, 0);
  rock.scale(1.2, 0.72, 1.0);
  rock.translate(0, 0.35, 0);
  colorizeGeo(rock, 0x7a7f85);
  return rock;
}

function createShrubGeometry() {
  const base = new THREE.DodecahedronGeometry(0.55, 0);
  base.scale(1.25, 0.65, 1.15);
  base.translate(0, 0.26, 0);
  colorizeGeo(base, 0x4a7b39);

  const side = new THREE.DodecahedronGeometry(0.38, 0);
  side.scale(1.1, 0.7, 1.0);
  side.translate(0.38, 0.2, 0.22);
  colorizeGeo(side, 0x598c42);

  const flower1 = new THREE.IcosahedronGeometry(0.11, 0);
  flower1.translate(-0.18, 0.52, 0.14);
  colorizeGeo(flower1, 0xfbbf24);

  const flower2 = new THREE.IcosahedronGeometry(0.1, 0);
  flower2.translate(0.24, 0.44, -0.16);
  colorizeGeo(flower2, 0xfde68a);

  const flower3 = new THREE.IcosahedronGeometry(0.09, 0);
  flower3.translate(0.08, 0.56, 0.28);
  colorizeGeo(flower3, 0xf472b6);

  return mergeSimpleGeos([base, side, flower1, flower2, flower3]);
}

// --- Scenic Vista Landmark Geometries ---

function createCabinLandmarkGeometry() {
  // Cozy Alpine / Woodland timber cabin with stone foundation, gable roof & warm windows
  const plinth = new THREE.BoxGeometry(4.8, 0.75, 3.8);
  plinth.translate(0, 0.35, 0);
  colorizeGeo(plinth, 0x646a73);

  const walls = new THREE.BoxGeometry(4.4, 2.3, 3.4);
  walls.translate(0, 1.85, 0);
  colorizeGeo(walls, 0x8b5a36);

  const roof = new THREE.ConeGeometry(3.65, 2.1, 4);
  roof.rotateY(Math.PI / 4);
  roof.scale(1.08, 1.0, 0.88);
  roof.translate(0, 3.95, 0);
  colorizeGeo(roof, 0x472d25);

  const chimney = new THREE.BoxGeometry(0.55, 1.6, 0.55);
  chimney.translate(1.25, 4.15, -0.65);
  colorizeGeo(chimney, 0x57534e);

  const winFront = new THREE.BoxGeometry(0.85, 0.68, 3.48);
  winFront.translate(-0.95, 1.95, 0);
  colorizeGeo(winFront, 0xfbbf24);

  const winFront2 = new THREE.BoxGeometry(0.85, 0.68, 3.48);
  winFront2.translate(1.05, 1.95, 0);
  colorizeGeo(winFront2, 0xfbbf24);

  return mergeSimpleGeos([plinth, walls, roof, chimney, winFront, winFront2]);
}

function createArchLandmarkGeometry() {
  // Monumental natural stone / canyon arch
  const colL = new THREE.CylinderGeometry(1.1, 1.6, 6.2, 6);
  colL.rotateZ(-0.14);
  colL.translate(-3.1, 2.9, 0);
  colorizeGeo(colL, 0xb45735);

  const colR = new THREE.CylinderGeometry(1.1, 1.6, 6.2, 6);
  colR.rotateZ(0.14);
  colR.translate(3.1, 2.9, 0);
  colorizeGeo(colR, 0xa84c2c);

  const spanL = new THREE.BoxGeometry(3.6, 1.35, 1.9);
  spanL.rotateZ(0.22);
  spanL.translate(-1.45, 5.95, 0);
  colorizeGeo(spanL, 0xc76b43);

  const spanR = new THREE.BoxGeometry(3.6, 1.35, 1.9);
  spanR.rotateZ(-0.22);
  spanR.translate(1.45, 5.95, 0);
  colorizeGeo(spanR, 0xc76b43);

  const cap = new THREE.DodecahedronGeometry(1.45, 0);
  cap.scale(1.8, 0.55, 0.9);
  cap.translate(0, 6.55, 0);
  colorizeGeo(cap, 0xd98758);

  return mergeSimpleGeos([colL, colR, spanL, spanR, cap]);
}

function createWindmillLandmarkGeometry() {
  // Rustic Mediterranean / countryside stone windmill with 4 timber sails
  const tower = new THREE.CylinderGeometry(1.35, 2.05, 6.8, 8);
  tower.translate(0, 3.3, 0);
  colorizeGeo(tower, 0xe2dcd0);

  const roof = new THREE.ConeGeometry(1.62, 2.1, 8);
  roof.translate(0, 7.75, 0);
  colorizeGeo(roof, 0x9a462d);

  const hub = new THREE.CylinderGeometry(0.28, 0.28, 0.9, 6);
  hub.rotateX(Math.PI / 2);
  hub.translate(0, 6.45, 1.55);
  colorizeGeo(hub, 0x4b3626);

  const sailA = new THREE.BoxGeometry(0.42, 7.2, 0.08);
  sailA.rotateZ(0.38);
  sailA.translate(0, 6.45, 1.82);
  colorizeGeo(sailA, 0xd6c7b2);

  const sailB = new THREE.BoxGeometry(7.2, 0.42, 0.08);
  sailB.rotateZ(0.38);
  sailB.translate(0, 6.45, 1.82);
  colorizeGeo(sailB, 0xd6c7b2);

  return mergeSimpleGeos([tower, roof, hub, sailA, sailB]);
}

export class TerrainManager {
  constructor(roadSystem, worldNoise, scene) {
    this.road = roadSystem;
    this.worldNoise = worldNoise;
    this.scene = scene;
    this.chunks = new Map();
    this.chunkColliders = new Map();

    this.terrainMat = new THREE.MeshLambertMaterial({
      vertexColors: true
    });

    this.propMat = new THREE.MeshLambertMaterial({
      vertexColors: true
    });

    this.crystalMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.22,
      metalness: 0.18,
      emissive: 0x0c4a6e,
      emissiveIntensity: 0.22
    });

    this.pineGeo = createPineGeometry();
    this.snowPineGeo = createSnowPineGeometry();
    this.broadleafGeo = createBroadleafGeometry();
    this.birchGeo = createBirchGeometry();
    this.sakuraGeo = createSakuraGeometry();
    this.cypressGeo = createCypressGeometry();
    this.cactusGeo = createCactusGeometry();
    this.hoodooGeo = createHoodooGeometry();
    this.crystalGeo = createCrystalGeometry();
    this.rockGeo = createRockGeometry();
    this.shrubGeo = createShrubGeometry();

    this.cabinGeo = createCabinLandmarkGeometry();
    this.archGeo = createArchLandmarkGeometry();
    this.windmillGeo = createWindmillLandmarkGeometry();

    this._sharedGeos = new Set([
      this.pineGeo,
      this.snowPineGeo,
      this.broadleafGeo,
      this.birchGeo,
      this.sakuraGeo,
      this.cypressGeo,
      this.cactusGeo,
      this.hoodooGeo,
      this.crystalGeo,
      this.rockGeo,
      this.shrubGeo,
      this.cabinGeo,
      this.archGeo,
      this.windmillGeo
    ]);

    this.seedInt = 0;
    for (let i = 0; i < worldNoise.seed.length; i++) {
      this.seedInt = (this.seedInt * 31 + worldNoise.seed.charCodeAt(i)) | 0;
    }

    this._dummy = new THREE.Object3D();
    this._colorTmp = new THREE.Color();
  }

  update(playerPos) {
    const pcx = Math.floor(playerPos.x / CHUNK_SIZE);
    const pcz = Math.floor(playerPos.z / CHUNK_SIZE);

    const needed = new Set();
    const toBuild = [];

    for (let dx = -VIEW_CHUNKS; dx <= VIEW_CHUNKS; dx++) {
      for (let dz = -VIEW_CHUNKS; dz <= VIEW_CHUNKS; dz++) {
        if (dx * dx + dz * dz > VIEW_CHUNKS * VIEW_CHUNKS + 2) continue;
        const cx = pcx + dx;
        const cz = pcz + dz;
        const key = `${cx},${cz}`;
        needed.add(key);
        if (!this.chunks.has(key)) {
          toBuild.push({ cx, cz, key, distSq: dx * dx + dz * dz });
        }
      }
    }

    // Remove out-of-range chunks
    for (const [key, group] of this.chunks.entries()) {
      if (!needed.has(key)) {
        this._disposeChunkGroup(group);
        this.chunks.delete(key);
        this.chunkColliders.delete(key);
      }
    }

    // Build closest chunks first, capped per frame for silky smooth FPS
    toBuild.sort((a, b) => a.distSq - b.distSq);
    const maxPerFrame = this.chunks.size < 16 ? 8 : 2;
    for (let i = 0; i < Math.min(maxPerFrame, toBuild.length); i++) {
      const { cx, cz, key } = toBuild[i];
      this._buildChunk(cx, cz, key);
    }
  }

  _disposeChunkGroup(group) {
    this.scene.remove(group);
    group.traverse((obj) => {
      if (obj.geometry && !this._sharedGeos.has(obj.geometry)) {
        obj.geometry.dispose();
      }
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        obj.dispose();
      }
    });
  }

  _buildChunk(cx, cz, key) {
    const group = new THREE.Group();
    const startX = cx * CHUNK_SIZE;
    const startZ = cz * CHUNK_SIZE;
    const segs = CHUNK_SEGMENTS;
    const step = CHUNK_SIZE / segs;
    const vertCount = (segs + 1) * (segs + 1);

    const positions = new Float32Array(vertCount * 3);
    const colors = new Float32Array(vertCount * 3);
    const indices = [];
    const roadDists = new Float32Array(vertCount);

    for (let iz = 0; iz <= segs; iz++) {
      for (let ix = 0; ix <= segs; ix++) {
        const wx = startX + ix * step;
        const wz = startZ + iz * step;
        const idx = iz * (segs + 1) + ix;
        const info = this.road.getNearestRoadInfo(wx, wz);
        const h = this.road.getTerrainHeight(wx, wz);
        roadDists[idx] = info.dist;

        positions[idx * 3] = wx;
        positions[idx * 3 + 1] = h;
        positions[idx * 3 + 2] = wz;
      }
    }

    for (let iz = 0; iz < segs; iz++) {
      for (let ix = 0; ix < segs; ix++) {
        const a = iz * (segs + 1) + ix;
        const b = a + 1;
        const c = (iz + 1) * (segs + 1) + ix;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const normAttr = geo.attributes.normal;
    const shoulderThreshold = ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 1.5;

    for (let i = 0; i < vertCount; i++) {
      const wx = positions[i * 3];
      const wy = positions[i * 3 + 1];
      const wz = positions[i * 3 + 2];
      const ny = normAttr.getY(i);
      const biomeSample = sampleBiome(this.worldNoise, wx, wz);
      const rgb = computeBiomeTerrainColor(
        this.worldNoise,
        biomeSample,
        wx,
        wy,
        wz,
        ny,
        roadDists[i],
        shoulderThreshold
      );

      colors[i * 3] = rgb[0];
      colors[i * 3 + 1] = rgb[1];
      colors[i * 3 + 2] = rgb[2];
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    group.add(mesh);

    // Populate instanced biome vegetation, formations & scenic vista landmarks
    this._populateChunkProps(group, cx, cz, key, startX, startZ);

    this.scene.add(group);
    this.chunks.set(key, group);
  }

  getNearbyColliders(x, z) {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    const out = [];
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = this.chunkColliders.get(`${cx + dx},${cz + dz}`);
        if (list) {
          for (let i = 0; i < list.length; i++) out.push(list[i]);
        }
      }
    }
    return out;
  }

  _populateChunkProps(group, cx, cz, key, startX, startZ) {
    const lists = {
      pine: [],
      snowPine: [],
      broadleaf: [],
      birch: [],
      sakura: [],
      cypress: [],
      cactus: [],
      hoodoo: [],
      crystal: [],
      rock: [],
      shrub: [],
      cabin: [],
      arch: [],
      windmill: []
    };
    const colliders = [];

    // 1. Optional scenic vista landmark (~34% of chunks, placed safely off-road on gentle terrain)
    const landmarkRoll = hash2D(cx * 17 + 5, cz * 29 - 11, this.seedInt + 503);
    if (landmarkRoll < 0.34) {
      const lx = startX + (0.22 + hash2D(cx + 31, cz - 19, this.seedInt + 601) * 0.56) * CHUNK_SIZE;
      const lz = startZ + (0.22 + hash2D(cx - 43, cz + 23, this.seedInt + 613) * 0.56) * CHUNK_SIZE;
      const lRoad = this.road.getNearestRoadInfo(lx, lz);

      if (lRoad.dist > ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 14.0 && lRoad.dist < 95.0) {
        const ly = this.road.getTerrainHeight(lx, lz);
        const hX = Math.abs(this.road.getTerrainHeight(lx + 3, lz) - this.road.getTerrainHeight(lx - 3));
        const hZ = Math.abs(this.road.getTerrainHeight(lx, lz + 3) - this.road.getTerrainHeight(lx, lz - 3));

        if (ly < 40 && Math.max(hX, hZ) < 1.9) {
          const b = sampleBiome(this.worldNoise, lx, lz);
          const rot = hash2D(cx * 7, cz * 11, this.seedInt + 701) * Math.PI * 2;
          if (b.dominantId === 'canyon' || b.dominantId === 'sakura') {
            const tr = b.dominantId === 'sakura' ? 0.85 : 1.04;
            const tg = b.dominantId === 'sakura' ? 0.82 : 0.96;
            const tb = b.dominantId === 'sakura' ? 0.92 : 0.90;
            lists.arch.push({ x: lx, y: ly - 0.25, z: lz, scale: 1.05, rot, tr, tg, tb });
            colliders.push({ x: lx - Math.cos(rot) * 3.1, y: ly, z: lz + Math.sin(rot) * 3.1, r: 1.65 });
            colliders.push({ x: lx + Math.cos(rot) * 3.1, y: ly, z: lz - Math.sin(rot) * 3.1, r: 1.65 });
          } else if (b.dominantId === 'lavender') {
            lists.windmill.push({ x: lx, y: ly - 0.2, z: lz, scale: 1.0, rot, tr: 1, tg: 1, tb: 1 });
            colliders.push({ x: lx, y: ly, z: lz, r: 2.15 });
          } else {
            const snowTint = b.dominantId === 'arctic' ? 1.15 : 1.0;
            lists.cabin.push({ x: lx, y: ly - 0.18, z: lz, scale: 0.95, rot, tr: snowTint, tg: snowTint, tb: snowTint });
            colliders.push({ x: lx, y: ly, z: lz, r: 2.65 });
          }
        }
      }
    }

    // 2. Biome-blended vegetation & geological formations
    const cellGrid = 6; // 6x6 candidates per 120m chunk
    const subStep = CHUNK_SIZE / cellGrid;
    const minClearDist = ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 4.2;

    for (let gx = 0; gx < cellGrid; gx++) {
      for (let gz = 0; gz < cellGrid; gz++) {
        const ix = cx * cellGrid + gx;
        const iz = cz * cellGrid + gz;

        const jx = hash2D(ix + 101, iz - 37, this.seedInt);
        const jz = hash2D(ix - 59, iz + 211, this.seedInt);
        const wx = startX + (gx + 0.15 + jx * 0.7) * subStep;
        const wz = startZ + (gz + 0.15 + jz * 0.7) * subStep;

        const biomeSample = sampleBiome(this.worldNoise, wx, wz);
        const dom = biomeSample.dominant;
        const densityRoll = hash2D(ix, iz, this.seedInt);
        if (densityRoll > dom.propDensity) continue;

        const info = this.road.getNearestRoadInfo(wx, wz);
        if (info.dist < minClearDist) continue;

        // Keep props clear of any placed landmark in this chunk
        let nearLandmark = false;
        for (let c = 0; c < colliders.length; c++) {
          if (colliders[c].r >= 1.6 && Math.hypot(wx - colliders[c].x, wz - colliders[c].z) < 7.5) {
            nearLandmark = true;
            break;
          }
        }
        if (nearLandmark) continue;

        const wy = this.road.getTerrainHeight(wx, wz);
        if (wy > 52) continue;

        const typeRnd = hash2D(ix * 3, iz * 7, this.seedInt + 99);
        const scale = 0.75 + hash2D(ix + 7, iz + 13, this.seedInt + 42) * 0.75;
        const rot = hash2D(ix - 19, iz + 5, this.seedInt + 77) * Math.PI * 2;
        const tintRnd = hash2D(ix * 11 + 3, iz * 13 - 5, this.seedInt + 173);

        // Weighted prop selection blended across active biomes at (wx, wz)
        const bw = biomeSample.weights;
        const pPine =
          bw.alpine * 0.42 + bw.autumn * 0.12 + bw.sakura * 0.08 + bw.arctic * 0.06;
        const pSnowPine =
          bw.arctic * 0.46 + (wy > 31 ? bw.alpine * 0.28 : bw.alpine * 0.02);
        const pBroadleaf =
          bw.alpine * 0.22 + bw.autumn * 0.34 + bw.sakura * 0.14 + bw.lavender * 0.20;
        const pBirch = bw.autumn * 0.32 + bw.alpine * 0.06;
        const pSakura = bw.sakura * 0.46;
        const pCypress = bw.lavender * 0.42;
        const pCactus = bw.canyon * 0.36;
        const pHoodoo = bw.canyon * 0.22;
        const pCrystal = bw.arctic * 0.20;
        const pShrub =
          bw.alpine * 0.13 + bw.autumn * 0.13 + bw.canyon * 0.18 + bw.sakura * 0.18 + bw.lavender * 0.26 + bw.arctic * 0.08;

        const totalP =
          pPine + pSnowPine + pBroadleaf + pBirch + pSakura + pCypress + pCactus + pHoodoo + pCrystal + pShrub + 0.14; // +0.14 rock

        let cursor = typeRnd * totalP;

        if ((cursor -= pShrub) < 0) {
          const sScale = 0.72 + tintRnd * 0.65;
          let tr = 0.92;
          let tg = 0.95;
          let tb = 0.90;
          if (dom.id === 'lavender') {
            tr = 0.95;
            tg = 0.72;
            tb = 1.25;
          } else if (dom.id === 'canyon') {
            tr = 1.18;
            tg = 0.95;
            tb = 0.68;
          } else if (dom.id === 'sakura') {
            tr = 1.12;
            tg = 0.94;
            tb = 1.06;
          } else if (dom.id === 'arctic') {
            tr = 1.18;
            tg = 1.22;
            tb = 1.32;
          }
          lists.shrub.push({ x: wx, y: wy - 0.08, z: wz, scale: sScale, rot, tr, tg, tb });
        } else if ((cursor -= pSnowPine) < 0) {
          const tr = 0.94 + tintRnd * 0.12;
          const tg = 0.97 + tintRnd * 0.08;
          const tb = 1.02 + tintRnd * 0.08;
          lists.snowPine.push({ x: wx, y: wy - 0.15, z: wz, scale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.56 * scale });
        } else if ((cursor -= pPine) < 0) {
          const tr = 0.84 + tintRnd * 0.24;
          const tg = 0.90 + (1 - tintRnd) * 0.20;
          const tb = 0.82 + tintRnd * 0.20;
          lists.pine.push({ x: wx, y: wy - 0.15, z: wz, scale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else if ((cursor -= pSakura) < 0) {
          const tr = 0.96 + tintRnd * 0.14;
          const tg = 0.90 + (1 - tintRnd) * 0.16;
          const tb = 0.96 + tintRnd * 0.12;
          lists.sakura.push({ x: wx, y: wy - 0.15, z: wz, scale: scale * 1.06, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.58 * scale });
        } else if ((cursor -= pBirch) < 0) {
          // Crisp birch with golden-amber or copper foliage variation
          const tr = 0.98 + tintRnd * 0.18;
          const tg = 0.86 + (1 - tintRnd) * 0.22;
          const tb = 0.80 + (1 - tintRnd) * 0.18;
          lists.birch.push({ x: wx, y: wy - 0.14, z: wz, scale: scale * 1.05, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.45 * scale });
        } else if ((cursor -= pCypress) < 0) {
          const cScale = 0.82 + tintRnd * 0.55;
          const tr = 0.88 + tintRnd * 0.2;
          const tg = 0.92 + (1 - tintRnd) * 0.16;
          const tb = 0.86 + tintRnd * 0.15;
          lists.cypress.push({ x: wx, y: wy - 0.15, z: wz, scale: cScale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.46 * cScale });
        } else if ((cursor -= pCactus) < 0) {
          const cScale = 0.78 + tintRnd * 0.62;
          const tr = 0.90 + tintRnd * 0.22;
          const tg = 0.94 + (1 - tintRnd) * 0.18;
          const tb = 0.85 + tintRnd * 0.15;
          lists.cactus.push({ x: wx, y: wy - 0.12, z: wz, scale: cScale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.45 * cScale });
        } else if ((cursor -= pHoodoo) < 0) {
          const hScale = 0.85 + tintRnd * 0.95;
          const shade = 0.88 + tintRnd * 0.26;
          lists.hoodoo.push({ x: wx, y: wy - 0.28, z: wz, scale: hScale, rot, tr: shade * 1.05, tg: shade * 0.96, tb: shade * 0.90 });
          colliders.push({ x: wx, y: wy, z: wz, r: 1.25 * hScale });
        } else if ((cursor -= pCrystal) < 0) {
          const crScale = 0.85 + tintRnd * 0.85;
          const tr = 0.88 + tintRnd * 0.22;
          const tg = 0.96 + (1 - tintRnd) * 0.12;
          const tb = 1.05;
          lists.crystal.push({ x: wx, y: wy - 0.12, z: wz, scale: crScale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.72 * crScale });
        } else if ((cursor -= pBroadleaf) < 0 && wy < 32) {
          let tr = 0.9;
          let tg = 0.98;
          let tb = 0.88;
          if (dom.id === 'autumn') {
            if (tintRnd > 0.62) {
              // Crimson-copper maple
              tr = 1.48;
              tg = 0.72;
              tb = 0.48;
            } else {
              // Bright autumn gold
              tr = 1.38;
              tg = 1.02;
              tb = 0.52;
            }
          } else if (dom.id === 'lavender') {
            // Silvery Mediterranean olive crown
            tr = 1.02;
            tg = 1.06;
            tb = 0.96;
          } else if (tintRnd > 0.80) {
            tr = 1.22;
            tg = 0.96;
            tb = 0.66;
          }
          lists.broadleaf.push({ x: wx, y: wy - 0.15, z: wz, scale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else {
          const rockScale = scale * 0.92;
          const shade = 0.85 + tintRnd * 0.3;
          let tr = shade;
          let tg = shade;
          let tb = shade * 1.02;
          if (dom.id === 'canyon') {
            tr = shade * 1.28;
            tg = shade * 0.82;
            tb = shade * 0.62;
          } else if (dom.id === 'lavender') {
            tr = shade * 1.15;
            tg = shade * 1.12;
            tb = shade * 0.98;
          } else if (dom.id === 'arctic') {
            tr = shade * 0.95;
            tg = shade * 1.04;
            tb = shade * 1.18;
          }
          lists.rock.push({ x: wx, y: wy - 0.1, z: wz, scale: rockScale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.95 * rockScale });
        }
      }
    }

    this.chunkColliders.set(key, colliders);

    this._addInstances(group, this.pineGeo, this.propMat, lists.pine, true);
    this._addInstances(group, this.snowPineGeo, this.propMat, lists.snowPine, true);
    this._addInstances(group, this.broadleafGeo, this.propMat, lists.broadleaf, true);
    this._addInstances(group, this.birchGeo, this.propMat, lists.birch, true);
    this._addInstances(group, this.sakuraGeo, this.propMat, lists.sakura, true);
    this._addInstances(group, this.cypressGeo, this.propMat, lists.cypress, true);
    this._addInstances(group, this.cactusGeo, this.propMat, lists.cactus, true);
    this._addInstances(group, this.hoodooGeo, this.propMat, lists.hoodoo, true);
    this._addInstances(group, this.crystalGeo, this.crystalMat, lists.crystal, true);
    this._addInstances(group, this.shrubGeo, this.propMat, lists.shrub, false);
    this._addInstances(group, this.rockGeo, this.propMat, lists.rock, false);

    this._addInstances(group, this.cabinGeo, this.propMat, lists.cabin, true);
    this._addInstances(group, this.archGeo, this.propMat, lists.arch, true);
    this._addInstances(group, this.windmillGeo, this.propMat, lists.windmill, true);
  }

  _addInstances(group, geometry, material, list, castShadow) {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(geometry, material, list.length);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;

    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      this._dummy.position.set(p.x, p.y, p.z);
      this._dummy.rotation.set(0, p.rot, 0);
      this._dummy.scale.setScalar(p.scale);
      this._dummy.updateMatrix();
      inst.setMatrixAt(i, this._dummy.matrix);
      this._colorTmp.setRGB(p.tr ?? 1, p.tg ?? 1, p.tb ?? 1);
      inst.setColorAt(i, this._colorTmp);
    }
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    group.add(inst);
  }

  dispose() {
    for (const group of this.chunks.values()) {
      this._disposeChunkGroup(group);
    }
    this.chunks.clear();
    this.chunkColliders.clear();
    for (const geo of this._sharedGeos) {
      geo?.dispose();
    }
    this._sharedGeos.clear();
    this.terrainMat?.dispose();
    this.propMat?.dispose();
    this.crystalMat?.dispose();
  }
}
