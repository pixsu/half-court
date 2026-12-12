import type { MoveCmd } from '../player/moves';

/** Moving this far (CSS px) right after touching means a gesture, not a shot. */
export const GESTURE_START = 12;
/** A flick has to travel at least this far. */
const FLICK_DIST = 28;
/** Net turning (radians) that counts as a half circle. */
const HALF_CIRCLE = (Math.PI * 120) / 180;
const DEG = 180 / Math.PI;

export interface Pt {
  x: number;
  y: number;
}

/** Net turning along a path, in radians (positive = clockwise on screen). Ignores finger jitter. */
export function turning(path: Pt[]): number {
  let total = 0;
  let prev: number | null = null;
  let from = path[0];
  for (const p of path) {
    const dx = p.x - from.x;
    const dy = p.y - from.y;
    if (Math.hypot(dx, dy) < 9) continue;
    const a = Math.atan2(dy, dx);
    if (prev !== null) {
      let d = a - prev;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      total += d;
    }
    prev = a;
    from = p;
  }
  return total;
}

/**
 * Turns a thumb path into a dribble move, or null if it wasn't one.
 *
 *   left / right      crossover
 *   diagonally down   behind the back
 *   up                hesitation
 *   down              step-back
 *   half circle       spin (clockwise goes right, the other way goes left)
 */
export function readFlick(path: Pt[]): MoveCmd | null {
  if (path.length < 2) return null;
  let len = 0;
  for (let i = 1; i < path.length; i++) len += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
  const turn = turning(path);
  if (len > 60 && Math.abs(turn) > HALF_CIRCLE) return { kind: 'spin', dir: turn > 0 ? 1 : -1 };

  const a = path[0];
  const b = path[path.length - 1];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.hypot(dx, dy) < FLICK_DIST) return null;
  const dir = dx >= 0 ? 1 : -1;
  // Angle above (+) or below (-) the horizontal.
  const up = Math.atan2(-dy, Math.abs(dx)) * DEG;
  if (up > 42) return { kind: 'hesi', dir: 0 };
  if (up > -22) return { kind: 'cross', dir };
  if (up > -64) return { kind: 'behind', dir };
  return { kind: 'stepback', dir: 0 };
}
