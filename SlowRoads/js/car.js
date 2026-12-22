import * as THREE from 'three';
import { ROAD_WIDTH } from './road.js';
import {
  RESET_COOLDOWN_S,
  POST_RESET_GRACE_S,
  MIN_CRUISE_SPEED_MS,
  DEFAULT_CRUISE_SPEED_MS,
  lerpAngleRad,
  stepKeyboardSteer,
  stepPedalsAndCruise
} from './drivingMath.js';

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
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.35, metalness: 0.6 });
  const rim = new THREE.Mesh(rimGeo, rimMat);
  group.add(rim);

  return group;
}

function createContactShadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.48)');
  grad.addColorStop(0.65, 'rgba(0, 0, 0, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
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
  sprite.position.set(0, 2.25, 0);
  return sprite;
}

export function createCarMesh(colorHex = '#d9534f', withLights = false) {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const paintMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    roughness: 0.32,
    metalness: 0.28
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.12,
    metalness: 0.72
  });
  const darkMat = new THREE.MeshLambertMaterial({ color: 0x181e29 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.35 });

  // Ground contact shadow blob beneath chassis
  const shadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false
  });
  const contactShadow = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 4.7), shadowMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.set(0, 0.03, 0);
  root.add(contactShadow);

  // Sculpted sports-tourer main lower body
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.88, 0.46, 4.22), paintMat);
  chassis.position.set(0, 0.52, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  bodyGroup.add(chassis);

  // Side skirts & dark lower sill
  const sill = new THREE.Mesh(new THREE.BoxGeometry(1.92, 0.14, 3.9), darkMat);
  sill.position.set(0, 0.29, 0);
  bodyGroup.add(sill);

  // Sloped nose / hood
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.2, 1.48), paintMat);
  hood.position.set(0, 0.77, -1.32);
  hood.rotation.x = 0.095;
  hood.castShadow = true;
  bodyGroup.add(hood);

  // Front splitter & intake grille
  const splitter = new THREE.Mesh(new THREE.BoxGeometry(1.94, 0.1, 0.32), darkMat);
  splitter.position.set(0, 0.25, -2.06);
  bodyGroup.add(splitter);

  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.2, 0.08), darkMat);
  grille.position.set(0, 0.45, -2.12);
  bodyGroup.add(grille);

  // Rear deck & diffuser
  const rearDeck = new THREE.Mesh(new THREE.BoxGeometry(1.78, 0.18, 0.92), paintMat);
  rearDeck.position.set(0, 0.8, 1.56);
  rearDeck.rotation.x = -0.05;
  rearDeck.castShadow = true;
  bodyGroup.add(rearDeck);

  const diffuser = new THREE.Mesh(new THREE.BoxGeometry(1.86, 0.16, 0.24), darkMat);
  diffuser.position.set(0, 0.28, 2.06);
  bodyGroup.add(diffuser);

  // Flared wheel arches (4)
  const archGeo = new THREE.BoxGeometry(0.18, 0.28, 0.86);
  for (const ax of [-0.91, 0.91]) {
    for (const az of [-1.32, 1.32]) {
      const arch = new THREE.Mesh(archGeo, paintMat);
      arch.position.set(ax, 0.62, az);
      arch.castShadow = true;
      bodyGroup.add(arch);
    }
  }

  // Fastback cabin greenhouse + roof + A/B/C pillars
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.1, 1.42), paintMat);
  roof.position.set(0, 1.28, 0.2);
  roof.castShadow = true;
  bodyGroup.add(roof);

  const glassCabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.38, 1.65), glassMat);
  glassCabin.position.set(0, 1.07, 0.18);
  bodyGroup.add(glassCabin);

  // Sloped windshield
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.46, 0.08, 0.82), glassMat);
  windshield.position.set(0, 1.07, -0.78);
  windshield.rotation.x = 0.56;
  bodyGroup.add(windshield);

  // Sloped fastback rear glass
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 0.92), glassMat);
  rearGlass.position.set(0, 1.08, 1.12);
  rearGlass.rotation.x = -0.46;
  bodyGroup.add(rearGlass);

  // A, B, C pillars (painted frames on left/right)
  const aPillarGeo = new THREE.BoxGeometry(0.08, 0.09, 0.84);
  const bPillarGeo = new THREE.BoxGeometry(0.07, 0.42, 0.12);
  const cPillarGeo = new THREE.BoxGeometry(0.1, 0.1, 0.92);
  for (const side of [-1, 1]) {
    const aP = new THREE.Mesh(aPillarGeo, paintMat);
    aP.position.set(side * 0.72, 1.08, -0.77);
    aP.rotation.x = 0.56;
    bodyGroup.add(aP);

    const bP = new THREE.Mesh(bPillarGeo, darkMat);
    bP.position.set(side * 0.75, 1.07, 0.15);
    bodyGroup.add(bP);

    const cP = new THREE.Mesh(cPillarGeo, paintMat);
    cP.position.set(side * 0.71, 1.09, 1.11);
    cP.rotation.x = -0.46;
    bodyGroup.add(cP);

    // Side mirrors
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.14), paintMat);
    mirror.position.set(side * 0.94, 0.9, -0.52);
    bodyGroup.add(mirror);
  }

  // Rear spoiler lip
  const spoiler = new THREE.Mesh(new THREE.BoxGeometry(1.68, 0.07, 0.22), trimMat);
  spoiler.position.set(0, 0.94, 2.02);
  spoiler.rotation.x = -0.14;
  spoiler.castShadow = true;
  bodyGroup.add(spoiler);

  // Glowing LED Headlight bars
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  const headGeo = new THREE.BoxGeometry(0.4, 0.1, 0.08);
  const hlLeft = new THREE.Mesh(headGeo, headMat);
  hlLeft.position.set(-0.62, 0.58, -2.12);
  const hlRight = new THREE.Mesh(headGeo, headMat);
  hlRight.position.set(0.62, 0.58, -2.12);
  bodyGroup.add(hlLeft, hlRight);

  // Translucent additive headlight cones attached regardless of withLights
  const coneGeo = new THREE.ConeGeometry(2.3, 14, 14, 1, true);
  coneGeo.translate(0, -7, 0);
  coneGeo.rotateX(Math.PI / 2);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xfff6d6,
    transparent: true,
    opacity: 0.14,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide
  });
  const headConeLeft = new THREE.Mesh(coneGeo, coneMat);
  headConeLeft.position.set(-0.62, 0.56, -2.14);
  headConeLeft.rotation.x = -0.05;
  headConeLeft.visible = false;

  const headConeRight = new THREE.Mesh(coneGeo, coneMat);
  headConeRight.position.set(0.62, 0.56, -2.14);
  headConeRight.rotation.x = -0.05;
  headConeRight.visible = false;
  bodyGroup.add(headConeLeft, headConeRight);

  // Tail / Brake LED light bar
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x7f1d1d });
  const tailGeo = new THREE.BoxGeometry(0.44, 0.1, 0.08);
  const tlLeft = new THREE.Mesh(tailGeo, tailMat);
  tlLeft.position.set(-0.62, 0.62, 2.12);
  const tlRight = new THREE.Mesh(tailGeo, tailMat);
  tlRight.position.set(0.62, 0.62, 2.12);
  bodyGroup.add(tlLeft, tlRight);

  // Roof-rack + glowing delivery parcel crate (cargo indicator prop)
  const cargoMesh = new THREE.Group();
  cargoMesh.position.set(0, 1.34, 0.22);
  const rackMat = new THREE.MeshLambertMaterial({ color: 0x1e293b });
  const bar1 = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.05, 0.07), rackMat);
  bar1.position.set(0, 0.02, -0.34);
  const bar2 = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.05, 0.07), rackMat);
  bar2.position.set(0, 0.02, 0.34);

  const crateMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xd97706,
    emissiveIntensity: 0.42,
    roughness: 0.4,
    metalness: 0.1
  });
  const crate = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.4, 0.72), crateMat);
  crate.position.set(0, 0.24, 0);
  crate.castShadow = true;

  const strapMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
  const strap = new THREE.Mesh(new THREE.BoxGeometry(0.79, 0.08, 0.14), strapMat);
  strap.position.set(0, 0.28, 0);

  cargoMesh.add(bar1, bar2, crate, strap);
  cargoMesh.visible = false;
  bodyGroup.add(cargoMesh);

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
    headConeLeft,
    headConeRight,
    cargoMesh,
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

    // Physics state
    this.position = new THREE.Vector3(0, 0, 0);
    this.velocity = new THREE.Vector3(0, 0, 0);
    this.heading = 0; // 0 = facing -Z
    this.yawRate = 0;
    this.speed = 0;   // signed forward speed (m/s)
    this.lateralSpeed = 0;
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.verticalVel = 0;
    this.grounded = true;
    this.justLandedImpact = 0;

    // Keyboard-fit progressive steering & pedal state
    this.steerState = {
      steerAxis: 0,
      steerAngle: 0,
      holdTime: 0
    };
    this.pedalState = {
      throttlePedal: 0,
      brakePedal: 0,
      cruiseActive: false,
      cruiseSpeed: DEFAULT_CRUISE_SPEED_MS,
      postResetGrace: 0
    };
    this.resetCooldown = 0;

    // Suspension visual smoothing
    this.pitch = 0;
    this.roll = 0;
    this.groundPitch = 0;
    this.groundRoll = 0;

    // Sub-step render interpolation state (eliminates 60/144Hz fixed-timestep judder)
    this._prevPos = new THREE.Vector3();
    this._prevHeading = 0;
    this._prevGroundPitch = 0;
    this._prevGroundRoll = 0;
    this._prevPitch = 0;
    this._prevRoll = 0;
    this._prevWheelSpin = 0;
    this._prevSteerAngle = 0;

    this.renderPosition = new THREE.Vector3();
    this.renderHeading = 0;
    this.renderGroundPitch = 0;
    this.renderGroundRoll = 0;

    // Road & mission state
    this.roadS = 0;
    this.offRoad = false;
    this.headlightsOn = false;
    this.braking = false;
    this.carryingCargo = false;

    // Rechargeable Turbo Boost
    this.boostFuel = 1;
    this.boosting = false;

    // Tuning constants (silky grand tourer feel)
    this.maxSpeed = 46;       // ~165 km/h
    this.boostMaxSpeed = 54;  // ~194 km/h
    this.reverseMax = 14;     // ~50 km/h
    this.accelForce = 18.8;
    this.brakeForce = 31.0;
    this.dragCoeff = 0.0078;
    this.rollingResist = 1.55;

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
    if (this.mesh.headConeLeft) this.mesh.headConeLeft.visible = this.headlightsOn;
    if (this.mesh.headConeRight) this.mesh.headConeRight.visible = this.headlightsOn;
    this.mesh.headMat.color.setHex(this.headlightsOn ? 0xffffff : 0xfff8dc);
  }

  setCarryingCargo(on) {
    this.carryingCargo = !!on;
    if (this.mesh.cargoMesh) {
      this.mesh.cargoMesh.visible = this.carryingCargo;
    }
  }

  toggleCruiseControl() {
    if (this.pedalState.cruiseActive) {
      this.pedalState.cruiseActive = false;
      return { active: false, speedKmh: 0 };
    }
    const targetMs = this.speed >= MIN_CRUISE_SPEED_MS
      ? Math.min(this.maxSpeed, this.speed)
      : DEFAULT_CRUISE_SPEED_MS;
    this.pedalState.cruiseSpeed = targetMs;
    this.pedalState.cruiseActive = true;
    return { active: true, speedKmh: Math.round(targetMs * 3.6) };
  }

  get cruiseActive() {
    return this.pedalState.cruiseActive;
  }

  get cruiseSpeedKmh() {
    return Math.round(this.pedalState.cruiseSpeed * 3.6);
  }

  _snapInterpolationState() {
    this._prevPos.copy(this.position);
    this._prevHeading = this.heading;
    this._prevGroundPitch = this.groundPitch;
    this._prevGroundRoll = this.groundRoll;
    this._prevPitch = this.pitch;
    this._prevRoll = this.roll;
    this._prevWheelSpin = this.wheelSpin;
    this._prevSteerAngle = this.steerAngle;

    this.renderPosition.copy(this.position);
    this.renderHeading = this.heading;
    this.renderGroundPitch = this.groundPitch;
    this.renderGroundRoll = this.groundRoll;
  }

  /**
   * Places car cleanly back onto the road centerline at zero velocity.
   * When targetS === null (manual player reset), enforces cooldown and projects
   * perpendicular to current position without advancing s forward (preventing reset-spam speed exploit).
   */
  resetToRoad(targetS = null) {
    const isManualReset = targetS === null;
    if (isManualReset && this.resetCooldown > 0) {
      return false;
    }

    let s;
    if (!isManualReset) {
      s = Math.max(0, Number(targetS) || 0);
    } else {
      const near = this.road.getNearestRoadInfo(this.position.x, this.position.z);
      s = near && near.sample ? Math.max(0, near.s) : Math.max(0, this.roadS);
    }

    this.road.ensureGeneratedAhead(s + 400);
    const samp = this.road.getSampleAtDistance(s);
    const y = this.road.getTerrainHeight(samp.x, samp.z) + 0.08;

    this.position.set(samp.x, y, samp.z);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.lateralSpeed = 0;
    this.verticalVel = 0;
    this.yawRate = 0;
    this.grounded = true;
    this.boosting = false;
    this.braking = false;
    this.offRoad = false;

    this.steerAngle = 0;
    this.steerState.steerAxis = 0;
    this.steerState.steerAngle = 0;
    this.steerState.holdTime = 0;

    this.pedalState.throttlePedal = 0;
    this.pedalState.brakePedal = 0;
    this.pedalState.cruiseActive = false;

    if (isManualReset) {
      this.resetCooldown = RESET_COOLDOWN_S;
      this.pedalState.postResetGrace = POST_RESET_GRACE_S;
    } else {
      this.resetCooldown = 0;
      this.pedalState.postResetGrace = 0;
    }

    this.pitch = 0;
    this.roll = 0;
    this.heading = Math.atan2(-samp.tx, -samp.tz);
    this.roadS = samp.s;

    this._snapInterpolationState();
    this.syncMesh(1);
    return true;
  }

  teleportTo(x, z, heading) {
    const y = this.road.getTerrainHeight(x, z) + 0.1;
    this.position.set(x, y, z);
    this.velocity.set(0, 0, 0);
    this.speed = 0;
    this.lateralSpeed = 0;
    this.verticalVel = 0;
    this.yawRate = 0;
    this.boosting = false;
    this.pedalState.throttlePedal = 0;
    this.pedalState.brakePedal = 0;
    this.pedalState.cruiseActive = false;
    this.steerState.steerAxis = 0;
    this.steerState.steerAngle = 0;
    this.steerAngle = 0;
    this.heading = heading;
    this._snapInterpolationState();
    this.syncMesh(1);
  }

  step(dt, input, terrain = null, remoteCars = null) {
    // Capture previous physics frame for sub-step render interpolation
    this._prevPos.copy(this.position);
    this._prevHeading = this.heading;
    this._prevGroundPitch = this.groundPitch;
    this._prevGroundRoll = this.groundRoll;
    this._prevPitch = this.pitch;
    this._prevRoll = this.roll;
    this._prevWheelSpin = this.wheelSpin;
    this._prevSteerAngle = this.steerAngle;

    if (this.resetCooldown > 0) {
      this.resetCooldown = Math.max(0, this.resetCooldown - dt);
    }

    const rawThrottle = input.throttle; // -1..1
    const steerInput = input.steer;     // -1..1 (positive = left)
    const handbrake = !!input.handbrake;
    const wantBoost = !!input.boost;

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
      this.offRoad = roadInfo.dist > ROAD_WIDTH * 0.5 + 0.85;
    }

    // Smooth pedals & optional Cruise Control
    const pedals = stepPedalsAndCruise(
      this.pedalState,
      rawThrottle,
      handbrake,
      vForward,
      this.maxSpeed,
      dt
    );

    // Boost fuel & state management
    const canStartBoost = this.boosting ? this.boostFuel > 0.001 : this.boostFuel >= 0.04;
    if (wantBoost && pedals.throttlePedal > 0.05 && !handbrake && canStartBoost) {
      this.boosting = true;
      this.boostFuel = Math.max(0, this.boostFuel - 0.30 * dt);
      if (this.boostFuel <= 0) {
        this.boosting = false;
      }
    } else {
      this.boosting = false;
      this.boostFuel = Math.min(1, this.boostFuel + 0.15 * dt);
    }

    const effectiveMaxSpeed = this.boosting ? this.boostMaxSpeed : this.maxSpeed;
    const effectiveAccel = this.boosting ? this.accelForce * 1.38 : this.accelForce;

    // Keyboard-fit progressive steering
    this.steerAngle = stepKeyboardSteer(
      this.steerState,
      steerInput,
      vForward,
      { handbrake, offRoad: this.offRoad },
      dt
    );

    // Longitudinal acceleration / braking from smooth pedals
    this.braking = false;
    let accel = 0;
    if (pedals.throttlePedal > 0.005) {
      if (vForward < -0.9) {
        accel = this.brakeForce * pedals.throttlePedal;
        this.braking = true;
      } else if (vForward < effectiveMaxSpeed) {
        const topEndCurve = 1 - Math.pow(Math.max(0, vForward) / effectiveMaxSpeed, 2.25);
        accel = pedals.throttlePedal * effectiveAccel * topEndCurve;
      }
    } else if (pedals.brakePedal > 0.005) {
      if (vForward > 0.8) {
        accel = -this.brakeForce * pedals.brakePedal;
        this.braking = true;
      } else if (rawThrottle < -0.01 && vForward > -this.reverseMax) {
        accel = -pedals.brakePedal * this.accelForce * 0.62;
      }
    }

    if (handbrake) {
      this.braking = true;
      accel -= Math.sign(vForward) * 25.0;
    }

    // Subtle realistic gravity slope effect with uphill torque assist so climbs stay smooth
    const slopeGravity = -Math.sin(this.groundPitch) * 5.2;
    const uphillAssist = pedals.throttlePedal > 0.1 && this.groundPitch > 0.01
      ? Math.sin(this.groundPitch) * 4.2 * pedals.throttlePedal
      : 0;

    // Rolling resistance + aerodynamic drag + offroad resistance
    const resistMult = this.offRoad ? 2.15 : 1.0;
    const drag = -vForward * Math.abs(vForward) * this.dragCoeff * resistMult;
    const rollRes = Math.abs(vForward) > 0.05 ? -Math.sign(vForward) * this.rollingResist * resistMult : 0;

    vForward += (accel + slopeGravity + uphillAssist + drag + rollRes) * dt;
    if (pedals.throttlePedal < 0.01 && pedals.brakePedal < 0.01 && Math.abs(vForward) < 0.12 && !handbrake) {
      vForward = 0;
    }

    // Smooth rotational inertia & bicycle-model yaw with subtle caster self-alignment
    const wheelbase = 2.66;
    const absSpeed = Math.abs(vForward);
    let desiredYawRate = 0;
    if (absSpeed > 0.2) {
      const turnRadiusFactor = Math.tan(this.steerAngle) / wheelbase;
      const dirScale = vForward >= 0 ? 1.0 : 0.84;
      desiredYawRate = vForward * turnRadiusFactor * (handbrake ? 1.32 : 1.0) * dirScale;

      // Natural caster self-aligning effect damps fish-tail oscillations on keyboard
      if (!handbrake && absSpeed > 3.0) {
        desiredYawRate -= vLateral * 0.024;
      }
    }

    const yawSmooth = 1 - Math.exp(-16.0 * dt);
    this.yawRate += (desiredYawRate - this.yawRate) * yawSmooth;
    if (absSpeed <= 0.2 && Math.abs(this.yawRate) < 1e-4) {
      this.yawRate = 0;
    }
    this.heading += this.yawRate * dt;

    // Recompute basis after heading update
    const nfx = -Math.sin(this.heading);
    const nfz = -Math.cos(this.heading);
    const nrx = Math.cos(this.heading);
    const nrz = -Math.sin(this.heading);

    // Lateral grip (planted on asphalt, playful drift on handbrake or offroad)
    const grip = handbrake ? 2.3 : (this.offRoad ? 6.2 : 13.0);
    vLateral *= Math.exp(-grip * dt);

    this.velocity.x = nfx * vForward + nrx * vLateral;
    this.velocity.z = nfz * vForward + nrz * vLateral;
    this.speed = vForward;
    this.lateralSpeed = vLateral;

    // Integrate XZ position
    this.position.x += this.velocity.x * dt;
    this.position.z += this.velocity.z * dt;

    // Terrain height & normal sampling (center + 4 suspension points)
    const hCenter = this.road.getTerrainHeight(this.position.x, this.position.z);
    const hFront = this.road.getTerrainHeight(this.position.x + nfx * 1.45, this.position.z + nfz * 1.45);
    const hRear = this.road.getTerrainHeight(this.position.x - nfx * 1.45, this.position.z - nfz * 1.45);
    const hLeft = this.road.getTerrainHeight(this.position.x - nrx * 0.92, this.position.z - nrz * 0.92);
    const hRight = this.road.getTerrainHeight(this.position.x + nrx * 0.92, this.position.z + nrz * 0.92);

    const targetY = (hCenter * 2 + hFront + hRear) * 0.25 + 0.06;

    // Gravity & natural ramp launch / cushioned suspension landing
    const wasGrounded = this.grounded;
    const prevY = this.position.y;
    if (this.position.y > targetY + 0.14) {
      this.verticalVel -= 22.0 * dt;
      this.position.y += this.verticalVel * dt;
      this.grounded = false;
      if (this.position.y <= targetY) {
        const impactSpeed = Math.abs(this.verticalVel);
        this.position.y = targetY;
        this.verticalVel = 0;
        this.grounded = true;
        if (!wasGrounded && impactSpeed > 2.8) {
          this.justLandedImpact = Math.max(this.justLandedImpact, Math.min(1, impactSpeed / 14));
          this.pitch -= Math.min(0.06, impactSpeed * 0.004);
        }
      }
    } else {
      const suspAlpha = 1 - Math.exp(-26 * dt);
      const nextY = this.position.y + (targetY - this.position.y) * suspAlpha;
      this.verticalVel = (nextY - prevY) / Math.max(dt, 0.0001);
      this.position.y = nextY;
      this.grounded = true;
    }

    // Smooth terrain pitch & roll
    const targetGroundPitch = Math.atan2(hFront - hRear, 2.9);
    const targetGroundRoll = Math.atan2(hLeft - hRight, 1.84);
    const groundFilter = 1 - Math.exp(-15 * dt);
    this.groundPitch += (targetGroundPitch - this.groundPitch) * groundFilter;
    this.groundRoll += (targetGroundRoll - this.groundRoll) * groundFilter;

    // Smooth suspension body pitch & roll from accel/cornering
    const targetBodyPitch = -accel * 0.0019;
    const targetBodyRoll = -this.steerAngle * Math.min(1, absSpeed / 24) * 0.13;
    const bodyFilter = 1 - Math.exp(-11 * dt);
    this.pitch += (targetBodyPitch - this.pitch) * bodyFilter;
    this.roll += (targetBodyRoll - this.roll) * bodyFilter;

    // Environment & car-to-car collisions
    this._resolveCollisions(terrain, remoteCars);

    // Spin wheels
    this.wheelSpin -= (vForward / 0.36) * dt;

    this.renderPosition.copy(this.position);
    this.renderHeading = this.heading;
    this.renderGroundPitch = this.groundPitch;
    this.renderGroundRoll = this.groundRoll;
  }

  consumeLandingImpact() {
    const val = this.justLandedImpact;
    this.justLandedImpact = 0;
    return val;
  }

  _resolveCollisions(terrain, remoteCars) {
    const fx = -Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    const sphereOffsets = [1.1, -1.1];
    const carRadius = 1.05;

    // 1. Environment props (trees, rocks, landmarks)
    if (terrain) {
      const colliders = terrain.getNearbyColliders(this.position.x, this.position.z);
      for (let c = 0; c < colliders.length; c++) {
        const col = colliders[c];
        if (this.position.y > col.y + 4.5) continue;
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
              const restitution = 0.32;
              this.velocity.x -= (1 + restitution) * vn * nx;
              this.velocity.z -= (1 + restitution) * vn * nz;
              this.velocity.multiplyScalar(0.84);
              this.pitch += Math.min(0.07, Math.abs(vn) * 0.0035);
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

  /**
   * Synchronizes Three.js car mesh using sub-step interpolation factor alpha in [0..1].
   */
  syncMesh(alpha = 1) {
    const t = Math.max(0, Math.min(1, Number(alpha) ?? 1));

    this.renderPosition.lerpVectors(this._prevPos, this.position, t);
    this.renderHeading = lerpAngleRad(this._prevHeading, this.heading, t);
    this.renderGroundPitch = this._prevGroundPitch + (this.groundPitch - this._prevGroundPitch) * t;
    this.renderGroundRoll = this._prevGroundRoll + (this.groundRoll - this._prevGroundRoll) * t;

    const rPitch = this._prevPitch + (this.pitch - this._prevPitch) * t;
    const rRoll = this._prevRoll + (this.roll - this._prevRoll) * t;
    const rSpin = this._prevWheelSpin + (this.wheelSpin - this._prevWheelSpin) * t;
    const rSteer = this._prevSteerAngle + (this.steerAngle - this._prevSteerAngle) * t;

    this.mesh.root.position.copy(this.renderPosition);
    this._euler.set(this.renderGroundPitch, this.renderHeading, this.renderGroundRoll, 'YXZ');
    this.mesh.root.quaternion.setFromEuler(this._euler);

    // Body suspension tilt
    this.mesh.bodyGroup.rotation.x = rPitch;
    this.mesh.bodyGroup.rotation.z = rRoll;

    // Wheels
    for (const w of this.mesh.wheels) {
      w.rotation.x = rSpin;
    }
    for (const p of this.mesh.steerPivots) {
      p.rotation.y = rSteer;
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
      hl: this.headlightsOn ? 1 : 0,
      cgo: this.carryingCargo ? 1 : 0,
      s: Math.round(this.roadS)
    };
  }

  dispose() {
    this.scene.remove(this.mesh.root);
    const disposed = new Set();
    this.mesh.root.traverse((obj) => {
      if (obj.geometry && !disposed.has(obj.geometry)) {
        disposed.add(obj.geometry);
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const mat of mats) {
          if (mat.map && !disposed.has(mat.map)) {
            disposed.add(mat.map);
            mat.map.dispose();
          }
          if (!disposed.has(mat)) {
            disposed.add(mat);
            mat.dispose();
          }
        }
      }
    });
  }
}

const MAX_EXTRAPOLATION_AGE_S = 0.35;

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
    this.headlightsOn = false;
    this.carryingCargo = false;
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
    this.headlightsOn = !!st.hl;
    this.carryingCargo = !!st.cgo;
    this.roadS = st.s || 0;
    this.lastSeen = performance.now();

    if (this.mesh.headConeLeft) this.mesh.headConeLeft.visible = this.headlightsOn;
    if (this.mesh.headConeRight) this.mesh.headConeRight.visible = this.headlightsOn;
    this.mesh.headMat.color.setHex(this.headlightsOn ? 0xffffff : 0xfff8dc);
    if (this.mesh.cargoMesh) this.mesh.cargoMesh.visible = this.carryingCargo;

    if (!this.hasState) {
      this.pos.copy(this.targetPos);
      this.heading = this.targetHeading;
      this.hasState = true;
    }
  }

  update(dt) {
    if (!this.hasState) return;

    const packetAgeSec = (performance.now() - this.lastSeen) / 1000;

    if (packetAgeSec <= MAX_EXTRAPOLATION_AGE_S) {
      const fx = -Math.sin(this.targetHeading);
      const fz = -Math.cos(this.targetHeading);
      this.targetPos.x += fx * this.speed * dt * 0.5;
      this.targetPos.z += fz * this.speed * dt * 0.5;
    } else {
      this.speed *= Math.exp(-6.0 * dt);
      if (Math.abs(this.speed) < 0.05) this.speed = 0;
    }

    const alpha = 1 - Math.exp(-12 * dt);
    this.pos.lerp(this.targetPos, alpha);
    this.heading = lerpAngleRad(this.heading, this.targetHeading, alpha);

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
    this.mesh.root.traverse((obj) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        if (obj.material.map) obj.material.map.dispose();
        obj.material.dispose();
      }
    });
  }
}
