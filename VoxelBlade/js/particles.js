// Harmless Voxel Shatter Debris & Neon Spark Particle System
import * as THREE from 'three';

const MAX_PARTICLES = 320;
const CUBE_GEO = new THREE.BoxGeometry(1, 1, 1);

export class ParticleSystem {
  constructor(scene) {
    this.scene = scene;
    this.pool = [];
    this.active = [];

    for (let i = 0; i < MAX_PARTICLES; i++) {
      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0x000000,
        emissiveIntensity: 0.4,
        roughness: 0.4
      });
      const mesh = new THREE.Mesh(CUBE_GEO, mat);
      mesh.visible = false;
      mesh.castShadow = true;
      this.scene.add(mesh);
      this.pool.push({
        mesh,
        mat,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        sx: 0.2,
        sy: 0.2,
        sz: 0.2,
        life: 0,
        maxLife: 1,
        gravity: 22,
        bounce: 0.45
      });
    }
  }

  _acquire() {
    if (this.pool.length > 0) return this.pool.pop();
    const oldest = this.active.shift();
    return oldest || null;
  }

  spawnVoxelBurst(cubes, originCenter = null, speedScale = 1.0) {
    for (const c of cubes) {
      const p = this._acquire();
      if (!p) break;
      p.mesh.visible = true;
      p.mesh.position.set(c.x, c.y, c.z);
      p.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      p.sx = c.sx || 0.2;
      p.sy = c.sy || 0.2;
      p.sz = c.sz || 0.2;
      p.mesh.scale.set(p.sx, p.sy, p.sz);

      p.mat.color.setHex(c.color || 0x38bdf8);
      p.mat.emissive.setHex(c.color || 0x38bdf8);
      p.mat.emissiveIntensity = 0.35;

      let dx = (Math.random() - 0.5) * 2;
      let dz = (Math.random() - 0.5) * 2;
      if (originCenter) {
        dx += (c.x - originCenter.x) * 2.2;
        dz += (c.z - originCenter.z) * 2.2;
      }
      const len = Math.hypot(dx, dz) || 1;
      const spd = (2.5 + Math.random() * 5.5) * speedScale;
      p.vx = (dx / len) * spd;
      p.vz = (dz / len) * spd;
      p.vy = (3.5 + Math.random() * 6.0) * speedScale;

      p.rx = (Math.random() - 0.5) * 14;
      p.ry = (Math.random() - 0.5) * 14;
      p.rz = (Math.random() - 0.5) * 14;
      p.gravity = 24;
      p.bounce = 0.48;
      p.maxLife = 1.1 + Math.random() * 0.9;
      p.life = p.maxLife;
      this.active.push(p);
    }
  }

  spawnSparks(point, colorHex = 0xfef08a, count = 16, speed = 7.5) {
    for (let i = 0; i < count; i++) {
      const p = this._acquire();
      if (!p) break;
      p.mesh.visible = true;
      p.mesh.position.set(point.x, point.y, point.z);
      p.sx = 0.09;
      p.sy = 0.09;
      p.sz = 0.09;
      p.mesh.scale.set(0.09, 0.09, 0.09);

      p.mat.color.setHex(colorHex);
      p.mat.emissive.setHex(colorHex);
      p.mat.emissiveIntensity = 1.5;

      const theta = Math.random() * Math.PI * 2;
      const phi = (Math.random() - 0.3) * Math.PI;
      const spd = speed * (0.5 + Math.random() * 0.8);
      p.vx = Math.cos(theta) * Math.cos(phi) * spd;
      p.vy = Math.sin(phi) * spd + 2.5;
      p.vz = Math.sin(theta) * Math.cos(phi) * spd;

      p.rx = 10;
      p.ry = 12;
      p.rz = 8;
      p.gravity = 18;
      p.bounce = 0.35;
      p.maxLife = 0.32 + Math.random() * 0.25;
      p.life = p.maxLife;
      this.active.push(p);
    }
  }

  spawnTrailPixel(point, colorHex = 0x38bdf8) {
    const p = this._acquire();
    if (!p) return;
    p.mesh.visible = true;
    p.mesh.position.set(point.x, point.y, point.z);
    p.sx = 0.11;
    p.sy = 0.11;
    p.sz = 0.11;
    p.mesh.scale.set(0.11, 0.11, 0.11);
    p.mat.color.setHex(colorHex);
    p.mat.emissive.setHex(colorHex);
    p.mat.emissiveIntensity = 1.6;
    p.vx = (Math.random() - 0.5) * 0.8;
    p.vy = 0.4;
    p.vz = (Math.random() - 0.5) * 0.8;
    p.rx = 4;
    p.ry = 4;
    p.rz = 4;
    p.gravity = 0;
    p.bounce = 0;
    p.maxLife = 0.18;
    p.life = p.maxLife;
    this.active.push(p);
  }

  update(dt, floorY = 0) {
    const step = Math.min(0.05, dt);
    for (let i = this.active.length - 1; i >= 0; i--) {
      const p = this.active[i];
      p.life -= step;
      if (p.life <= 0) {
        p.mesh.visible = false;
        this.active.splice(i, 1);
        this.pool.push(p);
        continue;
      }

      p.vy -= p.gravity * step;
      p.mesh.position.x += p.vx * step;
      p.mesh.position.y += p.vy * step;
      p.mesh.position.z += p.vz * step;

      p.mesh.rotation.x += p.rx * step;
      p.mesh.rotation.y += p.ry * step;
      p.mesh.rotation.z += p.rz * step;

      if (p.bounce > 0 && p.mesh.position.y < floorY + p.sy * 0.5) {
        p.mesh.position.y = floorY + p.sy * 0.5;
        p.vy = Math.abs(p.vy) * p.bounce;
        p.vx *= 0.78;
        p.vz *= 0.78;
      }

      const fade = Math.min(1, p.life / (p.maxLife * 0.35));
      p.mesh.scale.set(p.sx * fade, p.sy * fade, p.sz * fade);
    }
  }
}
