import * as THREE from 'three';
import { BALL_R, BOARD, RIM_CENTER, RIM_R, RIM_Y, clamp, lerp } from '../config';
import { arcApex, arcTime, segEndVel, type MissReason, type Seg } from '../ball/ball';

/** Seconds for the meter to fill from empty to full. */
export const FILL_TIME = 0.8;
/** How long you can hold past full before the shot fires on its own (very late). */
export const OVERHOLD_LIMIT = 0.18;
/** Middle of the green window on the meter (0..1). */
export const GREEN_CENTER = 0.72;

export type Timing =
  | 'perfect'
  | 'slightlyEarly'
  | 'slightlyLate'
  | 'early'
  | 'late'
  | 'veryEarly'
  | 'veryLate';

export type Outcome = 'swish' | 'rimIn' | 'rimOut' | 'frontRim' | 'backRim' | 'longBoard' | 'airball';

export const TIMING_LABEL: Record<Timing, string> = {
  perfect: 'PERFECT',
  slightlyEarly: 'SLIGHTLY EARLY',
  slightlyLate: 'SLIGHTLY LATE',
  early: 'EARLY',
  late: 'LATE',
  veryEarly: 'WAY EARLY',
  veryLate: 'WAY LATE',
};

export const MISS_LABEL: Record<MissReason, string> = {
  short: 'SHORT',
  long: 'LONG',
  inOut: 'IN & OUT',
  airball: 'AIRBALL!',
};

/** The green window shrinks the farther you are from the rim. */
export function greenWidth(dist: number, onFire: boolean): number {
  const t = clamp((dist - 1.5) / 6.5, 0, 1);
  const w = lerp(0.2, 0.085, t);
  return onFire ? w * 1.35 : w;
}

/** Turns where the meter was released into a timing grade and a result. */
export function judge(m: number, width: number, rand: () => number = Math.random): { timing: Timing; outcome: Outcome } {
  const e = m - GREEN_CENTER;
  const ae = Math.abs(e);
  const half = width / 2;
  const early = e < 0;

  if (ae <= half) return { timing: 'perfect', outcome: 'swish' };

  if (ae <= half + 0.07) {
    const r = rand();
    return {
      timing: early ? 'slightlyEarly' : 'slightlyLate',
      outcome: r < 0.6 ? 'rimIn' : 'rimOut',
    };
  }

  if (ae <= half + 0.2) {
    const r = rand();
    if (r < 0.15) return { timing: early ? 'early' : 'late', outcome: 'rimIn' };
    if (early) return { timing: 'early', outcome: 'frontRim' };
    return { timing: 'late', outcome: r < 0.6 ? 'backRim' : 'longBoard' };
  }

  return early ? { timing: 'veryEarly', outcome: 'airball' } : { timing: 'veryLate', outcome: 'longBoard' };
}

export interface ShotPlan {
  segs: Seg[];
  /** Velocity once the scripted part is over; null keeps the last arc's velocity. */
  exitVel: THREE.Vector3 | null;
  made: boolean;
}

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/**
 * Builds the scripted flight for an outcome. Results are decided up front,
 * then a believable path is drawn to match.
 *
 * The arc is higher the longer the button was held: early releases come out
 * flat, late ones come out as rainbows.
 */
export function planShot(release: THREE.Vector3, m: number, outcome: Outcome, rand: () => number = Math.random): ShotPlan {
  const C = RIM_CENTER;
  const dir = v(C.x - release.x, 0, C.z - release.z);
  const dist = dir.length();
  if (dist < 1e-3) dir.set(0, 0, -1);
  else dir.divideScalar(dist);
  const side = v(-dir.z, 0, dir.x); // perpendicular, horizontal

  const apex = Math.max(release.y, RIM_Y) + 0.65 + dist * 0.12 + (clamp(m, 0, 1.1) - GREEN_CENTER) * 2.2;

  const edge = (sign: number, lift = 0.1, along = RIM_R - 0.03) =>
    C.clone().addScaledVector(dir, sign * along).setY(RIM_Y + lift);

  // Through the net and out the bottom, nudged back toward the shooter.
  const dropThrough = (from: THREE.Vector3, swish: boolean): Seg =>
    arcTime(from, from.clone().addScaledVector(dir, -0.06).setY(RIM_Y - 0.58), swish ? 0.24 : 0.3);
  const afterNet = () => dir.clone().multiplyScalar(-0.7).add(side.clone().multiplyScalar((rand() - 0.5) * 0.6)).setY(-1.8);

  switch (outcome) {
    case 'swish': {
      const into = C.clone().setY(RIM_Y + 0.01);
      const a = arcApex(release, into, Math.max(apex, RIM_Y + 0.6), [{ type: 'score', swish: true }]);
      return { segs: [a, dropThrough(into, true)], exitVel: afterNet(), made: true };
    }

    case 'rimIn': {
      const sign = rand() < 0.5 ? -1 : 1; // front or back rim first
      const first = edge(sign);
      const segs: Seg[] = [arcApex(release, first, Math.max(apex, RIM_Y + 0.6), [{ type: 'rim', strength: 0.45 }])];
      let from = first;
      if (rand() < 0.45) {
        // Rattles to the other side first.
        const other = edge(-sign, 0.08);
        segs.push(arcApex(from, other, RIM_Y + 0.32 + rand() * 0.15, [{ type: 'rim', strength: 0.3 }]));
        from = other;
      }
      const into = C.clone().addScaledVector(side, (rand() - 0.5) * 0.06).setY(RIM_Y + 0.01);
      segs.push(arcApex(from, into, RIM_Y + 0.22 + rand() * 0.12, [{ type: 'score', swish: false }]));
      segs.push(dropThrough(into, false));
      return { segs, exitVel: afterNet(), made: true };
    }

    case 'rimOut': {
      const sign = rand() < 0.5 ? -1 : 1;
      const first = edge(sign);
      const ang = (rand() - 0.5) * 2.2;
      const outDir = dir.clone().multiplyScalar(-sign).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
      const lip = C.clone().addScaledVector(outDir, RIM_R - 0.02).setY(RIM_Y + 0.1);
      const segs: Seg[] = [
        arcApex(release, first, Math.max(apex, RIM_Y + 0.6), [{ type: 'rim', strength: 0.55 }]),
        arcApex(first, lip, RIM_Y + 0.36 + rand() * 0.12, [
          { type: 'rim', strength: 0.4 },
          { type: 'miss', reason: 'inOut' },
        ]),
      ];
      const exit = outDir.multiplyScalar(1.8 + rand() * 0.8).setY(2.0 + rand() * 0.8);
      return { segs, exitVel: exit, made: false };
    }

    case 'frontRim': {
      const front = edge(-1, 0.08, RIM_R + 0.04);
      const segs = [
        arcApex(release, front, Math.max(apex, RIM_Y + 0.35), [
          { type: 'rim', strength: 0.9 },
          { type: 'miss', reason: 'short' },
        ]),
      ];
      const exit = dir
        .clone()
        .multiplyScalar(-(2.0 + rand()))
        .addScaledVector(side, (rand() - 0.5) * 1.6)
        .setY(2.2 + rand() * 0.8);
      return { segs, exitVel: exit, made: false };
    }

    case 'backRim': {
      const back = edge(1, 0.1, RIM_R - 0.01);
      const segs = [
        arcApex(release, back, Math.max(apex, RIM_Y + 0.8), [
          { type: 'rim', strength: 1 },
          { type: 'miss', reason: 'long' },
        ]),
      ];
      const exit = dir
        .clone()
        .multiplyScalar(-(1.2 + rand()))
        .addScaledVector(side, (rand() - 0.5) * 1.8)
        .setY(3.6 + rand() * 1.2);
      return { segs, exitVel: exit, made: false };
    }

    case 'longBoard': {
      // Shots from a sharp side angle can't reach the board face; use the back rim.
      if (dir.z > -0.3) return planShot(release, m, 'backRim', rand);
      const zFace = BOARD.front + BALL_R;
      const t = (zFace - release.z) / dir.z;
      const x = clamp(release.x + dir.x * t, -BOARD.width / 2 + 0.15, BOARD.width / 2 - 0.15);
      const hit = v(x, RIM_Y + 0.55 + rand() * 0.3, zFace);
      const segs = [
        arcApex(release, hit, Math.max(apex, hit.y + 0.5), [
          { type: 'board' },
          { type: 'miss', reason: 'long' },
        ]),
      ];
      const inV = segEndVel(segs[0]);
      const exit = v(inV.x * 0.6 + (rand() - 0.5), Math.max(0.5, inV.y * -0.3), -inV.z * 0.55);
      return { segs, exitVel: exit, made: false };
    }

    case 'airball': {
      const short = C.clone()
        .addScaledVector(dir, -(0.55 + rand() * 0.45))
        .addScaledVector(side, (rand() - 0.5) * 0.5)
        .setY(RIM_Y - 0.25 - rand() * 0.35);
      // exitVel null: keeps the arc's own velocity, so it just falls short.
      const a = arcApex(release, short, Math.max(apex, RIM_Y + 0.2), [{ type: 'miss', reason: 'airball' }]);
      return { segs: [a], exitVel: null, made: false };
    }
  }
}

// ---------------------------------------------------------------- at the rim

/** Seconds for the meter to fill on a layup. */
export const LAYUP_FILL = 0.55;
/** Layups have a big green window. */
export const LAYUP_WIDTH = 0.32;

/** Layups are forgiving: a little off usually still drops, and they never airball. */
export function judgeLayup(m: number, width: number, rand: () => number = Math.random): { timing: Timing; outcome: Outcome } {
  const e = m - GREEN_CENTER;
  const off = Math.abs(e) - width / 2;
  const early = e < 0;
  if (off <= 0) return { timing: 'perfect', outcome: 'swish' };
  if (off <= 0.12) return { timing: early ? 'slightlyEarly' : 'slightlyLate', outcome: rand() < 0.7 ? 'rimIn' : 'rimOut' };
  if (off <= 0.28) return { timing: early ? 'early' : 'late', outcome: rand() < 0.3 ? 'rimIn' : early ? 'frontRim' : 'backRim' };
  return { timing: early ? 'veryEarly' : 'veryLate', outcome: early ? 'frontRim' : 'backRim' };
}

/** A clean layup from the side kisses off the glass; everything else is a short shot. */
export function planLayup(release: THREE.Vector3, m: number, outcome: Outcome, rand: () => number = Math.random): ShotPlan {
  const zFace = BOARD.front + BALL_R;
  if (outcome !== 'swish' || Math.abs(release.x) < 0.3 || release.z < zFace + 0.15) return planShot(release, m, outcome, rand);
  const sx = Math.sign(release.x);
  const hit = v(sx * 0.16, RIM_Y + 0.42, zFace);
  const into = RIM_CENTER.clone().setY(RIM_Y + 0.01);
  return {
    segs: [
      arcApex(release, hit, hit.y + 0.12, [{ type: 'board' }]),
      arcTime(hit, into, 0.26, [{ type: 'score', swish: false }]),
      arcTime(into, into.clone().setY(RIM_Y - 0.58), 0.28),
    ],
    exitVel: v((rand() - 0.5) * 0.5, -2, 0.5),
    made: true,
  };
}

/** The ball thrown straight down through the rim. */
export function planSlam(from: THREE.Vector3, rand: () => number = Math.random): ShotPlan {
  const into = RIM_CENTER.clone().setY(RIM_Y - 0.02);
  return {
    segs: [arcTime(from, into, 0.05, [{ type: 'score', swish: false }]), arcTime(into, into.clone().setY(RIM_Y - 0.65), 0.09)],
    exitVel: v((rand() - 0.5) * 0.8, -7, 0.3 + rand() * 0.6),
    made: true,
  };
}
