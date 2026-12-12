import * as THREE from 'three';
import type { BallEvent, Seg } from '../ball/ball';
import type { DunkStyle, FinishKind } from '../player/finish';
import { cleanLook, type PlayerLook } from '../player/look';
import { MOVES, type MoveKind } from '../player/moves';
import { cleanName } from '../player/names';
import { MISS_LABEL, TIMING_LABEL, type Timing } from '../shot/shot';
import { MAP_IDS, type MapId } from '../world/maps';

/** Both players need the same one. Raise it whenever the messages change. */
export const VERSION = 2;

type V2 = [number, number];
type V3 = [number, number, number];
interface NetSeg {
  p: V3;
  v: V3;
  T: number;
  e: BallEvent[];
}

/** About 20 times a second: where I am and which way I'm steering. */
export interface StateMsg {
  t: 's';
  p: V2;
  v: V2;
  /** Facing (radians). */
  f: number;
  /** Stick. */
  m: V2;
  /** Holding the shoot button (hanging on the rim). */
  h: boolean;
  /** Crouched, loading a block. */
  c: boolean;
  /** Host only, while the ball is loose: its position and velocity. */
  b?: [V3, V3];
}

export interface ShotMsg {
  t: 'shot';
  segs: NetSeg[];
  exit: V3 | null;
  points: 1 | 2;
  timing: Timing;
  style: 'jump' | FinishKind;
  /** Dunks: what the pop-up says. */
  label: string;
}

/** The host's word on where the game stands. Host first in both lists. */
interface Tally {
  score: V2;
  /** 7 numbers a side, in the order of BOX_KEYS (game.ts). */
  box: number[];
}

/**
 * Things that happen on the court. Whoever holds the ball decides what
 * happens to it; the host decides loose balls and restarts.
 */
export type GameMsg =
  | StateMsg
  | ShotMsg
  | { t: 'windup' }
  | { t: 'move'; kind: MoveKind; d: V2; turn: -1 | 1; tired: boolean }
  | { t: 'finish'; kind: FinishKind; style: DunkStyle; turn: number; p: V2 }
  /** The host decides who gets a loose ball. */
  | { t: 'ball'; host: boolean }
  /** Defense you can see: a block jump, a steal swipe. */
  | { t: 'jump'; high: boolean }
  | { t: 'swipe' }
  /** "I got the ball" / "I got a hand on it": judged on the defender's screen... */
  | { t: 'steal' }
  | { t: 'block'; p: V3; v: V3 }
  /** ...and the player with the ball confirms it, or says it was already gone. */
  | { t: 'stolen'; p: V3; v: V3 }
  | { t: 'blocked'; p: V3; v: V3 }
  | { t: 'no'; what: 'steal' | 'block' }
  /** Your dribble move dropped them. */
  | { t: 'ankles' }
  /** I let the shot clock run out. */
  | { t: 'clock' }
  /** Host: check the ball to this side. */
  | ({ t: 'check'; host: boolean } & Tally)
  /** Host: that's the game. */
  | ({ t: 'over' } & Tally);

/** Things about the connection. */
export type RoomMsg =
  /** `id` stays the same when a player reconnects, so the game can carry on. */
  | { t: 'hello'; v: number; id: string; look: PlayerLook; name: string; map: MapId }
  | { t: 'rematch' }
  | { t: 'map'; map: MapId }
  | { t: 'away'; on: boolean }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number }
  | { t: 'full' }
  | { t: 'bye' };

export type Msg = GameMsg | RoomMsg;

// ---------------------------------------------------------------- packing

const r3 = (n: number) => Math.round(n * 1000) / 1000;
export const pack2 = (v: THREE.Vector3): V2 => [r3(v.x), r3(v.z)];
export const pack3 = (v: THREE.Vector3): V3 => [r3(v.x), r3(v.y), r3(v.z)];
export const packSegs = (segs: Seg[]): NetSeg[] =>
  segs.map((s) => ({ p: s.p0.toArray() as V3, v: s.v0.toArray() as V3, T: s.T, e: s.events ?? [] }));
export const unpackSegs = (segs: NetSeg[]): Seg[] =>
  segs.map((s) => ({ p0: new THREE.Vector3(...s.p), v0: new THREE.Vector3(...s.v), T: s.T, events: s.e }));

// ---------------------------------------------------------------- checking

/*
 * Everything below comes from someone else's browser, so nothing is trusted:
 * a message is rebuilt from values that make sense, or dropped.
 */

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null;
const num = (v: unknown, max = 100) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => (list.includes(v as T) ? (v as T) : null);

function vec<N extends 2 | 3>(v: unknown, n: N): (N extends 2 ? V2 : V3) | null {
  if (!Array.isArray(v) || v.length !== n || v.some((x) => num(x) === null)) return null;
  return [...v] as N extends 2 ? V2 : V3;
}

function tally(raw: Raw): Tally | null {
  const whole = (v: unknown) => Number.isInteger(v) && (v as number) >= 0 && (v as number) < 1000;
  const { score, box } = raw;
  if (!Array.isArray(score) || score.length !== 2 || !score.every(whole)) return null;
  if (!Array.isArray(box) || box.length !== 14 || !box.every(whole)) return null;
  return { score: [score[0], score[1]], box: [...box] };
}

/** A spot and a push for the ball. */
function knock(raw: Raw): { p: V3; v: V3 } | null {
  const p = vec(raw.p, 3);
  const v = vec(raw.v, 3);
  return p && v && { p, v };
}

const MOVE_KINDS = Object.keys(MOVES) as MoveKind[];
const TIMINGS = Object.keys(TIMING_LABEL) as Timing[];
const DUNK_STYLES: readonly DunkStyle[] = ['one', 'two', 'spin360'];
const FINISHES: readonly FinishKind[] = ['dunk', 'layup'];

function ballEvent(v: unknown): BallEvent | null {
  if (!isObj(v)) return null;
  switch (v.type) {
    case 'rim':
      return { type: 'rim', strength: Math.min(1.5, Math.abs(num(v.strength) ?? 0.5)) };
    case 'board':
      return { type: 'board' };
    case 'score':
      return { type: 'score', swish: v.swish === true };
    case 'miss': {
      const reason = oneOf(Object.keys(MISS_LABEL) as (keyof typeof MISS_LABEL)[], v.reason);
      return reason && { type: 'miss', reason };
    }
    default:
      return null;
  }
}

function seg(v: unknown): NetSeg | null {
  if (!isObj(v)) return null;
  const p = vec(v.p, 3);
  const vel = vec(v.v, 3);
  const T = num(v.T, 6);
  if (!p || !vel || T === null || T <= 0) return null;
  const e = Array.isArray(v.e) ? v.e.slice(0, 4).map(ballEvent).filter((x) => x !== null) : [];
  return { p, v: vel, T, e };
}

/** A message from the other player, checked, or null if it makes no sense. */
export function parse(raw: unknown): Msg | null {
  if (!isObj(raw)) return null;
  switch (raw.t) {
    case 's': {
      const p = vec(raw.p, 2);
      const v = vec(raw.v, 2);
      const m = vec(raw.m, 2);
      const f = num(raw.f, 1000);
      if (!p || !v || !m || f === null) return null;
      const out: StateMsg = { t: 's', p, v, m, f, h: raw.h === true, c: raw.c === true };
      if (Array.isArray(raw.b)) {
        const bp = vec(raw.b[0], 3);
        const bv = vec(raw.b[1], 3);
        if (bp && bv) out.b = [bp, bv];
      }
      return out;
    }
    case 'windup':
      return { t: 'windup' };
    case 'move': {
      const kind = oneOf(MOVE_KINDS, raw.kind);
      const d = vec(raw.d, 2);
      return kind && d && { t: 'move', kind, d, turn: raw.turn === -1 ? -1 : 1, tired: raw.tired === true };
    }
    case 'finish': {
      const kind = oneOf(FINISHES, raw.kind);
      const style = oneOf(DUNK_STYLES, raw.style);
      const p = vec(raw.p, 2);
      return kind && style && p && { t: 'finish', kind, style, turn: raw.turn === -1 ? -1 : 1, p };
    }
    case 'shot': {
      if (!Array.isArray(raw.segs) || !raw.segs.length || raw.segs.length > 12) return null;
      const segs = raw.segs.map(seg);
      const timing = oneOf(TIMINGS, raw.timing);
      const style = oneOf(['jump', ...FINISHES] as const, raw.style);
      if (segs.includes(null) || !timing || !style) return null;
      const label = cleanLabel(raw.label);
      return { t: 'shot', segs: segs as NetSeg[], exit: vec(raw.exit, 3), points: raw.points === 2 ? 2 : 1, timing, style, label };
    }
    case 'ball':
      return { t: 'ball', host: raw.host === true };
    case 'jump':
      return { t: 'jump', high: raw.high === true };
    case 'swipe':
    case 'steal':
    case 'ankles':
    case 'clock':
    case 'rematch':
      return { t: raw.t };
    case 'block':
    case 'stolen':
    case 'blocked': {
      const k = knock(raw);
      return k && { t: raw.t, ...k };
    }
    case 'no':
      return { t: 'no', what: raw.what === 'block' ? 'block' : 'steal' };
    case 'check': {
      const k = tally(raw);
      return k && { t: 'check', host: raw.host === true, ...k };
    }
    case 'over': {
      const k = tally(raw);
      return k && { t: 'over', ...k };
    }
    case 'hello': {
      const map = oneOf(MAP_IDS, raw.map);
      return {
        t: 'hello',
        v: num(raw.v) ?? 0,
        id: typeof raw.id === 'string' ? raw.id.slice(0, 16) : '',
        look: cleanLook(raw.look as Partial<PlayerLook> | null),
        name: cleanName(raw.name),
        map: map ?? 'cage',
      };
    }
    case 'map': {
      const map = oneOf(MAP_IDS, raw.map);
      return map && { t: 'map', map };
    }
    case 'away':
      return { t: 'away', on: raw.on === true };
    case 'ping':
    case 'pong': {
      const at = num(raw.at, 1e12);
      return at === null ? null : { t: raw.t, at };
    }
    case 'full':
      return { t: 'full' };
    case 'bye':
      return { t: 'bye' };
    default:
      return null;
  }
}

const LABELS = ['SLAM!', 'TWO-HAND JAM!', '360!', 'POSTERIZED!'];
const cleanLabel = (v: unknown) => oneOf(LABELS, v) ?? '';
