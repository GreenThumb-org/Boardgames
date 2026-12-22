/**
 * Procedural WebAudio foley synthesizer for wooden 3D Vier Gewinnt.
 * Produces warm beechwood bead clacks, gentle bounces, hover ticks,
 * marimba win chords, and draw chimes with zero external audio assets.
 */
export class WoodAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._lastHoverAt = 0;
  }

  ensure() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this._createNoiseBuffer();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _createNoiseBuffer() {
    if (!this.ctx) return;
    const sampleRate = this.ctx.sampleRate;
    const length = Math.floor(sampleRate * 0.12);
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buffer;
  }

  _triggerWoodClack(ctx, startTime, { pitch = 1, gain = 0.28, bodyDecay = 0.085, hollow = false } = {}) {
    // 1. Resonant woody body tone (fundamental + slightly inharmonic overtone)
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();

    const baseFreq = (hollow ? 255 : 210) * pitch;
    osc1.type = 'triangle';
    osc1.frequency.setValueAtTime(baseFreq * 1.38, startTime);
    osc1.frequency.exponentialRampToValueAtTime(baseFreq, startTime + 0.022);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(baseFreq * 2.42, startTime);
    osc2.frequency.exponentialRampToValueAtTime(baseFreq * 2.18, startTime + 0.032);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(baseFreq * 2.0, startTime);
    filter.Q.setValueAtTime(hollow ? 3.2 : 2.1, startTime);

    bodyGain.gain.setValueAtTime(0.0001, startTime);
    bodyGain.gain.linearRampToValueAtTime(gain, startTime + 0.003);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, startTime + bodyDecay);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(bodyGain);
    bodyGain.connect(ctx.destination);

    osc1.start(startTime);
    osc2.start(startTime);
    osc1.stop(startTime + bodyDecay + 0.02);
    osc2.stop(startTime + bodyDecay + 0.02);

    // 2. Crisp short transient tap (filtered noise burst)
    if (this._noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this._noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150 * pitch, startTime);
      bp.Q.setValueAtTime(2.6, startTime);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, startTime);
      nGain.gain.linearRampToValueAtTime(gain * 0.55, startTime + 0.0015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.026);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(ctx.destination);

      noise.start(startTime);
      noise.stop(startTime + 0.04);
    }
  }

  playDrop(layerY = 0) {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const clamped = Math.max(0, Math.min(3, Number(layerY) || 0));
    // Layer 0 lands firmly on the heavy beech base; higher layers ring slightly lighter & higher
    const pitch = 0.94 + clamped * 0.115;
    const now = ctx.currentTime + 0.005;

    this._triggerWoodClack(ctx, now, {
      pitch,
      gain: 0.34,
      bodyDecay: clamped === 0 ? 0.105 : 0.08,
      hollow: clamped > 0,
    });

    // Subtle secondary bead bounce
    this._triggerWoodClack(ctx, now + 0.105, {
      pitch: pitch * 1.07,
      gain: 0.11,
      bodyDecay: 0.055,
      hollow: true,
    });
  }

  playHover() {
    if (this.muted) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this._lastHoverAt < 65) return;
    this._lastHoverAt = nowMs;

    const ctx = this.ensure();
    if (!ctx) return;

    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(720, t);
    osc.frequency.exponentialRampToValueAtTime(490, t + 0.022);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.032, t + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.035);
  }

  _playMarimbaNote(ctx, freq, startTime, duration = 0.65, volume = 0.14) {
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();
    const ovGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, startTime);

    // Classic marimba 4x harmonic quick decay
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 4, startTime);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(volume, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

    ovGain.gain.setValueAtTime(0.0001, startTime);
    ovGain.gain.linearRampToValueAtTime(volume * 0.22, startTime + 0.003);
    ovGain.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.085);

    osc.connect(gain);
    overtone.connect(ovGain);
    ovGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(startTime);
    overtone.start(startTime);
    osc.stop(startTime + duration + 0.04);
    overtone.stop(startTime + 0.12);
  }

  playWin() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const now = ctx.currentTime + 0.02;
    // Warm F-major 9 marimba arpeggio
    const notes = [349.23, 440.0, 523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      this._playMarimbaNote(ctx, freq, now + i * 0.085, i === notes.length - 1 ? 1.15 : 0.72, 0.13);
    });
  }

  playDraw() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const now = ctx.currentTime + 0.02;
    this._playMarimbaNote(ctx, 392.0, now, 0.48, 0.11);
    this._playMarimbaNote(ctx, 293.66, now + 0.18, 0.68, 0.10);
  }
}
