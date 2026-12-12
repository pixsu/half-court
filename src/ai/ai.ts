import * as THREE from 'three';
import type { Ball } from '../ball/ball';
import { PLAY, RIM_CENTER, THREE_PT, clamp, distToRim } from '../config';
import type { FinishKind } from '../player/finish';
import type { MoveCmd, MoveKind } from '../player/moves';
import type { Player } from '../player/player';
import { GREEN_CENTER } from '../shot/shot';

export type Difficulty = 'easy' | 'normal' | 'hard';

interface Level {
  /** Spread of the CPU's release timing around the green (lower = more accurate). */
  sigma: number;
  /** Seconds between defensive re-reads of the ball handler. */
  react: number;
  speed: number;
  /** Chance the CPU picks a 2-point spot. */
  twoPt: number;
  /** Steal attempts per second when close to your dribble. */
  stealRate: number;
  /** Steal success when its hand reaches the ball. */
  stealSuccess: number;
  /** Chance it tries to block a given wind-up it's close to. */
  blockChance: number;
  /** How well it times the jump (spread around the ideal moment). */
  blockSpread: number;
  /** Chance a good dribble move up close drops it to the floor. */
  ankleChance: number;
  /** Chance it uses a dribble move when you're in its way. */
  crossRate: number;
  /** How quickly it learns a move you keep repeating (0 = never). */
  learn: number;
  /** Dribble moves it knows, and how often it picks each. */
  moves: Partial<Record<MoveKind, number>>;
  /** Chance it attacks the rim instead of looking for a jumper. */
  drive: number;
  /** Chance a drive with a clear path is a dunk (a layup otherwise). */
  dunk: number;
  /** Chance it goes up to contest you at the rim. */
  rimContest: number;
  /** 0..1: how far it drops back to protect the rim once it expects drives. */
  sag: number;
  /** How much a good contest throws off its release (added spread when smothered). */
  rattle: number;
  /** Seconds it stays stuck behind you after a miss, when you have the inside position. */
  boxedOut: number;
}

export const LEVELS: Record<Difficulty, Level> = {
  easy: {
    sigma: 0.21, react: 0.34, speed: 0.8, twoPt: 0.3,
    stealRate: 0.35, stealSuccess: 0.3, blockChance: 0.3, blockSpread: 0.16, ankleChance: 0.24, crossRate: 0.25,
    learn: 0.12, moves: { cross: 1 }, drive: 0.2, dunk: 0.15, rimContest: 0.35, sag: 0.45, rattle: 0.32, boxedOut: 0.9,
  },
  normal: {
    sigma: 0.155, react: 0.22, speed: 0.9, twoPt: 0.4,
    stealRate: 0.6, stealSuccess: 0.4, blockChance: 0.5, blockSpread: 0.11, ankleChance: 0.15, crossRate: 0.45,
    learn: 0.22, moves: { cross: 3, behind: 1, hesi: 1 }, drive: 0.35, dunk: 0.5, rimContest: 0.6, sag: 0.75, rattle: 0.4, boxedOut: 0.7,
  },
  hard: {
    sigma: 0.105, react: 0.13, speed: 1.0, twoPt: 0.5,
    stealRate: 0.9, stealSuccess: 0.5, blockChance: 0.68, blockSpread: 0.07, ankleChance: 0.1, crossRate: 0.65,
    learn: 0.34, moves: { cross: 3, behind: 2, hesi: 2, stepback: 2, spin: 2 }, drive: 0.55, dunk: 0.9, rimContest: 0.9, sag: 0.95, rattle: 0.5, boxedOut: 0.5,
  },
};

/** What the CPU can see each frame. */
export interface AiView {
  live: boolean;
  /** Practice defender: stays in front of you but never steals or blocks. */
  passive: boolean;
  iHaveBall: boolean;
  oppHasBall: boolean;
  needsClear: boolean;
  shotClock: number;
  ballInFlight: boolean;
  ballLoose: boolean;
  /** It missed and you were between it and the rim. */
  boxedOut: boolean;
  oppWindingUp: boolean;
  /** Your shot meter while you wind up (0 otherwise). */
  oppMeter: number;
  /** Your shot just left your hands. */
  oppShotJustLeft: boolean;
  /** You're in the air on the way to the rim with the ball. */
  oppAtRim: FinishKind | null;
  ball: Ball;
  /** Closest walkable point to the ball. */
  ballReach: THREE.Vector3;
}

const ONE_PT_SPOTS: [number, number][] = [
  [0, 5.8],
  [2.8, 4.5],
  [-2.8, 4.5],
  [3.6, 2.3],
  [-3.6, 2.3],
  [1.8, 3.4],
  [-1.8, 3.4],
  [0, 4.2],
];

const TWO_PT_SPOTS: [number, number][] = [
  [0, 8.7],
  [4.9, 7.1],
  [-4.9, 7.1],
  [6.9, 1.5],
  [-6.9, 1.5],
  [6.25, 5.0],
  [-6.25, 5.0],
];

function randn() {
  // Box-Muller
  const u = 1 - Math.random();
  const v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/**
 * The CPU opponent. It drives its Player with the same move vector and shot
 * meter the user has, so it plays by the same rules.
 */
export class Ai {
  readonly move = { x: 0, y: 0 };
  /** Set for one frame when the CPU wants to start a shot. */
  wantShoot = false;
  /** Meter value where the CPU will let go. */
  targetM = GREEN_CENTER;
  /** One-frame action requests, read by the game. */
  wantSteal = false;
  wantBlock = false;
  wantMove: MoveCmd | null = null;

  private level: Level = LEVELS.normal;
  private spot = new THREE.Vector3();
  private hasSpot = false;
  private settleT = 0;
  private settling = false;
  private rethinkT = 0;
  /** Seconds with the ball this possession, and how often it had to re-route. */
  private possT = 0;
  private reroutes = 0;
  private patience = 4;
  private reactT = 0;
  private defTarget = new THREE.Vector3();
  private stealCD = 0;
  /** Off balance after biting on a dribble move, drifting the wrong way. */
  private shakenT = 0;
  private biteDir = new THREE.Vector3();
  /** How used to each of your moves it is. Fades when you stop using them. */
  private seen: Record<MoveKind, number> = { cross: 0, behind: 0, hesi: 0, stepback: 0, spin: 0 };
  /** It just read your move: reach for the ball right away. */
  private pounceT = 0;
  private afterMove: 'shoot' | null = null;
  /** Attacking the rim this possession, and whether it would dunk. */
  private driving = false;
  dunks = false;
  private wasAtRim = false;
  /** 0..1: how much it expects you to drive (grows with drives, shrinks with jumpers). */
  private rimFear = 0;
  private rimJumpT = 9;
  private wasOppWinding = false;
  private blockPlanned = false;
  private blockAt = 0.4;
  private crossT = 0;
  private crossCD = 0;
  private crossDir = new THREE.Vector3();
  private tmp = new THREE.Vector3();

  constructor(
    private me: Player,
    private opp: Player,
  ) {}

  setDifficulty(d: Difficulty) {
    this.level = LEVELS[d];
    this.me.speedMul = this.level.speed;
  }

  /** Call when the CPU gets the ball (check, rebound, steal). */
  onPossession() {
    this.hasSpot = false;
    this.settling = false;
    this.wantShoot = false;
    this.crossT = 0;
    this.afterMove = null;
    this.possT = 0;
    this.reroutes = 0;
    this.patience = 3 + Math.random() * 3;
  }

  /** Extra room (m) it gives you at the check once you keep driving. */
  get dropBack() {
    return this.sitting * 3.2;
  }

  /** 0..1: how much it's sitting on the drive. */
  get sitting() {
    return this.rimFear * this.level.sag;
  }

  get isShaken() {
    return this.shakenT > 0.05;
  }

  get stealSuccess() {
    return this.level.stealSuccess;
  }

  get ankleChance() {
    return this.level.ankleChance;
  }

  /** A new game: forget everything it learned about your moves. */
  forget() {
    for (const k of Object.keys(this.seen) as MoveKind[]) this.seen[k] = 0;
    this.shakenT = this.pounceT = this.rimFear = 0;
  }

  /** You went up for a shot: at the rim, or a jumper. It guards what you keep doing. */
  sawShot(atRim: boolean) {
    this.rimFear = clamp(this.rimFear + (atRim ? 0.3 : -0.3), 0, 1);
  }

  /** Does it see this move coming? Repeating a move makes that more and more likely. */
  reads(kind: MoveKind): boolean {
    const chance = Math.min(0.85, this.seen[kind] * this.level.learn);
    this.seen[kind] += 1;
    return Math.random() < chance;
  }

  /** It bit on your move: off balance for `t` seconds, leaning toward `dir`. */
  shake(t: number, dir: THREE.Vector3) {
    this.shakenT = Math.max(this.shakenT, t);
    this.reactT = Math.max(this.reactT, t);
    this.pounceT = 0;
    this.biteDir.copy(dir);
  }

  /** It read your move: stay with you and go for the ball. */
  pounce() {
    this.reactT = 0;
    this.pounceT = 0.45;
  }

  /** Called when the CPU starts its wind-up: decide how well it will time it. */
  pickRelease() {
    this.targetM = clamp(GREEN_CENTER + randn() * this.level.sigma, 0.05, 1.05);
  }

  /** How far off its release ends up with a hand in its face. `contest`: 0..1. */
  rattle(contest: number) {
    return randn() * this.level.rattle * contest;
  }

  update(dt: number, v: AiView) {
    this.wantShoot = this.wantSteal = this.wantBlock = false;
    this.wantMove = null;
    this.move.x = this.move.y = 0;
    this.stealCD = Math.max(0, this.stealCD - dt);
    this.crossCD = Math.max(0, this.crossCD - dt);
    this.pounceT = Math.max(0, this.pounceT - dt);
    // Familiarity halves about every 9 seconds.
    const fade = Math.exp(-dt * 0.077);
    for (const k in this.seen) this.seen[k as MoveKind] *= fade;
    if (this.shakenT > 0) {
      this.shakenT -= dt;
      this.move.x = this.biteDir.x * 0.4;
      this.move.y = -this.biteDir.z * 0.4;
      this.wasOppWinding = v.oppWindingUp;
      return;
    }

    if (v.iHaveBall) {
      this.me.lookTarget = null;
      if (v.live) this.offense(dt, v);
      return;
    }
    if (v.oppHasBall) {
      this.me.lookTarget = this.opp.pos;
      if (v.live) this.defense(dt, v);
      return;
    }
    this.me.lookTarget = null;
    this.wasOppWinding = false;
    if (v.ballInFlight || v.ballLoose) {
      this.rebound(v);
      // You have the inside position, so it has to fight its way around you first.
      if (v.boxedOut && (v.ballInFlight || v.ball.looseTime < this.level.boxedOut)) {
        this.move.x *= 0.3;
        this.move.y *= 0.3;
      }
    }
  }

  // ------------------------------------------------------------ offense

  private offense(dt: number, v: AiView) {
    const pos = this.me.pos;

    if (v.needsClear) {
      // Dribble straight out past the arc.
      const away = this.tmp.set(pos.x - RIM_CENTER.x, 0, pos.z - RIM_CENTER.z);
      if (away.lengthSq() < 1e-3) away.set(0, 0, 1);
      away.normalize().multiplyScalar(THREE_PT.radius + 0.9);
      const target = away.add(new THREE.Vector3(RIM_CENTER.x, 0, RIM_CENTER.z));
      target.x = clamp(target.x, PLAY.minX + 0.3, PLAY.maxX - 0.3);
      target.z = clamp(target.z, THREE_PT.cornerZ + 0.5, PLAY.maxZ - 0.3);
      this.steer(target, 0.3);
      return;
    }

    if (this.me.dribble) return; // let the move play out
    if (v.shotClock < 2.3 || this.afterMove === 'shoot') {
      this.afterMove = null;
      this.wantShoot = true;
      return;
    }
    this.possT += dt;

    if (!this.hasSpot) this.pickSpot();

    if (this.settling) {
      this.settleT -= dt;
      if (this.settleT <= 0) this.wantShoot = true;
      return;
    }

    if (this.driving && distToRim(pos.x, pos.z) < 2.5) {
      const sp = Math.hypot(this.me.vel.x, this.me.vel.z);
      const toward = (this.me.vel.x * (RIM_CENTER.x - pos.x) + this.me.vel.z * (RIM_CENTER.z - pos.z)) / (distToRim(pos.x, pos.z) || 1);
      // Keep leaning into it so the game sees a drive, not a pull-up.
      this.steer(this.spot, 0.1);
      if (sp > 2 && toward > 1.8) this.wantShoot = true;
      if (this.wantShoot) return;
    }

    const d = Math.hypot(this.spot.x - pos.x, this.spot.z - pos.z);
    // Don't dance forever: take what the defense gives.
    if (d < 0.4 || this.possT > this.patience) {
      this.startSettle();
      return;
    }

    this.rethinkT -= dt;
    if (this.rethinkT <= 0) {
      this.rethinkT = 0.6 + Math.random() * 0.4;
      const dOpp = Math.hypot(this.opp.pos.x - pos.x, this.opp.pos.z - pos.z);
      if (this.defenderInLane() && dOpp < 1.7 && this.crossCD <= 0 && Math.random() < this.level.crossRate) {
        // Shake the defender with a move and burst to the side.
        const tx = this.spot.x - pos.x;
        const tz = this.spot.z - pos.z;
        const sgn = Math.random() < 0.5 ? 1 : -1;
        this.crossDir.set(-tz * sgn, 0, tx * sgn).normalize().addScaledVector(this.tmp.set(tx, 0, tz).normalize(), 0.6).normalize();
        this.crossT = 0.45;
        this.crossCD = 1.6;
        const kind = this.pickMove(dOpp);
        this.wantMove = { kind, dir: this.crossDir.x < 0 ? -1 : 1 };
        if (kind === 'hesi') this.crossDir.set(tx, 0, tz).normalize();
        if (kind === 'stepback') {
          // Shoot off the step-back.
          this.crossT = 0;
          this.afterMove = 'shoot';
        }
      } else if (this.defenderInLane() && Math.random() < 0.6) {
        // Pull up if already close or it has re-routed enough, otherwise go somewhere else.
        this.reroutes++;
        if (d < 2.4 || this.reroutes >= 2) {
          this.startSettle();
          return;
        }
        this.pickSpot();
      }
    }
    if (this.crossT > 0) {
      this.crossT -= dt;
      this.move.x = this.crossDir.x;
      this.move.y = -this.crossDir.z;
      return;
    }
    this.steer(this.spot, 0.6);
  }

  private pickMove(dOpp: number): MoveKind {
    const opts = (Object.entries(this.level.moves) as [MoveKind, number][]).filter(([k]) => k !== 'spin' || dOpp < 1.1);
    let r = Math.random() * opts.reduce((a, [, w]) => a + w, 0);
    for (const [k, w] of opts) {
      r -= w;
      if (r <= 0) return k;
    }
    return 'cross';
  }

  private startSettle() {
    this.settling = true;
    this.settleT = 0.12 + Math.random() * 0.5;
  }

  private pickSpot() {
    this.driving = Math.random() < this.level.drive;
    this.dunks = Math.random() < this.level.dunk;
    if (this.driving) {
      this.spot.set((Math.random() - 0.5) * 0.8, 0, RIM_CENTER.z + 0.6);
      this.hasSpot = true;
      this.settling = false;
      return;
    }
    const list = Math.random() < this.level.twoPt ? TWO_PT_SPOTS : ONE_PT_SPOTS;
    const [x, z] = list[(Math.random() * list.length) | 0];
    this.spot.set(x + (Math.random() - 0.5) * 0.8, 0, z + (Math.random() - 0.5) * 0.8);
    this.spot.x = clamp(this.spot.x, PLAY.minX + 0.2, PLAY.maxX - 0.2);
    this.hasSpot = true;
    this.settling = false;
  }

  /** Is the defender standing between the CPU and its spot? */
  private defenderInLane(): boolean {
    const p = this.me.pos;
    const toSpot = this.tmp.set(this.spot.x - p.x, 0, this.spot.z - p.z);
    const len = toSpot.length();
    if (len < 1e-3) return false;
    toSpot.divideScalar(len);
    const ox = this.opp.pos.x - p.x;
    const oz = this.opp.pos.z - p.z;
    const along = ox * toSpot.x + oz * toSpot.z;
    const across = Math.abs(ox * toSpot.z - oz * toSpot.x);
    return along > 0 && along < Math.min(len, 2.2) && across < 0.8;
  }

  // ------------------------------------------------------------ defense

  private defense(dt: number, v: AiView) {
    this.reactT -= dt;
    // A wind-up it has decided to challenge gets an instant close-out.
    if (v.oppWindingUp && this.blockPlanned) this.reactT = 0;
    if (this.reactT <= 0) {
      this.reactT = this.level.react * (0.7 + Math.random() * 0.6);
      const h = this.opp.pos;
      const toRim = this.tmp.set(RIM_CENTER.x - h.x, 0, RIM_CENTER.z - h.z);
      const dist = toRim.length();
      if (dist > 1e-3) toRim.divideScalar(dist);
      // Sag off a shooter who is far out (or still has to clear), close out on a wind-up.
      let gap = clamp(distToRim(h.x, h.z) - 6.4, 1.05, 3.2);
      // If you live at the rim it backs off and gives you the jumper.
      const home = Math.max(gap, dist - 2.1);
      gap += (home - gap) * this.rimFear * this.level.sag;
      const drive = this.opp.vel.x * toRim.x + this.opp.vel.z * toRim.z;
      this.defTarget.copy(h);
      if (v.oppWindingUp) gap = this.blockPlanned ? 0.6 : 0.75;
      else if (drive > 2.2) {
        // You're attacking: beat you to the spot instead of chasing.
        this.reactT *= 0.5;
        this.defTarget.addScaledVector(this.opp.vel, 0.22);
        gap = Math.max(gap, 1.15);
        // Already beaten: forget your hip and run to the front of the rim.
        const beaten = distToRim(this.me.pos.x, this.me.pos.z) > dist - 0.3;
        if (beaten) gap = Math.max(gap, dist - 1.2);
      }
      this.defTarget.addScaledVector(toRim, Math.min(gap, Math.max(dist - 0.8, 0.5)));
    }
    this.steer(this.defTarget, 0.25);

    if (v.passive) return;
    this.contestRim(dt, v);
    if (v.oppAtRim) return;
    const d = Math.hypot(this.opp.pos.x - this.me.pos.x, this.opp.pos.z - this.me.pos.z);

    // Blocks: decide once per wind-up, then jump when the meter gets there.
    if (v.oppWindingUp && !this.wasOppWinding) {
      this.blockPlanned = d < 2.0 && Math.random() < this.level.blockChance;
      // The ideal jump is ~0.3 s before a green release (meter ≈ 0.72 → 0.35).
      this.blockAt = clamp(0.36 + randn() * this.level.blockSpread, 0.1, 0.95);
    }
    this.wasOppWinding = v.oppWindingUp;
    if (v.oppWindingUp && this.blockPlanned && v.oppMeter >= this.blockAt) {
      this.blockPlanned = false;
      if (d < 1.35) this.wantBlock = true;
      return;
    }

    // Steals: reach in now and then when close to the dribble.
    // Only reach when the dribble is actually within reach (not on a blow-by).
    // Expecting a drive, it stays down instead of gambling.
    const eager = (this.pounceT > 0 ? 8 : this.opp.tired ? 2 : 1) * (1 - 0.8 * this.sitting);
    if (!v.oppWindingUp && this.stealCD <= 0 && d < 1.45 && Math.random() < this.level.stealRate * 2.5 * eager * dt) {
      const reach = this.me.reachPoint(this.tmp);
      // Where the ball will be when the swipe lands (~0.1 s), vs. where the lunge reaches.
      const bx = v.ball.pos.x + this.opp.vel.x * 0.1;
      const bz = v.ball.pos.z + this.opp.vel.z * 0.1;
      if (Math.hypot(reach.x - bx, reach.z - bz) < 0.75) {
        this.wantSteal = true;
        this.stealCD = 1.1;
      } else {
        this.stealCD = 0.15; // look again shortly
      }
    }
  }

  /** You took off: get between you and the rim, and maybe go up with you. */
  private contestRim(dt: number, v: AiView) {
    if (!v.oppAtRim) {
      this.wasAtRim = false;
      return;
    }
    const h = this.opp.pos;
    if (!this.wasAtRim) {
      this.wasAtRim = true;
      const d = Math.hypot(h.x - this.me.pos.x, h.z - this.me.pos.z);
      const goes = d < 2.4 && Math.random() < this.level.rimContest + this.rimFear * 0.2;
      // Reacting late is how you end up on a poster.
      this.rimJumpT = goes ? this.level.react * (0.2 + Math.random()) : 9;
    }
    this.move.x = this.move.y = 0;
    this.tmp.set(h.x - RIM_CENTER.x, 0, h.z - RIM_CENTER.z);
    const l = this.tmp.length() || 1;
    this.tmp.multiplyScalar(0.75 / l);
    this.tmp.set(RIM_CENTER.x + this.tmp.x, 0, RIM_CENTER.z + this.tmp.z);
    this.steer(this.tmp, 0.1);
    this.rimJumpT -= dt;
    if (this.rimJumpT <= 0) {
      this.rimJumpT = 9;
      this.wantBlock = true;
    }
  }

  // ------------------------------------------------------------ rebounds

  private rebound(v: AiView) {
    const b = v.ball;
    if (v.ballLoose) {
      // Run to where the ball is heading (or the closest spot we can reach).
      const resting = b.vel.lengthSq() < 0.25;
      if (resting) this.tmp.copy(v.ballReach);
      else {
        // Farther ahead the farther away it is, to cut the ball off.
        const look = clamp(Math.hypot(b.pos.x - this.me.pos.x, b.pos.z - this.me.pos.z) / 5.2, 0.15, 0.9);
        this.tmp.set(b.pos.x + b.vel.x * look, 0, b.pos.z + b.vel.z * look);
      }
      this.steer(this.tmp, 0.05);
    } else {
      // Crash the glass: get near the rim on this side of the court.
      const s = this.me.pos;
      const dir = this.tmp.set(s.x - RIM_CENTER.x, 0, s.z - RIM_CENTER.z);
      if (dir.lengthSq() < 1e-3) dir.set(0, 0, 1);
      dir.normalize().multiplyScalar(1.7).add(new THREE.Vector3(RIM_CENTER.x, 0, RIM_CENTER.z));
      this.steer(dir, 0.3);
    }
  }

  private steer(target: THREE.Vector3, arrive: number) {
    const dx = target.x - this.me.pos.x;
    const dz = target.z - this.me.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < arrive) return;
    const s = Math.min(1, (d - arrive) / 0.7 + 0.25);
    this.move.x = (dx / d) * s;
    this.move.y = (-dz / d) * s;
  }
}
