// Stack – Ketchapp-inspired Musical WebAudio Synthesizer
// Rising major/pentatonic harmonic chimes on perfect streaks, soft woody thud on slice, gentle fall tone on miss.

// C major / pentatonic-flavored ascending scale across 2+ octaves (MIDI note numbers)
const PERFECT_NOTES = [
  60, 62, 64, 65, 67, 69, 71, 72,
  74, 76, 77, 79, 81, 83, 84, 86, 88
];

function midiToHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export class StackAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensure() {
    if (this.muted) return null;
    if (!this.ctx && typeof window !== 'undefined') {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.ctx = new Ctx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  toggleMute() {
    this.muted = !this.muted;
    return this.muted;
  }

  playPerfect(combo = 1, grown = false) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const idx = Math.min(PERFECT_NOTES.length - 1, Math.max(0, combo - 1));
    const freq = midiToHz(PERFECT_NOTES[idx]);

    // Primary crystalline sine chime
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.42);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.44);

    // Subtle shimmering octave overtone
    const over = ctx.createOscillator();
    const overGain = ctx.createGain();
    over.type = 'triangle';
    over.frequency.setValueAtTime(freq * (grown ? 2 : 1.5), now);
    overGain.gain.setValueAtTime(0.001, now);
    overGain.gain.linearRampToValueAtTime(grown ? 0.14 : 0.06, now + 0.015);
    overGain.gain.exponentialRampToValueAtTime(0.0008, now + (grown ? 0.55 : 0.25));
    over.connect(overGain);
    overGain.connect(ctx.destination);
    over.start(now);
    over.stop(now + 0.58);
  }

  playSlice(level = 1) {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Soft marimba / percussive tap
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 220 + (level % 10) * 14;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.65, now + 0.11);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  playMiss() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240, now);
    osc.frequency.exponentialRampToValueAtTime(86, now + 0.36);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.42);
  }

  playVictory() {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    [60, 64, 67, 72].forEach((m, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(midiToHz(m), now + i * 0.09);
      gain.gain.setValueAtTime(0.001, now + i * 0.09);
      gain.gain.linearRampToValueAtTime(0.14, now + i * 0.09 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.45);
    });
  }
}
