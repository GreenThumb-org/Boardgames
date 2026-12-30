// TexasHoldemPoker – Tactile Lounge WebAudio Sound Design (Mute-persistable)
// Synthesizes soft linen card slides, ceramic chip clinks, walnut wood knocks & lounge chimes

const MUTE_KEY = 'gt_poker_muted_v1';

class LoungeAudio {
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
      try {
        this.ctx = new AC();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {}
    return this.muted;
  }

  setMuted(val) {
    this.muted = !!val;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {}
  }

  // Crisp linen card slide onto emerald felt
  playCardDeal(delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const dur = 0.085;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const env = Math.sin((i / len) * Math.PI) * Math.exp((-i / len) * 2.4);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1750, t0);
    filter.frequency.exponentialRampToValueAtTime(920, t0 + dur);
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.11, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
  }

  // Sharp crisp flip snap on Flop / Turn / River / Showdown
  playCardFlip(delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + delaySec;
    const dur = 0.065;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 5.2);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(1400, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.13, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
  }

  // Heavy clay/ceramic casino chip clink
  playChipClink(count = 2, delaySec = 0) {
    const ctx = this._ensure();
    if (!ctx) return;
    const hits = Math.max(1, Math.min(5, count));
    for (let i = 0; i < hits; i++) {
      const t0 = ctx.currentTime + delaySec + i * 0.048;
      const freqs = [2180 + i * 70, 3490 + i * 95, 5120];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 0 ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(f, t0);

        const gain = ctx.createGain();
        const amp = (idx === 0 ? 0.055 : 0.032) / (1 + i * 0.2);
        gain.gain.setValueAtTime(amp, t0);
        gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.055);

        osc.connect(gain).connect(ctx.destination);
        osc.start(t0);
        osc.stop(t0 + 0.06);
      });
    }
  }

  // Double knuckle knock on walnut rail for Check
  playCheckKnock() {
    const ctx = this._ensure();
    if (!ctx) return;
    [0, 0.115].forEach((offset, idx) => {
      const t0 = ctx.currentTime + offset;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(idx === 0 ? 155 : 142, t0);
      osc.frequency.exponentialRampToValueAtTime(58, t0 + 0.075);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.18, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + 0.08);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.085);
    });
  }

  // Soft muted brush when folding cards
  playFold() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime;
    const dur = 0.11;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp((-i / len) * 3.5);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(720, t0);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.09, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);

    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(t0);
  }

  // Subtle champagne lounge chime when it's your turn
  playTurnChime() {
    const ctx = this._ensure();
    if (!ctx) return;
    const notes = [587.33, 880]; // D5 -> A5 fifth
    notes.forEach((freq, idx) => {
      const t0 = ctx.currentTime + idx * 0.085;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.055, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.34);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.36);
    });
  }

  // Warm victorious chord + chip cascade when a pot is awarded
  playPotWin() {
    const ctx = this._ensure();
    if (!ctx) return;
    const chord = [523.25, 659.25, 783.99, 1046.5]; // C major 9 shimmer
    chord.forEach((freq, idx) => {
      const t0 = ctx.currentTime + idx * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.05, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.55);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.58);
    });
    this.playChipClink(4, 0.08);
  }

  // Subtle brass bell when tournament blinds escalate
  playBlindUp() {
    const ctx = this._ensure();
    if (!ctx) return;
    [440, 659.25].forEach((freq, idx) => {
      const t0 = ctx.currentTime + idx * 0.12;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.065, t0);
      gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.48);

      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + 0.5);
    });
  }
}

export const audio = new LoungeAudio();
