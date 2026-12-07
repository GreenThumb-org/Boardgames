// Three.js 3D Arena builder driven by arenaData.js
import * as THREE from 'three';
import { getArenaDef } from './arenaData.js';

function createGridTexture(accentHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#0c1322';
  ctx.fillRect(0, 0, 256, 256);

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }

  ctx.strokeStyle = accentHex || '#38bdf8';
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 252);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class ArenaScene {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.scene.add(this.group);
    this.padRings = [];
    this._disposables = [];
    this.currentArenaId = null;
  }

  clear() {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const d of this._disposables) {
      try { d.dispose(); } catch {}
    }
    this._disposables = [];
    this.padRings = [];
  }

  build(arenaId) {
    this.clear();
    const def = getArenaDef(arenaId);
    this.currentArenaId = def.id;

    // Subtle cyber-grid starfield / void floor beneath bridges
    if (!def.hasWalls) {
      const voidGeo = new THREE.PlaneGeometry(140, 140);
      const voidMat = new THREE.MeshBasicMaterial({
        color: 0x050914,
        transparent: true,
        opacity: 0.9
      });
      const voidPlane = new THREE.Mesh(voidGeo, voidMat);
      voidPlane.rotation.x = -Math.PI / 2;
      voidPlane.position.y = def.ringOutY - 1.5;
      this.group.add(voidPlane);
      this._disposables.push(voidGeo, voidMat);
    }

    // Platforms
    for (const plat of def.platforms) {
      const tex = createGridTexture(plat.accent);
      tex.repeat.set(Math.max(1, plat.w / 4), Math.max(1, plat.d / 4));
      this._disposables.push(tex);

      const geo = new THREE.BoxGeometry(plat.w, plat.thickness, plat.d);
      const topMat = new THREE.MeshStandardMaterial({
        map: tex,
        roughness: 0.72,
        metalness: 0.18
      });
      const sideMat = new THREE.MeshStandardMaterial({
        color: 0x162033,
        roughness: 0.55,
        metalness: 0.35
      });
      const materials = [sideMat, sideMat, topMat, sideMat, sideMat, sideMat];
      const mesh = new THREE.Mesh(geo, materials);
      mesh.position.set(plat.x, plat.topY - plat.thickness * 0.5, plat.z);
      mesh.receiveShadow = true;
      mesh.castShadow = true;
      this.group.add(mesh);

      // Glowing neon rim around platform top
      const edgesGeo = new THREE.EdgesGeometry(geo);
      const edgesMat = new THREE.LineBasicMaterial({
        color: new THREE.Color(plat.accent || '#38bdf8'),
        transparent: true,
        opacity: 0.65
      });
      const wire = new THREE.LineSegments(edgesGeo, edgesMat);
      mesh.add(wire);

      this._disposables.push(geo, topMat, sideMat, edgesGeo, edgesMat);
    }

    // Pillars
    const pillarMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.45,
      metalness: 0.35
    });
    const pillarEdgeMat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.75
    });
    this._disposables.push(pillarMat, pillarEdgeMat);

    for (const pil of def.pillars) {
      const baseY = pil.baseY ?? 0;
      const geo = new THREE.BoxGeometry(pil.w, pil.h, pil.d);
      const mesh = new THREE.Mesh(geo, pillarMat);
      mesh.position.set(pil.x, baseY + pil.h * 0.5, pil.z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      const edgesGeo = new THREE.EdgesGeometry(geo);
      const edges = new THREE.LineSegments(edgesGeo, pillarEdgeMat);
      mesh.add(edges);

      this._disposables.push(geo, edgesGeo);
    }

    // Jump Pads
    for (const pad of def.jumpPads) {
      const baseGeo = new THREE.CylinderGeometry(pad.radius, pad.radius * 1.08, 0.16, 16);
      const baseMat = new THREE.MeshStandardMaterial({
        color: 0x0f172a,
        emissive: new THREE.Color(pad.color),
        emissiveIntensity: 0.6,
        roughness: 0.3
      });
      const baseMesh = new THREE.Mesh(baseGeo, baseMat);
      baseMesh.position.set(pad.x, pad.y + 0.08, pad.z);
      this.group.add(baseMesh);

      const ringGeo = new THREE.TorusGeometry(pad.radius * 0.78, 0.07, 8, 24);
      const ringMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(pad.color),
        transparent: true,
        opacity: 0.9
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(pad.x, pad.y + 0.22, pad.z);
      this.group.add(ring);
      this.padRings.push({ mesh: ring, baseY: pad.y + 0.22 });

      this._disposables.push(baseGeo, baseMat, ringGeo, ringMat);
    }

    // Energy Perimeter Walls (if arena hasWalls)
    if (def.hasWalls) {
      const b = def.bounds;
      const w = b.maxX - b.minX;
      const d = b.maxZ - b.minZ;
      const wallH = 3.2;
      const wallMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.08,
        side: THREE.DoubleSide
      });
      const railMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 0.55
      });
      this._disposables.push(wallMat, railMat);

      const segments = [
        { x: 0, z: b.minZ, rw: w, rd: 0.12 },
        { x: 0, z: b.maxZ, rw: w, rd: 0.12 },
        { x: b.minX, z: 0, rw: 0.12, rd: d },
        { x: b.maxX, z: 0, rw: 0.12, rd: d }
      ];

      for (const seg of segments) {
        const geo = new THREE.BoxGeometry(seg.rw, wallH, seg.rd);
        const wall = new THREE.Mesh(geo, wallMat);
        wall.position.set(seg.x, wallH * 0.5, seg.z);
        this.group.add(wall);

        const railGeo = new THREE.BoxGeometry(seg.rw, 0.12, seg.rd);
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.position.set(seg.x, wallH, seg.z);
        this.group.add(rail);

        this._disposables.push(geo, railGeo);
      }
    }

    return def;
  }

  update(timeSec) {
    for (let i = 0; i < this.padRings.length; i++) {
      const p = this.padRings[i];
      p.mesh.position.y = p.baseY + Math.sin(timeSec * 4.5 + i) * 0.12 + 0.12;
      const s = 0.92 + Math.sin(timeSec * 4.5 + i) * 0.08;
      p.mesh.scale.set(s, s, 1);
    }
  }
}
