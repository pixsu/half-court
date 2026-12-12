import * as THREE from 'three';
import { RIM_CENTER, clamp, clampToCourt } from '../config';

/** How a drive ends at the rim. */
export type FinishKind = 'dunk' | 'layup';
export type DunkStyle = 'one' | 'two' | 'spin360';

/** Farthest takeoff (m from the rim's center) for each finish. */
export const DUNK_RANGE = 2.9;
export const LAYUP_RANGE = 2.7;
export const DUNK_ENERGY = 45;
/** A dunker starts the next possession still catching their breath. */
export const AFTER_DUNK_ENERGY = 40;
/** How high the dunker's feet get (m), at the slam and while hanging. */
export const DUNK_LIFT = 0.98;
export const HANG_LIFT = 0.84;
export const HANG_MAX = 0.8;
const HANG_MIN = 0.14;
const LAYUP_LIFT = 0.5;
const LAYUP_TIME = 0.62;
/** Body distance from the rim's center when the ball goes down. */
const SLAM_GAP = 0.45;

const GROUND_G = 9.8;

/**
 * One trip to the rim and back: fly -> (dunks: hang) -> drop.
 * Paths bend around to the front of the rim so nobody flies through the backboard.
 */
export class Finish {
  phase: 'fly' | 'hang' | 'drop' = 'fly';
  t = 0;
  readonly time: number;
  lift = 0;
  /** Set on the frame the dunk reaches the rim; the game reads and clears it. */
  slamNow = false;
  /** Keep hanging while this is true (up to HANG_MAX). */
  holdOn = false;
  /** Got blocked: stumbles on landing. */
  stuffed = false;
  done = false;
  private from = new THREE.Vector3();
  private bend = new THREE.Vector3();
  private to = new THREE.Vector3();
  private land = new THREE.Vector3();
  private dropFrom = new THREE.Vector3();
  private dropLift = 0;
  /** Horizontal direction from the rim out to the player. */
  readonly out = new THREE.Vector3();

  constructor(
    readonly kind: FinishKind,
    start: THREE.Vector3,
    /** Dunks: how it's finished. */
    readonly style: DunkStyle,
    /** +1 right hand, -1 left hand. */
    readonly hand: number,
    /** 360s: which way to turn. */
    readonly turn: number,
    /** Over 1: a slower flight (the CPU's, so you can see it coming). */
    slow = 1,
  ) {
    this.from.copy(start).setY(0);
    const rx = start.x - RIM_CENTER.x;
    const rz = start.z - RIM_CENTER.z;
    const d = Math.hypot(rx, rz);
    // Come in from at least 35 degrees in front of the board's plane.
    const ang = clamp(Math.atan2(rx, rz), -0.96, 0.96);
    this.out.set(Math.sin(ang), 0, Math.cos(ang));
    const rim = new THREE.Vector3(RIM_CENTER.x, 0, RIM_CENTER.z);

    if (kind === 'dunk') {
      this.to.copy(rim).addScaledVector(this.out, SLAM_GAP);
      this.time = clamp((d - SLAM_GAP) / 5.6, 0.36, 0.54) * slow;
    } else {
      // A layup drifts forward and stops short of the rim.
      const gap = Math.max(0.85, d - 1.9);
      this.to.copy(rim).addScaledVector(this.out, Math.min(gap, Math.max(d, 0.85)));
      this.time = LAYUP_TIME;
    }
    this.bend.copy(this.to).addScaledVector(this.out, Math.min(0.9, d * 0.35));
    this.land.copy(this.to).addScaledVector(this.out, kind === 'dunk' ? 0.4 : 0.1);
    clampToCourt(this.land);
  }

  /** 0..1 through the flight. */
  get u() {
    return clamp(this.t / this.time, 0, 1);
  }

  /** Advance and write the player's ground position. */
  update(dt: number, pos: THREE.Vector3, vel: THREE.Vector3) {
    this.t += dt;
    if (this.phase === 'fly') {
      const u = this.u;
      const a = (1 - u) * (1 - u);
      const b = 2 * u * (1 - u);
      const c = u * u;
      const px = pos.x;
      const pz = pos.z;
      pos.set(
        this.from.x * a + this.bend.x * b + this.to.x * c,
        0,
        this.from.z * a + this.bend.z * b + this.to.z * c,
      );
      if (dt > 0) vel.set((pos.x - px) / dt, 0, (pos.z - pz) / dt);
      if (this.kind === 'dunk') this.lift = DUNK_LIFT * (1 - (1 - u) * (1 - u));
      else this.lift = 4 * LAYUP_LIFT * u * (1 - u);
      if (u >= 1) {
        vel.set(0, 0, 0);
        this.t = 0;
        if (this.kind === 'dunk') {
          this.phase = 'hang';
          this.slamNow = true;
        } else {
          this.startDrop(pos);
        }
      }
    } else if (this.phase === 'hang') {
      this.lift += (HANG_LIFT - this.lift) * (1 - Math.exp(-14 * dt));
      if ((this.t > HANG_MIN && !this.holdOn) || this.t > HANG_MAX) this.startDrop(pos);
    } else {
      this.lift = this.dropLift - 0.5 * GROUND_G * this.t * this.t;
      const k = this.dropLift > 0.02 ? clamp(this.t / Math.sqrt((2 * this.dropLift) / GROUND_G), 0, 1) : 1;
      pos.lerpVectors(this.dropFrom, this.land, k);
      vel.set(0, 0, 0);
      if (this.lift <= 0) {
        this.lift = 0;
        this.done = true;
      }
    }
  }

  /** Let go of the rim, or get knocked out of the air. */
  startDrop(pos: THREE.Vector3) {
    this.phase = 'drop';
    this.t = 0;
    this.dropFrom.copy(pos);
    this.dropLift = this.lift;
  }
}
