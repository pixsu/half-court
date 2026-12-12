import * as THREE from 'three';

export type BurstKind = 'dust' | 'confetti' | 'spark' | 'flame' | 'sparkle';

interface Part {
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  spin: THREE.Vector3;
  life: number;
  max: number;
  size: number;
  gravity: number;
  drag: number;
  /** How the size changes over life: 1 = shrink away, -1 = grow then fade (dust). */
  shrink: number;
  color: THREE.Color;
  /** For flames: color shifts from yellow to red as it dies. */
  hot: boolean;
}

const CONFETTI = [0xffd23f, 0xff5f8f, 0x3fd0ff, 0x7dff6a, 0xffffff, 0xe24b3b];

/**
 * One pool of little boxes drawn as a single InstancedMesh. Particles fade by
 * shrinking, so they need no per-particle opacity.
 */
class Pool {
  readonly mesh: THREE.InstancedMesh;
  private parts: Part[] = [];
  private next = 0;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  private dirty = true;

  constructor(count: number, material: THREE.Material) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), material, count);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < count; i++) {
      this.parts.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        spin: new THREE.Vector3(),
        life: 0,
        max: 1,
        size: 0.1,
        gravity: 0,
        drag: 0,
        shrink: 1,
        color: new THREE.Color(),
        hot: false,
      });
      this.mesh.setMatrixAt(i, this.hidden);
      this.mesh.setColorAt(i, new THREE.Color(1, 1, 1));
    }
  }

  spawn(): Part {
    const p = this.parts[this.next];
    this.next = (this.next + 1) % this.parts.length;
    return p;
  }

  update(dt: number) {
    let any = false;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        this.mesh.setMatrixAt(i, this.hidden);
        any = true;
        continue;
      }
      p.vel.y -= p.gravity * dt;
      p.vel.multiplyScalar(Math.max(0, 1 - p.drag * dt));
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < p.size * 0.5) {
        p.pos.y = p.size * 0.5;
        p.vel.y = Math.abs(p.vel.y) * 0.2;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
        p.spin.multiplyScalar(0.5);
      }
      p.rot.x += p.spin.x * dt;
      p.rot.y += p.spin.y * dt;
      p.rot.z += p.spin.z * dt;
      const t = p.life / p.max; // 1 -> 0
      const k = p.shrink >= 0 ? Math.min(1, t * 2.2) : Math.sin(Math.min(1, (1 - t) * 3) * Math.PI * 0.5) * Math.min(1, t * 2.5);
      const size = p.size * k;
      this.q.setFromEuler(p.rot);
      this.s.setScalar(Math.max(size, 0.0001));
      // Confetti is flat.
      if (p.spin.lengthSq() > 30) this.s.y *= 0.15;
      this.m.compose(p.pos, this.q, this.s);
      this.mesh.setMatrixAt(i, this.m);
      if (p.hot) {
        p.color.setHSL(0.015 + 0.1 * t, 1, 0.4 + 0.12 * t);
        this.mesh.setColorAt(i, p.color);
      }
      any = true;
    }
    if (any || this.dirty) {
      this.mesh.instanceMatrix.needsUpdate = true;
      if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
      this.dirty = false;
    }
  }

  setColor(p: Part, c: THREE.Color) {
    const i = this.parts.indexOf(p);
    this.mesh.setColorAt(i, c);
    this.dirty = true;
  }
}

/** Dust, confetti, sparks and flames. */
export class Particles {
  readonly group = new THREE.Group();
  /** Normal blending: dust and confetti. */
  private solid: Pool;
  /** Additive glow: sparks, flames, sparkles. */
  private glow: Pool;
  private c = new THREE.Color();

  constructor() {
    this.solid = new Pool(260, new THREE.MeshLambertMaterial({ color: 0xffffff }));
    this.glow = new Pool(
      200,
      new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0.8,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.group.add(this.solid.mesh, this.glow.mesh);
  }

  burst(kind: BurstKind, at: THREE.Vector3, n = 10, power = 1) {
    for (let i = 0; i < n; i++) {
      const pool = kind === 'dust' || kind === 'confetti' ? this.solid : this.glow;
      const p = pool.spawn();
      p.pos.copy(at);
      p.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      p.spin.set(0, 0, 0);
      p.hot = false;
      p.shrink = 1;
      const a = Math.random() * Math.PI * 2;
      switch (kind) {
        case 'dust': {
          const sp = (0.6 + Math.random() * 1.2) * power;
          p.vel.set(Math.cos(a) * sp, 0.25 + Math.random() * 0.5, Math.sin(a) * sp);
          p.pos.y = 0.06;
          p.max = p.life = 0.45 + Math.random() * 0.35;
          p.size = 0.13 + Math.random() * 0.12;
          p.gravity = 0.4;
          p.drag = 3.5;
          p.shrink = -1;
          this.c.setHSL(0.08, 0.15, 0.62 + Math.random() * 0.12);
          break;
        }
        case 'confetti': {
          p.pos.x += (Math.random() - 0.5) * 9;
          p.pos.z += (Math.random() - 0.5) * 6;
          p.pos.y += Math.random() * 1.5;
          p.vel.set((Math.random() - 0.5) * 1.5, -0.8 - Math.random() * 0.8, (Math.random() - 0.5) * 1.5);
          p.spin.set(4 + Math.random() * 8, 4 + Math.random() * 8, 2 + Math.random() * 4);
          p.max = p.life = 3 + Math.random() * 2.5;
          p.size = 0.11 + Math.random() * 0.06;
          p.gravity = 1.7;
          p.drag = 1.6;
          this.c.setHex(CONFETTI[(Math.random() * CONFETTI.length) | 0]);
          break;
        }
        case 'spark': {
          const sp = (2.5 + Math.random() * 3.5) * power;
          const up = Math.random() * 1.2 - 0.2;
          p.vel.set(Math.cos(a) * sp, up * sp, Math.sin(a) * sp);
          p.max = p.life = 0.25 + Math.random() * 0.25;
          p.size = 0.05 + Math.random() * 0.05;
          p.gravity = 9;
          p.drag = 2;
          this.c.setHSL(0.13, 1, 0.75);
          break;
        }
        case 'flame': {
          p.pos.x += (Math.random() - 0.5) * 0.35;
          p.pos.z += (Math.random() - 0.5) * 0.35;
          p.pos.y += Math.random() * 0.2;
          p.vel.set((Math.random() - 0.5) * 0.5, (1.1 + Math.random() * 1.2) * power, (Math.random() - 0.5) * 0.5);
          p.max = p.life = 0.4 + Math.random() * 0.35;
          p.size = 0.16 + Math.random() * 0.14;
          p.gravity = -1;
          p.drag = 1;
          p.hot = true;
          this.c.setHSL(0.12, 1, 0.6);
          break;
        }
        case 'sparkle': {
          const sp = (0.8 + Math.random() * 1.6) * power;
          p.vel.set(Math.cos(a) * sp, 0.5 + Math.random() * 1.5, Math.sin(a) * sp);
          p.max = p.life = 0.5 + Math.random() * 0.4;
          p.size = 0.06 + Math.random() * 0.05;
          p.gravity = 2;
          p.drag = 2;
          this.c.setHSL(0.15 + Math.random() * 0.4, 0.9, 0.7);
          break;
        }
      }
      pool.setColor(p, this.c);
    }
  }

  update(dt: number) {
    this.solid.update(dt);
    this.glow.update(dt);
  }
}
