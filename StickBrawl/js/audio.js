// Punchy Procedural Web Audio SFX for StickBrawl (no external audio assets)

export class StickAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  play(type) {
    const ctx = this._ensure();
    if (!ctx) return;
    const now = ctx.currentTime;

    const tone = (wave, f0, f1, dur, vol = 0.12) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(f0, now);
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, f1), now + dur);
      g.gain.setValueAtTime(vol, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.01);
      osc.connect(g); g.connect(ctx.destination);
      osc.start(now); osc.stop(now + dur + 0.02);
    };

    switch (type) {
      case 'shoot':     tone('square', 420, 110, 0.08, 0.09); break;
      case 'shotgun':   tone('sawtooth', 190, 42, 0.18, 0.18); break;
      case 'railgun':   tone('sawtooth', 1200, 180, 0.24, 0.15); break;
      case 'rocket':    tone('triangle', 260, 90, 0.22, 0.12); break;
      case 'explosion': tone('sawtooth', 120, 28, 0.34, 0.22); break;
      case 'katana':    tone('triangle', 640, 180, 0.12, 0.12); break;
      case 'punch':     tone('triangle', 240, 80, 0.08, 0.11); break;
      case 'deflect':   tone('square', 1100, 1650, 0.14, 0.13); break;
      case 'jump':      tone('sine', 240, 460, 0.1, 0.08); break;
      case 'bounce':    tone('sine', 220, 780, 0.22, 0.13); break;
      case 'pickup':    tone('triangle', 520, 880, 0.11, 0.1); break;
      case 'shatter':   tone('square', 320, 75, 0.16, 0.13); break;
      case 'ko':        tone('sawtooth', 320, 50, 0.3, 0.18); break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
          const t = now + i * 0.09;
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(f, t);
          g.gain.setValueAtTime(0.13, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
          osc.connect(g); g.connect(ctx.destination);
          osc.start(t); osc.stop(t + 0.33);
        });
        break;
    }
  }
}
