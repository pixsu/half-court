/**
 * Dribble moves.
 *
 * cross     hard change of hands and direction
 * behind    behind the back: slower, but very hard to steal
 * hesi      hesitation: sells a stop, then explodes forward
 * stepback  hop away from the rim to make room for a jumper
 * spin      roll around a defender who is right on you
 */
export type MoveKind = 'cross' | 'behind' | 'hesi' | 'stepback' | 'spin';

/** What the player asked for. dir is the side on screen: -1 left, 1 right, 0 none. */
export interface MoveCmd {
  kind: MoveKind;
  dir: -1 | 0 | 1;
}

export interface MoveSpec {
  label: string;
  /** Seconds the move takes. */
  time: number;
  energy: number;
  /** Seconds of extra speed afterwards. */
  burst: number;
  /** A defender this close can bite on it. */
  range: number;
  /** How long the defender bites (multiplier). */
  bite: number;
  /** Chance of dropping the defender (multiplier). */
  ankles: number;
  /** Chance the defender's steal works during the move and its burst (multiplier). */
  steal: number;
}

export const MOVES: Record<MoveKind, MoveSpec> = {
  cross: { label: 'CROSSOVER', time: 0.26, energy: 20, burst: 0.35, range: 1.6, bite: 1, ankles: 1, steal: 0.45 },
  behind: { label: 'BEHIND THE BACK', time: 0.34, energy: 18, burst: 0.28, range: 1.6, bite: 0.8, ankles: 0.6, steal: 0.1 },
  hesi: { label: 'HESITATION', time: 0.3, energy: 16, burst: 0.5, range: 1.9, bite: 0.9, ankles: 0.45, steal: 0.8 },
  stepback: { label: 'STEP-BACK', time: 0.36, energy: 26, burst: 0, range: 1.9, bite: 1.1, ankles: 0.8, steal: 0.2 },
  spin: { label: 'SPIN', time: 0.42, energy: 28, burst: 0.3, range: 1.3, bite: 1.15, ankles: 0.5, steal: 0.35 },
};

export const MAX_ENERGY = 100;
/** A move started this soon after the last one ended (s) continues the combo. */
export const COMBO_WINDOW = 0.4;
/** A move pressed this close to the end of the current one (s) is remembered and follows it. */
export const MOVE_BUFFER = 0.2;
export const MAX_COMBO = 3;
