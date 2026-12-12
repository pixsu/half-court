import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { FENCE } from '../config';
import { Batch } from './batch';
import { buildingTexture, courtTexture, fenceTexture, seeded, type CourtPaint } from './textures';

/** Building blocks shared by the maps in maps.ts. */

const PI = Math.PI;

export function ground(g: THREE.Group, color: number, y = -0.01, size = 160) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshLambertMaterial({ color }));
  m.rotation.x = -PI / 2;
  m.position.set(0, y, 8);
  m.receiveShadow = true;
  g.add(m);
}

/** Court floor, 20 x 20 m (see courtTexture for the mapping). */
export function court(g: THREE.Group, paint: CourtPaint) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), new THREE.MeshLambertMaterial({ map: courtTexture(paint) }));
  m.rotation.x = -PI / 2;
  m.position.set(0, 0, 8);
  m.receiveShadow = true;
  g.add(m);
}

/** Wire fence on three sides. The loose ball bounces off these planes (see FENCE). */
export function fence(g: THREE.Group, wire: string, post: number, H = 4, tile = 0.5) {
  const base = fenceTexture(wire);
  const posts = new Batch();
  const panel = (length: number, x: number, z: number, rotY: number) => {
    const tex = base.clone();
    tex.repeat.set(length / tile, H / tile);
    tex.needsUpdate = true;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(length, H),
      new THREE.MeshLambertMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide }),
    );
    mesh.position.set(x, H / 2, z);
    mesh.rotation.y = rotY;
    mesh.castShadow = true;
    g.add(mesh);
    const n = Math.round(length / 3);
    for (let i = 0; i <= n; i++) {
      const at = -length / 2 + (i * length) / n;
      posts.cyl(0.05, 0.05, H, post, x + Math.cos(rotY) * at, H / 2, z - Math.sin(rotY) * at, 6);
    }
    posts.box(length, 0.06, 0.06, post, x, H, z, 0, rotY);
  };
  const zLen = FENCE.maxZ - FENCE.minZ;
  const midZ = (FENCE.minZ + FENCE.maxZ) / 2;
  panel(zLen, FENCE.minX, midZ, PI / 2);
  panel(zLen, FENCE.maxX, midZ, PI / 2);
  panel(FENCE.maxX - FENCE.minX, 0, FENCE.minZ, 0);
  g.add(posts.mesh({ shadow: true }));
}

/** A textured wall facing the court. */
export function wall(g: THREE.Group, w: number, h: number, z: number, map: THREE.Texture, side: number) {
  const plain = new THREE.MeshLambertMaterial({ color: side });
  const front = new THREE.MeshLambertMaterial({ map });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.4), [plain, plain, plain, plain, front, plain]);
  m.position.set(0, h / 2, z);
  m.receiveShadow = true;
  g.add(m);
}

export function bench(b: Batch, x: number, z: number, wood: number, metal: number) {
  b.box(0.45, 0.06, 2.4, wood, x, 0.45, z);
  for (const dz of [-1, 1]) b.box(0.4, 0.45, 0.06, metal, x, 0.22, z + dz);
}

/** Makes buildings with lit windows. Call `done` at the end: each wall texture becomes a single mesh. */
export function cityBuilder(g: THREE.Group, opts: { walls: string[]; lit: number; roof: number; seed: number }) {
  const r = seeded(opts.seed);
  const blocks: THREE.BufferGeometry[][] = opts.walls.map(() => []);
  const roofs = new Batch();
  const add = (x: number, z: number, w: number, d: number, y: number, h: number) => {
    const geo = new THREE.BoxGeometry(w, h, d);
    // Keep the four walls (the box's faces go +x, -x, top, bottom, +z, -z).
    const index = [...geo.index!.array];
    geo.setIndex([...index.slice(0, 12), ...index.slice(24)]);
    const uv = geo.getAttribute('uv');
    const across = Math.max(1, Math.round(w / 6));
    const up = Math.max(1, Math.round(h / 12));
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * across, uv.getY(i) * up);
    geo.translate(x, y + h / 2, z);
    blocks[(r() * blocks.length) | 0].push(geo);
    roofs.box(w, 0.1, d, opts.roof, x, y + h, z);
  };
  const done = () => {
    blocks.forEach((geos, i) => {
      if (!geos.length) return;
      const map = buildingTexture(opts.walls[i], 100 + i, opts.lit);
      const mat = new THREE.MeshLambertMaterial({ map });
      // At night the lit windows have to glow by themselves.
      if (opts.lit > 0.4) {
        mat.emissiveMap = map;
        mat.emissive = new THREE.Color(0x8a8a8a);
      }
      g.add(new THREE.Mesh(mergeGeometries(geos), mat));
      for (const geo of geos) geo.dispose();
    });
    g.add(roofs.mesh());
  };
  return { r, add, done };
}

export function palm(b: Batch, x: number, z: number, h: number, lean: number, r: () => number) {
  // Trunk in short stacked pieces that curve over.
  const n = 7;
  let px = x;
  for (let i = 0; i < n; i++) {
    const u = i / (n - 1);
    px = x + lean * u * u;
    b.cyl(0.13 - u * 0.04, 0.17 - u * 0.04, h / n + 0.06, i % 2 ? 0x8f6a45 : 0x7d5a39, px, (i + 0.5) * (h / n), z, 7);
  }
  // Each frond: out and up a little, then drooping.
  const frond = [
    [0.5, 1.1, 0.16, 0.12],
    [1.45, 1.0, 0.02, -0.4],
    [2.2, 0.8, -0.42, -0.85],
  ];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * PI * 2 + r() * 0.3;
    const green = i % 2 ? 0x3f8f4a : 0x2f7a45;
    for (const [from, len, y, tilt] of frond) {
      b.box(len, 0.05, 0.42 - from * 0.1, green, px + Math.cos(a) * from, h + y, z - Math.sin(a) * from, 0, a, tilt);
    }
  }
  for (let i = 0; i < 3; i++) b.box(0.2, 0.2, 0.2, 0x5a3d24, px + Math.cos(i * 2.1) * 0.2, h - 0.12, z + Math.sin(i * 2.1) * 0.2);
}

/** Snowy pine. */
export function pine(b: Batch, x: number, z: number, h: number) {
  b.cyl(0.14, 0.18, h * 0.22, 0x5a3f2c, x, h * 0.11, z, 6);
  for (let i = 0; i < 4; i++) {
    const u = i / 4;
    const rad = h * 0.27 * (1 - u * 0.75);
    const y = h * (0.28 + u * 0.62);
    b.cone(rad, h * 0.3, i % 2 ? 0x2f5f52 : 0x28544a, x, y, z, 7, i);
    b.cone(rad * 0.62, h * 0.17, 0xeaf1fb, x, y + h * 0.075, z, 7, i);
  }
}

/** A seated spectator in a few boxes, looking along (fx, fz). */
export function fan(b: Batch, x: number, y: number, z: number, fx: number, fz: number, r: () => number) {
  const skin = [0xeab98c, 0xc68a5a, 0x8a5a3a, 0x653f28][(r() * 4) | 0];
  const shirt = [0xa8322c, 0x24407a, 0xe0a92e, 0xf2f2f2, 0x2f6e4e, 0x5a4a7a][(r() * 6) | 0];
  const turn = Math.atan2(fx, fz);
  b.box(0.42, 0.5, 0.34, shirt, x, y + 0.27, z, 0, turn);
  b.box(0.38, 0.16, 0.42, 0x2a2f42, x + fx * 0.28, y + 0.06, z + fz * 0.28, 0, turn);
  b.box(0.26, 0.27, 0.26, skin, x, y + 0.68, z);
  b.box(0.28, 0.1, 0.28, r() < 0.3 ? shirt : 0x241a16, x - fx * 0.02, y + 0.84, z - fz * 0.02);
}

/** Snowflakes falling around the court. */
export function snowfall(g: THREE.Group, count: number) {
  const r = seeded(9);
  const pos = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) pos.set([(r() - 0.5) * 34, r() * 13, -12 + r() * 32], i * 3);
  const geo = new THREE.BufferGeometry();
  const attr = new THREE.BufferAttribute(pos, 3);
  geo.setAttribute('position', attr);
  const mat = new THREE.PointsMaterial({ color: 0xffffff, size: 0.09, transparent: true, opacity: 0.85, depthWrite: false });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  g.add(pts);
  return (dt: number, t: number) => {
    for (let i = 0; i < count; i++) {
      let y = attr.getY(i) - dt * 1.1 * (0.7 + (i % 7) * 0.1);
      if (y < 0) y += 13;
      attr.setY(i, y);
      attr.setX(i, attr.getX(i) + Math.sin(t * 0.9 + i) * 0.35 * dt);
    }
    attr.needsUpdate = true;
  };
}
