import * as THREE from 'three';
import { Guide } from './guide';

export interface Stats {
  made: number;
  attempts: number;
  points: number;
  streak: number;
  best: number;
}

const $ = (id: string) => document.getElementById(id)!;

/** DOM overlay: stats, scoreboard, shot meter, popups, banners and hints. */
export class Hud {
  readonly guide = new Guide();
  private made = $('st-made');
  private pct = $('st-pct');
  private pts = $('st-pts');
  private streak = $('st-streak');
  private best = $('st-best');
  private delay = $('st-delay');
  private zone = $('zone');
  private fire = $('fire');
  private clear = $('clear');
  private defense = $('defense');
  private scoreYou = $('sc-you');
  private scoreCpu = $('sc-cpu');
  private clock = $('sc-clock');
  private teamYou = $('team-you');
  private teamCpu = $('team-cpu');
  private bannerEl = $('banner');
  private meter = $('meter');
  private meterFill = this.meter.querySelector<HTMLElement>('.meter-fill')!;
  private meterGreen = this.meter.querySelector<HTMLElement>('.meter-green')!;
  private meterMark = this.meter.querySelector<HTMLElement>('.meter-mark')!;
  private energy = $('energy');
  private energyFill = $('energy-fill');
  private popups = $('popups');
  private hint = $('hint');
  private shootBtn = $('btn-shoot');
  private shootLabel = 'SHOOT';
  private tell = $('shot-tell');
  private meterHideTimer = 0;
  private bannerTimer = 0;
  private last = { you: -1, cpu: -1, clock: '', poss: -2 };
  private v = new THREE.Vector3();
  private camera: THREE.Camera;
  private canvas: HTMLCanvasElement;

  constructor(camera: THREE.Camera, canvas: HTMLCanvasElement) {
    this.camera = camera;
    this.canvas = canvas;
  }

  setNames(you: string, rival: string) {
    this.teamYou.querySelector('.name')!.textContent = you;
    this.teamCpu.querySelector('.name')!.textContent = rival;
  }

  setMode(mode: 'practice' | 'versus' | 'online') {
    // The online warm-up keeps the shoot-around panel, with a few changes.
    document.body.classList.toggle('mode-versus', mode === 'versus');
    document.body.classList.toggle('mode-practice', mode !== 'versus');
    document.body.classList.toggle('mode-online', mode === 'online');
    $('st-title').textContent = mode === 'online' ? 'WARM-UP' : 'SHOOT-AROUND';
    this.setClear(false);
    this.setShotTell(null);
    this.setDefense(false);
    this.last = { you: -1, cpu: -1, clock: '', poss: -2 };
  }

  setStats(s: Stats) {
    this.made.textContent = `${s.made}/${s.attempts}`;
    this.pct.textContent = s.attempts ? `${Math.round((s.made / s.attempts) * 100)}%` : '--';
    this.pts.textContent = String(s.points);
    this.streak.textContent = String(s.streak);
    this.best.textContent = String(s.best);
  }

  /** possession: 0 you, 1 cpu, null nobody. clock: seconds, or null to hide. */
  setScore(score: [number, number], possession: 0 | 1 | null, clock: number | null) {
    if (score[0] !== this.last.you) {
      this.scoreYou.textContent = String(score[0]);
      if (this.last.you >= 0) this.bump(this.scoreYou);
      this.last.you = score[0];
    }
    if (score[1] !== this.last.cpu) {
      this.scoreCpu.textContent = String(score[1]);
      if (this.last.cpu >= 0) this.bump(this.scoreCpu);
      this.last.cpu = score[1];
    }
    const poss = possession ?? -1;
    if (poss !== this.last.poss) {
      this.teamYou.classList.toggle('has-ball', possession === 0);
      this.teamCpu.classList.toggle('has-ball', possession === 1);
      this.last.poss = poss;
    }
    const text = clock === null ? '' : String(Math.ceil(clock));
    if (text !== this.last.clock) {
      this.clock.textContent = text;
      this.clock.classList.toggle('urgent', clock !== null && clock <= 3);
      this.clock.classList.toggle('hidden', clock === null);
      this.last.clock = text;
    }
  }

  private bump(el: HTMLElement) {
    el.classList.remove('bump');
    void el.offsetWidth; // restart the animation
    el.classList.add('bump');
  }

  /**
   * points: what a shot is worth from here, or null when you don't have the ball.
   * finish: what shoot would do at the rim right now (also shown on the touch button).
   */
  setZone(points: 1 | 2 | null, finish: 'dunk' | 'layup' | null = null) {
    this.zone.hidden = points === null;
    const label = finish === 'dunk' ? 'DUNK' : finish === 'layup' ? 'LAYUP' : 'SHOOT';
    if (label !== this.shootLabel) {
      this.shootLabel = label;
      if (this.defense.hidden) this.shootBtn.textContent = label;
      this.shootBtn.classList.toggle('finish', finish !== null);
    }
    if (points === null) return;
    const text = finish ? `${label}!` : points === 2 ? '2 PT RANGE' : '1 PT';
    if (this.zone.textContent !== text) this.zone.textContent = text;
    this.zone.classList.toggle('two', points === 2);
    this.zone.classList.toggle('finish', finish !== null);
  }

  setFire(on: boolean) {
    this.fire.hidden = !on;
    document.body.classList.toggle('on-fire', on);
  }

  setClear(on: boolean) {
    if (this.clear.hidden === !on) return;
    this.clear.hidden = !on;
  }

  setDefense(on: boolean) {
    if (this.defense.hidden === !on) return;
    this.defense.hidden = !on;
    this.shootBtn.classList.toggle('defense', on);
    this.shootBtn.textContent = on ? 'STEAL' : this.shootLabel;
  }

  /** "!" over the CPU while it goes up for a shot, and the button says BLOCK. */
  setShotTell(world: THREE.Vector3 | null) {
    if (world) {
      const s = this.toScreen(world);
      this.tell.style.left = `${Math.round(s.x)}px`;
      this.tell.style.top = `${Math.round(s.y)}px`;
    }
    if (this.tell.hidden === !world) return;
    this.tell.hidden = !world;
    this.shootBtn.classList.toggle('block', !!world);
    if (!this.defense.hidden) this.shootBtn.textContent = world ? 'BLOCK' : 'STEAL';
  }

  /** Online: how long a message takes to reach the other player. */
  setDelay(seconds: number) {
    const text = seconds ? `${Math.round(seconds * 1000)} MS` : '--';
    if (this.delay.textContent !== text) this.delay.textContent = text;
  }

  setHint(text: string) {
    this.hint.textContent = text;
    this.hint.classList.toggle('show', text.length > 0);
  }

  /** A hint about the controls: not needed while the on-screen guide shows them. */
  setControlHint(text: string) {
    this.setHint(this.guide.on ? '' : text);
  }

  /** Take the hint down, unless it has changed since. */
  clearHint(text: string) {
    if (this.hint.textContent === text) this.hint.classList.remove('show');
  }

  /** Energy bar at your feet (level 0..1, or null to hide it). */
  setEnergy(level: number | null, tired: boolean, feet: THREE.Vector3) {
    this.energy.hidden = level === null;
    if (level === null) return;
    this.energyFill.style.transform = `scaleX(${level.toFixed(3)})`;
    this.energy.classList.toggle('tired', tired);
    const s = this.toScreen(feet);
    this.energy.style.transform = `translate(${Math.round(s.x - 32)}px, ${Math.round(s.y + 14)}px)`;
  }

  /** Big centered text, e.g. "YOUR BALL", "GO!", "YOU WIN!". */
  banner(text: string, cls = '', sub = '') {
    clearTimeout(this.bannerTimer);
    this.bannerEl.className = '';
    void this.bannerEl.offsetWidth;
    this.bannerEl.className = `show ${cls}`;
    this.bannerEl.innerHTML = '';
    const main = document.createElement('div');
    main.className = 'banner-main';
    main.textContent = text;
    this.bannerEl.appendChild(main);
    if (sub) {
      const s = document.createElement('div');
      s.className = 'banner-sub';
      s.textContent = sub;
      this.bannerEl.appendChild(s);
    }
    const hold = cls === 'win' || cls === 'cpu' ? 2400 : cls === 'go' ? 700 : 1300;
    this.bannerTimer = window.setTimeout(() => this.bannerEl.classList.remove('show'), hold);
  }

  /** World position to CSS pixels. */
  toScreen(p: THREE.Vector3): { x: number; y: number } {
    this.v.copy(p).project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((this.v.x + 1) / 2) * r.width + r.left,
      y: ((1 - this.v.y) / 2) * r.height + r.top,
    };
  }

  showMeter(greenCenter: number, greenWidth: number, contested = false) {
    clearTimeout(this.meterHideTimer);
    this.meter.hidden = false;
    this.meter.className = 'meter';
    this.setGreen(greenCenter, greenWidth, contested);
    this.meterMark.style.display = 'none';
    this.setMeter(0);
  }

  /** The green window can shrink while a defender closes out. */
  setGreen(center: number, width: number, contested: boolean) {
    this.meterGreen.style.bottom = `${(center - width / 2) * 100}%`;
    this.meterGreen.style.height = `${width * 100}%`;
    this.meter.classList.toggle('contested', contested);
  }

  setMeter(m: number) {
    this.meterFill.style.height = `${Math.min(1, m) * 100}%`;
  }

  /** Freeze the meter with a mark where it was released, then fade it out. */
  releaseMeter(m: number, perfect: boolean) {
    this.meterMark.style.display = 'block';
    this.meterMark.style.bottom = `${Math.min(1, m) * 100}%`;
    this.meter.classList.add(perfect ? 'perfect' : 'released');
    this.meterHideTimer = window.setTimeout(() => (this.meter.hidden = true), 650);
  }

  hideMeter() {
    clearTimeout(this.meterHideTimer);
    this.meter.hidden = true;
  }

  placeMeter(worldHead: THREE.Vector3) {
    if (this.meter.hidden) return;
    const s = this.toScreen(worldHead);
    this.meter.style.transform = `translate(${Math.round(s.x + 34)}px, ${Math.round(s.y - 40)}px)`;
  }

  popup(text: string, world: THREE.Vector3, cls = '', offsetY = 0) {
    const s = this.toScreen(world);
    const el = document.createElement('div');
    el.className = `popup ${cls}`;
    el.textContent = text;
    el.style.top = `${Math.round(s.y + offsetY)}px`;
    el.addEventListener('animationend', () => el.remove());
    this.popups.appendChild(el);
    // Keep the whole text on screen, even a long name near the sideline.
    const half = el.offsetWidth / 2 + 8;
    const w = window.innerWidth;
    el.style.left = `${Math.round(half * 2 > w ? w / 2 : Math.min(w - half, Math.max(half, s.x)))}px`;
  }

  clearPopups() {
    this.popups.innerHTML = '';
    clearTimeout(this.bannerTimer);
    this.bannerEl.className = '';
  }
}
