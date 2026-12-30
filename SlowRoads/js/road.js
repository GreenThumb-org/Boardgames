import * as THREE from 'three';
import { createAlea } from './alea.js';
import { SimplexNoise } from './noise.js';
import { sampleBiome } from './biomes.js';

export const ROAD_WIDTH = 9.0;         // Asphalt width (2 lanes)
export const SHOULDER_WIDTH = 3.5;     // Smooth gravel/grass shoulder
export const BLEND_RADIUS = 24.0;      // Terrain blend radius from road center

export class WorldNoise {
  constructor(seed = 'slowroads') {
    this.seed = String(seed);
    const rng = createAlea(this.seed);
    this.elevNoise = new SimplexNoise(rng);
    this.detailNoise = new SimplexNoise(rng);
    this.roadCurveNoise = new SimplexNoise(rng);
    this.moistureNoise = new SimplexNoise(rng);
  }

  getBaseHeight(x, z) {
    // Large rolling hills + dramatic ridges + natural ramp swells + biome landform character
    const macro = this.elevNoise.fbm2D(x * 0.0013, z * 0.0013, 4, 2.08, 0.52) * 52.0;
    const ridgeRaw = this.elevNoise.ridged2D(x * 0.00062 + 17.3, z * 0.00062 - 9.1, 3, 2.05, 0.54) - 0.32;
    const ridge = ridgeRaw * 78.0;
    const mediumHills = this.detailNoise.fbm2D(x * 0.0042, z * 0.0042, 3, 2.1, 0.5) * 9.5;
    const detail = this.detailNoise.fbm2D(x * 0.014, z * 0.014, 2, 2.0, 0.5) * 2.4;

    // Natural off-road ramp/berm swells
    const swellWave = this.detailNoise.noise2D(x * 0.011 - 12.4, z * 0.011 + 8.7);
    const rampBoost = Math.pow(Math.max(0, swellWave), 2.0) * 6.5;

    const mountainMask = Math.max(0, Math.min(1, (this.elevNoise.noise2D(x * 0.0004 - 5.2, z * 0.0004 + 3.7) + 0.4) * 1.15));
    let h = macro + ridge * mountainMask + mediumHills + rampBoost + detail;

    // Subtle canyon mesa terracing in arid zones so red-rock cliffs form iconic flat-topped plateaus
    const biome = sampleBiome(this, x, z);
    const canyonW = biome.weights.canyon || 0;
    if (canyonW > 0.08 && h > 8) {
      const stepSize = 11.5;
      const terraced = Math.floor(h / stepSize) * stepSize + smoothstep(0.18, 0.82, (h % stepSize) / stepSize) * stepSize;
      h = h * (1 - canyonW * 0.65) + terraced * (canyonW * 0.65);
    }

    return h;
  }

  getMoisture(x, z) {
    return this.moistureNoise.fbm2D(x * 0.0015 + 41.2, z * 0.0015 - 23.8, 3, 2.0, 0.5) * 0.5 + 0.5;
  }

  getBiome(x, z) {
    return sampleBiome(this, x, z);
  }
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

// Catmull-Rom 1D interpolation
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// Smooth cubic Hermite height interpolation between adjacent road samples
function hermiteHeight(y0, m0, y1, m1, t, segLen) {
  const t2 = t * t;
  const t3 = t2 * t;
  const h00 = 2 * t3 - 3 * t2 + 1;
  const h10 = t3 - 2 * t2 + t;
  const h01 = -2 * t3 + 3 * t2;
  const h11 = t3 - t2;
  return h00 * y0 + h10 * (m0 * segLen) + h01 * y1 + h11 * (m1 * segLen);
}

function createAsphaltTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // High-value neutral base so vertexColors preserve intended asphalt/shoulder darkness
  ctx.fillStyle = '#efefef';
  ctx.fillRect(0, 0, size, size);

  const img = ctx.getImageData(0, 0, size, size);
  const data = img.data;
  const rng = createAlea('asphalt-grain-v1');
  for (let i = 0; i < data.length; i += 4) {
    const n = rng();
    const grain = n < 0.14 ? 202 : (n > 0.88 ? 255 : 226 + Math.floor((n - 0.5) * 32));
    data[i] = grain;
    data[i + 1] = grain;
    data[i + 2] = Math.min(255, grain + 3);
    data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  // Subtle longitudinal tire-wear / aggregate streaks
  ctx.fillStyle = 'rgba(180, 184, 190, 0.08)';
  for (let x = 8; x < size; x += 24) {
    ctx.fillRect(x, 0, 6, size);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export class RoadSystem {
  constructor(worldNoise, scene) {
    this.worldNoise = worldNoise;
    this.scene = scene;

    // Control points spaced ~65m apart
    this.cpSpacing = 65;
    this.samplesPerCp = 10; // ~6.5m per sample -> very smooth curves
    this.controlPoints = [];
    this.samples = [];
    this.totalDistance = 0;

    // Spatial hash grid for fast O(1) nearest-road lookup
    this.cellSize = 36;
    this.grid = new Map();

    // Road mesh chunks
    this.segmentsPerChunk = 30;
    this.builtChunks = new Map();

    // Shared materials & textures
    this.asphaltTex = createAsphaltTexture();
    this.asphaltMat = new THREE.MeshStandardMaterial({
      map: this.asphaltTex,
      roughness: 0.92,
      metalness: 0.04,
      vertexColors: true
    });
    this.markingMat = new THREE.MeshBasicMaterial({
      color: 0xf4f1e6,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });
    this.edgeLineMat = new THREE.MeshBasicMaterial({
      color: 0xe7c66b,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2
    });

    // Shared roadside reflector post & curve guardrail assets
    this.reflectorPostGeo = new THREE.BoxGeometry(0.11, 0.92, 0.07);
    this.reflectorPostGeo.translate(0, 0.46, 0);
    this.reflectorPostMat = new THREE.MeshLambertMaterial({ color: 0xe2e8f0 });

    this.reflectorCapGeo = new THREE.BoxGeometry(0.125, 0.18, 0.085);
    this.reflectorCapGeo.translate(0, 0.78, 0);
    this.reflectorCapMat = new THREE.MeshBasicMaterial({ color: 0xfde047 });

    this.guardRailBeamGeo = new THREE.BoxGeometry(0.12, 0.24, 6.8);
    this.guardRailBeamGeo.translate(0, 0.62, 0);
    this.guardRailMat = new THREE.MeshStandardMaterial({
      color: 0xcbd5e1,
      roughness: 0.48,
      metalness: 0.55
    });

    this._dummy = new THREE.Object3D();

    // Heading state for procedural road generation (starts heading -Z)
    this._heading = -Math.PI / 2; // -Z in (cos, sin) -> (0, -1)
    this._curX = 0;
    this._curZ = 0;
    this._curY = this.worldNoise.getBaseHeight(0, 0);
    this._cpIndex = 0;

    // Initialize first control points so spline has history
    this._initRoad();
  }

  _initRoad() {
    // Add 2 points behind origin for Catmull-Rom tangent continuity
    for (let i = -2; i <= 0; i++) {
      const z = -i * this.cpSpacing;
      const y = this.worldNoise.getBaseHeight(0, z);
      this.controlPoints.push({ x: 0, y, z, bank: 0 });
    }
    this._curX = 0;
    this._curZ = 0;
    this._curY = this.controlPoints[2].y;
    this._cpIndex = 1;

    // Generate initial 1600m of road
    this.ensureGeneratedAhead(1600);
  }

  _addNextControlPoint() {
    const idx = this._cpIndex++;
    // Smooth meandering turn using 1D noise along road index
    const turnNoise = this.worldNoise.roadCurveNoise.fbm2D(idx * 0.085, 11.7, 3, 2.0, 0.55);
    const sharpTurn = this.worldNoise.roadCurveNoise.noise2D(idx * 0.025 + 50, 3.1);

    // Keep overall heading generally within +/- 75 deg of -Z so road never loops back
    const baseHeading = -Math.PI / 2;
    const targetHeading = baseHeading + turnNoise * 1.15 + sharpTurn * 0.55;
    // Smoothly steer heading toward target
    const diff = targetHeading - this._heading;
    const maxTurn = 0.23; // radians per 65m
    const deltaHeading = Math.max(-maxTurn, Math.min(maxTurn, diff * 0.52));
    this._heading += deltaHeading;

    const nx = this._curX + Math.cos(this._heading) * this.cpSpacing;
    const nz = this._curZ + Math.sin(this._heading) * this.cpSpacing;

    // Sample terrain height and add natural road crests/dips
    const rawY = this.worldNoise.getBaseHeight(nx, nz);
    const crestMask = Math.max(0, this.worldNoise.roadCurveNoise.noise2D(idx * 0.14, 71.3));
    const crestWave = Math.sin(idx * 0.65) * crestMask * 4.0;
    const maxClimb = this.cpSpacing * 0.155; // smooth scenic grade
    const dy = Math.max(-maxClimb, Math.min(maxClimb, (rawY + crestWave) - this._curY));
    const ny = this._curY + dy * 0.85;

    // Gentle banking into curves
    const bank = Math.max(-0.085, Math.min(0.085, -deltaHeading * 0.32));

    this._curX = nx;
    this._curZ = nz;
    this._curY = ny;

    this.controlPoints.push({ x: nx, y: ny, z: nz, bank });

    // Once we have at least 4 control points, sample the segment between cp[n-3] and cp[n-2]
    const n = this.controlPoints.length;
    if (n >= 4) {
      this._sampleSegment(n - 3);
    }
  }

  _sampleSegment(cpIdx) {
    const p0 = this.controlPoints[cpIdx - 1];
    const p1 = this.controlPoints[cpIdx];
    const p2 = this.controlPoints[cpIdx + 1];
    const p3 = this.controlPoints[cpIdx + 2];

    const steps = this.samplesPerCp;
    for (let i = 0; i < steps; i++) {
      const t = i / steps;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const y = catmullRom(p0.y, p1.y, p2.y, p3.y, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      const bank = catmullRom(p0.bank, p1.bank, p2.bank, p3.bank, t);

      let s = this.totalDistance;
      if (this.samples.length > 0) {
        const prev = this.samples[this.samples.length - 1];
        const dx = x - prev.x;
        const dy = y - prev.y;
        const dz = z - prev.z;
        const segLen = Math.sqrt(dx * dx + dy * dy + dz * dz);
        s += segLen;
        this.totalDistance = s;

        // Compute tangent, right vector, and vertical slope for previous sample
        const lenXZ = Math.hypot(dx, dz) || 1;
        prev.tx = dx / lenXZ;
        prev.tz = dz / lenXZ;
        prev.rx = -prev.tz; // right = cross(forward, up)
        prev.rz = prev.tx;
        prev.slope = dy / Math.max(0.001, segLen);

        // Smooth central-difference vertical tangent on the sample before prev
        if (this.samples.length >= 2) {
          const prev2 = this.samples[this.samples.length - 2];
          prev.ty = 0.5 * (prev2.slope + prev.slope);
        } else {
          prev.ty = prev.slope;
        }
      }

      const sample = {
        index: this.samples.length,
        s,
        x,
        y,
        z,
        bank,
        tx: 0,
        tz: -1,
        ty: 0,
        slope: 0,
        rx: 1,
        rz: 0
      };
      this.samples.push(sample);
      this._insertIntoGrid(sample);
    }
  }

  _insertIntoGrid(sample) {
    const cx = Math.floor(sample.x / this.cellSize);
    const cz = Math.floor(sample.z / this.cellSize);
    const key = `${cx},${cz}`;
    let list = this.grid.get(key);
    if (!list) {
      list = [];
      this.grid.set(key, list);
    }
    list.push(sample);
  }

  ensureGeneratedAhead(targetDistance) {
    while (this.totalDistance < targetDistance) {
      this._addNextControlPoint();
    }
  }

  updateChunks(carS, viewDistance = 950) {
    const focusS = Math.max(0, carS);
    this.ensureGeneratedAhead(focusS + viewDistance + 400);

    const minSample = this.getSampleAtDistance(Math.max(0, focusS - 450));
    const maxSample = this.getSampleAtDistance(focusS + viewDistance);
    const minChunk = Math.max(0, Math.floor(minSample.index / this.segmentsPerChunk));
    const maxChunk = Math.max(minChunk, Math.floor(maxSample.index / this.segmentsPerChunk));

    for (let idx = minChunk; idx <= maxChunk; idx++) {
      if (this.builtChunks.has(idx)) continue;
      const startSample = idx * this.segmentsPerChunk;
      const endSample = startSample + this.segmentsPerChunk;
      if (endSample >= this.samples.length - 2) break;
      this._buildRoadChunk(idx, startSample, endSample);
    }

    const keepFrom = minChunk - 1;
    const keepTo = maxChunk + 1;
    for (const [chunkIdx, group] of this.builtChunks.entries()) {
      if (chunkIdx < keepFrom || chunkIdx > keepTo) {
        this._disposeChunkGroup(group);
        this.builtChunks.delete(chunkIdx);
      }
    }
  }

  _disposeChunkGroup(group) {
    this.scene.remove(group);
    group.traverse((obj) => {
      if (
        obj.geometry &&
        obj.geometry !== this.reflectorPostGeo &&
        obj.geometry !== this.reflectorCapGeo &&
        obj.geometry !== this.guardRailBeamGeo
      ) {
        obj.geometry.dispose();
      }
      if (obj.isInstancedMesh && typeof obj.dispose === 'function') {
        obj.dispose();
      }
    });
  }

  _buildRoadChunk(chunkIdx, startIdx, endIdx) {
    const group = new THREE.Group();
    const count = endIdx - startIdx + 1;
    const halfW = ROAD_WIDTH * 0.5;
    const shoulderW = halfW + SHOULDER_WIDTH;

    // 4 vertices per cross-section: [leftShoulder, leftEdge, rightEdge, rightShoulder]
    const positions = new Float32Array(count * 4 * 3);
    const normals = new Float32Array(count * 4 * 3);
    const colors = new Float32Array(count * 4 * 3);
    const uvs = new Float32Array(count * 4 * 2);
    const indices = [];

    const dashPositions = [];
    const dashIndices = [];
    const edgePositions = [];
    const edgeIndices = [];
    const reflectorTransforms = [];
    const guardRailTransforms = [];

    let dashVertOffset = 0;
    let edgeVertOffset = 0;

    for (let i = 0; i < count; i++) {
      const samp = this.samples[startIdx + i];
      const rx = samp.rx;
      const rz = samp.rz;
      const bankY = Math.sin(samp.bank) * halfW;

      // Biome-tinted road shoulder color + subtle asphalt variation
      const biome = this.worldNoise.getBiome(samp.x, samp.z);
      const shade = 0.22 + (Math.sin(samp.s * 0.07) * 0.012);
      const shoulderShadeR = biome.shoulderColor[0] * 0.88;
      const shoulderShadeG = biome.shoulderColor[1] * 0.88;
      const shoulderShadeB = biome.shoulderColor[2] * 0.88;

      const pts = [
        { d: -shoulderW, dy: -0.26 - bankY, r: shoulderShadeR, g: shoulderShadeG, b: shoulderShadeB, u: -0.5 },
        { d: -halfW, dy: 0.05 - bankY, r: shade * 0.9, g: shade * 0.92, b: shade * 0.96, u: 0.0 },
        { d: halfW, dy: 0.05 + bankY, r: shade * 0.9, g: shade * 0.92, b: shade * 0.96, u: 1.5 },
        { d: shoulderW, dy: -0.26 + bankY, r: shoulderShadeR, g: shoulderShadeG, b: shoulderShadeB, u: 2.0 }
      ];

      const vCoord = samp.s * 0.16;
      for (let j = 0; j < 4; j++) {
        const vIdx = (i * 4 + j) * 3;
        positions[vIdx] = samp.x + rx * pts[j].d;
        positions[vIdx + 1] = samp.y + pts[j].dy;
        positions[vIdx + 2] = samp.z + rz * pts[j].d;

        normals[vIdx] = 0;
        normals[vIdx + 1] = 1;
        normals[vIdx + 2] = 0;

        colors[vIdx] = pts[j].r;
        colors[vIdx + 1] = pts[j].g;
        colors[vIdx + 2] = pts[j].b;

        const uvIdx = (i * 4 + j) * 2;
        uvs[uvIdx] = pts[j].u;
        uvs[uvIdx + 1] = vCoord;
      }

      if (i < count - 1) {
        const a0 = i * 4;
        const b0 = (i + 1) * 4;
        for (let quad = 0; quad < 3; quad++) {
          const v0 = a0 + quad;
          const v1 = a0 + quad + 1;
          const v2 = b0 + quad;
          const v3 = b0 + quad + 1;
          indices.push(v0, v1, v2, v1, v3, v2);
        }

        const nextSamp = this.samples[startIdx + i + 1];

        // Edge yellow/cream lines (continuous)
        const edgeOffset = halfW - 0.32;
        const lineHalfW = 0.08;
        for (const side of [-1, 1]) {
          const d0 = side * edgeOffset;
          const y0 = samp.y + 0.065 + side * bankY;
          const y1 = nextSamp.y + 0.065 + side * Math.sin(nextSamp.bank) * halfW;

          edgePositions.push(
            samp.x + rx * (d0 - lineHalfW), y0, samp.z + rz * (d0 - lineHalfW),
            samp.x + rx * (d0 + lineHalfW), y0, samp.z + rz * (d0 + lineHalfW),
            nextSamp.x + nextSamp.rx * (d0 - lineHalfW), y1, nextSamp.z + nextSamp.rz * (d0 - lineHalfW),
            nextSamp.x + nextSamp.rx * (d0 + lineHalfW), y1, nextSamp.z + nextSamp.rz * (d0 + lineHalfW)
          );
          edgeIndices.push(
            edgeVertOffset, edgeVertOffset + 1, edgeVertOffset + 2,
            edgeVertOffset + 1, edgeVertOffset + 3, edgeVertOffset + 2
          );
          edgeVertOffset += 4;
        }

        // Dashed center line (every other segment)
        if ((startIdx + i) % 2 === 0) {
          const cw = 0.1;
          const y0 = samp.y + 0.07;
          const y1 = nextSamp.y + 0.07;
          dashPositions.push(
            samp.x - rx * cw, y0, samp.z - rz * cw,
            samp.x + rx * cw, y0, samp.z + rz * cw,
            nextSamp.x - nextSamp.rx * cw, y1, nextSamp.z - nextSamp.rz * cw,
            nextSamp.x + nextSamp.rx * cw, y1, nextSamp.z + nextSamp.rz * cw
          );
          dashIndices.push(
            dashVertOffset, dashVertOffset + 1, dashVertOffset + 2,
            dashVertOffset + 1, dashVertOffset + 3, dashVertOffset + 2
          );
          dashVertOffset += 4;
        }

        // Scenic outer-curve safety guardrails on sweeping bends
        if (Math.abs(samp.bank) > 0.036) {
          // Positive bank tilts right edge up (left turn -> outer curve is right side +1)
          const outerSide = samp.bank > 0 ? 1 : -1;
          const railDist = halfW + 1.05;
          const midX = 0.5 * (samp.x + nextSamp.x) + rx * (outerSide * railDist);
          const midZ = 0.5 * (samp.z + nextSamp.z) + rz * (outerSide * railDist);
          const midY = 0.5 * (samp.y + nextSamp.y) - 0.06 + outerSide * bankY * 0.95;
          const segDx = nextSamp.x - samp.x;
          const segDz = nextSamp.z - samp.z;
          const segLenXZ = Math.hypot(segDx, segDz) || 6.5;
          const yaw = Math.atan2(-segDx, -segDz);
          const pitch = Math.atan2(nextSamp.y - samp.y, segLenXZ);
          guardRailTransforms.push({
            x: midX,
            y: midY,
            z: midZ,
            yaw,
            pitch,
            lenScale: segLenXZ / 6.5
          });
        }

        // Roadside reflector posts every ~39 m (6 segments)
        if ((startIdx + i) % 6 === 0) {
          const postYaw = Math.atan2(-samp.tx, -samp.tz);
          const postDist = halfW + 0.9;
          for (const side of [-1, 1]) {
            const px = samp.x + rx * (side * postDist);
            const pz = samp.z + rz * (side * postDist);
            const py = samp.y - 0.04 + side * bankY * 0.95;
            reflectorTransforms.push({ x: px, y: py, z: pz, yaw: postYaw });
          }
        }
      }
    }

    const roadGeo = new THREE.BufferGeometry();
    roadGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    roadGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    roadGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    roadGeo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
    roadGeo.setIndex(indices);
    roadGeo.computeVertexNormals();
    const roadMesh = new THREE.Mesh(roadGeo, this.asphaltMat);
    roadMesh.receiveShadow = true;
    group.add(roadMesh);

    if (dashPositions.length > 0) {
      const dashGeo = new THREE.BufferGeometry();
      dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashPositions, 3));
      dashGeo.setIndex(dashIndices);
      const dashMesh = new THREE.Mesh(dashGeo, this.markingMat);
      group.add(dashMesh);
    }

    if (edgePositions.length > 0) {
      const edgeGeo = new THREE.BufferGeometry();
      edgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(edgePositions, 3));
      edgeGeo.setIndex(edgeIndices);
      const edgeMesh = new THREE.Mesh(edgeGeo, this.edgeLineMat);
      group.add(edgeMesh);
    }

    if (reflectorTransforms.length > 0) {
      const postInst = new THREE.InstancedMesh(this.reflectorPostGeo, this.reflectorPostMat, reflectorTransforms.length);
      const capInst = new THREE.InstancedMesh(this.reflectorCapGeo, this.reflectorCapMat, reflectorTransforms.length);
      postInst.castShadow = true;
      postInst.receiveShadow = true;

      for (let i = 0; i < reflectorTransforms.length; i++) {
        const t = reflectorTransforms[i];
        this._dummy.position.set(t.x, t.y, t.z);
        this._dummy.rotation.set(0, t.yaw, 0);
        this._dummy.scale.set(1, 1, 1);
        this._dummy.updateMatrix();
        postInst.setMatrixAt(i, this._dummy.matrix);
        capInst.setMatrixAt(i, this._dummy.matrix);
      }
      postInst.instanceMatrix.needsUpdate = true;
      capInst.instanceMatrix.needsUpdate = true;
      group.add(postInst, capInst);
    }

    if (guardRailTransforms.length > 0) {
      const railInst = new THREE.InstancedMesh(this.guardRailBeamGeo, this.guardRailMat, guardRailTransforms.length);
      railInst.castShadow = true;
      railInst.receiveShadow = true;
      for (let i = 0; i < guardRailTransforms.length; i++) {
        const g = guardRailTransforms[i];
        this._dummy.position.set(g.x, g.y, g.z);
        this._dummy.rotation.order = 'YXZ';
        this._dummy.rotation.set(g.pitch, g.yaw, 0);
        this._dummy.scale.set(1, 1, g.lenScale);
        this._dummy.updateMatrix();
        railInst.setMatrixAt(i, this._dummy.matrix);
      }
      railInst.instanceMatrix.needsUpdate = true;
      group.add(railInst);
    }

    group.userData.endS = this.samples[endIdx].s;
    this.scene.add(group);
    this.builtChunks.set(chunkIdx, group);
  }

  getNearestRoadInfo(x, z) {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);

    let bestDistSq = Infinity;
    let bestSample = null;

    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = this.grid.get(`${cx + ox},${cz + oz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestSample = s;
          }
        }
      }
    }

    if (!bestSample) {
      return { dist: 999, sample: null, roadY: 0, s: 0, lateral: 0, tx: 0, tz: -1 };
    }

    // Refine along the segment [a, b] for exact continuous projection
    const idx = bestSample.index;
    const next = this.samples[Math.min(this.samples.length - 1, idx + 1)];
    const prev = this.samples[Math.max(0, idx - 1)];

    let a = bestSample;
    let b = next;
    const dotNext = (x - bestSample.x) * bestSample.tx + (z - bestSample.z) * bestSample.tz;
    if (dotNext < 0 && prev !== bestSample) {
      a = prev;
      b = bestSample;
    }

    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / abLenSq));

    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const segLen = Math.max(0.01, b.s - a.s);
    const py = a === b ? a.y : hermiteHeight(a.y, a.ty || 0, b.y, b.ty || 0, t, segLen);
    const ps = a.s + (b.s - a.s) * t;
    const st = smoothstep(0, 1, t);
    const pBank = a.bank + (b.bank - a.bank) * st;

    // Smoothly interpolated road tangent & right normal
    let itx = a.tx + (b.tx - a.tx) * t;
    let itz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(itx, itz) || 1;
    itx /= tLen;
    itz /= tLen;
    const irx = -itz;
    const irz = itx;

    const dx = x - px;
    const dz = z - pz;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const lateral = dx * irx + dz * irz;

    return {
      dist,
      lateral,
      roadY: py + Math.sin(pBank) * Math.max(-ROAD_WIDTH * 0.5, Math.min(ROAD_WIDTH * 0.5, lateral)),
      s: ps,
      tx: itx,
      tz: itz,
      bank: pBank,
      sample: a
    };
  }

  getTerrainHeight(x, z) {
    const base = this.worldNoise.getBaseHeight(x, z);
    const info = this.getNearestRoadInfo(x, z);
    if (!info.sample || info.dist >= BLEND_RADIUS) {
      return base;
    }

    const halfRoad = ROAD_WIDTH * 0.5;
    if (info.dist <= halfRoad) {
      return info.roadY - 0.06;
    }

    const blend = smoothstep(halfRoad, BLEND_RADIUS, info.dist);
    return info.roadY * (1 - blend) + base * blend - (1 - blend) * 0.08;
  }

  /**
   * Returns a smoothly interpolated sample at exact arc-length distance targetS.
   * Never ceilings ahead to the next 6.5m discrete sample (eliminating reset-spam forward teleporting).
   */
  getSampleAtDistance(targetS) {
    if (this.samples.length === 0) {
      return { index: 0, s: 0, x: 0, y: 0, z: 0, bank: 0, tx: 0, tz: -1, rx: 1, rz: 0 };
    }

    const clampedS = Math.max(0, Math.min(this.totalDistance, Number(targetS) || 0));
    let lo = 0;
    let hi = this.samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].s < clampedS) lo = mid + 1;
      else hi = mid;
    }

    const b = this.samples[lo] || this.samples[0];
    if (lo === 0 || b.s <= clampedS + 1e-6) {
      return b;
    }

    const a = this.samples[lo - 1];
    const span = Math.max(1e-6, b.s - a.s);
    const t = Math.max(0, Math.min(1, (clampedS - a.s) / span));

    let tx = a.tx + (b.tx - a.tx) * t;
    let tz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;

    return {
      index: a.index,
      s: clampedS,
      x: a.x + (b.x - a.x) * t,
      y: hermiteHeight(a.y, a.ty || 0, b.y, b.ty || 0, t, span),
      z: a.z + (b.z - a.z) * t,
      bank: a.bank + (b.bank - a.bank) * t,
      tx,
      tz,
      rx: -tz,
      rz: tx
    };
  }

  dispose() {
    for (const group of this.builtChunks.values()) {
      this._disposeChunkGroup(group);
    }
    this.builtChunks.clear();
    this.asphaltTex?.dispose();
    this.asphaltMat?.dispose();
    this.markingMat?.dispose();
    this.edgeLineMat?.dispose();
    this.reflectorPostGeo?.dispose();
    this.reflectorPostMat?.dispose();
    this.reflectorCapGeo?.dispose();
    this.reflectorCapMat?.dispose();
    this.guardRailBeamGeo?.dispose();
    this.guardRailMat?.dispose();
  }
}
