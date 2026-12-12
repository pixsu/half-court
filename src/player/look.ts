import { BoxGeometry, type BufferGeometry } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const HAIR_STYLES = ['short', 'buzz', 'bald', 'hightop', 'afro', 'mohawk', 'dreads', 'braids', 'bun', 'ponytail'] as const;
export const BEARDS = ['none', 'stache', 'goatee', 'full'] as const;
export const HEADWEAR = ['none', 'band', 'cap', 'backcap', 'beanie'] as const;
export const EYEWEAR = ['none', 'shades', 'goggles'] as const;
export const SLEEVES = ['none', 'left', 'right', 'both'] as const;

export type HairStyle = (typeof HAIR_STYLES)[number];
export type Beard = (typeof BEARDS)[number];
export type Headwear = (typeof HEADWEAR)[number];
export type Eyewear = (typeof EYEWEAR)[number];
export type Sleeves = (typeof SLEEVES)[number];

/** Everything that makes a player look like themselves. */
export interface PlayerLook {
  skin: number;
  hairStyle: HairStyle;
  hair: number;
  beard: Beard;
  jersey: number;
  trim: number;
  number: string;
  shorts: number;
  headwear: Headwear;
  eyewear: Eyewear;
  sleeves: Sleeves;
  /** Headwear and sleeves. */
  gear: number;
  shoes: number;
}

export const LOOK_HOME: PlayerLook = {
  skin: 0xc68a5a,
  hairStyle: 'short',
  hair: 0x1a1414,
  beard: 'none',
  jersey: 0xe24b3b,
  trim: 0x1e2335,
  number: '7',
  shorts: 0x1e2335,
  headwear: 'band',
  eyewear: 'none',
  sleeves: 'none',
  gear: 0xf4f4f4,
  shoes: 0xf4f4f4,
};

export const LOOK_AWAY: PlayerLook = {
  ...LOOK_HOME,
  skin: 0x8a5a3a,
  hair: 0x2a1c14,
  jersey: 0x2f74d8,
  trim: 0xf2f2f2,
  number: '3',
  shorts: 0xf2f2f2,
  gear: 0xffd23f,
};

// ---------------------------------------------------------------- choices

export type Swatch = [color: number, name: string];

export const SKIN_COLORS: Swatch[] = [
  [0xf6d7b8, 'Porcelain'], [0xeab98c, 'Light'], [0xd9a070, 'Tan'], [0xc68a5a, 'Honey'],
  [0xa66e44, 'Bronze'], [0x8a5a3a, 'Brown'], [0x653f28, 'Deep'], [0x432a1c, 'Dark'],
];
export const HAIR_COLORS: Swatch[] = [
  [0x1a1414, 'Black'], [0x3a2414, 'Dark brown'], [0x6a4422, 'Brown'], [0xd8b060, 'Blond'],
  [0xb5482a, 'Red'], [0xb9bcc6, 'Silver'], [0x3f8cff, 'Blue'], [0xff5f9e, 'Pink'],
];
export const CLOTH_COLORS: Swatch[] = [
  [0xe24b3b, 'Red'], [0xf2852b, 'Orange'], [0xffd23f, 'Yellow'], [0x2fa866, 'Green'],
  [0x2f74d8, 'Blue'], [0x8a5cf2, 'Purple'], [0x1e2335, 'Navy'], [0xf4f4f4, 'White'],
];

// ---------------------------------------------------------------- save / load

const KEY = 'hc-look';
const has = <T>(list: readonly T[], v: unknown): v is T => list.includes(v as T);
const hasColor = (list: Swatch[], v: unknown) => list.some(([c]) => c === v);

/** Keep only values that are real choices, so an old or broken save can't break the game. */
export function cleanLook(raw: Partial<PlayerLook> | null): PlayerLook {
  const d = LOOK_HOME;
  const r: Partial<PlayerLook> = raw && typeof raw === 'object' ? raw : {};
  const color = (k: 'skin' | 'hair' | 'jersey' | 'trim' | 'shorts' | 'gear' | 'shoes', list: Swatch[]) =>
    hasColor(list, r[k]) ? (r[k] as number) : d[k];
  return {
    skin: color('skin', SKIN_COLORS),
    hair: color('hair', HAIR_COLORS),
    jersey: color('jersey', CLOTH_COLORS),
    trim: color('trim', CLOTH_COLORS),
    shorts: color('shorts', CLOTH_COLORS),
    gear: color('gear', CLOTH_COLORS),
    shoes: color('shoes', CLOTH_COLORS),
    hairStyle: has(HAIR_STYLES, r.hairStyle) ? r.hairStyle : d.hairStyle,
    beard: has(BEARDS, r.beard) ? r.beard : d.beard,
    headwear: has(HEADWEAR, r.headwear) ? r.headwear : d.headwear,
    eyewear: has(EYEWEAR, r.eyewear) ? r.eyewear : d.eyewear,
    sleeves: has(SLEEVES, r.sleeves) ? r.sleeves : d.sleeves,
    number: /^\d{1,2}$/.test(String(r.number)) ? String(Number(r.number)) : d.number,
  };
}

export function loadLook(): PlayerLook {
  try {
    return cleanLook(JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PlayerLook> | null);
  } catch {
    return { ...LOOK_HOME };
  }
}

export function saveLook(look: PlayerLook) {
  try {
    localStorage.setItem(KEY, JSON.stringify(look));
  } catch {
    /* storage full or blocked: the look just lasts until you leave */
  }
}

const pick = <T>(a: readonly T[]) => a[(Math.random() * a.length) | 0];

export function randomLook(): PlayerLook {
  const jersey = pick(CLOTH_COLORS)[0];
  const others = CLOTH_COLORS.filter(([c]) => c !== jersey);
  return {
    skin: pick(SKIN_COLORS)[0],
    hairStyle: pick(HAIR_STYLES),
    hair: pick(HAIR_COLORS)[0],
    beard: Math.random() < 0.5 ? 'none' : pick(BEARDS),
    jersey,
    trim: pick(others)[0],
    number: String((Math.random() * 100) | 0),
    shorts: Math.random() < 0.4 ? jersey : pick(others)[0],
    headwear: pick(HEADWEAR),
    eyewear: Math.random() < 0.6 ? 'none' : pick(EYEWEAR),
    sleeves: Math.random() < 0.5 ? 'none' : pick(SLEEVES),
    gear: pick(CLOTH_COLORS)[0],
    shoes: pick(CLOTH_COLORS)[0],
  };
}

// ---------------------------------------------------------------- colors

const rgb = (c: number) => [(c >> 16) & 255, (c >> 8) & 255, c & 255] as const;

/** 0 (black) .. 1 (white) */
export function brightness(c: number): number {
  const [r, g, b] = rgb(c);
  return (0.3 * r + 0.59 * g + 0.11 * b) / 255;
}

function colorGap(a: number, b: number): number {
  const [r1, g1, b1] = rgb(a);
  const [r2, g2, b2] = rgb(b);
  return Math.hypot(r1 - r2, g1 - g2, b1 - b2);
}

/** The CPU wears blue unless that's too close to your jersey. */
export function cpuLook(you: PlayerLook): PlayerLook {
  if (colorGap(you.jersey, LOOK_AWAY.jersey) > 125) return LOOK_AWAY;
  return { ...LOOK_AWAY, jersey: 0xe24b3b, trim: 0x1e2335, shorts: 0x1e2335 };
}

/** A friend keeps their own look, with the CPU's uniform if your jerseys are too alike. */
export function friendLook(you: PlayerLook, friend: PlayerLook): PlayerLook {
  if (colorGap(you.jersey, friend.jersey) > 90) return friend;
  const { jersey, trim, shorts } = cpuLook(you);
  return { ...friend, jersey, trim, shorts };
}

/** A jersey color light enough to read as text on the dark HUD. */
export function hudColor(c: number): string {
  let [r, g, b] = rgb(c) as unknown as number[];
  for (let i = 0; i < 12 && 0.3 * r + 0.59 * g + 0.11 * b < 150; i++) {
    r += (255 - r) * 0.12;
    g += (255 - g) * 0.12;
    b += (255 - b) * 0.12;
  }
  return `rgb(${r | 0}, ${g | 0}, ${b | 0})`;
}

// ---------------------------------------------------------------- shapes

/** [width, height, depth, x, y, z] around the neck; the head spans y 0.07..0.37 and faces +z. */
type Box = [number, number, number, number, number, number];

function build(boxes: Box[]): BufferGeometry | null {
  if (!boxes.length) return null;
  const geos = boxes.map(([w, h, d, x, y, z]) => new BoxGeometry(w, h, d).translate(x, y, z));
  const merged = mergeGeometries(geos);
  for (const g of geos) g.dispose();
  return merged;
}

const CAP_OF_HAIR: Box[] = [
  [0.32, 0.1, 0.32, 0, 0.39, 0],
  [0.32, 0.2, 0.06, 0, 0.28, -0.14],
];
const FADE: Box[] = [[0.308, 0.12, 0.25, 0, 0.32, -0.03]];

function strands(len: number): Box[] {
  const out: Box[] = [];
  for (const x of [-0.13, -0.065, 0, 0.065, 0.13]) out.push([0.05, len, 0.05, x, 0.34 - len / 2, -0.175]);
  for (const s of [-1, 1]) for (const z of [-0.1, -0.02]) out.push([0.05, len * 0.85, 0.05, s * 0.175, 0.34 - len * 0.425, z]);
  return out;
}

const HAIR: Record<HairStyle, Box[]> = {
  bald: [],
  buzz: [[0.308, 0.05, 0.308, 0, 0.362, 0], [0.308, 0.12, 0.2, 0, 0.3, -0.055]],
  short: CAP_OF_HAIR,
  hightop: [...FADE, [0.31, 0.26, 0.31, 0, 0.49, 0]],
  afro: [
    [0.46, 0.26, 0.36, 0, 0.42, -0.06],
    [0.36, 0.38, 0.34, 0, 0.44, -0.06],
    [0.4, 0.3, 0.2, 0, 0.36, -0.16],
  ],
  mohawk: [[0.306, 0.06, 0.28, 0, 0.33, -0.015], [0.08, 0.16, 0.34, 0, 0.44, -0.01], [0.08, 0.2, 0.05, 0, 0.32, -0.165]],
  dreads: [[0.33, 0.09, 0.33, 0, 0.39, 0], ...strands(0.34)],
  braids: [
    ...[-0.12, -0.06, 0, 0.06, 0.12].map((x): Box => [0.038, 0.035, 0.31, x, 0.38, 0]),
    ...[-0.12, -0.06, 0, 0.06, 0.12].map((x): Box => [0.038, 0.4, 0.035, x, 0.2, -0.165]),
  ],
  bun: [[0.316, 0.06, 0.316, 0, 0.365, 0], [0.316, 0.16, 0.05, 0, 0.29, -0.14], [0.15, 0.14, 0.14, 0, 0.45, -0.12]],
  ponytail: [...CAP_OF_HAIR, [0.1, 0.08, 0.1, 0, 0.36, -0.2], [0.08, 0.32, 0.08, 0, 0.2, -0.235]],
};

/** What still shows under a cap or beanie. */
const UNDER_HAT: Partial<Record<HairStyle, Box[]>> = {
  bald: [],
  buzz: FADE,
  mohawk: [],
  hightop: FADE,
  afro: [[0.44, 0.15, 0.26, 0, 0.26, -0.07]],
  dreads: strands(0.34),
  ponytail: [[0.31, 0.16, 0.05, 0, 0.26, -0.14], [0.08, 0.3, 0.08, 0, 0.17, -0.2]],
  braids: HAIR.braids.slice(5),
};

export function hairGeometry(style: HairStyle, headwear: Headwear): BufferGeometry | null {
  const hat = headwear === 'cap' || headwear === 'backcap' || headwear === 'beanie';
  if (!hat) return build(HAIR[style]);
  return build(UNDER_HAT[style] ?? [[0.312, 0.2, 0.05, 0, 0.25, -0.135]]);
}

export function beardGeometry(beard: Beard): BufferGeometry | null {
  const boxes: Record<Beard, Box[]> = {
    none: [],
    stache: [[0.14, 0.03, 0.02, 0, 0.165, 0.152]],
    goatee: [[0.13, 0.025, 0.02, 0, 0.165, 0.152], [0.1, 0.07, 0.035, 0, 0.1, 0.15]],
    full: [[0.316, 0.1, 0.26, 0, 0.105, 0.03], [0.316, 0.14, 0.06, 0, 0.18, -0.02], [0.16, 0.03, 0.02, 0, 0.168, 0.152]],
  };
  return build(boxes[beard]);
}

export function headwearGeometry(kind: Headwear): BufferGeometry | null {
  const boxes: Record<Headwear, Box[]> = {
    none: [],
    band: [[0.33, 0.05, 0.33, 0, 0.31, 0]],
    cap: [[0.336, 0.13, 0.336, 0, 0.385, 0], [0.29, 0.025, 0.17, 0, 0.335, 0.24]],
    backcap: [[0.336, 0.13, 0.336, 0, 0.385, 0], [0.29, 0.025, 0.15, 0, 0.335, -0.23]],
    beanie: [[0.338, 0.07, 0.338, 0, 0.335, 0], [0.318, 0.12, 0.318, 0, 0.42, 0], [0.07, 0.05, 0.07, 0, 0.5, 0]],
  };
  return build(boxes[kind]);
}

export function eyewearGeometry(kind: Eyewear): BufferGeometry | null {
  const arms: Box[] = [[0.012, 0.025, 0.2, 0.156, 0.245, 0.06], [0.012, 0.025, 0.2, -0.156, 0.245, 0.06]];
  if (kind === 'none') return null;
  if (kind === 'shades') return build([[0.13, 0.07, 0.025, 0.075, 0.232, 0.165], [0.13, 0.07, 0.025, -0.075, 0.232, 0.165], [0.06, 0.02, 0.02, 0, 0.25, 0.163], ...arms]);
  // Goggles: open frames so the eyes show.
  const frame = (x: number): Box[] => [
    [0.13, 0.018, 0.03, x, 0.275, 0.166],
    [0.13, 0.018, 0.03, x, 0.188, 0.166],
    [0.018, 0.1, 0.03, x - 0.058, 0.232, 0.166],
    [0.018, 0.1, 0.03, x + 0.058, 0.232, 0.166],
  ];
  return build([...frame(0.075), ...frame(-0.075), ...arms]);
}
