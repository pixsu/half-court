import * as THREE from 'three';
import { FENCE } from '../config';
import { Batch } from './batch';
import { bench, cityBuilder, court, fan, fence, ground, palm, pine, snowfall, wall } from './mapParts';
import { CAGE_PAINT, graffitiTexture, gymWallTexture, neonTexture, plankSignTexture, seeded, skyTexture } from './textures';

export const MAP_IDS = ['cage', 'beach', 'rooftop', 'gym', 'winter'] as const;
export type MapId = (typeof MAP_IDS)[number];

const KEY = 'hc-map';

export function loadMap(): MapId {
  const id = localStorage.getItem(KEY) as MapId;
  return MAP_IDS.includes(id) ? id : 'cage';
}

export function saveMap(id: MapId) {
  localStorage.setItem(KEY, id);
}

/** `hype`: 1 right after a big play, fading to 0. */
export type Animate = (dt: number, t: number, hype: number) => void;

/** Maps are scenery only: the court lines, hoop and fence line are the same everywhere. */
export interface MapDef {
  name: string;
  tagline: string;
  /** Picker button: short name, and its sky, court and key colors. */
  short: string;
  chip: [string, string, string];
  /** Hoop pole color. */
  pole: number;
  fog: [color: number, near: number, far: number];
  /** Fill light: sky color, ground color, strength. */
  fill: [number, number, number];
  /** Main light: color, strength, position. */
  sun: [number, number, [number, number, number]];
  sky: () => THREE.Texture;
  /** Adds the scenery; may return a per-frame update for moving parts. */
  build: (g: THREE.Group) => Animate | void;
}

const PI = Math.PI;

// ---------------------------------------------------------------- the cage

function buildCage(g: THREE.Group) {
  ground(g, 0x5d5856);
  court(g, CAGE_PAINT);
  fence(g, '#c3c7cf', 0x8d939c);
  wall(g, 24, 4.5, FENCE.minZ - 1.6, graffitiTexture(), 0x5f392c);

  const city = cityBuilder(g, { walls: ['#4b3f5c', '#5c4a4a', '#3f4c5f', '#6a5148', '#4a5560'], lit: 0.35, roof: 0x2c2a38, seed: 21 });
  const { r } = city;
  for (let x = -34; x < 34; ) {
    const w = 7 + r() * 7;
    city.add(x + w / 2, -14 - r() * 4, w, 8, 0, 10 + r() * 16);
    x += w + 1 + r() * 2;
  }
  for (let z = -6; z < 30; ) {
    const d = 7 + r() * 6;
    city.add(-20 - r() * 3, z + d / 2, 8, d, 0, 8 + r() * 12);
    city.add(20 + r() * 3, z + d / 2, 8, d, 0, 8 + r() * 12);
    z += d + 1 + r() * 2;
  }
  city.done();

  const b = new Batch();
  bench(b, 8.7, 9, 0x9a6a3e, 0x3b3f47);
  b.cyl(0.3, 0.27, 0.9, 0x2f6e4e, -8.8, 0.45, 3, 10);
  b.cyl(0.08, 0.1, 7, 0x3b3f47, -9.1, 3.5, -1.6);
  g.add(b.mesh({ shadow: true }));
  g.add(new Batch().box(0.6, 0.2, 0.35, 0xfff1c4, -8.75, 7, -1.6).mesh({ glow: true }));
}

// ---------------------------------------------------------------- sunset beach

function buildBeach(g: THREE.Group) {
  const r = seeded(51);
  ground(g, 0xe0bb86);
  court(g, { surface: 'sand', paint: '#1f8f94', inside: '#2fb0ac', key: '#f0764a', line: '#fff6e4', wear: 0 });
  fence(g, '#f4efe4', 0xd9c9a8, 3, 0.75);
  wall(g, 20, 1.5, FENCE.minZ - 0.9, plankSignTexture([176, 122, 78], 'HALF COURT', '#fff1cf', '#b8422f'), 0x8f6440);

  const flat = (w: number, d: number, color: number, y: number, z: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshLambertMaterial({ color }));
    m.rotation.x = -PI / 2;
    m.position.set(0, y, z);
    g.add(m);
  };
  flat(200, 3, 0xb08a5e, 0.01, -12); // wet sand
  flat(200, 80, 0x2c86a8, 0.02, -53); // sea

  // Lines of surf that wash in and out
  const surf: THREE.Mesh[] = [];
  for (let i = 0; i < 4; i++) {
    const b = new Batch();
    for (let x = -60; x < 60; x += 4) b.box(4.2, 0.05, 0.35 + r() * 0.35, i ? 0x9fd4dc : 0xf6fbff, x, 0, (r() - 0.5) * 0.6);
    const m = b.mesh();
    m.position.set(0, 0.05, -13.2 - i * 4.5);
    surf.push(m);
    g.add(m);
  }
  // The sun's reflection
  const glint = new Batch();
  for (let i = 0; i < 16; i++) glint.box(1 + r() * 2.5, 0.02, 0.22, 0xffd08a, 9 + (r() - 0.5) * 3, 0.06, -18 - i * 3.2);
  const glintMesh = glint.mesh({ glow: true });
  g.add(glintMesh);

  const b = new Batch();
  const palms = [
    [-11.5, -3.5, 6.2, 1.2],
    [-13.2, 3, 7, -0.8],
    [-11.6, 10, 5.6, 0.9],
    [11.8, -4, 6.8, -1.1],
    [12.6, 5, 6, 0.8],
    [6.4, -6.4, 5.2, 0.9],
  ];
  for (const [x, z, h, lean] of palms) palm(b, x, z, h, lean, r);

  // Lifeguard tower
  const tx = -5.2;
  const tz = -7.6;
  for (const dx of [-0.9, 0.9]) for (const dz of [-0.8, 0.8]) b.box(0.14, 1.9, 0.14, 0xf2ead8, tx + dx, 0.95, tz + dz);
  b.box(2.4, 0.14, 2.2, 0xd8cdb4, tx, 1.95, tz);
  b.box(1.8, 1.3, 1.5, 0xe0503a, tx, 2.65, tz - 0.2);
  b.box(1.1, 0.5, 0.06, 0x24303f, tx, 2.85, tz + 0.56);
  b.box(2.5, 0.16, 2.3, 0xf7f1e2, tx, 3.4, tz);
  b.box(0.08, 2.4, 0.7, 0xd8cdb4, tx + 1.8, 0.95, tz, 0, 0, 0.6);

  // Umbrellas and towels
  const umbrellas = [
    [1.2, -6.2, 0xffd23f],
    [-11, 6.4, 0xe85d9a],
    [11.4, 10.5, 0x3fb6d8],
  ];
  for (const [x, z, c] of umbrellas) {
    b.cyl(0.04, 0.04, 2.1, 0xf2ead8, x, 1.05, z, 6);
    b.cone(1.35, 0.55, c, x, 2.15, z, 8);
    b.box(0.8, 0.03, 1.8, 0xf4f4f4, x + 0.7, 0.02, z + 0.3);
    b.box(0.2, 0.035, 1.8, c, x + 0.7, 0.02, z + 0.3);
  }
  // Surfboards stuck in the sand
  [0x8a5cf2, 0xffd23f, 0xf4f4f4].forEach((c, i) => {
    const x = 7 + i * 0.7;
    b.box(0.5, 2, 0.08, c, x, 1, -4.2, -0.15);
    b.box(0.08, 2.02, 0.09, 0xe24b3b, x, 1, -4.2, -0.15);
  });
  bench(b, 8.7, 9, 0xd9b98a, 0x8f6440);
  g.add(b.mesh({ shadow: true }));

  return (_dt: number, t: number) => {
    surf.forEach((m, i) => {
      const u = Math.sin(t * 0.55 + i * 1.4);
      m.position.z = -13.2 - i * 4.5 + u * (i ? 0.6 : 1.1);
      m.position.y = 0.04 + (i ? (u + 1) * 0.03 : 0);
    });
    glintMesh.position.x = Math.sin(t * 1.3) * 0.25;
  };
}

// ---------------------------------------------------------------- rooftop

function buildRooftop(g: THREE.Group) {
  // The building we're on, and the street far below.
  const STREET = -26;
  ground(g, 0x1b1c30, STREET, 260);
  const sides = [0x3b3550, 0x3b3550, 0x4a475c, 0x2a2838, 0x3b3550, 0x3b3550].map((color) => new THREE.MeshLambertMaterial({ color }));
  const slab = new THREE.Mesh(new THREE.BoxGeometry(30, 26, 32), sides);
  slab.position.set(0, STREET / 2 - 0.02, 8);
  slab.receiveShadow = true;
  g.add(slab);
  court(g, { surface: 'concrete', paint: '#37306e', inside: '#4a3f96', key: '#c23a7c', line: '#e9f6ff', wear: 0.35 });
  fence(g, '#8fa0c8', 0x5b678c);

  const b = new Batch();
  const glow = new Batch();
  // Parapet
  for (const s of [-1, 1]) b.box(0.4, 1, 32, 0x5d5874, s * 14.8, 0.5, 8);
  b.box(30, 1, 0.4, 0x5d5874, 0, 0.5, -7.8);
  // Air units, vents, stair house
  const units = [
    [-11.8, -1.6],
    [-12.2, 5],
    [12, 1.5],
    [12.2, 8],
  ];
  for (const [x, z] of units) {
    b.box(1.9, 1.3, 1.7, 0x8c90a4, x, 0.65, z);
    b.cyl(0.6, 0.6, 0.12, 0x3b3f4c, x, 1.36, z, 10);
    b.box(1.5, 0.5, 0.06, 0x5c6074, x, 0.65, z + 0.87);
  }
  b.box(3.4, 2.8, 3, 0x6a5a6e, 12.2, 1.4, -4.8);
  b.box(3.7, 0.2, 3.3, 0x3c3648, 12.2, 2.9, -4.8);
  b.box(1, 2, 0.08, 0x2d3346, 12.2, 1, -3.28);
  glow.box(0.5, 0.16, 0.12, 0xffe2a0, 12.2, 2.3, -3.22);
  for (const x of [-4.5, -3.7, 8.2]) {
    b.cyl(0.14, 0.14, 1.1, 0x8c90a4, x, 0.55, -4.6, 8);
    b.cyl(0.26, 0.26, 0.2, 0x6d7186, x, 1.15, -4.6, 8);
  }
  // Water tower
  const wx = -9.8;
  const wz = -5.6;
  for (const dx of [-0.8, 0.8]) for (const dz of [-0.8, 0.8]) b.box(0.14, 2.4, 0.14, 0x3f3a4a, wx + dx, 1.2, wz + dz);
  b.box(2.2, 0.14, 2.2, 0x4a4456, wx, 2.4, wz);
  b.cyl(1.15, 1.15, 2.2, 0x80553a, wx, 3.55, wz, 12);
  for (const y of [2.9, 3.6, 4.3]) b.cyl(1.18, 1.18, 0.07, 0x2c2a38, wx, y, wz, 12);
  b.cone(1.35, 0.9, 0x4c3a44, wx, 5.1, wz, 12);
  // Sign frame
  for (const x of [-5, 0, 5]) b.box(0.14, 3.3, 0.14, 0x2f2d3e, x, 1.65, -3.6);
  for (const y of [0.95, 3.25]) b.box(10.6, 0.12, 0.12, 0x2f2d3e, 0, y, -3.6);
  bench(b, 8.7, 9, 0x6f5a86, 0x2c2a38);
  // String lights along the top of the fence
  const bulbs = [0xffd27a, 0xff8fc0, 0x8fe0ff];
  for (let i = 0; i <= 38; i++) {
    const y = 4.15 - Math.sin(((i % 6) / 6) * PI) * 0.35;
    const c = bulbs[i % 3];
    for (const s of [-1, 1]) glow.box(0.1, 0.12, 0.1, c, s * 9.45, y, -2 + i * 0.5);
    glow.box(0.1, 0.12, 0.1, c, -9.5 + i * 0.5, y, -1.95);
  }
  // Traffic on the streets below
  for (const z of [-22, -44]) {
    for (let x = -80; x < 80; x += 5) {
      const away = x % 2 !== 0;
      glow.box(1.4, 0.2, 0.5, away ? 0xff5a4a : 0xffe9b8, x, STREET + 0.3, z + (away ? 0.9 : -0.9));
    }
  }
  g.add(b.mesh({ shadow: true }), glow.mesh({ glow: true }));

  const neon = new THREE.MeshBasicMaterial({ map: neonTexture('HALF COURT', '#ff4fa3'), transparent: true, depthWrite: false });
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(10.8, 2.025), neon);
  sign.position.set(0, 2.1, -3.48);
  g.add(sign);

  // Skyline: rooftops below us close by, towers farther out
  const city = cityBuilder(g, { walls: ['#2a2a48', '#332a44', '#22304a', '#3a2f46', '#283044'], lit: 0.5, roof: 0x1e1d30, seed: 33 });
  const { r } = city;
  const rows = [
    [-18, 14, 23],
    [-32, 20, 34],
    [-52, 28, 52],
  ];
  for (const [z, lo, hi] of rows) {
    for (let x = -70; x < 70; ) {
      const w = 7 + r() * 8;
      city.add(x + w / 2, z - r() * 3, w, 9, STREET, lo + r() * (hi - lo));
      x += w + 1.5 + r() * 3;
    }
  }
  for (let z = -8; z < 34; ) {
    const d = 8 + r() * 7;
    city.add(-25 - r() * 5, z + d / 2, 9, d, STREET, 16 + r() * 16);
    city.add(25 + r() * 5, z + d / 2, 9, d, STREET, 16 + r() * 16);
    z += d + 2 + r() * 2;
  }
  city.done();

  return (_dt: number, t: number) => {
    // A tired neon tube: steady, with a short buzz now and then.
    neon.opacity = t % 7.3 < 0.4 && Math.sin(t * 40) > 0.2 ? 0.55 : 1;
  };
}

// ---------------------------------------------------------------- gym

function buildGym(g: THREE.Group) {
  ground(g, 0xb98a55);
  court(g, { surface: 'wood', paint: 'rgba(0,0,0,0)', inside: 'rgba(120, 62, 20, 0.22)', key: '#24407a', line: '#fbf6ea', wear: 0 });
  wall(g, 30, 11.25, -4.2, gymWallTexture(), 0xcfc4aa);

  const r = seeded(77);
  const b = new Batch();
  const glow = new Batch();
  // Fans in two groups, so they don't all jump together.
  const fans = [new Batch(), new Batch()];
  const seat = (x: number, y: number, z: number, fx: number, fz: number) => fan(fans[r() < 0.5 ? 0 : 1], x, y, z, fx, fz, r);
  for (const s of [-1, 1]) {
    // Side walls, then bleachers full of people
    b.box(0.4, 11, 34, 0xcfc4aa, s * 15.2, 5.5, 13);
    b.box(0.42, 1, 34, 0x24407a, s * 15.15, 7.4, 13);
    for (let row = 0; row < 5; row++) {
      const x = s * (10.15 + row * 0.95);
      const y = 0.35 + row * 0.42;
      b.box(0.95, y, 16, row % 2 ? 0x8a6a48 : 0x9a7852, x, y / 2, 8);
      b.box(0.5, 0.07, 16, 0xc99a5e, x + s * 0.1, y + 0.16, 8);
      for (let i = 0; i < 15; i++) {
        if (r() < 0.34) continue;
        seat(x + s * 0.1, y + 0.2, 0.9 + i * 1.02 + (r() - 0.5) * 0.3, -s, 0);
      }
    }
    [0xa8322c, 0x24407a, 0xe0a92e, 0x2f6e4e].forEach((c, i) => b.box(0.08, 1.8, 1.1, c, s * 14.9, 9, 1.5 + i * 3.6));
  }
  // Two more rows behind the baseline, and the low boards that loose balls bounce off
  for (let row = 0; row < 2; row++) {
    const z = -2.75 - row * 0.8;
    const y = 0.2 + row * 0.42;
    b.box(24, y, 0.8, row ? 0x8a6a48 : 0x9a7852, 0, y / 2, z);
    for (let i = 0; i < 31; i++) if (r() < 0.82) seat(-11.6 + i * 0.77 + (r() - 0.5) * 0.15, y + 0.04, z, 0, 1);
  }
  b.box(19, 0.5, 0.08, 0x24407a, 0, 0.25, FENCE.minZ - 0.04);
  b.box(19, 0.08, 0.1, 0xe0a92e, 0, 0.5, FENCE.minZ - 0.04);
  // Ball rack and team bench
  for (const y of [0.35, 0.8]) b.box(0.5, 0.06, 1.7, 0x3b3f47, -8.9, y, 1.5);
  for (let i = 0; i < 8; i++) b.box(0.23, 0.23, 0.23, 0xd8652a, -8.9, i < 4 ? 0.5 : 0.95, 0.9 + (i % 4) * 0.4);
  bench(b, 8.9, 5.6, 0x24407a, 0x3b3f47);
  // Roof beams and lights, above the camera
  for (let z = -1; z < 30; z += 5) {
    b.box(30, 0.4, 0.3, 0x6a6f7c, 0, 15, z);
    for (const x of [-8, 0, 8]) glow.box(2.2, 0.12, 0.8, 0xfff6dc, x, 14.6, z);
  }
  const stands = fans.map((f) => f.mesh());
  g.add(b.mesh(), glow.mesh({ glow: true }), ...stands);

  return (_dt: number, t: number, hype: number) => {
    stands.forEach((m, i) => (m.position.y = Math.abs(Math.sin(t * 8 + i * 1.6)) * 0.28 * hype));
  };
}

// ---------------------------------------------------------------- winter park

function buildWinter(g: THREE.Group) {
  const r = seeded(63);
  ground(g, 0xd3deee);
  court(g, { surface: 'snow', paint: '#2c4f7c', inside: '#3a679c', key: '#a83c46', line: '#f4f8ff', wear: 0.3 });
  fence(g, '#93a2b8', 0x5f6c80);
  wall(g, 16, 2.2, FENCE.minZ - 2.4, plankSignTexture([112, 74, 56], 'HALF COURT', '#f4f8ff', '#26344f'), 0x5c3d30);

  const b = new Batch();
  const glow = new Batch();
  // Snow on the wall, and soft piles along the fence
  b.box(16.3, 0.22, 0.75, 0xf1f6fd, 0, 2.3, FENCE.minZ - 2.4);
  for (let i = 0; i < 46; i++) {
    const side = i % 3;
    const x = side === 0 ? -9.9 - r() * 1.6 : side === 1 ? 9.9 + r() * 1.6 : -9 + r() * 18;
    const z = side === 2 ? -2.7 - r() * 1.1 : -2 + r() * 19;
    const s = 0.5 + r() * 0.8;
    b.cone(s, s * 0.55, 0xeaf1fb, x, s * 0.2, z, 6, r() * 3);
  }
  // Trees, thicker behind the hoop
  for (let i = 0; i < 26; i++) pine(b, -26 + i * 2.1 + (r() - 0.5) * 1.2, -11 - r() * 7, 4.5 + r() * 4);
  for (let i = 0; i < 9; i++) {
    pine(b, -13 - r() * 5, -3 + i * 2.7, 4 + r() * 4);
    pine(b, 13 + r() * 5, -3 + i * 2.7, 4 + r() * 4);
  }
  // Lamp posts
  const lamps = [
    [-9.95, -2.6],
    [9.95, -2.6],
    [-10.1, 9],
    [10.1, 9],
  ];
  for (const [x, z] of lamps) {
    b.cyl(0.07, 0.1, 3.8, 0x2c3444, x, 1.9, z, 8);
    b.box(0.5, 0.1, 0.5, 0x2c3444, x, 4.25, z);
    b.box(0.44, 0.1, 0.44, 0xf1f6fd, x, 4.34, z);
    glow.box(0.34, 0.42, 0.34, 0xffdf9a, x, 4, z);
  }
  // Snowman by the fence
  const sx = 7.4;
  const sz = -3.1;
  b.box(0.9, 0.8, 0.9, 0xf4f8ff, sx, 0.4, sz);
  b.box(0.66, 0.6, 0.66, 0xf4f8ff, sx, 1.05, sz);
  b.box(0.46, 0.42, 0.46, 0xf4f8ff, sx, 1.55, sz);
  b.box(0.08, 0.08, 0.3, 0xf2852b, sx, 1.53, sz + 0.34);
  for (const dx of [-0.1, 0.1]) b.box(0.06, 0.06, 0.05, 0x1a1a22, sx + dx, 1.66, sz + 0.24);
  b.box(0.54, 0.12, 0.54, 0xe24b3b, sx, 1.33, sz);
  b.box(0.6, 0.06, 0.6, 0x24242e, sx, 1.79, sz);
  b.box(0.38, 0.36, 0.38, 0x24242e, sx, 1.99, sz);
  bench(b, 8.7, 9, 0x7a5540, 0x2c3444);
  b.box(0.42, 0.08, 2.3, 0xf1f6fd, 8.7, 0.52, 9);
  // Cabin with warm windows
  b.box(5, 2.8, 3.4, 0x6f4836, -10.8, 1.4, -7.4);
  b.box(5.6, 0.3, 2.4, 0xf1f6fd, -10.8, 3.25, -6.45, 0.55);
  b.box(5.6, 0.3, 2.4, 0xf1f6fd, -10.8, 3.25, -8.35, -0.55);
  for (const x of [-12, -9.6]) glow.box(0.8, 0.8, 0.06, 0xffc766, x, 1.5, -5.68);
  g.add(b.mesh({ shadow: true }), glow.mesh({ glow: true }));

  return snowfall(g, 700);
}

// ---------------------------------------------------------------- the list

export const MAPS: Record<MapId, MapDef> = {
  cage: {
    name: 'THE CAGE',
    tagline: 'Where it all started',
    short: 'CAGE',
    chip: ['#f08a5d', '#3a74a6', '#b4472f'],
    pole: 0x2f4a3f,
    fog: [0xd98a72, 30, 75],
    fill: [0xffd7b0, 0x3a3456, 1.25],
    sun: [0xffb57a, 2.6, [-11, 10, 22]],
    sky: () => skyTexture([[0, '#26284f'], [0.45, '#7b4f86'], [0.75, '#f08a5d'], [1, '#ffc58f']]),
    build: buildCage,
  },
  beach: {
    name: 'SUNSET BEACH',
    tagline: 'Sand in your shoes',
    short: 'BEACH',
    chip: ['#ffb070', '#2fb0ac', '#f0764a'],
    pole: 0xf2ead8,
    fog: [0xffb98a, 45, 120],
    fill: [0xffe6c4, 0x6a5a70, 1.35],
    sun: [0xffcf94, 2.3, [-13, 12, 20]],
    sky: () => skyTexture([[0, '#4a6fb0'], [0.35, '#d98aa0'], [0.62, '#ffb070'], [1, '#ffe0a0']]),
    build: buildBeach,
  },
  rooftop: {
    name: 'ROOFTOP',
    tagline: 'Don’t look down',
    short: 'ROOF',
    chip: ['#2a2458', '#4a3f96', '#c23a7c'],
    pole: 0x3a3f5e,
    fog: [0x2b2650, 45, 130],
    fill: [0x9aa6ff, 0x4a2f5a, 1.9],
    sun: [0xe6ecff, 2, [-9, 14, 20]],
    sky: () => skyTexture([[0, '#0c0f2a'], [0.5, '#2a2458'], [0.8, '#6a3a78'], [1, '#a04a80']], 220),
    build: buildRooftop,
  },
  gym: {
    name: 'THE GYM',
    tagline: 'Full house tonight',
    short: 'GYM',
    chip: ['#d9cfb8', '#ca9256', '#24407a'],
    pole: 0x24407a,
    fog: [0x6a6258, 60, 140],
    fill: [0xfff4e0, 0x8a6a4a, 1.6],
    sun: [0xfff2dc, 1.9, [-5, 18, 16]],
    sky: () => skyTexture([[0, '#4a4640'], [1, '#7a7266']]),
    build: buildGym,
  },
  winter: {
    name: 'WINTER PARK',
    tagline: 'Cold hands, hot shot',
    short: 'PARK',
    chip: ['#b4c4de', '#3a679c', '#a83c46'],
    pole: 0x2c3444,
    fog: [0xb9c8e0, 24, 70],
    fill: [0xdbe6ff, 0x7f8db0, 1.35],
    sun: [0xffe9cf, 1.7, [-12, 11, 20]],
    sky: () => skyTexture([[0, '#6f88b4'], [0.6, '#b4c4de'], [1, '#e8e4ea']]),
    build: buildWinter,
  },
};
