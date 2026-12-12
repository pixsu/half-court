import * as THREE from 'three';
import { RIM_CENTER, clamp, clampToCourt, damp, lerp } from '../config';
import { jerseyTexture } from '../world/textures';
import { Finish, type DunkStyle, type FinishKind } from './finish';
import { LOOK_HOME, beardGeometry, brightness, eyewearGeometry, hairGeometry, headwearGeometry, type PlayerLook } from './look';
import { MOVES, type MoveKind } from './moves';

/**
 * move     normal running / dribbling / defending
 * windup   holding the shot button
 * shoot    jump shot
 * steal    reach-in swipe (short lunge)
 * crouch   loading up a block jump (holding the button on defense)
 * block    jumping with both arms up
 * stagger  lost balance after a crossover (ankles broken)
 * dunk     flying to the rim, slamming it, hanging, landing (see Finish)
 * layup    running jump with the ball in one hand (see Finish)
 * celebrate cheer / fist pump / hands on knees (see CelebrateKind)
 */
export type PlayerMode = 'move' | 'windup' | 'shoot' | 'steal' | 'crouch' | 'block' | 'stagger' | 'dunk' | 'layup' | 'celebrate';
export type CelebrateKind = 'cheer' | 'flex' | 'slump' | 'clap';

const SPEED = 5.2;
const HIPS_Y = 0.97;
const SHOOT_TIME = 0.6;
const DRIBBLE_TOP = 0.9;
export const STEAL_TIME = 0.32;
export const BLOCK_TIME = 0.62;
const BLOCK_JUMP = 0.5;
const RIM_BLOCK_JUMP = 0.8;
const CROUCH_SPEED = 0.45;
/** Extra speed right after a dribble move. */
const BURST_MUL = 1.4;
/** Out of energy: slower until you recover. */
const TIRED_MUL = 0.8;

const lambert = (color: number) => new THREE.MeshLambertMaterial({ color });
const css = (hex: number) => `#${hex.toString(16).padStart(6, '0')}`;

/** A box whose pivot is at its top face, so it rotates like a limb from a joint. */
function limb(w: number, h: number, d: number, mat: THREE.Material | THREE.Material[]) {
  const geo = new THREE.BoxGeometry(w, h, d);
  geo.translate(0, -h / 2, 0);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = true;
  return m;
}

export function lerpAngle(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/**
 * Chunky blocky baller built from boxes. Forward is local +z; the player's
 * right hand is on local -x.
 */
export class Player {
  readonly root = new THREE.Group();
  readonly pos = new THREE.Vector3(0, 0, 8);
  readonly vel = new THREE.Vector3();
  facing = Math.PI;

  mode: PlayerMode = 'move';
  /** Shot meter value while winding up (0..1). */
  windup = 0;
  shootT = 0;
  hasBall = true;
  /** When set and the player has no ball, they face this point (defensive stance). */
  lookTarget: THREE.Vector3 | null = null;
  /** Top speed multiplier (the CPU difficulty uses this). */
  speedMul = 1;
  /** Timer for steal / block / stagger. */
  actT = 0;
  private staggerTime = 0.9;
  /** Seconds left of being slow after a missed steal. */
  slowT = 0;
  /** Seconds left of the burst after a dribble move. */
  burstT = 0;
  /** Out of energy after too many dribble moves. */
  tired = false;
  /** The dribble move being done right now (mode stays 'move'). */
  dribble: { kind: MoveKind; t: number; time: number; dir: THREE.Vector3; from: number; to: number; turn: number; yaw: number } | null = null;
  celebrateKind: CelebrateKind = 'cheer';
  private celebrateTime = 1;
  /** Spectators stand outside the court, so they skip the court clamp. */
  bounded = true;
  /** Which hand dribbles: +1 right, -1 left. */
  private dribbleSide = 1;
  private dribbleSideCur = 1;

  private hips = new THREE.Group();
  private torso = new THREE.Group();
  private legL = new THREE.Group();
  private legR = new THREE.Group();
  private kneeL = new THREE.Group();
  private kneeR = new THREE.Group();
  private armL = new THREE.Group();
  private armR = new THREE.Group();
  private elbowL = new THREE.Group();
  private elbowR = new THREE.Group();
  private handL: THREE.Mesh;
  private handR: THREE.Mesh;
  /** Recolored by wear(). */
  private mats = {
    skin: lambert(0),
    shorts: lambert(0),
    shoes: lambert(0),
    jersey: lambert(0),
    hair: lambert(0),
    gear: lambert(0),
    front: lambert(0xffffff),
    back: lambert(0xffffff),
  };
  /** Swapped by wear(): an empty shape means "not wearing one". */
  private parts = {
    hair: new THREE.Mesh(),
    beard: new THREE.Mesh(),
    headwear: new THREE.Mesh(),
    eyewear: new THREE.Mesh(),
  };
  private sleeveL: THREE.Mesh[] = [];
  private sleeveR: THREE.Mesh[] = [];

  private runPhase = 0;
  /** The dunk or layup in progress. */
  finish: Finish | null = null;
  /** Feet above the ground (dunks and layups). */
  lift = 0;
  private blockJump = BLOCK_JUMP;
  private finishYaw = 0;
  private floored = false;

  private dribbleT = 0;
  /** Where the dribbled ball is, relative to the player (smoothed when a move starts or ends). */
  private ballAt = new THREE.Vector3(-0.36, DRIBBLE_TOP, 0.32);
  private ballGoal = new THREE.Vector3();
  private ballBlendT = 0;
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();

  constructor(look: PlayerLook = LOOK_HOME) {
    const { skin, shorts, jersey, hair, gear, shoes: shoe } = this.mats;
    const sock = lambert(0xf2f2f2);
    const accent = jersey;

    this.root.add(this.hips);
    this.hips.position.y = HIPS_Y;

    const shortsMesh = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.3, 0.28), shorts);
    shortsMesh.position.y = -0.04;
    shortsMesh.castShadow = true;
    this.hips.add(shortsMesh);

    const buildLeg = (leg: THREE.Group, knee: THREE.Group, x: number) => {
      leg.position.set(x, -0.05, 0);
      this.hips.add(leg);
      const thigh = limb(0.17, 0.42, 0.19, shorts);
      leg.add(thigh);
      const thighSkin = limb(0.15, 0.2, 0.17, skin);
      thighSkin.position.y = -0.22;
      leg.add(thighSkin);
      knee.position.y = -0.42;
      leg.add(knee);
      knee.add(limb(0.15, 0.28, 0.16, skin));
      const s = limb(0.155, 0.12, 0.165, sock);
      s.position.y = -0.28;
      knee.add(s);
      const shoeMesh = limb(0.19, 0.1, 0.32, shoe);
      shoeMesh.position.set(0, -0.4, 0.05);
      knee.add(shoeMesh);
      const stripe = limb(0.195, 0.03, 0.2, accent);
      stripe.position.set(0, -0.44, 0.03);
      knee.add(stripe);
    };
    buildLeg(this.legL, this.kneeL, 0.12);
    buildLeg(this.legR, this.kneeR, -0.12);

    this.torso.position.y = 0.08;
    this.hips.add(this.torso);
    const chestGeo = new THREE.BoxGeometry(0.48, 0.62, 0.27);
    chestGeo.translate(0, 0.31, 0);
    const chest = new THREE.Mesh(chestGeo, [
      jersey,
      jersey,
      jersey,
      jersey,
      this.mats.front,
      this.mats.back,
    ]);
    chest.castShadow = true;
    this.torso.add(chest);

    const head = new THREE.Group();
    head.position.y = 0.62;
    this.torso.add(head);
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.12), skin);
    neck.position.y = 0.04;
    head.add(neck);
    const skull = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), skin);
    skull.position.y = 0.22;
    skull.castShadow = true;
    head.add(skull);
    const { hair: hairMesh, beard, headwear, eyewear } = this.parts;
    hairMesh.material = beard.material = hair;
    headwear.material = gear;
    eyewear.material = lambert(0x14141c);
    for (const m of [hairMesh, beard, headwear, eyewear]) head.add(m);
    hairMesh.castShadow = headwear.castShadow = true;
    const eyeMat = lambert(0x161212);
    for (const ex of [-0.07, 0.07]) {
      const eye = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.05, 0.02), eyeMat);
      eye.position.set(ex, 0.23, 0.15);
      head.add(eye);
    }

    const buildArm = (arm: THREE.Group, elbow: THREE.Group, x: number, sleeve: THREE.Mesh[]) => {
      arm.position.set(x, 0.56, 0);
      this.torso.add(arm);
      arm.add(limb(0.15, 0.14, 0.16, jersey));
      const upper = limb(0.12, 0.2, 0.13, skin);
      upper.position.y = -0.14;
      arm.add(upper);
      elbow.position.y = -0.33;
      arm.add(elbow);
      elbow.add(limb(0.115, 0.27, 0.125, skin));
      const sleeveUp = limb(0.13, 0.2, 0.14, gear);
      sleeveUp.position.y = -0.14;
      arm.add(sleeveUp);
      const sleeveLow = limb(0.125, 0.25, 0.135, gear);
      elbow.add(sleeveLow);
      sleeve.push(sleeveUp, sleeveLow);
      const hand = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.12), skin);
      hand.position.y = -0.33;
      hand.castShadow = true;
      elbow.add(hand);
      return hand;
    };
    this.handL = buildArm(this.armL, this.elbowL, 0.31, this.sleeveL);
    this.handR = buildArm(this.armR, this.elbowR, -0.31, this.sleeveR);

    this.wear(look);
    this.sync();
  }

  /** Change clothes, hair and gear. Safe at any time, even mid-game. */
  wear(look: PlayerLook, name = '') {
    const { mats, parts } = this;
    mats.skin.color.setHex(look.skin);
    mats.shorts.color.setHex(look.shorts);
    mats.shoes.color.setHex(look.shoes);
    mats.jersey.color.setHex(look.jersey);
    mats.hair.color.setHex(look.hair);
    mats.gear.color.setHex(look.gear);
    const ink = brightness(look.jersey) > 0.62 ? '#1a1c28' : '#ffffff';
    for (const [mat, big] of [[mats.front, false], [mats.back, true]] as const) {
      const first = !mat.map;
      mat.map?.dispose();
      mat.map = jerseyTexture(css(look.jersey), css(look.trim), look.number, big, ink, big ? name : '');
      if (first) mat.needsUpdate = true;
    }
    const put = (mesh: THREE.Mesh, geo: THREE.BufferGeometry | null) => {
      mesh.visible = !!geo;
      if (!geo) return;
      mesh.geometry.dispose();
      mesh.geometry = geo;
    };
    put(parts.hair, hairGeometry(look.hairStyle, look.headwear));
    put(parts.beard, beardGeometry(look.beard));
    put(parts.headwear, headwearGeometry(look.headwear));
    put(parts.eyewear, eyewearGeometry(look.eyewear));
    for (const m of this.sleeveL) m.visible = look.sleeves === 'left' || look.sleeves === 'both';
    for (const m of this.sleeveR) m.visible = look.sleeves === 'right' || look.sleeves === 'both';
  }

  /**
   * Moves and animates the player. Returns true on the frame the dribbled ball
   * hits the floor (for the dribble sound).
   */
  update(dt: number, move: { x: number; y: number }): boolean {
    // Timers for one-shot moves
    if (this.mode === 'steal' || this.mode === 'block' || this.mode === 'stagger' || this.mode === 'celebrate') {
      this.actT += dt;
      const end =
        this.mode === 'steal'
          ? STEAL_TIME
          : this.mode === 'block'
            ? BLOCK_TIME
            : this.mode === 'stagger'
              ? this.staggerTime
              : this.celebrateTime;
      if (this.actT >= end) this.mode = 'move';
    }
    this.slowT = Math.max(0, this.slowT - dt);
    this.burstT = Math.max(0, this.burstT - dt);
    // A dribble move ends early if the ball is lost or the player does something else.
    const fin = this.finish;
    if (fin && (this.mode === 'dunk' || this.mode === 'layup')) {
      fin.update(dt, this.pos, this.vel);
      this.lift = fin.lift;
      if (fin.done) {
        this.finish = null;
        this.mode = 'move';
        if (fin.stuffed) this.slowT = 0.5;
      }
    } else if (this.lift > 0) {
      // Interrupted in the air (game over, reset): come down smoothly.
      this.finish = null;
      this.lift = Math.max(0, this.lift - dt * 4);
    }
    if (this.dribble && (!this.hasBall || this.mode !== 'move')) this.dribble = null;
    const move0 = this.dribble;
    let dribbleHit = false;
    if (move0) {
      const was = move0.t / move0.time;
      move0.t += dt;
      // The ball bounces halfway through (a hesitation and a step-back hold it up instead).
      if (move0.kind !== 'hesi' && move0.kind !== 'stepback' && was < 0.5 && move0.t / move0.time >= 0.5) dribbleHit = true;
      if (move0.t >= move0.time) this.endMove();
    }
    const dm = this.dribble;

    const flying = this.finish !== null;

    // Movement: locked while winding up, mid-shot, swiping, jumping or stumbling.
    const locked =
      this.mode === 'windup' ||
      (this.mode === 'shoot' && this.shootT < 0.42) ||
      this.mode === 'steal' ||
      this.mode === 'block' ||
      this.mode === 'stagger' ||
      this.mode === 'celebrate';
    let top = SPEED * this.speedMul;
    if (this.mode === 'crouch') top *= CROUCH_SPEED;
    if (this.slowT > 0) top *= 0.4;
    if (this.burstT > 0) top *= BURST_MUL;
    if (this.tired && this.hasBall) top *= TIRED_MUL;
    const len = Math.min(1, Math.hypot(move.x, move.y));
    const mx = len > 0 ? (move.x / Math.hypot(move.x, move.y)) * len : 0;
    const my = len > 0 ? (move.y / Math.hypot(move.x, move.y)) * len : 0;
    this.tmp.set(mx, 0, -my).multiplyScalar(locked ? 0 : top);
    // A steal lunge carries a little momentum; everything else stops quickly.
    let accel = this.mode === 'steal' ? 6 : locked ? 16 : this.burstT > 0 ? 24 : 11;
    if (dm) {
      this.moveVelocity(dm, mx, my, top);
      accel = 26;
    }
    if (!flying) {
      this.vel.lerp(this.tmp, damp(accel, dt));
      this.pos.addScaledVector(this.vel, dt);
      this.keepInBounds();
    }

    // Facing
    const speed = Math.hypot(this.vel.x, this.vel.z);
    const toHoop = Math.atan2(RIM_CENTER.x - this.pos.x, RIM_CENTER.z - this.pos.z);
    if (this.finish) {
      const f = this.finish;
      this.finishYaw = lerpAngle(this.finishYaw, toHoop, damp(14, dt));
      const u = f.phase === 'fly' ? f.u : 1;
      const turn = f.kind === 'dunk' && f.style === 'spin360' ? f.turn * Math.PI * 2 * (u * u * (3 - 2 * u)) : 0;
      this.facing = this.finishYaw + turn;
    } else if (dm) {
      // Moves are done squared up to the rim; a spin goes all the way around.
      dm.yaw = lerpAngle(dm.yaw, toHoop, damp(16, dt));
      const u = clamp(dm.t / dm.time, 0, 1);
      this.facing = dm.yaw + dm.turn * Math.PI * 2 * (u * u * (3 - 2 * u));
    } else if (this.mode === 'windup' || (this.mode === 'shoot' && this.shootT < 0.45)) {
      this.facing = lerpAngle(this.facing, toHoop, damp(20, dt));
    } else if (speed > 0.6 && !(this.lookTarget && !this.hasBall)) {
      this.facing = lerpAngle(this.facing, Math.atan2(this.vel.x, this.vel.z), damp(12, dt));
    } else if (this.hasBall) {
      this.facing = lerpAngle(this.facing, toHoop, damp(4, dt));
    }
    if (!this.hasBall && (this.mode === 'move' || this.mode === 'crouch') && this.lookTarget) {
      const t = Math.atan2(this.lookTarget.x - this.pos.x, this.lookTarget.z - this.pos.z);
      this.facing = lerpAngle(this.facing, t, damp(12, dt));
    }

    if (this.mode === 'shoot') {
      this.shootT += dt;
      if (this.shootT >= SHOOT_TIME) this.mode = 'move';
    }

    // Dribble timing
    this.dribbleSideCur = lerp(this.dribbleSideCur, this.dribbleSide, damp(16, dt));
    if (dm) {
      // the move drives the ball
    } else if (this.hasBall && this.mode === 'move') {
      const prev = this.dribbleT;
      this.dribbleT = (this.dribbleT + dt * (1.9 + speed * 0.25)) % 1;
      if (prev < 0.5 && this.dribbleT >= 0.5) dribbleHit = true;
    } else {
      this.dribbleT = 0;
    }

    this.animate(dt, speed);
    this.sync();
    this.placeBall(dt);
    return dribbleHit;
  }

  /** Target velocity (in tmp) during a dribble move. */
  private moveVelocity(m: NonNullable<Player['dribble']>, mx: number, my: number, top: number) {
    const u = m.t / m.time;
    // Exhausted moves barely go anywhere.
    const k = (top / SPEED) * (this.tired ? 0.5 : 1);
    const steer = this.tmp2.set(mx, 0, -my);
    switch (m.kind) {
      case 'cross':
        this.tmp.copy(m.dir).multiplyScalar(5.4 * k).addScaledVector(steer, 1.2 * k);
        break;
      case 'behind':
        this.tmp.copy(m.dir).multiplyScalar(4.2 * k).addScaledVector(steer, 2.2 * k);
        break;
      case 'hesi':
        // Nearly stop, then go.
        this.tmp.copy(steer).multiplyScalar((u < 0.75 ? 0.7 : 4) * k);
        break;
      case 'stepback':
        // One hard push off, then land under control.
        this.tmp.copy(m.dir).multiplyScalar((u < 0.65 ? 7.6 : 1.2) * k);
        break;
      case 'spin':
        this.tmp.copy(m.dir).multiplyScalar(5.2 * k).addScaledVector(steer, 0.8 * k);
        break;
    }
  }

  /** Start a dribble move. `dir` is the world direction it goes, `side` the screen side for spins. */
  startMove(kind: MoveKind, dir: THREE.Vector3, turn = 0, tiredOut = false) {
    const spec = MOVES[kind];
    // The ball goes to the hand on the side the player is heading.
    const right = -Math.cos(this.facing) * dir.x + Math.sin(this.facing) * dir.z;
    let to = this.dribbleSide;
    if (kind === 'cross' || kind === 'behind') to = Math.abs(right) > 0.25 ? Math.sign(right) : -this.dribbleSide;
    else if (kind === 'spin') to = turn > 0 ? 1 : -1;
    this.dribble = {
      kind,
      t: 0,
      time: spec.time * (tiredOut ? 1.35 : 1),
      dir: dir.clone().normalize(),
      from: this.dribbleSide,
      to,
      turn: kind === 'spin' ? turn : 0,
      yaw: this.facing,
    };
    this.burstT = 0;
    this.ballBlendT = 0.08;
  }

  private endMove() {
    const m = this.dribble;
    if (!m) return;
    this.dribble = null;
    this.dribbleSide = this.dribbleSideCur = m.to;
    this.burstT = this.tired ? 0 : MOVES[m.kind].burst;
    // Land a step-back planted, still facing the rim.
    if (m.kind === 'stepback') this.vel.multiplyScalar(0.12);
    // Pick the dribble up where the move left the ball.
    this.dribbleT = m.kind === 'stepback' || m.kind === 'hesi' ? 0.05 : 0.66;
    this.ballBlendT = 0.12;
  }

  /** The ball's path during a move, and the ordinary dribble otherwise. */
  private placeBall(dt: number) {
    const g = this.ballGoal;
    const m = this.dribble;
    if (!m) {
      g.set(-0.36 * this.dribbleSideCur, this.dribbleHeight(), 0.32);
    } else {
      const u = clamp(m.t / m.time, 0, 1);
      const e = u * u * (3 - 2 * u);
      const x0 = -0.36 * m.from;
      const x1 = -0.36 * m.to;
      // Same hand again: an in-and-out, the ball dips to the middle and comes back.
      const same = m.from === m.to;
      const x = same ? x0 * (1 - Math.sin(u * Math.PI) * 1.1) : lerp(x0, x1, e);
      const v = Math.abs(1 - 2 * u);
      switch (m.kind) {
        case 'cross':
          g.set(x, 0.14 + 0.36 * v, 0.46);
          break;
        case 'behind':
          g.set(x, 0.16 + 0.42 * v, 0.3 - 0.66 * Math.sin(u * Math.PI));
          break;
        case 'hesi':
          g.set(x0 * 1.1, 0.9 + 0.14 * Math.sin(u * Math.PI), 0.26);
          break;
        case 'stepback':
          g.set(x0 * 0.8, 0.45 + 0.5 * u, 0.3);
          break;
        case 'spin':
          // Tucked against the hip through the turn.
          g.set(lerp(x0, x1, e), 0.4 + 0.4 * v, 0.34);
          break;
      }
    }
    if (this.ballBlendT > 0 && this.hasBall) {
      this.ballBlendT -= dt;
      this.ballAt.lerp(g, damp(26, dt));
    } else {
      this.ballAt.copy(g);
    }
  }

  private animate(dt: number, speed: number) {
    const run = clamp(speed / SPEED, 0, 1);
    this.runPhase += dt * speed * 2.5;
    const s = Math.sin(this.runPhase);

    let hipsY = HIPS_Y + Math.abs(Math.cos(this.runPhase)) * 0.06 * run - 0.04 * run;
    let torsoX = 0.16 * run;
    let legLX = s * 0.75 * run;
    let legRX = -s * 0.75 * run;
    let kneeLX = Math.max(0, s) * 1.1 * run + 0.05;
    let kneeRX = Math.max(0, -s) * 1.1 * run + 0.05;
    let armLX = -s * 0.6 * run;
    let armRX = s * 0.6 * run;
    let elbowLX = -0.5;
    let elbowRX = -0.5;
    let armLZ = 0.12;
    let armRZ = -0.12;
    let torsoZ = 0;
    let legLZ = 0;
    let legRZ = 0;

    if (this.mode === 'move' && this.hasBall) {
      // The dribbling hand pushes the ball.
      const ballY = this.dribbleHeight();
      const push = clamp((ballY - 0.45) / (DRIBBLE_TOP - 0.45), 0, 1);
      if (this.dribbleSideCur >= 0) {
        armRX = -0.45 - 0.15 * push;
        elbowRX = -0.25 - 0.55 * push;
        armRZ = -0.32;
      } else {
        armLX = -0.45 - 0.15 * push;
        elbowLX = -0.25 - 0.55 * push;
        armLZ = 0.32;
      }
    } else if (this.mode === 'move' && this.lookTarget && !this.hasBall) {
      // Defensive stance: low, arms out.
      hipsY -= 0.08;
      torsoX += 0.12;
      armLX = armRX = -0.9;
      elbowLX = elbowRX = -0.5;
      armLZ = 0.55;
      armRZ = -0.55;
    }

    const m = this.dribble;
    if (m) {
      const u = clamp(m.t / m.time, 0, 1);
      const a = Math.sin(u * Math.PI);
      // +1 when the player is heading to their right.
      const lean = m.to;
      switch (m.kind) {
        case 'cross':
          hipsY = HIPS_Y - 0.2 * a;
          torsoX = 0.38 * a;
          torsoZ = 0.28 * lean * a;
          legLX = -0.5 * a;
          legRX = -0.5 * a;
          kneeLX = kneeRX = 0.95 * a;
          legLZ = 0.35 * a;
          legRZ = -0.35 * a;
          armLX = armRX = -0.55;
          elbowLX = elbowRX = -0.35;
          armLZ = 0.28 - 0.4 * a;
          armRZ = -0.28 + 0.4 * a;
          break;
        case 'behind':
          hipsY = HIPS_Y - 0.12 * a;
          torsoX = 0.22 * a;
          torsoZ = 0.16 * lean * a;
          legLX = 0.35 * a * lean;
          legRX = -0.35 * a * lean;
          kneeLX = kneeRX = 0.6 * a;
          // The ball hand wraps around the back, the other reaches to meet it.
          armLX = armRX = 0.75 * a - 0.2;
          elbowLX = elbowRX = -0.7;
          armLZ = 0.3 - 0.55 * a;
          armRZ = -0.3 + 0.55 * a;
          break;
        case 'hesi':
          // Stand tall and look up like a shot is coming.
          hipsY = HIPS_Y + 0.06 * a;
          torsoX = -0.16 * a;
          kneeLX = kneeRX = 0.12;
          legLX = -0.3 * a;
          if (m.from >= 0) {
            armRX = -1.0;
            elbowRX = -0.9;
            armLX = -1.9 * a - 0.2;
            elbowLX = -0.9;
          } else {
            armLX = -1.0;
            elbowLX = -0.9;
            armRX = -1.9 * a - 0.2;
            elbowRX = -0.9;
          }
          break;
        case 'stepback':
          // Push off the front foot and float back.
          hipsY = HIPS_Y - 0.14 * (1 - u) + 0.16 * a;
          torsoX = -0.12 + 0.3 * (1 - u);
          legLX = -0.75 * a;
          kneeLX = 0.25 * a;
          legRX = 0.35 * a;
          kneeRX = 0.75 * a;
          armLX = armRX = -0.7 - 0.5 * u;
          elbowLX = elbowRX = -0.9;
          armLZ = 0.05;
          armRZ = -0.05;
          break;
        case 'spin':
          hipsY = HIPS_Y - 0.16 * a;
          torsoX = 0.3 * a;
          legLX = 0.4 * a;
          legRX = -0.4 * a;
          kneeLX = kneeRX = 0.75 * a;
          armLX = armRX = -0.55;
          elbowLX = elbowRX = -0.5;
          armLZ = 0.45;
          armRZ = -0.45;
          break;
      }
    } else if (this.mode === 'windup') {
      const c = Math.min(1, this.windup * 2.4);
      const lift = Math.min(1, this.windup * 2);
      hipsY = HIPS_Y - 0.17 * c;
      torsoX = 0.14 * c;
      legLX = legRX = -0.6 * c;
      kneeLX = kneeRX = 1.15 * c;
      armLX = armRX = -lerp(0.7, 2.45, lift);
      elbowLX = elbowRX = -lerp(0.5, 1.55, lift);
      armLZ = -0.12;
      armRZ = 0.12;
    } else if (this.mode === 'steal') {
      const u = clamp(this.actT / STEAL_TIME, 0, 1);
      const reach = Math.sin(u * Math.PI);
      hipsY = HIPS_Y - 0.12 * reach;
      torsoX = 0.5 * reach;
      legLX = -0.55 * reach;
      kneeLX = 0.7 * reach;
      legRX = 0.4 * reach;
      kneeRX = 0.3 * reach;
      armRX = -lerp(0.5, 1.45, reach);
      elbowRX = -0.08;
      armRZ = 0.15 * reach;
      armLX = 0.3;
      armLZ = 0.4;
    } else if (this.mode === 'crouch') {
      hipsY = HIPS_Y - 0.17;
      torsoX = 0.2;
      legLX = legRX = -0.6;
      kneeLX = kneeRX = 1.15;
      armLX = armRX = -2.2;
      elbowLX = elbowRX = -0.35;
      armLZ = 0.3;
      armRZ = -0.3;
    } else if (this.mode === 'block') {
      const u = clamp(this.actT / BLOCK_TIME, 0, 1);
      hipsY = HIPS_Y + 4 * this.blockJump * u * (1 - u);
      torsoX = -0.05;
      legLX = legRX = -0.15;
      kneeLX = kneeRX = 0.45;
      armLX = armRX = -3.0;
      elbowLX = elbowRX = -0.05;
      armLZ = 0.1;
      armRZ = -0.1;
    } else if (this.mode === 'stagger' && this.floored) {
      // Knocked onto the seat of their pants, then back up.
      const u = clamp(this.actT / this.staggerTime, 0, 1);
      const down = clamp(u / 0.16, 0, 1) * (1 - clamp((u - 0.72) / 0.28, 0, 1));
      hipsY = lerp(HIPS_Y, 0.2, down * down);
      torsoX = -0.45 * down;
      legLX = -1.5 * down;
      legRX = -1.35 * down;
      kneeLX = 0.25 * down;
      kneeRX = 0.6 * down;
      armLX = armRX = 0.75 * down;
      elbowLX = elbowRX = -0.1;
      armLZ = 0.35 * down;
      armRZ = -0.35 * down;
    } else if (this.mode === 'stagger') {
      const u = clamp(this.actT / this.staggerTime, 0, 1);
      const fall = Math.sin(Math.min(1, u * 1.6) * Math.PI * 0.5) * (1 - clamp((u - 0.7) / 0.3, 0, 1));
      hipsY = HIPS_Y - 0.42 * fall;
      torsoX = -0.55 * fall;
      legLX = -1.2 * fall;
      legRX = -0.9 * fall;
      kneeLX = 0.4 * fall;
      kneeRX = 0.9 * fall;
      armLX = armRX = -0.4 * fall;
      armLZ = 1.1 * fall + 0.12;
      armRZ = -1.1 * fall - 0.12;
    } else if (this.finish?.kind === 'layup') {
      const f = this.finish;
      const u = f.phase === 'fly' ? f.u : 1;
      // Scoop up off one leg, ball in the outside hand.
      const up = clamp(u / 0.5, 0, 1);
      const settle = clamp((u - 0.8) / 0.2, 0, 1);
      torsoX = 0.12 - 0.16 * up;
      const shootX = -lerp(0.9, 2.85, up) + settle * 1.4;
      const offX = -lerp(0.7, 1.3, up) + settle * 0.6;
      if (f.hand >= 0) {
        armRX = shootX;
        elbowRX = -lerp(1.2, 0.15, up);
        armRZ = 0.06;
        armLX = offX;
        elbowLX = -0.8;
        legRX = -1.25 * (1 - settle);
        kneeRX = 1.4 * (1 - settle) + 0.3;
        legLX = 0.3 * (1 - settle);
        kneeLX = 0.2 + 0.3 * settle;
      } else {
        armLX = shootX;
        elbowLX = -lerp(1.2, 0.15, up);
        armLZ = -0.06;
        armRX = offX;
        elbowRX = -0.8;
        legLX = -1.25 * (1 - settle);
        kneeLX = 1.4 * (1 - settle) + 0.3;
        legRX = 0.3 * (1 - settle);
        kneeRX = 0.2 + 0.3 * settle;
      }
    } else if (this.finish?.kind === 'dunk') {
      const f = this.finish;
      if (f.phase === 'fly') {
        const u = f.u;
        // Gather, cock the ball back behind the head, then throw it down.
        const back = clamp(u / 0.6, 0, 1);
        const slam = clamp((u - 0.72) / 0.28, 0, 1);
        const s2 = slam * slam;
        torsoX = 0.2 * (1 - back) - 0.28 * back * (1 - s2) + 0.22 * s2;
        const ballArm = lerp(-lerp(0.9, 3.45, back), -2.45, s2);
        const ballElbow = lerp(-lerp(1.0, 1.15, back), -0.05, s2);
        const tuck = Math.sin(Math.min(1, u * 1.15) * Math.PI);
        legLX = -0.9 * tuck;
        kneeLX = 1.5 * tuck + 0.1;
        legRX = 0.35 * tuck;
        kneeRX = 1.2 * tuck + 0.1;
        const both = f.style === 'two';
        // The off arm is already up by the time they arrive, so it never swings through the board.
        const offArm = lerp(-1.1, -2.85, clamp((u - 0.45) / 0.3, 0, 1));
        armRX = both || f.hand >= 0 ? ballArm : offArm;
        elbowRX = both || f.hand >= 0 ? ballElbow : -0.5;
        armLX = both || f.hand < 0 ? ballArm : offArm;
        elbowLX = both || f.hand < 0 ? ballElbow : -0.5;
        armRZ = both ? 0.16 : f.hand >= 0 ? 0.1 : -0.7 * (1 - s2);
        armLZ = both ? -0.16 : f.hand < 0 ? -0.1 : 0.7 * (1 - s2);
      } else if (f.phase === 'hang') {
        // Hands on the rim, legs swinging through.
        const swing = Math.sin(f.t * 8) * Math.exp(-f.t * 1.2);
        armLX = armRX = -2.78;
        elbowLX = elbowRX = -0.04;
        armLZ = -0.08;
        armRZ = 0.08;
        torsoX = -0.1 + 0.14 * swing;
        legLX = legRX = -0.35 - 0.6 * swing;
        kneeLX = kneeRX = 0.75;
      } else {
        const l = clamp(f.lift / 0.5, 0, 1);
        hipsY = HIPS_Y - 0.16 * (1 - l);
        torsoX = 0.2 * (1 - l);
        legLX = legRX = -0.5 * (1 - l) - 0.1;
        kneeLX = kneeRX = 0.9 * (1 - l) + 0.2;
        // Arms stay up until the hands are below the board.
        const a = clamp((f.lift - 0.2) / 0.3, 0, 1);
        armLX = armRX = -lerp(0.4, 2.9, a);
        armLZ = 0.4 * (1 - a);
        armRZ = -0.4 * (1 - a);
      }
    } else if (this.mode === 'celebrate') {
      const t = this.actT;
      switch (this.celebrateKind) {
        case 'cheer': {
          // Bounce with both arms up.
          const hop = Math.abs(Math.sin(t * 8.5));
          hipsY = HIPS_Y + hop * 0.22;
          torsoX = -0.08;
          legLX = legRX = -0.2 * (1 - hop);
          kneeLX = kneeRX = 0.5 * (1 - hop);
          armLX = -2.8 + Math.sin(t * 17) * 0.25;
          armRX = -2.8 - Math.sin(t * 17) * 0.25;
          elbowLX = elbowRX = -0.15;
          armLZ = 0.35;
          armRZ = -0.35;
          break;
        }
        case 'flex': {
          // Fist pump with the right arm.
          const pump = Math.max(0, Math.sin(t * 11));
          torsoX = -0.12;
          hipsY = HIPS_Y - 0.06;
          kneeLX = kneeRX = 0.3;
          legLX = legRX = -0.15;
          armRX = -1.2 - pump * 1.0;
          elbowRX = -1.9 + pump * 0.9;
          armRZ = 0.2;
          armLX = -0.5;
          elbowLX = -1.6;
          armLZ = 0.15;
          break;
        }
        case 'slump': {
          // Hands on knees.
          hipsY = HIPS_Y - 0.1;
          torsoX = 0.75;
          legLX = legRX = -0.35;
          kneeLX = kneeRX = 0.5;
          armLX = armRX = -0.55;
          elbowLX = elbowRX = -0.15;
          armLZ = 0.05;
          armRZ = -0.05;
          break;
        }
        case 'clap': {
          const c = Math.sin(t * 14);
          armLX = armRX = -1.25;
          elbowLX = elbowRX = -0.9;
          armLZ = -0.35 - c * 0.18;
          armRZ = 0.35 + c * 0.18;
          hipsY = HIPS_Y + Math.abs(Math.sin(t * 7)) * 0.05;
          break;
        }
      }
    } else if (this.mode === 'shoot') {
      const u = clamp(this.shootT / SHOOT_TIME, 0, 1);
      const jump = 4 * 0.34 * u * (1 - u);
      const settle = clamp((u - 0.75) / 0.25, 0, 1);
      hipsY = HIPS_Y + jump;
      torsoX = 0.02;
      legLX = legRX = 0.08;
      kneeLX = kneeRX = 0.15 + 0.4 * settle;
      armLX = -lerp(2.85, 1.2, settle);
      armRX = -lerp(3.0, 1.2, settle);
      elbowLX = -lerp(0.35, 0.6, settle);
      elbowRX = -lerp(0.12, 0.6, settle);
      armLZ = -0.05;
      armRZ = 0.08;
    }

    const k = damp(m || this.finish ? 30 : this.mode === 'move' ? 18 : this.mode === 'stagger' ? 14 : 28, dt);
    this.hips.position.y = lerp(this.hips.position.y, hipsY, k);
    this.torso.rotation.x = lerp(this.torso.rotation.x, torsoX, k);
    this.torso.rotation.z = lerp(this.torso.rotation.z, torsoZ, k);
    this.legL.rotation.z = lerp(this.legL.rotation.z, legLZ, k);
    this.legR.rotation.z = lerp(this.legR.rotation.z, legRZ, k);
    this.legL.rotation.x = lerp(this.legL.rotation.x, legLX, k);
    this.legR.rotation.x = lerp(this.legR.rotation.x, legRX, k);
    this.kneeL.rotation.x = lerp(this.kneeL.rotation.x, kneeLX, k);
    this.kneeR.rotation.x = lerp(this.kneeR.rotation.x, kneeRX, k);
    this.armL.rotation.x = lerp(this.armL.rotation.x, armLX, k);
    this.armR.rotation.x = lerp(this.armR.rotation.x, armRX, k);
    this.armL.rotation.z = lerp(this.armL.rotation.z, armLZ, k);
    this.armR.rotation.z = lerp(this.armR.rotation.z, armRZ, k);
    this.elbowL.rotation.x = lerp(this.elbowL.rotation.x, elbowLX, k);
    this.elbowR.rotation.x = lerp(this.elbowR.rotation.x, elbowRX, k);
  }

  private dribbleHeight() {
    return 0.12 + (DRIBBLE_TOP - 0.12) * Math.abs(Math.cos(Math.PI * this.dribbleT));
  }

  keepInBounds() {
    if (this.bounded) clampToCourt(this.pos);
  }

  /** Teleport (used to set up a check ball). */
  resetAt(x: number, z: number, facing: number) {
    this.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.facing = facing;
    this.mode = 'move';
    this.windup = 0;
    this.shootT = 0;
    this.actT = 0;
    this.slowT = 0;
    this.burstT = 0;
    this.tired = false;
    this.dribble = null;
    this.finish = null;
    this.lift = 0;
    this.dribbleT = 0;
    this.ballBlendT = 0;
    this.placeBall(0);
    this.sync();
  }

  /** Planted players (winding up or mid-shot) can't be pushed around. */
  get planted() {
    return this.mode !== 'move' && this.mode !== 'crouch';
  }

  /** In the air (shooting or blocking): can't grab loose balls or be bumped. */
  get airborne() {
    return (this.mode === 'shoot' && this.shootT < 0.5) || this.mode === 'block' || this.finish !== null;
  }

  sync() {
    this.root.position.copy(this.pos);
    this.root.position.y += this.lift;
    this.root.rotation.y = this.facing;
    this.root.updateMatrixWorld(true);
  }

  /** Where the ball is while dribbling (front-right of the player). */
  dribblePoint(out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.ballAt);
    return this.root.localToWorld(out);
  }

  /** Ball held in both hands (wind-up / release). */
  holdPoint(out: THREE.Vector3): THREE.Vector3 {
    this.handL.getWorldPosition(out);
    this.handR.getWorldPosition(this.tmp2);
    out.add(this.tmp2).multiplyScalar(0.5);
    out.y += 0.12;
    // nudge slightly forward
    out.x += Math.sin(this.facing) * 0.06;
    out.z += Math.cos(this.facing) * 0.06;
    return out;
  }

  /** Chest height, used as the target for the ball return pass. */
  chestPoint(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 1.25, 0.35);
    return this.root.localToWorld(out);
  }

  startWindup() {
    this.mode = 'windup';
    this.windup = 0;
  }

  startShot() {
    this.mode = 'shoot';
    this.shootT = 0;
  }

  startSteal() {
    this.mode = 'steal';
    this.actT = 0;
    // Lunge forward into the swipe.
    this.vel.x += Math.sin(this.facing) * 2.6;
    this.vel.z += Math.cos(this.facing) * 2.6;
  }

  startCrouch() {
    this.mode = 'crouch';
  }

  /** `high`: going up to meet someone at the rim. */
  startBlock(high = false) {
    this.mode = 'block';
    this.actT = 0;
    this.blockJump = high ? RIM_BLOCK_JUMP : BLOCK_JUMP;
  }

  /** Take off for the rim. `turn` is which way a 360 goes. */
  startFinish(kind: FinishKind, style: DunkStyle = 'one', turn = 1, slow = 1) {
    this.finish = new Finish(kind, this.pos, style, this.dribbleSide, turn, slow);
    this.finishYaw = this.facing;
    this.mode = kind;
    this.dribble = null;
    this.burstT = 0;
    this.windup = 0;
  }

  /** Where the ball is during a dunk or layup. */
  finishPoint(out: THREE.Vector3): THREE.Vector3 {
    const f = this.finish;
    if (!f) return this.holdPoint(out);
    if (f.kind === 'dunk' && f.style === 'two') {
      this.holdPoint(out);
    } else {
      (f.hand >= 0 ? this.handR : this.handL).getWorldPosition(out);
      // Resting on the palm.
      out.y += 0.14;
    }
    if (f.kind === 'dunk' && f.phase === 'fly') {
      // The last stretch goes exactly over the middle of the rim.
      const k = clamp((f.u - 0.74) / 0.26, 0, 1);
      out.lerp(this.tmp2.set(RIM_CENTER.x, RIM_CENTER.y + 0.24, RIM_CENTER.z), k * k * (3 - 2 * k));
    }
    return out;
  }

  /** Ankles broken: stumble for a moment. */
  stagger(time = 0.9, floored = false) {
    this.floored = floored;
    this.mode = 'stagger';
    this.actT = 0;
    this.staggerTime = time;
  }

  /** Celebration pose for a while (Infinity = until something else happens). */
  celebrate(kind: CelebrateKind, time = 1.1) {
    this.mode = 'celebrate';
    this.celebrateKind = kind;
    this.celebrateTime = time;
    this.actT = Math.random() * 0.2;
  }

  /** Stop casting shadows (cheap background characters). */
  noShadows() {
    this.root.traverse((o) => {
      o.castShadow = false;
    });
  }

  /** Point in front of the player a steal swipe reaches. */
  reachPoint(out: THREE.Vector3): THREE.Vector3 {
    out.set(0, 0.55, 0.78);
    return this.root.localToWorld(out);
  }

  /** Top of the raised hands (for blocks). */
  handsTop(out: THREE.Vector3): THREE.Vector3 {
    this.handL.getWorldPosition(out);
    this.handR.getWorldPosition(this.tmp2);
    out.add(this.tmp2).multiplyScalar(0.5);
    out.y += 0.08;
    return out;
  }

  /** Current block-jump height (0 when not jumping). */
  get jumpHeight() {
    if (this.mode !== 'block') return 0;
    const u = clamp(this.actT / BLOCK_TIME, 0, 1);
    return 4 * this.blockJump * u * (1 - u);
  }
}
