(function () {
  'use strict';

  window.SketchRacer = window.SketchRacer || {};

  // =========================================================================
  // Constants & Coordinate Convention
  // =========================================================================
  // 2D Studio Canvas:
  //   x in [0, 1]: 0 = rear (left), 1 = front (right). Car faces RIGHT.
  //   y in [0, 1]: 0 = top, 1 = bottom.
  //
  // 3D World / Local Car Space:
  //   Forward = +Z
  //   Up      = +Y
  //   Left    = +X, Right = -X
  //   Lowest wheel bottom sits at y = 0.
  // =========================================================================

  var MAX_INK = 100;
  var MAX_POINTS = 36;
  var MIN_WHEELS = 2;
  var MAX_WHEELS = 4;
  var MAX_SPOILERS = 2;
  var MAX_BOOSTERS = 2;

  var CAR_LENGTH = 4.2;
  var CAR_HEIGHT = 2.1;
  var CAR_BODY_WIDTH = 1.75;
  var WHEEL_TRACK = 1.02;

  var DEFAULT_COLOR = '#00e5ff';

  var BOT_COLORS = [
    '#ff3d71',
    '#ffaa00',
    '#00e676',
    '#aa00ff',
    '#ff6d00',
    '#2979ff',
    '#f50057',
    '#c6ff00'
  ];

  // =========================================================================
  // Presets
  // =========================================================================

  var PRESETS = {
    racer: {
      points: [
        [0.10, 0.72], [0.12, 0.54], [0.24, 0.50], [0.36, 0.34],
        [0.56, 0.34], [0.70, 0.49], [0.88, 0.56], [0.92, 0.70],
        [0.82, 0.74], [0.18, 0.74]
      ],
      color: '#00e5ff',
      wheels: [
        { x: 0.25, y: 0.74, r: 0.095 },
        { x: 0.76, y: 0.74, r: 0.095 }
      ],
      spoilers: [{ x: 0.13, y: 0.50 }],
      boosters: [{ x: 0.10, y: 0.65 }],
      inkUsed: 0
    },
    monster: {
      points: [
        [0.14, 0.64], [0.14, 0.42], [0.34, 0.40], [0.40, 0.24],
        [0.64, 0.24], [0.72, 0.40], [0.86, 0.44], [0.86, 0.64],
        [0.74, 0.66], [0.26, 0.66]
      ],
      color: '#ff3d71',
      wheels: [
        { x: 0.26, y: 0.70, r: 0.13 },
        { x: 0.74, y: 0.70, r: 0.13 }
      ],
      spoilers: [],
      boosters: [{ x: 0.14, y: 0.55 }],
      inkUsed: 0
    },
    wedge: {
      points: [
        [0.08, 0.72], [0.10, 0.44], [0.32, 0.42], [0.54, 0.48],
        [0.92, 0.64], [0.92, 0.73], [0.12, 0.74]
      ],
      color: '#ffaa00',
      wheels: [
        { x: 0.22, y: 0.74, r: 0.09 },
        { x: 0.78, y: 0.74, r: 0.085 }
      ],
      spoilers: [{ x: 0.10, y: 0.43 }],
      boosters: [
        { x: 0.08, y: 0.62 },
        { x: 0.08, y: 0.70 }
      ],
      inkUsed: 0
    }
  };

  // =========================================================================
  // Math & Geometry Helpers
  // =========================================================================

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function round3(v) {
    return Math.round(v * 1000) / 1000;
  }

  function cloneBlueprint(bp) {
    return {
      points: (bp.points || []).map(function (p) { return [round3(p[0]), round3(p[1])]; }),
      color: bp.color || DEFAULT_COLOR,
      wheels: (bp.wheels || []).map(function (w) {
        return { x: round3(w.x), y: round3(w.y), r: round3(w.r || 0.095) };
      }),
      spoilers: (bp.spoilers || []).map(function (s) {
        return { x: round3(s.x), y: round3(s.y) };
      }),
      boosters: (bp.boosters || []).map(function (b) {
        return { x: round3(b.x), y: round3(b.y) };
      }),
      inkUsed: Math.round(bp.inkUsed || 0)
    };
  }

  function pointToSegDistSq(px, py, ax, ay, bx, by) {
    var dx = bx - ax;
    var dy = by - ay;
    var lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) {
      var ex = px - ax;
      var ey = py - ay;
      return ex * ex + ey * ey;
    }
    var t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
    var cx = ax + t * dx;
    var cy = ay + t * dy;
    var fx = px - cx;
    var fy = py - cy;
    return fx * fx + fy * fy;
  }

  function rdpSimplify(pts, epsilon) {
    if (!pts || pts.length <= 3) return pts ? pts.slice() : [];
    var epsSq = epsilon * epsilon;
    var maxDist = 0;
    var index = 0;
    var end = pts.length - 1;
    for (var i = 1; i < end; i++) {
      var d = pointToSegDistSq(
        pts[i][0], pts[i][1],
        pts[0][0], pts[0][1],
        pts[end][0], pts[end][1]
      );
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (maxDist > epsSq) {
      var left = rdpSimplify(pts.slice(0, index + 1), epsilon);
      var right = rdpSimplify(pts.slice(index), epsilon);
      return left.slice(0, left.length - 1).concat(right);
    }
    return [pts[0], pts[end]];
  }

  function simplifyPolygon(rawPoints, maxPts) {
    maxPts = maxPts || MAX_POINTS;
    if (!rawPoints || rawPoints.length < 3) return [];
    var eps = 0.008;
    var pts = rdpSimplify(rawPoints, eps);
    while (pts.length > maxPts && eps < 0.08) {
      eps *= 1.35;
      pts = rdpSimplify(rawPoints, eps);
    }
    if (pts.length > maxPts) {
      var step = pts.length / maxPts;
      var sampled = [];
      for (var i = 0; i < maxPts; i++) {
        sampled.push(pts[Math.floor(i * step)]);
      }
      pts = sampled;
    }
    return pts.map(function (p) {
      return [round3(clamp(p[0], 0.03, 0.97)), round3(clamp(p[1], 0.05, 0.92))];
    });
  }

  function computePolygonMetrics(points) {
    if (!points || points.length < 3) {
      return {
        area: 0, perimeter: 0,
        minX: 0.2, maxX: 0.8, minY: 0.4, maxY: 0.75,
        width: 0.6, height: 0.35, centroidX: 0.5, centroidY: 0.6
      };
    }
    var area2 = 0;
    var cx = 0;
    var cy = 0;
    var perim = 0;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    var n = points.length;

    for (var i = 0; i < n; i++) {
      var p0 = points[i];
      var p1 = points[(i + 1) % n];
      var x0 = p0[0], y0 = p0[1];
      var x1 = p1[0], y1 = p1[1];
      if (x0 < minX) minX = x0;
      if (x0 > maxX) maxX = x0;
      if (y0 < minY) minY = y0;
      if (y0 > maxY) maxY = y0;

      var cross = x0 * y1 - x1 * y0;
      area2 += cross;
      cx += (x0 + x1) * cross;
      cy += (y0 + y1) * cross;

      var dx = x1 - x0;
      var dy = y1 - y0;
      perim += Math.sqrt(dx * dx + dy * dy);
    }

    var area = Math.abs(area2) * 0.5;
    var centroidX = Math.abs(area2) > 1e-6 ? cx / (3 * area2) : (minX + maxX) * 0.5;
    var centroidY = Math.abs(area2) > 1e-6 ? cy / (3 * area2) : (minY + maxY) * 0.5;

    return {
      area: area,
      perimeter: perim,
      minX: minX,
      maxX: maxX,
      minY: minY,
      maxY: maxY,
      width: Math.max(0.05, maxX - minX),
      height: Math.max(0.05, maxY - minY),
      centroidX: clamp(centroidX, 0, 1),
      centroidY: clamp(centroidY, 0, 1)
    };
  }

  function computeInk(bp) {
    var m = computePolygonMetrics(bp.points);
    var chassisInk = (bp.points && bp.points.length >= 3)
      ? (m.perimeter * 14 + m.area * 65)
      : 0;
    var wheelInk = (bp.wheels ? bp.wheels.length : 0) * 7;
    var spoilerInk = (bp.spoilers ? bp.spoilers.length : 0) * 8;
    var boosterInk = (bp.boosters ? bp.boosters.length : 0) * 10;
    return Math.min(MAX_INK, Math.round(chassisInk + wheelInk + spoilerInk + boosterInk));
  }

  function computeRawInk(bp) {
    var m = computePolygonMetrics(bp.points);
    var chassisInk = (bp.points && bp.points.length >= 3)
      ? (m.perimeter * 14 + m.area * 65)
      : 0;
    var wheelInk = (bp.wheels ? bp.wheels.length : 0) * 7;
    var spoilerInk = (bp.spoilers ? bp.spoilers.length : 0) * 8;
    var boosterInk = (bp.boosters ? bp.boosters.length : 0) * 10;
    return chassisInk + wheelInk + spoilerInk + boosterInk;
  }

  function sanitizeBlueprint(bp) {
    if (!bp || typeof bp !== 'object') {
      return getPreset('racer');
    }
    var out = cloneBlueprint(bp);
    if (!out.points || out.points.length < 3) {
      out.points = PRESETS.racer.points.map(function (p) { return [p[0], p[1]]; });
    } else if (out.points.length > MAX_POINTS) {
      out.points = simplifyPolygon(out.points, MAX_POINTS);
    }

    if (!/^#[0-9a-fA-F]{6}$/.test(out.color || '')) {
      out.color = DEFAULT_COLOR;
    }

    out.wheels = (out.wheels || []).slice(0, MAX_WHEELS).map(function (w) {
      return {
        x: round3(clamp(Number(w.x) || 0.5, 0.08, 0.92)),
        y: round3(clamp(Number(w.y) || 0.74, 0.35, 0.88)),
        r: round3(clamp(Number(w.r) || 0.095, 0.06, 0.15))
      };
    });
    if (out.wheels.length < MIN_WHEELS) {
      var m = computePolygonMetrics(out.points);
      var wy = round3(clamp(m.maxY, 0.55, 0.82));
      out.wheels = [
        { x: round3(clamp(m.minX + m.width * 0.22, 0.12, 0.45)), y: wy, r: 0.095 },
        { x: round3(clamp(m.maxX - m.width * 0.22, 0.55, 0.88)), y: wy, r: 0.095 }
      ];
    }

    out.spoilers = (out.spoilers || []).slice(0, MAX_SPOILERS).map(function (s) {
      return {
        x: round3(clamp(Number(s.x) || 0.15, 0.05, 0.95)),
        y: round3(clamp(Number(s.y) || 0.45, 0.08, 0.85))
      };
    });

    out.boosters = (out.boosters || []).slice(0, MAX_BOOSTERS).map(function (b) {
      return {
        x: round3(clamp(Number(b.x) || 0.12, 0.05, 0.95)),
        y: round3(clamp(Number(b.y) || 0.62, 0.12, 0.85))
      };
    });

    out.inkUsed = computeInk(out);
    return out;
  }

  function getPreset(name) {
    var src = PRESETS[name] || PRESETS.racer;
    var bp = cloneBlueprint(src);
    bp.inkUsed = computeInk(bp);
    return bp;
  }

  // =========================================================================
  // Physics Stats Calculation
  // =========================================================================

  function computeStats(blueprint) {
    var bp = sanitizeBlueprint(blueprint);
    var m = computePolygonMetrics(bp.points);
    var numWheels = bp.wheels.length;
    var numSpoilers = bp.spoilers.length;
    var numBoosters = bp.boosters.length;

    // Wheelbase (horizontal span of wheels)
    var minWx = 1, maxWx = 0;
    for (var i = 0; i < numWheels; i++) {
      if (bp.wheels[i].x < minWx) minWx = bp.wheels[i].x;
      if (bp.wheels[i].x > maxWx) maxWx = bp.wheels[i].x;
    }
    var wheelbase = clamp(maxWx - minWx, 0.1, 0.85);

    // Aerodynamic sleekness: lower height & elongated profile = less drag
    var aspect = m.height / Math.max(0.2, m.width);
    var sleekness = clamp(1 - (aspect - 0.25) / 0.75, 0, 1);
    var lowProfile = clamp(1 - (m.height - 0.18) / 0.48, 0, 1);

    // Mass proxy from area & ink
    var massFactor = clamp((m.area - 0.08) / 0.36, 0, 1);

    // Top Speed: 42..62 units/s
    var topSpeed = 44 + sleekness * 8 + lowProfile * 5 + numBoosters * 2.5 - massFactor * 2.5;
    topSpeed = clamp(topSpeed, 42, 62);

    // Acceleration: 22..38
    var accel = 33 - massFactor * 9 + numBoosters * 2.8 - numSpoilers * 0.6;
    accel = clamp(accel, 22, 38);

    // Grip: 0.65..1.0
    var wheelBonus = (numWheels - 2) * 0.06;
    var grip = 0.68 + wheelbase * 0.18 + numSpoilers * 0.08 + wheelBonus;
    grip = clamp(grip, 0.65, 1.0);

    // Stability: 0.6..1.0 (higher centroidY in canvas = lower center of mass)
    var lowCom = clamp((m.centroidY - 0.32) / 0.42, 0, 1);
    var stability = 0.62 + lowCom * 0.18 + wheelbase * 0.16 + wheelBonus * 0.6;
    stability = clamp(stability, 0.6, 1.0);

    // Boost Power: 1.15..1.45
    var boostPower = 1.18 + numBoosters * 0.12 + sleekness * 0.03;
    boostPower = clamp(boostPower, 1.15, 1.45);

    return {
      topSpeed: round3(topSpeed),
      accel: round3(accel),
      grip: round3(grip),
      stability: round3(stability),
      boostPower: round3(boostPower),
      ui: {
        speed: Math.round(clamp((topSpeed - 42) / (62 - 42), 0, 1) * 100),
        accel: Math.round(clamp((accel - 22) / (38 - 22), 0, 1) * 100),
        grip: Math.round(clamp((grip - 0.65) / (1.0 - 0.65), 0, 1) * 100),
        stability: Math.round(clamp((stability - 0.6) / (1.0 - 0.6), 0, 1) * 100),
        boost: Math.round(clamp((boostPower - 1.15) / (1.45 - 1.15), 0, 1) * 100)
      }
    };
  }

  // =========================================================================
  // Shared Three.js Resources (Low-Poly, Zero Redundant Allocations)
  // =========================================================================

  var shared = null;

  function getSharedResources() {
    if (shared) return shared;
    var THREE = window.THREE;
    if (!THREE) return null;

    var tireGeo = new THREE.CylinderGeometry(1, 1, 0.38, 10, 1);
    tireGeo.rotateZ(Math.PI / 2);

    var rimGeo = new THREE.CylinderGeometry(0.58, 0.58, 0.41, 8, 1);
    rimGeo.rotateZ(Math.PI / 2);

    var spokeGeo = new THREE.BoxGeometry(0.43, 0.92, 0.16);

    var strutGeo = new THREE.BoxGeometry(0.1, 0.46, 0.16);
    var wingGeo = new THREE.BoxGeometry(CAR_BODY_WIDTH + 0.32, 0.09, 0.44);

    var nozzleGeo = new THREE.CylinderGeometry(0.15, 0.21, 0.42, 8, 1);
    nozzleGeo.rotateX(Math.PI / 2);

    var flameGeo = new THREE.ConeGeometry(0.16, 0.72, 6, 1);
    flameGeo.rotateX(-Math.PI / 2);
    flameGeo.translate(0, 0, -0.36);

    shared = {
      tireGeo: tireGeo,
      rimGeo: rimGeo,
      spokeGeo: spokeGeo,
      strutGeo: strutGeo,
      wingGeo: wingGeo,
      nozzleGeo: nozzleGeo,
      flameGeo: flameGeo,
      tireMat: new THREE.MeshLambertMaterial({ color: 0x1b1f27 }),
      rimMat: new THREE.MeshLambertMaterial({ color: 0xd9e2ec }),
      spokeMat: new THREE.MeshLambertMaterial({ color: 0x334155 }),
      darkMetalMat: new THREE.MeshLambertMaterial({ color: 0x2a3140 }),
      flameMat: new THREE.MeshBasicMaterial({
        color: 0x00f0ff,
        transparent: true,
        opacity: 0.9
      })
    };
    return shared;
  }

  function createNameTagSprite(name) {
    var THREE = window.THREE;
    var canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 64;
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = 'rgba(10, 16, 28, 0.72)';
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(12, 10, 232, 44, 14);
    } else {
      ctx.rect(12, 10, 232, 44);
    }
    ctx.fill();

    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.font = 'bold 26px system-ui, -apple-system, sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    var label = String(name).slice(0, 14);
    ctx.fillText(label, 128, 33);

    var tex = new THREE.CanvasTexture(canvas);
    tex.minFilter = THREE.LinearFilter;
    var mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
    var sprite = new THREE.Sprite(mat);
    sprite.scale.set(2.6, 0.65, 1);
    return { sprite: sprite, tex: tex, mat: mat };
  }

  // =========================================================================
  // 3D Car Mesh Generator
  // =========================================================================

  function buildCarMesh(blueprint, options) {
    var THREE = window.THREE;
    if (!THREE) {
      throw new Error('SketchRacer.CarBuilder.buildCarMesh requires window.THREE');
    }
    options = options || {};
    var bp = sanitizeBlueprint(blueprint);
    var res = getSharedResources();
    var m = computePolygonMetrics(bp.points);

    // Determine bottom reference so lowest wheel touches y = 0
    var maxBottomY = m.maxY;
    for (var i = 0; i < bp.wheels.length; i++) {
      var wb = bp.wheels[i].y + bp.wheels[i].r;
      if (wb > maxBottomY) maxBottomY = wb;
    }
    var centerX = (m.minX + m.maxX) * 0.5;

    function toZ(nx) {
      return (nx - centerX) * CAR_LENGTH;
    }
    function toY(ny) {
      return (maxBottomY - ny) * CAR_HEIGHT;
    }

    var group = new THREE.Group();
    var disposables = [];

    // 1. Extruded Chassis Body
    var shape = new THREE.Shape();
    for (var p = 0; p < bp.points.length; p++) {
      var pz = toZ(bp.points[p][0]);
      var py = toY(bp.points[p][1]);
      if (p === 0) shape.moveTo(pz, py);
      else shape.lineTo(pz, py);
    }
    shape.closePath();

    var extrudeGeo = new THREE.ExtrudeGeometry(shape, {
      depth: CAR_BODY_WIDTH,
      bevelEnabled: true,
      bevelThickness: 0.12,
      bevelSize: 0.08,
      bevelSegments: 1,
      curveSegments: 2
    });
    extrudeGeo.translate(0, 0, -CAR_BODY_WIDTH * 0.5);
    // Rotate -90 deg around Y: shape +X (pz) -> +Z (forward), shape +Y -> +Y (up)
    extrudeGeo.rotateY(-Math.PI / 2);
    extrudeGeo.computeVertexNormals();

    var bodyMat = new THREE.MeshLambertMaterial({
      color: new THREE.Color(bp.color || DEFAULT_COLOR)
    });
    var bodyMesh = new THREE.Mesh(extrudeGeo, bodyMat);
    group.add(bodyMesh);
    disposables.push(extrudeGeo, bodyMat);

    // 2. Wheels (left & right pairs)
    var wheels = [];
    for (var w = 0; w < bp.wheels.length; w++) {
      var wd = bp.wheels[w];
      var wz = toZ(wd.x);
      var wy = toY(wd.y);
      var wr = clamp(wd.r * CAR_HEIGHT, 0.24, 0.62);

      var sides = [WHEEL_TRACK, -WHEEL_TRACK];
      for (var s = 0; s < sides.length; s++) {
        var wheelGroup = new THREE.Group();
        wheelGroup.position.set(sides[s], wy, wz);

        var tire = new THREE.Mesh(res.tireGeo, res.tireMat);
        tire.scale.set(1, wr, wr);
        wheelGroup.add(tire);

        var rim = new THREE.Mesh(res.rimGeo, res.rimMat);
        rim.scale.set(1, wr, wr);
        wheelGroup.add(rim);

        var spoke = new THREE.Mesh(res.spokeGeo, res.spokeMat);
        spoke.scale.set(1, wr, wr);
        wheelGroup.add(spoke);

        group.add(wheelGroup);
        wheels.push(wheelGroup);
      }
    }

    // 3. Spoilers
    for (var sp = 0; sp < bp.spoilers.length; sp++) {
      var sd = bp.spoilers[sp];
      var sz = toZ(sd.x);
      var sy = toY(sd.y);

      var spoilerGroup = new THREE.Group();
      spoilerGroup.position.set(0, sy, sz);

      var leftStrut = new THREE.Mesh(res.strutGeo, res.darkMetalMat);
      leftStrut.position.set(CAR_BODY_WIDTH * 0.34, 0.2, 0);
      spoilerGroup.add(leftStrut);

      var rightStrut = new THREE.Mesh(res.strutGeo, res.darkMetalMat);
      rightStrut.position.set(-CAR_BODY_WIDTH * 0.34, 0.2, 0);
      spoilerGroup.add(rightStrut);

      var wing = new THREE.Mesh(res.wingGeo, bodyMat);
      wing.position.set(0, 0.44, -0.05);
      wing.rotation.x = 0.16;
      spoilerGroup.add(wing);

      group.add(spoilerGroup);
    }

    // 4. Boosters
    var boostFlames = [];
    for (var b = 0; b < bp.boosters.length; b++) {
      var bd = bp.boosters[b];
      var bz = toZ(bd.x);
      var by = toY(bd.y);

      var offsets = [-0.32, 0.32];
      for (var o = 0; o < offsets.length; o++) {
        var nozzle = new THREE.Mesh(res.nozzleGeo, res.darkMetalMat);
        nozzle.position.set(offsets[o], by, bz - 0.18);
        group.add(nozzle);

        var flame = new THREE.Mesh(res.flameGeo, res.flameMat);
        flame.position.set(offsets[o], by, bz - 0.36);
        flame.visible = false;
        group.add(flame);
        boostFlames.push(flame);
      }
    }

    // 5. Optional Floating Name Tag
    if (options.name) {
      var tag = createNameTagSprite(options.name);
      var topY = toY(m.minY);
      tag.sprite.position.set(0, topY + 0.95, 0);
      group.add(tag.sprite);
      disposables.push(tag.tex, tag.mat);
    }

    group.userData.wheels = wheels;
    group.userData.boostFlames = boostFlames;
    group.userData.dispose = function () {
      for (var d = 0; d < disposables.length; d++) {
        if (disposables[d] && typeof disposables[d].dispose === 'function') {
          disposables[d].dispose();
        }
      }
      disposables.length = 0;
    };

    return group;
  }

  // =========================================================================
  // Bot Blueprint Generator
  // =========================================================================

  function generateBotBlueprint(seedIndex) {
    var idx = Math.abs(Math.floor(Number(seedIndex) || 0));
    var archetypes = ['racer', 'monster', 'wedge', 'buggy', 'cyber'];
    var kind = archetypes[idx % archetypes.length];
    var color = BOT_COLORS[idx % BOT_COLORS.length];

    // Small deterministic jitter
    var jitter = ((idx * 37) % 11 - 5) * 0.006;
    var bp;

    if (kind === 'buggy') {
      bp = {
        points: [
          [0.14, 0.70], [0.18, 0.46], [0.34, 0.30], [0.56, 0.30],
          [0.70, 0.50], [0.88, 0.58], [0.88, 0.70], [0.16, 0.72]
        ],
        color: color,
        wheels: [
          { x: 0.24, y: 0.73, r: 0.115 },
          { x: 0.78, y: 0.74, r: 0.095 }
        ],
        spoilers: [{ x: 0.18, y: 0.45 }],
        boosters: [{ x: 0.14, y: 0.60 }]
      };
    } else if (kind === 'cyber') {
      bp = {
        points: [
          [0.10, 0.68], [0.12, 0.38], [0.46, 0.28], [0.88, 0.52],
          [0.90, 0.70], [0.12, 0.70]
        ],
        color: color,
        wheels: [
          { x: 0.24, y: 0.72, r: 0.10 },
          { x: 0.50, y: 0.72, r: 0.095 },
          { x: 0.76, y: 0.72, r: 0.10 }
        ],
        spoilers: [],
        boosters: [{ x: 0.10, y: 0.56 }]
      };
    } else {
      bp = getPreset(kind);
      bp.color = color;
    }

    // Apply subtle height variation
    bp.points = bp.points.map(function (p) {
      return [round3(clamp(p[0], 0.06, 0.94)), round3(clamp(p[1] + jitter, 0.16, 0.80))];
    });

    return sanitizeBlueprint(bp);
  }

  // =========================================================================
  // 2D Drawing Studio + Lightweight 3D Preview Controller
  // =========================================================================

  function createStudio(canvasEl, previewContainerEl, callbacks) {
    callbacks = callbacks || {};
    var ctx = canvasEl.getContext('2d');

    var blueprint = getPreset('racer');
    var undoStack = [];
    var tool = 'draw';
    var isDrawing = false;
    var activeStroke = [];
    var budgetFlash = 0;

    // 3D Preview state
    var previewRenderer = null;
    var previewScene = null;
    var previewCamera = null;
    var previewCarGroup = null;
    var previewRafId = null;
    var previewRunning = false;

    function pushUndo() {
      undoStack.push(cloneBlueprint(blueprint));
      if (undoStack.length > 25) undoStack.shift();
    }

    function notifyUpdate() {
      blueprint.inkUsed = computeInk(blueprint);
      var stats = computeStats(blueprint);
      if (typeof callbacks.onUpdate === 'function') {
        callbacks.onUpdate(stats, blueprint.inkUsed, cloneBlueprint(blueprint));
      }
      rebuildPreviewMesh();
      drawCanvas();
    }

    // ---- 2D Canvas Rendering ----

    function resizeCanvasIfNeeded() {
      var rect = canvasEl.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        var dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        var targetW = Math.round(rect.width * dpr);
        var targetH = Math.round(rect.height * dpr);
        if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
          canvasEl.width = targetW;
          canvasEl.height = targetH;
        }
      }
    }

    function drawCanvas() {
      resizeCanvasIfNeeded();
      var w = canvasEl.width;
      var h = canvasEl.height;

      // Background
      ctx.fillStyle = '#0d1526';
      ctx.fillRect(0, 0, w, h);

      // Blueprint grid
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.10)';
      ctx.lineWidth = 1;
      var cols = 16;
      var rows = 8;
      for (var c = 1; c < cols; c++) {
        var gx = (c / cols) * w;
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
        ctx.stroke();
      }
      for (var r = 1; r < rows; r++) {
        var gy = (r / rows) * h;
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
        ctx.stroke();
      }

      // Ground reference line
      var groundY = 0.84 * h;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(w * 0.04, groundY);
      ctx.lineTo(w * 0.96, groundY);
      ctx.stroke();
      ctx.setLineDash([]);

      // Direction hint
      ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
      ctx.font = 'bold ' + Math.max(11, Math.round(h * 0.04)) + 'px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('REAR', w * 0.04, h * 0.09);
      ctx.textAlign = 'right';
      ctx.fillText('FRONT \u2192', w * 0.96, h * 0.09);

      // Chassis polygon
      if (blueprint.points && blueprint.points.length >= 3) {
        ctx.save();
        ctx.beginPath();
        for (var i = 0; i < blueprint.points.length; i++) {
          var px = blueprint.points[i][0] * w;
          var py = blueprint.points[i][1] * h;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = blueprint.color + '44';
        ctx.fill();
        ctx.strokeStyle = blueprint.color;
        ctx.lineWidth = Math.max(2.5, h * 0.01);
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }

      // Active freehand stroke
      if (isDrawing && activeStroke.length > 1) {
        ctx.save();
        ctx.beginPath();
        for (var k = 0; k < activeStroke.length; k++) {
          var sx = activeStroke[k][0] * w;
          var sy = activeStroke[k][1] * h;
          if (k === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(2.5, h * 0.01);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.restore();
      }

      // Spoilers
      for (var sp = 0; sp < blueprint.spoilers.length; sp++) {
        var sd = blueprint.spoilers[sp];
        var spx = sd.x * w;
        var spy = sd.y * h;
        var sw = w * 0.055;
        var sh = h * 0.06;
        ctx.save();
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(spx, spy);
        ctx.lineTo(spx - sw * 0.25, spy - sh);
        ctx.stroke();

        ctx.fillStyle = blueprint.color;
        ctx.beginPath();
        ctx.moveTo(spx - sw * 0.8, spy - sh - 4);
        ctx.lineTo(spx + sw * 0.45, spy - sh + 2);
        ctx.lineTo(spx + sw * 0.4, spy - sh + 8);
        ctx.lineTo(spx - sw * 0.85, spy - sh + 2);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }

      // Boosters
      for (var b = 0; b < blueprint.boosters.length; b++) {
        var bd = blueprint.boosters[b];
        var bx = bd.x * w;
        var by = bd.y * h;
        var bw = w * 0.04;
        var bh = h * 0.045;
        ctx.save();
        // Flame
        ctx.fillStyle = '#00f0ff';
        ctx.beginPath();
        ctx.moveTo(bx - bw, by - bh * 0.5);
        ctx.lineTo(bx - bw * 2.1, by);
        ctx.lineTo(bx - bw, by + bh * 0.5);
        ctx.closePath();
        ctx.fill();
        // Nozzle
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.5;
        ctx.fillRect(bx - bw, by - bh * 0.65, bw, bh * 1.3);
        ctx.strokeRect(bx - bw, by - bh * 0.65, bw, bh * 1.3);
        ctx.restore();
      }

      // Wheels
      for (var wi = 0; wi < blueprint.wheels.length; wi++) {
        var wd = blueprint.wheels[wi];
        var wx = wd.x * w;
        var wy = wd.y * h;
        var wr = wd.r * h;
        ctx.save();
        ctx.beginPath();
        ctx.arc(wx, wy, wr, 0, Math.PI * 2);
        ctx.fillStyle = '#1e293b';
        ctx.fill();
        ctx.lineWidth = Math.max(2, wr * 0.16);
        ctx.strokeStyle = '#94a3b8';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(wx, wy, wr * 0.48, 0, Math.PI * 2);
        ctx.fillStyle = '#e2e8f0';
        ctx.fill();
        ctx.restore();
      }

      // Over-budget flash
      if (budgetFlash > 0) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 61, 113, 0.85)';
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
        ctx.restore();
        budgetFlash = 0;
      }
    }

    // ---- Pointer Interaction ----

    function getNormPos(evt) {
      var rect = canvasEl.getBoundingClientRect();
      var clientX = evt.touches ? evt.touches[0].clientX : evt.clientX;
      var clientY = evt.touches ? evt.touches[0].clientY : evt.clientY;
      return [
        clamp((clientX - rect.left) / rect.width, 0.03, 0.97),
        clamp((clientY - rect.top) / rect.height, 0.05, 0.92)
      ];
    }

    function flashBudget() {
      budgetFlash = 1;
      drawCanvas();
      setTimeout(drawCanvas, 220);
    }

    function eraseNearest(nx, ny) {
      var bestType = null;
      var bestIdx = -1;
      var bestDist = 0.095;

      for (var i = 0; i < blueprint.wheels.length; i++) {
        var dw = Math.hypot(blueprint.wheels[i].x - nx, blueprint.wheels[i].y - ny);
        if (dw < bestDist) {
          bestDist = dw;
          bestType = 'wheel';
          bestIdx = i;
        }
      }
      for (var j = 0; j < blueprint.spoilers.length; j++) {
        var ds = Math.hypot(blueprint.spoilers[j].x - nx, blueprint.spoilers[j].y - ny);
        if (ds < bestDist) {
          bestDist = ds;
          bestType = 'spoiler';
          bestIdx = j;
        }
      }
      for (var k = 0; k < blueprint.boosters.length; k++) {
        var db = Math.hypot(blueprint.boosters[k].x - nx, blueprint.boosters[k].y - ny);
        if (db < bestDist) {
          bestDist = db;
          bestType = 'booster';
          bestIdx = k;
        }
      }

      if (bestType === 'wheel') {
        if (blueprint.wheels.length > MIN_WHEELS) {
          pushUndo();
          blueprint.wheels.splice(bestIdx, 1);
          notifyUpdate();
        }
        return;
      }
      if (bestType === 'spoiler') {
        pushUndo();
        blueprint.spoilers.splice(bestIdx, 1);
        notifyUpdate();
        return;
      }
      if (bestType === 'booster') {
        pushUndo();
        blueprint.boosters.splice(bestIdx, 1);
        notifyUpdate();
        return;
      }
      // If nothing near, clear chassis points
      if (blueprint.points && blueprint.points.length > 0) {
        pushUndo();
        blueprint.points = [];
        notifyUpdate();
      }
    }

    function onPointerDown(evt) {
      if (evt.cancelable) evt.preventDefault();
      var pos = getNormPos(evt);
      var nx = pos[0], ny = pos[1];

      if (tool === 'draw') {
        isDrawing = true;
        activeStroke = [[nx, ny]];
        drawCanvas();
      } else if (tool === 'erase') {
        eraseNearest(nx, ny);
      } else if (tool === 'wheel') {
        var candidate = cloneBlueprint(blueprint);
        if (candidate.wheels.length >= MAX_WHEELS) {
          candidate.wheels.shift();
        }
        candidate.wheels.push({ x: round3(nx), y: round3(clamp(ny, 0.35, 0.86)), r: 0.095 });
        if (computeRawInk(candidate) <= MAX_INK) {
          pushUndo();
          blueprint = candidate;
          notifyUpdate();
        } else {
          flashBudget();
        }
      } else if (tool === 'spoiler') {
        var candS = cloneBlueprint(blueprint);
        if (candS.spoilers.length >= MAX_SPOILERS) {
          candS.spoilers.shift();
        }
        candS.spoilers.push({ x: round3(nx), y: round3(ny) });
        if (computeRawInk(candS) <= MAX_INK) {
          pushUndo();
          blueprint = candS;
          notifyUpdate();
        } else {
          flashBudget();
        }
      } else if (tool === 'booster') {
        var candB = cloneBlueprint(blueprint);
        if (candB.boosters.length >= MAX_BOOSTERS) {
          candB.boosters.shift();
        }
        candB.boosters.push({ x: round3(nx), y: round3(ny) });
        if (computeRawInk(candB) <= MAX_INK) {
          pushUndo();
          blueprint = candB;
          notifyUpdate();
        } else {
          flashBudget();
        }
      }
    }

    function onPointerMove(evt) {
      if (!isDrawing) return;
      if (evt.cancelable) evt.preventDefault();
      var pos = getNormPos(evt);
      var last = activeStroke[activeStroke.length - 1];
      if (!last || Math.hypot(pos[0] - last[0], pos[1] - last[1]) > 0.014) {
        activeStroke.push(pos);
        drawCanvas();
      }
    }

    function onPointerUp() {
      if (!isDrawing) return;
      isDrawing = false;
      if (activeStroke.length >= 4) {
        var simplified = simplifyPolygon(activeStroke, MAX_POINTS);
        if (simplified.length >= 3) {
          var cand = cloneBlueprint(blueprint);
          cand.points = simplified;
          if (computeRawInk(cand) <= MAX_INK) {
            pushUndo();
            blueprint = cand;
            notifyUpdate();
          } else {
            flashBudget();
          }
        }
      }
      activeStroke = [];
      drawCanvas();
    }

    canvasEl.addEventListener('mousedown', onPointerDown);
    window.addEventListener('mousemove', onPointerMove);
    window.addEventListener('mouseup', onPointerUp);
    canvasEl.addEventListener('touchstart', onPointerDown, { passive: false });
    window.addEventListener('touchmove', onPointerMove, { passive: false });
    window.addEventListener('touchend', onPointerUp);

    // ---- 3D Live Preview ----

    function initPreview() {
      if (!previewContainerEl || !window.THREE) return;
      var THREE = window.THREE;
      var w = previewContainerEl.clientWidth || 260;
      var h = previewContainerEl.clientHeight || 200;

      previewRenderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
      previewRenderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
      previewRenderer.setSize(w, h);
      previewContainerEl.innerHTML = '';
      previewContainerEl.appendChild(previewRenderer.domElement);

      previewScene = new THREE.Scene();
      previewCamera = new THREE.PerspectiveCamera(42, w / h, 0.1, 50);
      previewCamera.position.set(4.6, 2.7, 4.8);
      previewCamera.lookAt(0, 0.7, 0);

      var hemi = new THREE.HemisphereLight(0xeef6ff, 0x1e293b, 0.95);
      previewScene.add(hemi);
      var dir = new THREE.DirectionalLight(0xffffff, 0.85);
      dir.position.set(5, 8, 6);
      previewScene.add(dir);

      var discGeo = new THREE.CylinderGeometry(2.7, 2.9, 0.16, 24);
      var discMat = new THREE.MeshLambertMaterial({ color: 0x162238 });
      var disc = new THREE.Mesh(discGeo, discMat);
      disc.position.y = -0.09;
      previewScene.add(disc);
    }

    function rebuildPreviewMesh() {
      if (!previewScene) return;
      if (previewCarGroup) {
        previewScene.remove(previewCarGroup);
        if (previewCarGroup.userData && previewCarGroup.userData.dispose) {
          previewCarGroup.userData.dispose();
        }
        previewCarGroup = null;
      }
      previewCarGroup = buildCarMesh(blueprint);
      previewScene.add(previewCarGroup);
    }

    function renderPreviewFrame() {
      if (!previewRunning) return;
      previewRafId = window.requestAnimationFrame(renderPreviewFrame);
      if (!previewRenderer || !previewScene || !previewCamera) return;

      var w = previewContainerEl.clientWidth;
      var h = previewContainerEl.clientHeight;
      if (w > 10 && h > 10) {
        var curSize = previewRenderer.getSize(new window.THREE.Vector2());
        if (Math.abs(curSize.x - w) > 2 || Math.abs(curSize.y - h) > 2) {
          previewRenderer.setSize(w, h);
          previewCamera.aspect = w / h;
          previewCamera.updateProjectionMatrix();
        }
      }

      if (previewCarGroup) {
        previewCarGroup.rotation.y += 0.012;
      }
      previewRenderer.render(previewScene, previewCamera);
    }

    function startPreview() {
      if (!previewRenderer) {
        initPreview();
        rebuildPreviewMesh();
      }
      if (previewRunning) return;
      previewRunning = true;
      renderPreviewFrame();
    }

    function stopPreview() {
      previewRunning = false;
      if (previewRafId !== null) {
        window.cancelAnimationFrame(previewRafId);
        previewRafId = null;
      }
    }

    // Initialize
    initPreview();
    notifyUpdate();
    startPreview();

    return {
      setTool: function (t) {
        tool = t || 'draw';
        if (typeof callbacks.onToolChange === 'function') {
          callbacks.onToolChange(tool);
        }
      },
      setColor: function (hex) {
        if (/^#[0-9a-fA-F]{6}$/.test(hex || '')) {
          pushUndo();
          blueprint.color = hex;
          notifyUpdate();
        }
      },
      undo: function () {
        if (undoStack.length > 0) {
          blueprint = undoStack.pop();
          notifyUpdate();
        }
      },
      clear: function () {
        pushUndo();
        blueprint = {
          points: [],
          color: blueprint.color || DEFAULT_COLOR,
          wheels: [
            { x: 0.25, y: 0.74, r: 0.095 },
            { x: 0.75, y: 0.74, r: 0.095 }
          ],
          spoilers: [],
          boosters: [],
          inkUsed: 0
        };
        notifyUpdate();
      },
      loadPreset: function (name) {
        pushUndo();
        blueprint = getPreset(name);
        notifyUpdate();
      },
      getBlueprint: function () {
        return sanitizeBlueprint(blueprint);
      },
      loadBlueprint: function (bp) {
        pushUndo();
        blueprint = sanitizeBlueprint(bp);
        notifyUpdate();
      },
      startPreview: startPreview,
      stopPreview: stopPreview,
      destroy: function () {
        stopPreview();
        canvasEl.removeEventListener('mousedown', onPointerDown);
        window.removeEventListener('mousemove', onPointerMove);
        window.removeEventListener('mouseup', onPointerUp);
        canvasEl.removeEventListener('touchstart', onPointerDown);
        window.removeEventListener('touchmove', onPointerMove);
        window.removeEventListener('touchend', onPointerUp);
        if (previewCarGroup && previewCarGroup.userData && previewCarGroup.userData.dispose) {
          previewCarGroup.userData.dispose();
        }
        if (previewRenderer) {
          previewRenderer.dispose();
          previewRenderer = null;
        }
      }
    };
  }

  // =========================================================================
  // Export
  // =========================================================================

  window.SketchRacer.CarBuilder = {
    createStudio: createStudio,
    computeStats: computeStats,
    buildCarMesh: buildCarMesh,
    generateBotBlueprint: generateBotBlueprint,
    getPreset: getPreset,
    sanitizeBlueprint: sanitizeBlueprint,
    PRESETS: ['racer', 'monster', 'wedge']
  };
})();
