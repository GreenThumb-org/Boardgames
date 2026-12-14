// Blackjack – Tactile Casino Salon WebAudio Sound Effects
// Synthesizes crisp card shoe slides, 3D hole-card snap, ceramic chip clicks & Blackjack chime

const MUTE_KEY = 'gt_blackjack_muted_v1';

class BlackjackAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {}
  }

  _ensure() {
    if (this.muted) return null;
    const AC = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AC) return null;
    if (!this.ctx) {
      try { this.ctx = new AC(); } catch { return null; }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0'); } catch {}
    return this.muted;
  }

  playCardSlide(delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const dur = 0.08;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.sin((i / len) * Math.PI) * Math.exp((-i / len) * 2.5);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1820, t0);
    filter.frequency.exponentialRampToValueAtTime(940, t0 + dur);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
  }

  playCardFlip(delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const dur = 0.06;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 5.4);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1450, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.13, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
  }

  playChipClink(count = 2, delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const hits = Math.max(1, Math.min(5, count));
    for (let i = 0; i < hits; i++) {
      const t0 = ctx.currentTime + delaySec + i * 0.045;
      [2240 + i * 65, 3560 + i * 80, 5180].forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, t0);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime((idx === 0 ? 0.055 : 0.03) / (1 + i * 0.2), t0);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.055);

        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.06);
      });
    }
  }

  playTurnChime() {
    const ctx = this._ensure();
    if (!ctx) return;
    [587.33, 880].forEach((freq, idx) => {
      const t0 = ctx.currentTime + idx * 0.08;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.055, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.32);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.34);
    });
  }

  playWin() {
    const ctx = this._ensure();
    if (!ctx) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, idx) => {
      const t0 = ctx.currentTime + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.05, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.52);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.55);
    });
    this.playChipClink(4, 0.08);
  }
}

export const audio = new BlackjackAudio();
