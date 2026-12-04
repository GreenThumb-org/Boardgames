import * as THREE from 'three';
import { hash2D } from './alea.js';
import { ROAD_WIDTH, SHOULDER_WIDTH } from './road.js';

export const CHUNK_SIZE = 120;
const CHUNK_SEGMENTS = 20; // 6m per vertex
const VIEW_CHUNKS = 4;     // 4x120 = 480m radius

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
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 5);
  trunk.translate(0, 1.1, 0);
  colorizeGeo(trunk, 0x5c3d28);

  const c1 = new THREE.ConeGeometry(1.55, 3.2, 6);
  c1.translate(0, 3.2, 0);
  colorizeGeo(c1, 0x2d5a34);

  const c2 = new THREE.ConeGeometry(1.15, 2.8, 6);
  c2.translate(0, 4.9, 0);
  colorizeGeo(c2, 0x35693d);

  return mergeSimpleGeos([trunk, c1, c2]);
}

function createBroadleafGeometry() {
  const trunk = new THREE.CylinderGeometry(0.16, 0.26, 2.0, 5);
  trunk.translate(0, 1.0, 0);
  colorizeGeo(trunk, 0x63452d);

  const crown = new THREE.DodecahedronGeometry(1.45, 0);
  crown.scale(1.0, 0.9, 1.0);
  crown.translate(0, 3.0, 0);
  colorizeGeo(crown, 0x4b7d3a);

  return mergeSimpleGeos([trunk, crown]);
}

function createRockGeometry() {
  const rock = new THREE.DodecahedronGeometry(0.95, 0);
  rock.scale(1.2, 0.72, 1.0);
  rock.translate(0, 0.35, 0);
  colorizeGeo(rock, 0x767a7e);
  return rock;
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
        this.scene.remove(group);
        group.traverse((obj) => {
          if (obj.geometry && obj.geometry !== this.pineGeo && obj.geometry !== this.broadleafGeo && obj.geometry !== this.rockGeo) {
            obj.geometry.dispose();
          }
        });
        this.chunks.delete(key);
        this.chunkColliders.delete(key);
      }
    }

    // Build closest chunks first, capped at 2 per frame for silky smooth FPS
    toBuild.sort((a, b) => a.distSq - b.distSq);
    const maxPerFrame = this.chunks.size < 12 ? 8 : 2;
    for (let i = 0; i < Math.min(maxPerFrame, toBuild.length); i++) {
      const { cx, cz, key } = toBuild[i];
      this._buildChunk(cx, cz, key);
    }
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
      const rDist = roadDists[i];

      let r, g, b;
      if (rDist < ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 1.5) {
        // Sandy/gravel shoulder transition
        r = 0.42; g = 0.40; b = 0.31;
      } else if (ny < 0.78) {
        // Steep rocky cliff
        r = 0.44; g = 0.43; b = 0.41;
      } else if (wy > 34) {
        // High alpine rock/snow tint
        const snow = Math.min(1, (wy - 34) / 14);
        r = 0.45 + snow * 0.43;
        g = 0.46 + snow * 0.44;
        b = 0.45 + snow * 0.47;
      } else {
        // Lush grass / meadow with moisture variation
        r = 0.24 + (1 - moisture) * 0.16;
        g = 0.45 + moisture * 0.12 - wy * 0.002;
        b = 0.19 + moisture * 0.04;
      }

      colors[i * 3] = Math.max(0, Math.min(1, r));
      colors[i * 3 + 1] = Math.max(0, Math.min(1, g));
      colors[i * 3 + 2] = Math.max(0, Math.min(1, b));
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geo, this.terrainMat);
    mesh.receiveShadow = true;
    group.add(mesh);

    // Populate instanced trees & rocks deterministically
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
    const colliders = [];

    const cellGrid = 6; // 6x6 candidates per 120m chunk (every ~20m)
    const subStep = CHUNK_SIZE / cellGrid;
    const minClearDist = ROAD_WIDTH * 0.5 + SHOULDER_WIDTH + 4.0;

    for (let gx = 0; gx < cellGrid; gx++) {
      for (let gz = 0; gz < cellGrid; gz++) {
        const ix = cx * cellGrid + gx;
        const iz = cz * cellGrid + gz;
        const rnd = hash2D(ix, iz, this.seedInt);
        if (rnd < 0.46) continue; // ~54% occupancy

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

        if (typeRnd < 0.55) {
          pines.push({ x: wx, y: wy - 0.15, z: wz, scale, rot });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else if (typeRnd < 0.85 && wy < 28) {
          broadleafs.push({ x: wx, y: wy - 0.15, z: wz, scale, rot });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.55 * scale });
        } else {
          const rockScale = scale * 0.9;
          rocks.push({ x: wx, y: wy - 0.1, z: wz, scale: rockScale, rot });
          colliders.push({ x: wx, y: wy, z: wz, r: 0.95 * rockScale });
        }
      }
    }

    this.chunkColliders.set(key, colliders);
    this._addInstances(group, this.pineGeo, pines, true);
    this._addInstances(group, this.broadleafGeo, broadleafs, true);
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
    }
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  }
}
