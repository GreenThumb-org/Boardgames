// ThumbPhone – Lightweight WebAudio Sound Synthesizer (No external assets needed)

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem('gt_thumbphone_mute') === '1';
    } catch {}
  }

  _ensure() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { this.ctx = new AC(); } catch { return null; }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('gt_thumbphone_mute', this.muted ? '1' : '0'); } catch {}
    if (!this.muted) this.pop();
    return this.muted;
  }

  _tone(freq, dur = 0.09, type = 'sine', vol = 0.08, delay = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  pop() {
    this._tone(520, 0.07, 'triangle', 0.07);
  }

  join() {
    this._tone(440, 0.08, 'triangle', 0.06, 0);
    this._tone(587.33, 0.11, 'triangle', 0.07, 0.06);
  }

  roundStart() {
    this._tone(392, 0.09, 'triangle', 0.07, 0);
    this._tone(523.25, 0.09, 'triangle', 0.07, 0.08);
    this._tone(659.25, 0.16, 'triangle', 0.08, 0.16);
  }

  submit() {
    this._tone(587.33, 0.07, 'sine', 0.07, 0);
    this._tone(783.99, 0.12, 'sine', 0.07, 0.06);
  }

  tick(urgent = false) {
    this._tone(urgent ? 880 : 640, 0.045, 'sine', urgent ? 0.06 : 0.035);
  }

  revealStep(isDrawing = false) {
    if (isDrawing) {
      this._tone(440, 0.08, 'triangle', 0.07, 0);
      this._tone(554.37, 0.08, 'triangle', 0.07, 0.06);
      this._tone(659.25, 0.15, 'triangle', 0.08, 0.12);
    } else {
      this._tone(493.88, 0.07, 'sine', 0.06, 0);
      this._tone(659.25, 0.11, 'sine', 0.07, 0.05);
    }
  }

  react() {
    this._tone(740, 0.06, 'sine', 0.05, 0);
    this._tone(987.77, 0.08, 'sine', 0.05, 0.04);
  }

  fanfare() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      this._tone(f, i === 3 ? 0.28 : 0.11, 'triangle', 0.08, i * 0.09);
    });
  }
}

export const sound = new SoundEngine();
