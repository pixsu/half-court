/**
 * Background music and street ambience, generated live with Web Audio (no
 * files). The beat is an original lo-fi boom-bap loop: Am7 - Fmaj7 - Dm7 - E7.
 */

import type { MapId } from '../world/maps';

const BPM = 88;
const STEP = 60 / BPM / 4; // one 16th note
const SWING = 0.16; // late offbeat 16ths, as a fraction of a step
const LOOKAHEAD = 0.15;

// Chords (Hz) and bass roots, one per bar.
const CHORDS: number[][] = [
  [220.0, 261.63, 329.63, 392.0], // Am7
  [174.61, 220.0, 261.63, 329.63], // Fmaj7
  [146.83, 174.61, 220.0, 261.63], // Dm7
  [164.81, 207.65, 246.94, 293.66], // E7
];
const ROOTS = [55.0, 43.65, 73.42, 82.41];

// 16-step patterns (1 = hit). Two kick patterns alternate for some movement.
const KICK_A = [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0];
const KICK_B = [1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0];
const SNARE = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0];
const BASS = [1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0];

/** Background sound of each map: filtered noise that can swell like waves or wind, plus the odd event. */
interface Place {
  filter: BiquadFilterType;
  freq: number;
  level: number;
  /** How much the level swells, and how often (Hz). */
  swell: number;
  rate: number;
  cars: number;
  birds: 'birds' | 'gulls' | null;
}

const PLACES: Record<MapId, Place> = {
  cage: { filter: 'lowpass', freq: 260, level: 0.05, swell: 0, rate: 0.1, cars: 1, birds: 'birds' },
  beach: { filter: 'lowpass', freq: 620, level: 0.07, swell: 0.045, rate: 0.12, cars: 0, birds: 'gulls' },
  rooftop: { filter: 'bandpass', freq: 340, level: 0.08, swell: 0.035, rate: 0.07, cars: 0.45, birds: null },
  gym: { filter: 'bandpass', freq: 520, level: 0.09, swell: 0.02, rate: 0.16, cars: 0, birds: null },
  winter: { filter: 'bandpass', freq: 620, level: 0.06, swell: 0.04, rate: 0.09, cars: 0, birds: 'birds' },
};

export class Music {
  private ctx: AudioContext | null = null;
  private musicGain: GainNode | null = null;
  private ambGain: GainNode | null = null;
  private keysFilter: BiquadFilterNode | null = null;
  private noise: AudioBuffer | null = null;
  private timer = 0;
  private nextTime = 0;
  private step = 0;
  private bar = 0;
  private nextCar = 0;
  private nextBird = 0;
  private place: Place = PLACES.cage;
  private bed: { filter: BiquadFilterNode; gain: GainNode; swell: GainNode; lfo: OscillatorNode } | null = null;
  private vol = 0.6;
  private ducked = true;
  /** On fire: busier hats. */
  heat = false;

  constructor(private getContext: () => AudioContext | null) {}


  /** Call every frame; starts once the audio context exists (after a user gesture). */
  ensure() {
    if (this.ctx) return;
    const ctx = this.getContext();
    if (!ctx) return;
    this.ctx = ctx;
    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    // Slightly brown noise: smoother for the city bed.
    let last = 0;
    for (let i = 0; i < len; i++) {
      last = (last + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      d[i] = last * 3.2 + (Math.random() * 2 - 1) * 0.12;
    }

    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = this.level();
    this.musicGain.connect(ctx.destination);
    this.keysFilter = ctx.createBiquadFilter();
    this.keysFilter.type = 'lowpass';
    this.keysFilter.frequency.value = 1300;
    this.keysFilter.connect(this.musicGain);

    this.ambGain = ctx.createGain();
    this.ambGain.gain.value = 0.5;
    this.ambGain.connect(ctx.destination);
    this.startBed();

    this.nextTime = ctx.currentTime + 0.1;
    this.nextCar = ctx.currentTime + 4;
    this.nextBird = ctx.currentTime + 2;
    this.timer = window.setInterval(() => this.schedule(), 30);
  }

  /** 0..1 (0 = off). */
  setVolume(v: number) {
    this.vol = v;
    this.apply(0.15);
  }

  /** Quieter under the menu, full during play. */
  setDucked(ducked: boolean) {
    this.ducked = ducked;
    this.apply(0.4);
  }

  private level() {
    return 0.26 * this.vol * this.vol * (this.ducked ? 0.6 : 1);
  }

  private apply(time: number) {
    if (this.ctx && this.musicGain) this.musicGain.gain.setTargetAtTime(this.level(), this.ctx.currentTime, time);
  }

  dispose() {
    window.clearInterval(this.timer);
  }

  // ------------------------------------------------------------ scheduler

  private schedule() {
    const ctx = this.ctx!;
    if (ctx.state !== 'running') return;
    // After a long stall (tab in background), don't try to catch up.
    if (this.nextTime < ctx.currentTime - 0.2) this.nextTime = ctx.currentTime + 0.05;
    while (this.nextTime < ctx.currentTime + LOOKAHEAD) {
      const swing = this.step % 2 === 1 ? SWING * STEP : 0;
      if (this.vol > 0) this.playStep(this.step, this.nextTime + swing);
      this.nextTime += STEP;
      this.step++;
      if (this.step === 16) {
        this.step = 0;
        this.bar = (this.bar + 1) % 8;
      }
    }
    this.ambience(ctx.currentTime);
  }

  private playStep(s: number, t: number) {
    const chord = this.bar % 4;
    const kick = this.bar % 2 === 0 ? KICK_A : KICK_B;
    if (kick[s]) this.kick(t);
    if (SNARE[s]) this.snare(t);
    // Hats on 8ths; on fire they go to 16ths with an open hat on the "and".
    if (s % 2 === 0 || this.heat) this.hat(t, s % 4 === 2 ? 0.07 : s % 2 === 1 ? 0.03 : 0.045, this.heat && s % 8 === 6);
    if (BASS[s]) this.bass(t, ROOTS[chord], s === 0 ? STEP * 6 : STEP * 2.5);
    if (s === 0) this.keys(t, CHORDS[chord], STEP * 15);
    // A little melodic answer at the end of every other bar.
    if (s === 14 && this.bar % 2 === 1) this.pluck(t, CHORDS[chord][3] * 2);
    if (Math.random() < 0.18) this.crackle(t + Math.random() * STEP);
  }

  // ------------------------------------------------------------ instruments

  private kick(t: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(120, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.9, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(this.musicGain!);
    o.start(t);
    o.stop(t + 0.35);
  }

  private snare(t: number) {
    const ctx = this.ctx!;
    this.noiseHit(t, 'bandpass', 1900, 0.8, 0.35, 0.16);
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(210, t);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g).connect(this.musicGain!);
    o.start(t);
    o.stop(t + 0.12);
  }

  private hat(t: number, peak: number, open: boolean) {
    this.noiseHit(t, 'highpass', 7500, 0.7, peak, open ? 0.18 : 0.035);
  }

  private bass(t: number, f: number, len: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o2.type = 'triangle';
    o.frequency.value = f;
    o2.frequency.value = f * 2;
    const g2 = ctx.createGain();
    g2.gain.value = 0.12;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55, t + 0.015);
    g.gain.setTargetAtTime(0.0001, t + len * 0.7, len * 0.15);
    o.connect(g);
    o2.connect(g2).connect(g);
    g.connect(this.musicGain!);
    o.start(t);
    o2.start(t);
    o.stop(t + len + 0.3);
    o2.stop(t + len + 0.3);
  }

  /** Soft electric-piano-ish chord: detuned triangles through a lowpass. */
  private keys(t: number, chord: number[], len: number) {
    const ctx = this.ctx!;
    for (const [i, f] of chord.entries()) {
      for (const det of [-4, 4]) {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.value = f;
        o.detune.value = det + (Math.random() - 0.5) * 6;
        const start = t + i * 0.012; // slight strum
        g.gain.setValueAtTime(0.0001, start);
        g.gain.exponentialRampToValueAtTime(0.05, start + 0.03);
        g.gain.setTargetAtTime(0.022, start + 0.05, 0.4);
        g.gain.setTargetAtTime(0.0001, start + len * 0.85, len * 0.08);
        o.connect(g).connect(this.keysFilter!);
        o.start(start);
        o.stop(start + len + 0.4);
      }
    }
  }

  private pluck(t: number, f: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.07, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    o.connect(g).connect(this.keysFilter!);
    o.start(t);
    o.stop(t + 0.55);
  }

  /** Vinyl dust. */
  private crackle(t: number) {
    this.noiseHit(t, 'highpass', 3000, 0.5, 0.02 + Math.random() * 0.03, 0.004);
  }

  private noiseHit(t: number, type: BiquadFilterType, freq: number, q: number, peak: number, decay: number, out?: AudioNode) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay + 0.002);
    src.connect(f).connect(g).connect(out ?? this.musicGain!);
    src.start(t, Math.random() * 1.5);
    src.stop(t + decay + 0.05);
  }

  // ------------------------------------------------------------ ambience

  /** Switch the background sounds to another map. */
  setPlace(map: MapId) {
    this.place = PLACES[map];
    this.tuneBed(0.4);
  }

  /** The steady sound that never stops: city hum, surf, wind or a murmuring crowd. */
  private startBed() {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const lfo = ctx.createOscillator();
    const swell = ctx.createGain();
    swell.gain.value = 0;
    lfo.connect(swell).connect(gain.gain);
    src.connect(filter).connect(gain).connect(this.ambGain!);
    src.start();
    lfo.start();
    this.bed = { filter, gain, swell, lfo };
    this.tuneBed(0.1);
  }

  private tuneBed(time: number) {
    if (!this.bed || !this.ctx) return;
    const { filter, gain, swell, lfo } = this.bed;
    const p = this.place;
    const now = this.ctx.currentTime;
    filter.type = p.filter;
    filter.frequency.setTargetAtTime(p.freq, now, time);
    gain.gain.setTargetAtTime(p.level, now, time);
    swell.gain.setTargetAtTime(p.swell, now, time);
    lfo.frequency.setTargetAtTime(p.rate, now, time);
  }

  private ambience(now: number) {
    const ctx = this.ctx!;
    if (this.place.cars && now > this.nextCar) {
      // A car passing a block away: a filtered whoosh that swells and fades.
      this.nextCar = now + 7 + Math.random() * 12;
      const t = now + 0.05;
      const dur = 2.2 + Math.random() * 1.5;
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      const f = ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.Q.value = 0.9;
      f.frequency.setValueAtTime(260, t);
      f.frequency.linearRampToValueAtTime(520, t + dur * 0.5);
      f.frequency.linearRampToValueAtTime(220, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.09 * this.place.cars, t + dur * 0.5);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(f).connect(g).connect(this.ambGain!);
      src.start(t, Math.random());
      src.stop(t + dur + 0.1);
    }
    if (this.place.birds === 'gulls' && now > this.nextBird) {
      // A gull: a few falling cries.
      this.nextBird = now + 8 + Math.random() * 14;
      const n = 2 + ((Math.random() * 3) | 0);
      for (let i = 0; i < n; i++) {
        const t = now + 0.05 + i * 0.34;
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'triangle';
        o.frequency.setValueAtTime(1150, t);
        o.frequency.linearRampToValueAtTime(1500, t + 0.06);
        o.frequency.exponentialRampToValueAtTime(820, t + 0.26);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.02, t + 0.05);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        o.connect(g).connect(this.ambGain!);
        o.start(t);
        o.stop(t + 0.3);
      }
    }
    if (this.place.birds === 'birds' && now > this.nextBird) {
      // Two or three quick chirps.
      this.nextBird = now + 9 + Math.random() * 16;
      const n = 2 + ((Math.random() * 2) | 0);
      const base = 2600 + Math.random() * 1400;
      for (let i = 0; i < n; i++) {
        const t = now + 0.05 + i * (0.11 + Math.random() * 0.05);
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = 'sine';
        o.frequency.setValueAtTime(base, t);
        o.frequency.exponentialRampToValueAtTime(base * 1.35, t + 0.06);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.025, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.08);
        o.connect(g).connect(this.ambGain!);
        o.start(t);
        o.stop(t + 0.1);
      }
    }
  }
}
