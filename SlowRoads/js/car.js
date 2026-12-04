import * as THREE from 'three';
import { ROAD_WIDTH } from './road.js';

export const CAR_COLORS = [
  { name: 'Terrakotta', hex: '#d9534f' },
  { name: 'Ozeanblau', hex: '#3b82f6' },
  { name: 'Salbeigrün', hex: '#10b981' },
  { name: 'Sonnengelb', hex: '#f59e0b' },
  { name: 'Perlweiß', hex: '#e5e7eb' },
  { name: 'Lavendel', hex: '#8b5cf6' }
];

function createWheelMesh() {
  const group = new THREE.Group();
  const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.26, 16);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMat = new THREE.MeshLambertMaterial({ color: 0x1e2024 });
  const tire = new THREE.Mesh(tireGeo, tireMat);
  tire.castShadow = true;
  group.add(tire);

  const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.27, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMat = new THREE.MeshLambertMaterial({ color: 0xcbd5e1 });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  group.add(rim);

  return group;
}

function createNameTagSprite(name) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
  ctx.beginPath();
  ctx.roundRect(16, 10, 224, 44, 22);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.font = 'bold 24px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 14), 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.8, 0.7, 1);
  sprite.position.set(0, 2.15, 0);
  return sprite;
}

export function createCarMesh(colorHex = '#d9534f', withLights = false) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.35,
    metalness: 0.25
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.15,
    metalness: 0.6
  });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x1f2937 });

  // Lower chassis
  const chassisGeo = new THREE.BoxGeometry(1.86, 0.56, 4.25);
  const chassis = new THREE.Mesh(chassisGeo, paintMat);
  chassis.position.set(0, 0.56, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Sculpted hood slope
  const hoodGeo = new THREE.BoxGeometry(1.78, 0.22, 1.35);
  const hood = new THREE.Mesh(hoodGeo, paintMat);
  hood.position.set(0, 0.85, -1.35);
  hood.rotation.x = 0.08;
  hood.castShadow = true;
  bodyGroup.add(hood);

  // Cabin
  const cabinGeo = new THREE.BoxGeometry(1.56, 0.52, 2.05);
  const cabin = new THREE.Mesh(cabinGeo, paintMat);
  cabin.position.set(0, 1.05, 0.18);
  cabin.castShadow = true;
  bodyGroup.add(cabin);

  // Windshield + rear glass
  const glassGeo = new THREE.BoxGeometry(1.58, 0.42, 1.88);
  const glass = new THREE.Mesh(glassGeo, glassMat);
  glass.position.set(0, 1.04, 0.18);
  bodyGroup.add(glass);

  // Bumpers
  const bumperGeo = new THREE.BoxGeometry(1.9, 0.18, 0.2);
  const frontBumper = new THREE.Mesh(bumperGeo, darkMat);
  frontBumper.position.set(0, 0.34, -2.1);
  bodyGroup.add(frontBumper);
  const rearBumper = new THREE.Mesh(bumperGeo, darkMat);
  rearBumper.position.set(0, 0.34, 2.1);
  bodyGroup.add(rearBumper);

  // Headlights
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  const headGeo = new THREE.BoxGeometry(0.34, 0.14, 0.08);
  const hlLeft = new THREE.Mesh(headGeo, headMat);
  hlLeft.position.set(-0.62, 0.62, -2.13);
  const hlRight = new THREE.Mesh(headGeo, headMat);
  hlRight.position.set(0.62, 0.62, -2.13);
  bodyGroup.add(hlLeft, hlRight);

  // Tail / Brake lights
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x991b1b });
  const tailGeo = new THREE.BoxGeometry(0.38, 0.14, 0.08);
  const tlLeft = new THREE.Mesh(tailGeo, tailMat);
  tlLeft.position.set(-0.62, 0.64, 2.13);
  const tlRight = new THREE.Mesh(tailGeo, tailMat);
  tlRight.position.set(0.62, 0.64, 2.13);
  bodyGroup.add(tlLeft, tlRight);

  // Wheels (FL, FR, RL, RR)
  const wheelPositions = [
    { x: -0.92, y: 0.36, z: -1.32, front: true },
    { x: 0.92, y: 0.36, z: -1.32, front: true },
    { x: -0.92, y: 0.36, z: 1.32, front: false },
    { x: 0.92, y: 0.36, z: 1.32, front: false }
  ];
  const wheels = [];
  const steerPivots = [];

  for (const wp of wheelPositions) {
    const pivot = new THREE.Group();
    pivot.position.set(wp.x, wp.y, wp.z);
    const wheel = createWheelMesh();
    pivot.add(wheel);
    root.add(pivot);
    wheels.push(wheel);
    if (wp.front) steerPivots.push(pivot);
  }

  let spotLeft = null;
  let spotRight = null;
  let beamGlow = null;
  if (withLights) {
    spotLeft = new THREE.SpotLight(0xfff5dc, 0, 165, Math.PI / 4.2, 0.45, 1.0);
    spotLeft.position.set(-0.62, 0.72, -2.12);
    spotLeft.target.position.set(-0.7, -0.2, -26);
    root.add(spotLeft, spotLeft.target);

    spotRight = new THREE.SpotLight(0xfff5dc, 0, 165, Math.PI / 4.2, 0.45, 1.0);
    spotRight.position.set(0.62, 0.72, -2.12);
    spotRight.target.position.set(0.7, -0.2, -26);
    root.add(spotRight, spotRight.target);

    beamGlow = new THREE.PointLight(0xfff3d1, 0, 36, 1.1);
    beamGlow.position.set(0, 0.9, -3.2);
    root.add(beamGlow);
  }

  return {
    root,
    bodyGroup,
    paintMat,
    tailMat,
    headMat,
    wheels,
    steerPivots,
    spotLeft,
    spotRight,
    beamGlow
  };
}

export class CarController {
  constructor(roadSystem, scene, colorHex = '#d9534f') {
    this.road = roadSystem;
    this.scene = scene;
    this.mesh = createCarMesh(colorHex, true);
    this.scene.add(this.mesh.root);

    // State
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.heading = 0; // 0 = facing -Z
    this.speed = 0;   // signed forward speed (m/s)
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.verticalVel = 0;
    this.grounded = true;

    // Suspension visual smoothing
    this.pitch = 0;
    this.roll = 0;
    this.groundPitch = 0;
    this.groundRoll = 0;

    // Road tracking
    this.roadS = 0;
    this.offRoad = false;
    this.headlightsOn = false;
    this.braking = false;

    // Tuning constants (smooth grand tourer feel)
    this.maxSpeed = 46;       // ~165 km/h
    this.reverseMax = 14;     // ~50 km/h
    this.accelForce = 18.5;
    this.brakeForce = 32.0;
    this.dragCoeff = 0.008;
    this.rollingResist = 1.6;

    this._tmpQuat = new THREE.Quaternion();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');

    this.resetToRoad(0);
  }

  setColor(hex) {
    this.mesh.paintMat.color.set(hex);
  }

  setHeadlights(on) {
    this.headlightsOn = !!on;
    if (this.mesh.spotLeft) this.mesh.spotLeft.intensity = this.headlightsOn ? 120 : 0;
    if (this.mesh.spotRight) this.mesh.spotRight.intensity = this.headlightsOn ? 120 : 0;
    if (this.mesh.beamGlow) this.mesh.beamGlow.intensity = this.headlightsOn ? 14 : 0;
    this.mesh.headMat.color.setHex(this.headlightsOn ? 0xffffff : 0xfff8dc);
  }

  resetToRoad(targetS = null) {
    const s = targetS !== null ? targetS : Math.max(0, this.roadS);
    this.road.ensureGeneratedAhead(s + 400);
    const samp = this.road.getSampleAtDistance(s);
    const y = this.road.getTerrainHeight(samp.x, samp.z) + 0.08;
    this.position.set(samp.x, y, samp.z);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.verticalVel = 0;
    this.grounded = true;
    // Heading: forward is (-sin(heading), 0, -cos(heading)) -> match (samp.tx, samp.tz)
    this.heading = Math.atan2(-samp.tx, -samp.tz);
    this.steerAngle = 0;
    this.roadS = samp.s;
    this.syncMesh();
  }

  teleportTo(x, z, heading) {
    const y = this.road.getTerrainHeight(x, z) + 0.1;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.verticalVel = 0;
    this.heading = heading;
    this.syncMesh();
  }

  step(dt, input, terrain = null, remoteCars = null) {
    const throttle = input.throttle; // -1..1
    const steerInput = input.steer;  // -1..1 (positive = left)
    const handbrake = input.handbrake;

    // Forward & right unit vectors on XZ
    const fx = -Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const rx = Math.cos(this.heading);
    const rz = -Math.sin(this.heading);

    // Decompose current velocity into forward & lateral
    let vForward = this.velocity.x * fx + this.velocity.z * fz;
    let vLateral = this.velocity.x * rx + this.velocity.z * rz;

    // Road & surface check
    const roadInfo = this.road.getNearestRoadInfo(this.position.x, this.position.z);
    if (roadInfo.sample) {
      this.roadS = roadInfo.s;
      this.offRoad = roadInfo.dist > ROAD_WIDTH * 0.5 + 0.8;
    }

    // Smooth steering target (speed-sensitive)
    const absSpeed = Math.abs(vForward);
    const speedFactor = 1.0 - Math.min(0.68, absSpeed / 52.0);
    const targetSteer = steerInput * 0.58 * speedFactor;
    const steerRate = steerInput !== 0 ? 7.5 : 10.0;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, steerRate * dt);

    // Longitudinal acceleration / braking
    this.braking = false;
    let accel = 0;
    if (throttle > 0.01) {
      if (vForward < -1.0) {
        accel = this.brakeForce;
        this.braking = true;
      } else if (vForward < this.maxSpeed) {
        accel = throttle * this.accelForce * (1 - Math.pow(Math.max(0, vForward) / this.maxSpeed, 2.2));
      }
    } else if (throttle < -0.01) {
      if (vForward > 1.0) {
        accel = -this.brakeForce;
        this.braking = true;
      } else if (vForward > -this.reverseMax) {
        accel = throttle * this.accelForce * 0.65;
      }
    }

    if (handbrake) {
      this.braking = true;
      accel -= Math.sign(vForward) * 26.0;
    }

    // Rolling resistance + aerodynamic drag + offroad resistance
    const resistMult = this.offRoad ? 2.4 : 1.0;
    const drag = -vForward * Math.abs(vForward) * this.dragCoeff * resistMult;
    const rollRes = Math.abs(vForward) > 0.05 ? -Math.sign(vForward) * this.rollingResist * resistMult : 0;

    vForward += (accel + drag + rollRes) * dt;
    if (Math.abs(throttle) < 0.01 && Math.abs(vForward) < 0.12 && !handbrake) {
      vForward = 0;
    }

    // Yaw rate from bicycle model
    const wheelbase = 2.64;
    if (absSpeed > 0.25) {
      const turnRadiusFactor = Math.tan(this.steerAngle) / wheelbase;
      const dirSign = vForward >= 0 ? 1 : -1;
      const yawRate = vForward * turnRadiusFactor * (handbrake ? 1.35 : 1.0);
      this.heading += yawRate * dt * (dirSign === 1 ? 1 : 0.85);
    }

    // Recompute basis after heading update
    const nfx = -Math.sin(this.heading);
    const nfz = -Math.cos(this.heading);
    const nrx = Math.cos(this.heading);
    const nrz = -Math.sin(this.heading);

    // Lateral grip (damps sideways slip; lower grip on handbrake or offroad)
    const grip = handbrake ? 2.2 : (this.offRoad ? 5.5 : 11.5);
    vLateral *= Math.exp(-grip * dt);

    this.velocity.x = nfx * vForward + nrx * vLateral;
    this.velocity.z = nfz * vForward + nrz * vLateral;
    this.speed = vForward;

    // Integrate XZ position
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Terrain height & normal sampling (4 corners)
    const hCenter = this.road.getTerrainHeight(this.position.x, this.position.z);
    const hFront = this.road.getTerrainHeight(this.position.x + nfx * 1.4, this.position.z + nfz * 1.4);
    const hRear = this.road.getTerrainHeight(this.position.x - nfx * 1.4, this.position.z - nfz * 1.4);
    const hLeft = this.road.getTerrainHeight(this.position.x - nrx * 0.9, this.position.z - nrz * 0.9);
    const hRight = this.road.getTerrainHeight(this.position.x + nrx * 0.9, this.position.z + nrz * 0.9);

    const targetY = (hCenter + hFront + hRear) / 3 + 0.06;

    // Gravity & natural ramp launch / ground contact
    const prevY = this.position.y;
    if (this.position.y > targetY + 0.14) {
      this.verticalVel -= 22.0 * dt;
      this.position.y += this.verticalVel * dt;
      this.grounded = false;
      if (this.position.y <= targetY) {
        this.position.y = targetY;
        this.verticalVel = 0;
        this.grounded = true;
      }
    } else {
      const nextY = this.position.y + (targetY - this.position.y) * Math.min(1, 22 * dt);
      this.verticalVel = (nextY - prevY) / Math.max(dt, 0.0001);
      this.position.y = nextY;
      this.grounded = true;
    }

    // Smooth terrain pitch & roll
    const targetGroundPitch = Math.atan2(hFront - hRear, 2.8);
    const targetGroundRoll = Math.atan2(hLeft - hRight, 1.8);
    this.groundPitch += (targetGroundPitch - this.groundPitch) * Math.min(1, 14 * dt);
    this.groundRoll += (targetGroundRoll - this.groundRoll) * Math.min(1, 14 * dt);

    // Suspension body pitch & roll from accel/cornering
    const targetBodyPitch = -accel * 0.0022;
    const targetBodyRoll = -this.steerAngle * Math.min(1, absSpeed / 22) * 0.14;
    this.pitch += (targetBodyPitch - this.pitch) * Math.min(1, 10 * dt);
    this.roll += (targetBodyRoll - this.roll) * Math.min(1, 10 * dt);

    // Environment & car-to-car collisions
    this._resolveCollisions(terrain, remoteCars);

    // Spin wheels
    this.wheelSpin -= (vForward / 0.36) * dt;

    this.syncMesh();
  }

  _resolveCollisions(terrain, remoteCars) {
    const fx = -Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const sphereOffsets = [1.1, -1.1];
    const carRadius = 1.05;

    // 1. Environment props (trees & rocks)
    if (terrain) {
      const colliders = terrain.getNearbyColliders(this.position.x, this.position.z);
      for (let c = 0; c < colliders.length; c++) {
        const col = colliders[c];
        if (this.position.y > col.y + 4.5) continue; // flying over
        const minDist = carRadius + col.r;
        const minDistSq = minDist * minDist;

        for (let s = 0; s < 2; s++) {
          const sx = this.position.x + fx * sphereOffsets[s];
          const sz = this.position.z + fz * sphereOffsets[s];
          const dx = sx - col.x;
          const dz = sz - col.z;
          const dSq = dx * dx + dz * dz;

          if (dSq < minDistSq && dSq > 0.0001) {
            const d = Math.sqrt(dSq);
            const nx = dx / d;
            const nz = dz / d;
            const pen = minDist - d;

            this.position.x += nx * pen;
            this.position.z += nz * pen;

            const vn = this.velocity.x * nx + this.velocity.z * nz;
            if (vn < 0) {
              const restitution = 0.35;
              this.velocity.x -= (1 + restitution) * vn * nx;
              this.velocity.z -= (1 + restitution) * vn * nz;
              // Slight impact damping & suspension jolt
              this.velocity.multiplyScalar(0.82);
              this.pitch += Math.min(0.08, Math.abs(vn) * 0.004);
            }
          }
        }
      }
    }

    // 2. Car-to-car collisions with RemoteCars
    if (remoteCars) {
      for (const rc of remoteCars.values()) {
        if (!rc.hasState) continue;
        if (Math.abs(this.position.y - rc.pos.y) > 2.6) continue;

        const rfx = -Math.sin(rc.heading);
        const rfz = -Math.cos(rc.heading);
        const minDist = carRadius * 2;
        const minDistSq = minDist * minDist;

        for (let s1 = 0; s1 < 2; s1++) {
          const ax = this.position.x + fx * sphereOffsets[s1];
          const az = this.position.z + fz * sphereOffsets[s1];

          for (let s2 = 0; s2 < 2; s2++) {
            const bx = rc.pos.x + rfx * sphereOffsets[s2];
            const bz = rc.pos.z + rfz * sphereOffsets[s2];
            const dx = ax - bx;
            const dz = az - bz;
            const dSq = dx * dx + dz * dz;

            if (dSq < minDistSq && dSq > 0.0001) {
              const d = Math.sqrt(dSq);
              const nx = dx / d;
              const nz = dz / d;
              const pen = (minDist - d) * 0.75;

              this.position.x += nx * pen;
              this.position.z += nz * pen;

              const rvx = rfx * rc.speed;
              const rvz = rfz * rc.speed;
              const relVx = this.velocity.x - rvx;
              const relVz = this.velocity.z - rvz;
              const relVn = relVx * nx + relVz * nz;

              if (relVn < 0) {
                const restitution = 0.5;
                this.velocity.x -= (1 + restitution) * relVn * nx * 0.65;
                this.velocity.z -= (1 + restitution) * relVn * nz * 0.65;
                this.roll += (nx * Math.cos(this.heading) - nz * Math.sin(this.heading)) * 0.04;
              }
            }
          }
        }
      }
    }
  }

  syncMesh() {
    this.mesh.root.position.copy(this.position);
    this._euler.set(this.groundPitch, this.heading, this.groundRoll, 'YXZ');
    this.mesh.root.quaternion.setFromEuler(this._euler);

    // Body suspension tilt
    this.mesh.bodyGroup.rotation.x = this.pitch;
    this.mesh.bodyGroup.rotation.z = this.roll;

    // Wheels
    for (const w of this.mesh.wheels) {
      w.rotation.x = this.wheelSpin;
    }
    for (const p of this.mesh.steerPivots) {
      p.rotation.y = this.steerAngle;
    }

    // Brake lights
    this.mesh.tailMat.color.setHex(this.braking ? 0xff2a2a : 0x7f1d1d);
  }

  getNetworkState() {
    return {
      x: Math.round(this.position.x * 100) / 100,
      y: Math.round(this.position.y * 100) / 100,
      z: Math.round(this.position.z * 100) / 100,
      h: Math.round(this.heading * 1000) / 1000,
      gp: Math.round(this.groundPitch * 1000) / 1000,
      gr: Math.round(this.groundRoll * 1000) / 1000,
      spd: Math.round(this.speed * 10) / 10,
      str: Math.round(this.steerAngle * 100) / 100,
      brk: this.braking ? 1 : 0,
      s: Math.round(this.roadS)
    };
  }
}

export class RemoteCar {
  constructor(scene, id, name, colorHex) {
    this.scene = scene;
    this.id = id;
    this.name = name;
    this.colorHex = colorHex;

    this.mesh = createCarMesh(colorHex, false);
    this.nameSprite = createNameTagSprite(name);
    this.mesh.root.add(this.nameSprite);
    this.scene.add(this.mesh.root);

    this.pos = new THREE.Vector3();
    this.targetPos = new THREE.Vector3();
    this.heading = 0;
    this.targetHeading = 0;
    this.groundPitch = 0;
    this.groundRoll = 0;
    this.speed = 0;
    this.steer = 0;
    this.braking = false;
    this.roadS = 0;
    this.wheelSpin = 0;
    this.lastSeen = performance.now();
    this.hasState = false;
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  pushState(st) {
    this.targetPos.set(st.x, st.y, st.z);
    this.targetHeading = st.h;
    this.groundPitch = st.gp || 0;
    this.groundRoll = st.gr || 0;
    this.speed = st.spd || 0;
    this.steer = st.str || 0;
    this.braking = !!st.brk;
    this.roadS = st.s || 0;
    this.lastSeen = performance.now();

    if (!this.hasState) {
      this.pos.copy(this.targetPos);
      this.heading = this.targetHeading;
      this.hasState = true;
    }
  }

  update(dt) {
    if (!this.hasState) return;

    // Dead-reckoning prediction + exponential smoothing for 60/120fps butteriness
    const fx = -Math.sin(this.targetHeading);
    const fz = -Math.cos(this.targetHeading);
    this.targetPos.x += fx * this.speed * dt * 0.5;
    this.targetPos.z += fz * this.speed * dt * 0.5;

    const alpha = 1 - Math.exp(-12 * dt);
    this.pos.lerp(this.targetPos, alpha);

    // Shortest angle interpolation
    let dH = this.targetHeading - this.heading;
    while (dH > Math.PI) dH -= Math.PI * 2;
    while (dH < -Math.PI) dH += Math.PI * 2;
    this.heading += dH * alpha;

    this.mesh.root.position.copy(this.pos);
    this._euler.set(this.groundPitch, this.heading, this.groundRoll, 'YXZ');
    this.mesh.root.quaternion.setFromEuler(this._euler);

    this.wheelSpin -= (this.speed / 0.36) * dt;
    for (const w of this.mesh.wheels) w.rotation.x = this.wheelSpin;
    for (const p of this.mesh.steerPivots) p.rotation.y = this.steer;
    this.mesh.tailMat.color.setHex(this.braking ? 0xff2a2a : 0x7f1d1d);
  }

  dispose() {
    this.scene.remove(this.mesh.root);
  }
}
