import * as THREE from 'three';

/** World units are meters. The hoop sits at the baseline (z = 0); the court runs toward +z. */

export const G = 9.8;
export const BALL_R = 0.12;

export const RIM_Y = 3.05;
export const RIM_R = 0.225;
export const RIM_CENTER = new THREE.Vector3(0, RIM_Y, 1.575);

export const BOARD = {
  width: 1.8,
  height: 1.05,
  bottom: 2.9,
  /** z of the board's front face (the side facing the court). */
  front: 1.25,
  thickness: 0.05,
};

export const COURT = { halfWidth: 7.5, length: 14 };

export const THREE_PT = {
  radius: 6.75,
  cornerX: 6.6,
  /** Where the straight corner lines meet the arc. */
  cornerZ: RIM_CENTER.z + Math.sqrt(6.75 ** 2 - 6.6 ** 2),
};

/** Where the player can walk. */
export const PLAY = { minX: -7.4, maxX: 7.4, minZ: 0.4, maxZ: 13.6 };

/** Chain-link fence around the court; the loose ball bounces off it. */
export const FENCE = { minX: -9.5, maxX: 9.5, minZ: -2, maxZ: 17 };

export function distToRim(x: number, z: number): number {
  return Math.hypot(x - RIM_CENTER.x, z - RIM_CENTER.z);
}

/** Street rules: 1 point inside the arc, 2 points beyond it. */
export function shotPoints(x: number, z: number): 1 | 2 {
  if (z <= THREE_PT.cornerZ) return Math.abs(x) >= THREE_PT.cornerX ? 2 : 1;
  return distToRim(x, z) >= THREE_PT.radius ? 2 : 1;
}

/** Clamp a floor point to where players can walk (in place). */
export function clampToCourt<T extends { x: number; z: number }>(p: T): T {
  p.x = Math.min(PLAY.maxX, Math.max(PLAY.minX, p.x));
  p.z = Math.min(PLAY.maxZ, Math.max(PLAY.minZ, p.z));
  // Keep out from under/behind the backboard.
  if (Math.abs(p.x) < 1.15 && p.z < 2.05) p.z = 2.05;
  return p;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** Frame-rate independent smoothing factor. */
export const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
