// Ultimate GreenThumb – Procedural WebAudio Sound Effects

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    try {
      this.muted = localStorage.getItem('ugt_muted') === '1';
    } catch (_) {}
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) {
        try { this.ctx = new AC(); } catch (_) {}
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try { localStorage.setItem('ugt_muted', this.muted ? '1' : '0'); } catch (_) {}
    return this.muted;
  }

  tone(freq, dur = 0.1, type = 'triangle', vol = 0.12, slideTo = null, delay = 0) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, slideTo), t0 + dur);
    }
    gain.gain.setValueAtTime(0.0001, t0);
    gain.gain.linearRampToValueAtTime(vol, t0 + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  noise(dur = 0.18, vol = 0.14) {
    const ctx = this.ensure();
    if (!ctx) return;
    const len = Math.floor(ctx.sampleRate * dur);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / len);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(vol, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  }

  playEvent(ev) {
    if (!ev || this.muted) return;
    switch (ev.type) {
      case 'phase':
        if (ev.phase === 'partybox') {
          this.tone(392, 0.11, 'triangle', 0.12);
          this.tone(523.25, 0.14, 'triangle', 0.12, null, 0.09);
        } else if (ev.phase === 'run') {
          this.tone(587.3, 0.12, 'square', 0.09);
          this.tone(880, 0.22, 'square', 0.1, null, 0.09);
        }
        break;
      case 'grab':
        this.tone(480, 0.09, 'sine', 0.14, 760);
        break;
      case 'place':
        this.tone(210, 0.09, 'triangle', 0.15, 130);
        break;
      case 'bomb':
        this.noise(0.32, 0.22);
        this.tone(120, 0.28, 'sawtooth', 0.16, 38);
        break;
      case 'jump':
        this.tone(290, 0.1, 'sine', 0.1, 520);
        break;
      case 'walljump':
        this.tone(360, 0.11, 'triangle', 0.11, 660);
        break;
      case 'spring':
        this.tone(240, 0.22, 'sine', 0.15, 880);
        break;
      case 'shoot':
        this.tone(620, 0.07, 'square', 0.06, 260);
        break;
      case 'chomp':
        this.tone(190, 0.09, 'sawtooth', 0.12, 85);
        break;
      case 'crumble':
        this.noise(0.11, 0.09);
        break;
      case 'coin':
        this.tone(988, 0.08, 'sine', 0.13);
        this.tone(1318.5, 0.16, 'sine', 0.13, null, 0.07);
        break;
      case 'death':
        this.noise(0.14, 0.13);
        this.tone(300, 0.18, 'sawtooth', 0.11, 95);
        break;
      case 'postmortem':
      case 'goal':
        this.tone(523.25, 0.1, 'triangle', 0.13);
        this.tone(659.25, 0.1, 'triangle', 0.13, null, 0.08);
        this.tone(783.99, 0.18, 'triangle', 0.14, null, 0.16);
        break;
      case 'score':
        this.tone(440, 0.12, 'triangle', 0.1);
        break;
      case 'gameover':
        this.tone(523.25, 0.14, 'triangle', 0.14);
        this.tone(659.25, 0.14, 'triangle', 0.14, null, 0.12);
        this.tone(783.99, 0.14, 'triangle', 0.14, null, 0.24);
        this.tone(1046.5, 0.35, 'triangle', 0.16, null, 0.36);
        break;
    }
  }
}
