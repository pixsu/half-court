import * as THREE from 'three';
import { BALL_R, BOARD, FENCE, G } from '../config';
import { ballTexture } from '../world/textures';

export type MissReason = 'short' | 'long' | 'inOut' | 'airball';

export type BallEvent =
  | { type: 'rim'; strength: number }
  | { type: 'board' }
  | { type: 'score'; swish: boolean }
  | { type: 'miss'; reason: MissReason }
  | { type: 'floor'; speed: number }
  | { type: 'returned' };

/** One ballistic piece of a scripted flight. Events fire when the segment ends. */
export interface Seg {
  p0: THREE.Vector3;
  v0: THREE.Vector3;
  T: number;
  events?: BallEvent[];
}

export type BallState = 'held' | 'flight' | 'loose' | 'return';

const GRAV = new THREE.Vector3(0, -G, 0);

/** Arc from p0 to p1 that peaks at `apex` height. */
export function arcApex(p0: THREE.Vector3, p1: THREE.Vector3, apex: number, events?: BallEvent[]): Seg {
  const top = Math.max(apex, p0.y + 0.02, p1.y + 0.02);
  const vy = Math.sqrt(2 * G * (top - p0.y));
  const T = vy / G + Math.sqrt((2 * (top - p1.y)) / G);
  return {
    p0: p0.clone(),
    v0: new THREE.Vector3((p1.x - p0.x) / T, vy, (p1.z - p0.z) / T),
    T,
    events,
  };
}

/** Arc from p0 to p1 that takes exactly T seconds. */
export function arcTime(p0: THREE.Vector3, p1: THREE.Vector3, T: number, events?: BallEvent[]): Seg {
  const v0 = p1.clone().sub(p0).divideScalar(T).addScaledVector(GRAV, -0.5 * T);
  return { p0: p0.clone(), v0, T, events };
}

export function segEnd(seg: Seg, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(seg.p0).addScaledVector(seg.v0, seg.T).addScaledVector(GRAV, 0.5 * seg.T * seg.T);
}

export function segEndVel(seg: Seg, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(seg.v0).addScaledVector(GRAV, seg.T);
}

export class Ball {
  readonly mesh: THREE.Mesh;
  readonly pos = new THREE.Vector3();
  readonly vel = new THREE.Vector3();
  state: BallState = 'held';
  looseTime = 0;
  onEvent: (e: BallEvent) => void = () => {};

  private segs: Seg[] = [];
  private segI = 0;
  private segT = 0;
  private exitVel: THREE.Vector3 | null = null;
  private axis = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private lastPos = new THREE.Vector3();

  constructor() {
    this.mesh = new THREE.Mesh(
      new THREE.SphereGeometry(BALL_R, 14, 10),
      new THREE.MeshLambertMaterial({ map: ballTexture() }),
    );
    this.mesh.castShadow = true;
  }

  hold(p: THREE.Vector3) {
    this.state = 'held';
    this.vel.subVectors(p, this.pos);
    this.pos.copy(p);
    this.mesh.position.copy(p);
  }

  launch(segs: Seg[], exitVel: THREE.Vector3 | null) {
    this.state = 'flight';
    this.segs = segs;
    this.segI = 0;
    this.segT = 0;
    this.exitVel = exitVel;
    this.pos.copy(segs[0].p0);
  }

  /** Knocked away (steal or block): drop the scripted flight and go free. */
  knockLoose(vel: THREE.Vector3) {
    this.state = 'loose';
    this.segs = [];
    this.vel.copy(vel);
    this.looseTime = 0;
  }

  /** Arcade-style ball return: lob the ball back to the shooter. */
  returnTo(target: THREE.Vector3) {
    const apex = Math.max(this.pos.y, target.y) + 1.1;
    this.launch([arcApex(this.pos, target, apex, [{ type: 'returned' }])], null);
    this.state = 'return';
  }

  update(dt: number) {
    this.lastPos.copy(this.pos);

    if (this.state === 'flight' || this.state === 'return') {
      this.segT += dt;
      while (this.segT >= this.segs[this.segI].T) {
        const seg = this.segs[this.segI];
        this.segT -= seg.T;
        const wasReturn = this.state === 'return';
        for (const e of seg.events ?? []) this.onEvent(e);
        this.segI++;
        if (this.segI >= this.segs.length) {
          segEnd(seg, this.pos);
          if (wasReturn) {
            // The game has taken the ball back by now.
            this.segs = [];
            return;
          }
          this.vel.copy(this.exitVel ?? segEndVel(seg, this.tmp));
          this.state = 'loose';
          this.looseTime = 0;
          this.stepLoose(this.segT);
          this.segT = 0;
          break;
        }
      }
      if (this.state === 'flight' || this.state === 'return') {
        const seg = this.segs[this.segI];
        const t = this.segT;
        this.pos.copy(seg.p0).addScaledVector(seg.v0, t).addScaledVector(GRAV, 0.5 * t * t);
        segEndVel({ ...seg, T: t }, this.vel);
        // Backspin
        this.axis.set(this.vel.z, 0, -this.vel.x);
        if (this.axis.lengthSq() > 1e-4) this.mesh.rotateOnWorldAxis(this.axis.normalize(), -11 * dt);
      }
    } else if (this.state === 'loose') {
      this.looseTime += dt;
      this.stepLoose(dt);
    }

    this.mesh.position.copy(this.pos);
  }

  private stepLoose(dt: number) {
    if (dt <= 0) return;
    this.vel.y -= G * dt;
    this.pos.addScaledVector(this.vel, dt);

    // Floor
    if (this.pos.y < BALL_R) {
      this.pos.y = BALL_R;
      if (this.vel.y < -0.8) {
        this.onEvent({ type: 'floor', speed: -this.vel.y });
        this.vel.y = -this.vel.y * 0.7;
      } else {
        this.vel.y = 0;
      }
      this.vel.x *= 0.92;
      this.vel.z *= 0.92;
    }
    const onFloor = this.pos.y <= BALL_R + 0.01;
    if (onFloor) {
      const f = Math.exp(-1.6 * dt);
      this.vel.x *= f;
      this.vel.z *= f;
      // Roll
      this.axis.set(this.vel.z, 0, -this.vel.x);
      const sp = this.axis.length();
      if (sp > 1e-3) this.mesh.rotateOnWorldAxis(this.axis.divideScalar(sp), (sp / BALL_R) * dt);
    }

    // Backboard (front face only)
    const halfW = BOARD.width / 2;
    if (
      this.vel.z < 0 &&
      this.pos.z < BOARD.front + BALL_R &&
      this.lastPos.z >= BOARD.front + BALL_R - 0.05 &&
      Math.abs(this.pos.x) < halfW + BALL_R &&
      this.pos.y > BOARD.bottom - BALL_R &&
      this.pos.y < BOARD.bottom + BOARD.height + BALL_R
    ) {
      this.pos.z = BOARD.front + BALL_R;
      this.vel.z = -this.vel.z * 0.6;
      this.onEvent({ type: 'board' });
    }

    // Fence
    const bounce = (v: number) => -v * 0.45;
    if (this.pos.x < FENCE.minX + BALL_R) {
      this.pos.x = FENCE.minX + BALL_R;
      this.vel.x = bounce(this.vel.x);
    } else if (this.pos.x > FENCE.maxX - BALL_R) {
      this.pos.x = FENCE.maxX - BALL_R;
      this.vel.x = bounce(this.vel.x);
    }
    if (this.pos.z < FENCE.minZ + BALL_R) {
      this.pos.z = FENCE.minZ + BALL_R;
      this.vel.z = bounce(this.vel.z);
    } else if (this.pos.z > FENCE.maxZ - BALL_R) {
      this.pos.z = FENCE.maxZ - BALL_R;
      this.vel.z = bounce(this.vel.z);
    }
  }
}

/** Little glowing squares that trail the ball while the shooter is on fire. */
export class FireTrail {
  readonly group = new THREE.Group();
  private parts: { mesh: THREE.Mesh; life: number; vel: THREE.Vector3 }[] = [];
  private next = 0;

  constructor(count = 48) {
    const geo = new THREE.BoxGeometry(0.09, 0.09, 0.09);
    for (let i = 0; i < count; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff8a2a,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.group.add(mesh);
      this.parts.push({ mesh, life: 0, vel: new THREE.Vector3() });
    }
  }

  emit(at: THREE.Vector3, n = 2) {
    for (let i = 0; i < n; i++) {
      const p = this.parts[this.next];
      this.next = (this.next + 1) % this.parts.length;
      p.life = 0.45;
      p.mesh.visible = true;
      p.mesh.position.copy(at).add(new THREE.Vector3((Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.16, (Math.random() - 0.5) * 0.16));
      p.vel.set((Math.random() - 0.5) * 0.4, 0.6 + Math.random() * 0.6, (Math.random() - 0.5) * 0.4);
    }
  }

  update(dt: number) {
    for (const p of this.parts) {
      if (p.life <= 0) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.mesh.visible = false;
        continue;
      }
      p.mesh.position.addScaledVector(p.vel, dt);
      const t = p.life / 0.45;
      p.mesh.scale.setScalar(0.4 + t);
      const mat = p.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = t;
      mat.color.setHSL(0.03 + 0.09 * t, 1, 0.55);
    }
  }
}
