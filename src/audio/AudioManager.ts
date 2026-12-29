import type { GamePhase, RiderState } from '../core/types';

/**
 * Procedural Web Audio synthesizer unlocked safely on first user interaction.
 * - Alpine wind filtered dynamically by speed
 * - Continuous snow carving vs skidding noise modulated by edge angle, mode, and snow softness
 * - One-shot jump pop, landing thump/crunch, obstacle bump, and slalom timing chimes
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private carveFilter: BiquadFilterNode | null = null;
  private carveGain: GainNode | null = null;
  private skidFilter: BiquadFilterNode | null = null;
  private skidGain: GainNode | null = null;
  private pinkBuffer: AudioBuffer | null = null;
  private whiteBuffer: AudioBuffer | null = null;
  private muted = false;
  private unlocked = false;

  unlock(): void {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.72;
      master.connect(ctx.destination);
      this.masterGain = master;

      this.whiteBuffer = this.createNoiseBuffer(ctx, 'white');
      this.pinkBuffer = this.createNoiseBuffer(ctx, 'pink');

      // Alpine wind bed (pink noise -> lowpass)
      const windSrc = ctx.createBufferSource();
      windSrc.buffer = this.pinkBuffer;
      windSrc.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'lowpass';
      windFilter.frequency.value = 180;
      windFilter.Q.value = 1.6;
      const windGain = ctx.createGain();
      windGain.gain.value = 0;
      windSrc.connect(windFilter).connect(windGain).connect(master);
      windSrc.start();
      this.windFilter = windFilter;
      this.windGain = windGain;

      // Crisp carving edge hiss (white noise -> high-mid bandpass)
      const carveSrc = ctx.createBufferSource();
      carveSrc.buffer = this.whiteBuffer;
      carveSrc.loop = true;
      const carveFilter = ctx.createBiquadFilter();
      carveFilter.type = 'bandpass';
      carveFilter.frequency.value = 1600;
      carveFilter.Q.value = 3.0;
      const carveGain = ctx.createGain();
      carveGain.gain.value = 0;
      carveSrc.connect(carveFilter).connect(carveGain).connect(master);
      carveSrc.start();
      this.carveFilter = carveFilter;
      this.carveGain = carveGain;

      // Deep skidding/powder wash (pink noise -> mid-low bandpass)
      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = this.pinkBuffer;
      skidSrc.loop = true;
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 720;
      skidFilter.Q.value = 1.1;
      const skidGain = ctx.createGain();
      skidGain.gain.value = 0;
      skidSrc.connect(skidFilter).connect(skidGain).connect(master);
      skidSrc.start();
      this.skidFilter = skidFilter;
      this.skidGain = skidGain;

      this.unlocked = true;
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    } catch {
      // Silently ignore environments without Web Audio
    }
  }

  private createNoiseBuffer(ctx: AudioContext, kind: 'white' | 'pink'): AudioBuffer {
    const length = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(2, length, ctx.sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      if (kind === 'white') {
        for (let i = 0; i < length; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      } else {
        // Paul Kellet pink-noise approximation
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let b3 = 0;
        let b4 = 0;
        let b5 = 0;
        let b6 = 0;
        for (let i = 0; i < length; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99886 * b0 + white * 0.0555179;
          b1 = 0.99332 * b1 + white * 0.0750759;
          b2 = 0.96900 * b2 + white * 0.1538520;
          b3 = 0.86650 * b3 + white * 0.3104856;
          b4 = 0.55000 * b4 + white * 0.5329522;
          b5 = -0.7616 * b5 - white * 0.0168980;
          data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.09;
          b6 = white * 0.115926;
        }
      }
    }
    return buffer;
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.72, this.ctx.currentTime, 0.04);
    }
  }

  update(state: RiderState, phase: GamePhase): void {
    if (!this.ctx || !this.windGain || !this.windFilter || !this.carveGain || !this.carveFilter || !this.skidGain || !this.skidFilter) {
      return;
    }

    const now = this.ctx.currentTime;
    if (phase !== 'playing') {
      // Gentle ambient summit breeze in menu/finish
      this.windGain.gain.setTargetAtTime(phase === 'menu' ? 0.045 : 0.02, now, 0.18);
      this.windFilter.frequency.setTargetAtTime(240, now, 0.18);
      this.carveGain.gain.setTargetAtTime(0, now, 0.08);
      this.skidGain.gain.setTargetAtTime(0, now, 0.08);
      return;
    }

    const speedNorm = Math.max(0, Math.min(1, state.speedKmh / 120));
    const airborneBoost = state.grounded ? 1.0 : 1.28;
    const windLevel = (0.04 + Math.pow(speedNorm, 1.3) * 0.25) * airborneBoost;
    const windFreq = 180 + Math.pow(speedNorm, 1.2) * 1620;
    this.windGain.gain.setTargetAtTime(windLevel, now, 0.06);
    this.windFilter.frequency.setTargetAtTime(windFreq, now, 0.06);

    if (!state.grounded || state.speed < 1.2) {
      this.carveGain.gain.setTargetAtTime(0, now, 0.05);
      this.skidGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }

    const isSki = state.mode === 'ski';
    const hardpack = 0.55 + state.onPisteFactor * 0.45;
    const edgeNorm = Math.min(1, Math.abs(state.edgeAngle) / 0.85);

    const carveLevel = (0.03 + state.carvingFactor * 0.16 + edgeNorm * 0.05) * speedNorm * hardpack;
    const carveFreq = (isSki ? 1550 : 1280) + edgeNorm * 820 + speedNorm * 350;
    this.carveGain.gain.setTargetAtTime(Math.min(0.24, carveLevel), now, 0.04);
    this.carveFilter.frequency.setTargetAtTime(carveFreq, now, 0.05);

    const powderSoftness = 1 + (1 - state.onPisteFactor) * 0.4;
    const skidLevel = state.skidFactor * (0.11 + speedNorm * 0.22) * powderSoftness;
    const skidFreq = (isSki ? 760 : 540) + state.skidFactor * 360 + speedNorm * 180;
    this.skidGain.gain.setTargetAtTime(Math.min(0.32, skidLevel), now, 0.04);
    this.skidFilter.frequency.setTargetAtTime(skidFreq, now, 0.05);
  }

  playJump(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.09);
    gain.gain.setValueAtTime(0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  playLanding(impact: number): void {
    if (!this.ctx || !this.masterGain || !this.pinkBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.15, Math.min(1, impact));

    // Low muffled body thump
    const osc = this.ctx.createOscillator();
    const thumpGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
    thumpGain.gain.setValueAtTime(0.28 * clamped, now);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(thumpGain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);

    // Snow crunch burst
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(650 + clamped * 600, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.2);
    const crunchGain = this.ctx.createGain();
    crunchGain.gain.setValueAtTime(0.24 * clamped, now);
    crunchGain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(filter).connect(crunchGain).connect(this.masterGain);
    src.start(now);
    src.stop(now + 0.24);
  }

  playObstacleBump(severity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const clamped = Math.max(0.2, Math.min(1, severity));

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(95, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.14);
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    gain.gain.setValueAtTime(0.24 * clamped, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    osc.connect(lp).connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  playGatePass(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.setValueAtTime(1320, now + 0.055);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.19);
  }

  playGateMiss(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 480;
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.setValueAtTime(175, now + 0.08);
    gain.gain.setValueAtTime(0.10, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(lp).connect(gain).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.23);
  }

  dispose(): void {
    if (this.ctx) {
      void this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.unlocked = false;
  }
}
