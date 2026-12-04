import * as THREE from 'three';

export class WorldMarkers {
  constructor(scene) {
    this.scene = scene;

    // 1. Amber Pickup Marker (crate hologram + 14m ring + tall beacon)
    this.pickupGroup = new THREE.Group();
    this.pickupGroup.visible = false;

    const pickupRingGeo = new THREE.RingGeometry(13.25, 14.0, 56);
    pickupRingGeo.rotateX(-Math.PI / 2);
    this.pickupRingMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.pickupRing = new THREE.Mesh(pickupRingGeo, this.pickupRingMat);
    this.pickupRing.position.y = 0.28;
    this.pickupGroup.add(this.pickupRing);

    const pickupInnerGeo = new THREE.RingGeometry(4.2, 4.6, 36);
    pickupInnerGeo.rotateX(-Math.PI / 2);
    const pickupInnerMat = new THREE.MeshBasicMaterial({
      color: 0xfde68a,
      transparent: true,
      opacity: 0.45,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const pickupInner = new THREE.Mesh(pickupInnerGeo, pickupInnerMat);
    pickupInner.position.y = 0.26;
    this.pickupGroup.add(pickupInner);

    const pickupBeamGeo = new THREE.CylinderGeometry(0.45, 1.35, 145, 16, 1, true);
    pickupBeamGeo.translate(0, 72.5, 0);
    const pickupBeamMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const pickupBeam = new THREE.Mesh(pickupBeamGeo, pickupBeamMat);
    this.pickupGroup.add(pickupBeam);

    // Floating holographic parcel crate + diamond frame
    this.pickupHolo = new THREE.Group();
    this.pickupHolo.position.y = 3.6;

    const crateGeo = new THREE.BoxGeometry(1.9, 1.9, 1.9);
    const crateMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.65
    });
    const crateMesh = new THREE.Mesh(crateGeo, crateMat);
    this.pickupHolo.add(crateMesh);

    const wireGeo = new THREE.BoxGeometry(2.35, 2.35, 2.35);
    const wireMat = new THREE.MeshBasicMaterial({
      color: 0xfef3c7,
      wireframe: true,
      transparent: true,
      opacity: 0.8
    });
    const wireMesh = new THREE.Mesh(wireGeo, wireMat);
    this.pickupHolo.add(wireMesh);

    this.pickupGroup.add(this.pickupHolo);
    this.scene.add(this.pickupGroup);

    // 2. Emerald Delivery Marker (destination chevron + 16m ring + tall beacon)
    this.deliveryGroup = new THREE.Group();
    this.deliveryGroup.visible = false;

    const deliveryRingGeo = new THREE.RingGeometry(15.2, 16.0, 56);
    deliveryRingGeo.rotateX(-Math.PI / 2);
    this.deliveryRingMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    this.deliveryRing = new THREE.Mesh(deliveryRingGeo, this.deliveryRingMat);
    this.deliveryRing.position.y = 0.28;
    this.deliveryGroup.add(this.deliveryRing);

    const deliveryInnerGeo = new THREE.RingGeometry(10.6, 11.15, 24);
    deliveryInnerGeo.rotateX(-Math.PI / 2);
    const deliveryInnerMat = new THREE.MeshBasicMaterial({
      color: 0x6ee7b7,
      transparent: true,
      opacity: 0.5,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const deliveryInner = new THREE.Mesh(deliveryInnerGeo, deliveryInnerMat);
    deliveryInner.position.y = 0.26;
    this.deliveryGroup.add(deliveryInner);

    const deliveryBeamGeo = new THREE.CylinderGeometry(0.55, 1.5, 155, 16, 1, true);
    deliveryBeamGeo.translate(0, 77.5, 0);
    const deliveryBeamMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      depthWrite: false
    });
    const deliveryBeam = new THREE.Mesh(deliveryBeamGeo, deliveryBeamMat);
    this.deliveryGroup.add(deliveryBeam);

    // Floating emerald destination chevron / crystal
    this.deliveryHolo = new THREE.Group();
    this.deliveryHolo.position.y = 4.2;

    const chevMat = new THREE.MeshBasicMaterial({
      color: 0x34d399,
      transparent: true,
      opacity: 0.82
    });
    const barGeo = new THREE.BoxGeometry(1.75, 0.42, 0.42);
    const leftArm = new THREE.Mesh(barGeo, chevMat);
    leftArm.position.set(-0.56, 0.45, 0);
    leftArm.rotation.z = -Math.PI / 4;
    const rightArm = new THREE.Mesh(barGeo, chevMat);
    rightArm.position.set(0.56, 0.45, 0);
    rightArm.rotation.z = Math.PI / 4;

    const coreGeo = new THREE.OctahedronGeometry(0.95, 0);
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xa7f3d0,
      wireframe: true,
      transparent: true,
      opacity: 0.85
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    coreMesh.position.y = -0.8;

    this.deliveryHolo.add(leftArm, rightArm, coreMesh);
    this.deliveryGroup.add(this.deliveryHolo);
    this.scene.add(this.deliveryGroup);
  }

  update(missionSnapshot, elapsedSec = 0) {
    if (!missionSnapshot || missionSnapshot.phase === 'completed') {
      this.pickupGroup.visible = false;
      this.deliveryGroup.visible = false;
      return;
    }

    const pulse = 1 + Math.sin(elapsedSec * 3.4) * 0.045;
    const alphaPulse = 0.56 + 0.26 * (0.5 + 0.5 * Math.sin(elapsedSec * 3.4));

    if (missionSnapshot.phase === 'pickup' && missionSnapshot.pickup) {
      const p = missionSnapshot.pickup;
      this.pickupGroup.position.set(p.x, p.y, p.z);
      this.pickupGroup.visible = true;
      this.deliveryGroup.visible = false;

      this.pickupHolo.position.y = 3.6 + Math.sin(elapsedSec * 2.4) * 0.55;
      this.pickupHolo.rotation.y = elapsedSec * 1.15;
      this.pickupRing.scale.setScalar(pulse);
      this.pickupRingMat.opacity = alphaPulse;
    } else if (missionSnapshot.phase === 'delivery' && missionSnapshot.dropoff) {
      const d = missionSnapshot.dropoff;
      this.deliveryGroup.position.set(d.x, d.y, d.z);
      this.deliveryGroup.visible = true;
      this.pickupGroup.visible = false;

      this.deliveryHolo.position.y = 4.2 + Math.sin(elapsedSec * 2.6) * 0.55;
      this.deliveryHolo.rotation.y = elapsedSec * 1.25;
      this.deliveryRing.scale.setScalar(pulse);
      this.deliveryRingMat.opacity = alphaPulse;
    } else {
      this.pickupGroup.visible = false;
      this.deliveryGroup.visible = false;
    }
  }

  dispose() {
    const disposeGroup = (group) => {
      this.scene.remove(group);
      group.traverse((obj) => {
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) obj.material.dispose();
      });
    };
    disposeGroup(this.pickupGroup);
    disposeGroup(this.deliveryGroup);
  }
}
