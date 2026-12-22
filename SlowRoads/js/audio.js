// Subtle procedural Web Audio engine + wind, gravel, tire scrub, boost, landing & mission chimes
// Zero external audio files needed.

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.initialized = false;
    this.master = null;
    this.engineOsc = null;
    this.engineOsc2 = null;
    this.engineGain = null;
    this.windGain = null;
    this.windFilter = null;
    this.gravelGain = null;
    this.gravelFilter = null;
    this.boostGain = null;
    this.boostFilter = null;
    this.tireGain = null;
    this.tireFilter = null;
  }

  init() {
    if (this.initialized) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
      this.master = null;
      return;
    }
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

    // Shared looping noise buffer for wind, gravel rumble, tire scrub & boost whoosh
    const bufSize = this.ctx.sampleRate * 2;
    const noiseBuf = this.ctx.createBuffer(1, bufSize, this.ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    // Soft wind noise
    const windSrc = this.ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;

    this.windFilter = this.ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 350;
    this.windFilter.Q.value = 0.8;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0;

    windSrc.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    windSrc.start();

    // Gravel rumble noise (off-road tire crunch)
    const gravelSrc = this.ctx.createBufferSource();
    gravelSrc.buffer = noiseBuf;
    gravelSrc.loop = true;

    this.gravelFilter = this.ctx.createBiquadFilter();
    this.gravelFilter.type = 'bandpass';
    this.gravelFilter.frequency.value = 175;
    this.gravelFilter.Q.value = 1.4;

    this.gravelGain = this.ctx.createGain();
    this.gravelGain.gain.value = 0;

    gravelSrc.connect(this.gravelFilter);
    this.gravelFilter.connect(this.gravelGain);
    this.gravelGain.connect(this.master);
    gravelSrc.start();

    // Subtle boost whoosh
    const boostSrc = this.ctx.createBufferSource();
    boostSrc.buffer = noiseBuf;
    boostSrc.loop = true;

    this.boostFilter = this.ctx.createBiquadFilter();
    this.boostFilter.type = 'bandpass';
    this.boostFilter.frequency.value = 620;
    this.boostFilter.Q.value = 1.6;

    this.boostGain = this.ctx.createGain();
    this.boostGain.gain.value = 0;

    boostSrc.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain);
    this.boostGain.connect(this.master);
    boostSrc.start();

    // Subtle asphalt tire scrub / drift feedback
    const tireSrc = this.ctx.createBufferSource();
    tireSrc.buffer = noiseBuf;
    tireSrc.loop = true;

    this.tireFilter = this.ctx.createBiquadFilter();
    this.tireFilter.type = 'bandpass';
    this.tireFilter.frequency.value = 980;
    this.tireFilter.Q.value = 3.2;

    this.tireGain = this.ctx.createGain();
    this.tireGain.gain.value = 0;

    tireSrc.connect(this.tireFilter);
    this.tireFilter.connect(this.tireGain);
    this.tireGain.connect(this.master);
    tireSrc.start();

    this.initialized = true;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : 0.25, this.ctx.currentTime, 0.05);
    }
  }

  update(speedMs, offRoad, boosting = false, lateralSlip = 0) {
    if (!this.initialized || !this.ctx || this.ctx.state === 'suspended') return;
    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speedMs);
    const norm = Math.min(1, absSpeed / 46);
    const boostShift = boosting ? 1.18 : 1.0;

    const baseFreq = (48 + norm * 95) * boostShift;
    this.engineOsc.frequency.setTargetAtTime(baseFreq, now, 0.06);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * 1.98, now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.06 + norm * 0.1 + (boosting ? 0.04 : 0), now, 0.06);

    const windVol = Math.pow(norm, 1.5) * (offRoad ? 0.22 : 0.14);
    this.windGain.gain.setTargetAtTime(windVol, now, 0.08);
    this.windFilter.frequency.setTargetAtTime(280 + norm * 650 + (offRoad ? 180 : 0), now, 0.08);

    // Gravel rumble active when driving off-road
    const gravelVol = offRoad && absSpeed > 1.2 ? Math.min(0.24, Math.pow(norm, 0.85) * 0.24) : 0;
    this.gravelGain.gain.setTargetAtTime(gravelVol, now, 0.05);
    this.gravelFilter.frequency.setTargetAtTime(140 + norm * 220, now, 0.06);

    // Subtle boost whoosh
    const boostVol = boosting ? 0.12 + norm * 0.08 : 0;
    this.boostGain.gain.setTargetAtTime(boostVol, now, 0.05);
    this.boostFilter.frequency.setTargetAtTime(boosting ? 520 + norm * 520 : 420, now, 0.06);

    // Subtle asphalt tire scrub on spirited cornering / handbrake drift
    const absSlip = Math.abs(lateralSlip);
    const scrubVol = !offRoad && absSpeed > 4 && absSlip > 2.2
      ? Math.min(0.11, ((absSlip - 2.2) / 7.5) * 0.11)
      : 0;
    this.tireGain.gain.setTargetAtTime(scrubVol, now, 0.05);
    this.tireFilter.frequency.setTargetAtTime(860 + Math.min(420, absSlip * 45), now, 0.06);
  }

  _playTone(freq, startOffset, duration, type = 'sine', peakGain = 0.16) {
    if (!this.initialized || !this.ctx || this.ctx.state === 'suspended' || this.muted) return;
    const now = this.ctx.currentTime + startOffset;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  playLanding(intensity = 0.5) {
    if (!this.initialized || !this.ctx || this.ctx.state === 'suspended' || this.muted) return;
    const gainVal = Math.max(0.04, Math.min(0.22, intensity * 0.22));
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  playCruiseToggle(active) {
    if (active) {
      this._playTone(440.0, 0.0, 0.14, 'sine', 0.11);
      this._playTone(587.33, 0.07, 0.18, 'sine', 0.12);
    } else {
      this._playTone(523.25, 0.0, 0.13, 'sine', 0.1);
      this._playTone(392.0, 0.07, 0.16, 'sine', 0.1);
    }
  }

  playReset() {
    this._playTone(330.0, 0.0, 0.16, 'triangle', 0.11);
    this._playTone(440.0, 0.08, 0.20, 'sine', 0.11);
  }

  // Warm ascending 2-note chime
  playPickup() {
    this._playTone(523.25, 0.0, 0.22, 'triangle', 0.18);   // C5
    this._playTone(783.99, 0.11, 0.34, 'sine', 0.2);      // G5
  }

  // Bright 3-note fanfare chord
  playDelivery() {
    this._playTone(523.25, 0.0, 0.32, 'triangle', 0.16);  // C5
    this._playTone(659.25, 0.09, 0.36, 'triangle', 0.17); // E5
    this._playTone(783.99, 0.18, 0.45, 'sine', 0.19);     // G5
    this._playTone(1046.5, 0.27, 0.55, 'sine', 0.16);     // C6
  }

  // Soft radar ping
  playNewMission() {
    this._playTone(880.0, 0.0, 0.28, 'sine', 0.12);       // A5
    this._playTone(1318.5, 0.05, 0.22, 'sine', 0.06);     // E6 shimmer
  }
}
