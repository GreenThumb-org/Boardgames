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
    exposure: 1.06,
    isNight: false,
    aurora: 0
  },
  mist: {
    label: 'Alpennebel',
    sunElevation: 12,
    sunAzimuth: 155,
    topColor: 0x677d99,
    horizonColor: 0xe6e1df,
    sunColor: 0xffe8cf,
    fogColor: 0xd9dadf,
    fogDensity: 0.00215,
    sunIntensity: 1.12,
    hemiSky: 0xcbd5e1,
    hemiGround: 0x4a5248,
    hemiIntensity: 0.82,
    exposure: 1.04,
    isNight: false,
    aurora: 0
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
    exposure: 1.02,
    isNight: false,
    aurora: 0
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
    exposure: 1.08,
    isNight: false,
    aurora: 0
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
    exposure: 1.05,
    isNight: false,
    aurora: 0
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
    exposure: 0.98,
    isNight: true,
    aurora: 0
  },
  aurora: {
    label: 'Nordlicht',
    sunElevation: 20,
    sunAzimuth: 140,
    topColor: 0x040b18,
    horizonColor: 0x112b3c,
    sunColor: 0xc7e2ff,
    fogColor: 0x0f2233,
    fogDensity: 0.00185,
    sunIntensity: 0.55,
    hemiSky: 0x2dd4bf,
    hemiGround: 0x101824,
    hemiIntensity: 0.52,
    exposure: 1.02,
    isNight: true,
    aurora: 1
  }
};

const SKY_VERT = `
varying vec3 vWorldDirection;
void main() {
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
uniform float uAurora;
uniform float uTime;
varying vec3 vWorldDirection;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float val = 0.0;
  float amp = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    val += amp * noise2(p);
    p = rot * p * 2.04 + vec2(17.1, 31.7);
    amp *= 0.5;
  }
  return val;
}

void main() {
  vec3 dir = normalize(vWorldDirection);
  float h = clamp(dir.y, 0.0, 1.0);
  float horizonMix = pow(1.0 - h, 2.6);
  vec3 sky = mix(uTopColor, uHorizonColor, horizonMix);

  vec3 sunDir = normalize(uSunDir);
  float sunDot = max(dot(dir, sunDir), 0.0);

  // Twinkling starfield at night
  if (uIsNight > 0.01 && dir.y > 0.0) {
    vec3 starCell = floor(dir * 260.0);
    float starRnd = hash31(starCell);
    if (starRnd > 0.992) {
      vec3 cellCenter = normalize(starCell + 0.5);
      float angDist = length(dir - cellCenter) * 260.0;
      float starShape = 1.0 - smoothstep(0.05, 0.45, angDist);
      float twinkle = 0.62 + 0.38 * sin(uTime * (1.8 + starRnd * 4.5) + starRnd * 62.8);
      float horizonFade = smoothstep(0.02, 0.28, dir.y);
      float brightness = (starRnd - 0.992) / 0.008;
      sky += vec3(0.88, 0.93, 1.0) * starShape * twinkle * horizonFade * (0.45 + brightness * 0.75) * uIsNight;
    }
  }

  // Shimmering Aurora Borealis curtains
  if (uAurora > 0.01 && dir.y > 0.04) {
    vec2 aurUV = dir.xz / (dir.y + 0.22);
    float wave = sin(aurUV.x * 1.8 + uTime * 0.18 + fbm(aurUV * 0.9 + uTime * 0.04) * 3.8);
    float ribbon = smoothstep(0.35, 0.95, 1.0 - abs(wave));
    float streaks = 0.55 + 0.45 * noise2(vec2(aurUV.x * 8.5 + uTime * 0.25, dir.y * 12.0));
    float altMask = smoothstep(0.05, 0.24, dir.y) * (1.0 - smoothstep(0.55, 0.92, dir.y));
    vec3 aurCol = mix(vec3(0.08, 0.88, 0.62), vec3(0.52, 0.28, 0.92), smoothstep(0.18, 0.62, dir.y));
    sky += aurCol * ribbon * streaks * altMask * 0.62 * uAurora;
  }

  // Sun / crisp Moon disc + atmospheric halo
  float halo = pow(sunDot, 12.0) * mix(0.42, 0.16, uIsNight);
  float dayDisc = smoothstep(0.9982, 0.9994, sunDot) * 1.3;
  float moonDisc = smoothstep(0.99905, 0.99945, sunDot) * 1.15;
  float moonTexture = 0.86 + 0.14 * noise2(dir.xy * 95.0 + dir.yz * 70.0);
  float disc = mix(dayDisc, moonDisc * moonTexture, step(0.5, uIsNight));
  sky += uSunColor * (halo + disc);

  // Animated layered FBM clouds
  if (dir.y > 0.015) {
    vec2 cloudUV = dir.xz / (dir.y + 0.18);
    vec2 drift1 = vec2(uTime * 0.0085, uTime * 0.0032);
    vec2 drift2 = vec2(uTime * 0.0045, -uTime * 0.0021);
    float c1 = fbm(cloudUV * 0.62 + drift1);
    float c2 = fbm(cloudUV * 1.35 + drift2 + vec2(5.2, 9.4));
    float cloudDensity = smoothstep(0.49, 0.78, c1 * 0.72 + c2 * 0.36);
    float horizonFade = smoothstep(0.015, 0.22, dir.y);
    cloudDensity *= horizonFade * mix(0.74, 0.28, uIsNight);

    vec3 dayCloudLit = mix(uHorizonColor * 1.08, uSunColor * 1.05, pow(sunDot, 3.0) * 0.55 + 0.25);
    vec3 cloudShade = mix(uTopColor * 0.85 + vec3(0.18), dayCloudLit, smoothstep(0.45, 0.8, c1));
    vec3 nightCloud = mix(uTopColor * 1.15, uHorizonColor * 1.1 + uSunColor * 0.15, pow(sunDot, 4.0) * 0.5);
    vec3 cloudColor = mix(cloudShade, nightCloud, uIsNight);

    sky = mix(sky, cloudColor, cloudDensity);
  }

  gl_FragColor = vec4(sky, 1.0);
}
`;

const TRANSITION_DURATION = 1.2;
const SHADOW_HALF_EXTENT = 90;
const SHADOW_MAP_SIZE = 2048;

function presetToDir(preset, out) {
  const phi = THREE.MathUtils.degToRad(90 - preset.sunElevation);
  const theta = THREE.MathUtils.degToRad(preset.sunAzimuth);
  return out.setFromSphericalCoords(1, phi, theta).normalize();
}

function createStateFromPreset(preset) {
  return {
    sunDir: presetToDir(preset, new THREE.Vector3()),
    topColor: new THREE.Color(preset.topColor),
    horizonColor: new THREE.Color(preset.horizonColor),
    sunColor: new THREE.Color(preset.sunColor),
    fogColor: new THREE.Color(preset.fogColor),
    fogDensity: preset.fogDensity,
    sunIntensity: preset.sunIntensity,
    hemiSky: new THREE.Color(preset.hemiSky),
    hemiGround: new THREE.Color(preset.hemiGround),
    hemiIntensity: preset.hemiIntensity,
    exposure: preset.exposure ?? 1.05,
    isNight: preset.isNight ? 1.0 : 0.0,
    aurora: preset.aurora ? 1.0 : 0.0
  };
}

function copyState(dst, src) {
  dst.sunDir.copy(src.sunDir);
  dst.topColor.copy(src.topColor);
  dst.horizonColor.copy(src.horizonColor);
  dst.sunColor.copy(src.sunColor);
  dst.fogColor.copy(src.fogColor);
  dst.fogDensity = src.fogDensity;
  dst.sunIntensity = src.sunIntensity;
  dst.hemiSky.copy(src.hemiSky);
  dst.hemiGround.copy(src.hemiGround);
  dst.hemiIntensity = src.hemiIntensity;
  dst.exposure = src.exposure;
  dst.isNight = src.isNight;
  dst.aurora = src.aurora;
}

export class SkySystem {
  constructor(scene) {
    this.scene = scene;
    this.sunDir = new THREE.Vector3(0.3, 0.5, -0.8).normalize();
    this.currentPresetKey = 'golden';
    this.currentExposure = SKY_PRESETS.golden.exposure;

    this.uniforms = {
      uTopColor: { value: new THREE.Color(0x365b8c) },
      uHorizonColor: { value: new THREE.Color(0xf4c38e) },
      uSunColor: { value: new THREE.Color(0xffb86b) },
      uSunDir: { value: this.sunDir.clone() },
      uIsNight: { value: 0.0 },
      uAurora: { value: 0.0 },
      uTime: { value: 0.0 }
    };

    const skyGeo = new THREE.SphereGeometry(2200, 32, 20);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false
    });
    this.skyGeo = skyGeo;
    this.skyMat = skyMat;
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    scene.add(this.skyMesh);

    this.sunLight = new THREE.DirectionalLight(0xffb86b, 1.35);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.width = SHADOW_MAP_SIZE;
    this.sunLight.shadow.mapSize.height = SHADOW_MAP_SIZE;
    this.sunLight.shadow.camera.near = 10;
    this.sunLight.shadow.camera.far = 300;
    this.sunLight.shadow.camera.left = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.right = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.top = SHADOW_HALF_EXTENT;
    this.sunLight.shadow.camera.bottom = -SHADOW_HALF_EXTENT;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.03;
    scene.add(this.sunLight);
    scene.add(this.sunLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xf2c090, 0x4a4338, 0.68);
    scene.add(this.hemiLight);

    this.fog = new THREE.FogExp2(0xeac096, 0.00155);
    scene.fog = this.fog;

    const initPreset = SKY_PRESETS.golden;
    this._currentState = createStateFromPreset(initPreset);
    this._fromState = createStateFromPreset(initPreset);
    this._toState = createStateFromPreset(initPreset);
    this._transitionT = 1.0;

    this._worldUp = new THREE.Vector3(0, 1, 0);
    this._altUp = new THREE.Vector3(0, 0, 1);
    this._lightRight = new THREE.Vector3();
    this._lightUp = new THREE.Vector3();
    this._snappedTarget = new THREE.Vector3();

    this.applyPreset('golden', true);
  }

  applyPreset(key, immediate = false) {
    const p = SKY_PRESETS[key] || SKY_PRESETS.golden;
    this.currentPresetKey = SKY_PRESETS[key] ? key : 'golden';

    const target = createStateFromPreset(p);
    copyState(this._toState, target);

    if (immediate) {
      copyState(this._fromState, target);
      copyState(this._currentState, target);
      this._transitionT = 1.0;
      this._applyCurrentState();
    } else {
      copyState(this._fromState, this._currentState);
      this._transitionT = 0.0;
    }
  }

  _applyCurrentState() {
    const s = this._currentState;
    this.sunDir.copy(s.sunDir).normalize();
    this.uniforms.uTopColor.value.copy(s.topColor);
    this.uniforms.uHorizonColor.value.copy(s.horizonColor);
    this.uniforms.uSunColor.value.copy(s.sunColor);
    this.uniforms.uSunDir.value.copy(this.sunDir);
    this.uniforms.uIsNight.value = s.isNight;
    this.uniforms.uAurora.value = s.aurora;

    this.sunLight.color.copy(s.sunColor);
    this.sunLight.intensity = s.sunIntensity;
    this.hemiLight.color.copy(s.hemiSky);
    this.hemiLight.groundColor.copy(s.hemiGround);
    this.hemiLight.intensity = s.hemiIntensity;

    this.fog.color.copy(s.fogColor);
    this.fog.density = s.fogDensity;
    this.currentExposure = s.exposure;
  }

  update(targetPos, dt = 0.016) {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    this.uniforms.uTime.value += safeDt;

    if (this._transitionT < 1.0) {
      this._transitionT = Math.min(1.0, this._transitionT + safeDt / TRANSITION_DURATION);
      const t = this._transitionT * this._transitionT * (3 - 2 * this._transitionT);
      const a = this._fromState;
      const b = this._toState;
      const c = this._currentState;

      c.sunDir.copy(a.sunDir).lerp(b.sunDir, t).normalize();
      c.topColor.copy(a.topColor).lerp(b.topColor, t);
      c.horizonColor.copy(a.horizonColor).lerp(b.horizonColor, t);
      c.sunColor.copy(a.sunColor).lerp(b.sunColor, t);
      c.fogColor.copy(a.fogColor).lerp(b.fogColor, t);
      c.fogDensity = a.fogDensity + (b.fogDensity - a.fogDensity) * t;
      c.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
      c.hemiSky.copy(a.hemiSky).lerp(b.hemiSky, t);
      c.hemiGround.copy(a.hemiGround).lerp(b.hemiGround, t);
      c.hemiIntensity = a.hemiIntensity + (b.hemiIntensity - a.hemiIntensity) * t;
      c.exposure = a.exposure + (b.exposure - a.exposure) * t;
      c.isNight = a.isNight + (b.isNight - a.isNight) * t;
      c.aurora = a.aurora + (b.aurora - a.aurora) * t;

      this._applyCurrentState();
    }

    this.skyMesh.position.copy(targetPos);

    // Texel-snapped directional shadow alignment to eliminate shadow shimmer
    const worldUnitsPerTexel = (SHADOW_HALF_EXTENT * 2) / SHADOW_MAP_SIZE;
    const upRef = Math.abs(this.sunDir.y) > 0.98 ? this._altUp : this._worldUp;
    this._lightRight.crossVectors(upRef, this.sunDir).normalize();
    this._lightUp.crossVectors(this.sunDir, this._lightRight).normalize();

    const projRight = targetPos.dot(this._lightRight);
    const projUp = targetPos.dot(this._lightUp);
    const projForward = targetPos.dot(this.sunDir);

    const snappedRight = Math.round(projRight / worldUnitsPerTexel) * worldUnitsPerTexel;
    const snappedUp = Math.round(projUp / worldUnitsPerTexel) * worldUnitsPerTexel;

    this._snappedTarget
      .set(0, 0, 0)
      .addScaledVector(this._lightRight, snappedRight)
      .addScaledVector(this._lightUp, snappedUp)
      .addScaledVector(this.sunDir, projForward);

    this.sunLight.target.position.copy(this._snappedTarget);
    this.sunLight.position.copy(this._snappedTarget).addScaledVector(this.sunDir, 130);
    this.sunLight.target.updateMatrixWorld();
  }

  getCurrentExposure() {
    return this.currentExposure;
  }

  isNight() {
    return SKY_PRESETS[this.currentPresetKey]?.isNight || false;
  }

  dispose() {
    this.scene.remove(this.skyMesh);
    this.scene.remove(this.sunLight);
    this.scene.remove(this.sunLight.target);
    this.scene.remove(this.hemiLight);
    this.skyGeo?.dispose();
    this.skyMat?.dispose();
  }
}
