/**
 * Procedural WebAudio synthesizer for Tricky Towers sound effects.
 */
export class TrickyAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._noiseBuffer = null;
  }

  /**
   * Lazily creates and resumes the AudioContext on user gesture.
   * @returns {AudioContext|null}
   */
  ensure() {
    if (typeof window === 'undefined') return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.7;
      this.master.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /**
   * Toggles mute state and updates master gain.
   * @returns {boolean} Current muted state.
   */
  toggleMute() {
    this.muted = !this.muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.015);
    }
    return this.muted;
  }

  /** @private */
  _getNoiseBuffer(ctx) {
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const len = Math.floor(ctx.sampleRate * 1.0);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this._noiseBuffer = buffer;
    return buffer;
  }

  /** @private */
  _tone(ctx, { type = 'sine', freq = 440, endFreq = null, start = 0, dur = 0.15, gain = 0.2, attack = 0.005 }) {
    const t0 = ctx.currentTime + start;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), t0 + dur);
    }

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(g);
    g.connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  /** @private */
  _noise(ctx, { start = 0, dur = 0.12, filterType = 'lowpass', freq = 800, endFreq = null, q = 1, gain = 0.2 }) {
    const t0 = ctx.currentTime + start;
    const src = ctx.createBufferSource();
    src.buffer = this._getNoiseBuffer(ctx);

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(freq, t0);
    if (endFreq !== null) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + dur);
    }
    filter.Q.value = q;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(filter);
    filter.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.02);
  }

  /** Weighty brick landing thud. */
  playDrop() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    this._tone(ctx, { type: 'sine', freq: 135, endFreq: 46, dur: 0.14, gain: 0.38, attack: 0.003 });
    this._tone(ctx, { type: 'triangle', freq: 210, endFreq: 72, dur: 0.08, gain: 0.18, attack: 0.002 });
    this._noise(ctx, { dur: 0.09, filterType: 'lowpass', freq: 650, endFreq: 180, gain: 0.2 });
  }

  /** Tumbling stone crash + splash when bricks fall into the abyss. */
  playCollapse() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const hits = [0, 0.07, 0.15, 0.24];
    hits.forEach((delay, idx) => {
      this._noise(ctx, {
        start: delay,
        dur: 0.18,
        filterType: 'bandpass',
        freq: 520 - idx * 90,
        endFreq: 140,
        q: 1.4,
        gain: 0.24 - idx * 0.03,
      });
      this._tone(ctx, {
        type: 'triangle',
        start: delay,
        freq: 140 - idx * 18,
        endFreq: 42,
        dur: 0.16,
        gain: 0.2,
      });
    });

    // Airy splash tail
    this._noise(ctx, {
      start: 0.22,
      dur: 0.42,
      filterType: 'bandpass',
      freq: 1400,
      endFreq: 320,
      q: 2.2,
      gain: 0.22,
    });
  }

  /** Descending chime when losing a heart. */
  playHeartLost() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const notes = [659.25, 523.25, 415.3]; // E5 -> C5 -> G#4
    notes.forEach((freq, i) => {
      this._tone(ctx, {
        type: 'triangle',
        freq,
        endFreq: freq * 0.985,
        start: i * 0.11,
        dur: 0.26,
        gain: 0.22,
        attack: 0.006,
      });
      this._tone(ctx, {
        type: 'sine',
        freq: freq * 2,
        start: i * 0.11,
        dur: 0.18,
        gain: 0.08,
        attack: 0.005,
      });
    });
  }

  /** Bright harp/celesta arpeggio for light spells. */
  playLightSpell() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5, 1318.51]; // C5 E5 G5 B5 C6 E6
    notes.forEach((freq, i) => {
      this._tone(ctx, {
        type: 'sine',
        freq,
        start: i * 0.048,
        dur: 0.34,
        gain: 0.16,
        attack: 0.004,
      });
      this._tone(ctx, {
        type: 'triangle',
        freq: freq * 2,
        start: i * 0.048,
        dur: 0.18,
        gain: 0.05,
        attack: 0.004,
      });
    });
  }

  /** Ominous deep warble for dark spells. */
  playDarkSpell() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const t0 = ctx.currentTime;
    const dur = 0.55;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'triangle';
    osc1.frequency.setValueAtTime(118, t0);
    osc1.frequency.exponentialRampToValueAtTime(62, t0 + dur);
    osc2.frequency.setValueAtTime(123, t0);
    osc2.frequency.exponentialRampToValueAtTime(64, t0 + dur);

    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(14, t0);
    lfoGain.gain.setValueAtTime(12, t0);
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);
    lfoGain.connect(osc2.frequency);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t0);
    filter.frequency.exponentialRampToValueAtTime(190, t0 + dur);
    filter.Q.value = 4;

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.24, t0 + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(g);
    g.connect(this.master);

    osc1.start(t0);
    osc2.start(t0);
    lfo.start(t0);
    osc1.stop(t0 + dur + 0.03);
    osc2.stop(t0 + dur + 0.03);
    lfo.stop(t0 + dur + 0.03);
  }

  /** Soft countdown tick. */
  playTick() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    this._tone(ctx, { type: 'sine', freq: 920, endFreq: 740, dur: 0.055, gain: 0.16, attack: 0.002 });
  }

  /** Majestic victory chord fanfare. */
  playWin() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    const chord = [
      { f: 261.63, s: 0.0, t: 'triangle', g: 0.18 }, // C4
      { f: 392.0, s: 0.05, t: 'triangle', g: 0.16 }, // G4
      { f: 523.25, s: 0.1, t: 'sine', g: 0.2 },     // C5
      { f: 659.25, s: 0.15, t: 'sine', g: 0.18 },   // E5
      { f: 783.99, s: 0.2, t: 'sine', g: 0.18 },    // G5
      { f: 1046.5, s: 0.26, t: 'triangle', g: 0.16 }, // C6
      { f: 1174.66, s: 0.32, t: 'sine', g: 0.14 },  // D6
    ];

    chord.forEach(({ f, s, t, g }) => {
      this._tone(ctx, {
        type: t,
        freq: f,
        start: s,
        dur: 0.95 - s * 0.4,
        gain: g,
        attack: 0.015,
      });
    });
  }

  /** Subtle wooden click on brick rotate. */
  playRotate() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    this._tone(ctx, { type: 'triangle', freq: 540, endFreq: 260, dur: 0.035, gain: 0.12, attack: 0.002 });
    this._noise(ctx, { dur: 0.025, filterType: 'bandpass', freq: 1500, q: 2, gain: 0.08 });
  }

  /** Subtle wooden click on horizontal brick step. */
  playMove() {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;

    this._tone(ctx, { type: 'triangle', freq: 390, endFreq: 210, dur: 0.026, gain: 0.08, attack: 0.002 });
  }
}
