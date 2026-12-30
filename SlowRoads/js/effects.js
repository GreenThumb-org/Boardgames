import * as THREE from 'three';

const MAX_PARTICLES = 420;

export class EffectsSystem {
  constructor(scene) {
    this.scene = scene;
    this.count = MAX_PARTICLES;
    this._cursor = 0;

    this.geometry = new THREE.IcosahedronGeometry(0.32, 0);
    this.material = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false
    });

    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, MAX_PARTICLES);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // Pre-allocated flat typed pools (zero per-frame allocations)
    this.px = new Float32Array(MAX_PARTICLES);
    this.py = new Float32Array(MAX_PARTICLES);
    this.pz = new Float32Array(MAX_PARTICLES);
    this.vx = new Float32Array(MAX_PARTICLES);
    this.vy = new Float32Array(MAX_PARTICLES);
    this.vz = new Float32Array(MAX_PARTICLES);
    this.life = new Float32Array(MAX_PARTICLES);
    this.maxLife = new Float32Array(MAX_PARTICLES);
    this.sizeStart = new Float32Array(MAX_PARTICLES);
    this.sizeEnd = new Float32Array(MAX_PARTICLES);
    this.gravity = new Float32Array(MAX_PARTICLES);
    this.drag = new Float32Array(MAX_PARTICLES);
    this.cr = new Float32Array(MAX_PARTICLES);
    this.cg = new Float32Array(MAX_PARTICLES);
    this.cb = new Float32Array(MAX_PARTICLES);

    this._dummy = new THREE.Object3D();
    this._color = new THREE.Color(1, 1, 1);

    this._dummy.scale.setScalar(0);
    this._dummy.updateMatrix();
    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.mesh.setMatrixAt(i, this._dummy.matrix);
      this.mesh.setColorAt(i, this._color);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;

    this.scene.add(this.mesh);
  }

  _spawn(x, y, z, vx, vy, vz, maxLife, sizeStart, sizeEnd, gravity, drag, r, g, b) {
    const idx = this._cursor;
    this._cursor = (this._cursor + 1) % MAX_PARTICLES;

    this.px[idx] = x;
    this.py[idx] = y;
    this.pz[idx] = z;
    this.vx[idx] = vx;
    this.vy[idx] = vy;
    this.vz[idx] = vz;
    this.life[idx] = maxLife;
    this.maxLife[idx] = maxLife;
    this.sizeStart[idx] = sizeStart;
    this.sizeEnd[idx] = sizeEnd;
    this.gravity[idx] = gravity;
    this.drag[idx] = drag;
    this.cr[idx] = r;
    this.cg[idx] = g;
    this.cb[idx] = b;
  }

  emitDust(pos, vel, count = 3, dustRgb = null) {
    const n = Math.min(8, Math.max(1, count | 0));
    const vxBase = vel ? vel.x * 0.25 : 0;
    const vzBase = vel ? vel.z * 0.25 : 0;
    const baseR = dustRgb ? dustRgb[0] : 0.74;
    const baseG = dustRgb ? dustRgb[1] : 0.66;
    const baseB = dustRgb ? dustRgb[2] : 0.50;

    for (let i = 0; i < n; i++) {
      const ox = (Math.random() - 0.5) * 0.9;
      const oy = Math.random() * 0.22;
      const oz = (Math.random() - 0.5) * 0.9;
      const shade = 0.84 + Math.random() * 0.20;
      this._spawn(
        pos.x + ox,
        pos.y + 0.18 + oy,
        pos.z + oz,
        vxBase + (Math.random() - 0.5) * 2.2,
        0.9 + Math.random() * 1.4,
        vzBase + (Math.random() - 0.5) * 2.2,
        0.55 + Math.random() * 0.35,
        0.45 + Math.random() * 0.25,
        1.45 + Math.random() * 0.4,
        -1.2,
        2.4,
        Math.min(1, baseR * shade),
        Math.min(1, baseG * shade),
        Math.min(1, baseB * shade)
      );
    }
  }

  emitAmbientBiome(originPos, forwardDir, kind) {
    if (!kind || !originPos) return;
    const fx = forwardDir ? forwardDir.x : 0;
    const fz = forwardDir ? forwardDir.z : -1;

    // Spawn ahead and around the car so you drive through floating petals / leaves / snow
    const spread = 26;
    const ahead = 12;
    const x = originPos.x + fx * ahead + (Math.random() - 0.5) * spread;
    const z = originPos.z + fz * ahead + (Math.random() - 0.5) * spread;
    const y = originPos.y + 1.5 + Math.random() * 7.5;

    if (kind === 'petal') {
      const pink = Math.random() > 0.3;
      this._spawn(
        x, y, z,
        -0.8 + (Math.random() - 0.5) * 1.6,
        -0.85 - Math.random() * 0.55,
        0.6 + (Math.random() - 0.5) * 1.6,
        2.4 + Math.random() * 1.2,
        0.24 + Math.random() * 0.12,
        0.16,
        0.12,
        0.35,
        pink ? 0.98 : 1.0,
        pink ? 0.68 : 0.92,
        pink ? 0.82 : 0.95
      );
    } else if (kind === 'leaf') {
      const crimson = Math.random() > 0.58;
      this._spawn(
        x, y, z,
        1.1 + (Math.random() - 0.5) * 1.8,
        -1.05 - Math.random() * 0.65,
        (Math.random() - 0.5) * 1.8,
        2.2 + Math.random() * 1.1,
        0.28 + Math.random() * 0.12,
        0.18,
        0.18,
        0.4,
        crimson ? 0.92 : 0.96,
        crimson ? 0.36 : 0.68,
        crimson ? 0.16 : 0.18
      );
    } else if (kind === 'snow') {
      this._spawn(
        x, y + 1.5, z,
        (Math.random() - 0.5) * 1.4,
        -1.35 - Math.random() * 0.8,
        (Math.random() - 0.5) * 1.4,
        2.5 + Math.random() * 1.2,
        0.22 + Math.random() * 0.12,
        0.14,
        0.08,
        0.3,
        0.94,
        0.97,
        1.0
      );
    } else if (kind === 'sand') {
      this._spawn(
        x, originPos.y + 0.4 + Math.random() * 2.4, z,
        2.2 + (Math.random() - 0.5) * 1.8,
        0.15 + Math.random() * 0.4,
        (Math.random() - 0.5) * 1.8,
        1.4 + Math.random() * 0.8,
        0.22,
        0.55,
        -0.05,
        0.9,
        0.90,
        0.60,
        0.38
      );
    }
  }

  emitTireSmoke(pos, vel, count = 2) {
    const n = Math.min(6, Math.max(1, count | 0));
    const vxBase = vel ? vel.x * 0.18 : 0;
    const vzBase = vel ? vel.z * 0.18 : 0;
    for (let i = 0; i < n; i++) {
      const ox = (Math.random() - 0.5) * 0.7;
      const oz = (Math.random() - 0.5) * 0.7;
      const shade = 0.82 + Math.random() * 0.14;
      this._spawn(
        pos.x + ox,
        pos.y + 0.16,
        pos.z + oz,
        vxBase + (Math.random() - 0.5) * 1.6,
        0.7 + Math.random() * 1.1,
        vzBase + (Math.random() - 0.5) * 1.6,
        0.65 + Math.random() * 0.35,
        0.5 + Math.random() * 0.2,
        1.75 + Math.random() * 0.45,
        -0.4,
        2.8,
        shade,
        shade,
        shade * 1.02
      );
    }
  }

  emitBoost(pos, dir) {
    const dx = dir ? dir.x : 0;
    const dz = dir ? dir.z : -1;
    for (let i = 0; i < 2; i++) {
      const hot = i === 0;
      this._spawn(
        pos.x + (Math.random() - 0.5) * 0.4,
        pos.y + 0.32 + Math.random() * 0.12,
        pos.z + (Math.random() - 0.5) * 0.4,
        -dx * (5.5 + Math.random() * 3.5) + (Math.random() - 0.5) * 1.4,
        0.35 + Math.random() * 0.7,
        -dz * (5.5 + Math.random() * 3.5) + (Math.random() - 0.5) * 1.4,
        0.22 + Math.random() * 0.14,
        0.48,
        0.06,
        -0.5,
        4.0,
        hot ? 1.0 : 0.35,
        hot ? 0.65 : 0.85,
        hot ? 0.15 : 1.0
      );
    }
  }

  emitCelebration(pos) {
    for (let i = 0; i < 36; i++) {
      const ang = (i / 36) * Math.PI * 2 + Math.random() * 0.25;
      const horiz = 2.5 + Math.random() * 5.8;
      const isGold = i % 2 === 0;
      this._spawn(
        pos.x + (Math.random() - 0.5) * 2.2,
        pos.y + 1.0 + Math.random() * 1.2,
        pos.z + (Math.random() - 0.5) * 2.2,
        Math.cos(ang) * horiz,
        6.5 + Math.random() * 6.5,
        Math.sin(ang) * horiz,
        1.1 + Math.random() * 0.65,
        0.72,
        0.05,
        9.8,
        1.1,
        isGold ? 1.0 : 0.22,
        isGold ? 0.82 : 0.92,
        isGold ? 0.22 : 0.62
      );
    }
  }

  update(dt) {
    const safeDt = Math.max(0, Math.min(0.05, dt));
    let anyActive = false;

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const rem = this.life[i];
      if (rem <= 0) {
        this._dummy.scale.setScalar(0);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      anyActive = true;
      const nextLife = rem - safeDt;
      this.life[i] = nextLife;
      if (nextLife <= 0) {
        this._dummy.scale.setScalar(0);
        this._dummy.updateMatrix();
        this.mesh.setMatrixAt(i, this._dummy.matrix);
        continue;
      }

      const damp = Math.exp(-this.drag[i] * safeDt);
      this.vx[i] *= damp;
      this.vz[i] *= damp;
      this.vy[i] = (this.vy[i] - this.gravity[i] * safeDt) * damp;

      this.px[i] += this.vx[i] * safeDt;
      this.py[i] += this.vy[i] * safeDt;
      this.pz[i] += this.vz[i] * safeDt;

      const t = 1 - nextLife / this.maxLife[i];
      const scale = this.sizeStart[i] + (this.sizeEnd[i] - this.sizeStart[i]) * t;

      this._dummy.position.set(this.px[i], this.py[i], this.pz[i]);
      this._dummy.rotation.set(t * 2.5, t * 3.1, 0);
      this._dummy.scale.setScalar(Math.max(0.001, scale * (1 - t * 0.35)));
      this._dummy.updateMatrix();
      this.mesh.setMatrixAt(i, this._dummy.matrix);

      this._color.setRGB(this.cr[i], this.cg[i], this.cb[i]);
      this.mesh.setColorAt(i, this._color);
    }

    this.mesh.instanceMatrix.needsUpdate = true;
    if (anyActive && this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true;
    }
  }

  dispose() {
    this.scene.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    if (typeof this.mesh.dispose === 'function') {
      this.mesh.dispose();
    }
  }
}
