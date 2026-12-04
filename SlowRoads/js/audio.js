// Subtle procedural Web Audio engine + wind synthesizer (no external audio files needed)

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.initialized = false;
    this.engineOsc = null;
    this.engineOsc2 = null;
    this.engineGain = null;
    this.windGain = null;
    this.windFilter = null;
  }

  init() {
    if (this.initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.25;
    this.master.connect(this.ctx.destination);

    // Warm dual-oscillator engine hum
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 260;

    this.engineGain = this.ctx.createGain();
    this.engineGain.gain.value = 0.08;

    this.engineOsc = this.ctx.createOscillator();
    this.engineOsc.type = 'triangle';
    this.engineOsc.frequency.value = 52;

    this.engineOsc2 = this.ctx.createOscillator();
    this.engineOsc2.type = 'sawtooth';
    this.engineOsc2.frequency.value = 104;

    const subGain = this.ctx.createGain();
    subGain.gain.value = 0.25;

    this.engineOsc.connect(filter);
    this.engineOsc2.connect(subGain);
    subGain.connect(filter);
    filter.connect(this.engineGain);
    this.engineGain.connect(this.master);

    this.engineOsc.start();
    this.engineOsc2.start();

    // Soft wind noise
    const bufSize = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noiseSrc = this.ctx.createBufferSource();
    noiseSrc.buffer = noiseBuf;
    noiseSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 350;
    this.windFilter.Q.value = 0.8;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    noiseSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    noiseSrc.start();

    this.initialized = true;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.25, this.ctx.currentTime, 0.05);
    }
  }

  update(speedMs, offRoad) {
    if (!this.initialized || !this.ctx || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speedMs);
    const norm = Math.min(1, absSpeed / 46);

    const baseFreq = 48 + norm * 95;
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.06 + norm * 0.1, now, 0.06);

    const windVol = Math.pow(norm, 1.5) * (offRoad ? 0.22 : 0.14);
    this.windGain.gain.setTargetAtTime(windVol, now, 0.08);
    this.windFilter.frequency.setTargetAtTime(280 + norm * 650 + (offRoad ? 180 : 0), now, 0.08);
  }
}
