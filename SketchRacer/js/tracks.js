// SketchRacer/js/tracks.js
// 3D closed-loop track definitions, spline sampling, and low-poly Three.js scene builder.
// Coordinate convention: Y is up; forward at yaw=0 is +Z:
//   forward(yaw) = (sin(yaw), 0, cos(yaw))
//   right(yaw)   = (-cos(yaw), 0, sin(yaw))  [forward x up]
//   Three.js mesh.rotation.y = yaw matches this directly.

(function () {
  'use strict';

  window.SketchRacer = window.SketchRacer || {};

  // ---------------------------------------------------------------------------
  // Vector & Spline Helpers
  // ---------------------------------------------------------------------------

  function catmullRom(p0, p1, p2, p3, t) {
    var t2 = t * t;
    var t3 = t2 * t;
    return 0.5 * (
      (2 * p1) +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3
    );
  }

  function evalClosedSpline(pts, u) {
    var n = pts.length;
    var scaled = ((u % 1) + 1) % 1 * n;
    var i1 = Math.floor(scaled) % n;
    var t = scaled - Math.floor(scaled);
    var i0 = (i1 - 1 + n) % n;
    var i2 = (i1 + 1) % n;
    var i3 = (i1 + 2) % n;
    var p0 = pts[i0], p1 = pts[i1], p2 = pts[i2], p3 = pts[i3];
    return {
      x: catmullRom(p0[0], p1[0], p2[0], p3[0], t),
      y: catmullRom(p0[1], p1[1], p2[1], p3[1], t),
      z: catmullRom(p0[2], p1[2], p2[2], p3[2], t),
      bank: catmullRom(p0[3] || 0, p1[3] || 0, p2[3] || 0, p3[3] || 0, t)
    };
  }

  function normalize3(x, y, z) {
    var len = Math.sqrt(x * x + y * y + z * z) || 1;
    return { x: x / len, y: y / len, z: z / len };
  }

  // ---------------------------------------------------------------------------
  // Track Definitions (control points: [x, y, z, bankRadians])
  // ---------------------------------------------------------------------------

  var TRACK_SPECS = {
    circuit: {
      id: 'circuit',
      name: 'Grand Circuit',
      subtitle: 'Fast coastal stadium asphalt',
      laps: 3,
      roadWidth: 20,
      sampleCount: 360,
      theme: {
        sky: 0x6ec6ff,
        fog: 0x9ad8ff,
        fogDensity: 0.0014,
        ambient: 0xdbeafe,
        sun: 0xfff7e6,
        roadColor: 0x2f3542,
        roadStripe: 0x3b4252,
        curbA: 0xe84118,
        curbB: 0xf5f6fa,
        groundColor: 0x44bd32,
        accentColor: 0x00d2d3,
        friction: 1.0,
        propType: 'circuit'
      },
      // Fast sweeping circuit with chicane and long home straight along +Z
      controlPoints: [
        [0,    0,   0,  0],
        [0,    0,  95,  0],
        [25,   2, 165,  0.04],
        [95,   4, 195,  0.06],
        [165,  3, 155,  0.05],
        [185,  1,  80,  0],
        [145,  0,  25, -0.04],
        [185,  2, -35,  0.05],
        [165,  4,-115,  0.06],
        [95,   2,-165,  0.04],
        [20,   0,-135,  0],
        [0,    0, -70,  0]
      ],
      boostTs: [0.06, 0.30, 0.57, 0.84],
      ramps: []
    },

    canyon: {
      id: 'canyon',
      name: 'Canyon Jump',
      subtitle: 'Red-rock desert with big air ramps',
      laps: 3,
      roadWidth: 21,
      sampleCount: 380,
      theme: {
        sky: 0xff9f43,
        fog: 0xf6b93b,
        fogDensity: 0.0015,
        ambient: 0xffeaa7,
        sun: 0xfff2cc,
        roadColor: 0x5c4033,
        roadStripe: 0x6f4e37,
        curbA: 0xff6b6b,
        curbB: 0xfeca57,
        groundColor: 0xc27d4a,
        accentColor: 0xff9f43,
        friction: 0.94,
        propType: 'canyon'
      },
      controlPoints: [
        [0,     0,   0,  0],
        [0,     3,  90,  0],
        [35,   11, 170,  0.04],
        [115,  15, 205,  0.05],
        [190,   8, 160,  0.06],
        [210,   2,  75,  0.02],
        [145,   6,  10, -0.05],
        [185,  13, -65,  0.04],
        [150,  10,-150,  0.06],
        [70,    4,-185,  0.05],
        [5,     1,-135,  0.02],
        [0,     0, -65,  0]
      ],
      boostTs: [0.05, 0.22, 0.45, 0.67, 0.88],
      ramps: [
        { t: 0.14, launchVy: 22 },
        { t: 0.61, launchVy: 24 }
      ]
    },

    frost: {
      id: 'frost',
      name: 'Frost Drift',
      subtitle: 'Neon icy mountain with banked turns',
      laps: 3,
      roadWidth: 20,
      sampleCount: 380,
      theme: {
        sky: 0x0f172a,
        fog: 0x1e293b,
        fogDensity: 0.0018,
        ambient: 0x93c5fd,
        sun: 0x38bdf8,
        roadColor: 0x3b6ea5,
        roadStripe: 0x60a5fa,
        curbA: 0x00f2fe,
        curbB: 0xf472b6,
        groundColor: 0x162447,
        accentColor: 0x00f2fe,
        friction: 0.68,
        propType: 'frost'
      },
      controlPoints: [
        [0,     0,   0,  0],
        [0,     2,  95,  0],
        [45,    8, 175,  0.16],
        [130,  12, 195,  0.18],
        [195,   7, 130,  0.16],
        [165,   2,  50, -0.14],
        [110,   5,  -5, -0.15],
        [165,  10, -85,  0.17],
        [135,   8,-165,  0.18],
        [55,    4,-180,  0.14],
        [0,     1,-120,  0.04],
        [0,     0, -60,  0]
      ],
      boostTs: [0.07, 0.27, 0.50, 0.72, 0.90],
      ramps: []
    }
  };

  // ---------------------------------------------------------------------------
  // Track Compilation (cached)
  // ---------------------------------------------------------------------------

  var compiledCache = {};

  function compileTrack(trackId) {
    if (compiledCache[trackId]) return compiledCache[trackId];
    var spec = TRACK_SPECS[trackId] || TRACK_SPECS.circuit;
    var N = spec.sampleCount;
    var samples = [];
    var i;

    for (i = 0; i < N; i++) {
      var u = i / N;
      var p = evalClosedSpline(spec.controlPoints, u);
      samples.push({
        pos: { x: p.x, y: p.y, z: p.z },
        tangent: { x: 0, y: 0, z: 1 },
        right: { x: -1, y: 0, z: 0 },
        normal: { x: 0, y: 1, z: 0 },
        dist: 0,
        width: spec.roadWidth,
        bank: p.bank
      });
    }

    // Compute tangents, right vectors, normals, and cumulative distance
    var totalDist = 0;
    for (i = 0; i < N; i++) {
      var prev = samples[(i - 1 + N) % N].pos;
      var curr = samples[i].pos;
      var next = samples[(i + 1) % N].pos;

      var tx = next.x - prev.x;
      var ty = next.y - prev.y;
      var tz = next.z - prev.z;
      var tang = normalize3(tx, ty, tz);

      // Horizontal right = tangent x (0, 1, 0) = (-tz, 0, tx)
      var hRight = normalize3(-tang.z, 0, tang.x);
      var hUp = normalize3(
        hRight.y * tang.z - hRight.z * tang.y,
        hRight.z * tang.x - hRight.x * tang.z,
        hRight.x * tang.y - hRight.y * tang.x
      );

      // Apply banking rotation around tangent
      var bank = samples[i].bank;
      var cb = Math.cos(bank);
      var sb = Math.sin(bank);
      var rx = hRight.x * cb + hUp.x * sb;
      var ry = hRight.y * cb + hUp.y * sb;
      var rz = hRight.z * cb + hUp.z * sb;
      var right = normalize3(rx, ry, rz);

      var nx = right.y * tang.z - right.z * tang.y;
      var ny = right.z * tang.x - right.x * tang.z;
      var nz = right.x * tang.y - right.y * tang.x;
      var normal = normalize3(nx, ny, nz);

      samples[i].tangent = tang;
      samples[i].right = right;
      samples[i].normal = normal;
      samples[i].dist = totalDist;

      var dx = next.x - curr.x;
      var dy = next.y - curr.y;
      var dz = next.z - curr.z;
      totalDist += Math.sqrt(dx * dx + dy * dy + dz * dz);
    }

    var totalLength = totalDist;

    // Helper to get sample at normalized t
    function sampleAtT(t) {
      var idx = Math.floor((((t % 1) + 1) % 1) * N) % N;
      return { idx: idx, s: samples[idx] };
    }

    // Boost pads
    var boostPads = spec.boostTs.map(function (t, bi) {
      var res = sampleAtT(t);
      var s = res.s;
      var lat = (bi % 2 === 0 ? -1 : 1) * (spec.roadWidth * 0.14);
      return {
        pos: {
          x: s.pos.x + s.right.x * lat,
          y: s.pos.y + s.right.y * lat,
          z: s.pos.z + s.right.z * lat
        },
        dir: { x: s.tangent.x, y: s.tangent.y, z: s.tangent.z },
        right: { x: s.right.x, y: s.right.y, z: s.right.z },
        normal: { x: s.normal.x, y: s.normal.y, z: s.normal.z },
        radius: 4.8,
        sampleIndex: res.idx
      };
    });

    // Ramps
    var ramps = spec.ramps.map(function (r) {
      var res = sampleAtT(r.t);
      var s = res.s;
      return {
        pos: { x: s.pos.x, y: s.pos.y, z: s.pos.z },
        dir: { x: s.tangent.x, y: s.tangent.y, z: s.tangent.z },
        right: { x: s.right.x, y: s.right.y, z: s.right.z },
        normal: { x: s.normal.x, y: s.normal.y, z: s.normal.z },
        radius: 6.5,
        launchVy: r.launchVy,
        sampleIndex: res.idx
      };
    });

    // Start Grid: 6 staggered positions behind start/finish line (dist = 0)
    var startGrid = [];
    for (i = 0; i < 6; i++) {
      var backDist = 10 + i * 6.5;
      var targetDist = totalLength - backDist;
      var sIdx = findSampleIndexByDist(samples, targetDist);
      var s = samples[sIdx];
      var lane = (i % 2 === 0 ? -1 : 1) * 3.6;
      var yaw = Math.atan2(s.tangent.x, s.tangent.z);
      startGrid.push({
        x: s.pos.x + s.right.x * lane,
        y: s.pos.y + s.right.y * lane,
        z: s.pos.z + s.right.z * lane,
        yaw: yaw
      });
    }

    var track = {
      id: spec.id,
      name: spec.name,
      subtitle: spec.subtitle,
      theme: spec.theme,
      laps: spec.laps,
      roadWidth: spec.roadWidth,
      samples: samples,
      totalLength: totalLength,
      boostPads: boostPads,
      ramps: ramps,
      startGrid: startGrid
    };

    compiledCache[trackId] = track;
    return track;
  }

  function findSampleIndexByDist(samples, targetDist) {
    var lo = 0;
    var hi = samples.length - 1;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (samples[mid].dist < targetDist) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  // ---------------------------------------------------------------------------
  // Fast Track Projection: sampleTrackAt(track, x, z, hintIndex)
  // ---------------------------------------------------------------------------

  function sampleTrackAt(track, x, z, hintIndex) {
    var samples = track.samples;
    var N = samples.length;
    var bestIdx = 0;
    var bestD2 = Infinity;
    var i, idx, s, dx, dz, d2;

    if (typeof hintIndex === 'number' && hintIndex >= 0 && hintIndex < N) {
      var windowHalf = 24;
      for (i = -windowHalf; i <= windowHalf; i++) {
        idx = (hintIndex + i + N) % N;
        s = samples[idx];
        dx = x - s.pos.x;
        dz = z - s.pos.z;
        d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = idx;
        }
      }
      // Fallback to full scan if car jumped far away
      var maxWindowD2 = track.roadWidth * track.roadWidth * 6.25;
      if (bestD2 > maxWindowD2) {
        bestD2 = Infinity;
        for (i = 0; i < N; i++) {
          s = samples[i];
          dx = x - s.pos.x;
          dz = z - s.pos.z;
          d2 = dx * dx + dz * dz;
          if (d2 < bestD2) {
            bestD2 = d2;
            bestIdx = i;
          }
        }
      }
    } else {
      for (i = 0; i < N; i++) {
        s = samples[i];
        dx = x - s.pos.x;
        dz = z - s.pos.z;
        d2 = dx * dx + dz * dz;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestIdx = i;
        }
      }
    }

    s = samples[bestIdx];
    dx = x - s.pos.x;
    dz = z - s.pos.z;

    // Project onto tangent & right in XZ plane
    var along = dx * s.tangent.x + dz * s.tangent.z;
    var lateral = dx * s.right.x + dz * s.right.z;

    var distAlongTrack = ((s.dist + along) % track.totalLength + track.totalLength) % track.totalLength;
    var groundY = s.pos.y + along * s.tangent.y + lateral * s.right.y;
    var onRoad = Math.abs(lateral) <= s.width * 0.5;

    return {
      sampleIndex: bestIdx,
      distAlongTrack: distAlongTrack,
      lateralOffset: lateral,
      groundY: groundY,
      onRoad: onRoad,
      surfaceNormal: s.normal
    };
  }

  // ---------------------------------------------------------------------------
  // Three.js Scene Builder (Low-Poly, High-FPS, Zero-Leak dispose)
  // ---------------------------------------------------------------------------

  function buildTrackScene(scene, trackId) {
    var THREE = window.THREE;
    var track = compileTrack(trackId);
    var theme = track.theme;

    var root = new THREE.Group();
    root.name = 'SketchRacerTrack_' + track.id;

    var geometries = [];
    var materials = [];

    function trackGeo(g) { geometries.push(g); return g; }
    function trackMat(m) { materials.push(m); return m; }

    // Sky & Fog
    scene.background = new THREE.Color(theme.sky);
    scene.fog = new THREE.FogExp2(theme.fog, theme.fogDensity);

    // 1. Ground plane
    var groundGeo = trackGeo(new THREE.PlaneGeometry(1400, 1400));
    var groundMat = trackMat(new THREE.MeshLambertMaterial({ color: theme.groundColor }));
    var ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    ground.position.set(80, -3.5, 10);
    root.add(ground);

    // 2. Road Ribbon + Curbs
    var samples = track.samples;
    var N = samples.length;
    var halfW = track.roadWidth * 0.5;
    var curbW = 1.6;

    var roadPositions = [];
    var roadNormals = [];
    var roadColors = [];
    var roadIndices = [];

    var curbPositions = [];
    var curbNormals = [];
    var curbColors = [];
    var curbIndices = [];

    var colRoadA = new THREE.Color(theme.roadColor);
    var colRoadB = new THREE.Color(theme.roadStripe);
    var colCurbA = new THREE.Color(theme.curbA);
    var colCurbB = new THREE.Color(theme.curbB);

    var i;
    for (i = 0; i <= N; i++) {
      var s = samples[i % N];
      var p = s.pos;
      var r = s.right;
      var n = s.normal;

      // Left & right road edges
      var lx = p.x - r.x * halfW, ly = p.y - r.y * halfW + 0.05, lz = p.z - r.z * halfW;
      var rx = p.x + r.x * halfW, ry = p.y + r.y * halfW + 0.05, rz = p.z + r.z * halfW;

      roadPositions.push(lx, ly, lz, rx, ry, rz);
      roadNormals.push(n.x, n.y, n.z, n.x, n.y, n.z);

      var rc = (Math.floor(i / 4) % 2 === 0) ? colRoadA : colRoadB;
      roadColors.push(rc.r, rc.g, rc.b, rc.r, rc.g, rc.b);

      // Left & right curbs (4 vertices per ring: leftOuter, leftInner, rightInner, rightOuter)
      var lox = p.x - r.x * (halfW + curbW), loy = p.y - r.y * (halfW + curbW) + 0.14, loz = p.z - r.z * (halfW + curbW);
      var lix = p.x - r.x * (halfW - 0.1),   liy = p.y - r.y * (halfW - 0.1) + 0.12,   liz = p.z - r.z * (halfW - 0.1);
      var rix = p.x + r.x * (halfW - 0.1),   riy = p.y + r.y * (halfW - 0.1) + 0.12,   riz = p.z + r.z * (halfW - 0.1);
      var rox = p.x + r.x * (halfW + curbW), roy = p.y + r.y * (halfW + curbW) + 0.14, roz = p.z + r.z * (halfW + curbW);

      curbPositions.push(
        lox, loy, loz,
        lix, liy, liz,
        rix, riy, riz,
        rox, roy, roz
      );
      curbNormals.push(
        n.x, n.y, n.z,
        n.x, n.y, n.z,
        n.x, n.y, n.z,
        n.x, n.y, n.z
      );

      var cc = (Math.floor(i / 2) % 2 === 0) ? colCurbA : colCurbB;
      curbColors.push(
        cc.r, cc.g, cc.b,
        cc.r, cc.g, cc.b,
        cc.r, cc.g, cc.b,
        cc.r, cc.g, cc.b
      );

      if (i < N) {
        var b = i * 2;
        roadIndices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);

        var cb = i * 4;
        // Left curb strip
        curbIndices.push(cb, cb + 1, cb + 4, cb + 1, cb + 5, cb + 4);
        // Right curb strip
        curbIndices.push(cb + 2, cb + 3, cb + 6, cb + 3, cb + 7, cb + 6);
      }
    }

    var roadGeo = trackGeo(new THREE.BufferGeometry());
    roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadPositions, 3));
    roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNormals, 3));
    roadGeo.setAttribute('color', new THREE.Float32BufferAttribute(roadColors, 3));
    roadGeo.setIndex(roadIndices);
    var roadMat = trackMat(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    root.add(new THREE.Mesh(roadGeo, roadMat));

    var curbGeo = trackGeo(new THREE.BufferGeometry());
    curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
    curbGeo.setAttribute('normal', new THREE.Float32BufferAttribute(curbNormals, 3));
    curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbColors, 3));
    curbGeo.setIndex(curbIndices);
    var curbMat = trackMat(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    root.add(new THREE.Mesh(curbGeo, curbMat));

    // 3. Start / Finish Arch
    var s0 = samples[0];
    var archGroup = new THREE.Group();
    archGroup.position.set(s0.pos.x, s0.pos.y, s0.pos.z);
    archGroup.rotation.y = Math.atan2(s0.tangent.x, s0.tangent.z);

    var pillarGeo = trackGeo(new THREE.BoxGeometry(1.4, 11, 1.4));
    var pillarMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xf5f6fa }));
    var leftPillar = new THREE.Mesh(pillarGeo, pillarMat);
    leftPillar.position.set(-(halfW + 1.5), 5.5, 0);
    var rightPillar = new THREE.Mesh(pillarGeo, pillarMat);
    rightPillar.position.set(halfW + 1.5, 5.5, 0);
    archGroup.add(leftPillar, rightPillar);

    var bannerGeo = trackGeo(new THREE.BoxGeometry(track.roadWidth + 4.4, 2.2, 1.0));
    var bannerMat = trackMat(new THREE.MeshLambertMaterial({ color: theme.curbA }));
    var banner = new THREE.Mesh(bannerGeo, bannerMat);
    banner.position.set(0, 10.2, 0);
    archGroup.add(banner);

    // Checkered start line strip on road
    var lineGeo = trackGeo(new THREE.PlaneGeometry(track.roadWidth, 2.4));
    var lineMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xffffff }));
    var startLine = new THREE.Mesh(lineGeo, lineMat);
    startLine.rotation.x = -Math.PI / 2;
    startLine.position.set(0, 0.16, 0);
    archGroup.add(startLine);

    root.add(archGroup);

    // 4. Boost Pads (glowing chevrons)
    var padGeo = trackGeo(new THREE.BoxGeometry(4.2, 0.18, 6.2));
    var padMat = trackMat(new THREE.MeshBasicMaterial({ color: 0x00f2fe }));
    var chevGeo = trackGeo(new THREE.ConeGeometry(1.5, 2.4, 3));
    var chevMat = trackMat(new THREE.MeshBasicMaterial({ color: 0xfef08a }));

    track.boostPads.forEach(function (bp) {
      var g = new THREE.Group();
      g.position.set(bp.pos.x, bp.pos.y + 0.14, bp.pos.z);
      g.rotation.y = Math.atan2(bp.dir.x, bp.dir.z);

      var base = new THREE.Mesh(padGeo, padMat);
      g.add(base);

      var chev = new THREE.Mesh(chevGeo, chevMat);
      chev.rotation.x = Math.PI / 2;
      chev.scale.set(1, 1, 0.25);
      chev.position.set(0, 0.15, 0.6);
      g.add(chev);

      root.add(g);
    });

    // 5. Jump Ramps
    if (track.ramps.length > 0) {
      var rampGeo = trackGeo(new THREE.BoxGeometry(track.roadWidth * 0.65, 0.6, 12));
      var rampMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xff9f43 }));
      track.ramps.forEach(function (rmp) {
        var mesh = new THREE.Mesh(rampGeo, rampMat);
        mesh.position.set(rmp.pos.x, rmp.pos.y + 1.4, rmp.pos.z);
        mesh.rotation.y = Math.atan2(rmp.dir.x, rmp.dir.z);
        mesh.rotation.x = -0.22; // tilts up along +Z
        root.add(mesh);
      });
    }

    // 6. Lightweight Instanced Environment Props
    addEnvironmentProps(THREE, root, track, trackGeo, trackMat);

    scene.add(root);

    return {
      track: track,
      root: root,
      dispose: function () {
        scene.remove(root);
        geometries.forEach(function (g) { g.dispose(); });
        materials.forEach(function (m) { m.dispose(); });
      }
    };
  }

  function addEnvironmentProps(THREE, root, track, trackGeo, trackMat) {
    var samples = track.samples;
    var N = samples.length;
    var propType = track.theme.propType;
    var halfW = track.roadWidth * 0.5;

    // Collect deterministic prop placements alongside the track
    var placements = [];
    var step = 9;
    var i;
    for (i = 0; i < N; i += step) {
      var s = samples[i];
      var side = (i % 2 === 0) ? 1 : -1;
      var distOut = halfW + 10 + ((i * 17) % 18);
      var px = s.pos.x + s.right.x * side * distOut;
      var py = Math.max(-3.5, s.pos.y - 1.5);
      var pz = s.pos.z + s.right.z * side * distOut;
      var scale = 0.8 + ((i * 13) % 10) * 0.1;
      placements.push({ x: px, y: py, z: pz, scale: scale, rot: (i * 1.3) % 6.28 });
    }

    var count = placements.length;
    var dummy = new THREE.Object3D();

    if (propType === 'circuit') {
      // Low-poly trees: trunk + cone foliage (2 InstancedMeshes)
      var trunkGeo = trackGeo(new THREE.CylinderGeometry(0.4, 0.6, 3.5, 5));
      var trunkMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x8d5524 }));
      var leafGeo = trackGeo(new THREE.ConeGeometry(2.8, 7.5, 6));
      var leafMat = trackMat(new THREE.MeshLambertMaterial({ color: 0x2ecc71 }));

      var trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      var leaves = new THREE.InstancedMesh(leafGeo, leafMat, count);

      for (i = 0; i < count; i++) {
        var pl = placements[i];
        dummy.position.set(pl.x, pl.y + 1.75 * pl.scale, pl.z);
        dummy.rotation.set(0, pl.rot, 0);
        dummy.scale.setScalar(pl.scale);
        dummy.updateMatrix();
        trunks.setMatrixAt(i, dummy.matrix);

        dummy.position.set(pl.x, pl.y + 6.5 * pl.scale, pl.z);
        dummy.updateMatrix();
        leaves.setMatrixAt(i, dummy.matrix);
      }
      root.add(trunks, leaves);
    } else if (propType === 'canyon') {
      // Red-rock mesas / pillars
      var rockGeo = trackGeo(new THREE.DodecahedronGeometry(4.5, 0));
      var rockMat = trackMat(new THREE.MeshLambertMaterial({ color: 0xb33939 }));
      var rocks = new THREE.InstancedMesh(rockGeo, rockMat, count);
      for (i = 0; i < count; i++) {
        var pl = placements[i];
        dummy.position.set(pl.x, pl.y + 3.0 * pl.scale, pl.z);
        dummy.rotation.set(0, pl.rot, 0);
        dummy.scale.set(pl.scale * 1.1, pl.scale * 1.8, pl.scale * 1.1);
        dummy.updateMatrix();
        rocks.setMatrixAt(i, dummy.matrix);
      }
      root.add(rocks);
    } else {
      // Frost: glowing neon ice crystals
      var crysGeo = trackGeo(new THREE.OctahedronGeometry(3.2, 0));
      var crysMat = trackMat(new THREE.MeshLambertMaterial({
        color: 0x38bdf8,
        emissive: 0x0ea5e9,
        emissiveIntensity: 0.45
      }));
      var crystals = new THREE.InstancedMesh(crysGeo, crysMat, count);
      for (i = 0; i < count; i++) {
        var pl = placements[i];
        dummy.position.set(pl.x, pl.y + 4.0 * pl.scale, pl.z);
        dummy.rotation.set(0.15, pl.rot, 0.1);
        dummy.scale.set(pl.scale * 0.7, pl.scale * 2.1, pl.scale * 0.7);
        dummy.updateMatrix();
        crystals.setMatrixAt(i, dummy.matrix);
      }
      root.add(crystals);
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  var TRACK_IDS = ['circuit', 'canyon', 'frost'];

  window.SketchRacer.Tracks = {
    TRACK_IDS: TRACK_IDS,
    listTracks: function () {
      return TRACK_IDS.map(function (id) { return compileTrack(id); });
    },
    getTrack: function (trackId) {
      return compileTrack(trackId);
    },
    buildTrackScene: buildTrackScene,
    sampleTrackAt: sampleTrackAt
  };
})();
