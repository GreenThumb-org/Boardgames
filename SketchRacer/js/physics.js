// SketchRacer/js/physics.js
// 60-FPS client-side arcade car physics, collisions, AI bot driver, and smooth remote interpolation.
// Coordinate convention (matches tracks.js):
//   Y is up; forward at yaw=0 is +Z:
//   forward(yaw) = (sin(yaw), 0, cos(yaw))
//   right(yaw)   = (-cos(yaw), 0, sin(yaw))
//   steer > 0 turns RIGHT (decreases yaw); steer < 0 turns LEFT (increases yaw).

(function () {
  'use strict';

  window.SketchRacer = window.SketchRacer || {};

  function clamp(v, lo, hi) {
    return v < lo ? lo : (v > hi ? hi : v);
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function wrapAngle(a) {
    while (a > Math.PI) a -= Math.PI * 2;
    while (a < -Math.PI) a += Math.PI * 2;
    return a;
  }

  function lerpAngle(a, b, t) {
    return a + wrapAngle(b - a) * t;
  }

  // Normalize a stat value whether passed as 0.7..1.3 multiplier or 1..10 rating
  function normStat(val, fallback) {
    if (typeof val !== 'number' || isNaN(val)) return fallback;
    if (val > 2.0) {
      // Assume 1..10 scale -> map to 0.85..1.20
      return 0.85 + clamp((val - 1) / 9, 0, 1) * 0.35;
    }
    return clamp(val, 0.75, 1.35);
  }

  // ---------------------------------------------------------------------------
  // Car State Factory
  // ---------------------------------------------------------------------------

  function createCarState(id, name, isBot, blueprint, stats, startSlot) {
    var slot = startSlot || { x: 0, y: 0, z: 0, yaw: 0 };
    var st = stats || {};
    return {
      id: id,
      name: name || (isBot ? 'Bot' : 'Player'),
      isBot: !!isBot,
      blueprint: blueprint || null,
      stats: {
        speed: normStat(st.speed, 1.0),
        accel: normStat(st.accel, 1.0),
        grip: normStat(st.grip, 1.0),
        boost: normStat(st.boost, 1.0)
      },

      // Transform
      x: slot.x,
      y: slot.y,
      z: slot.z,
      yaw: slot.yaw || 0,
      pitch: 0,
      roll: 0,

      // Velocity
      vx: 0,
      vy: 0,
      vz: 0,
      speed: 0,

      // Drift & Boost
      isDrifting: false,
      driftDir: 0,
      driftAngle: 0,
      driftCharge: 0,
      boostFuel: 0.35,
      boostTimer: 0,
      boosting: false,

      // Ground / Air
      grounded: true,
      airborneTime: 0,

      // Track & Lap state
      sampleIndex: -1,
      distAlongTrack: 0,
      lateralOffset: 0,
      onRoad: true,
      lap: 1,
      checkpointHalf: false,
      maxProgress: 0,
      totalProgress: 0,
      finished: false,
      finishTime: 0,
      wrongWay: false,

      // Cooldowns
      padCooldown: 0,
      rampCooldown: 0,

      // AI state
      aiSkill: 0.88 + Math.random() * 0.14,
      aiTargetLane: (Math.random() - 0.5) * 6,
      aiLaneTimer: 1.5 + Math.random() * 2.5,

      // Remote interpolation buffer
      remote: null
    };
  }

  // ---------------------------------------------------------------------------
  // 60-FPS Arcade Car Physics Step
  // ---------------------------------------------------------------------------

  var BASE_TOP_SPEED = 66;
  var BASE_ACCEL = 42;
  var BASE_BRAKE = 58;
  var BASE_REVERSE_MAX = -20;
  var GRAVITY = -44;

  function stepCar(car, input, track, dt, raceTime) {
    if (!dt || dt <= 0) return;
    var stepDt = Math.min(dt, 0.05);

    var throttle = clamp((input && input.throttle) || 0, -1, 1);
    var steer = clamp((input && input.steer) || 0, -1, 1);
    var wantDrift = !!(input && input.drift);
    var wantBoost = !!(input && input.boost);

    // Cooldowns
    if (car.padCooldown > 0) car.padCooldown = Math.max(0, car.padCooldown - stepDt);
    if (car.rampCooldown > 0) car.rampCooldown = Math.max(0, car.rampCooldown - stepDt);
    if (car.boostTimer > 0) car.boostTimer = Math.max(0, car.boostTimer - stepDt);

    // Manual boost consumption
    var boosting = car.boostTimer > 0;
    if (wantBoost && car.boostFuel > 0.02 && !car.finished) {
      boosting = true;
      car.boostFuel = Math.max(0, car.boostFuel - stepDt * (0.42 / car.stats.boost));
    }
    car.boosting = !!boosting;

    var surfaceFriction = (track && track.theme && track.theme.friction) || 1.0;
    var topSpeed = BASE_TOP_SPEED * car.stats.speed * (boosting ? 1.32 : 1.0);
    var accelRate = BASE_ACCEL * car.stats.accel * (boosting ? 1.55 : 1.0);

    // Forward & Right basis vectors (yaw=0 -> +Z)
    var fwdX = Math.sin(car.yaw);
    var fwdZ = Math.cos(car.yaw);
    var rightX = -Math.cos(car.yaw);
    var rightZ = Math.sin(car.yaw);

    // Decompose current horizontal velocity into forward & lateral
    var fwdSpeed = car.vx * fwdX + car.vz * fwdZ;
    var latSpeed = car.vx * rightX + car.vz * rightZ;

    // Drift state machine
    var canDrift = car.grounded && fwdSpeed > 18 && wantDrift;
    if (canDrift) {
      if (!car.isDrifting && Math.abs(steer) > 0.15) {
        car.isDrifting = true;
        car.driftDir = steer > 0 ? 1 : -1;
      }
      if (car.isDrifting) {
        car.driftCharge = Math.min(1.0, car.driftCharge + stepDt * (0.48 + 0.25 * Math.abs(steer)));
        var targetDriftAngle = -car.driftDir * (0.28 + 0.16 * Math.abs(steer));
        car.driftAngle = lerp(car.driftAngle, targetDriftAngle, 1 - Math.exp(-8 * stepDt));
      }
    } else {
      if (car.isDrifting) {
        // Release drift -> Drift-Turbo burst!
        if (car.driftCharge >= 0.25) {
          var burst = car.driftCharge;
          car.boostFuel = Math.min(1.0, car.boostFuel + burst * 0.45 * car.stats.boost);
          car.boostTimer = Math.max(car.boostTimer, 0.35 + burst * 0.65);
          fwdSpeed = Math.min(topSpeed * 1.25, fwdSpeed + 10 + burst * 14);
        }
        car.isDrifting = false;
        car.driftDir = 0;
        car.driftCharge = 0;
      }
      car.driftAngle = lerp(car.driftAngle, 0, 1 - Math.exp(-10 * stepDt));
    }

    // Steering (scaled by speed, reversed when backing up)
    var speedFactor = clamp(Math.abs(fwdSpeed) / 14, 0, 1);
    var highSpeedDamp = 1 - 0.32 * clamp(Math.abs(fwdSpeed) / BASE_TOP_SPEED, 0, 1);
    var steerDir = fwdSpeed >= -0.5 ? 1 : -1;
    var steerRate = (car.isDrifting ? 2.55 : 2.15) * car.stats.grip * highSpeedDamp;
    if (!car.grounded) steerRate *= 0.35;

    // Effective steer while drifting biases into the drift direction
    var effSteer = steer;
    if (car.isDrifting) {
      effSteer = car.driftDir * 0.55 + steer * 0.65;
    }
    car.yaw = wrapAngle(car.yaw - effSteer * steerDir * steerRate * speedFactor * stepDt);

    // Recompute basis after yaw update
    fwdX = Math.sin(car.yaw);
    fwdZ = Math.cos(car.yaw);
    rightX = -Math.cos(car.yaw);
    rightZ = Math.sin(car.yaw);

    // Longitudinal acceleration / braking / drag
    if (car.grounded) {
      if (throttle > 0.05) {
        if (fwdSpeed < 0) {
          fwdSpeed += BASE_BRAKE * throttle * stepDt;
        } else {
          fwdSpeed += accelRate * throttle * stepDt;
        }
      } else if (throttle < -0.05) {
        if (fwdSpeed > 1) {
          fwdSpeed += BASE_BRAKE * throttle * stepDt;
        } else {
          fwdSpeed += (accelRate * 0.55) * throttle * stepDt;
        }
      } else {
        // Natural rolling drag
        fwdSpeed *= Math.exp(-1.35 * stepDt);
      }

      if (boosting && throttle >= 0) {
        fwdSpeed = Math.max(fwdSpeed, Math.min(topSpeed, fwdSpeed + 28 * stepDt));
      }

      // Cap speed smoothly
      if (fwdSpeed > topSpeed) {
        fwdSpeed = lerp(fwdSpeed, topSpeed, 1 - Math.exp(-4.5 * stepDt));
      } else if (fwdSpeed < BASE_REVERSE_MAX) {
        fwdSpeed = BASE_REVERSE_MAX;
      }

      // Lateral grip (lower when drifting or on Frost ice)
      var gripStrength = (car.isDrifting ? 2.8 : 8.5) * car.stats.grip * surfaceFriction;
      latSpeed *= Math.exp(-gripStrength * stepDt);
    } else {
      // Mild air drag
      fwdSpeed *= Math.exp(-0.25 * stepDt);
      latSpeed *= Math.exp(-0.4 * stepDt);
    }

    // Recombine horizontal velocity
    car.vx = fwdX * fwdSpeed + rightX * latSpeed;
    car.vz = fwdZ * fwdSpeed + rightZ * latSpeed;
    car.speed = fwdSpeed;

    // Gravity & position integration
    car.vy += GRAVITY * stepDt;
    car.x += car.vx * stepDt;
    car.y += car.vy * stepDt;
    car.z += car.vz * stepDt;

    // Track projection, ground collision, boundaries, pads, ramps, laps
    if (track && window.SketchRacer.Tracks) {
      var sample = window.SketchRacer.Tracks.sampleTrackAt(track, car.x, car.z, car.sampleIndex);
      car.sampleIndex = sample.sampleIndex;
      car.lateralOffset = sample.lateralOffset;
      car.onRoad = sample.onRoad;

      // Ground landing
      if (car.y <= sample.groundY) {
        car.y = sample.groundY;
        if (car.vy < 0) car.vy = 0;
        car.grounded = true;
        car.airborneTime = 0;
      } else {
        car.grounded = false;
        car.airborneTime += stepDt;
      }

      // Visual pitch & roll
      var sObj = track.samples[sample.sampleIndex];
      var targetPitch = car.grounded ? -Math.asin(clamp(sObj.tangent.y, -0.5, 0.5)) : clamp(-car.vy * 0.015, -0.35, 0.35);
      var targetRoll = (sObj.bank || 0) + (car.isDrifting ? car.driftDir * 0.08 : -steer * 0.05 * speedFactor);
      car.pitch = lerp(car.pitch, targetPitch, 1 - Math.exp(-10 * stepDt));
      car.roll = lerp(car.roll, targetRoll, 1 - Math.exp(-10 * stepDt));

      // Soft track boundary bounce (never fall into void)
      var maxLat = track.roadWidth * 0.52;
      if (Math.abs(sample.lateralOffset) > maxLat) {
        var sign = sample.lateralOffset > 0 ? 1 : -1;
        var overshoot = Math.abs(sample.lateralOffset) - maxLat;
        car.x -= sObj.right.x * sign * overshoot;
        car.z -= sObj.right.z * sign * overshoot;
        car.lateralOffset = sign * maxLat;

        // Bounce velocity inward and shave a bit of speed
        var outwardVel = car.vx * sObj.right.x * sign + car.vz * sObj.right.z * sign;
        if (outwardVel > 0) {
          car.vx -= sObj.right.x * sign * outwardVel * 1.35;
          car.vz -= sObj.right.z * sign * outwardVel * 1.35;
          car.vx *= 0.88;
          car.vz *= 0.88;
        }
      }

      // Boost Pads
      if (car.grounded && car.padCooldown <= 0 && track.boostPads) {
        for (var bi = 0; bi < track.boostPads.length; bi++) {
          var bp = track.boostPads[bi];
          var bdx = car.x - bp.pos.x;
          var bdz = car.z - bp.pos.z;
          if (bdx * bdx + bdz * bdz <= bp.radius * bp.radius) {
            car.boostTimer = Math.max(car.boostTimer, 0.9);
            car.boostFuel = Math.min(1.0, car.boostFuel + 0.25);
            car.vx += bp.dir.x * 22;
            car.vz += bp.dir.z * 22;
            car.padCooldown = 0.7;
            break;
          }
        }
      }

      // Jump Ramps
      if (car.grounded && car.rampCooldown <= 0 && track.ramps) {
        for (var ri = 0; ri < track.ramps.length; ri++) {
          var rmp = track.ramps[ri];
          var rdx = car.x - rmp.pos.x;
          var rdz = car.z - rmp.pos.z;
          if (rdx * rdx + rdz * rdz <= rmp.radius * rmp.radius && fwdSpeed > 20) {
            car.vy = rmp.launchVy;
            car.grounded = false;
            car.rampCooldown = 1.1;
            break;
          }
        }
      }

      // Wrong-way detection
      var dotFwd = fwdX * sObj.tangent.x + fwdZ * sObj.tangent.z;
      car.wrongWay = (fwdSpeed > 4 && dotFwd < -0.35);

      // Lap & Checkpoint tracking
      var prevDist = car.distAlongTrack;
      var newDist = sample.distAlongTrack;
      var L = track.totalLength;

      if (newDist > L * 0.35 && newDist < L * 0.75) {
        car.checkpointHalf = true;
      }

      if (!car.finished && car.checkpointHalf && prevDist > L * 0.82 && newDist < L * 0.18) {
        car.checkpointHalf = false;
        if (car.lap >= track.laps) {
          car.finished = true;
          car.finishTime = raceTime || 0;
        } else {
          car.lap += 1;
        }
      }

      car.distAlongTrack = newDist;

      // Total race progress (for live leaderboard sorting)
      if (car.finished) {
        car.totalProgress = track.laps * L + 1000 - (car.finishTime || 0);
      } else {
        // Handle cars sitting slightly behind start line before lap 1 crossing
        var effectiveDist = (car.lap === 1 && !car.checkpointHalf && newDist > L * 0.85) ? (newDist - L) : newDist;
        car.totalProgress = (car.lap - 1) * L + effectiveDist;
        if (car.totalProgress > car.maxProgress) {
          car.maxProgress = car.totalProgress;
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Light Car-to-Car Collisions
  // ---------------------------------------------------------------------------

  function resolveCarCollisions(cars) {
    if (!cars || cars.length < 2) return;
    var minDist = 3.7;
    var minDist2 = minDist * minDist;

    for (var i = 0; i < cars.length; i++) {
      var a = cars[i];
      for (var j = i + 1; j < cars.length; j++) {
        var b = cars[j];
        if (Math.abs(a.y - b.y) > 2.6) continue;

        var dx = b.x - a.x;
        var dz = b.z - a.z;
        var d2 = dx * dx + dz * dz;
        if (d2 > 0.0001 && d2 < minDist2) {
          var d = Math.sqrt(d2);
          var nx = dx / d;
          var nz = dz / d;
          var overlap = (minDist - d) * 0.5;

          // Separate gently
          a.x -= nx * overlap;
          a.z -= nz * overlap;
          b.x += nx * overlap;
          b.z += nz * overlap;

          // Relative velocity along normal
          var rvx = b.vx - a.vx;
          var rvz = b.vz - a.vz;
          var velAlongNormal = rvx * nx + rvz * nz;
          if (velAlongNormal < 0) {
            var impulse = -velAlongNormal * 0.55;
            a.vx -= nx * impulse;
            a.vz -= nz * impulse;
            b.vx += nx * impulse;
            b.vz += nz * impulse;
          }
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // AI Bot Driver
  // ---------------------------------------------------------------------------

  function computeBotInput(car, track, allCars, dt) {
    if (!track || !track.samples || track.samples.length === 0) {
      return { throttle: 0, steer: 0, drift: false, boost: false };
    }
    if (car.finished) {
      return { throttle: 0.25, steer: 0, drift: false, boost: false };
    }

    var samples = track.samples;
    var N = samples.length;
    var curIdx = car.sampleIndex >= 0 ? car.sampleIndex : 0;

    // Periodically pick a subtle racing lane offset
    car.aiLaneTimer -= (dt || 0.016);
    if (car.aiLaneTimer <= 0) {
      car.aiLaneTimer = 2.0 + Math.random() * 2.5;
      car.aiTargetLane = (Math.random() - 0.5) * (track.roadWidth * 0.45);
    }

    // Look ahead further when moving faster
    var lookAheadSteps = Math.round(7 + clamp(car.speed / 10, 0, 8));
    var targetIdx = (curIdx + lookAheadSteps) % N;
    var farIdx = (curIdx + lookAheadSteps * 2) % N;
    var tSample = samples[targetIdx];
    var farSample = samples[farIdx];

    var tx = tSample.pos.x + tSample.right.x * car.aiTargetLane;
    var tz = tSample.pos.z + tSample.right.z * car.aiTargetLane;

    // Slight avoidance of nearby cars ahead
    if (allCars) {
      for (var i = 0; i < allCars.length; i++) {
        var other = allCars[i];
        if (other === car) continue;
        var odx = other.x - car.x;
        var odz = other.z - car.z;
        var od2 = odx * odx + odz * odz;
        if (od2 < 64 && od2 > 0.1) {
          tx -= odx * 0.35;
          tz -= odz * 0.35;
        }
      }
    }

    var desiredYaw = Math.atan2(tx - car.x, tz - car.z);
    var yawErr = wrapAngle(desiredYaw - car.yaw);

    // Positive steer turns RIGHT (decreases yaw), so steer = -yawErr
    var steer = clamp(-yawErr * 2.2, -1, 1);

    // Measure upcoming corner sharpness
    var curTang = samples[curIdx].tangent;
    var farTang = farSample.tangent;
    var cornerDot = curTang.x * farTang.x + curTang.z * farTang.z;

    var throttle = car.aiSkill;
    if (cornerDot < 0.72 && car.speed > 44) {
      throttle = 0.35;
    }

    var drift = (Math.abs(yawErr) > 0.42 && car.speed > 34);
    var boost = (cornerDot > 0.92 && Math.abs(yawErr) < 0.18 && car.boostFuel > 0.35);

    return {
      throttle: throttle,
      steer: steer,
      drift: drift,
      boost: boost
    };
  }

  // ---------------------------------------------------------------------------
  // Smooth Remote Car Interpolation (15 Hz -> 60 FPS)
  // ---------------------------------------------------------------------------

  function applyRemoteSnapshot(car, snap, now) {
    if (!car || !snap) return;
    var t = typeof now === 'number' ? now : performance.now();
    if (!car.remote) {
      // Snap immediately on first packet
      car.x = snap.x;
      car.y = snap.y;
      car.z = snap.z;
      car.yaw = snap.yaw || 0;
      car.vx = snap.vx || 0;
      car.vy = snap.vy || 0;
      car.vz = snap.vz || 0;
    }
    car.remote = {
      x: snap.x,
      y: snap.y,
      z: snap.z,
      yaw: snap.yaw || 0,
      pitch: snap.pitch || 0,
      roll: snap.roll || 0,
      vx: snap.vx || 0,
      vy: snap.vy || 0,
      vz: snap.vz || 0,
      speed: snap.speed || 0,
      driftAngle: snap.driftAngle || 0,
      boostTimer: snap.boostTimer || 0,
      boosting: !!(snap.boosting || snap.b || snap.boostTimer > 0),
      recvTime: t
    };
    car.boosting = car.remote.boosting;
    if (typeof snap.lap === 'number') car.lap = snap.lap;
    if (typeof snap.totalProgress === 'number') car.totalProgress = snap.totalProgress;
    if (typeof snap.finished === 'boolean') car.finished = snap.finished;
    if (typeof snap.finishTime === 'number') car.finishTime = snap.finishTime;
  }

  function interpolateRemoteCar(car, dt) {
    if (!car || !car.remote || !dt || dt <= 0) return;
    var r = car.remote;
    var stepDt = Math.min(dt, 0.05);

    // Dead-reckon target forward slightly (capped at 150ms to prevent overshoot)
    var ageSec = clamp((performance.now() - r.recvTime) * 0.001, 0, 0.15);
    var targetX = r.x + r.vx * ageSec;
    var targetY = r.y + r.vy * ageSec;
    var targetZ = r.z + r.vz * ageSec;

    // Teleport guard if car respawned or jumped > 35 units
    var dx = targetX - car.x;
    var dz = targetZ - car.z;
    if (dx * dx + dz * dz > 1225) {
      car.x = targetX;
      car.y = targetY;
      car.z = targetZ;
      car.yaw = r.yaw;
      return;
    }

    var alpha = 1 - Math.exp(-14 * stepDt);
    car.x = lerp(car.x, targetX, alpha);
    car.y = lerp(car.y, targetY, alpha);
    car.z = lerp(car.z, targetZ, alpha);
    car.yaw = lerpAngle(car.yaw, r.yaw, alpha);
    car.pitch = lerp(car.pitch, r.pitch, alpha);
    car.roll = lerp(car.roll, r.roll, alpha);
    car.driftAngle = lerp(car.driftAngle, r.driftAngle, alpha);
    car.vx = r.vx;
    car.vy = r.vy;
    car.vz = r.vz;
    car.speed = r.speed;
    car.boostTimer = r.boostTimer;
    car.boosting = !!r.boosting;
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  window.SketchRacer.Physics = {
    createCarState: createCarState,
    stepCar: stepCar,
    resolveCarCollisions: resolveCarCollisions,
    computeBotInput: computeBotInput,
    applyRemoteSnapshot: applyRemoteSnapshot,
    interpolateRemoteCar: interpolateRemoteCar
  };
})();
