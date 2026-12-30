// Pure ESM Keyboard-Fit Steering, Pedal Envelopes, Cruise Control & Reset Helpers
// Zero external dependencies so unit tests can verify driving physics deterministically.

export const RESET_COOLDOWN_S = 1.6;
export const POST_RESET_GRACE_S = 0.32;
export const MIN_CRUISE_SPEED_MS = 6.0;   // ~22 km/h
export const DEFAULT_CRUISE_SPEED_MS = 25.0; // 90 km/h relaxed touring default

function clamp(v, min, max) {
  return v < min ? min : (v > max ? max : v);
}

function smooth01(t) {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Shortest-arc angle interpolation in radians across the [-PI, PI] boundary.
 */
export function lerpAngleRad(a, b, t) {
  let diff = b - a;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * clamp(t, 0, 1);
}

/**
 * Progressive 2-stage keyboard steering model:
 * - Quick taps (<140ms) produce fine, non-twitchy lane micro-adjustments via S-curve shaping.
 * - Sustained holds smoothly ramp into full speed-sensitive turn lock.
 * - Releasing steering self-centers briskly and cleanly with zero overshoot.
 * - Counter-steering crosses center rapidly so catching slides or S-bends feels immediate.
 */
export function stepKeyboardSteer(state, rawSteerInput, forwardSpeedMs, opts = {}, dt = 1 / 120) {
  const steerInput = clamp(Number(rawSteerInput) || 0, -1, 1);
  const absSpeed = Math.abs(Number(forwardSpeedMs) || 0);
  const handbrake = !!opts.handbrake;

  if (Math.abs(steerInput) > 0.01) {
    const isCounterSteer = steerInput * state.steerAxis < -0.015;
    if (isCounterSteer) {
      // Fast transition across center when reversing steering direction
      const counterRate = 10.8;
      state.steerAxis += Math.sign(steerInput) * counterRate * dt;
      if (steerInput * state.steerAxis >= 0) {
        state.holdTime = 0.04;
      }
    } else {
      state.holdTime = Math.min(0.6, state.holdTime + dt);
      const ramp = smooth01(state.holdTime / 0.25);
      const buildRate = 2.25 + 3.65 * ramp;
      const delta = steerInput - state.steerAxis;
      state.steerAxis += Math.sign(delta) * Math.min(Math.abs(delta), buildRate * dt);
    }
    state.steerAxis = clamp(state.steerAxis, -1, 1);
  } else {
    // Crisp, speed-linked self-centering without oscillation
    state.holdTime = Math.max(0, state.holdTime - dt * 5.0);
    const centerRate = 7.8 + Math.min(4.2, absSpeed * 0.11);
    const expDecay = Math.exp(-centerRate * dt);
    state.steerAxis *= expDecay;
    // Small linear finish so wheel reaches exact dead-center cleanly
    const linStep = 1.6 * dt;
    if (Math.abs(state.steerAxis) <= linStep) {
      state.steerAxis = 0;
    } else {
      state.steerAxis -= Math.sign(state.steerAxis) * linStep;
    }
  }

  // Non-linear S-curve response: gentle near center for micro-taps, full lock at +-1
  const absAxis = Math.abs(state.steerAxis);
  const shapedAxis = Math.sign(state.steerAxis) * (0.34 * absAxis + 0.66 * absAxis * absAxis);

  // Smooth continuous speed-sensitive maximum steering lock
  const speedAtten = clamp(1.0 / (1.0 + Math.pow(absSpeed / 26.5, 1.45)), 0.24, 1.0);
  const maxSteer = (handbrake ? 0.62 : 0.55) * speedAtten;
  const targetSteerAngle = shapedAxis * maxSteer;

  const actuatorAlpha = 1 - Math.exp(-19.0 * dt);
  state.steerAngle += (targetSteerAngle - state.steerAngle) * actuatorAlpha;
  if (Math.abs(state.steerAngle) < 1e-5 && steerInput === 0) {
    state.steerAngle = 0;
  }

  return state.steerAngle;
}

/**
 * Smooths binary keyboard throttle/brake inputs into progressive analog pedal pressure
 * and evaluates optional Cruise Control (Tempomat).
 */
export function stepPedalsAndCruise(state, rawThrottle, handbrake, forwardSpeedMs, maxSpeedMs, dt) {
  const input = clamp(Number(rawThrottle) || 0, -1, 1);

  // Braking or handbrake immediately disengages Cruise Control
  if (state.cruiseActive && (input < -0.08 || handbrake)) {
    state.cruiseActive = false;
  }

  let desiredThrottle = 0;
  let desiredBrake = 0;

  if (input > 0.01) {
    desiredThrottle = input;
  } else if (input < -0.01) {
    desiredBrake = -input;
  } else if (state.cruiseActive && !handbrake) {
    const target = clamp(state.cruiseSpeed, MIN_CRUISE_SPEED_MS, maxSpeedMs);
    const err = target - forwardSpeedMs;
    if (err > 0.15) {
      desiredThrottle = clamp(err * 0.22, 0.08, 0.88);
    } else if (err < -1.8) {
      desiredBrake = clamp((-err - 1.8) * 0.12, 0, 0.35);
    }
  }

  // Post-reset grace softly fades throttle back in over 0.32s so resets never lurch
  if (state.postResetGrace > 0) {
    state.postResetGrace = Math.max(0, state.postResetGrace - dt);
    const graceScale = 1 - state.postResetGrace / POST_RESET_GRACE_S;
    desiredThrottle *= smooth01(graceScale);
  }

  const throttleRate = desiredThrottle > state.throttlePedal ? 7.2 : 11.0;
  const brakeRate = desiredBrake > state.brakePedal ? 6.8 : 13.0;

  state.throttlePedal += (desiredThrottle - state.throttlePedal) * (1 - Math.exp(-throttleRate * dt));
  state.brakePedal += (desiredBrake - state.brakePedal) * (1 - Math.exp(-brakeRate * dt));

  if (state.throttlePedal < 0.002 && desiredThrottle === 0) state.throttlePedal = 0;
  if (state.brakePedal < 0.002 && desiredBrake === 0) state.brakePedal = 0;

  return {
    throttlePedal: state.throttlePedal,
    brakePedal: state.brakePedal,
    cruiseActive: state.cruiseActive
  };
}
