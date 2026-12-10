/**
 * Pure Web Audio procedural SFX engine for Bausteine.
 * Zero external audio assets; tactile plastic-click and blueprint UI sounds.
 */
export class BausteineAudio {
  constructor() {
    this.muted = false;
    this._ctx = null;
  }

  _ensureContext() {
    if (this.muted) return null;
    if (!this._ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this._ctx = new AudioCtx();
    }
    if (this._ctx.state === 'suspended') {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  _tone(freqStart, freqEnd, duration, type = 'triangle', gainPeak = 0.14, delay = 0) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.015);
  }

  _clickNoise(duration = 0.025, filterFreq = 2600, gainPeak = 0.11, delay = 0) {
    const ctx = this._ensureContext();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const length = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (length * 0.35));
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(filterFreq, now);
    filter.Q.setValueAtTime(2.2, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainPeak, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
  }

  /** Tactile plastic Lego snap */
  playSnap() {
    this._clickNoise(0.026, 2900, 0.13, 0);
    this._tone(520, 780, 0.055, 'triangle', 0.14, 0);
    this._tone(1180, 920, 0.035, 'sine', 0.07, 0.012);
  }

  /** Soft upward pop when grabbing a brick */
  playPickup() {
    this._tone(340, 560, 0.065, 'sine', 0.11, 0);
    this._clickNoise(0.018, 1800, 0.05, 0);
  }

  /** Crisp mechanical 90-degree tick */
  playRotate() {
    this._tone(640, 860, 0.045, 'triangle', 0.09, 0);
    this._clickNoise(0.015, 3400, 0.06, 0);
  }

  /** Gentle downward step for undo */
  playUndo() {
    this._tone(480, 310, 0.08, 'triangle', 0.1, 0);
  }

  /** Gentle upward step for redo */
  playRedo() {
    this._tone(340, 520, 0.08, 'triangle', 0.1, 0);
  }

  /** Soft muted thud for invalid placement */
  playError() {
    this._tone(190, 125, 0.11, 'sawtooth', 0.07, 0);
    this._tone(140, 95, 0.1, 'triangle', 0.08, 0.02);
  }

  /** Countdown tick */
  playTick() {
    this._tone(880, 740, 0.07, 'sine', 0.11, 0);
  }

  /** Bright triumphant arpeggio on 100% build completion */
  playVictory() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      this._tone(freq, freq, 0.24, 'triangle', 0.13, i * 0.085);
      this._tone(freq * 2, freq * 2, 0.16, 'sine', 0.04, i * 0.085 + 0.01);
    });
  }
}
