import type { FactionId, SimEvent } from '../core/types';

const MAX_CONCURRENT_SFX = 18;

const SFX_MIN_INTERVAL_MS: Record<string, number> = {
  sword: 55,
  axe: 65,
  arrow: 55,
  throw: 60,
  dart: 55,
  rocket: 80,
  catapult: 120,
  magic: 85,
  explosion: 105,
  hit: 50,
  cannon: 110,
  boulder: 130,
  lightning: 140,
  frost: 120,
  heal: 110,
  poison: 120,
  coin: 75,
  horn: 180,
  base_hit: 115,
  die: 80,
  click: 28,
  unlock: 80,
  victory: 250,
  defeat: 250,
  spell: 95,
};

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

// 32-step melodic patterns (MIDI notes, 0 = rest)
const VIKING_MOTIF: readonly number[] = [
  50, 0, 50, 53, 57, 0, 55, 53, 50, 0, 48, 50, 53, 0, 55, 0,
  57, 0, 60, 57, 55, 0, 53, 50, 52, 0, 53, 55, 57, 0, 50, 0,
];

const AZTEC_MARIMBA: readonly number[] = [
  52, 59, 64, 59, 53, 60, 64, 60, 55, 62, 67, 62, 57, 64, 67, 64,
  52, 59, 64, 67, 64, 59, 55, 59, 53, 57, 60, 64, 60, 57, 53, 52,
];

const CHINESE_GUZHENG: readonly number[] = [
  62, 0, 64, 66, 69, 0, 71, 69, 66, 0, 64, 0, 62, 0, 57, 0,
  69, 0, 71, 74, 76, 0, 74, 71, 69, 0, 66, 64, 62, 0, 0, 0,
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private muted = false;
  private musicVolume = 0.42;
  private sfxVolume = 0.68;

  private activeFaction: FactionId | null = null;
  private musicTimerId: number | null = null;
  private nextStepTime = 0;
  private stepIndex = 0;
  private combatIntensity = 0;
  private targetCombatIntensity = 0;

  private activeSfxVoices = 0;
  private lastPlayedMs = new Map<string, number>();

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return null;

    try {
      const ctx = new AudioCtxCtor();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.15;

      const masterGain = ctx.createGain();
      masterGain.gain.value = this.muted ? 0 : 1;

      const musicGain = ctx.createGain();
      musicGain.gain.value = this.musicVolume;

      const sfxGain = ctx.createGain();
      sfxGain.gain.value = this.sfxVolume;

      musicGain.connect(compressor);
      sfxGain.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.compressor = compressor;
      this.masterGain = masterGain;
      this.musicGain = musicGain;
      this.sfxGain = sfxGain;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 2.0);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic pseudo-white noise so it sounds smooth and avoids Math.random spikes
    let seed = 0x13579bdf;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Ignore browser autoplay policy rejections prior to gesture
      });
    }
    // Restart pending music scheduler once unlocked
    if (this.activeFaction && this.musicTimerId === null) {
      this.beginScheduler();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMusicVolume(v: number): void {
    this.musicVolume = clamp(Number.isFinite(v) ? v : 0.42, 0, 1);
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.musicVolume, this.ctx.currentTime, 0.03);
    }
  }

  public setSfxVolume(v: number): void {
    this.sfxVolume = clamp(Number.isFinite(v) ? v : 0.68, 0, 1);
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.03);
    }
  }

  public setCombatIntensity(level: number): void {
    this.targetCombatIntensity = clamp(Number.isFinite(level) ? level : 0, 0, 1);
  }

  public startMusic(faction: FactionId): void {
    if (this.activeFaction === faction && this.musicTimerId !== null) {
      return;
    }
    this.stopMusic();
    this.activeFaction = faction;
    this.stepIndex = 0;

    const ctx = this.ensureContext();
    if (!ctx) return;
    this.nextStepTime = ctx.currentTime + 0.08;
    this.beginScheduler();
  }

  public stopMusic(): void {
    this.activeFaction = null;
    if (this.musicTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimerId);
    }
    this.musicTimerId = null;
  }

  private beginScheduler(): void {
    if (typeof window === 'undefined' || !this.ctx || !this.activeFaction) return;
    if (this.musicTimerId !== null) {
      window.clearInterval(this.musicTimerId);
    }
    this.nextStepTime = Math.max(this.nextStepTime, this.ctx.currentTime + 0.05);
    this.musicTimerId = window.setInterval(() => {
      this.scheduleMusicAhead();
    }, 55);
  }

  private getStepDuration(faction: FactionId): number {
    // 16th-note durations by faction BPM
    const bpm = faction === 'vikings' ? 112 : faction === 'aztecs' ? 120 : 104;
    return 60 / bpm / 4;
  }

  private scheduleMusicAhead(): void {
    const ctx = this.ctx;
    const faction = this.activeFaction;
    if (!ctx || !faction || !this.musicGain) return;
    if (ctx.state !== 'running') {
      this.nextStepTime = ctx.currentTime + 0.06;
      return;
    }

    // Smoothly track dynamic combat intensity
    this.combatIntensity += (this.targetCombatIntensity - this.combatIntensity) * 0.14;

    const lookahead = 0.16;
    const stepDur = this.getStepDuration(faction);
    if (this.nextStepTime < ctx.currentTime - 0.35) {
      this.nextStepTime = ctx.currentTime + 0.04;
    }

    while (this.nextStepTime < ctx.currentTime + lookahead) {
      this.triggerMusicStep(faction, this.stepIndex, this.nextStepTime, stepDur);
      this.stepIndex = (this.stepIndex + 1) % 32;
      this.nextStepTime += stepDur;
    }
  }

  private triggerMusicStep(
    faction: FactionId,
    step: number,
    time: number,
    stepDur: number
  ): void {
    const ctx = this.ctx;
    const dest = this.musicGain;
    if (!ctx || !dest) return;
    const intensity = this.combatIntensity;

    if (faction === 'vikings') {
      // Deep Nordic war-drum rhythm (low tom + rim click)
      if (step % 4 === 0 || step === 14 || step === 30) {
        this.schedDrum(ctx, dest, time, 104, 44, 0.28, 0.38);
      }
      if (step % 8 === 4 || step % 8 === 7) {
        this.schedRimClick(ctx, dest, time, 980, 0.12);
      }
      // Resonant fifths Nordic horn drone every bar
      if (step % 16 === 0) {
        const barDur = stepDur * 15.5;
        this.schedHornDrone(ctx, dest, time, midiToHz(38), barDur, 0.13); // D2
        this.schedHornDrone(ctx, dest, time, midiToHz(45), barDur, 0.09); // A2
      }
      // Dorian battle motif
      const note = VIKING_MOTIF[step];
      if (note > 0) {
        this.schedBattleHornNote(ctx, dest, time, midiToHz(note), stepDur * 1.85, 0.12);
      }
      // Dynamic combat percussion layer
      if (intensity > 0.08) {
        if (step % 2 === 1) {
          this.schedDrum(ctx, dest, time, 138, 62, 0.14, 0.22 * intensity);
        }
        if (step % 4 === 2) {
          this.schedAnvilClink(ctx, dest, time, 0.14 * intensity);
        }
      }
      return;
    }

    if (faction === 'aztecs') {
      // Ceremonial low drum (huehuetl)
      if (step % 4 === 0 || step % 16 === 6 || step % 16 === 10) {
        this.schedDrum(ctx, dest, time, 132, 66, 0.22, 0.34);
      }
      // Crisp 16th-note shaker percussion
      const shakerGain = step % 4 === 0 ? 0.14 : step % 2 === 0 ? 0.085 : 0.045;
      this.schedShaker(ctx, dest, time, shakerGain * (1 + intensity * 0.55));

      // Wooden marimba pentatonic/phrygian arpeggio
      const note = AZTEC_MARIMBA[step];
      if (note > 0 && (step % 2 === 0 || intensity > 0.35)) {
        this.schedMarimba(ctx, dest, time, midiToHz(note), 0.15);
      }
      // Deep tribal root pulse
      if (step % 8 === 0) {
        this.schedMarimba(ctx, dest, time, midiToHz(step < 16 ? 40 : 41), 0.16);
      }
      // Dynamic combat layer: rapid log drum fills + ocarina war accents
      if (intensity > 0.12) {
        if (step % 4 === 3 || step % 8 === 5) {
          this.schedDrum(ctx, dest, time, 185, 92, 0.12, 0.24 * intensity);
        }
        if (step % 16 === 12) {
          this.schedBattleHornNote(ctx, dest, time, midiToHz(76), stepDur * 2.5, 0.08 * intensity);
        }
      }
      return;
    }

    // Chinese: Plucked guzheng pentatonic melody + rhythmic woodblock + soft bronze gong
    const note = CHINESE_GUZHENG[step];
    if (note > 0) {
      this.schedGuzheng(ctx, dest, time, midiToHz(note), 0.17);
    }
    // Delicate low guzheng bass pluck on downbeats
    if (step % 8 === 0) {
      const bassNote = step === 0 || step === 24 ? 50 : step === 8 ? 45 : 47;
      this.schedGuzheng(ctx, dest, time, midiToHz(bassNote), 0.13);
    }
    // Crisp woodblock rhythm
    if (step % 4 === 0 || step % 8 === 6) {
      this.schedWoodblock(ctx, dest, time, step % 4 === 0 ? 940 : 1240, 0.12);
    }
    // Soft shimmering bronze gong on bar 1 & bar 3
    if (step === 0 || step === 16) {
      this.schedBronzeGong(ctx, dest, time, step === 0 ? 146.8 : 164.8, 0.12);
    }
    // Dynamic combat percussion layer: Chinese war drums (tanggu) & brisk woodblock rolls
    if (intensity > 0.08) {
      if (step % 2 === 0) {
        this.schedDrum(ctx, dest, time, 155, 70, 0.16, 0.25 * intensity);
      }
      if (step % 4 === 3) {
        this.schedWoodblock(ctx, dest, time, 1480, 0.11 * intensity);
      }
    }
  }

  private schedDrum(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    startHz: number,
    endHz: number,
    dur: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(startHz, time);
    osc.frequency.exponentialRampToValueAtTime(Math.max(24, endHz), time + dur);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private schedRimClick(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    gainVal: number
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.value = freq;
    filt.Q.value = 5.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    src.connect(filt);
    filt.connect(g);
    g.connect(dest);
    src.start(time, 0, 0.07);
  }

  private schedAnvilClink(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    gainVal: number
  ): void {
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const g = ctx.createGain();
    osc1.type = 'triangle';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(1180, time);
    osc2.frequency.setValueAtTime(1845, time);
    g.gain.setValueAtTime(gainVal, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.14);
    osc1.connect(g);
    osc2.connect(g);
    g.connect(dest);
    osc1.start(time);
    osc2.start(time);
    osc1.stop(time + 0.16);
    osc2.stop(time + 0.16);
  }

  private schedHornDrone(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(340, time);
    filt.frequency.linearRampToValueAtTime(520, time + dur * 0.45);
    filt.frequency.linearRampToValueAtTime(280, time + dur);

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.22);
    g.gain.setValueAtTime(gainVal * 0.88, time + dur * 0.72);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filt);
    filt.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.04);
  }

  private schedBattleHornNote(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    dur: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(freq * 3.2, time);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(filt);
    filt.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.03);
  }

  private schedMarimba(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    gainVal: number
  ): void {
    const fund = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gFund = ctx.createGain();
    const gOver = ctx.createGain();

    fund.type = 'sine';
    fund.frequency.setValueAtTime(freq, time);
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(freq * 4, time);

    gFund.gain.setValueAtTime(0.0001, time);
    gFund.gain.linearRampToValueAtTime(gainVal, time + 0.005);
    gFund.gain.exponentialRampToValueAtTime(0.0001, time + 0.24);

    gOver.gain.setValueAtTime(0.0001, time);
    gOver.gain.linearRampToValueAtTime(gainVal * 0.28, time + 0.003);
    gOver.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);

    fund.connect(gFund);
    overtone.connect(gOver);
    gFund.connect(dest);
    gOver.connect(dest);
    fund.start(time);
    overtone.start(time);
    fund.stop(time + 0.26);
    overtone.stop(time + 0.07);
  }

  private schedShaker(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    gainVal: number
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 5200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    src.connect(hp);
    hp.connect(g);
    g.connect(dest);
    src.start(time, (time * 3.7) % 1.2, 0.06);
  }

  private schedGuzheng(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filt = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    osc2.type = 'sawtooth';
    osc2.frequency.setValueAtTime(freq * 2, time);

    filt.type = 'lowpass';
    filt.frequency.setValueAtTime(freq * 5.5, time);
    filt.frequency.exponentialRampToValueAtTime(freq * 1.4, time + 0.42);

    const g2 = ctx.createGain();
    g2.gain.value = 0.22;

    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.56);

    osc.connect(filt);
    osc2.connect(g2);
    g2.connect(filt);
    filt.connect(g);
    g.connect(dest);

    osc.start(time);
    osc2.start(time);
    osc.stop(time + 0.6);
    osc2.stop(time + 0.6);
  }

  private schedWoodblock(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    freq: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.86, time + 0.045);
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.055);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + 0.065);
  }

  private schedBronzeGong(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    baseHz: number,
    gainVal: number
  ): void {
    const ratios = [1, 1.414, 2.03, 2.76];
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1600, time);
    lp.frequency.exponentialRampToValueAtTime(420, time + 1.4);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 1.55);

    lp.connect(g);
    g.connect(dest);

    for (let i = 0; i < ratios.length; i++) {
      const osc = ctx.createOscillator();
      const partialGain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseHz * ratios[i], time);
      partialGain.gain.value = 1 / (i + 1);
      osc.connect(partialGain);
      partialGain.connect(lp);
      osc.start(time);
      osc.stop(time + 1.6);
    }
  }

  public consumeEvents(events: SimEvent[], cameraX: number): void {
    if (events.length === 0) return;

    // Collect explicit SFX emitted in this batch so we don't duplicate semantic fallbacks
    const explicitInBatch = new Set<string>();
    for (let i = 0; i < events.length; i++) {
      const sfx = events[i].sfx;
      if (sfx) explicitInBatch.add(sfx);
    }

    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const pan = clamp((ev.x - cameraX) / 900, -0.85, 0.85);

      if (ev.sfx) {
        this.playSfx(ev.sfx, pan);
        continue;
      }

      switch (ev.type) {
        case 'gold':
          if (!explicitInBatch.has('coin')) this.playSfx('coin', pan);
          break;
        case 'heal':
          if (!explicitInBatch.has('heal')) this.playSfx('heal', pan);
          break;
        case 'unit_die':
          if (!explicitInBatch.has('die')) this.playSfx('die', pan);
          break;
        case 'base_hit':
          if (!explicitInBatch.has('base_hit')) this.playSfx('base_hit', pan);
          break;
        case 'tech_unlock':
          if (!explicitInBatch.has('unlock')) this.playSfx('unlock', 0);
          break;
        case 'spell_impact': {
          const mapped = this.mapSpellToSfx(ev.spellId);
          if (!explicitInBatch.has(mapped)) this.playSfx(mapped, pan);
          break;
        }
        case 'spell_cast': {
          const castSfx = ev.spellId === 'vik_rage' ? 'horn' : 'spell';
          if (!explicitInBatch.has(castSfx)) this.playSfx(castSfx, pan);
          break;
        }
        default:
          break;
      }
    }
  }

  private mapSpellToSfx(spellId: string | undefined): string {
    if (!spellId) return 'spell';
    if (spellId === 'vik_lightning') return 'lightning';
    if (spellId === 'vik_frost') return 'frost';
    if (spellId === 'vik_rage') return 'horn';
    if (spellId === 'azt_poison') return 'poison';
    if (spellId === 'vik_heal' || spellId === 'azt_heal' || spellId === 'chi_heal') return 'heal';
    if (spellId === 'chi_fireworks') return 'cannon';
    if (spellId === 'vik_boulder' || spellId === 'azt_boulder' || spellId === 'chi_dragon') {
      return 'boulder';
    }
    return 'spell';
  }

  public playSfx(name: string, pan = 0): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Autoplay locked until gesture
      });
      return;
    }

    // Per-SFX rate limiting & voice budget to prevent mud & clipping
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minInterval = SFX_MIN_INTERVAL_MS[name] ?? 65;
    const prevMs = this.lastPlayedMs.get(name) ?? -Infinity;
    if (nowMs - prevMs < minInterval) return;

    const isPriority =
      name === 'victory' ||
      name === 'defeat' ||
      name === 'lightning' ||
      name === 'unlock' ||
      name === 'click';
    if (!isPriority && this.activeSfxVoices >= MAX_CONCURRENT_SFX) return;

    this.lastPlayedMs.set(name, nowMs);

    const bus = this.createPannedBus(ctx, clamp(pan, -0.85, 0.85));
    const now = ctx.currentTime;
    const dur = this.synthesizeSfx(ctx, bus, name, now);

    this.activeSfxVoices += 1;
    const releaseMs = Math.max(40, Math.ceil((dur + 0.05) * 1000));
    if (typeof window !== 'undefined') {
      window.setTimeout(() => {
        this.activeSfxVoices = Math.max(0, this.activeSfxVoices - 1);
      }, releaseMs);
    } else {
      this.activeSfxVoices = Math.max(0, this.activeSfxVoices - 1);
    }
  }

  private createPannedBus(ctx: AudioContext, pan: number): AudioNode {
    const dest = this.sfxGain ?? this.compressor ?? ctx.destination;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(dest);
      return panner;
    }
    return dest;
  }

  private playNoiseBurst(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    dur: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    gainVal: number,
    q = 1.2
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filt = ctx.createBiquadFilter();
    filt.type = filterType;
    filt.Q.value = q;
    filt.frequency.setValueAtTime(Math.max(40, startFreq), time);
    filt.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), time + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + Math.min(0.012, dur * 0.2));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    src.connect(filt);
    filt.connect(g);
    g.connect(dest);
    src.start(time, (time * 1.9) % 1.0, dur + 0.02);
  }

  private playTone(
    ctx: AudioContext,
    dest: AudioNode,
    time: number,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    dur: number,
    gainVal: number
  ): void {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(24, startFreq), time);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, endFreq), time + dur);
    }
    g.gain.setValueAtTime(0.0001, time);
    g.gain.linearRampToValueAtTime(gainVal, time + Math.min(0.01, dur * 0.18));
    g.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(g);
    g.connect(dest);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private synthesizeSfx(ctx: AudioContext, dest: AudioNode, name: string, t: number): number {
    switch (name) {
      case 'sword': {
        this.playNoiseBurst(ctx, dest, t, 0.11, 'bandpass', 2400, 5200, 0.28, 2.6);
        this.playTone(ctx, dest, t, 'triangle', 1240, 880, 0.09, 0.16);
        this.playTone(ctx, dest, t + 0.01, 'sine', 1920, 1480, 0.08, 0.12);
        return 0.14;
      }
      case 'axe': {
        this.playNoiseBurst(ctx, dest, t, 0.16, 'bandpass', 720, 220, 0.36, 1.4);
        this.playTone(ctx, dest, t, 'sawtooth', 240, 74, 0.14, 0.24);
        this.playTone(ctx, dest, t + 0.015, 'triangle', 920, 520, 0.11, 0.14);
        return 0.18;
      }
      case 'arrow': {
        this.playTone(ctx, dest, t, 'triangle', 290, 140, 0.08, 0.18);
        this.playNoiseBurst(ctx, dest, t + 0.01, 0.12, 'highpass', 3200, 1400, 0.22, 1.8);
        return 0.14;
      }
      case 'throw': {
        this.playNoiseBurst(ctx, dest, t, 0.13, 'bandpass', 1400, 480, 0.24, 1.8);
        this.playTone(ctx, dest, t, 'triangle', 460, 210, 0.1, 0.14);
        return 0.15;
      }
      case 'dart': {
        this.playNoiseBurst(ctx, dest, t, 0.09, 'highpass', 2600, 5200, 0.2, 2.2);
        this.playTone(ctx, dest, t, 'sine', 640, 980, 0.06, 0.12);
        return 0.11;
      }
      case 'rocket': {
        this.playNoiseBurst(ctx, dest, t, 0.24, 'bandpass', 1600, 3800, 0.24, 2.0);
        this.playTone(ctx, dest, t, 'sawtooth', 420, 1280, 0.2, 0.12);
        return 0.26;
      }
      case 'catapult': {
        this.playTone(ctx, dest, t, 'triangle', 165, 85, 0.18, 0.28);
        this.playNoiseBurst(ctx, dest, t + 0.03, 0.18, 'bandpass', 580, 260, 0.24, 1.5);
        return 0.22;
      }
      case 'hit': {
        this.playTone(ctx, dest, t, 'triangle', 185, 72, 0.085, 0.24);
        this.playNoiseBurst(ctx, dest, t, 0.07, 'bandpass', 950, 380, 0.2, 1.3);
        return 0.1;
      }
      case 'explosion':
      case 'cannon': {
        this.playTone(ctx, dest, t, 'sine', 135, 32, 0.36, 0.48);
        this.playNoiseBurst(ctx, dest, t, 0.42, 'lowpass', 1100, 140, 0.44, 0.8);
        return 0.44;
      }
      case 'boulder': {
        this.playTone(ctx, dest, t, 'sine', 96, 36, 0.45, 0.42);
        this.playNoiseBurst(ctx, dest, t, 0.5, 'lowpass', 320, 95, 0.42, 0.9);
        this.playTone(ctx, dest, t + 0.12, 'triangle', 120, 48, 0.28, 0.24);
        return 0.52;
      }
      case 'lightning': {
        this.playNoiseBurst(ctx, dest, t, 0.09, 'highpass', 1800, 4800, 0.48, 0.9);
        this.playNoiseBurst(ctx, dest, t + 0.05, 0.55, 'bandpass', 620, 120, 0.42, 1.2);
        this.playTone(ctx, dest, t, 'sawtooth', 980, 90, 0.22, 0.22);
        this.playTone(ctx, dest, t + 0.04, 'sine', 110, 34, 0.48, 0.38);
        return 0.62;
      }
      case 'frost': {
        this.playTone(ctx, dest, t, 'sine', 1760, 1740, 0.28, 0.15);
        this.playTone(ctx, dest, t + 0.04, 'triangle', 2349, 2320, 0.26, 0.14);
        this.playTone(ctx, dest, t + 0.08, 'sine', 3136, 3080, 0.24, 0.12);
        this.playNoiseBurst(ctx, dest, t, 0.32, 'highpass', 3600, 5800, 0.2, 1.5);
        return 0.36;
      }
      case 'heal': {
        const notes = [523.25, 659.25, 783.99, 1046.5];
        for (let i = 0; i < notes.length; i++) {
          this.playTone(ctx, dest, t + i * 0.055, 'sine', notes[i], notes[i] * 1.01, 0.26, 0.15);
        }
        return 0.44;
      }
      case 'poison': {
        this.playNoiseBurst(ctx, dest, t, 0.34, 'bandpass', 1400, 620, 0.24, 2.2);
        this.playTone(ctx, dest, t + 0.03, 'sine', 380, 640, 0.08, 0.14);
        this.playTone(ctx, dest, t + 0.13, 'sine', 420, 760, 0.09, 0.14);
        this.playTone(ctx, dest, t + 0.22, 'sine', 340, 580, 0.08, 0.12);
        return 0.36;
      }
      case 'coin': {
        this.playTone(ctx, dest, t, 'sine', 987.77, 987.77, 0.11, 0.22);
        this.playTone(ctx, dest, t + 0.065, 'sine', 1318.51, 1318.51, 0.22, 0.24);
        return 0.3;
      }
      case 'horn': {
        const filt = ctx.createBiquadFilter();
        filt.type = 'lowpass';
        filt.frequency.setValueAtTime(360, t);
        filt.frequency.linearRampToValueAtTime(1150, t + 0.14);
        filt.frequency.exponentialRampToValueAtTime(480, t + 0.56);
        filt.connect(dest);
        this.playTone(ctx, filt, t, 'sawtooth', 146.83, 148.5, 0.58, 0.24);
        this.playTone(ctx, filt, t, 'sawtooth', 220.0, 222.0, 0.56, 0.18);
        return 0.6;
      }
      case 'base_hit': {
        this.playTone(ctx, dest, t, 'sine', 115, 42, 0.26, 0.42);
        this.playNoiseBurst(ctx, dest, t, 0.24, 'bandpass', 540, 180, 0.36, 1.1);
        return 0.28;
      }
      case 'die': {
        this.playTone(ctx, dest, t, 'triangle', 240, 74, 0.18, 0.22);
        this.playNoiseBurst(ctx, dest, t + 0.02, 0.15, 'lowpass', 900, 260, 0.18, 1.0);
        return 0.2;
      }
      case 'click': {
        this.playTone(ctx, dest, t, 'triangle', 920, 440, 0.035, 0.18);
        return 0.05;
      }
      case 'unlock': {
        const chord = [293.66, 440.0, 587.33, 739.99];
        for (let i = 0; i < chord.length; i++) {
          this.playTone(ctx, dest, t + i * 0.055, 'triangle', chord[i], chord[i], 0.32, 0.18);
        }
        return 0.52;
      }
      case 'victory': {
        const fanfare = [293.66, 369.99, 440.0, 587.33];
        for (let i = 0; i < fanfare.length; i++) {
          this.playTone(ctx, dest, t + i * 0.11, 'sawtooth', fanfare[i], fanfare[i], 0.42, 0.14);
          this.playTone(ctx, dest, t + i * 0.11, 'triangle', fanfare[i] * 2, fanfare[i] * 2, 0.38, 0.1);
        }
        return 0.85;
      }
      case 'defeat': {
        const cadence = [293.66, 261.63, 233.08, 220.0];
        for (let i = 0; i < cadence.length; i++) {
          this.playTone(ctx, dest, t + i * 0.16, 'triangle', cadence[i], cadence[i] * 0.98, 0.42, 0.2);
        }
        return 1.05;
      }
      case 'magic':
      case 'spell':
      default: {
        this.playNoiseBurst(ctx, dest, t, 0.28, 'bandpass', 520, 2200, 0.22, 2.2);
        this.playTone(ctx, dest, t, 'sine', 440, 660, 0.26, 0.16);
        this.playTone(ctx, dest, t + 0.05, 'triangle', 660, 990, 0.24, 0.12);
        return 0.32;
      }
    }
  }
}
