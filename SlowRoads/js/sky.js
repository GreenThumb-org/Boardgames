import * as THREE from 'three';

export const SKY_PRESETS = {
  morning: {
    label: 'Morgen',
    sunElevation: 16,
    sunAzimuth: 145,
    topColor: 0x3b78b8,
    horizonColor: 0xdce8f2,
    sunColor: 0xfff1d6,
    fogColor: 0xd5e3ee,
    fogDensity: 0.00145,
    sunIntensity: 1.45,
    hemiSky: 0xaad0f5,
    hemiGround: 0x4f5a44,
    hemiIntensity: 0.75,
    isNight: false
  },
  noon: {
    label: 'Mittag',
    sunElevation: 52,
    sunAzimuth: 165,
    topColor: 0x2568b8,
    horizonColor: 0xcfe4f5,
    sunColor: 0xfffaf0,
    fogColor: 0xcbe0f2,
    fogDensity: 0.00125,
    sunIntensity: 1.7,
    hemiSky: 0x99ccff,
    hemiGround: 0x566248,
    hemiIntensity: 0.85,
    isNight: false
  },
  golden: {
    label: 'Golden Hour',
    sunElevation: 9,
    sunAzimuth: 195,
    topColor: 0x365b8c,
    horizonColor: 0xf4c38e,
    sunColor: 0xffb86b,
    fogColor: 0xeac096,
    fogDensity: 0.00155,
    sunIntensity: 1.35,
    hemiSky: 0xf2c090,
    hemiGround: 0x4a4338,
    hemiIntensity: 0.68,
    isNight: false
  },
  sunset: {
    label: 'Abendrot',
    sunElevation: 3.5,
    sunAzimuth: 205,
    topColor: 0x24335c,
    horizonColor: 0xe88a68,
    sunColor: 0xff7b4d,
    fogColor: 0xd4856e,
    fogDensity: 0.0017,
    sunIntensity: 1.05,
    hemiSky: 0xd98a7a,
    hemiGround: 0x342f36,
    hemiIntensity: 0.55,
    isNight: false
  },
  night: {
    label: 'Nacht',
    sunElevation: 22,
    sunAzimuth: 130,
    topColor: 0x060b19,
    horizonColor: 0x16243d,
    sunColor: 0xbfd4ff,
    fogColor: 0x111c30,
    fogDensity: 0.0021,
    sunIntensity: 0.48,
    hemiSky: 0x334d7a,
    hemiGround: 0x11151c,
    hemiIntensity: 0.45,
    isNight: true
  }
};

const SKY_VERT = `
varying vec3 vWorldDirection;
void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldDirection = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SKY_FRAG = `
uniform vec3 uTopColor;
uniform vec3 uHorizonColor;
uniform vec3 uSunColor;
uniform vec3 uSunDir;
uniform float uIsNight;
varying vec3 vWorldDirection;

void main() {
  vec3 dir = normalize(vWorldDirection);
  float h = clamp(dir.y, 0.0, 1.0);
  float horizonMix = pow(1.0 - h, 2.6);
  vec3 sky = mix(uTopColor, uHorizonColor, horizonMix);

  // Subtle sun/moon glow
  float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
  float halo = pow(sunDot, 12.0) * (uIsNight > 0.5 ? 0.18 : 0.42);
  float disc = smoothstep(0.9982, 0.9994, sunDot) * (uIsNight > 0.5 ? 0.9 : 1.3);
  sky += uSunColor * (halo + disc);

  gl_FragColor = vec4(sky, 1.0);
}
`;

export class SkySystem {
  constructor(scene) {
    this.scene = scene;
    this.sunDir = new THREE.Vector3(0.3, 0.5, -0.8).normalize();
    this.currentPresetKey = 'golden';

    this.uniforms = {
      uTopColor: { value: new THREE.Color(0x365b8c) },
      uHorizonColor: { value: new THREE.Color(0xf4c38e) },
      uSunColor: { value: new THREE.Color(0xffb86b) },
      uSunDir: { value: this.sunDir.clone() },
      uIsNight: { value: 0.0 }
    };

    const skyGeo = new THREE.SphereGeometry(2200, 24, 16);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    scene.add(this.skyMesh);

    this.sunLight = new THREE.DirectionalLight(0xffb86b, 1.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = 1024;
    this.sunLight.shadow.mapSize.height = 1024;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 220;
    const d = 55;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0008;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xf2c090, 0x4a4338, 0.68);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2(0xeac096, 0.00155);
    scene.fog = this.fog;

    this.applyPreset('golden');
  }

  applyPreset(key) {
    const p = SKY_PRESETS[key] || SKY_PRESETS.golden;
    this.currentPresetKey = key;

    const phi = THREE.MathUtils.degToRad(90 - p.sunElevation);
    const theta = THREE.MathUtils.degToRad(p.sunAzimuth);
    this.sunDir.setFromSphericalCoords(1, phi, theta).normalize();

    this.uniforms.uTopColor.value.setHex(p.topColor);
    this.uniforms.uHorizonColor.value.setHex(p.horizonColor);
    this.uniforms.uSunColor.value.setHex(p.sunColor);
    this.uniforms.uSunDir.value.copy(this.sunDir);
    this.uniforms.uIsNight.value = p.isNight ? 1.0 : 0.0;

    this.sunLight.color.setHex(p.sunColor);
    this.sunLight.intensity = p.sunIntensity;
    this.hemiLight.color.setHex(p.hemiSky);
    this.hemiLight.groundColor.setHex(p.hemiGround);
    this.hemiLight.intensity = p.hemiIntensity;

    this.fog.color.setHex(p.fogColor);
    this.fog.density = p.fogDensity;
  }

  update(targetPos) {
    this.skyMesh.position.copy(targetPos);
    this.sunLight.position.copy(targetPos).addScaledVector(this.sunDir, 90);
    this.sunLight.target.position.copy(targetPos);
    this.sunLight.target.updateMatrixWorld();
  }

  isNight() {
    return SKY_PRESETS[this.currentPresetKey]?.isNight || false;
  }
}
