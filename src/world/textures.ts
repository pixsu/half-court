import * as THREE from 'three';
import { RIM_CENTER, THREE_PT } from '../config';

/** Small seeded random so generated textures look the same every load. */
export function seeded(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return { c, g: c.getContext('2d')! };
}

function toTexture(c: HTMLCanvasElement): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Colors and surface of one court. */
export interface CourtPaint {
  surface: 'asphalt' | 'concrete' | 'wood' | 'snow' | 'sand';
  /** Painted area, the lighter part inside the arc, the key and the lines. */
  paint: string;
  inside: string;
  key: string;
  line: string;
  /** 0 = brand new, 1 = cracked and grimy. */
  wear: number;
}

export const CAGE_PAINT: CourtPaint = {
  surface: 'asphalt',
  paint: 'rgba(40, 84, 128, 0.9)',
  inside: 'rgba(58, 116, 166, 0.65)',
  key: '#b4472f',
  line: '#ece6da',
  wear: 1,
};

const SURFACES = {
  asphalt: { base: [58, 60, 68], grain: 26 },
  concrete: { base: [98, 96, 110], grain: 12 },
  snow: { base: [214, 224, 240], grain: 8 },
  sand: { base: [226, 190, 138], grain: 13 },
};

/** What the court is painted on, over the whole canvas. */
function drawSurface(g: CanvasRenderingContext2D, S: number, r: () => number, surface: CourtPaint['surface']) {
  if (surface === 'wood') {
    // Narrow planks running from baseline to half court.
    const w = 8;
    for (let x = 0; x < S; x += w) {
      for (let y = -r() * 160; y < S; ) {
        const len = 90 + r() * 150;
        const v = (r() - 0.5) * 22;
        g.fillStyle = `rgb(${202 + v},${146 + v},${86 + v * 0.8})`;
        g.fillRect(x, y, w, len);
        g.fillStyle = 'rgba(90,50,20,0.22)';
        g.fillRect(x, y, 1, len);
        g.fillRect(x, y, w, 1);
        y += len;
      }
    }
    return;
  }
  const { base, grain } = SURFACES[surface];
  g.fillStyle = `rgb(${base.join(',')})`;
  g.fillRect(0, 0, S, S);
  for (let i = 0; i < 16000; i++) {
    const v = (r() - 0.5) * 2 * grain;
    g.fillStyle = `rgba(${base.map((b) => (b + v) | 0).join(',')},${0.3 + r() * 0.45})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
  }
  if (surface === 'concrete') {
    // Slab joints
    g.fillStyle = 'rgba(30,28,44,0.55)';
    for (let i = 1; i < 5; i++) {
      g.fillRect((i * S) / 5, 0, 2, S);
      g.fillRect(0, (i * S) / 5, S, 2);
    }
  }
}

/** Snow or sand blown over the edges of the painted court. */
function drawDrift(g: CanvasRenderingContext2D, k: number, r: () => number, color: string) {
  g.fillStyle = color;
  for (let i = 0; i < 520; i++) {
    const side = r() * 3;
    const along = r();
    const x = side < 1 ? -7.6 + r() * r() * 0.9 : side < 2 ? 7.6 - r() * r() * 0.9 : -7.5 + along * 15;
    const z = side < 2 ? along * 14.4 : 14.1 - r() * r() * 0.8;
    g.globalAlpha = 0.5 + r() * 0.5;
    g.beginPath();
    g.ellipse((x + 10) * k, (z + 2) * k, (0.1 + r() * 0.3) * k, (0.1 + r() * 0.3) * k, 0, 0, Math.PI * 2);
    g.fill();
  }
  g.globalAlpha = 1;
}

/**
 * The court floor. The canvas covers world x in [-10, 10] and z in [-2, 18];
 * canvas row 0 is z = -2 (behind the baseline).
 */
export function courtTexture(look: CourtPaint): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 20;
  const { c, g } = makeCanvas(S, S);
  // Seeded by wear, so every court is cracked in its own places.
  const r = seeded(107 - Math.round(look.wear * 100));

  drawSurface(g, S, r, look.surface);

  // Draw in world coordinates from here on.
  g.setTransform(k, 0, 0, k, 10 * k, 2 * k);
  const a0 = Math.atan2(THREE_PT.cornerZ - RIM_CENTER.z, THREE_PT.cornerX);

  // Painted court
  g.fillStyle = look.paint;
  g.fillRect(-7.5, 0, 15, 14);

  // Lighter paint inside the arc
  g.fillStyle = look.inside;
  g.beginPath();
  g.moveTo(-THREE_PT.cornerX, 0);
  g.lineTo(-THREE_PT.cornerX, THREE_PT.cornerZ);
  g.arc(RIM_CENTER.x, RIM_CENTER.z, THREE_PT.radius, Math.PI - a0, a0, true);
  g.lineTo(THREE_PT.cornerX, 0);
  g.closePath();
  g.fill();

  // The key
  g.fillStyle = look.key;
  g.fillRect(-2.45, 0, 4.9, 5.8);

  // Lines
  g.strokeStyle = look.line;
  g.lineWidth = 0.065;
  g.strokeRect(-7.5, 0, 15, 14);
  g.strokeRect(-2.45, 0, 4.9, 5.8);
  g.beginPath();
  g.arc(0, 5.8, 1.8, 0, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.moveTo(-THREE_PT.cornerX, 0);
  g.lineTo(-THREE_PT.cornerX, THREE_PT.cornerZ);
  g.arc(RIM_CENTER.x, RIM_CENTER.z, THREE_PT.radius, Math.PI - a0, a0, true);
  g.lineTo(THREE_PT.cornerX, 0);
  g.stroke();
  g.beginPath();
  g.arc(0, 14, 1.8, Math.PI, Math.PI * 2);
  g.stroke();
  g.beginPath();
  g.arc(RIM_CENTER.x, RIM_CENTER.z, 1.25, 0, Math.PI);
  g.stroke();

  // Wear: cracks and grime on top of the paint
  g.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 0; i < 26 * look.wear; i++) {
    let x = r() * S;
    let y = r() * S;
    let ang = r() * Math.PI * 2;
    g.strokeStyle = `rgba(18,18,22,${0.45 + r() * 0.4})`;
    g.lineWidth = 1 + r() * 1.5;
    g.beginPath();
    g.moveTo(x, y);
    const steps = 6 + ((r() * 14) | 0);
    for (let s = 0; s < steps; s++) {
      ang += (r() - 0.5) * 1.2;
      x += Math.cos(ang) * (6 + r() * 14);
      y += Math.sin(ang) * (6 + r() * 14);
      g.lineTo(x, y);
    }
    g.stroke();
  }
  for (let i = 0; i < 5000 * look.wear; i++) {
    const v = (20 + r() * 40) | 0;
    g.fillStyle = `rgba(${v},${v},${v},${r() * 0.25})`;
    g.fillRect(r() * S, r() * S, 2, 2);
  }
  if (look.surface === 'snow') drawDrift(g, k, r, '#e6edf8');
  if (look.surface === 'sand') drawDrift(g, k, r, '#e2be8a');

  return toTexture(c);
}

export function fenceTexture(color: string): THREE.CanvasTexture {
  const { c, g } = makeCanvas(64, 64);
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(0, 0);
  g.lineTo(64, 64);
  g.moveTo(64, 0);
  g.lineTo(0, 64);
  g.stroke();
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function backboardTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 150;
  const { c, g } = makeCanvas(W, H);
  g.fillStyle = '#eeeeea';
  g.fillRect(0, 0, W, H);
  // scuffs
  const r = seeded(3);
  for (let i = 0; i < 60; i++) {
    g.fillStyle = `rgba(90,80,70,${r() * 0.18})`;
    g.fillRect(r() * W, r() * H, 2 + r() * 8, 1 + r() * 3);
  }
  g.strokeStyle = '#d2452b';
  g.lineWidth = 10;
  g.strokeRect(5, 5, W - 10, H - 10);
  // shooter's square, bottom edge at rim height
  const sw = 84;
  const sh = 62;
  g.lineWidth = 6;
  g.strokeRect(W / 2 - sw / 2, H - 21 - sh, sw, sh);
  return toTexture(c);
}

/** Vertical gradient, top to bottom. */
export function skyTexture(stops: [number, string][], stars = 0): THREE.CanvasTexture {
  const W = stars ? 512 : 4;
  const { c, g } = makeCanvas(W, 512);
  const grad = g.createLinearGradient(0, 0, 0, 512);
  for (const [at, color] of stops) grad.addColorStop(at, color);
  g.fillStyle = grad;
  g.fillRect(0, 0, W, 512);
  const r = seeded(4);
  for (let i = 0; i < stars; i++) {
    g.fillStyle = `rgba(255,255,255,${0.25 + r() * 0.6})`;
    g.fillRect(r() * W, r() * 330, 1 + r(), 1 + r());
  }
  return toTexture(c);
}

export function buildingTexture(wall: string, seed: number, litShare: number): THREE.CanvasTexture {
  const W = 128;
  const H = 256;
  const { c, g } = makeCanvas(W, H);
  const r = seeded(seed);
  g.fillStyle = wall;
  g.fillRect(0, 0, W, H);
  for (let y = 10; y < H - 12; y += 22) {
    for (let x = 8; x < W - 8; x += 20) {
      const lit = r() < litShare;
      g.fillStyle = lit ? (r() < 0.5 ? '#ffd27a' : '#ffb867') : '#262838';
      g.fillRect(x, y, 11, 13);
    }
  }
  const t = toTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** The brick wall behind the baseline, with original graffiti. */
export function graffitiTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 192;
  const { c, g } = makeCanvas(W, H);
  const r = seeded(11);

  g.fillStyle = '#7a4a3a';
  g.fillRect(0, 0, W, H);
  for (let row = 0; row < H / 12; row++) {
    const off = row % 2 ? 12 : 0;
    for (let x = -off; x < W; x += 24) {
      const v = (r() - 0.5) * 24;
      g.fillStyle = `rgb(${122 + v},${74 + v * 0.6},${58 + v * 0.5})`;
      g.fillRect(x + 1, row * 12 + 1, 22, 10);
    }
  }

  // Paint blobs
  const colors = ['#ff4f9a', '#3fd0c9', '#ffd23f', '#7b5cff', '#ff7a2f'];
  for (let i = 0; i < 9; i++) {
    g.fillStyle = colors[i % colors.length];
    g.globalAlpha = 0.85;
    g.beginPath();
    const cx = 40 + r() * (W - 80);
    const cy = 40 + r() * (H - 80);
    const rad = 26 + r() * 40;
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += Math.PI / 8) {
      const rr = rad * (0.75 + r() * 0.5);
      g.lineTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    g.fill();
  }
  g.globalAlpha = 1;

  // Wordmark
  g.font = '900 104px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 18;
  g.strokeStyle = '#151520';
  g.strokeText('HALF COURT', W / 2, H / 2 + 4);
  const grad = g.createLinearGradient(0, 40, 0, 150);
  grad.addColorStop(0, '#ffe45c');
  grad.addColorStop(1, '#ff5f8f');
  g.fillStyle = grad;
  g.fillText('HALF COURT', W / 2, H / 2 + 4);

  // Little tags
  g.lineWidth = 3;
  for (let i = 0; i < 10; i++) {
    g.strokeStyle = colors[(i + 2) % colors.length];
    g.beginPath();
    let x = r() * W;
    let y = 20 + r() * (H - 40);
    g.moveTo(x, y);
    for (let s = 0; s < 8; s++) {
      x += 4 + r() * 8;
      y += (r() - 0.5) * 18;
      g.lineTo(x, y);
    }
    g.stroke();
  }
  return toTexture(c);
}

/** `big`: the back, with the name (if any) above the number. */
export function jerseyTexture(color: string, trim: string, number: string, big: boolean, ink = '#ffffff', name = ''): THREE.CanvasTexture {
  // The name needs finer pixels than the number.
  const k = name ? 3 : 1;
  const { c, g } = makeCanvas(64 * k, 64 * k);
  g.scale(k, k);
  g.fillStyle = color;
  g.fillRect(0, 0, 64, 64);
  g.fillStyle = trim;
  g.fillRect(0, 0, 64, 5);
  const y = name ? 40 : big ? 34 : 24;
  g.font = `900 ${name ? 35 : big ? 40 : 22}px Impact, "Arial Black", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 5;
  g.strokeStyle = trim;
  g.strokeText(number, 32, y);
  g.fillStyle = ink;
  g.fillText(number, 32, y);
  if (name) {
    g.font = '900 12px Impact, "Arial Black", sans-serif';
    g.fillText(name, 32, 14, 56);
  }
  return toTexture(c);
}

export function ballTexture(): THREE.CanvasTexture {
  const W = 128;
  const H = 64;
  const { c, g } = makeCanvas(W, H);
  g.fillStyle = '#d8652a';
  g.fillRect(0, 0, W, H);
  const r = seeded(5);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(120,40,10,${r() * 0.25})`;
    g.fillRect(r() * W, r() * H, 1, 1);
  }
  g.strokeStyle = '#1d1210';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, H / 2);
  g.lineTo(W, H / 2);
  for (const x of [0, W / 4, W / 2, (3 * W) / 4]) {
    g.moveTo(x, 0);
    g.lineTo(x, H);
  }
  g.stroke();
  return toTexture(c);
}

/** The gym wall behind the hoop: painted block with the name in a band. */
export function gymWallTexture(): THREE.CanvasTexture {
  const W = 1024;
  const H = 384;
  const { c, g } = makeCanvas(W, H);
  const r = seeded(31);
  g.fillStyle = '#d9cfb8';
  g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 16) {
    for (let x = (y / 16) % 2 ? -20 : 0; x < W; x += 40) {
      const v = (r() - 0.5) * 10;
      g.fillStyle = `rgb(${214 + v},${204 + v},${180 + v})`;
      g.fillRect(x + 1, y + 1, 38, 14);
    }
  }
  // Painted band with the name, at the height the camera sees (34 px = 1 m)
  g.fillStyle = '#24407a';
  g.fillRect(0, 246, W, 80);
  g.fillStyle = '#e0a92e';
  g.fillRect(0, 238, W, 8);
  g.fillRect(0, 326, W, 8);
  g.font = '900 78px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 10;
  g.strokeStyle = '#141a33';
  g.strokeText('HALF COURT', W / 2, 289);
  g.fillStyle = '#f6f0df';
  g.fillText('HALF COURT', W / 2, 289);
  return toTexture(c);
}

/** A glowing sign on a clear background. */
export function neonTexture(text: string, color: string): THREE.CanvasTexture {
  const W = 1024;
  const H = 192;
  const { c, g } = makeCanvas(W, H);
  g.font = '900 120px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.shadowColor = color;
  g.shadowBlur = 34;
  g.strokeStyle = color;
  g.lineWidth = 12;
  g.strokeText(text, W / 2, H / 2);
  g.strokeText(text, W / 2, H / 2);
  g.shadowBlur = 0;
  g.strokeStyle = '#fff4fb';
  g.lineWidth = 4;
  g.strokeText(text, W / 2, H / 2);
  return toTexture(c);
}

/** A plank wall with a painted name. */
export function plankSignTexture(wood: [number, number, number], text: string, ink: string, edge: string): THREE.CanvasTexture {
  const W = 1024;
  const H = 160;
  const { c, g } = makeCanvas(W, H);
  const r = seeded(17);
  for (let y = 0; y < H; y += 20) {
    for (let x = -r() * 120; x < W; ) {
      const len = 120 + r() * 160;
      const v = (r() - 0.5) * 30;
      g.fillStyle = `rgb(${wood.map((n) => (n + v) | 0).join(',')})`;
      g.fillRect(x, y, len - 2, 18);
      x += len;
    }
  }
  g.font = '900 106px Impact, "Arial Black", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = 16;
  g.strokeStyle = edge;
  g.strokeText(text, W / 2, H / 2 + 4);
  g.fillStyle = ink;
  g.fillText(text, W / 2, H / 2 + 4);
  return toTexture(c);
}
