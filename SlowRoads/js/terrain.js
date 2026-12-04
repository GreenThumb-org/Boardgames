import * as THREE from 'three';
import { hash2D } from './alea.js';
import { ROAD_WIDTH, SHOULDER_WIDTH } from './road.js';

export const CHUNK_SIZE = 120;
const CHUNK_SEGMENTS = 20; // 6m per vertex
const VIEW_CHUNKS = 5;     // 5x120 = 600m radius

// Simple merged low-poly geometry helper (no external BufferGeometryUtils needed)
function mergeSimpleGeos(geos) {
  let totalVerts = 0;
  let totalIdx = 0;
  for (const g of geos) {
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

    this.pineGeo = createPineGeometry();
    this.broadleafGeo = createBroadleafGeometry();
    this.rockGeo = createRockGeometry();
    this.shrubGeo = createShrubGeometry();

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
      if (
        obj.geometry &&
        obj.geometry !== this.pineGeo &&
        obj.geometry !== this.broadleafGeo &&
        obj.geometry !== this.rockGeo &&
        obj.geometry !== this.shrubGeo
      ) {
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

    const heights = new Float32Array(vertCount);
    const roadDists = new Float32Array(vertCount);

    for (let iz = 0; iz <= segs; iz++) {
      for (let ix = 0; ix <= segs; ix++) {
        const wx = startX + ix * step;
        const wz = startZ + iz * step;
        const idx = iz * (segs + 1) + ix;
        const info = this.road.getNearestRoadInfo(wx, wz);
        const h = this.road.getTerrainHeight(wx, wz);
        heights[idx] = h;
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
    for (let i = 0; i < vertCount; i++) {
      const wx = positions[i * 3];
      const wy = positions[i * 3 + 1];
      const wz = positions[i * 3 + 2];
      const ny = normAttr.getY(i); // slope indicator (1 = flat, < 0.78 = steep)
      const moisture = this.worldNoise.getMoisture(wx, wz);
      const micro = this.worldNoise.detailNoise.noise2D(wx * 0.045 + 19.1, wz * 0.045 - 7.3) * 0.032;
      const rDist = roadDists[i];

      let r, g, b;
      if (rDist < ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 1.5) {
        // Sandy/gravel shoulder transition
        r = 0.42 + micro * 0.5;
        g = 0.40 + micro * 0.45;
        b = 0.31 + micro * 0.35;
      } else if (ny < 0.78) {
        // Steep rocky cliff
        r = 0.44 + micro * 0.75;
        g = 0.43 + micro * 0.7;
        b = 0.41 + micro * 0.65;
      } else if (wy > 34) {
        // High alpine rock/snow tint
        const snow = Math.min(1, (wy - 34) / 14);
        r = 0.45 + snow * 0.43 + micro * 0.55;
        g = 0.46 + snow * 0.44 + micro * 0.55;
        b = 0.45 + snow * 0.47 + micro * 0.55;
      } else {
        // Lush grass / meadow with moisture + subtle organic micro-variation
        r = 0.24 + (1 - moisture) * 0.16 + micro * 0.9;
        g = 0.45 + moisture * 0.12 - wy * 0.002 + micro * 1.1;
        b = 0.19 + moisture * 0.04 + micro * 0.5;
      }

      colors[i * 3] = Math.max(0, Math.min(1, r));
      colors[i * 3 + 1] = Math.max(0, Math.min(1, g));
      colors[i * 3 + 2] = Math.max(0, Math.min(1, b));
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    group.add(mesh);

    // Populate instanced trees, shrubs & rocks deterministically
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
    const pines = [];
    const broadleafs = [];
    const rocks = [];
    const shrubs = [];
    const colliders = [];

    const cellGrid = 6; // 6x6 candidates per 120m chunk (every ~20m)
    const subStep = CHUNK_SIZE / cellGrid;
    const minClearDist = ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 4.0;

    for (let gx = 0; gx < cellGrid; gx++) {
      for (let gz = 0; gz < cellGrid; gz++) {
        const ix = cx * cellGrid + gx;
        const iz = cz * cellGrid + gz;
        const rnd = hash2D(ix, iz, this.seedInt);
        if (rnd < 0.36) continue;

        const jx = hash2D(ix + 101, iz - 37, this.seedInt);
        const jz = hash2D(ix - 59, iz + 211, this.seedInt);
        const wx = startX + (gx + 0.15 + jx * 0.7) * subStep;
        const wz = startZ + (gz + 0.15 + jz * 0.7) * subStep;

        const info = this.road.getNearestRoadInfo(wx, wz);
        if (info.dist < minClearDist) continue;

        const wy = this.road.getTerrainHeight(wx, wz);
        if (wy > 48) continue; // above treeline

        const typeRnd = hash2D(ix * 3, iz * 7, this.seedInt + 99);
        const scale = 0.75 + hash2D(ix + 7, iz + 13, this.seedInt + 42) * 0.75;
        const rot = hash2D(ix - 19, iz + 5, this.seedInt + 77) * Math.PI * 2;
        const tintRnd = hash2D(ix * 11 + 3, iz * 13 - 5, this.seedInt + 173);

        if (rnd < 0.46) {
          // Low-poly meadow shrub/wildflower tuft (non-colliding ground cover)
          if (wy < 30) {
            const sScale = 0.7 + tintRnd * 0.65;
            const tr = 0.88 + tintRnd * 0.24;
            const tg = 0.90 + (1 - tintRnd) * 0.18;
            const tb = 0.85 + hash2D(ix + 23, iz + 31, this.seedInt) * 0.2;
            shrubs.push({ x: wx, y: wy - 0.08, z: wz, scale: sScale, rot, tr, tg, tb });
          }
          continue;
        }

        if (typeRnd < 0.54) {
          // Pine tint: cool spruce to olive green
          const tr = 0.84 + tintRnd * 0.26;
          const tg = 0.90 + (1 - tintRnd) * 0.20;
          const tb = 0.82 + tintRnd * 0.22;
          pines.push({ x: wx, y: wy - 0.15, z: wz, scale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else if (typeRnd < 0.84 && wy < 28) {
          // Broadleaf tint: lush summer green -> warm olive -> autumn gold
          let tr, tg, tb;
          if (tintRnd > 0.78) {
            // Autumn gold accent
            tr = 1.28;
            tg = 0.96;
            tb = 0.62;
          } else if (tintRnd > 0.45) {
            // Warm olive
            tr = 1.06;
            tg = 0.98;
            tb = 0.78;
          } else {
            // Deep forest green
            tr = 0.86 + tintRnd * 0.2;
            tg = 0.95 + tintRnd * 0.15;
            tb = 0.88;
          }
          broadleafs.push({ x: wx, y: wy - 0.15, z: wz, scale, rot, tr, tg, tb });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else {
          const rockScale = scale * 0.9;
          const shade = 0.85 + tintRnd * 0.3;
          rocks.push({ x: wx, y: wy - 0.1, z: wz, scale: rockScale, rot, tr: shade, tg: shade, tb: shade * 1.02 });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.95 * rockScale });
        }
      }
    }

    this.chunkColliders.set(key, colliders);
    this._addInstances(group, this.pineGeo, pines, true);
    this._addInstances(group, this.broadleafGeo, broadleafs, true);
    this._addInstances(group, this.shrubGeo, shrubs, false);
    this._addInstances(group, this.rockGeo, rocks, false);
  }

  _addInstances(group, geometry, list, castShadow) {
    if (list.length === 0) return;
    const inst = new THREE.InstancedMesh(geometry, this.propMat, list.length);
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
    this.pineGeo?.dispose();
    this.broadleafGeo?.dispose();
    this.rockGeo?.dispose();
    this.shrubGeo?.dispose();
    this.terrainMat?.dispose();
    this.propMat?.dispose();
  }
}
