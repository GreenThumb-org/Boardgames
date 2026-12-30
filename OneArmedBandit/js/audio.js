/**
 * OneArmedBandit — Studio-Grade Procedural Web Audio Synthesizer & Casino Showband Engine
 * 100% Web Audio API synthesis with zero external audio assets.
 * Exposes window.BanditAudio (and CommonJS module.exports for headless/Node verification).
 */
(function (root) {
  'use strict';

  var NOTE = {
    C2: 65.41, D2: 73.42, Eb2: 77.78, E2: 82.41, F2: 87.31, G2: 98.00, Ab2: 103.83, A2: 110.00, Bb2: 116.54, B2: 123.47,
    C3: 130.81, D3: 146.83, Eb3: 155.56, E3: 164.81, F3: 174.61, G3: 196.00, Ab3: 207.65, A3: 220.00, Bb3: 233.08, B3: 246.94,
    C4: 261.63, D4: 293.66, Eb4: 311.13, E4: 329.63, F4: 349.23, Fs4: 369.99, G4: 392.00, Ab4: 415.30, A4: 440.00, Bb4: 466.16, B4: 493.88,
    C5: 523.25, D5: 587.33, Eb5: 622.25, E5: 659.25, F5: 698.46, Fs5: 739.99, G5: 783.99, Ab5: 830.61, A5: 880.00, Bb5: 932.33, B5: 987.77,
    C6: 1046.50, D6: 1174.66, Eb6: 1244.51, E6: 1318.51, F6: 1396.91, G6: 1567.98, A6: 1760.00, B6: 1975.53,
    C7: 2093.00, D7: 2349.32
  };

  var ctx = null;
  var masterGain = null;
  var warmthFilter = null;
  var compressor = null;
  var fxInput = null;
  var whiteNoiseBuf = null;
  var pinkNoiseBuf = null;

  var muted = false;
  var volume = 0.8;

  // Active tracked groups for instant leak-free cancellation
  var spinGroup = null;
  var suspenseGroup = null;
  var feverGroup = null;
  var fanfareGroup = null;
  var feverRequested = false;

  // Throttling timestamps (ms) so 60fps hooks never overload audio nodes
  var lastSpinTickGlobalMs = 0;
  var lastSpinTickColMs = [0, 0, 0];
  var lastLeverPullMs = 0;
  var recentFireworkTimes = [];

  function nowMs() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  function clamp(val, min, max) {
    var n = Number(val);
    if (!Number.isFinite(n)) return min;
    return n < min ? min : (n > max ? max : n);
  }

  function clampFreq(audioCtx, hz) {
    var nyquistSafe = ((audioCtx && audioCtx.sampleRate) ? audioCtx.sampleRate : 44100) * 0.45;
    var maxHz = Math.min(18000, nyquistSafe);
    return clamp(hz, 12, maxHz);
  }

  function safeTime(audioCtx, t) {
    var cur = audioCtx ? audioCtx.currentTime : 0;
    return Number.isFinite(t) && t >= cur ? t : cur;
  }

  function getAudioContextClass() {
    if (typeof window !== 'undefined') {
      return window.AudioContext || window.webkitAudioContext || null;
    }
    if (typeof globalThis !== 'undefined') {
      return globalThis.AudioContext || globalThis.webkitAudioContext || null;
    }
    return null;
  }

  function buildNoiseBuffers(audioCtx) {
    var sr = audioCtx.sampleRate || 44100;
    var len = Math.floor(sr * 2.0);

    var wBuf = audioCtx.createBuffer(1, len, sr);
    var wData = wBuf.getChannelData(0);
    for (var i = 0; i < len; i++) {
      wData[i] = Math.random() * 2 - 1;
    }
    // Smooth loop boundary over 256 samples to prevent wrap clicks
    var cross = Math.min(256, Math.floor(len / 8));
    for (var c = 0; c < cross; c++) {
      var alpha = c / cross;
      wData[len - cross + c] = wData[len - cross + c] * (1 - alpha) + wData[c] * alpha;
    }
    whiteNoiseBuf = wBuf;

    var pBuf = audioCtx.createBuffer(1, len, sr);
    var pData = pBuf.getChannelData(0);
    var b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (var j = 0; j < len; j++) {
      var white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      var pink = b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362;
      b6 = white * 0.115926;
      pData[j] = clamp(pink * 0.11, -1, 1);
    }
    for (var k = 0; k < cross; k++) {
      var mix = k / cross;
      pData[len - cross + k] = pData[len - cross + k] * (1 - mix) + pData[k] * mix;
    }
    pinkNoiseBuf = pBuf;
  }

  function buildShimmerImpulse(audioCtx) {
    var sr = audioCtx.sampleRate || 44100;
    var dur = 0.62;
    var len = Math.max(1, Math.floor(sr * dur));
    var impulse = audioCtx.createBuffer(2, len, sr);
    for (var ch = 0; ch < 2; ch++) {
      var data = impulse.getChannelData(ch);
      var lp = 0;
      for (var i = 0; i < len; i++) {
        var t = i / len;
        var preBloom = i < sr * 0.014 ? (i / (sr * 0.014)) : 1.0;
        var env = preBloom * Math.pow(1 - t, 2.85);
        var raw = Math.random() * 2 - 1;
        lp = lp * 0.52 + raw * 0.48;
        // Subtle airy high shimmer modulation decorrelated per stereo channel
        var sheen = Math.sin(i * (ch === 0 ? 0.19 : 0.23)) * 0.16;
        data[i] = (lp * 0.84 + sheen * raw) * env * 0.65;
      }
    }
    return impulse;
  }

  function createPanner(audioCtx, panValue, atTime) {
    var p = clamp(panValue, -1, 1);
    if (audioCtx && typeof audioCtx.createStereoPanner === 'function') {
      try {
        var sp = audioCtx.createStereoPanner();
        sp.pan.setValueAtTime(p, safeTime(audioCtx, atTime));
        return sp;
      } catch (_) {}
    }
    return audioCtx.createGain();
  }

  function ensureContext(resumeIfSuspended) {
    try {
      var AudioCtx = getAudioContextClass();
      if (!AudioCtx) return null;

      if (!ctx) {
        ctx = new AudioCtx();
        buildNoiseBuffers(ctx);

        // Master DynamicsCompressorNode per exact studio bus specification
        compressor = ctx.createDynamicsCompressor();
        compressor.threshold.setValueAtTime(-10, ctx.currentTime);
        compressor.knee.setValueAtTime(12, ctx.currentTime);
        compressor.ratio.setValueAtTime(6, ctx.currentTime);
        compressor.attack.setValueAtTime(0.003, ctx.currentTime);
        compressor.release.setValueAtTime(0.15, ctx.currentTime);
        compressor.connect(ctx.destination);

        // Subtle warm low-shelf body before the master compressor
        warmthFilter = ctx.createBiquadFilter();
        warmthFilter.type = 'lowshelf';
        warmthFilter.frequency.setValueAtTime(clampFreq(ctx, 135), ctx.currentTime);
        warmthFilter.gain.setValueAtTime(1.6, ctx.currentTime);
        warmthFilter.connect(compressor);

        // Master volume GainNode
        masterGain = ctx.createGain();
        masterGain.gain.setValueAtTime(muted ? 0 : volume, ctx.currentTime);
        masterGain.connect(warmthFilter);

        // Stereo Shimmer Convolver + Ping-Pong Delay Bus for lush win fanfares
        fxInput = ctx.createGain();
        fxInput.gain.setValueAtTime(1.0, ctx.currentTime);

        // 1. Convolver shimmer hall branch
        if (typeof ctx.createConvolver === 'function') {
          try {
            var revHP = ctx.createBiquadFilter();
            revHP.type = 'highpass';
            revHP.frequency.setValueAtTime(clampFreq(ctx, 360), ctx.currentTime);

            var convolver = ctx.createConvolver();
            convolver.buffer = buildShimmerImpulse(ctx);

            var revWet = ctx.createGain();
            revWet.gain.setValueAtTime(0.24, ctx.currentTime);

            fxInput.connect(revHP);
            revHP.connect(convolver);
            convolver.connect(revWet);
            revWet.connect(masterGain);
          } catch (_) {}
        }

        // 2. Short stereo ping-pong slap delay branch
        if (typeof ctx.createDelay === 'function') {
          try {
            var delayL = ctx.createDelay(0.5);
            var delayR = ctx.createDelay(0.5);
            delayL.delayTime.setValueAtTime(0.088, ctx.currentTime);
            delayR.delayTime.setValueAtTime(0.132, ctx.currentTime);

            var dampFilter = ctx.createBiquadFilter();
            dampFilter.type = 'lowpass';
            dampFilter.frequency.setValueAtTime(clampFreq(ctx, 4600), ctx.currentTime);

            var fbL = ctx.createGain();
            var fbR = ctx.createGain();
            fbL.gain.setValueAtTime(0.21, ctx.currentTime);
            fbR.gain.setValueAtTime(0.21, ctx.currentTime);

            var panL = createPanner(ctx, -0.65, ctx.currentTime);
            var panR = createPanner(ctx, 0.65, ctx.currentTime);

            var delayWet = ctx.createGain();
            delayWet.gain.setValueAtTime(0.15, ctx.currentTime);

            fxInput.connect(dampFilter);
            dampFilter.connect(delayL);
            dampFilter.connect(delayR);

            delayL.connect(fbL);
            fbL.connect(delayR);
            delayR.connect(fbR);
            fbR.connect(delayL);

            delayL.connect(panL);
            delayR.connect(panR);
            panL.connect(delayWet);
            panR.connect(delayWet);
            delayWet.connect(masterGain);
          } catch (_) {}
        }
      }

      if (resumeIfSuspended && ctx && ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        var p = ctx.resume();
        if (p && typeof p.catch === 'function') {
          p.catch(function () {});
        }
      }
      return ctx;
    } catch (_) {
      return null;
    }
  }

  // =========================================================================
  // Tracked Voice Group Management (leak-free cancellation & fadeout)
  // =========================================================================

  function createTrackGroup(audioCtx, fxSendAmount) {
    var now = audioCtx.currentTime;
    var bus = audioCtx.createGain();
    bus.gain.setValueAtTime(1.0, now);
    bus.connect(masterGain);

    var fxSend = null;
    if (fxSendAmount > 0 && fxInput) {
      fxSend = audioCtx.createGain();
      fxSend.gain.setValueAtTime(fxSendAmount, now);
      bus.connect(fxSend);
      fxSend.connect(fxInput);
    }

    return {
      ctx: audioCtx,
      bus: bus,
      fxSend: fxSend,
      sources: new Set(),
      nodes: new Set(),
      timers: new Set(),
      intervals: new Set(),
      stopped: false
    };
  }

  function trackSource(group, sourceNode, tailNode) {
    if (!group) {
      if (tailNode) {
        sourceNode.onended = function () {
          try { tailNode.disconnect(); } catch (_) {}
        };
      }
      return;
    }
    group.sources.add(sourceNode);
    if (tailNode) {
      group.nodes.add(tailNode);
    }
    sourceNode.onended = function () {
      group.sources.delete(sourceNode);
      if (tailNode) {
        group.nodes.delete(tailNode);
        try { tailNode.disconnect(); } catch (_) {}
      }
    };
  }

  function trackTimeout(group, fn, delayMs) {
    var id = setTimeout(function () {
      if (group) group.timers.delete(id);
      if (group && group.stopped) return;
      try { fn(); } catch (_) {}
    }, Math.max(0, delayMs));
    if (group) group.timers.add(id);
    return id;
  }

  function trackInterval(group, fn, intervalMs) {
    var id = setInterval(function () {
      if (group && group.stopped) {
        clearInterval(id);
        return;
      }
      try { fn(); } catch (_) {}
    }, Math.max(10, intervalMs));
    if (group) group.intervals.add(id);
    return id;
  }

  function stopTrackGroup(group, fadeSeconds) {
    if (!group || group.stopped) return;
    group.stopped = true;

    group.timers.forEach(function (id) {
      clearTimeout(id);
    });
    group.timers.clear();

    group.intervals.forEach(function (id) {
      clearInterval(id);
    });
    group.intervals.clear();

    try {
      var audioCtx = group.ctx;
      var fade = clamp(fadeSeconds, 0.012, 0.5);
      var now = audioCtx.currentTime;
      var currentVal = Math.max(0.0001, group.bus.gain.value || 1.0);
      group.bus.gain.cancelScheduledValues(now);
      group.bus.gain.setValueAtTime(currentVal, now);
      group.bus.gain.linearRampToValueAtTime(0.0001, now + fade);

      var stopAt = now + fade + 0.008;
      group.sources.forEach(function (src) {
        try { src.stop(stopAt); } catch (_) {
          try { src.stop(); } catch (_e) {}
        }
      });
      group.sources.clear();

      setTimeout(function () {
        group.nodes.forEach(function (n) {
          try { n.disconnect(); } catch (_) {}
        });
        group.nodes.clear();
        try { group.bus.disconnect(); } catch (_) {}
        if (group.fxSend) {
          try { group.fxSend.disconnect(); } catch (_) {}
        }
      }, Math.ceil((fade + 0.045) * 1000));
    } catch (_) {}
  }

  // =========================================================================
  // Studio Synthesis Voice Primitives
  // =========================================================================

  /**
   * Crystalline FM Bell / Glockenspiel / Chime voice
   */
  function synthFMBell(audioCtx, dest, group, opts) {
    var freq = clampFreq(audioCtx, opts.freq || NOTE.C5);
    var t0 = safeTime(audioCtx, opts.time);
    var dur = clamp(opts.duration || 0.45, 0.04, 4.5);
    var amp = clamp(opts.gain || 0.16, 0.001, 0.8);
    var ratio = opts.ratio || 2.0;
    var modIdx = opts.modIndex !== undefined ? opts.modIndex : 2.8;
    var panVal = opts.pan || 0;

    var panner = createPanner(audioCtx, panVal, t0);
    var outGain = audioCtx.createGain();
    outGain.gain.setValueAtTime(0.0001, t0);
    outGain.gain.linearRampToValueAtTime(amp, t0 + 0.004);
    outGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, amp * 0.35), t0 + dur * 0.28);
    outGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    // Carrier
    var carrier = audioCtx.createOscillator();
    carrier.type = 'sine';
    carrier.frequency.setValueAtTime(freq, t0);

    // FM Modulator
    var mod = audioCtx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(clampFreq(audioCtx, freq * ratio), t0);

    var modGain = audioCtx.createGain();
    var peakDev = Math.min(4500, freq * modIdx);
    modGain.gain.setValueAtTime(Math.max(0.1, peakDev), t0);
    modGain.gain.exponentialRampToValueAtTime(0.1, t0 + Math.min(dur * 0.55, 0.38));

    mod.connect(modGain);
    modGain.connect(carrier.frequency);
    carrier.connect(outGain);

    // Subtle upper harmonic crystal air
    var airOsc = null;
    if (freq * 2 < ((audioCtx.sampleRate || 44100) * 0.42)) {
      airOsc = audioCtx.createOscillator();
      airOsc.type = 'sine';
      airOsc.frequency.setValueAtTime(clampFreq(audioCtx, freq * 2), t0);
      var airGain = audioCtx.createGain();
      airGain.gain.setValueAtTime(amp * 0.18, t0);
      airGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.45);
      airOsc.connect(airGain);
      airGain.connect(outGain);
    }

    outGain.connect(panner);
    panner.connect(dest);

    trackSource(group, carrier, panner);
    trackSource(group, mod, null);
    carrier.start(t0);
    mod.start(t0);
    carrier.stop(t0 + dur + 0.02);
    mod.stop(t0 + dur + 0.02);

    if (airOsc) {
      trackSource(group, airOsc, null);
      airOsc.start(t0);
      airOsc.stop(t0 + dur * 0.5 + 0.02);
    }
  }

  /**
   * Lush Vegas Showband Polyphonic Brass / Detuned Stereo Supersaw Chord
   */
  function synthShowbandBrass(audioCtx, dest, group, opts) {
    var freqs = opts.freqs || [NOTE.C4, NOTE.E4, NOTE.G4];
    var t0 = safeTime(audioCtx, opts.time);
    var dur = clamp(opts.duration || 0.6, 0.06, 6.0);
    var perNoteGain = clamp((opts.gain || 0.22) / Math.sqrt(Math.max(1, freqs.length)), 0.005, 0.35);
    var attack = clamp(opts.attack || 0.022, 0.005, 0.25);
    var peakCutoff = clampFreq(audioCtx, opts.brightness || 3800);
    var spread = opts.spread !== undefined ? opts.spread : 0.55;

    for (var i = 0; i < freqs.length; i++) {
      var f = clampFreq(audioCtx, freqs[i]);
      var basePan = freqs.length > 1 ? ((i / (freqs.length - 1)) * 2 - 1) * spread : 0;

      var filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.Q.setValueAtTime(1.45, t0);
      filter.frequency.setValueAtTime(clampFreq(audioCtx, Math.max(380, f * 1.25)), t0);
      filter.frequency.exponentialRampToValueAtTime(peakCutoff, t0 + attack * 1.25);
      filter.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, peakCutoff * 0.56), t0 + Math.min(dur * 0.7, attack + 0.38));

      var vca = audioCtx.createGain();
      vca.gain.setValueAtTime(0.0001, t0);
      vca.gain.linearRampToValueAtTime(perNoteGain, t0 + attack);
      var sustainEnd = Math.max(t0 + attack + 0.01, t0 + dur * 0.76);
      vca.gain.setValueAtTime(perNoteGain * 0.86, sustainEnd);
      vca.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

      var panner = createPanner(audioCtx, basePan, t0);

      // Pair of detuned sawtooth waves with subtle brass attack lip-scoop
      var oscA = audioCtx.createOscillator();
      var oscB = audioCtx.createOscillator();
      oscA.type = 'sawtooth';
      oscB.type = 'sawtooth';

      oscA.frequency.setValueAtTime(clampFreq(audioCtx, f * 0.988), t0);
      oscA.frequency.exponentialRampToValueAtTime(f, t0 + 0.018);
      oscA.detune.setValueAtTime(-7.5, t0);

      oscB.frequency.setValueAtTime(clampFreq(audioCtx, f * 0.992), t0);
      oscB.frequency.exponentialRampToValueAtTime(f, t0 + 0.016);
      oscB.detune.setValueAtTime(7.5, t0);

      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(vca);
      vca.connect(panner);
      panner.connect(dest);

      trackSource(group, oscA, panner);
      trackSource(group, oscB, null);

      oscA.start(t0);
      oscB.start(t0);
      oscA.stop(t0 + dur + 0.025);
      oscB.stop(t0 + dur + 0.025);
    }
  }

  /**
   * Punchy Vegas Showband Synth Bass
   */
  function synthShowbandBass(audioCtx, dest, group, opts) {
    var freq = clampFreq(audioCtx, opts.freq || NOTE.C2);
    var t0 = safeTime(audioCtx, opts.time);
    var dur = clamp(opts.duration || 0.45, 0.05, 4.0);
    var amp = clamp(opts.gain || 0.24, 0.01, 0.6);

    var saw = audioCtx.createOscillator();
    saw.type = 'sawtooth';
    saw.frequency.setValueAtTime(freq, t0);

    var sub = audioCtx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(freq, t0);

    var lp = audioCtx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.Q.setValueAtTime(2.1, t0);
    lp.frequency.setValueAtTime(clampFreq(audioCtx, 1550), t0);
    lp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 270), t0 + Math.min(0.14, dur * 0.6));

    var vca = audioCtx.createGain();
    vca.gain.setValueAtTime(0.0001, t0);
    vca.gain.linearRampToValueAtTime(amp, t0 + 0.007);
    vca.gain.exponentialRampToValueAtTime(Math.max(0.0001, amp * 0.62), t0 + dur * 0.55);
    vca.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    var subGain = audioCtx.createGain();
    subGain.gain.setValueAtTime(0.55, t0);

    saw.connect(lp);
    lp.connect(vca);
    sub.connect(subGain);
    subGain.connect(vca);
    vca.connect(dest);

    trackSource(group, saw, vca);
    trackSource(group, sub, null);

    saw.start(t0);
    sub.start(t0);
    saw.stop(t0 + dur + 0.02);
    sub.stop(t0 + dur + 0.02);
  }

  /**
   * Showband Percussion: 'kick', 'snare', 'timpani', 'crash'
   */
  function synthPercussion(audioCtx, dest, group, opts) {
    var type = opts.type || 'snare';
    var t0 = safeTime(audioCtx, opts.time);
    var amp = clamp(opts.gain || 0.2, 0.005, 0.7);
    var panVal = opts.pan || 0;
    var pitch = opts.pitch || 1.0;

    var panner = createPanner(audioCtx, panVal, t0);
    panner.connect(dest);

    if (type === 'kick') {
      var osc = audioCtx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(clampFreq(audioCtx, 155 * pitch), t0);
      osc.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 42 * pitch), t0 + 0.095);

      var kGain = audioCtx.createGain();
      kGain.gain.setValueAtTime(0.0001, t0);
      kGain.gain.linearRampToValueAtTime(amp, t0 + 0.003);
      kGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.19);

      osc.connect(kGain);
      kGain.connect(panner);
      trackSource(group, osc, panner);
      osc.start(t0);
      osc.stop(t0 + 0.21);
      return;
    }

    if (type === 'timpani') {
      var baseF = clampFreq(audioCtx, (opts.freq || 98) * pitch);
      var tOsc = audioCtx.createOscillator();
      tOsc.type = 'triangle';
      tOsc.frequency.setValueAtTime(clampFreq(audioCtx, baseF * 1.12), t0);
      tOsc.frequency.exponentialRampToValueAtTime(baseF, t0 + 0.055);

      var tLp = audioCtx.createBiquadFilter();
      tLp.type = 'lowpass';
      tLp.frequency.setValueAtTime(clampFreq(audioCtx, baseF * 4.2), t0);
      tLp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, baseF * 1.8), t0 + 0.24);

      var tGain = audioCtx.createGain();
      tGain.gain.setValueAtTime(0.0001, t0);
      tGain.gain.linearRampToValueAtTime(amp, t0 + 0.004);
      tGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.28);

      tOsc.connect(tLp);
      tLp.connect(tGain);
      tGain.connect(panner);
      trackSource(group, tOsc, panner);
      tOsc.start(t0);
      tOsc.stop(t0 + 0.30);
      return;
    }

    if (type === 'crash') {
      if (whiteNoiseBuf) {
        var cNoise = audioCtx.createBufferSource();
        cNoise.buffer = whiteNoiseBuf;

        var hp = audioCtx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(clampFreq(audioCtx, 3100), t0);

        var cGain = audioCtx.createGain();
        cGain.gain.setValueAtTime(0.0001, t0);
        cGain.gain.linearRampToValueAtTime(amp * 0.78, t0 + 0.006);
        cGain.gain.exponentialRampToValueAtTime(Math.max(0.0001, amp * 0.24), t0 + 0.22);
        cGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.85);

        cNoise.connect(hp);
        hp.connect(cGain);
        cGain.connect(panner);
        trackSource(group, cNoise, panner);
        cNoise.start(t0, Math.random() * 0.5);
        cNoise.stop(t0 + 0.88);
      }
      // Metallic shimmer chime ping on top of crash
      synthFMBell(audioCtx, dest, group, {
        freq: 1567.98,
        time: t0,
        duration: 0.55,
        gain: amp * 0.32,
        ratio: 2.76,
        modIndex: 4.2,
        pan: panVal
      });
      return;
    }

    // Default: crisp showband snare
    var body = audioCtx.createOscillator();
    body.type = 'triangle';
    body.frequency.setValueAtTime(clampFreq(audioCtx, 225 * pitch), t0);
    body.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 132 * pitch), t0 + 0.048);

    var bGain = audioCtx.createGain();
    bGain.gain.setValueAtTime(amp * 0.55, t0);
    bGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.068);

    body.connect(bGain);
    bGain.connect(panner);
    trackSource(group, body, whiteNoiseBuf ? null : panner);
    body.start(t0);
    body.stop(t0 + 0.08);

    if (whiteNoiseBuf) {
      var sn = audioCtx.createBufferSource();
      sn.buffer = whiteNoiseBuf;

      var bp = audioCtx.createBiquadFilter();
      bp.type = 'highpass';
      bp.frequency.setValueAtTime(clampFreq(audioCtx, 1350), t0);

      var sGain = audioCtx.createGain();
      sGain.gain.setValueAtTime(0.0001, t0);
      sGain.gain.linearRampToValueAtTime(amp * 0.72, t0 + 0.002);
      sGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.115);

      sn.connect(bp);
      bp.connect(sGain);
      sGain.connect(panner);
      trackSource(group, sn, panner);
      sn.start(t0, Math.random() * 0.8);
      sn.stop(t0 + 0.13);
    }
  }

  /**
   * Sweeping Neon Arcade Laser Synth Glissando
   */
  function synthLaserGlissando(audioCtx, dest, group, opts) {
    var fStart = clampFreq(audioCtx, opts.startFreq || 240);
    var fEnd = clampFreq(audioCtx, opts.endFreq || 2600);
    var t0 = safeTime(audioCtx, opts.time);
    var dur = clamp(opts.duration || 0.42, 0.08, 2.0);
    var amp = clamp(opts.gain || 0.13, 0.01, 0.4);

    var osc = audioCtx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(fStart, t0);
    osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);

    var mod = audioCtx.createOscillator();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(28, t0);
    mod.frequency.linearRampToValueAtTime(52, t0 + dur);

    var modGain = audioCtx.createGain();
    modGain.gain.setValueAtTime(38, t0);
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    var bp = audioCtx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.setValueAtTime(3.2, t0);
    bp.frequency.setValueAtTime(clampFreq(audioCtx, fStart * 1.5), t0);
    bp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, fEnd * 1.2), t0 + dur);

    var vca = audioCtx.createGain();
    vca.gain.setValueAtTime(0.0001, t0);
    vca.gain.linearRampToValueAtTime(amp, t0 + 0.025);
    vca.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    var panner = createPanner(audioCtx, opts.panStart !== undefined ? opts.panStart : -0.7, t0);
    if (panner.pan && opts.panEnd !== undefined) {
      panner.pan.linearRampToValueAtTime(clamp(opts.panEnd, -1, 1), t0 + dur);
    }

    osc.connect(bp);
    bp.connect(vca);
    vca.connect(panner);
    panner.connect(dest);

    trackSource(group, osc, panner);
    trackSource(group, mod, null);
    osc.start(t0);
    mod.start(t0);
    osc.stop(t0 + dur + 0.02);
    mod.stop(t0 + dur + 0.02);
  }

  /**
   * Classic Dual-Tone Electromechanical Casino Jackpot Bell Ring
   */
  function scheduleElectromechJackpotBell(audioCtx, dest, group, startTime, durationSec, rateHz, baseGain) {
    var step = 1 / clamp(rateHz || 16, 8, 24);
    var count = Math.floor(durationSec / step);
    for (var i = 0; i < count; i++) {
      var hitTime = startTime + i * step;
      var humanAmp = baseGain * (0.86 + (i % 3) * 0.08);
      var altTone = (i % 2 === 0) ? 2349.32 : 2793.83; // Classic D7 / F7 dual-dome bell striker
      var pan = (i % 2 === 0) ? -0.26 : 0.26;
      synthFMBell(audioCtx, dest, group, {
        freq: altTone,
        time: hitTime,
        duration: 0.13,
        gain: humanAmp,
        ratio: 2.91,
        modIndex: 3.6,
        pan: pan
      });
    }
  }

  // =========================================================================
  // Internal Fever Loop Engine (128 BPM Octave Synth Pulse & Shimmer)
  // =========================================================================

  function startFeverEngine() {
    if (muted || !feverRequested) return;
    if (feverGroup && !feverGroup.stopped) return;

    var audioCtx = ensureContext(true);
    if (!audioCtx) return;

    var group = createTrackGroup(audioCtx, 0.18);
    group.bus.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    group.bus.gain.linearRampToValueAtTime(1.0, audioCtx.currentTime + 0.08);
    feverGroup = group;

    // 128 BPM -> 16th note = 60 / 128 / 4 = 0.1171875s
    var stepDur = 60 / 128 / 4;
    var nextNoteTime = audioCtx.currentTime + 0.03;
    var stepIndex = 0;

    var bassRoots = [NOTE.C2, NOTE.C2, NOTE.A2, NOTE.F2, NOTE.G2];
    var shimmerNotes = [
      NOTE.C5, NOTE.G5, NOTE.C6, NOTE.G5,
      NOTE.E5, NOTE.G5, NOTE.D6, NOTE.G5,
      NOTE.C5, NOTE.G5, NOTE.E6, NOTE.D6,
      NOTE.G5, NOTE.B5, NOTE.D6, NOTE.G6
    ];

    function scheduleAhead() {
      if (group.stopped || muted) return;
      var horizon = audioCtx.currentTime + 0.18;
      while (nextNoteTime < horizon) {
        var barIdx = Math.floor(stepIndex / 16) % 4;
        var stepInBar = stepIndex % 16;
        var rootFreq = bassRoots[barIdx === 3 && stepInBar >= 8 ? 4 : barIdx];

        // Energetic non-intrusive octave synth pulse on every 8th note (alternating low/octave)
        if (stepInBar % 2 === 0) {
          var isUpOctave = (stepInBar % 4 === 2);
          var pulseFreq = isUpOctave ? rootFreq * 2 : rootFreq;
          var osc = audioCtx.createOscillator();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(clampFreq(audioCtx, pulseFreq), nextNoteTime);

          var lp = audioCtx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.Q.setValueAtTime(2.0, nextNoteTime);
          lp.frequency.setValueAtTime(clampFreq(audioCtx, isUpOctave ? 1200 : 720), nextNoteTime);
          lp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 220), nextNoteTime + stepDur * 1.6);

          var pGain = audioCtx.createGain();
          var targetAmp = isUpOctave ? 0.068 : 0.082;
          pGain.gain.setValueAtTime(0.0001, nextNoteTime);
          pGain.gain.linearRampToValueAtTime(targetAmp, nextNoteTime + 0.006);
          pGain.gain.exponentialRampToValueAtTime(0.0001, nextNoteTime + stepDur * 1.75);

          osc.connect(lp);
          lp.connect(pGain);
          pGain.connect(group.bus);
          trackSource(group, osc, pGain);
          osc.start(nextNoteTime);
          osc.stop(nextNoteTime + stepDur * 1.85);
        }

        // Airy stereo crystal shimmer on off-16ths
        if (stepInBar % 2 === 1 || stepInBar === 0 || stepInBar === 8) {
          var sFreq = shimmerNotes[stepInBar];
          var pan = ((stepInBar % 4) - 1.5) * 0.35;
          synthFMBell(audioCtx, group.bus, group, {
            freq: sFreq,
            time: nextNoteTime,
            duration: stepDur * 1.9,
            gain: 0.032,
            ratio: 2.0,
            modIndex: 1.4,
            pan: pan
          });
        }

        nextNoteTime += stepDur;
        stepIndex++;
      }
    }

    scheduleAhead();
    trackInterval(group, scheduleAhead, 55);
  }

  // =========================================================================
  // Public BanditAudio API
  // =========================================================================

  var BanditAudio = {
    /**
     * Creates or resumes AudioContext on user gesture.
     */
    unlock: function () {
      try {
        var audioCtx = ensureContext(true);
        if (!audioCtx) return false;

        // Play silent 1-frame buffer to unlock mobile/Safari/Chromium gesture gate
        var silent = audioCtx.createBuffer(1, 1, audioCtx.sampleRate || 44100);
        var src = audioCtx.createBufferSource();
        src.buffer = silent;
        src.connect(audioCtx.destination);
        src.start(0);
        return true;
      } catch (_) {
        return false;
      }
    },

    /**
     * Sets muted state; when true, immediately silences all active loops and scheduled notes.
     */
    setMuted: function (bool) {
      try {
        muted = Boolean(bool);
        if (muted) {
          stopTrackGroup(spinGroup, 0.018);
          spinGroup = null;
          stopTrackGroup(suspenseGroup, 0.018);
          suspenseGroup = null;
          stopTrackGroup(fanfareGroup, 0.018);
          fanfareGroup = null;
          stopTrackGroup(feverGroup, 0.02);
          feverGroup = null;

          if (ctx && masterGain) {
            var now = ctx.currentTime;
            masterGain.gain.cancelScheduledValues(now);
            masterGain.gain.setValueAtTime(masterGain.gain.value || 0, now);
            masterGain.gain.linearRampToValueAtTime(0, now + 0.018);
          }
        } else {
          var audioCtx = ensureContext(true);
          if (audioCtx && masterGain) {
            var t = audioCtx.currentTime;
            masterGain.gain.cancelScheduledValues(t);
            masterGain.gain.setValueAtTime(masterGain.gain.value || 0, t);
            masterGain.gain.linearRampToValueAtTime(volume, t + 0.03);
          }
          if (feverRequested) {
            startFeverEngine();
          }
        }
      } catch (_) {}
      return muted;
    },

    isMuted: function () {
      return muted;
    },

    toggleMute: function () {
      return BanditAudio.setMuted(!muted);
    },

    setVolume: function (val) {
      try {
        if (Number.isFinite(Number(val))) {
          volume = clamp(Number(val), 0, 1);
        }
        if (ctx && masterGain && !muted) {
          var now = ctx.currentTime;
          masterGain.gain.cancelScheduledValues(now);
          masterGain.gain.setValueAtTime(masterGain.gain.value, now);
          masterGain.gain.linearRampToValueAtTime(volume, now + 0.025);
        }
      } catch (_) {}
      return volume;
    },

    getVolume: function () {
      return volume;
    },

    /**
     * Crisp arcade micro-switch click.
     */
    playUiClick: function () {
      try {
        if (muted) return;
        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var t0 = audioCtx.currentTime + 0.002;

        // 1. Tactile microswitch leaf snap
        var osc = audioCtx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(clampFreq(audioCtx, 2350), t0);
        osc.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 820), t0 + 0.016);

        var gain = audioCtx.createGain();
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(0.18, t0 + 0.0015);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.022);

        osc.connect(gain);
        gain.connect(masterGain);
        trackSource(null, osc, gain);
        osc.start(t0);
        osc.stop(t0 + 0.026);

        // 2. Crisp plastic bezel transient
        if (whiteNoiseBuf) {
          var ns = audioCtx.createBufferSource();
          ns.buffer = whiteNoiseBuf;
          var bp = audioCtx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(clampFreq(audioCtx, 3400), t0);
          bp.Q.setValueAtTime(2.4, t0);

          var ng = audioCtx.createGain();
          ng.gain.setValueAtTime(0.11, t0);
          ng.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.012);

          ns.connect(bp);
          bp.connect(ng);
          ng.connect(masterGain);
          trackSource(null, ns, ng);
          ns.start(t0, Math.random() * 0.4);
          ns.stop(t0 + 0.016);
        }
      } catch (_) {}
    },

    /**
     * Metallic ratchet gear click pitched subtly up with progress (0..1).
     */
    playLeverPull: function (progress) {
      try {
        if (muted) return;
        var ms = nowMs();
        if (ms - lastLeverPullMs < 22) return;
        lastLeverPullMs = ms;

        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var p = clamp(progress === undefined ? 0.5 : progress, 0, 1);
        var t0 = audioCtx.currentTime + 0.002;
        var baseFreq = 640 + p * 540;

        var panner = createPanner(audioCtx, 0.34, t0);
        panner.connect(masterGain);

        // Dual inharmonic metallic ratchet pawl tones
        var osc1 = audioCtx.createOscillator();
        var osc2 = audioCtx.createOscillator();
        osc1.type = 'triangle';
        osc2.type = 'square';

        osc1.frequency.setValueAtTime(clampFreq(audioCtx, baseFreq * 1.22), t0);
        osc1.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, baseFreq), t0 + 0.022);
        osc2.frequency.setValueAtTime(clampFreq(audioCtx, baseFreq * 1.54), t0);
        osc2.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, baseFreq * 1.38), t0 + 0.018);

        var bp = audioCtx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(clampFreq(audioCtx, 1750 + p * 1150), t0);
        bp.Q.setValueAtTime(3.1, t0);

        var vca = audioCtx.createGain();
        vca.gain.setValueAtTime(0.0001, t0);
        vca.gain.linearRampToValueAtTime(0.19 + p * 0.06, t0 + 0.0018);
        vca.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.036);

        var g2 = audioCtx.createGain();
        g2.gain.setValueAtTime(0.35, t0);

        osc1.connect(bp);
        osc2.connect(g2);
        g2.connect(bp);
        bp.connect(vca);
        vca.connect(panner);

        trackSource(null, osc1, panner);
        trackSource(null, osc2, null);
        osc1.start(t0);
        osc2.start(t0);
        osc1.stop(t0 + 0.042);
        osc2.stop(t0 + 0.042);
      } catch (_) {}
    },

    /**
     * Heavy spring-loaded mechanical clunk + short filtered air whoosh!
     */
    playLeverRelease: function () {
      try {
        if (muted) return;
        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var t0 = audioCtx.currentTime + 0.003;
        var panner = createPanner(audioCtx, 0.3, t0);
        panner.connect(masterGain);

        // 1. Heavy spring-loaded cam clunk
        var clunk = audioCtx.createOscillator();
        clunk.type = 'sine';
        clunk.frequency.setValueAtTime(clampFreq(audioCtx, 165), t0);
        clunk.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 50), t0 + 0.095);

        var clunkGain = audioCtx.createGain();
        clunkGain.gain.setValueAtTime(0.0001, t0);
        clunkGain.gain.linearRampToValueAtTime(0.34, t0 + 0.004);
        clunkGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.13);

        // 2. Coiled steel spring resonance ping
        var spring = audioCtx.createOscillator();
        spring.type = 'triangle';
        spring.frequency.setValueAtTime(clampFreq(audioCtx, 430), t0 + 0.008);
        spring.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 285), t0 + 0.11);

        var springGain = audioCtx.createGain();
        springGain.gain.setValueAtTime(0.0001, t0);
        springGain.gain.linearRampToValueAtTime(0.15, t0 + 0.01);
        springGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.125);

        clunk.connect(clunkGain);
        clunkGain.connect(panner);
        spring.connect(springGain);
        springGain.connect(panner);

        trackSource(null, clunk, pinkNoiseBuf ? null : panner);
        trackSource(null, spring, null);
        clunk.start(t0);
        spring.start(t0);
        clunk.stop(t0 + 0.145);
        spring.stop(t0 + 0.145);

        // 3. Short filtered pneumatic air whoosh
        var nBuf = pinkNoiseBuf || whiteNoiseBuf;
        if (nBuf) {
          var whoosh = audioCtx.createBufferSource();
          whoosh.buffer = nBuf;

          var bp = audioCtx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.setValueAtTime(1.8, t0);
          bp.frequency.setValueAtTime(clampFreq(audioCtx, 360), t0);
          bp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 2300), t0 + 0.06);
          bp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 620), t0 + 0.165);

          var wGain = audioCtx.createGain();
          wGain.gain.setValueAtTime(0.0001, t0);
          wGain.gain.linearRampToValueAtTime(0.24, t0 + 0.03);
          wGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.175);

          whoosh.connect(bp);
          bp.connect(wGain);
          wGain.connect(panner);
          trackSource(null, whoosh, panner);
          whoosh.start(t0, Math.random() * 0.6);
          whoosh.stop(t0 + 0.19);
        }
      } catch (_) {}
    },

    /**
     * Starts smooth stereo mechanical drum whirr / warm synth rotor hum
     * (with extra octave shimmer in feverMode).
     */
    startReelSpin: function (opts) {
      try {
        var feverMode = Boolean(opts && opts.feverMode);
        if (spinGroup) {
          stopTrackGroup(spinGroup, 0.05);
          spinGroup = null;
        }
        if (muted) return;

        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var group = createTrackGroup(audioCtx, feverMode ? 0.14 : 0.05);
        var t0 = audioCtx.currentTime;
        group.bus.gain.setValueAtTime(0.0001, t0);
        group.bus.gain.linearRampToValueAtTime(1.0, t0 + 0.08);
        spinGroup = group;

        // 1. Warm synth rotor hum (root C2 + fifth G2 with subtle rotational flutter LFO)
        var hum1 = audioCtx.createOscillator();
        var hum2 = audioCtx.createOscillator();
        hum1.type = 'triangle';
        hum2.type = 'sine';
        hum1.frequency.setValueAtTime(clampFreq(audioCtx, feverMode ? NOTE.C2 * 1.122 : NOTE.C2), t0);
        hum2.frequency.setValueAtTime(clampFreq(audioCtx, feverMode ? NOTE.G2 * 1.122 : NOTE.G2), t0);

        var humLp = audioCtx.createBiquadFilter();
        humLp.type = 'lowpass';
        humLp.frequency.setValueAtTime(clampFreq(audioCtx, feverMode ? 360 : 250), t0);

        var humGain = audioCtx.createGain();
        humGain.gain.setValueAtTime(0.095, t0);

        var lfo = audioCtx.createOscillator();
        lfo.type = 'sine';
        lfo.frequency.setValueAtTime(feverMode ? 10.5 : 7.8, t0);
        var lfoDepth = audioCtx.createGain();
        lfoDepth.gain.setValueAtTime(0.022, t0);
        lfo.connect(lfoDepth);
        lfoDepth.connect(humGain.gain);

        hum1.connect(humLp);
        hum2.connect(humLp);
        humLp.connect(humGain);
        humGain.connect(group.bus);

        trackSource(group, hum1, humGain);
        trackSource(group, hum2, null);
        trackSource(group, lfo, null);
        hum1.start(t0);
        hum2.start(t0);
        lfo.start(t0);

        // 2. Stereo mechanical drum air whirr (looped pink noise across L & R)
        var nBuf = pinkNoiseBuf || whiteNoiseBuf;
        if (nBuf) {
          for (var side = -1; side <= 1; side += 2) {
            var whirr = audioCtx.createBufferSource();
            whirr.buffer = nBuf;
            whirr.loop = true;

            var bp = audioCtx.createBiquadFilter();
            bp.type = 'bandpass';
            bp.frequency.setValueAtTime(clampFreq(audioCtx, side < 0 ? 370 : 450), t0);
            bp.Q.setValueAtTime(1.35, t0);

            var pan = createPanner(audioCtx, side * 0.48, t0);
            var wg = audioCtx.createGain();
            wg.gain.setValueAtTime(0.075, t0);

            whirr.connect(bp);
            bp.connect(wg);
            wg.connect(pan);
            pan.connect(group.bus);

            trackSource(group, whirr, pan);
            whirr.start(t0, side < 0 ? 0.1 : 0.95);
          }
        }

        // 3. Extra octave crystal shimmer pad when in Fever Overdrive
        if (feverMode) {
          var shimmerFreqs = [NOTE.C4, NOTE.G4, NOTE.D5];
          for (var s = 0; s < shimmerFreqs.length; s++) {
            var sOsc = audioCtx.createOscillator();
            sOsc.type = 'sine';
            sOsc.frequency.setValueAtTime(clampFreq(audioCtx, shimmerFreqs[s]), t0);
            sOsc.detune.setValueAtTime((s - 1) * 8, t0);

            var sPan = createPanner(audioCtx, (s - 1) * 0.45, t0);
            var sGain = audioCtx.createGain();
            sGain.gain.setValueAtTime(0.026, t0);

            sOsc.connect(sGain);
            sGain.connect(sPan);
            sPan.connect(group.bus);

            trackSource(group, sOsc, sPan);
            sOsc.start(t0);
          }
        }
      } catch (_) {}
    },

    /**
     * Rapid soft tactile symbol-flutter tick panned across stereo
     * (colIndex 0 -> -0.55, 1 -> 0, 2 -> +0.55), throttled for 60fps safety.
     */
    playSpinTick: function (colIndex) {
      try {
        if (muted) return;
        var col = clamp(Math.round(colIndex === undefined ? 1 : colIndex), 0, 2);
        var ms = nowMs();

        if (ms - lastSpinTickColMs[col] < 28) return;
        if (ms - lastSpinTickGlobalMs < 11) return;
        lastSpinTickColMs[col] = ms;
        lastSpinTickGlobalMs = ms;

        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var t0 = audioCtx.currentTime + 0.001;
        var panMap = [-0.55, 0, 0.55];
        var pitchMul = [0.95, 1.0, 1.06][col];

        var panner = createPanner(audioCtx, panMap[col], t0);
        panner.connect(masterGain);

        var osc = audioCtx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(clampFreq(audioCtx, 740 * pitchMul), t0);
        osc.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 310 * pitchMul), t0 + 0.017);

        var vca = audioCtx.createGain();
        vca.gain.setValueAtTime(0.0001, t0);
        vca.gain.linearRampToValueAtTime(0.095, t0 + 0.0015);
        vca.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.021);

        osc.connect(vca);
        vca.connect(panner);

        trackSource(null, osc, panner);
        osc.start(t0);
        osc.stop(t0 + 0.025);
      } catch (_) {}
    },

    /**
     * Satisfying low-end mechanical solenoid brake thud + crisp metallic latch
     * + ascending crystal chime (col 0 = C5, 1 = E5, 2 = G5; plus brass/bell accent on isTeaseMatch).
     */
    playReelStop: function (colIndex, isTeaseMatch) {
      try {
        if (muted) return;
        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var col = clamp(Math.round(colIndex === undefined ? 0 : colIndex), 0, 2);
        var tease = Boolean(isTeaseMatch);
        var t0 = audioCtx.currentTime + 0.002;
        var panVal = [-0.5, 0, 0.5][col];
        var chimeFreq = [NOTE.C5, NOTE.E5, NOTE.G5][col];

        var panner = createPanner(audioCtx, panVal, t0);
        panner.connect(masterGain);

        // 1. Solenoid brake sub-thud
        var thud = audioCtx.createOscillator();
        thud.type = 'sine';
        thud.frequency.setValueAtTime(clampFreq(audioCtx, 142), t0);
        thud.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 44), t0 + 0.09);

        var thudGain = audioCtx.createGain();
        thudGain.gain.setValueAtTime(0.0001, t0);
        thudGain.gain.linearRampToValueAtTime(0.32, t0 + 0.003);
        thudGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.115);

        thud.connect(thudGain);
        thudGain.connect(panner);
        trackSource(null, thud, whiteNoiseBuf ? null : panner);
        thud.start(t0);
        thud.stop(t0 + 0.13);

        // 2. Crisp metallic latch lock
        if (whiteNoiseBuf) {
          var latch = audioCtx.createBufferSource();
          latch.buffer = whiteNoiseBuf;

          var bp = audioCtx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(clampFreq(audioCtx, 2550), t0);
          bp.Q.setValueAtTime(2.8, t0);

          var lGain = audioCtx.createGain();
          lGain.gain.setValueAtTime(0.0001, t0);
          lGain.gain.linearRampToValueAtTime(0.20, t0 + 0.0015);
          lGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.028);

          latch.connect(bp);
          bp.connect(lGain);
          lGain.connect(panner);
          trackSource(null, latch, panner);
          latch.start(t0, Math.random() * 0.5);
          latch.stop(t0 + 0.035);
        }

        // 3. Ascending crystal FM chime (C5 -> E5 -> G5)
        synthFMBell(audioCtx, masterGain, null, {
          freq: chimeFreq,
          time: t0 + 0.006,
          duration: tease ? 0.48 : 0.28,
          gain: tease ? 0.21 : 0.15,
          ratio: 2.0,
          modIndex: 2.6,
          pan: panVal
        });

        // 4. Tease Match bright exciting brass + upper bell accent
        if (tease) {
          var accentTarget = fxInput || masterGain;
          synthShowbandBrass(audioCtx, masterGain, null, {
            freqs: [chimeFreq * 0.5, chimeFreq, chimeFreq * 1.5],
            time: t0 + 0.01,
            duration: 0.34,
            gain: 0.20,
            attack: 0.012,
            brightness: 4200,
            spread: 0.4
          });
          synthFMBell(audioCtx, accentTarget, null, {
            freq: chimeFreq * 2,
            time: t0 + 0.028,
            duration: 0.5,
            gain: 0.15,
            ratio: 3.0,
            modIndex: 3.4,
            pan: panVal * 0.7
          });
        }
      } catch (_) {}
    },

    /**
     * Smoothly fades out spin rotor hum.
     */
    stopReelSpin: function () {
      try {
        if (spinGroup) {
          stopTrackGroup(spinGroup, 0.095);
          spinGroup = null;
        }
      } catch (_) {}
    },

    /**
     * Thrilling escalating suspense loop — rapid stereo snare/timpani roll
     * + rising resonant filter synth sweep + sub-bass heartbeat pulse!
     */
    startNearMissSuspense: function () {
      try {
        if (suspenseGroup) {
          stopTrackGroup(suspenseGroup, 0.03);
          suspenseGroup = null;
        }
        if (muted) return;

        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var group = createTrackGroup(audioCtx, 0.14);
        var t0 = audioCtx.currentTime;
        suspenseGroup = group;

        // 1. Rising resonant filter synth sweep (dual detuned sawtooth C3 -> C5)
        var sweepA = audioCtx.createOscillator();
        var sweepB = audioCtx.createOscillator();
        sweepA.type = 'sawtooth';
        sweepB.type = 'sawtooth';

        sweepA.frequency.setValueAtTime(clampFreq(audioCtx, NOTE.C3), t0);
        sweepA.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, NOTE.C5), t0 + 2.3);
        sweepB.frequency.setValueAtTime(clampFreq(audioCtx, NOTE.G3), t0);
        sweepB.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, NOTE.G5), t0 + 2.3);
        sweepA.detune.setValueAtTime(-9, t0);
        sweepB.detune.setValueAtTime(9, t0);

        var resFilter = audioCtx.createBiquadFilter();
        resFilter.type = 'lowpass';
        resFilter.Q.setValueAtTime(6.8, t0);
        resFilter.frequency.setValueAtTime(clampFreq(audioCtx, 310), t0);
        resFilter.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 4400), t0 + 2.25);

        var sweepGain = audioCtx.createGain();
        sweepGain.gain.setValueAtTime(0.03, t0);
        sweepGain.gain.linearRampToValueAtTime(0.14, t0 + 1.8);

        sweepA.connect(resFilter);
        sweepB.connect(resFilter);
        resFilter.connect(sweepGain);
        sweepGain.connect(group.bus);

        trackSource(group, sweepA, sweepGain);
        trackSource(group, sweepB, null);
        sweepA.start(t0);
        sweepB.start(t0);

        // 2. Dynamic accelerating stereo snare/timpani roll + sub-bass heartbeat scheduler
        var rollNextTime = t0 + 0.015;
        var heartbeatNextTime = t0 + 0.02;
        var hitCount = 0;

        function scheduleSuspenseGrains() {
          if (group.stopped || muted) return;
          var elapsed = audioCtx.currentTime - t0;
          if (elapsed > 7.5) {
            stopTrackGroup(group, 0.12);
            return;
          }

          var progress = clamp(elapsed / 2.0, 0, 1);
          var horizon = audioCtx.currentTime + 0.14;

          // Accelerating stereo snare + timpani roll
          while (rollNextTime < horizon) {
            var interval = 0.078 - progress * 0.041; // 78ms -> 37ms rapid drumroll
            var pan = (hitCount % 2 === 0) ? -0.48 : 0.48;
            var vel = 0.08 + progress * 0.13;

            synthPercussion(audioCtx, group.bus, group, {
              type: 'snare',
              time: rollNextTime,
              gain: vel,
              pan: pan,
              pitch: 1.0 + progress * 0.32
            });

            if (hitCount % 2 === 0) {
              synthPercussion(audioCtx, group.bus, group, {
                type: 'timpani',
                time: rollNextTime,
                freq: 98 + progress * 68,
                gain: vel * 0.9,
                pan: -pan * 0.6
              });
            }

            rollNextTime += interval;
            hitCount++;
          }

          // Sub-bass double-thump lub-dub heartbeat pulse
          while (heartbeatNextTime < horizon) {
            var hbGap = 0.46 - progress * 0.17;
            var hbAmp = 0.22 + progress * 0.12;
            synthPercussion(audioCtx, group.bus, group, {
              type: 'kick',
              time: heartbeatNextTime,
              gain: hbAmp,
              pitch: 0.78
            });
            synthPercussion(audioCtx, group.bus, group, {
              type: 'kick',
              time: heartbeatNextTime + 0.105,
              gain: hbAmp * 0.78,
              pitch: 0.92
            });
            heartbeatNextTime += hbGap;
          }
        }

        scheduleSuspenseGrains();
        trackInterval(group, scheduleSuspenseGrains, 42);
      } catch (_) {}
    },

    /**
     * Stops suspense riser; if !didWin, plays playful neon pitch-drop sigh (G4 -> C4);
     * if didWin, triggers a bright shimmering crash straight into the win fanfare!
     */
    stopNearMissSuspense: function (didWin) {
      try {
        var wasActive = Boolean(suspenseGroup && !suspenseGroup.stopped);
        if (suspenseGroup) {
          stopTrackGroup(suspenseGroup, 0.032);
          suspenseGroup = null;
        }
        if (muted) return;

        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var t0 = audioCtx.currentTime + 0.005;

        if (didWin) {
          // Bright shimmering crash + upward diamond flash straight into the fanfare
          synthPercussion(audioCtx, masterGain, null, {
            type: 'crash',
            time: t0,
            gain: 0.26,
            pan: 0
          });
          if (fxInput) {
            synthFMBell(audioCtx, fxInput, null, {
              freq: NOTE.C6,
              time: t0 + 0.01,
              duration: 0.55,
              gain: 0.2,
              ratio: 2.0,
              modIndex: 3.0,
              pan: 0
            });
          }
        } else if (wasActive || didWin === false) {
          // Playful neon pitch-drop sigh: G4 -> C4 with warm filter close
          var osc1 = audioCtx.createOscillator();
          var osc2 = audioCtx.createOscillator();
          osc1.type = 'sawtooth';
          osc2.type = 'triangle';

          osc1.frequency.setValueAtTime(clampFreq(audioCtx, NOTE.G4), t0);
          osc1.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, NOTE.C4), t0 + 0.32);

          osc2.frequency.setValueAtTime(clampFreq(audioCtx, NOTE.B4), t0);
          osc2.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, NOTE.E4), t0 + 0.32);

          var lp = audioCtx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.Q.setValueAtTime(2.4, t0);
          lp.frequency.setValueAtTime(clampFreq(audioCtx, 2300), t0);
          lp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 460), t0 + 0.34);

          var vca = audioCtx.createGain();
          vca.gain.setValueAtTime(0.0001, t0);
          vca.gain.linearRampToValueAtTime(0.16, t0 + 0.018);
          vca.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.36);

          var g2 = audioCtx.createGain();
          g2.gain.setValueAtTime(0.5, t0);

          osc1.connect(lp);
          osc2.connect(g2);
          g2.connect(lp);
          lp.connect(vca);
          vca.connect(masterGain);

          trackSource(null, osc1, vca);
          trackSource(null, osc2, null);
          osc1.start(t0);
          osc2.start(t0);
          osc1.stop(t0 + 0.38);
          osc2.stop(t0 + 0.38);
        }
      } catch (_) {}
    },

    /**
     * Synthesized aerial mortar pop + stereo band-passed noise burst
     * + sparkling high-frequency crackle grains!
     */
    playFireworkBurst: function (pan, intensity) {
      try {
        if (muted) return;
        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var ms = nowMs();
        while (recentFireworkTimes.length > 0 && ms - recentFireworkTimes[0] > 350) {
          recentFireworkTimes.shift();
        }
        if (recentFireworkTimes.length >= 9) return;
        recentFireworkTimes.push(ms);

        // Gentle headroom scaling when multiple firework shells detonate simultaneously
        var densityScale = 1 / Math.sqrt(Math.max(1, recentFireworkTimes.length * 0.65));
        var panVal = clamp(pan === undefined ? 0 : pan, -0.9, 0.9);
        var power = clamp(intensity === undefined ? 1 : intensity, 0.35, 1.5) * densityScale;
        var t0 = audioCtx.currentTime + 0.003;

        var panner = createPanner(audioCtx, panVal, t0);
        panner.connect(masterGain);

        // 1. Aerial mortar chest-thump pop
        var pop = audioCtx.createOscillator();
        pop.type = 'sine';
        pop.frequency.setValueAtTime(clampFreq(audioCtx, 185), t0);
        pop.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 45), t0 + 0.115);

        var popGain = audioCtx.createGain();
        popGain.gain.setValueAtTime(0.0001, t0);
        popGain.gain.linearRampToValueAtTime(0.28 * power, t0 + 0.003);
        popGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.15);

        pop.connect(popGain);
        popGain.connect(panner);
        trackSource(null, pop, (pinkNoiseBuf || whiteNoiseBuf) ? null : panner);
        pop.start(t0);
        pop.stop(t0 + 0.165);

        // 2. Stereo band-passed chrysanthemum shell bloom burst
        var nBuf = pinkNoiseBuf || whiteNoiseBuf;
        if (nBuf) {
          var burst = audioCtx.createBufferSource();
          burst.buffer = nBuf;

          var bp = audioCtx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.Q.setValueAtTime(1.3, t0);
          bp.frequency.setValueAtTime(clampFreq(audioCtx, 1650), t0);
          bp.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 420), t0 + 0.28);

          var bGain = audioCtx.createGain();
          bGain.gain.setValueAtTime(0.0001, t0);
          bGain.gain.linearRampToValueAtTime(0.25 * power, t0 + 0.005);
          bGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.30);

          burst.connect(bp);
          bp.connect(bGain);
          bGain.connect(panner);
          trackSource(null, burst, panner);
          burst.start(t0, Math.random() * 0.9);
          burst.stop(t0 + 0.32);
        }

        // 3. Sparkling high-frequency secondary crackle grains
        if (whiteNoiseBuf) {
          var grainCount = recentFireworkTimes.length > 4 ? 4 : 6;
          for (var g = 0; g < grainCount; g++) {
            var gt = t0 + 0.055 + g * 0.036 + Math.random() * 0.025;
            var gPan = clamp(panVal + (Math.random() * 0.5 - 0.25), -0.95, 0.95);
            var gp = createPanner(audioCtx, gPan, gt);
            gp.connect(masterGain);

            var crack = audioCtx.createBufferSource();
            crack.buffer = whiteNoiseBuf;

            var cBp = audioCtx.createBiquadFilter();
            cBp.type = 'bandpass';
            cBp.Q.setValueAtTime(4.5, gt);
            cBp.frequency.setValueAtTime(clampFreq(audioCtx, 3800 + Math.random() * 3400), gt);

            var cGain = audioCtx.createGain();
            cGain.gain.setValueAtTime(0.0001, gt);
            cGain.gain.linearRampToValueAtTime(0.11 * power, gt + 0.001);
            cGain.gain.exponentialRampToValueAtTime(0.0001, gt + 0.016);

            crack.connect(cBp);
            cBp.connect(cGain);
            cGain.connect(gp);
            trackSource(null, crack, gp);
            crack.start(gt, Math.random() * 1.2);
            crack.stop(gt + 0.022);
          }
        }
      } catch (_) {}
    },

    /**
     * Electric power-up frequency sweep + triumphant synth power-chord hit!
     */
    playFeverActivate: function () {
      try {
        if (muted) return;
        var audioCtx = ensureContext(true);
        if (!audioCtx) return;

        var t0 = audioCtx.currentTime + 0.004;

        // 1. High-voltage electric power-up riser sweep
        synthLaserGlissando(audioCtx, masterGain, null, {
          startFreq: 164.81,
          endFreq: 1318.51,
          time: t0,
          duration: 0.22,
          gain: 0.18,
          panStart: -0.6,
          panEnd: 0.6
        });

        // 2. Triumphant stadium synth power-chord hit (Cadd9) + sub impact + crystal sparkle
        var hitTime = t0 + 0.17;
        synthPercussion(audioCtx, masterGain, null, {
          type: 'kick',
          time: hitTime,
          gain: 0.34,
          pitch: 0.9
        });
        synthPercussion(audioCtx, masterGain, null, {
          type: 'crash',
          time: hitTime,
          gain: 0.22,
          pan: 0
        });
        synthShowbandBass(audioCtx, masterGain, null, {
          freq: NOTE.C2,
          time: hitTime,
          duration: 0.72,
          gain: 0.26
        });
        synthShowbandBrass(audioCtx, masterGain, null, {
          freqs: [NOTE.C3, NOTE.G3, NOTE.C4, NOTE.E4, NOTE.G4, NOTE.D5],
          time: hitTime,
          duration: 0.75,
          gain: 0.28,
          attack: 0.018,
          brightness: 4600,
          spread: 0.7
        });
        if (fxInput) {
          synthShowbandBrass(audioCtx, fxInput, null, {
            freqs: [NOTE.C4, NOTE.G4, NOTE.D5, NOTE.E5],
            time: hitTime,
            duration: 0.68,
            gain: 0.18,
            attack: 0.02,
            brightness: 4400,
            spread: 0.75
          });
        }
      } catch (_) {}
    },

    /**
     * Energetic, non-intrusive 128-BPM octave synth pulse/shimmer loop
     * while Fever Overdrive is active; stops cleanly when active === false.
     */
    setFeverLoop: function (active) {
      try {
        feverRequested = Boolean(active);
        if (!feverRequested) {
          if (feverGroup) {
            stopTrackGroup(feverGroup, 0.055);
            feverGroup = null;
          }
          return;
        }
        startFeverEngine();
      } catch (_) {}
    },

    /**
     * Immediately stops any currently playing or scheduled win fanfare.
     */
    stopFanfare: function () {
      try {
        if (fanfareGroup) {
          stopTrackGroup(fanfareGroup, 0.028);
          fanfareGroup = null;
        }
      } catch (_) {}
    },

    /**
     * Plays 1 of 5 escalating celebratory casino win fanfares!
     * @param {number} tier 1..5
     * @param {object} [opts] { onBeat?: (stepIndex: number) => void }
     */
    playWinFanfare: function (tier, opts) {
      try {
        BanditAudio.stopFanfare();

        var clampedTier = clamp(Math.round(tier || 1), 1, 5);
        var onBeat = (opts && typeof opts.onBeat === 'function') ? opts.onBeat : null;

        var audioCtx = muted ? null : ensureContext(true);
        var group = audioCtx ? createTrackGroup(audioCtx, 0.34) : {
          ctx: null,
          bus: null,
          fxSend: null,
          sources: new Set(),
          nodes: new Set(),
          timers: new Set(),
          intervals: new Set(),
          stopped: false
        };
        fanfareGroup = group;

        function scheduleBeatCallbacks(beatTimesSec) {
          if (!onBeat) return;
          for (var b = 0; b < beatTimesSec.length; b++) {
            (function (idx, sec) {
              trackTimeout(group, function () {
                onBeat(idx);
              }, Math.round(sec * 1000));
            })(b, beatTimesSec[b]);
          }
        }

        // Schedule automatic group cleanup after fanfare completes
        var tierDurationsMs = [0, 1100, 1850, 2900, 3900, 5600];
        trackTimeout(group, function () {
          if (fanfareGroup === group) {
            stopTrackGroup(group, 0.05);
            fanfareGroup = null;
          }
        }, tierDurationsMs[clampedTier]);

        if (muted || !audioCtx) {
          // Even when muted/headless, fire onBeat accents cleanly if caller drives synced visuals
          if (clampedTier === 4) {
            scheduleBeatCallbacks([0, 0.48, 0.96, 1.44, 1.92, 2.40, 2.88]);
          } else if (clampedTier === 5) {
            scheduleBeatCallbacks([0, 0.42, 0.84, 1.26, 1.85, 2.38, 2.92, 3.48, 4.05, 4.62]);
          } else if (onBeat) {
            scheduleBeatCallbacks([0, 0.32]);
          }
          return;
        }

        var dest = group.bus;
        var t0 = audioCtx.currentTime + 0.006;

        // ===================================================================
        // TIER 1: SWEET SPARK! (~0.9s)
        // Sparkling 4-note major-9th FM bell arpeggio (C5-E5-G5-D6) + warm shimmer chord
        // ===================================================================
        if (clampedTier === 1) {
          scheduleBeatCallbacks([0, 0.27]);

          var t1Notes = [NOTE.C5, NOTE.E5, NOTE.G5, NOTE.D6];
          for (var i1 = 0; i1 < t1Notes.length; i1++) {
            synthFMBell(audioCtx, dest, group, {
              freq: t1Notes[i1],
              time: t0 + i1 * 0.088,
              duration: 0.62,
              gain: 0.19,
              ratio: 2.0,
              modIndex: 2.7,
              pan: (i1 - 1.5) * 0.32
            });
          }

          // Warm Cmaj9 shimmer pad bloom
          synthShowbandBrass(audioCtx, dest, group, {
            freqs: [NOTE.C4, NOTE.E4, NOTE.G4, NOTE.B4, NOTE.D5],
            time: t0 + 0.08,
            duration: 0.78,
            gain: 0.16,
            attack: 0.055,
            brightness: 2600,
            spread: 0.5
          });
          return;
        }

        // ===================================================================
        // TIER 2: NEON COMBO! (~1.6s)
        // Upbeat arcade synth-brass fanfare + fast ascending crystal glockenspiel run
        // ===================================================================
        if (clampedTier === 2) {
          scheduleBeatCallbacks([0, 0.32, 0.64, 0.96]);

          // Syncopated arcade brass stabs: C -> F -> G -> Cadd9!
          var t2Chords = [
            { t: 0.00, d: 0.22, bass: NOTE.C2, notes: [NOTE.C4, NOTE.E4, NOTE.G4] },
            { t: 0.24, d: 0.22, bass: NOTE.F2, notes: [NOTE.F4, NOTE.A4, NOTE.C5] },
            { t: 0.48, d: 0.24, bass: NOTE.G2, notes: [NOTE.G4, NOTE.B4, NOTE.D5] },
            { t: 0.74, d: 0.86, bass: NOTE.C3, notes: [NOTE.C4, NOTE.E4, NOTE.G4, NOTE.D5, NOTE.E5] }
          ];

          for (var c2 = 0; c2 < t2Chords.length; c2++) {
            var ch2 = t2Chords[c2];
            synthShowbandBass(audioCtx, dest, group, {
              freq: ch2.bass,
              time: t0 + ch2.t,
              duration: ch2.d,
              gain: 0.21
            });
            synthShowbandBrass(audioCtx, dest, group, {
              freqs: ch2.notes,
              time: t0 + ch2.t,
              duration: ch2.d,
              gain: 0.24,
              attack: 0.016,
              brightness: 3900,
              spread: 0.55
            });
            synthPercussion(audioCtx, dest, group, {
              type: c2 === 3 ? 'crash' : 'snare',
              time: t0 + ch2.t,
              gain: c2 === 3 ? 0.18 : 0.13
            });
          }

          // Fast ascending crystal glockenspiel run across stereo
          var glockRun = [NOTE.C5, NOTE.D5, NOTE.E5, NOTE.G5, NOTE.A5, NOTE.B5, NOTE.C6, NOTE.D6, NOTE.E6, NOTE.G6];
          for (var g2 = 0; g2 < glockRun.length; g2++) {
            synthFMBell(audioCtx, dest, group, {
              freq: glockRun[g2],
              time: t0 + 0.58 + g2 * 0.055,
              duration: 0.48,
              gain: 0.15,
              ratio: 3.0,
              modIndex: 2.5,
              pan: -0.6 + (g2 / (glockRun.length - 1)) * 1.2
            });
          }
          return;
        }

        // ===================================================================
        // TIER 3: SUPER FLASH! (~2.6s)
        // Big Vegas showband chord cadence (Abmaj7 -> Bb6 -> Cmaj9)
        // with stereo FM bells, punchy bass, and cascading chime waterfall
        // ===================================================================
        if (clampedTier === 3) {
          scheduleBeatCallbacks([0, 0.65, 1.30, 1.95]);

          var cadence = [
            // Abmaj7 (Ab - C - Eb - G)
            {
              t: 0.00, d: 0.62, bass: NOTE.Ab2,
              brass: [NOTE.Ab3, NOTE.C4, NOTE.Eb4, NOTE.G4, NOTE.C5],
              bells: [NOTE.Eb5, NOTE.G5, NOTE.C6]
            },
            // Bb6 (Bb - D - F - G)
            {
              t: 0.65, d: 0.62, bass: NOTE.Bb2,
              brass: [NOTE.Bb3, NOTE.D4, NOTE.F4, NOTE.G4, NOTE.D5],
              bells: [NOTE.F5, NOTE.G5, NOTE.D6]
            },
            // Cmaj9 (C - E - G - B - D)
            {
              t: 1.30, d: 1.28, bass: NOTE.C2,
              brass: [NOTE.C3, NOTE.G3, NOTE.E4, NOTE.G4, NOTE.B4, NOTE.D5, NOTE.G5],
              bells: [NOTE.E5, NOTE.B5, NOTE.D6, NOTE.G6]
            }
          ];

          for (var c3 = 0; c3 < cadence.length; c3++) {
            var step3 = cadence[c3];
            var st = t0 + step3.t;

            synthPercussion(audioCtx, dest, group, { type: 'kick', time: st, gain: 0.28 });
            if (c3 < 2) {
              synthPercussion(audioCtx, dest, group, { type: 'snare', time: st + 0.48, gain: 0.16, pan: c3 === 0 ? -0.3 : 0.3 });
            } else {
              synthPercussion(audioCtx, dest, group, { type: 'crash', time: st, gain: 0.24 });
            }

            synthShowbandBass(audioCtx, dest, group, {
              freq: step3.bass,
              time: st,
              duration: step3.d,
              gain: 0.26
            });
            synthShowbandBrass(audioCtx, dest, group, {
              freqs: step3.brass,
              time: st,
              duration: step3.d,
              gain: 0.28,
              attack: 0.02,
              brightness: 4200,
              spread: 0.68
            });

            for (var b3 = 0; b3 < step3.bells.length; b3++) {
              synthFMBell(audioCtx, dest, group, {
                freq: step3.bells[b3],
                time: st + b3 * 0.07,
                duration: 0.55,
                gain: 0.16,
                ratio: 2.0,
                modIndex: 3.0,
                pan: (b3 - 1) * 0.5
              });
            }
          }

          // Cascading chime waterfall across the Cmaj9 resolution
          var waterfall = [NOTE.G6, NOTE.E6, NOTE.D6, NOTE.B5, NOTE.G5, NOTE.E5, NOTE.G5, NOTE.B5, NOTE.D6, NOTE.E6, NOTE.G6, NOTE.C7];
          for (var w3 = 0; w3 < waterfall.length; w3++) {
            synthFMBell(audioCtx, dest, group, {
              freq: waterfall[w3],
              time: t0 + 1.42 + w3 * 0.078,
              duration: 0.52,
              gain: 0.14,
              ratio: 2.0,
              modIndex: 2.4,
              pan: Math.sin(w3 * 0.85) * 0.72
            });
          }
          return;
        }

        // ===================================================================
        // TIER 4: MEGA SPECTACLE! (~3.6s)
        // Multi-bar euphoric anthem — snare roll build, rich polyphonic brass
        // & detuned supersaw harmonies, rapid stereo crystal arpeggios,
        // invoking onBeat?.(stepIndex) on musical accents!
        // ===================================================================
        if (clampedTier === 4) {
          var t4AccentBeats = [0, 0.48, 0.96, 1.44, 1.92, 2.40, 2.95];
          scheduleBeatCallbacks(t4AccentBeats);

          // 0.00s - 0.48s: Snare & timpani roll build + upward filter laser lift
          for (var r4 = 0; r4 < 8; r4++) {
            var rt = t0 + r4 * 0.058;
            var rGain = 0.09 + (r4 / 7) * 0.16;
            synthPercussion(audioCtx, dest, group, {
              type: 'snare',
              time: rt,
              gain: rGain,
              pan: (r4 % 2 === 0) ? -0.45 : 0.45,
              pitch: 1.0 + r4 * 0.04
            });
            if (r4 % 2 === 0) {
              synthPercussion(audioCtx, dest, group, {
                type: 'timpani',
                time: rt,
                freq: NOTE.G2 + r4 * 8,
                gain: rGain * 0.9
              });
            }
          }
          synthLaserGlissando(audioCtx, dest, group, {
            startFreq: NOTE.C3,
            endFreq: NOTE.C6,
            time: t0,
            duration: 0.46,
            gain: 0.15,
            panStart: -0.65,
            panEnd: 0.65
          });

          // 0.48s - 3.60s: Euphoric multi-bar stadium brass & supersaw anthem
          var anthem = [
            // Bar 1a: Cmaj9
            { t: 0.48, d: 0.46, bass: NOTE.C2, notes: [NOTE.C4, NOTE.E4, NOTE.G4, NOTE.B4, NOTE.E5], crash: true },
            // Bar 1b: Am9 / G
            { t: 0.96, d: 0.46, bass: NOTE.A2, notes: [NOTE.A3, NOTE.C4, NOTE.E4, NOTE.G4, NOTE.C5], crash: false },
            // Bar 2a: Abmaj7
            { t: 1.44, d: 0.46, bass: NOTE.Ab2, notes: [NOTE.Ab3, NOTE.C4, NOTE.Eb4, NOTE.G4, NOTE.Eb5], crash: false },
            // Bar 2b: Bb9sus4
            { t: 1.92, d: 0.46, bass: NOTE.Bb2, notes: [NOTE.Bb3, NOTE.Eb4, NOTE.F4, NOTE.Ab4, NOTE.D5, NOTE.F5], crash: false },
            // Climax Bar 3: Soaring Cmaj9 Grand Resolution
            { t: 2.40, d: 1.20, bass: NOTE.C2, notes: [NOTE.C3, NOTE.G3, NOTE.E4, NOTE.G4, NOTE.B4, NOTE.D5, NOTE.G5, NOTE.C6], crash: true }
          ];

          for (var a4 = 0; a4 < anthem.length; a4++) {
            var seg = anthem[a4];
            var at = t0 + seg.t;

            synthPercussion(audioCtx, dest, group, { type: 'kick', time: at, gain: 0.30 });
            if (seg.crash) {
              synthPercussion(audioCtx, dest, group, { type: 'crash', time: at, gain: 0.23 });
            } else {
              synthPercussion(audioCtx, dest, group, { type: 'snare', time: at + 0.24, gain: 0.17 });
            }

            synthShowbandBass(audioCtx, dest, group, {
              freq: seg.bass,
              time: at,
              duration: seg.d,
              gain: 0.27
            });
            synthShowbandBrass(audioCtx, dest, group, {
              freqs: seg.notes,
              time: at,
              duration: seg.d,
              gain: 0.29,
              attack: 0.018,
              brightness: 4500,
              spread: 0.72
            });
          }

          // Rapid 16th-note stereo crystal arpeggios dancing across the anthem
          var arpPool = [
            NOTE.C5, NOTE.E5, NOTE.G5, NOTE.C6, NOTE.E6, NOTE.G6, NOTE.E6, NOTE.C6,
            NOTE.A5, NOTE.C6, NOTE.E6, NOTE.A6, NOTE.Ab5, NOTE.C6, NOTE.Eb6, NOTE.G6,
            NOTE.Bb5, NOTE.D6, NOTE.F6, NOTE.Bb5, NOTE.C6, NOTE.E6, NOTE.G6, NOTE.B6,
            NOTE.C7, NOTE.G6, NOTE.E6, NOTE.D6, NOTE.C6, NOTE.E6, NOTE.G6, NOTE.C7
          ];
          for (var p4 = 0; p4 < arpPool.length; p4++) {
            synthFMBell(audioCtx, dest, group, {
              freq: arpPool[p4],
              time: t0 + 0.48 + p4 * 0.09,
              duration: 0.36,
              gain: 0.135,
              ratio: 2.0,
              modIndex: 2.5,
              pan: ((p4 % 4) - 1.5) * 0.48
            });
          }
          return;
        }

        // ===================================================================
        // TIER 5: 777 GRAND JACKPOT! (~5.2s)
        // Full theatrical Vegas Jackpot Symphony:
        // - Rapid classic dual-tone electromechanical casino jackpot bell ring
        // - Sub-bass impact drop & sweeping laser synth glissandos
        // - Roaring triumphant polyphonic brass anthem
        // - Shimmering stereo crystal cascades & onBeat?.(stepIndex) triggers!
        // ===================================================================
        var t5Accents = [0, 0.42, 0.84, 1.26, 1.85, 2.38, 2.92, 3.48, 4.05, 4.62];
        scheduleBeatCallbacks(t5Accents);

        // 1. Seismic sub-bass impact drop + opening crash + crossover laser glissandos
        var subDrop = audioCtx.createOscillator();
        subDrop.type = 'sine';
        subDrop.frequency.setValueAtTime(clampFreq(audioCtx, 118), t0);
        subDrop.frequency.exponentialRampToValueAtTime(clampFreq(audioCtx, 32), t0 + 0.55);

        var subDropGain = audioCtx.createGain();
        subDropGain.gain.setValueAtTime(0.0001, t0);
        subDropGain.gain.linearRampToValueAtTime(0.38, t0 + 0.008);
        subDropGain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.68);

        subDrop.connect(subDropGain);
        subDropGain.connect(dest);
        trackSource(group, subDrop, subDropGain);
        subDrop.start(t0);
        subDrop.stop(t0 + 0.72);

        synthPercussion(audioCtx, dest, group, { type: 'crash', time: t0, gain: 0.26 });

        // Sweeping stereo laser synth glissandos at opening, mid-lift, and finale
        synthLaserGlissando(audioCtx, dest, group, {
          startFreq: 220, endFreq: 2637, time: t0 + 0.02, duration: 0.48, gain: 0.14, panStart: -0.8, panEnd: 0.8
        });
        synthLaserGlissando(audioCtx, dest, group, {
          startFreq: 1975, endFreq: 330, time: t0 + 0.06, duration: 0.42, gain: 0.11, panStart: 0.8, panEnd: -0.8
        });
        synthLaserGlissando(audioCtx, dest, group, {
          startFreq: 261.63, endFreq: 3135.96, time: t0 + 1.82, duration: 0.52, gain: 0.13, panStart: -0.75, panEnd: 0.75
        });
        synthLaserGlissando(audioCtx, dest, group, {
          startFreq: 329.63, endFreq: 3520, time: t0 + 3.45, duration: 0.58, gain: 0.14, panStart: 0.75, panEnd: -0.75
        });

        // 2. Classic dual-tone electromechanical casino jackpot bell ring
        // Opening burst (0.04s -> 1.50s) + Grand climax ring (3.48s -> 4.95s)
        scheduleElectromechJackpotBell(audioCtx, dest, group, t0 + 0.04, 1.46, 16.5, 0.115);
        scheduleElectromechJackpotBell(audioCtx, dest, group, t0 + 3.48, 1.45, 17.5, 0.12);

        // 3. Roaring Triumphant Polyphonic Vegas Brass Symphony (5.2s full arc)
        var symphony = [
          // Phrase 1: Royal Fanfare Call (C -> G/B -> Am -> G)
          { t: 0.00, d: 0.40, bass: NOTE.C2, notes: [NOTE.C4, NOTE.E4, NOTE.G4, NOTE.C5], kick: true, snare: false },
          { t: 0.42, d: 0.40, bass: NOTE.B2, notes: [NOTE.B3, NOTE.D4, NOTE.G4, NOTE.D5], kick: false, snare: true },
          { t: 0.84, d: 0.40, bass: NOTE.A2, notes: [NOTE.A3, NOTE.C4, NOTE.E4, NOTE.E5], kick: true, snare: false },
          { t: 1.26, d: 0.56, bass: NOTE.G2, notes: [NOTE.G3, NOTE.B3, NOTE.D4, NOTE.G4, NOTE.G5], kick: true, snare: true },

          // Phrase 2: Soaring Lift (Fmaj9 -> G13)
          { t: 1.85, d: 0.50, bass: NOTE.F2, notes: [NOTE.F3, NOTE.A3, NOTE.C4, NOTE.E4, NOTE.G4, NOTE.A5], kick: true, snare: false },
          { t: 2.38, d: 0.52, bass: NOTE.G2, notes: [NOTE.G3, NOTE.B3, NOTE.D4, NOTE.F4, NOTE.E5, NOTE.B5], kick: false, snare: true },

          // Phrase 3: Broadway Showband Modulation (Abmaj7 -> Bb6/9)
          { t: 2.92, d: 0.27, bass: NOTE.Ab2, notes: [NOTE.Ab3, NOTE.C4, NOTE.Eb4, NOTE.G4, NOTE.C6], kick: true, snare: false },
          { t: 3.20, d: 0.26, bass: NOTE.Bb2, notes: [NOTE.Bb3, NOTE.D4, NOTE.F4, NOTE.G4, NOTE.D6], kick: true, snare: true },

          // Phrase 4: 777 GRAND JACKPOT Finale (Cmaj9 Orchestra Tutte + High Lead Trumpet C6!)
          {
            t: 3.48, d: 1.72, bass: NOTE.C2,
            notes: [NOTE.C3, NOTE.G3, NOTE.C4, NOTE.E4, NOTE.G4, NOTE.B4, NOTE.D5, NOTE.G5, NOTE.C6],
            kick: true, snare: false, crash: true
          }
        ];

        for (var s5 = 0; s5 < symphony.length; s5++) {
          var bar = symphony[s5];
          var bt = t0 + bar.t;

          if (bar.kick) {
            synthPercussion(audioCtx, dest, group, { type: 'kick', time: bt, gain: 0.31 });
          }
          if (bar.snare) {
            synthPercussion(audioCtx, dest, group, { type: 'snare', time: bt, gain: 0.19 });
          }
          if (bar.crash) {
            synthPercussion(audioCtx, dest, group, { type: 'crash', time: bt, gain: 0.26 });
            synthPercussion(audioCtx, dest, group, { type: 'timpani', time: bt, freq: NOTE.C3, gain: 0.26 });
          }

          synthShowbandBass(audioCtx, dest, group, {
            freq: bar.bass,
            time: bt,
            duration: bar.d,
            gain: 0.28
          });
          synthShowbandBrass(audioCtx, dest, group, {
            freqs: bar.notes,
            time: bt,
            duration: bar.d,
            gain: 0.30,
            attack: 0.018,
            brightness: 4700,
            spread: 0.78
          });
        }

        // High lead brass celebratory trill punches during finale (4.05s & 4.45s)
        synthShowbandBrass(audioCtx, dest, group, {
          freqs: [NOTE.G5, NOTE.D6, NOTE.E6],
          time: t0 + 4.05,
          duration: 0.36,
          gain: 0.18,
          attack: 0.015,
          brightness: 4800,
          spread: 0.5
        });
        synthShowbandBrass(audioCtx, dest, group, {
          freqs: [NOTE.C5, NOTE.G5, NOTE.C6, NOTE.E6],
          time: t0 + 4.44,
          duration: 0.76,
          gain: 0.22,
          attack: 0.015,
          brightness: 5000,
          spread: 0.65
        });

        // 4. Shimmering stereo crystal cascades across the entire 5.2s celebration
        var cascadeScale = [
          NOTE.C5, NOTE.E5, NOTE.G5, NOTE.B5, NOTE.D6, NOTE.E6, NOTE.G6, NOTE.B6, NOTE.C7,
          NOTE.B6, NOTE.G6, NOTE.E6, NOTE.D6, NOTE.B5, NOTE.G5, NOTE.E5
        ];
        for (var k5 = 0; k5 < 52; k5++) {
          var noteHz = cascadeScale[k5 % cascadeScale.length];
          var panSweep = Math.sin(k5 * 0.55) * 0.8;
          synthFMBell(audioCtx, dest, group, {
            freq: noteHz,
            time: t0 + 0.12 + k5 * 0.094,
            duration: 0.42,
            gain: 0.12,
            ratio: (k5 % 3 === 0) ? 3.0 : 2.0,
            modIndex: 2.6,
            pan: panSweep
          });
        }
      } catch (_) {}
    }
  };

  root.BanditAudio = BanditAudio;
  if (typeof window !== 'undefined') {
    window.BanditAudio = BanditAudio;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = BanditAudio;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this));
