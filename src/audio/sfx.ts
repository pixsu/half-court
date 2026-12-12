import type { MoveKind } from '../player/moves';
/** All sounds are generated with the Web Audio API: no audio files. */
export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  muted = false;
  private vol = 0.8;

  /** Browsers only allow audio after a user gesture. */
  unlock() {
    if (!this.ctx) {
      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.level();
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** 0..1 (0 = silent). */
  setVolume(v: number) {
    this.vol = v;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(this.level(), this.ctx.currentTime, 0.05);
  }

  private level() {
    // Perceived loudness is roughly square-law.
    return 0.7 * this.vol * this.vol;
  }

  /** The shared audio context, once a gesture has unlocked it. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Crowd cheer: bright filtered noise swell with a few "woo"s. */
  cheer(strength = 1) {
    if (!this.ready) return;
    this.noiseBurst('bandpass', 1100, 1.2, 0.28 * strength, 0.12, 1.1);
    this.noiseBurst('bandpass', 2200, 2, 0.12 * strength, 0.15, 0.9);
    for (let i = 0; i < 3; i++) this.tone('sine', 520 + Math.random() * 300, 900 + Math.random() * 300, 0.025 * strength, 0.08, 0.35, 0.05 + Math.random() * 0.5);
  }

  /** Crowd groan when the CPU scores. */
  groan() {
    if (!this.ready) return;
    this.noiseBurst('bandpass', 420, 2.5, 0.2, 0.15, 0.8);
  }

  /** Rising "heating up" whoosh. */
  heatUp() {
    if (!this.ready) return;
    this.tone('sawtooth', 220, 660, 0.05, 0.25, 0.25);
    this.noiseBurst('bandpass', 1500, 1.5, 0.15, 0.3, 0.25);
  }

  /** Short dull thud for heavy landings and falls. */
  thud() {
    if (!this.ready) return;
    this.tone('sine', 90, 40, 0.45, 0.003, 0.14);
    this.noiseBurst('lowpass', 400, 0.7, 0.25, 0.002, 0.1);
  }

  private get ready() {
    return !!this.ctx && !!this.master && !this.muted;
  }

  private env(gain: GainNode, t: number, peak: number, attack: number, decay: number) {
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  }

  private tone(type: OscillatorType, f0: number, f1: number, peak: number, attack: number, decay: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(f1, 1), t + attack + decay);
    this.env(g, t, peak, attack, decay);
    o.connect(g).connect(this.master!);
    o.start(t);
    o.stop(t + attack + decay + 0.05);
  }

  private noiseBurst(filter: BiquadFilterType, freq: number, q: number, peak: number, attack: number, decay: number, delay = 0) {
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    this.env(g, t, peak, attack, decay);
    src.connect(f).connect(g).connect(this.master!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + attack + decay + 0.05);
  }

  dribble(volume = 1) {
    if (!this.ready) return;
    this.tone('sine', 150, 55, 0.55 * volume, 0.004, 0.11);
    this.noiseBurst('lowpass', 500, 0.7, 0.2 * volume, 0.002, 0.05);
  }

  buzzer() {
    if (!this.ready) return;
    this.tone('sawtooth', 220, 210, 0.14, 0.01, 0.6);
    this.tone('square', 110, 105, 0.08, 0.01, 0.6);
  }

  /** Sneaker squeaks, a little different for each dribble move. */
  move(kind: MoveKind) {
    if (!this.ready) return;
    switch (kind) {
      case 'hesi':
        this.tone('sine', 1500, 1250, 0.06, 0.005, 0.06);
        break;
      case 'stepback':
        this.tone('sine', 2500, 1600, 0.08, 0.005, 0.11);
        this.noiseBurst('lowpass', 600, 0.7, 0.14, 0.003, 0.08);
        break;
      case 'spin':
        this.tone('sine', 1500, 2500, 0.06, 0.01, 0.16);
        this.noiseBurst('highpass', 2200, 0.7, 0.07, 0.05, 0.16);
        break;
      default:
        this.tone('sine', 1900, 2600, 0.07, 0.005, 0.07);
        this.tone('sine', 2300, 1700, 0.05, 0.005, 0.06, 0.06);
    }
  }

  swipe() {
    if (!this.ready) return;
    this.noiseBurst('highpass', 2500, 0.7, 0.12, 0.01, 0.1);
  }

  steal() {
    if (!this.ready) return;
    this.tone('sine', 180, 70, 0.5, 0.003, 0.1);
    this.tone('square', 520, 880, 0.06, 0.005, 0.12, 0.05);
  }

  /** The CPU is going up for a shot: your cue to block. */
  tell() {
    if (!this.ready) return;
    this.tone('square', 880, 1180, 0.05, 0.003, 0.07);
  }

  jump() {
    if (!this.ready) return;
    this.tone('sine', 1700, 2300, 0.05, 0.005, 0.06);
  }

  /** Hard push off the floor on the way to a dunk. */
  takeoff() {
    if (!this.ready) return;
    this.tone('sine', 1500, 2400, 0.07, 0.005, 0.1);
    this.noiseBurst('lowpass', 500, 0.7, 0.2, 0.004, 0.1);
    this.noiseBurst('bandpass', 900, 0.8, 0.08, 0.15, 0.25, 0.05);
  }

  /** Boom, rattling iron and a shaking board. */
  dunk(strength = 1) {
    if (!this.ready) return;
    this.tone('sine', 95, 38, 0.85 * strength, 0.003, 0.32);
    this.noiseBurst('lowpass', 700, 0.7, 0.5 * strength, 0.002, 0.16);
    this.rim(1);
    for (let i = 1; i <= 4; i++) this.tone('triangle', 430 + i * 35, 420 + i * 30, 0.07 / i, 0.002, 0.12, 0.07 * i);
  }

  block() {
    if (!this.ready) return;
    this.tone('sine', 120, 50, 0.7, 0.003, 0.16);
    this.noiseBurst('lowpass', 900, 0.7, 0.45, 0.002, 0.12);
  }

  /** Crowd "ooh": a filtered noise swell. */
  ooh() {
    if (!this.ready) return;
    this.noiseBurst('bandpass', 520, 3.5, 0.35, 0.18, 0.7);
    this.noiseBurst('bandpass', 780, 4, 0.2, 0.2, 0.6);
  }

  tap() {
    if (!this.ready) return;
    this.tone('square', 660, 660, 0.05, 0.003, 0.05);
  }

  bounce(speed: number) {
    if (!this.ready) return;
    const v = Math.min(1, speed / 7);
    this.tone('sine', 140, 50, 0.6 * v, 0.004, 0.12);
    this.noiseBurst('lowpass', 450, 0.7, 0.25 * v, 0.002, 0.05);
  }

  swish(clean: boolean) {
    if (!this.ready) return;
    this.noiseBurst('bandpass', clean ? 3200 : 2600, 0.8, clean ? 0.6 : 0.4, 0.015, 0.32);
    this.noiseBurst('highpass', 5000, 0.5, 0.18, 0.01, 0.2, 0.04);
  }

  rim(strength: number) {
    if (!this.ready) return;
    const s = Math.max(0.15, Math.min(1, strength));
    const base = 480 + Math.random() * 60;
    for (const [mult, amp] of [
      [1, 0.22],
      [1.51, 0.14],
      [2.37, 0.1],
      [3.1, 0.06],
    ] as const) {
      this.tone('triangle', base * mult, base * mult * 0.98, amp * s, 0.002, 0.35 + 0.25 * s);
    }
    this.noiseBurst('bandpass', 1800, 1.5, 0.3 * s, 0.001, 0.05);
  }

  board() {
    if (!this.ready) return;
    this.tone('sine', 110, 60, 0.5, 0.003, 0.14);
    this.noiseBurst('bandpass', 900, 1.0, 0.35, 0.002, 0.09);
  }

  green() {
    if (!this.ready) return;
    this.tone('square', 880, 880, 0.07, 0.005, 0.07);
    this.tone('square', 1320, 1320, 0.07, 0.005, 0.12, 0.07);
  }

  release() {
    if (!this.ready) return;
    this.noiseBurst('bandpass', 1200, 0.6, 0.08, 0.02, 0.12);
  }

  fire() {
    if (!this.ready) return;
    this.tone('sawtooth', 180, 900, 0.12, 0.02, 0.45);
    this.noiseBurst('lowpass', 1200, 0.5, 0.25, 0.05, 0.5);
  }

  catchBall() {
    if (!this.ready) return;
    this.tone('sine', 220, 120, 0.25, 0.003, 0.06);
  }
}
