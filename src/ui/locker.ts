import * as THREE from 'three';
import { clamp, damp } from '../config';
import {
  BEARDS,
  CLOTH_COLORS,
  EYEWEAR,
  HAIR_COLORS,
  HAIR_STYLES,
  HEADWEAR,
  LOOK_HOME,
  SKIN_COLORS,
  SLEEVES,
  randomLook,
  type PlayerLook,
  type Swatch,
} from '../player/look';
import { NAME_MAX, cleanName, randomNames, type Names } from '../player/names';
import { Player } from '../player/player';

type ColorKey = 'skin' | 'hair' | 'jersey' | 'trim' | 'shorts' | 'gear' | 'shoes';
type StyleKey = 'hairStyle' | 'beard' | 'headwear' | 'eyewear' | 'sleeves';

type Row =
  | { label: string; key: ColorKey; colors: Swatch[] }
  | { label: string; key: StyleKey; styles: readonly string[] }
  | { label: string; key: 'number' }
  | { label: string; key: 'name'; who: keyof Names; hint: string };

const TABS: { name: string; close: number; rows: Row[] }[] = [
  {
    name: 'FACE',
    close: 1,
    rows: [
      { label: 'SKIN', key: 'skin', colors: SKIN_COLORS },
      { label: 'HAIR', key: 'hairStyle', styles: HAIR_STYLES },
      { label: 'COLOR', key: 'hair', colors: HAIR_COLORS },
      { label: 'BEARD', key: 'beard', styles: BEARDS },
    ],
  },
  {
    name: 'UNIFORM',
    close: 0,
    rows: [
      { label: 'JERSEY', key: 'jersey', colors: CLOTH_COLORS },
      { label: 'TRIM', key: 'trim', colors: CLOTH_COLORS },
      { label: 'NUMBER', key: 'number' },
      { label: 'SHORTS', key: 'shorts', colors: CLOTH_COLORS },
    ],
  },
  {
    name: 'GEAR',
    close: 0,
    rows: [
      { label: 'HEAD', key: 'headwear', styles: HEADWEAR },
      { label: 'EYES', key: 'eyewear', styles: EYEWEAR },
      { label: 'SLEEVES', key: 'sleeves', styles: SLEEVES },
      { label: 'COLOR', key: 'gear', colors: CLOTH_COLORS },
      { label: 'SHOES', key: 'shoes', colors: CLOTH_COLORS },
    ],
  },
  {
    name: 'NAMES',
    close: 0.55,
    rows: [
      { label: 'YOU', key: 'name', who: 'you', hint: 'YOUR NAME' },
      { label: 'RIVAL', key: 'name', who: 'rival', hint: 'AUTOMATIC' },
    ],
  },
];

const NAMES_TAB = 3;
const FRONT = 0.45;
const BACK = Math.PI + 0.4;

const LABELS: Record<string, string> = {
  hightop: 'HIGH TOP',
  stache: 'MUSTACHE',
  full: 'FULL BEARD',
  band: 'HEADBAND',
  backcap: 'BACKWARDS CAP',
};
const nameOf = (id: string) => LABELS[id] ?? id.toUpperCase();

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  if (e instanceof HTMLButtonElement) e.type = 'button';
  return e;
}

/** The MY PLAYER screen: the option rows, and a small scene with your player to spin around. */
export class Locker {
  private tab = 0;
  private stage = document.getElementById('look-stage')!;
  private tabsEl = document.getElementById('look-tabs')!;
  private rowsEl = document.getElementById('look-rows')!;

  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  private model: Player;
  private turntable = new THREE.Group();
  private still = { x: 0, y: 0 };
  private yaw = FRONT;
  private yawGoal = FRONT;
  /** 0 = whole body, 1 = head and shoulders. */
  private zoom = 0;
  private size = new THREE.Vector2();

  constructor(
    private look: PlayerLook,
    private names: Names,
    private changed: (look: PlayerLook) => void,
    private renamed: (names: Names) => void,
    private tap: () => void,
  ) {
    this.model = new Player(look);
    this.model.wear(look, names.you);
    this.buildScene();
    this.bindDrag();

    TABS.forEach((t, i) => {
      const b = el('button', 'look-tab', t.name);
      b.setAttribute('role', 'tab');
      b.addEventListener('click', () => {
        this.tap();
        this.setTab(i);
      });
      this.tabsEl.append(b);
    });
    document.getElementById('look-random')!.addEventListener('click', () => {
      if (this.tab === NAMES_TAB) this.rename(randomNames());
      else this.set(randomLook());
    });
    document.getElementById('look-reset')!.addEventListener('click', () => {
      if (this.tab === NAMES_TAB) this.rename({ you: '', rival: '' });
      else this.set({ ...LOOK_HOME });
    });
    this.setTab(0);
  }

  // ------------------------------------------------------------ options

  private set(part: Partial<PlayerLook>, sound = true) {
    this.look = { ...this.look, ...part };
    this.model.wear(this.look, this.names.you);
    if (sound) this.tap();
    this.sync();
    this.changed(this.look);
  }

  private rename(part: Partial<Names>, sound = true) {
    this.names = { ...this.names, ...part };
    this.model.wear(this.look, this.names.you);
    if (sound) {
      this.tap();
      this.sync();
    }
    this.renamed(this.names);
  }

  private setTab(i: number) {
    // Names are on the back of the jersey, so turn around for that tab.
    if ((i === NAMES_TAB) !== (this.tab === NAMES_TAB)) this.yawGoal = i === NAMES_TAB ? BACK : FRONT;
    this.tab = i;
    [...this.tabsEl.children].forEach((b, k) => {
      b.classList.toggle('active', k === i);
      b.setAttribute('aria-selected', String(k === i));
    });
    this.rowsEl.replaceChildren(...TABS[i].rows.map((r) => this.buildRow(r)));
    this.sync();
  }

  private buildRow(row: Row): HTMLElement {
    const line = el('div', 'look-row');
    line.dataset.key = row.key;
    line.append(el('span', '', row.label));
    if (row.key === 'name') {
      line.append(this.nameBox(row.who, row.label, row.hint));
      return line;
    }
    if ('colors' in row) {
      const box = el('div', 'swatches');
      for (const [color, name] of row.colors) {
        const b = el('button', 'swatch');
        b.style.setProperty('--c', `#${color.toString(16).padStart(6, '0')}`);
        b.dataset.color = String(color);
        b.title = name;
        b.setAttribute('aria-label', `${row.label} ${name}`);
        b.addEventListener('click', () => this.set({ [row.key]: color }));
        box.append(b);
      }
      line.append(box);
    } else if ('styles' in row) {
      const step = (d: number) => {
        const i = row.styles.indexOf(this.look[row.key]);
        this.set({ [row.key]: row.styles[(i + d + row.styles.length) % row.styles.length] } as Partial<PlayerLook>);
      };
      const box = el('div', 'stepper');
      const prev = el('button', 'step', '◀');
      prev.setAttribute('aria-label', `Previous ${row.label}`);
      prev.addEventListener('click', () => step(-1));
      const next = el('button', 'step', '▶');
      next.setAttribute('aria-label', `Next ${row.label}`);
      next.addEventListener('click', () => step(1));
      const value = el('b');
      value.setAttribute('aria-live', 'polite');
      box.append(prev, value, next);
      line.append(box);
    } else {
      const box = el('div', 'stepper');
      const slider = el('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = '99';
      slider.setAttribute('aria-label', 'Jersey number');
      slider.addEventListener('input', () => this.set({ number: slider.value }, false));
      slider.addEventListener('change', () => this.tap());
      box.append(slider, el('b', 'num'));
      line.append(box);
    }
    return line;
  }

  private nameBox(who: keyof Names, label: string, hint: string): HTMLInputElement {
    const box = el('input', 'name-box');
    box.type = 'text';
    box.dataset.who = who;
    box.maxLength = NAME_MAX;
    box.placeholder = hint;
    box.autocomplete = 'off';
    box.spellcheck = false;
    box.enterKeyHint = 'done';
    box.setAttribute('aria-label', `${label} name`);
    box.addEventListener('input', () => this.rename({ [who]: cleanName(box.value) }, false));
    // Tidy the text when they're finished, not under the cursor.
    box.addEventListener('change', () => (box.value = this.names[who]));
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') box.blur();
    });
    return box;
  }

  private sync() {
    for (const box of this.rowsEl.querySelectorAll<HTMLInputElement>('.name-box')) box.value = this.names[box.dataset.who as keyof Names];
    for (const line of this.rowsEl.querySelectorAll<HTMLElement>('.look-row:not([data-key="name"])')) {
      const value = this.look[line.dataset.key as keyof PlayerLook];
      for (const b of line.querySelectorAll<HTMLElement>('.swatch')) {
        const on = b.dataset.color === String(value);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const text = line.querySelector('b');
      if (text) text.textContent = nameOf(String(value));
      const slider = line.querySelector('input');
      if (slider) slider.value = String(value);
    }
  }

  // ------------------------------------------------------------ preview

  private buildScene() {
    const { scene, model, turntable } = this;
    scene.background = new THREE.Color(0x211c3d);
    scene.add(new THREE.HemisphereLight(0xbfc8ff, 0x4a2a30, 1.5));
    const key = new THREE.DirectionalLight(0xffe2b8, 2.6);
    key.position.set(2.5, 4.5, 4);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.camera.left = key.shadow.camera.bottom = -2.5;
    key.shadow.camera.right = key.shadow.camera.top = 2.5;
    key.shadow.bias = -0.002;
    const rim = new THREE.DirectionalLight(0xff5f9e, 1.8);
    rim.position.set(-3, 3, -3);
    scene.add(key, rim);

    const disc = (r: number, h: number, y: number, color: number) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 32), new THREE.MeshLambertMaterial({ color }));
      m.position.y = y;
      m.receiveShadow = true;
      scene.add(m);
    };
    disc(1.05, 0.1, -0.05, 0xb3261c);
    disc(1.15, 0.1, -0.09, 0xf4efe4);
    disc(6, 0.1, -0.16, 0x3a3268);

    model.bounded = false;
    model.hasBall = false;
    turntable.add(model.root);
    scene.add(turntable);
  }

  private bindDrag() {
    let id = -1;
    let x = 0;
    this.stage.addEventListener('pointerdown', (e) => {
      id = e.pointerId;
      x = e.clientX;
      this.stage.setPointerCapture(id);
    });
    this.stage.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      this.yawGoal += (e.clientX - x) * 0.012;
      x = e.clientX;
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId === id) id = -1;
    };
    this.stage.addEventListener('pointerup', end);
    this.stage.addEventListener('pointercancel', end);
  }

  /** Draw the preview (instead of the game) while this screen is open. */
  render(dt: number, renderer: THREE.WebGLRenderer) {
    const { model, camera, size } = this;
    model.pos.set(0, 0, 0);
    model.vel.set(0, 0, 0);
    model.update(dt, this.still);
    model.root.position.set(0, 0, 0);
    model.root.rotation.y = 0;
    this.yaw += (this.yawGoal - this.yaw) * damp(12, dt);
    this.turntable.rotation.y = this.yaw;
    this.zoom += (TABS[this.tab].close - this.zoom) * damp(6, dt);

    // Fit the player into the free part of the screen next to the options.
    renderer.getSize(size);
    const r = this.stage.getBoundingClientRect();
    const w = Math.max(60, r.width);
    const h = Math.max(60, r.height);
    const z = this.zoom;
    const tall = 2.75 + (1.35 - 2.75) * z;
    const across = 1.7 + (1.1 - 1.7) * z;
    const perPixel = Math.max(tall / h, across / w);
    const midY = 1.12 + (1.8 - 1.12) * z;
    camera.aspect = size.x / size.y;
    const dist = (perPixel * size.y) / 2 / Math.tan((camera.fov * Math.PI) / 360);
    camera.position.set(0, midY + clamp(dist * 0.1, 0, 0.9), dist);
    camera.lookAt(0, midY, 0);
    camera.setViewOffset(size.x, size.y, size.x / 2 - (r.left + w / 2), size.y / 2 - (r.top + h / 2), size.x, size.y);
    renderer.render(this.scene, camera);
  }
}
