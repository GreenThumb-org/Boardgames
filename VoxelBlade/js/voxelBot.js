// Articulated 3D Voxel Robot builder, animation controller, and harmless voxel shatter.
import * as THREE from 'three';
import { SWING_TYPES } from './combat.js';

const SHARED_BOX = new THREE.BoxGeometry(1, 1, 1);

function makeMaterial(color, emissive = null, emissiveIntensity = 0.0) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.42,
    metalness: 0.28,
    emissive: emissive || 0x000000,
    emissiveIntensity
  });
}

function addVoxel(group, x, y, z, sx, sy, sz, mat) {
  const mesh = new THREE.Mesh(SHARED_BOX, mat);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function createNameSprite(name, accentColor) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 64);

  ctx.fillStyle = 'rgba(10, 16, 28, 0.78)';
  ctx.beginPath();
  ctx.roundRect(16, 12, 224, 40, 12);
  ctx.fill();

  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  ctx.stroke();

  ctx.font = '700 24px Inter, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(String(name || 'Bot').slice(0, 14), 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.position.set(0, 2.28, 0);
  sprite.scale.set(1.5, 0.38, 1);
  return { sprite, tex, canvas, ctx };
}

export class VoxelBotMesh {
  constructor({ id, name, color = '#38bdf8', isLocal = false }) {
    this.id = id;
    this.name = name || 'Bot';
    this.accentHex = color;
    this.isLocal = isLocal;

    this.root = new THREE.Group();
    this.bodyPivot = new THREE.Group();
    this.root.add(this.bodyPivot);

    this._mats = {};
    this._createMaterials(color);
    this._buildLimbs();
    this._buildSword();
    this._buildShieldBubble();

    if (!isLocal) {
      this._nameTag = createNameSprite(this.name, color);
      this.root.add(this._nameTag.sprite);
    } else {
      this._nameTag = null;
    }

    this.limbGroups = {
      head: this.headGroup,
      torso: this.torsoGroup,
      leftArm: this.leftArmGroup,
      rightArm: this.rightArmGroup,
      leftLeg: this.leftLegGroup,
      rightLeg: this.rightLegGroup
    };

    this._walkPhase = 0;
  }

  _createMaterials(accentColor) {
    const accent = new THREE.Color(accentColor);
    const darkerAccent = accent.clone().multiplyScalar(0.55);

    this._mats.chassis = makeMaterial(0x283244);
    this._mats.joint = makeMaterial(0x141a24);
    this._mats.armor = makeMaterial(accent, accent, 0.25);
    this._mats.trim = makeMaterial(darkerAccent);
    this._mats.visor = makeMaterial(0xffffff, accent, 1.35);
    this._mats.core = makeMaterial(0xffffff, accent, 1.15);
    this._mats.hilt = makeMaterial(0x1f2937);
    this._mats.blade = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: accent,
      emissiveIntensity: 1.65,
      roughness: 0.15,
      metalness: 0.1
    });
    this._mats.jet = makeMaterial(0x38bdf8, 0x38bdf8, 1.4);
  }

  setAccentColor(color) {
    if (this.accentHex === color) return;
    this.accentHex = color;
    const c = new THREE.Color(color);
    const dark = c.clone().multiplyScalar(0.55);
    this._mats.armor.color.copy(c);
    this._mats.armor.emissive.copy(c);
    this._mats.trim.color.copy(dark);
    this._mats.visor.emissive.copy(c);
    this._mats.core.emissive.copy(c);
    this._mats.blade.emissive.copy(c);
    if (this._shieldMesh) {
      this._shieldMesh.material.color.copy(c);
    }
    if (this._nameTag) {
      this.root.remove(this._nameTag.sprite);
      this._nameTag.tex.dispose();
      this._nameTag.sprite.material.dispose();
      this._nameTag = createNameSprite(this.name, color);
      this.root.add(this._nameTag.sprite);
    }
  }

  _buildLimbs() {
    // TORSO (pivot at hip height ~0.82)
    this.torsoGroup = new THREE.Group();
    this.torsoGroup.position.set(0, 1.14, 0);
    this.bodyPivot.add(this.torsoGroup);

    // Core block + chest armor + energy core pixel + back jetpack
    addVoxel(this.torsoGroup, 0, 0, 0, 0.56, 0.64, 0.34, this._mats.chassis);
    addVoxel(this.torsoGroup, 0, 0.12, -0.02, 0.62, 0.32, 0.38, this._mats.armor);
    addVoxel(this.torsoGroup, 0, -0.24, 0, 0.44, 0.16, 0.28, this._mats.trim);
    // Chest neon pixel core
    addVoxel(this.torsoGroup, 0, 0.08, -0.21, 0.22, 0.22, 0.06, this._mats.core);
    // Back jetpack voxels
    addVoxel(this.torsoGroup, -0.14, 0.04, 0.22, 0.18, 0.38, 0.14, this._mats.joint);
    addVoxel(this.torsoGroup, 0.14, 0.04, 0.22, 0.18, 0.38, 0.14, this._mats.joint);
    this.jetLeft = addVoxel(this.torsoGroup, -0.14, -0.18, 0.22, 0.12, 0.1, 0.1, this._mats.jet);
    this.jetRight = addVoxel(this.torsoGroup, 0.14, -0.18, 0.22, 0.12, 0.1, 0.1, this._mats.jet);

    // HEAD (pivot at neck y = 1.48)
    this.headGroup = new THREE.Group();
    this.headGroup.position.set(0, 1.50, 0);
    this.bodyPivot.add(this.headGroup);

    addVoxel(this.headGroup, 0, 0.18, 0, 0.42, 0.38, 0.42, this._mats.chassis);
    addVoxel(this.headGroup, 0, 0.34, 0, 0.44, 0.1, 0.44, this._mats.armor);
    // Glowing visor facing -Z
    addVoxel(this.headGroup, 0, 0.19, -0.21, 0.34, 0.12, 0.05, this._mats.visor);
    // Antenna pixel
    addVoxel(this.headGroup, 0.18, 0.43, 0.08, 0.06, 0.14, 0.06, this._mats.core);

    // LEFT ARM (shoulder at x=-0.42, y=1.38)
    this.leftArmGroup = new THREE.Group();
    this.leftArmGroup.position.set(-0.42, 1.38, 0);
    this.bodyPivot.add(this.leftArmGroup);

    addVoxel(this.leftArmGroup, 0, -0.02, 0, 0.22, 0.22, 0.24, this._mats.armor);
    addVoxel(this.leftArmGroup, 0, -0.26, 0, 0.18, 0.34, 0.18, this._mats.chassis);
    addVoxel(this.leftArmGroup, 0, -0.48, -0.04, 0.18, 0.18, 0.2, this._mats.trim);

    // RIGHT ARM (shoulder at x=+0.42, y=1.38)
    this.rightArmGroup = new THREE.Group();
    this.rightArmGroup.position.set(0.42, 1.38, 0);
    this.bodyPivot.add(this.rightArmGroup);

    addVoxel(this.rightArmGroup, 0, -0.02, 0, 0.22, 0.22, 0.24, this._mats.armor);
    addVoxel(this.rightArmGroup, 0, -0.26, 0, 0.18, 0.34, 0.18, this._mats.chassis);
    addVoxel(this.rightArmGroup, 0, -0.48, -0.04, 0.18, 0.18, 0.2, this._mats.trim);

    // LEFT LEG (hip at x=-0.18, y=0.78)
    this.leftLegGroup = new THREE.Group();
    this.leftLegGroup.position.set(-0.18, 0.78, 0);
    this.bodyPivot.add(this.leftLegGroup);

    addVoxel(this.leftLegGroup, 0, -0.22, 0, 0.22, 0.42, 0.24, this._mats.chassis);
    addVoxel(this.leftLegGroup, 0, -0.56, 0, 0.2, 0.34, 0.22, this._mats.armor);
    addVoxel(this.leftLegGroup, 0, -0.73, -0.05, 0.22, 0.1, 0.32, this._mats.joint);

    // RIGHT LEG (hip at x=+0.18, y=0.78)
    this.rightLegGroup = new THREE.Group();
    this.rightLegGroup.position.set(0.18, 0.78, 0);
    this.bodyPivot.add(this.rightLegGroup);

    addVoxel(this.rightLegGroup, 0, -0.22, 0, 0.22, 0.42, 0.24, this._mats.chassis);
    addVoxel(this.rightLegGroup, 0, -0.56, 0, 0.2, 0.34, 0.22, this._mats.armor);
    addVoxel(this.rightLegGroup, 0, -0.73, -0.05, 0.22, 0.1, 0.32, this._mats.joint);
  }

  _buildSword() {
    this.swordGroup = new THREE.Group();
    this.swordGroup.position.set(0, -0.5, -0.08);
    // Point blade forward (-Z) and slightly up
    this.swordGroup.rotation.x = -Math.PI * 0.42;

    addVoxel(this.swordGroup, 0, 0.02, 0, 0.08, 0.26, 0.08, this._mats.hilt);
    addVoxel(this.swordGroup, 0, 0.16, 0, 0.3, 0.07, 0.1, this._mats.armor);
    // Voxel energy blade
    addVoxel(this.swordGroup, 0, 0.88, 0, 0.08, 1.38, 0.12, this._mats.blade);
    this.swordTipMarker = new THREE.Object3D();
    this.swordTipMarker.position.set(0, 1.56, 0);
    this.swordGroup.add(this.swordTipMarker);

    this.rightArmGroup.add(this.swordGroup);
  }

  _buildShieldBubble() {
    const geo = new THREE.BoxGeometry(1.35, 2.05, 1.35);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(this.accentHex),
      wireframe: true,
      transparent: true,
      opacity: 0.45
    });
    this._shieldMesh = new THREE.Mesh(geo, mat);
    this._shieldMesh.position.set(0, 1.02, 0);
    this._shieldMesh.visible = false;
    this.root.add(this._shieldMesh);
  }

  getSwordTipWorldPosition(target = new THREE.Vector3()) {
    this.root.updateMatrixWorld(true);
    return this.swordTipMarker.getWorldPosition(target);
  }

  /**
   * Collects world-space voxel cube descriptors for a single limb (when sliced) or entire bot (when eliminated).
   */
  collectVoxelDebris(region = null) {
    this.root.updateMatrixWorld(true);
    const cubes = [];
    const groups = region
      ? (this.limbGroups[region] ? [this.limbGroups[region]] : [])
      : Object.values(this.limbGroups);

    const pos = new THREE.Vector3();
    const scale = new THREE.Vector3();

    for (const grp of groups) {
      if (!grp || !grp.visible) continue;
      grp.traverse((obj) => {
        if (!obj.isMesh || obj === this._shieldMesh) return;
        obj.getWorldPosition(pos);
        obj.getWorldScale(scale);
        const col = obj.material?.emissiveIntensity > 0.5
          ? obj.material.emissive.getHex()
          : obj.material.color.getHex();
        cubes.push({
          x: pos.x,
          y: pos.y,
          z: pos.z,
          sx: Math.max(0.12, Math.min(0.32, scale.x * 0.75)),
          sy: Math.max(0.12, Math.min(0.32, scale.y * 0.75)),
          sz: Math.max(0.12, Math.min(0.32, scale.z * 0.75)),
          color: col
        });
      });
    }
    return cubes;
  }

  applyLimbVisibility(limbs) {
    if (!limbs) return;
    this.headGroup.visible = !!limbs.head;
    this.torsoGroup.visible = !!limbs.torso;
    this.leftArmGroup.visible = !!limbs.leftArm;
    this.rightArmGroup.visible = !!limbs.rightArm;
    this.leftLegGroup.visible = !!limbs.leftLeg;
    this.rightLegGroup.visible = !!limbs.rightLeg;

    const targetArm = limbs.swordHand === 'left' ? this.leftArmGroup : this.rightArmGroup;
    if (this.swordGroup.parent !== targetArm) {
      targetArm.add(this.swordGroup);
    }
    this.swordGroup.visible = targetArm.visible;
  }

  updatePose({
    dt = 0.016,
    speed = 0,
    grounded = true,
    dashing = false,
    limbs = null,
    swingType = null,
    swingProgress = 0,
    guarding = false,
    staggered = false,
    shielded = false,
    alive = true
  }) {
    this.root.visible = alive;
    if (!alive) return;

    this.applyLimbVisibility(limbs);

    // Shield bubble
    this._shieldMesh.visible = !!shielded;
    if (shielded) {
      this._shieldMesh.rotation.y += dt * 2.5;
    }

    // Jetpack flame voxels
    const jetScale = dashing ? 2.1 : 0.7;
    this.jetLeft.scale.set(0.12, 0.1 * jetScale, 0.1);
    this.jetRight.scale.set(0.12, 0.1 * jetScale, 0.1);

    // One-leg hop offset
    const oneLegged = limbs && ((limbs.leftLeg && !limbs.rightLeg) || (!limbs.leftLeg && limbs.rightLeg));
    if (speed > 0.4 && grounded) {
      this._walkPhase += dt * (oneLegged ? 11.5 : 9.5);
    } else if (grounded) {
      this._walkPhase *= 0.85;
    }

    const hopBounce = oneLegged && speed > 0.4 && grounded
      ? Math.abs(Math.sin(this._walkPhase)) * 0.24
      : (speed > 0.4 && grounded ? Math.abs(Math.sin(this._walkPhase)) * 0.05 : 0);
    this.bodyPivot.position.y = hopBounce;

    // Legs
    const legAmp = grounded ? Math.min(0.65, speed * 0.08) : 0.25;
    if (oneLegged) {
      this.leftLegGroup.rotation.x = Math.sin(this._walkPhase) * 0.32;
      this.rightLegGroup.rotation.x = Math.sin(this._walkPhase) * 0.32;
    } else {
      this.leftLegGroup.rotation.x = Math.sin(this._walkPhase) * legAmp;
      this.rightLegGroup.rotation.x = -Math.sin(this._walkPhase) * legAmp;
    }

    // Torso & arms base idle
    this.torsoGroup.rotation.set(dashing ? 0.24 : 0, 0, 0);
    this.headGroup.rotation.set(0, 0, 0);

    const swordHand = limbs?.swordHand || 'right';
    const activeArm = swordHand === 'left' ? this.leftArmGroup : this.rightArmGroup;
    const offArm = swordHand === 'left' ? this.rightArmGroup : this.leftArmGroup;
    const sideSign = swordHand === 'left' ? -1 : 1;

    // Off-arm swing
    offArm.rotation.set(Math.sin(this._walkPhase) * legAmp * 0.6, 0, -0.15 * sideSign);

    if (staggered) {
      this.torsoGroup.rotation.x = -0.35;
      activeArm.rotation.set(-0.4, 0, 0.6 * sideSign);
      this.swordGroup.rotation.set(-Math.PI * 0.42, 0, 0);
      return;
    }

    if (guarding) {
      // Hold sword diagonally across chest
      this.torsoGroup.rotation.y = -0.22 * sideSign;
      activeArm.rotation.set(-1.05, 0.55 * sideSign, -0.55 * sideSign);
      this.swordGroup.rotation.set(-Math.PI * 0.12, 0, 1.1 * sideSign);
      offArm.rotation.set(-0.7, -0.35 * sideSign, 0.2 * sideSign);
      return;
    }

    if (swingType) {
      const t = Math.max(0, Math.min(1, swingProgress));
      this.swordGroup.rotation.set(-Math.PI * 0.42, 0, 0);

      if (swingType === SWING_TYPES.LEFT) {
        const sweep = 1.25 - t * 2.5;
        this.torsoGroup.rotation.y = sweep * 0.35;
        activeArm.rotation.set(-1.35, -sweep, -0.35 * sideSign);
      } else if (swingType === SWING_TYPES.RIGHT) {
        const sweep = -1.25 + t * 2.5;
        this.torsoGroup.rotation.y = sweep * 0.35;
        activeArm.rotation.set(-1.35, -sweep, 0.35 * sideSign);
      } else {
        // Overhead chop
        const pitch = -2.65 + t * 2.2;
        this.torsoGroup.rotation.x = -0.15 + t * 0.32;
        activeArm.rotation.set(pitch, 0, 0.08 * sideSign);
      }
      return;
    }

    // Combat ready stance
    activeArm.rotation.set(-0.55 + Math.sin(this._walkPhase) * 0.1, 0.18 * sideSign, 0.22 * sideSign);
    this.swordGroup.rotation.set(-Math.PI * 0.42, 0, 0);
  }

  dispose() {
    if (this._nameTag) {
      this._nameTag.tex.dispose();
      this._nameTag.sprite.material.dispose();
    }
    for (const mat of Object.values(this._mats)) {
      mat.dispose();
    }
    if (this._shieldMesh) {
      this._shieldMesh.geometry.dispose();
      this._shieldMesh.material.dispose();
    }
  }
}
