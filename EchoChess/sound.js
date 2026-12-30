/* Echo Chess – Prozedurale Web-Audio-Soundeffekte */
(function (global) {
  'use strict';

  let ctx = null;
  let muted = false;

  function ensureCtx() {
    if (muted) return null;
    if (!ctx) {
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function tone(freq, duration, type, volume, delay, endFreq) {
    const c = ensureCtx();
    if (!c) return;
    const t0 = c.currentTime + (delay || 0);
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, t0 + duration);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(volume || 0.08, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
    osc.connect(gain);
    gain.connect(c.destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
  }

  function play(kind) {
    if (muted) return;
    switch (kind) {
      case 'move':
        tone(220, 0.07, 'triangle', 0.09, 0, 140);
        break;
      case 'capture':
        tone(190, 0.09, 'sawtooth', 0.08, 0, 95);
        tone(340, 0.06, 'triangle', 0.05, 0.02, 180);
        break;
      case 'echo-recall':
        tone(392, 0.14, 'sine', 0.07, 0, 587);
        tone(587, 0.16, 'triangle', 0.05, 0.06, 784);
        break;
      case 'echo-strike':
        tone(330, 0.12, 'triangle', 0.08, 0, 660);
        tone(660, 0.16, 'sine', 0.07, 0.05, 880);
        tone(150, 0.1, 'sawtooth', 0.06, 0.07, 90);
        break;
      case 'echo-crush':
        tone(520, 0.12, 'triangle', 0.07, 0, 260);
        break;
      case 'stasis':
        tone(880, 0.18, 'sine', 0.06, 0, 1320);
        tone(1320, 0.22, 'triangle', 0.04, 0.05, 1760);
        break;
      case 'check':
        tone(523, 0.1, 'square', 0.05, 0, 523);
        tone(659, 0.14, 'square', 0.05, 0.09, 659);
        break;
      case 'gameover':
        tone(440, 0.15, 'triangle', 0.08, 0);
        tone(554, 0.15, 'triangle', 0.08, 0.12);
        tone(659, 0.28, 'triangle', 0.09, 0.24);
        break;
      default:
        break;
    }
  }

  global.EchoSound = {
    play,
    isMuted: () => muted,
    toggleMute: () => {
      muted = !muted;
      return muted;
    }
  };
})(window);
