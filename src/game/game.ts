import * as THREE from 'three';
import { Ai, type Difficulty } from '../ai/ai';
import type { Sfx } from '../audio/sfx';
import { Ball, FireTrail, type BallEvent } from '../ball/ball';
import { RIM_CENTER, clamp, clampToCourt, damp, distToRim, lerp, shotPoints } from '../config';
import { Particles } from '../fx/particles';
import type { Input } from '../input/input';
import { pack2, pack3, packSegs, unpackSegs, type GameMsg, type ShotMsg, type StateMsg } from '../net/protocol';
import { COMBO_WINDOW, MAX_COMBO, MAX_ENERGY, MOVES, MOVE_BUFFER, type MoveCmd, type MoveKind } from '../player/moves';
import { AFTER_DUNK_ENERGY, DUNK_ENERGY, DUNK_RANGE, LAYUP_RANGE, type DunkStyle, type FinishKind } from '../player/finish';
import { LOOK_AWAY, LOOK_HOME, type PlayerLook } from '../player/look';
import { Player, lerpAngle, type PlayerMode } from '../player/player';
import {
  FILL_TIME,
  GREEN_CENTER,
  LAYUP_FILL,
  LAYUP_WIDTH,
  MISS_LABEL,
  OVERHOLD_LIMIT,
  TIMING_LABEL,
  greenWidth,
  judge,
  judgeLayup,
  planLayup,
  planShot,
  planSlam,
  type ShotPlan,
  type Timing,
} from '../shot/shot';
import type { GuideContext, GuideCue } from '../ui/guide';
import type { Hud } from '../ui/hud';
import { Crowd } from '../world/crowd';
import type { Hoop } from '../world/hoop';

/** online: a friend in another browser stands where the CPU would. */
export type Mode = 'practice' | 'versus' | 'online';
type Side = 0 | 1; // 0 = you, 1 = CPU or friend

/** The game's end of the connection to a friend. */
export interface NetLink {
  /** One of the two decides who gets a loose ball, so the screens never disagree. */
  readonly isHost: boolean;
  /** Seconds a message takes to arrive. */
  readonly delay: number;
  send(msg: GameMsg): void;
}

/**
 * check   ball checked at the top of the key, brief pause
 * live    someone has the ball
 * shot    ball in the air
 * loose   rebound up for grabs
 * dead    pause after a score or violation, then a new check
 * over    game finished
 */
type Phase = 'check' | 'live' | 'shot' | 'loose' | 'dead' | 'over';

/** One side's numbers for the results screen. */
export interface BoxScore {
  made: number;
  attempts: number;
  twoMade: number;
  twoAttempts: number;
  steals: number;
  blocks: number;
  dunks: number;
}

export interface Result {
  winner: Side;
  score: [number, number];
  made: number;
  attempts: number;
  best: number;
  steals: number;
  blocks: number;
  /** [you, CPU] */
  box: [BoxScore, BoxScore];
}

const BOX_KEYS = ['made', 'attempts', 'twoMade', 'twoAttempts', 'steals', 'blocks', 'dunks'] as const satisfies (keyof BoxScore)[];

const emptyBox = (): BoxScore => ({ made: 0, attempts: 0, twoMade: 0, twoAttempts: 0, steals: 0, blocks: 0, dunks: 0 });

export const WIN_SCORE = 11;
const SHOT_CLOCK = 12;
const FIRE_STREAK = 3;
const PICKUP_RANGE = 0.75;
/** Your reach for the rebound (m) when you've boxed the CPU out. */
const BOX_OUT_RANGE = 1.05;
const CHECK_TIME = 1.1;
/** On defense, a press shorter than this is a steal; longer is a block. */
const TAP_TIME = 0.16;
/** How fast (m/s) a block jump carries you toward the shooter. */
const LEAP_SPEED = 1.2;
/** Your steal success near the ball (the CPU's comes from its difficulty). */
const USER_STEAL = 0.45;
/** A contest can shrink the shooter's green window by up to this much. */
const CONTEST_SHRINK = 0.55;
/** Hands must get this close to the ball (m) to block it: yours, the CPU's. (You also leap at the shooter, so yours is tighter.) */
const BLOCK_REACH: [number, number] = [0.2, 0.32];
/** ...while at least this high in the jump (m). */
const BLOCK_MIN_HEIGHT = 0.3;
/** Reach (m) for blocking a ball that's still in the hand on its way to the rim. */
const RIM_BLOCK_REACH = 0.7;
const LAYUP_BLOCK_REACH = 0.58;
/** A defender this close (m) to the slam can get dunked on. */
const POSTER_RANGE = 1.05;
/** Dunks against you (and online, both ways) fly this much slower, so there's time to see them and jump. */
const SLOW_DUNK = 1.4;
/** Online: seconds between position updates. */
const SEND_EVERY = 0.05;
/** Online: give up waiting for a block to be confirmed (s). */
const CLAIM_TIME = 1;
/** Online: a breather when someone comes back to the game (s). */
const BACK_TIME = 1;
/** Online: base chance that a move drops a defender who's going the wrong way. */
const ANKLES_ONLINE = 0.22;
/** Online: the host sees the friend a little late, so the friend reaches further (m). */
const FRIEND_REACH = 0.2;

type ShotStyle = 'jump' | FinishKind;

export class Game {
  readonly user = new Player(LOOK_HOME);
  readonly cpu = new Player(LOOK_AWAY);
  readonly ball = new Ball();
  readonly trail = new FireTrail();
  readonly ai: Ai;

  mode: Mode = 'practice';
  phase: Phase = 'live';
  paused = true;
  onGameOver: (r: Result) => void = () => {};

  score: [number, number] = [0, 0];
  stats = { made: 0, attempts: 0, points: 0, streak: 0, best: 0, steals: 0, blocks: 0 };
  box: [BoxScore, BoxScore] = [emptyBox(), emptyBox()];

  private players: [Player, Player];
  private handler: Side | null = 0;
  private offense: Side = 0;
  private needsClear = false;
  private shotClock = SHOT_CLOCK;
  private phaseT = 0;
  private nextOffense: Side = 0;
  private winner: Side | null = null;

  private windupBy: Side | null = null;
  private meter = 0;
  private overHold = 0;
  private width = 0.15;
  /** Green width before any contest. */
  private baseWidth = 0.15;
  /** How contested the current wind-up is (0..1). */
  private contest = 0;
  /** Seconds since the last shot left the shooter's hands. */
  private flightT = 0;
  /** The CPU shot with you between it and the rim: the rebound is yours to lose. */
  private boxedOut = false;
  /** How long you've held the button on defense. */
  private defHoldT = 0;
  private pendingSteal: { side: Side; t: number } | null = null;
  /** Energy for dribble moves, 0..100. */
  energy: [number, number] = [MAX_ENERGY, MAX_ENERGY];
  /** Seconds since each side's last move ended, and the combo it's on. */
  private sinceMove: [number, number] = [9, 9];
  private combo: [number, number] = [0, 0];
  private lastMove: [string, string] = ['', ''];
  /** The defender read the move being done, so the ball is easier to steal. */
  private wasRead: [boolean, boolean] = [false, false];
  private queuedMove: MoveCmd | null = null;
  /** Shoot was pressed during a dribble move: shoot as soon as it ends. */
  private queuedShot = false;
  private movesUsed = 0;
  /** Shoot-around with a defender to try moves on. */
  defenderOn = false;
  /** A player who just got stripped can't grab the ball back for a moment. */
  private fumbleT: [number, number] = [0, 0];
  private lastDir = { x: 0, y: 0 };
  private lastDirT = 9;
  private defenseHintShown = false;
  private guideFor: GuideContext = 'attack';

  /** Online: the connection, what the friend last told us, and how long ago (s). */
  private net: NetLink | null = null;
  private friend: StateMsg | null = null;
  private friendAge = 0;
  private sendT = 0;
  /** Got a hand on their shot, and waiting to hear if it counts: the ball hangs there. */
  private claimT = 0;
  private claimed = false;
  private heldFlight = 0;
  /** The shot in the air has hit something (or gone in), so it can't be blocked. */
  private touched = false;
  /** One of us left the page: both wait. */
  private away = { me: false, friend: false };
  private holdT = 0;
  /** Where the game stood when the line dropped. */
  private kept: Pick<Game, 'score' | 'stats' | 'box'> & { streak: [number, number]; offense: Side; winner: Side | null } | null = null;

  // Juice
  readonly fx = new Particles();
  readonly crowd: Crowd;
  /** Names for the pop-ups and banners. */
  private you = 'YOU';
  private rival = 'CPU';
  /** Camera shake "trauma" (0..1), read by the camera. */
  shake = 0;
  /** Game-time multiplier (slow motion), eased. */
  timeScale = 1;
  private hitStopT = 0;
  /** The ball in the air will win the game: slow motion near the rim. */
  private bigShot = false;
  private flameAcc = [0, 0];
  private prevMode: [PlayerMode, PlayerMode] = ['move', 'move'];
  private confettiT = 0;
  private shot: { shooter: Side; points: 1 | 2; timing: Timing; style: ShotStyle; label?: string } | null = null;
  /** Real seconds of slow motion left (posterizers). */
  private slowMoT = 0;
  /** 0..1, the camera pushes in on dunks. */
  zoom = 0;
  private streak: [number, number] = [0, 0];
  private onFire: [boolean, boolean] = [false, false];

  private tmp = new THREE.Vector3();
  private ballReach = new THREE.Vector3();
  private head = new THREE.Vector3();
  private rimPopup = RIM_CENTER.clone().add(new THREE.Vector3(0, 0.55, 0));

  constructor(
    scene: THREE.Scene,
    private hoop: Hoop,
    private input: Input,
    private hud: Hud,
    private sfx: Sfx,
  ) {
    this.players = [this.user, this.cpu];
    this.ai = new Ai(this.cpu, this.user);
    scene.add(this.user.root, this.cpu.root, this.ball.mesh, this.trail.group, this.fx.group);
    this.crowd = new Crowd(scene);
    this.crowd.watch(this.ball.pos);
    this.ball.onEvent = (e) => this.onBallEvent(e);
    this.cpu.root.visible = false;
    this.user.resetAt(0, 8, Math.PI);
    this.ball.hold(this.user.dribblePoint(this.tmp));
  }

  // ------------------------------------------------------------ setup

  start(mode: Mode, difficulty: Difficulty) {
    this.mode = mode;
    this.paused = false;
    this.score = [0, 0];
    this.stats = { made: 0, attempts: 0, points: 0, streak: 0, best: 0, steals: 0, blocks: 0 };
    this.box = [emptyBox(), emptyBox()];
    this.streak = [0, 0];
    this.setFire(0, false);
    this.setFire(1, false);
    this.winner = null;
    this.bigShot = false;
    this.slowMoT = 0;
    this.energy = [MAX_ENERGY, MAX_ENERGY];
    this.combo = [0, 0];
    this.sinceMove = [9, 9];
    this.queuedMove = null;
    this.queuedShot = false;
    this.movesUsed = 0;
    this.ai.forget();
    this.input.takeMove();
    this.timeScale = 1;
    this.hitStopT = 0;
    this.confettiT = 0;
    this.windupBy = null;
    this.shot = null;
    this.ai.setDifficulty(difficulty);
    this.cpu.root.visible = this.cpuOn;
    this.cpu.hasBall = false;
    this.cpu.lookTarget = null;
    this.hud.setMode(mode);
    this.hud.setStats(this.stats);
    this.hud.setScore(this.score, null, null);

    if (mode === 'versus') {
      this.cpu.resetAt(3, 8, 0);
      this.setupCheck(0);
      this.hud.banner('FIRST TO 11', 'big', 'WIN BY 2 · MAKE IT, TAKE IT');
      this.hud.setControlHint(this.input.touchMode ? `BEAT ${this.rival} · FIRST TO 11` : 'WASD MOVE · HOLD SPACE TO SHOOT');
    } else {
      this.user.resetAt(0, 8, Math.PI);
      this.placeDefender();
      this.giveBall(0);
      this.phase = 'live';
      if (this.defenderOn) this.hud.setControlHint(this.movesHint());
      else this.hud.setControlHint(this.input.touchMode ? 'HOLD SHOOT, RELEASE IN THE GREEN' : 'WASD TO MOVE · HOLD SPACE, RELEASE IN THE GREEN');
    }
  }

  /**
   * A game against a friend. The host restarts play, so `first` (who gets the
   * ball) only matters there. `resume` picks up where a dropped game left off.
   */
  startOnline(net: NetLink, first: Side, resume = false) {
    const kept = resume ? this.kept : null;
    this.kept = null;
    this.start('online', 'normal');
    this.net = net;
    this.friend = null;
    this.sendT = 0;
    this.claimT = 0;
    this.away = { me: false, friend: false };
    this.holdT = 0;
    this.defenseHintShown = false;
    this.cpu.speedMul = 1;
    this.cpu.root.visible = true;
    if (kept) {
      this.score = kept.score;
      this.stats = kept.stats;
      this.box = kept.box;
      this.streak = kept.streak;
      this.winner = kept.winner;
      for (const s of [0, 1] as Side[]) this.setFire(s, this.streak[s] >= FIRE_STREAK);
    }
    const x = net.isHost ? -1.2 : 1.2;
    this.user.resetAt(x, 8.6, Math.PI);
    this.cpu.resetAt(-x, 8.6, Math.PI);
    this.user.hasBall = this.cpu.hasBall = false;
    this.handler = null;
    this.ball.hold(this.tmp.set(0, 0.12, 6));
    this.endPossession(kept ? kept.offense : first, 2);
    this.hud.setHint('');
    this.hud.banner(kept ? 'BACK IN IT' : 'FIRST TO 11', 'big', kept ? `${this.score[0]} - ${this.score[1]}` : `${this.you} VS ${this.rival} · WIN BY 2`);
  }

  /** Back to the empty court behind the title. */
  stopOnline() {
    if (!this.net) return;
    this.kept =
      this.phase === 'over'
        ? null
        : { score: this.score, stats: this.stats, box: this.box, streak: this.streak, winner: this.winner, offense: this.phase === 'dead' ? this.nextOffense : this.offense };
    this.net = null;
    this.friend = null;
    this.claimT = 0;
    this.holdT = 0;
    this.mode = 'practice';
    this.windupBy = null;
    this.winner = null;
    this.phase = 'live';
    this.setFire(0, false);
    this.setFire(1, false);
    this.cpu.root.visible = this.cpuOn;
    this.user.resetAt(0, 8, Math.PI);
    this.giveBall(0);
    this.hud.setHint('');
    this.hud.setMode('practice');
  }

  /** Someone left the page (or came back): nobody plays against a statue. */
  setAway(who: 'me' | 'friend', on: boolean) {
    if (!this.net || this.away[who] === on) return;
    this.away[who] = on;
    if (this.away.me || this.away.friend) {
      this.holdT = Infinity;
      if (this.away.friend) this.hud.setHint(`WAITING FOR ${this.rival} TO COME BACK`);
    } else {
      this.holdT = BACK_TIME;
      this.hud.setHint('');
      if (this.phase !== 'over') this.hud.banner('GET READY', 'big');
    }
  }

  /** A real game (CPU or friend), not the shoot-around. */
  private get match() {
    return this.mode !== 'practice';
  }

  private get rivalOn() {
    return this.cpuOn || this.net !== null;
  }

  /** Is the CPU on the court? */
  private get cpuOn() {
    return this.mode === 'versus' || (this.mode === 'practice' && this.defenderOn);
  }

  /** Dress both players. `you` may be empty (no name set). */
  wear(look: PlayerLook, cpuLook: PlayerLook, you: string, rival: string) {
    this.user.wear(look, you);
    this.cpu.wear(cpuLook, rival);
    this.you = you || 'YOU';
    this.rival = rival;
  }

  /** Shoot-around: bring in or send off a defender to try moves on. */
  setDefender(on: boolean) {
    this.defenderOn = on;
    if (this.mode !== 'practice') return;
    this.cpu.root.visible = on;
    this.placeDefender();
    this.hud.setControlHint(on ? this.movesHint() : '');
  }

  private placeDefender() {
    const { x, z } = this.user.pos;
    const d = Math.max(0.01, distToRim(x, z));
    const gap = Math.min(1.6, d * 0.5);
    this.cpu.resetAt(x + ((RIM_CENTER.x - x) / d) * gap, z + ((RIM_CENTER.z - z) / d) * gap, 0);
    this.cpu.keepInBounds();
    this.ai.forget();
  }

  private movesHint() {
    return this.input.touchMode
      ? 'FLICK SHOOT:\u00a0◀▶\u00a0CROSS · ▲\u00a0HESI · ▼\u00a0STEP‑BACK'
      : 'J / L CROSS · I HESI · K STEP-BACK · SHIFT FOR MORE';
  }

  private setupCheck(off: Side) {
    this.boxedOut = false;
    this.claimT = 0;
    this.claimed = false;
    this.friend = null; // what they said last was before the restart
    this.offense = off;
    this.needsClear = false;
    this.shotClock = SHOT_CLOCK;
    this.phase = 'check';
    this.phaseT = CHECK_TIME;
    this.windupBy = null;
    this.queuedMove = null;
    this.queuedShot = false;
    this.energy = [MAX_ENERGY, MAX_ENERGY];
    if (this.shot?.style === 'dunk') this.energy[this.shot.shooter] = AFTER_DUNK_ENERGY;
    const o = this.players[off];
    const d = this.players[1 - off];
    o.resetAt(0, 9.6, Math.PI);
    // A CPU that expects a drive waits closer to the rim.
    d.resetAt(0, 8.25 - (off === 0 && !this.net ? this.ai.dropBack : 0), 0);
    this.giveBall(off);
    if (off === 1) this.ai.onPossession();
    this.hud.banner(off === 0 ? 'YOUR BALL' : `${this.rival} BALL`, off === 0 ? 'you' : 'cpu', this.gamePointText());
    if (this.net?.isHost) this.net.send({ t: 'check', host: off === 0, ...this.tally() });
  }

  private gamePointText(): string {
    const [a, b] = this.score;
    const gp = (x: number, y: number) => x >= WIN_SCORE - 2 && x - y >= 1;
    if (gp(a, b) && gp(b, a)) return '';
    if (gp(a, b)) return `GAME POINT · ${this.you}`;
    if (gp(b, a)) return `GAME POINT · ${this.rival}`;
    return '';
  }

  private giveBall(side: Side) {
    const p = this.players[side];
    if (p.mode === 'crouch') p.mode = 'move';
    this.handler = side;
    this.players[side].hasBall = true;
    this.players[1 - side].hasBall = false;
    this.ball.hold(this.players[side].dribblePoint(this.tmp));
  }

  // ------------------------------------------------------------ frame

  /** Is this side on fire? (Music gets busier.) */
  isOnFire(side: Side) {
    return this.onFire[side];
  }

  update(realDt: number) {
    if (this.holdT > 0) {
      this.holdT -= realDt;
      return;
    }
    // Juice: hit-stop freezes the action for a few frames, slow motion eases in and out.
    let dt = realDt;
    if (this.hitStopT > 0) {
      this.hitStopT -= realDt;
      dt *= 0.05;
    }
    const dunker = this.dunker();
    const flair = dunker !== null && dunker.finish!.u > 0.45 && (dunker.finish!.style === 'spin360' || this.winsWith(dunker === this.user ? 0 : 1, 1));
    this.slowMoT = Math.max(0, this.slowMoT - realDt);
    // (Online both clocks have to run at the same speed, so no slow motion.)
    const slow = this.mode !== 'online' && (flair || this.slowMoT > 0 || (this.bigShot && this.phase === 'shot' && this.ball.pos.distanceTo(RIM_CENTER) < 1.8));
    this.zoom = lerp(this.zoom, this.players.some((p) => p.mode === 'dunk') ? 1 : 0, damp(this.zoom > 0.5 ? 3 : 6, realDt));
    this.timeScale = lerp(this.timeScale, slow ? 0.35 : 1, damp(slow ? 10 : 4, realDt));
    dt *= this.timeScale;
    this.shake = Math.max(0, this.shake - realDt * 1.6);
    this.updateJuice(dt, realDt);

    const versus = this.match;
    const live = this.phase === 'live';

    if (this.phase === 'shot') this.flightT += dt;
    this.updateEnergy(dt);
    this.fumbleT[0] = Math.max(0, this.fumbleT[0] - dt);
    this.fumbleT[1] = Math.max(0, this.fumbleT[1] - dt);

    // CPU decisions
    if (this.cpuOn) {
      this.ai.update(dt, {
        oppMeter: this.windupBy === 0 && this.user.mode === 'windup' ? this.meter : 0,
        oppShotJustLeft: this.phase === 'shot' && this.shot?.shooter === 0 && this.flightT < 0.2,
        live,
        passive: !versus,
        iHaveBall: this.handler === 1,
        oppHasBall: this.handler === 0,
        needsClear: this.needsClear && this.handler === 1,
        shotClock: this.shotClock,
        ballInFlight: versus && this.phase === 'shot',
        ballLoose: versus && this.phase === 'loose',
        boxedOut: this.boxedOut,
        oppWindingUp: this.windupBy === 0 && this.user.mode === 'windup',
        oppAtRim: this.user.finish?.phase === 'fly' && this.user.hasBall ? this.user.finish.kind : null,
        ball: this.ball,
        ballReach: this.reachablePoint(this.ballReach),
      });
    }

    // Your button: shoot on offense, steal (tap) / block (hold + release) on defense.
    const onDefense =
      versus &&
      ((live && this.handler === 1) || (this.phase === 'shot' && this.shot?.shooter === 1 && this.flightT < 0.25));
    if (onDefense) {
      this.userDefense(dt);
    } else {
      if (this.user.mode === 'crouch') this.user.mode = 'move';
      if (live && this.windupBy === null && this.handler === 0 && this.user.mode === 'move') {
        if (this.input.actionPressed && versus && this.needsClear) this.hud.popup('CLEAR IT FIRST', this.head, 'timing', -24);
        else if (this.user.dribble) {
          // Shooting out of a move: keep holding and the shot starts when it ends.
          if (this.input.actionPressed) this.queuedShot = true;
          if (!this.input.actionHeld) this.queuedShot = false;
        } else if (this.input.actionPressed || (this.queuedShot && this.input.actionHeld)) {
          this.startShot(0);
        }
      }
    }
    if (!this.user.dribble) this.queuedShot = false;
    this.userMoves(dt, live);

    // CPU actions
    if (this.mode === 'versus') {
      if (live && this.windupBy === null && this.handler === 1 && this.ai.wantShoot && this.cpu.mode === 'move') {
        this.startShot(1);
      }
      if (this.ai.wantSteal && live && this.handler === 0 && this.cpu.mode === 'move') this.doSteal(1);
      if (this.ai.wantBlock && this.cpu.mode === 'move' && (this.windupBy === 0 || this.phase === 'shot' || this.user.finish)) {
        this.cpu.startBlock(this.user.finish !== null);
        this.sfx.jump();
      }
      if (this.ai.wantMove && live && this.handler === 1 && this.windupBy === null && this.cpu.mode === 'move') {
        const w = this.ai.wantMove;
        this.doMove(1, w.kind, this.moveDir(1, w), w.dir || 1);
      }
    }

    // Face the ball handler when defending.
    this.user.lookTarget = versus && this.handler === 1 && (live || this.phase === 'check') ? this.cpu.pos : null;

    // Move players
    const frozen = this.phase === 'check' || this.phase === 'over';
    const zero = { x: 0, y: 0 };
    const hit0 = this.user.update(dt, frozen ? zero : this.input.move);
    const hit1 = this.net ? this.updateFriend(dt) : this.cpuOn ? this.cpu.update(dt, frozen ? zero : this.ai.move) : false;
    if (this.rivalOn) this.separate();
    this.head.copy(this.user.pos).setY(2.35 + this.user.lift);

    // Steal swipes connect a beat after they start.
    if (this.pendingSteal) {
      this.pendingSteal.t -= dt;
      if (this.pendingSteal.t <= 0) {
        const side = this.pendingSteal.side;
        this.pendingSteal = null;
        this.resolveSteal(side);
      }
    }

    // Keep holding shoot to hang on the rim.
    if (this.user.finish) this.user.finish.holdOn = this.input.actionHeld;
    if (this.cpu.finish) this.cpu.finish.holdOn = this.net ? !!this.friend?.h : this.cpuHangs;
    for (const side of [0, 1] as Side[]) {
      const f = this.players[side].finish;
      if (!f?.slamNow) continue;
      f.slamNow = false;
      if (this.net && side === 1) continue; // their screen says when it goes down
      if (this.handler === side) this.slam(side);
    }

    // Wind-up meter
    if (this.windupBy !== null) {
      const w = this.windupBy;
      const layup = this.players[w].mode === 'layup';
      if (this.meter < 1) this.meter = Math.min(1, this.meter + dt / (layup ? LAYUP_FILL : FILL_TIME));
      else this.overHold += dt;
      this.players[w].windup = this.meter;
      // A defender closing out shrinks the green window live.
      this.contest = this.contestOn(w);
      this.width = this.baseWidth * (1 - CONTEST_SHRINK * this.contest);
      if (w === 0) {
        this.hud.setMeter(this.meter);
        this.hud.setGreen(GREEN_CENTER, this.width, this.contest > 0.45);
      }
      const letGo = w === 0 ? !this.input.actionHeld : this.meter >= this.ai.targetM;
      // A layup has to leave the hand before the jump comes down.
      if (this.net && w === 1) {
        // They let go on their own screen, and we get the shot from there.
      } else if (letGo || this.overHold >= OVERHOLD_LIMIT || (layup && this.players[w].finish!.u > 0.96)) this.release(w);
    }

    // Ball follows whoever has it
    if (this.handler !== null) {
      const h = this.players[this.handler];
      if (h.finish) this.ball.hold(h.finishPoint(this.tmp));
      else if (this.windupBy === this.handler) this.ball.hold(h.holdPoint(this.tmp));
      else this.ball.hold(h.dribblePoint(this.tmp));
      if ((this.handler === 0 && hit0) || (this.handler === 1 && hit1)) this.sfx.dribble(this.handler === 0 ? 1 : 0.6);
    }

    this.checkRimBlock();
    if (this.claimT > 0) {
      this.heldFlight += dt;
      this.claimT -= realDt;
      if (this.claimT <= 0) this.letFly();
    } else {
      this.ball.update(dt);
    }
    this.checkBlock();
    this.updatePhase(dt);
    if (this.net) this.sendState(realDt);

    const fireShooter = this.handler ?? this.shot?.shooter ?? null;
    if (fireShooter !== null && this.onFire[fireShooter] && (this.phase === 'shot' || this.windupBy !== null)) {
      this.trail.emit(this.ball.pos, this.phase === 'shot' ? 3 : 1);
    }
    this.trail.update(dt);

    // HUD
    const atRim = live && this.handler === 0 && this.windupBy === null && this.user.mode === 'move' ? this.finishFor(0) : null;
    this.hud.setZone(this.handler === 0 ? shotPoints(this.user.pos.x, this.user.pos.z) : null, atRim);
    this.hoop.hanging = this.players.some((p) => p.finish?.phase === 'hang');
    this.hud.placeMeter(this.head);
    const showEnergy = this.handler === 0 && live && (this.energy[0] < MAX_ENERGY - 1 || this.user.tired);
    this.hud.setEnergy(showEnergy ? this.energy[0] / MAX_ENERGY : null, this.user.tired, this.user.pos);
    if (versus) {
      this.hud.setScore(this.score, this.phase === 'over' ? null : this.offense, this.showClock() ? this.shotClock : null);
      this.hud.setClear(this.needsClear && this.handler === 0 && this.phase === 'live');
      this.hud.setDefense(this.handler === 1 && (this.phase === 'live' || this.phase === 'check'));
      const up = this.windupBy === 1 || (this.handler === 1 && this.cpu.finish?.phase === 'fly');
      this.hud.setShotTell(up ? this.tmp.copy(this.cpu.pos).setY(3.05 + this.cpu.lift) : null);
    }
    this.updateGuide(atRim);
  }

  /** The on-screen controls follow what you can do right now. */
  private updateGuide(atRim: FinishKind | null) {
    let cue: GuideCue | null = null;
    if (this.mode === 'practice' || this.handler === 0) this.guideFor = 'attack';
    else if (this.handler === 1) this.guideFor = 'defend';
    else if (this.phase === 'loose' || (this.phase === 'shot' && this.flightT > 0.25)) this.guideFor = 'loose';
    if (this.guideFor === 'attack') {
      if (this.windupBy === 0) cue = { id: 'shoot', label: 'LET GO IN THE GREEN' };
      else if (atRim) cue = { id: 'shoot', label: atRim === 'dunk' ? 'DUNK!' : 'LAYUP!' };
      else if (this.needsClear && this.handler === 0) cue = { id: 'move', label: 'GO PAST THE ARC' };
    } else if (this.guideFor === 'defend') {
      if (this.windupBy === 1 || this.cpu.finish?.phase === 'fly') cue = { id: 'block', label: 'BLOCK IT NOW!' };
    }
    this.hud.guide.show(this.guideFor, cue, this.input.touchMode);
  }

  private showClock() {
    return this.phase === 'live' || this.phase === 'check';
  }

  private updatePhase(dt: number) {
    const versus = this.match;
    switch (this.phase) {
      case 'check':
        this.phaseT -= dt;
        if (this.phaseT <= 0) {
          this.phase = 'live';
          this.hud.banner('GO!', 'go');
        }
        break;

      case 'live':
        if (!versus) break;
        if (this.windupBy === null && !(this.handler !== null && this.players[this.handler].finish)) this.shotClock -= dt;
        if (this.shotClock <= 0) {
          this.shotClock = 0;
          if (this.net && this.handler === 1) break; // they call their own clock
          this.net?.send({ t: 'clock' });
          this.violation();
          break;
        }
        if (this.needsClear && this.handler !== null) {
          const h = this.players[this.handler];
          if (shotPoints(h.pos.x, h.pos.z) === 2) {
            this.needsClear = false;
            if (this.handler === 0) this.hud.popup('CLEARED', this.head, 'green', -24);
          }
        }
        break;

      case 'shot':
        if (this.ball.state === 'loose') {
          this.phase = 'loose';
          this.phaseT = 0;
        }
        break;

      case 'loose':
        this.phaseT += dt;
        this.tryPickup();
        // Practice: the ball comes back to you if you don't chase it.
        if (this.mode === 'practice' && this.phase === 'loose' && this.ball.state === 'loose' && this.ball.looseTime > 1.4) {
          this.ball.returnTo(this.user.chestPoint(this.tmp));
        }
        break;

      case 'dead':
        this.phaseT -= dt;
        // Online the host restarts play.
        if (this.phaseT <= 0 && (!this.net || this.net.isHost)) {
          if (this.winner !== null) this.finish(this.winner);
          else this.setupCheck(this.nextOffense);
        }
        break;

      case 'over':
        break;
    }
  }

  private violation() {
    this.hud.banner('SHOT CLOCK', 'miss', this.offense === 0 ? `${this.rival} BALL` : 'YOUR BALL');
    this.sfx.buzzer();
    this.input.vibrate(90);
    this.endPossession((1 - this.offense) as Side, 1.2);
  }

  /** Stop play for a moment, then check the ball to `next`. */
  private endPossession(next: Side, delay: number) {
    this.phase = 'dead';
    this.phaseT = delay;
    this.nextOffense = next;
    this.windupBy = null;
  }

  /**
   * Where a player can stand to grab the ball. A ball by the fence or under
   * the backboard is outside the walkable area, so it's picked up from the
   * nearest spot a player can reach.
   */
  reachablePoint(out: THREE.Vector3): THREE.Vector3 {
    return clampToCourt(out.set(this.ball.pos.x, 0, this.ball.pos.z));
  }

  private tryPickup() {
    if (this.ball.state !== 'loose' || this.ball.pos.y > 1.7) return;
    if (this.net && !this.net.isHost) return; // the host decides
    const target = this.reachablePoint(this.tmp);
    let best: Side | null = null;
    let bestD = 99;
    const sides: Side[] = this.mode === 'practice' ? [0] : [0, 1];
    for (const s of sides) {
      const p = this.players[s];
      if (p.airborne || p.mode === 'stagger' || this.fumbleT[s] > 0) continue;
      const d = Math.hypot(target.x - p.pos.x, target.z - p.pos.z);
      if (d < bestD && d < (s === 0 && this.boxedOut ? BOX_OUT_RANGE : PICKUP_RANGE + (this.net && s === 1 ? FRIEND_REACH : 0))) {
        bestD = d;
        best = s;
      }
    }
    if (best === null) return;
    this.pickUp(best);
    this.net?.send({ t: 'ball', host: best === 0 });
  }

  private pickUp(side: Side) {
    this.boxedOut = false;
    this.giveBall(side);
    this.phase = 'live';
    this.sfx.catchBall();
    if (!this.match) return;

    this.shotClock = SHOT_CLOCK;
    if (side !== this.offense) {
      // Defensive rebound or loose-ball recovery: possession changes and the ball must be cleared.
      this.offense = side;
      this.needsClear = shotPoints(this.players[side].pos.x, this.players[side].pos.z) === 1;
      this.hud.popup(side === 0 ? 'REBOUND' : `${this.rival} BOARD`, this.players[side].pos.clone().setY(2.4), side === 0 ? 'make' : 'cpu');
    } else {
      this.needsClear = false;
      this.hud.popup('OFF. BOARD', this.players[side].pos.clone().setY(2.4), side === 0 ? 'make' : 'cpu');
    }
    if (side === 1) this.ai.onPossession();
  }

  /** Players can't walk through each other. */
  private separate() {
    const a = this.user;
    const b = this.cpu;
    const dx = b.pos.x - a.pos.x;
    const dz = b.pos.z - a.pos.z;
    const d = Math.hypot(dx, dz);
    // A spin slides right past a defender's body.
    const spinner = a.dribble?.kind === 'spin' ? a : b.dribble?.kind === 'spin' ? b : null;
    const min = spinner ? 0.5 : 0.72;
    if (d >= min || d < 1e-4) return;
    const push = min - d;
    const nx = dx / d;
    const nz = dz / d;
    let wa = 0.5;
    // Online each player gives way on their own screen.
    if (this.net) {
      if (a.finish) return;
      wa = b.finish ? 1 : 0.5;
      a.pos.x -= nx * push * wa;
      a.pos.z -= nz * push * wa;
      a.keepInBounds();
      a.sync();
      return;
    }
    // Someone flying to the rim doesn't get nudged off their path.
    if (a.finish || b.finish) wa = a.finish && b.finish ? 0.5 : a.finish ? 0 : 1;
    else if (spinner) wa = spinner === a ? 0.15 : 0.85;
    else if (a.planted && !b.planted) wa = 0;
    else if (b.planted && !a.planted) wa = 1;
    a.pos.x -= nx * push * wa;
    a.pos.z -= nz * push * wa;
    b.pos.x += nx * push * (1 - wa);
    b.pos.z += nz * push * (1 - wa);
    a.keepInBounds();
    b.keepInBounds();
    a.sync();
    b.sync();
  }

  // ------------------------------------------------------------ at the rim

  private cpuHangs = false;

  /** Whoever is in the air on a dunk with the ball. */
  private dunker(): Player | null {
    return this.players.find((p) => p.mode === 'dunk' && p.finish?.phase === 'fly' && p.hasBall) ?? null;
  }

  /** Would this side win the game by scoring `pts` right now? */
  private winsWith(side: Side, pts: number) {
    const mine = this.score[side] + pts;
    return this.match && mine >= WIN_SCORE && mine - this.score[1 - side] >= 2;
  }

  /**
   * What pressing shoot would do right now when driving at the rim.
   * Null means a regular jump shot (standing still, too far, or moving away).
   */
  private finishFor(side: Side): FinishKind | null {
    if (this.match && this.needsClear) return null;
    const p = this.players[side];
    const dx = RIM_CENTER.x - p.pos.x;
    const dz = RIM_CENTER.z - p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    if (d > DUNK_RANGE) return null;
    const m = side === 0 ? this.input.move : this.ai.move;
    const toward = (p.vel.x * dx + p.vel.z * dz) / d;
    const steer = (m.x * dx - m.y * dz) / d;
    if (toward < 1.4 || steer < 0.2) return null;
    const canFly = !p.tired && this.energy[side] >= DUNK_ENERGY && (side === 0 || this.ai.dunks);
    // No room to swing around the board from right beside it.
    const besideBoard = p.pos.z < 1.9 && d < 2.1;
    if (toward > 2.7 && canFly && !besideBoard && !this.guarded(side, dx / d, dz / d)) return 'dunk';
    return d < LAYUP_RANGE ? 'layup' : null;
  }

  /** A defender right there (beside or in front), still on their feet and paying attention. */
  private guarded(side: Side, nx: number, nz: number): boolean {
    if (!this.rivalOn) return false;
    const p = this.players[side];
    const def = this.players[1 - side];
    if (def.mode === 'stagger' || def.mode === 'steal' || (side === 0 && this.ai.isShaken)) return false;
    const ex = def.pos.x - p.pos.x;
    const ez = def.pos.z - p.pos.z;
    const dist = Math.hypot(ex, ez);
    const ahead = ex * nx + ez * nz;
    // Waiting under the rim: no free dunks.
    if (distToRim(def.pos.x, def.pos.z) < 1.5) return true;
    // Right next to you, or standing anywhere in the lane to the rim.
    if (dist < 1.05) return ahead > -0.15 * dist;
    return ahead > 0 && ahead < distToRim(p.pos.x, p.pos.z) && Math.abs(ex * nz - ez * nx) < 0.85;
  }

  /** Shoot pressed: dunk, layup or jump shot, whatever fits. */
  private startShot(side: Side) {
    const kind = this.finishFor(side);
    const p = this.players[side];
    if (side === 0) this.ai.sawShot(kind !== null);
    if (kind === 'dunk') {
      this.energy[side] = Math.max(0, this.energy[side] - DUNK_ENERGY);
      let style: DunkStyle = Math.random() < 0.45 ? 'two' : 'one';
      // Straight out of a spin: go all the way around.
      const spun = this.moveKind[side] === 'spin' && this.sinceMove[side] < 0.7;
      if (spun || (side === 0 && this.mode === 'practice' && Math.random() < 0.12)) style = 'spin360';
      p.startFinish('dunk', style, p.pos.x >= 0 ? 1 : -1, side === 1 || this.net ? SLOW_DUNK : 1);
      this.cpuHangs = side === 1 && Math.random() < 0.6;
      this.net?.send({ t: 'finish', kind, style, turn: p.finish!.turn, p: pack2(p.pos) });
      this.sfx.takeoff();
      this.fx.burst('dust', p.pos, 9, 0.9);
      if (side === 0) this.input.vibrate(12);
      return;
    }
    if (kind === 'layup') {
      p.startFinish('layup');
      this.net?.send({ t: 'finish', kind, style: 'one', turn: 1, p: pack2(p.pos) });
      this.windupBy = side;
      this.meter = 0;
      this.overHold = 0;
      this.baseWidth = LAYUP_WIDTH * (this.onFire[side] ? 1.2 : 1);
      this.contest = this.contestOn(side);
      this.width = this.baseWidth * (1 - CONTEST_SHRINK * this.contest);
      if (side === 0) this.hud.showMeter(GREEN_CENTER, this.width, this.contest > 0.45);
      else {
        this.ai.pickRelease();
        this.sfx.tell();
      }
      this.sfx.jump();
      return;
    }
    this.startWindup(side);
  }

  /** The dunk gets there: ball through the rim, and maybe through a defender. */
  private slam(side: Side) {
    const p = this.players[side];
    const def = this.players[1 - side];
    const style = p.finish!.style;
    const names: Record<DunkStyle, string> = { one: 'SLAM!', two: 'TWO-HAND JAM!', spin360: '360!' };
    let label = names[style];

    // Dunked on: they jumped too late, or just stood there.
    let poster = false;
    if (this.rivalOn && def.mode !== 'stagger') {
      const dist = Math.hypot(def.pos.x - p.pos.x, def.pos.z - p.pos.z);
      const jumping = def.mode === 'block' ? Math.random() < 0.6 : def.mode === 'crouch';
      poster = dist < POSTER_RANGE && (jumping || Math.random() < 0.1);
    }
    if (poster) {
      label = 'POSTERIZED!';
      def.stagger(1.5, true);
      this.fx.burst('dust', def.pos, 16, 1.3);
      this.sfx.thud();
      this.slowMoT = 0.5;
    }

    this.slamDown(side, planSlam(this.ball.pos), label, poster);
  }

  private slamDown(side: Side, plan: Pick<ShotPlan, 'segs' | 'exitVel'>, label: string, poster: boolean) {
    if (side === 0) this.sendShot(plan, 1, 'perfect', 'dunk', label);
    this.ball.launch(plan.segs, plan.exitVel);
    this.players[side].hasBall = false;
    this.handler = null;
    this.windupBy = null;
    this.phase = 'shot';
    this.touched = false;
    this.flightT = 9; // too late to block
    this.shot = { shooter: side, points: 1, timing: 'perfect', style: 'dunk', label };
    this.box[side].attempts++;
    this.box[side].dunks++;
    if (side === 0) {
      this.stats.attempts++;
      this.hud.setStats(this.stats);
      this.input.vibrate(poster ? [50, 40, 90] : [45, 30, 45]);
    }
    this.hoop.slam(poster ? 1.3 : 1);
    this.sfx.dunk(poster ? 1.2 : 1);
    this.fx.burst('spark', RIM_CENTER, poster ? 26 : 16, 1.1);
    this.hitStopT = poster ? 0.12 : 0.07;
    this.shake = Math.max(this.shake, poster ? 0.7 : 0.5);
  }

  /** A jumping defender can reach a dunk or layup before it leaves the hand. */
  private checkRimBlock() {
    if (!this.match || this.phase !== 'live' || this.handler === null) return;
    const side = this.handler;
    if (this.net && (side === 0 || this.claimed)) return; // the defender's screen judges it
    const p = this.players[side];
    const f = p.finish;
    // A layup can't be touched until you've had a fair chance to let it go.
    if (!f || f.phase !== 'fly' || f.u < (f.kind === 'layup' ? 0.42 : 0.3)) return;
    const def = this.players[1 - side];
    if (def.mode !== 'block' || def.jumpHeight < 0.35) return;
    const hands = def.handsTop(this.tmp);
    // Your reach is a bit longer than the CPU's on layups: it has perfect timing, you don't.
    const reach = f.kind === 'layup' && side === 0 ? LAYUP_BLOCK_REACH : RIM_BLOCK_REACH + (f.kind === 'layup' ? 0.1 : 0);
    if (hands.distanceTo(this.ball.pos) > reach) return;
    if (this.net) return this.claimBlock(f.kind);

    this.swat(side, def, this.stuff(side));
  }

  /** Blocked before it left the hand: the dunk or layup is over. Returns what the pop-up says. */
  private stuff(side: Side): string | null {
    const p = this.players[side];
    const f = p.finish!;
    this.box[side].attempts++;
    if (side === 0) {
      this.stats.attempts++;
      this.hud.hideMeter();
    }
    f.stuffed = true;
    f.startDrop(p.pos);
    p.hasBall = false;
    this.handler = null;
    this.windupBy = null;
    this.phase = 'shot';
    this.shot = { shooter: side, points: 1, timing: 'early', style: f.kind };
    return f.kind === 'dunk' ? 'DENIED!' : null;
  }

  // ------------------------------------------------------------ shooting

  private startWindup(side: Side) {
    const p = this.players[side];
    this.claimed = false;
    this.windupBy = side;
    this.meter = 0;
    this.overHold = 0;
    this.baseWidth = greenWidth(distToRim(p.pos.x, p.pos.z), this.onFire[side]);
    this.contest = this.contestOn(side);
    this.width = this.baseWidth * (1 - CONTEST_SHRINK * this.contest);
    p.startWindup();
    if (side === 0) this.net?.send({ t: 'windup' });
    if (side === 0) this.hud.showMeter(GREEN_CENTER, this.width, this.contest > 0.45);
    else {
      this.ai.pickRelease();
      this.sfx.tell();
    }
  }

  private release(side: Side) {
    const p = this.players[side];
    let m = this.overHold >= OVERHOLD_LIMIT ? 1.08 : this.meter;
    if (side === 1) m = clamp(m + this.ai.rattle(this.contest), 0.1, 1.15);
    const layup = p.mode === 'layup';
    const { timing, outcome } = layup ? judgeLayup(m, this.width) : judge(m, this.width);
    const points = shotPoints(p.pos.x, p.pos.z);

    const from = (layup ? p.finishPoint(this.tmp) : p.holdPoint(this.tmp)).clone();
    from.y += layup ? 0.05 : 0.3; // a jumper leaves at the top of the jump
    const plan = layup ? planLayup(from, m, outcome) : planShot(from, m, outcome);
    this.ball.launch(plan.segs, plan.exitVel);
    if (side === 0) this.sendShot(plan, points, timing, layup ? 'layup' : 'jump');
    if (!layup) p.startShot();
    p.hasBall = false;
    this.handler = null;
    this.windupBy = null;
    this.phase = 'shot';
    this.touched = false;
    this.flightT = 0;
    this.shot = { shooter: side, points, timing, style: layup ? 'layup' : 'jump' };
    const u = this.user.pos;
    const c = this.cpu.pos;
    this.boxedOut = side === 1 && distToRim(u.x, u.z) < distToRim(c.x, c.z) - 0.2 && Math.hypot(u.x - c.x, u.z - c.z) < 2.8;
    this.box[side].attempts++;
    if (points === 2) this.box[side].twoAttempts++;
    if (timing === 'perfect') this.fx.burst('sparkle', from, 10, 0.7);
    if (this.mode === 'versus' && plan.made) {
      const mine = this.score[side] + points;
      this.bigShot = mine >= WIN_SCORE && mine - this.score[1 - side] >= 2;
    }
    const contested = this.contest > 0.5;

    if (side === 0) {
      this.stats.attempts++;
      this.hud.setStats(this.stats);
      this.hud.releaseMeter(m, timing === 'perfect');
      this.hud.popup(TIMING_LABEL[timing], this.head, timing === 'perfect' ? 'green' : 'timing', -24);
      if (timing === 'perfect') {
        this.sfx.green();
        this.input.vibrate(22);
      } else {
        this.sfx.release();
        this.input.vibrate(8);
      }
      if (contested) this.hud.popup('CONTESTED', this.head, 'miss', -48);
      if (this.stats.attempts === 2) {
        this.hud.setHint('');
        // Next thing to learn, unless you found it already.
        if (this.movesUsed < 2) window.setTimeout(() => this.teachMoves(), 1500);
      }
    } else {
      this.sfx.release();
      if (contested) this.hud.popup('GOOD CONTEST', this.cpu.pos.clone().setY(2.6), 'make');
    }
  }

  private setFire(side: Side, on: boolean) {
    this.onFire[side] = on;
    if (side === 0) this.hud.setFire(on);
  }

  private onBallEvent(e: BallEvent) {
    const versus = this.match;
    if (this.phase === 'shot') this.touched = true;
    const shooter = this.shot?.shooter ?? 0;
    switch (e.type) {
      case 'rim':
        this.hoop.clank(e.strength);
        this.sfx.rim(e.strength);
        if (e.strength > 0.5) this.shake = Math.max(this.shake, 0.18 * e.strength);
        break;
      case 'board':
        this.sfx.board();
        break;
      case 'floor':
        this.sfx.bounce(e.speed);
        if (e.speed > 3.5) this.fx.burst('dust', this.ball.pos, 4, 0.6);
        break;
      case 'score': {
        const pts = this.shot?.points ?? 1;
        this.streak[shooter]++;
        this.box[shooter].made++;
        if (pts === 2) this.box[shooter].twoMade++;
        if (shooter === 0) {
          this.stats.made++;
          this.stats.points += pts;
          this.stats.streak = this.streak[0];
          this.stats.best = Math.max(this.stats.best, this.streak[0]);
          this.hud.setStats(this.stats);
        }
        this.hoop.swish(e.swish);
        this.sfx.swish(e.swish);
        if (shooter === 0) this.input.vibrate(e.swish ? [18, 50, 18] : 16);
        const style = this.shot?.style ?? 'jump';
        const dunk = style === 'dunk';
        const label = this.shot?.label ?? (style === 'layup' ? 'LAYUP!' : e.swish ? 'SWISH!' : 'BUCKET!');
        this.hud.popup(shooter === 0 ? label : `${this.rival} ${label}`, this.rimPopup, shooter === 0 ? (dunk ? 'dunk' : e.swish ? 'swish' : 'make') : 'cpu');
        this.hud.popup(`+${pts}`, this.rimPopup, shooter === 0 ? 'points' : 'cpu', 30);
        // Juice for the make
        if (e.swish) this.fx.burst('sparkle', RIM_CENTER, 14, 1);
        if (this.onFire[shooter]) {
          this.fx.burst('flame', RIM_CENTER, 22, 1.4);
          this.fx.burst('spark', RIM_CENTER, 12, 0.8);
        }
        const big = e.swish || pts === 2 || dunk || this.onFire[shooter];
        const sp = this.players[shooter];
        if (versus && sp.mode === 'move' && !sp.hasBall) sp.celebrate(big ? 'cheer' : 'flex', 1.0);
        if (shooter === 0) {
          this.crowd.react('cheer', big ? 1 : 0.5);
          this.sfx.cheer(dunk ? 1.3 : big ? 1 : 0.6);
          if (dunk) this.sfx.ooh();
        } else if (versus) {
          this.crowd.react('groan', 0.6);
          this.sfx.groan();
        }
        if (this.streak[shooter] === FIRE_STREAK - 1) {
          this.sfx.heatUp();
          this.hud.popup(shooter === 0 ? 'HEATING UP' : `${this.rival} HEATING UP`, this.rimPopup, 'fire', -36);
        }
        if (this.streak[shooter] === FIRE_STREAK) {
          this.setFire(shooter, true);
          this.sfx.fire();
          this.hud.popup(shooter === 0 ? 'ON FIRE!' : `${this.rival} ON FIRE`, this.rimPopup, 'fire', -36);
          this.fx.burst('flame', sp.pos.clone().setY(0.2), 30, 1.6);
          this.shake = Math.max(this.shake, 0.25);
        }
        if (versus) {
          this.score[shooter] += pts;
          const [a, b] = this.score;
          const mine = shooter === 0 ? a : b;
          const theirs = shooter === 0 ? b : a;
          if (mine >= WIN_SCORE && mine - theirs >= 2) {
            this.winner = shooter;
            this.endPossession(shooter, dunk ? 1.9 : 1.4);
          } else {
            // Make it, take it. (A dunker needs time to come down.)
            this.endPossession(shooter, dunk ? 1.9 : 1.2);
          }
        }
        break;
      }
      case 'miss':
        this.streak[shooter] = 0;
        // Landing from a layup under the rim, you don't just grab your own miss.
        if (this.shot?.style === 'layup' && versus) this.fumbleT[shooter] = 1;
        if (shooter === 0) {
          this.stats.streak = 0;
          this.hud.setStats(this.stats);
        }
        this.hud.popup(MISS_LABEL[e.reason], this.rimPopup, shooter === 0 ? 'miss' : 'cpu');
        if (e.reason === 'inOut') {
          this.crowd.react('ooh', 0.7);
          this.sfx.ooh();
        }
        if (this.onFire[shooter]) {
          this.setFire(shooter, false);
          this.hud.popup(shooter === 0 ? 'COOLED OFF' : `${this.rival} COOLED OFF`, this.rimPopup, 'timing', 30);
        }
        break;
      case 'returned':
        this.pickUp(0);
        break;
    }
  }

  private finish(winner: Side) {
    if (this.net?.isHost) this.net.send({ t: 'over', ...this.tally() });
    this.phase = 'over';
    // The ball stays loose under the rim; the players celebrate / sulk.
    this.handler = null;
    this.user.hasBall = this.cpu.hasBall = false;
    this.players[winner].celebrate('cheer', Infinity);
    this.players[1 - winner].celebrate('slump', Infinity);
    this.shake = Math.max(this.shake, 0.3);
    if (winner === 0) {
      this.confettiT = 2.2;
      this.crowd.react('cheer', 1);
      this.sfx.cheer(1.3);
      for (const p of this.crowd.people) p.celebrate('cheer', 6);
    } else {
      this.crowd.react('groan', 1);
      this.sfx.groan();
    }
    this.hud.banner(winner === 0 ? 'YOU WIN!' : `${this.rival} WINS`, winner === 0 ? 'win' : 'cpu', `${this.score[0]} - ${this.score[1]}`);
    if (winner === 0) this.sfx.fire();
    this.input.vibrate(winner === 0 ? [30, 60, 30, 60, 80] : 120);
    this.hud.setScore(this.score, null, null);
    window.setTimeout(() => {
      if (this.phase !== 'over') return; // they left, or the line dropped
      this.onGameOver({
        winner,
        score: [...this.score] as [number, number],
        made: this.stats.made,
        attempts: this.stats.attempts,
        best: this.stats.best,
        steals: this.stats.steals,
        blocks: this.stats.blocks,
        box: [{ ...this.box[0] }, { ...this.box[1] }],
      });
    }, 1600);
  }

  // ------------------------------------------------------------ juice

  private updateJuice(dt: number, realDt: number) {
    // Landing dust after jumps.
    for (const side of [0, 1] as Side[]) {
      const p = this.players[side];
      const prev = this.prevMode[side];
      const landed = prev === 'block' || prev === 'shoot' || prev === 'layup' || prev === 'dunk';
      if (landed && p.mode !== prev && p.root.visible) this.fx.burst('dust', p.pos, prev === 'dunk' ? 9 : 5, prev === 'dunk' ? 0.9 : 0.6);
      if (prev === 'dunk' && p.mode === 'move' && this.phase === 'dead' && this.shot?.style === 'dunk') p.celebrate('flex', 0.9);
      this.prevMode[side] = p.mode;

      // A player on fire burns.
      if (this.onFire[side] && p.root.visible) {
        this.flameAcc[side] += dt * 55;
        while (this.flameAcc[side] >= 1) {
          this.flameAcc[side]--;
          this.tmp.copy(p.pos);
          this.tmp.y = Math.random() < 0.6 ? 0.05 : 0.4 + Math.random() * 1.2;
          this.fx.burst('flame', this.tmp, 1, 0.8);
        }
      }
    }
    if (this.bigShot && this.phase !== 'shot') this.bigShot = false;

    // Confetti rains for a while after you win.
    if (this.confettiT > 0) {
      this.confettiT -= realDt;
      if (Math.random() < realDt * 14) this.fx.burst('confetti', this.tmp.set(this.user.pos.x * 0.5, 4.2, 5.5), 10);
    }

    this.fx.update(dt);
    this.crowd.update(dt);
  }

  // ------------------------------------------------------------ defense

  /**
   * Tap = steal swipe. Once the CPU is going up for a shot, pressing jumps to
   * block it. (Holding early loads the jump, and letting go takes off.)
   */
  private userDefense(dt: number) {
    const p = this.user;
    if (!this.defenseHintShown) {
      this.defenseHintShown = true;
      this.hud.setControlHint(this.input.touchMode ? 'DEFENSE: TAP TO STEAL · TAP ON THE ! TO BLOCK' : 'DEFENSE: TAP SPACE TO STEAL · PRESS ON THE ! TO BLOCK');
      window.setTimeout(() => this.hud.setHint(''), 4500);
    }
    const flight = this.cpu.finish?.phase === 'fly' && this.cpu.hasBall ? this.cpu.finish : null;
    if (flight && p.mode === 'block') {
      // Leap at the rim, not straight up.
      const gx = RIM_CENTER.x + flight.out.x * 0.75 - p.pos.x;
      const gz = RIM_CENTER.z + flight.out.z * 0.75 - p.pos.z;
      const d = Math.hypot(gx, gz);
      if (d > 0.05 && d < 2) {
        const step = Math.min(d, 4.5 * dt);
        p.pos.x += (gx / d) * step;
        p.pos.z += (gz / d) * step;
        p.keepInBounds();
      }
    }
    // No time to load up when they're already in the air: pressing jumps right away.
    if (flight && this.input.actionPressed && p.mode === 'move') {
      this.leap(true);
      return;
    }
    // Up for a jumper: leap at the shooter.
    const shooting = this.shooterUp();
    if (p.mode === 'block' && !flight && (shooting || this.phase === 'shot')) {
      const gx = this.cpu.pos.x - p.pos.x;
      const gz = this.cpu.pos.z - p.pos.z;
      const d = Math.hypot(gx, gz);
      if (d > 0.74 && d < 1.8) {
        const step = Math.min(d - 0.74, LEAP_SPEED * dt);
        p.pos.x += (gx / d) * step;
        p.pos.z += (gz / d) * step;
        p.keepInBounds();
      }
    }
    if (shooting && this.input.actionPressed && p.mode === 'move') {
      this.leap(false);
      return;
    }
    if (this.input.actionPressed && p.mode === 'move') {
      p.startCrouch();
      this.defHoldT = 0;
    }
    if (p.mode !== 'crouch') return;
    this.defHoldT += dt;
    if (this.input.actionHeld) return;
    if (this.defHoldT < TAP_TIME && !shooting) {
      p.mode = 'move';
      if (this.phase === 'live') this.doSteal(0);
    } else {
      this.leap(this.cpu.finish !== null);
    }
  }

  private leap(high: boolean) {
    this.user.startBlock(high);
    this.sfx.jump();
    this.net?.send({ t: 'jump', high });
  }

  /** The CPU is loading up a jumper (or just let it go). */
  private shooterUp() {
    if (this.windupBy === 1) return this.cpu.mode === 'windup';
    return this.phase === 'shot' && this.shot?.shooter === 1 && this.shot.style === 'jump' && this.flightT < 0.1;
  }

  private doSteal(side: Side) {
    this.players[side].startSteal();
    this.sfx.swipe();
    if (side === 0) this.net?.send({ t: 'swipe' });
    this.pendingSteal = { side, t: 0.11 };
  }

  private resolveSteal(side: Side) {
    const victim = (1 - side) as Side;
    const stealer = this.players[side];
    const h = this.players[victim];
    if (this.phase !== 'live' || this.handler !== victim) return;

    let chance = 0;
    // The ball is up in the shooting pocket during a wind-up: can't reach it.
    if (h.mode === 'move') {
      const reach = stealer.reachPoint(this.tmp);
      const d = Math.hypot(reach.x - this.ball.pos.x, reach.z - this.ball.pos.z);
      if (d < 0.62) {
        chance = (side === 0 ? USER_STEAL : this.ai.stealSuccess) * (1 - Math.min(1, Math.max(0, (d - 0.3) / 0.32)) * 0.6);
        // During and right after a dribble move it depends on the move...
        if (h.dribble || h.burstT > 0) chance *= this.wasRead[victim] ? 1.5 : h.tired ? 1 : MOVES[this.moveKind[victim]].steal;
        // ...and a tired dribble is a loose one.
        if (h.tired) chance *= 1.6;
        if (this.ball.pos.y > 0.6) chance *= 0.75; // ball in the hand, not on the way down
      }
    }

    if (Math.random() >= chance) {
      // Whiff: off balance for a moment.
      stealer.slowT = 0.45;
      return;
    }
    if (this.net) this.net.send({ t: 'steal' }); // they still had it, if they say so
    else this.poke(side, this.pokeVel(stealer, h));
  }

  private pokeVel(stealer: Player, h: Player): THREE.Vector3 {
    const dir = this.tmp.set(stealer.pos.x - h.pos.x, 0, stealer.pos.z - h.pos.z);
    if (dir.lengthSq() < 1e-4) dir.set(0, 0, 1);
    dir.normalize();
    return new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar((Math.random() - 0.5) * 2.4).addScaledVector(dir, 2.6).setY(1.2);
  }

  /** `side` pokes the ball loose. */
  private poke(side: Side, vel: THREE.Vector3) {
    const victim = (1 - side) as Side;
    const stealer = this.players[side];
    const h = this.players[victim];
    h.hasBall = false;
    this.fumbleT[victim] = 0.5;
    this.handler = null;
    this.windupBy = null;
    this.shot = null;
    this.boxedOut = false;
    this.ball.knockLoose(vel);
    this.phase = 'loose';
    this.phaseT = 0;
    this.sfx.steal();
    this.box[side].steals++;
    this.fx.burst('spark', this.ball.pos, 12, 0.7);
    this.fx.burst('dust', stealer.pos, 6, 0.8);
    this.hitStopT = 0.06;
    this.shake = Math.max(this.shake, 0.22);
    if (side === 0) this.crowd.react('ooh', 0.8);
    this.input.vibrate(side === 0 ? [25, 40, 25] : 60);
    const at = h.pos.clone().setY(2.5);
    if (side === 0) {
      this.stats.steals++;
      this.hud.popup('STOLEN!', at, 'swish');
    } else {
      this.hud.popup(`${this.rival} STEAL`, at, 'cpu');
    }
  }

  /** How much `shooter` is being contested right now (0 = wide open, 1 = smothered). */
  private contestOn(shooter: Side): number {
    if (!this.rivalOn) return 0;
    const s = this.players[shooter];
    const d = this.players[1 - shooter];
    if (d.mode === 'stagger') return 0;
    const dx = d.pos.x - s.pos.x;
    const dz = d.pos.z - s.pos.z;
    const dist = Math.hypot(dx, dz);
    const rx = RIM_CENTER.x - s.pos.x;
    const rz = RIM_CENTER.z - s.pos.z;
    const rl = Math.hypot(rx, rz) || 1;
    const front = dist > 1e-3 ? (dx * rx + dz * rz) / (dist * rl) : 1;
    const prox = Math.min(1, Math.max(0, (1.9 - dist) / 1.1));
    const frontF = Math.min(1, Math.max(0.25, (front + 0.3) / 1.0));
    let c = prox * frontF;
    if (d.mode === 'block' || d.mode === 'crouch') c = Math.min(1, c + 0.25 * prox);
    return c;
  }

  /** A jumping defender's hands meet the ball right after release. */
  private checkBlock() {
    if (!this.match || this.phase !== 'shot' || !this.shot || this.flightT > 0.5) return;
    if (this.ball.state !== 'flight') return;
    const shooter = this.shot.shooter;
    if (this.net && (shooter === 0 || this.claimed)) return; // the defender's screen judges it
    const def = this.players[1 - shooter];
    // Needs to be near the top of the jump, with hands right on the ball.
    if (def.mode !== 'block' || def.jumpHeight < BLOCK_MIN_HEIGHT) return;
    const hands = def.handsTop(this.tmp);
    if (hands.distanceTo(this.ball.pos) > BLOCK_REACH[1 - shooter]) return;

    if (this.net) return this.claimBlock(this.shot.style);
    this.swat(shooter, def, null);
  }

  /** `mine`: your own block. */
  private swatVel(style: ShotStyle, def: Player, mine: boolean): THREE.Vector3 {
    const fwd = new THREE.Vector3(Math.sin(def.facing), 0, Math.cos(def.facing));
    const side = new THREE.Vector3(-fwd.z, 0, fwd.x).multiplyScalar((Math.random() - 0.5) * 3);
    // Your blocks stay closer to you, so you can go get them.
    if (style === 'jump') return fwd.multiplyScalar(mine ? 2.7 : 3.4).add(mine ? side.multiplyScalar(0.6) : side).setY(-0.6);
    // At the rim it's tipped down beside the blocker, not out to the driver.
    side.normalize().multiplyScalar(1.5 + Math.random() * 0.8);
    return side.addScaledVector(fwd, 0.5).setY(-1.5);
  }

  /** The shot gets knocked away by `def`. */
  private swat(shooter: Side, def: Player, label: string | null, vel = this.swatVel(this.shot!.style, def, shooter === 1)) {
    this.ball.knockLoose(vel);
    if (shooter === 1 && this.shot?.style === 'jump' && !this.net) this.boxedOut = true;
    this.streak[shooter] = 0;
    // Whoever got blocked is off balance: the blocker has first go at the ball.
    this.fumbleT[shooter] = 1;
    if (this.onFire[shooter]) this.setFire(shooter, false);
    this.sfx.block();
    this.fx.burst('spark', this.ball.pos, 18, 1);
    this.hitStopT = 0.1;
    this.shake = Math.max(this.shake, 0.4);
    this.crowd.react(shooter === 1 ? 'cheer' : 'ooh', 1);
    this.input.vibrate(shooter === 1 ? [35, 40, 35] : 60);
    const at = def.pos.clone().setY(3);
    this.box[1 - shooter].blocks++;
    if (shooter === 1) {
      this.stats.blocks++;
      this.hud.popup(label ?? (Math.random() < 0.5 ? 'REJECTED!' : 'BLOCKED!'), at, 'swish');
      this.sfx.ooh();
    } else {
      this.stats.streak = 0;
      this.hud.setStats(this.stats);
      this.hud.popup(label ? `${this.rival} ${label}` : `${this.rival} BLOCK`, at, 'cpu');
    }
  }

  // ------------------------------------------------------------ dribble moves

  private updateEnergy(dt: number) {
    for (const side of [0, 1] as Side[]) {
      const p = this.players[side];
      if (p.dribble) {
        this.sinceMove[side] = 0;
        continue;
      }
      this.sinceMove[side] += dt;
      // Back after a short breather, faster when you're not sprinting.
      if (this.sinceMove[side] > 0.5 && this.phase !== 'check') {
        const running = Math.hypot(p.vel.x, p.vel.z) > 2.5;
        this.energy[side] = Math.min(MAX_ENERGY, this.energy[side] + dt * (running ? 16 : 26));
      }
      if (p.tired && this.energy[side] > 35) p.tired = false;
    }
  }

  private teachMoves() {
    if (this.paused || this.phase === 'over' || this.movesUsed >= 2) return;
    const hint = this.movesHint();
    this.hud.setControlHint(hint);
    window.setTimeout(() => this.hud.clearHint(hint), 7000);
  }

  /** Your moves: the move keys / flicks, plus the quick direction reversal. */
  private userMoves(dt: number, live: boolean) {
    const u = this.user;
    const dribbling = live && this.handler === 0 && (u.mode === 'move' || u.mode === 'windup');
    this.input.flicksOn = dribbling && u.mode === 'move';
    let cmd = this.input.takeMove();
    if (!dribbling) {
      this.queuedMove = null;
      this.detectReversal(dt, false);
      return;
    }
    const reversal = this.detectReversal(dt, u.mode === 'move' && !u.dribble);
    if (u.mode === 'windup') return; // committed to the shot

    if (u.dribble) {
      // Pressed near the end of a move: do it right after.
      if (cmd && u.dribble.time - u.dribble.t < MOVE_BUFFER) this.queuedMove = cmd;
      return;
    }
    cmd ??= this.queuedMove;
    this.queuedMove = null;
    if (cmd) {
      const dir = cmd.dir || this.pickSide();
      this.doMove(0, cmd.kind, this.moveDir(0, { kind: cmd.kind, dir }), dir);
    } else if (reversal && this.energy[0] >= MOVES.cross.energy && this.sinceMove[0] > 0.35) {
      // The simple crossover never tires you out by accident.
      this.doMove(0, 'cross', reversal, reversal.x < 0 ? -1 : 1);
    }
  }

  /** A quick direction reversal on the stick. Returns the new direction. */
  private detectReversal(dt: number, allowed: boolean): THREE.Vector3 | null {
    const m = this.input.move;
    const mag = Math.hypot(m.x, m.y);
    if (mag < 0.6) {
      this.lastDirT += dt;
      return null;
    }
    const nx = m.x / mag;
    const ny = m.y / mag;
    const flipped = this.lastDirT < 0.25 && nx * this.lastDir.x + ny * this.lastDir.y < -0.35;
    this.lastDir.x = nx;
    this.lastDir.y = ny;
    this.lastDirT = 0;
    return flipped && allowed ? new THREE.Vector3(nx, 0, -ny) : null;
  }

  /** No direction given (keyboard spin): go where you're steering, or away from the defender. */
  private pickSide(): -1 | 1 {
    if (Math.abs(this.input.move.x) > 0.3) return this.input.move.x < 0 ? -1 : 1;
    const dx = this.cpu.pos.x - this.user.pos.x;
    if (this.rivalOn && Math.abs(dx) > 0.15) return dx > 0 ? -1 : 1;
    return Math.random() < 0.5 ? -1 : 1;
  }

  /** World direction of a move. Sideways moves follow the screen. */
  private moveDir(side: Side, cmd: MoveCmd): THREE.Vector3 {
    const p = this.players[side].pos;
    const rim = new THREE.Vector3(RIM_CENTER.x - p.x, 0, RIM_CENTER.z - p.z);
    if (rim.lengthSq() < 1e-4) rim.set(0, 0, -1);
    rim.normalize();
    switch (cmd.kind) {
      case 'hesi':
        return rim;
      case 'stepback': {
        // Away from the rim, drifting the way you're steering.
        const mx = side === 0 ? this.input.move.x : 0;
        return rim.negate().add(new THREE.Vector3(mx * 0.4, 0, 0)).normalize();
      }
      case 'spin':
        // Around and past the defender.
        return new THREE.Vector3(cmd.dir, 0, 0).addScaledVector(rim, 1.1).normalize();
      default:
        return new THREE.Vector3(cmd.dir, 0, 0).addScaledVector(rim, 0.15).normalize();
    }
  }

  private moveKind: [MoveKind, MoveKind] = ['cross', 'cross'];

  private doMove(side: Side, kind: MoveKind, dir: THREE.Vector3, turn: -1 | 1) {
    const p = this.players[side];
    const spec = MOVES[kind];

    // Combos: a different move, or the same one the other way, right after the last.
    const id = kind === 'cross' || kind === 'behind' ? kind + turn : kind;
    const chained = this.sinceMove[side] < COMBO_WINDOW && id !== this.lastMove[side];
    this.combo[side] = chained ? Math.min(MAX_COMBO, this.combo[side] + 1) : 1;
    this.lastMove[side] = id;
    this.moveKind[side] = kind;
    this.wasRead[side] = false;

    // Out of energy: the move comes out slow and fools nobody.
    const tiredOut = this.energy[side] < spec.energy;
    this.energy[side] = Math.max(0, this.energy[side] - spec.energy);
    if (tiredOut) {
      p.tired = true;
      this.combo[side] = 0;
    }

    p.startMove(kind, dir, turn, tiredOut);
    if (side === 0) this.net?.send({ t: 'move', kind, d: pack2(dir), turn, tired: tiredOut });
    this.sinceMove[side] = 0;
    this.sfx.move(kind);
    this.fx.burst('dust', p.pos, kind === 'stepback' ? 8 : 5, 0.7);
    if (side === 0) {
      this.movesUsed++;
      this.input.vibrate(10);
      const n = this.combo[0];
      this.hud.popup(tiredOut ? 'TIRED!' : n > 1 ? `${spec.label} ×${n}` : spec.label, this.head, tiredOut ? 'miss' : n > 1 ? 'combo' : 'timing', -24);
    }
    if (side === 0 && this.cpuOn && !tiredOut) this.cpuReacts(kind, dir);
    if (side === 0 && this.net && !tiredOut) this.friendBites(kind, dir);
  }

  /** The CPU defender either bites on your move or reads it. */
  private cpuReacts(kind: MoveKind, dir: THREE.Vector3) {
    const spec = MOVES[kind];
    const p = this.user;
    const def = this.cpu;
    const dist = Math.hypot(def.pos.x - p.pos.x, def.pos.z - p.pos.z);
    if (dist > spec.range) return;
    const reaching = def.mode === 'steal';
    if (def.mode !== 'move' && def.mode !== 'crouch' && !reaching) return;
    const at = def.pos.clone().setY(2.5);

    // Reaching in is a commitment: it can't read anything.
    if (!reaching && this.ai.reads(kind)) {
      this.wasRead[0] = true;
      this.combo[0] = 0;
      this.ai.pounce();
      this.hud.popup('READ IT', at, 'cpu');
      return;
    }

    // Every move has a moment when it works best.
    let fit = 1;
    const along = def.vel.x * dir.x + def.vel.z * dir.z;
    const speed = Math.hypot(p.vel.x, p.vel.z);
    if (kind === 'cross') fit = along < -0.8 ? 1.5 : along > 1.5 ? 0.6 : 1; // going the other way
    else if (kind === 'behind') fit = reaching ? 1.9 : 1;
    else if (kind === 'hesi') fit = speed > 2.8 ? 1.35 : 0.7; // sell it at speed
    else if (kind === 'stepback') fit = along < -0.8 || speed > 2.8 ? 1.3 : 1; // it's backing up
    else if (kind === 'spin') fit = dist < 0.95 ? 1.35 : 0.75; // right on your body

    // Sitting on the drive: it only really bites on a step-back.
    const home = kind !== 'stepback' && distToRim(def.pos.x, def.pos.z) < 6 ? this.ai.sitting : 0;
    fit *= 1 - 0.7 * home;

    const combo = 1 + 0.45 * Math.max(0, this.combo[0] - 1);
    const close = clamp((spec.range - dist) / 0.9, 0, 1);
    const t = clamp((0.26 + 0.3 * close) * spec.bite * fit * Math.sqrt(combo), home > 0.5 ? 0.06 : 0.15, 0.95);
    // It leans the wrong way: opposite a side move, back toward the rim otherwise.
    const lean = new THREE.Vector3(-dir.x, 0, -dir.z);
    if (kind === 'hesi') lean.set(0, 0, 0);
    else if (kind === 'spin') lean.setZ(0);
    this.ai.shake(t, lean);

    const chance = Math.min(0.65, this.ai.ankleChance * spec.ankles * fit * combo);
    if (dist < 1.25 && Math.random() < chance) {
      this.breakAnkles(def);
    } else if (fit > 1.2) {
      this.hud.popup('GOT THEM LEANING', at, 'make-small');
    }
  }

  private breakAnkles(def: Player) {
    def.stagger(0.9);
    this.hud.popup(def === this.user ? 'YOUR ANKLES!' : 'ANKLES!', def.pos.clone().setY(2.5), def === this.user ? 'cpu' : 'fire');
    this.fx.burst('dust', def.pos, 14, 1.2);
    this.sfx.thud();
    this.hitStopT = 0.08;
    this.shake = Math.max(this.shake, 0.3);
    this.crowd.react('ooh', 1);
    this.input.vibrate([20, 30, 20]);
    this.sfx.ooh();
  }

  // ------------------------------------------------------------ online

  /** A friend decides for themselves what to fall for, but going hard the wrong way (or reaching) can drop them. */
  private friendBites(kind: MoveKind, dir: THREE.Vector3) {
    const p = this.user;
    const def = this.cpu;
    if (Math.hypot(def.pos.x - p.pos.x, def.pos.z - p.pos.z) > 1.3) return;
    const reaching = def.mode === 'steal';
    if (def.mode !== 'move' && def.mode !== 'crouch' && !reaching) return;
    if (!reaching && def.vel.x * dir.x + def.vel.z * dir.z > -1) return;
    const combo = 1 + 0.45 * Math.max(0, this.combo[0] - 1);
    if (Math.random() >= Math.min(0.5, ANKLES_ONLINE * MOVES[kind].ankles * combo)) return;
    this.net!.send({ t: 'ankles' });
    this.breakAnkles(def);
  }

  /** The score and box score, host first. */
  private tally(): { score: [number, number]; box: number[] } {
    const order: Side[] = this.net!.isHost ? [0, 1] : [1, 0];
    return { score: [this.score[order[0]], this.score[order[1]]], box: order.flatMap((s) => BOX_KEYS.map((k) => this.box[s][k])) };
  }

  /** Guest: take the host's numbers, so the two screens can't drift apart. */
  private takeTally(t: { score: [number, number]; box: number[] }) {
    this.score = [t.score[1], t.score[0]];
    for (const s of [0, 1] as Side[]) BOX_KEYS.forEach((k, i) => (this.box[s][k] = t.box[(1 - s) * BOX_KEYS.length + i]));
  }

  /** My hands are on their shot. Hold the ball there until they confirm it. */
  private claimBlock(style: ShotStyle) {
    this.claimed = true;
    this.claimT = CLAIM_TIME;
    this.heldFlight = 0;
    this.net!.send({ t: 'block', p: pack3(this.ball.pos), v: pack3(this.swatVel(style, this.user, true)) });
  }

  /** The block didn't count: the shot goes on, caught up to where it should be. */
  private letFly() {
    this.claimT = 0;
    for (let t = Math.min(CLAIM_TIME, this.heldFlight); t > 0 && this.ball.state === 'flight'; t -= 1 / 60) this.ball.update(1 / 60);
    this.heldFlight = 0;
  }

  /** The friend says they got a hand on my shot. It counts unless the ball already got there. */
  private friendBlocks(at: [number, number, number], v: [number, number, number]) {
    const inHand = this.phase === 'live' && this.handler === 0 && this.user.finish?.phase === 'fly';
    const inAir = this.phase === 'shot' && this.shot?.shooter === 0 && this.shot.style !== 'dunk' && this.ball.state === 'flight' && !this.touched;
    if (!inHand && !inAir) return this.net!.send({ t: 'no', what: 'block' });
    this.net!.send({ t: 'blocked', p: at, v });
    const label = inHand ? this.stuff(0) : null;
    this.ball.pos.set(...at);
    this.swat(0, this.cpu, label, new THREE.Vector3(...v));
  }

  private sendShot(plan: Pick<ShotPlan, 'segs' | 'exitVel'>, points: 1 | 2, timing: Timing, style: ShotStyle, label = '') {
    this.net?.send({ t: 'shot', segs: packSegs(plan.segs), exit: plan.exitVel && pack3(plan.exitVel), points, timing, style, label });
  }

  private sendState(realDt: number) {
    this.sendT -= realDt;
    if (this.sendT > 0) return;
    this.sendT = SEND_EVERY;
    const u = this.user;
    const m = this.input.move;
    const loose = this.net!.isHost && this.ball.state === 'loose';
    this.net!.send({
      t: 's',
      p: pack2(u.pos),
      v: pack2(u.vel),
      f: Math.round(u.facing * 100) / 100,
      m: [Math.round(m.x * 100) / 100, Math.round(m.y * 100) / 100],
      h: this.input.actionHeld,
      c: u.mode === 'crouch',
      ...(loose ? { b: [pack3(this.ball.pos), pack3(this.ball.vel)] } : {}),
    });
    this.hud.setDelay(this.net!.delay);
  }

  /**
   * The friend runs on this screen with their own steering, so they move
   * smoothly between updates, and drifts toward where they really are.
   */
  private updateFriend(dt: number): boolean {
    const p = this.cpu;
    const s = this.friend;
    // Frozen for the check, or hanging in the air while a block is confirmed.
    if (!s || this.phase === 'check' || this.phase === 'over') return p.update(dt, { x: 0, y: 0 });
    if (p.finish && p.hasBall) {
      if (this.claimT > 0) return false;
      // At the rim on our screen: wait up there for word of the slam. Too late to block it now.
      if (p.mode === 'dunk' && p.finish.phase === 'fly' && p.finish.u > 0.96) {
        this.claimed = true;
        return false;
      }
    }
    if (s.c && p.mode === 'move' && !p.hasBall) p.startCrouch();
    else if (!s.c && p.mode === 'crouch') p.mode = 'move';
    this.friendAge += dt;
    const quiet = this.friendAge > 0.5; // nothing heard lately: stop running
    const hit = p.update(dt, quiet ? { x: 0, y: 0 } : { x: s.m[0], y: s.m[1] });
    if (p.finish) return hit; // both screens fly the same path
    const lead = quiet ? 0 : Math.min(0.2, this.friendAge + this.net!.delay);
    const ex = s.p[0] + s.v[0] * lead - p.pos.x;
    const ez = s.p[1] + s.v[1] * lead - p.pos.z;
    const k = Math.hypot(ex, ez) > 2.5 ? 1 : damp(9, dt);
    p.pos.x += ex * k;
    p.pos.z += ez * k;
    if (p.mode !== 'stagger' && !p.dribble) p.facing = lerpAngle(p.facing, s.f, damp(10, dt));
    p.keepInBounds();
    p.sync();
    return hit;
  }

  /** Something happened on the friend's screen. */
  receive(msg: GameMsg) {
    if (!this.net) return;
    const p = this.cpu;
    // Their clock can run a hair ahead of ours out of a check.
    if (this.phase === 'check' && this.handler === 1 && (msg.t === 'windup' || msg.t === 'move' || msg.t === 'finish')) this.phase = 'live';
    switch (msg.t) {
      case 's':
        this.friend = msg;
        this.friendAge = 0;
        if (msg.b && !this.net.isHost && this.ball.state === 'loose') this.nudgeBall(msg.b);
        break;
      case 'windup':
        if (this.handler === 1) this.startWindup(1);
        break;
      case 'move':
        if (this.handler !== 1) break;
        this.doMove(1, msg.kind, new THREE.Vector3(msg.d[0], 0, msg.d[1]).clampLength(0, 1), msg.turn);
        p.tired = msg.tired;
        break;
      case 'finish':
        if (this.handler !== 1) break;
        p.pos.set(msg.p[0], 0, msg.p[1]);
        p.keepInBounds();
        p.startFinish(msg.kind, msg.style, msg.turn, SLOW_DUNK);
        if (msg.kind === 'dunk') {
          // We see it late, so play it faster: a block has to get back to them before the slam.
          const f = p.finish!;
          f.time = Math.max(f.time / SLOW_DUNK, f.time - 2 * this.net.delay);
          this.sfx.takeoff();
          this.fx.burst('dust', p.pos, 9, 0.9);
        } else {
          this.windupBy = 1;
          this.meter = 0;
          this.overHold = 0;
          this.sfx.jump();
          this.sfx.tell();
        }
        this.claimed = false;
        break;
      case 'shot':
        if (this.handler === 1) this.friendShot(msg);
        break;
      case 'ball':
        // Only the host hands out the ball.
        if (this.net.isHost) break;
        // Our copy of a miss may still be on its way down.
        if (this.phase === 'shot' && this.shot) this.coolOff(this.shot.shooter);
        this.pickUp(msg.host ? 1 : 0);
        break;
      case 'jump':
        if (p.mode === 'stagger' || p.hasBall) break;
        p.startBlock(msg.high);
        this.sfx.jump();
        break;
      case 'swipe':
        if (p.mode === 'stagger' || p.hasBall) break;
        p.startSteal();
        this.sfx.swipe();
        break;
      case 'steal': {
        const u = this.user;
        const near = Math.hypot(u.pos.x - p.pos.x, u.pos.z - p.pos.z) < 2.6;
        // Already going up with it: too late.
        if (this.phase !== 'live' || this.handler !== 0 || u.mode !== 'move' || !near) {
          this.net.send({ t: 'no', what: 'steal' });
          break;
        }
        const vel = this.pokeVel(p, u);
        this.net.send({ t: 'stolen', p: pack3(this.ball.pos), v: pack3(vel) });
        this.poke(1, vel);
        break;
      }
      case 'stolen':
        if (this.handler !== 1) break;
        this.ball.pos.set(...msg.p);
        this.poke(0, new THREE.Vector3(...msg.v));
        break;
      case 'block':
        this.friendBlocks(msg.p, msg.v);
        break;
      case 'blocked': {
        this.claimT = 0;
        const label = this.handler === 1 && p.finish ? this.stuff(1) : null;
        if (!this.shot) break;
        this.ball.pos.set(...msg.p);
        this.swat(1, this.user, label, new THREE.Vector3(...msg.v));
        break;
      }
      case 'no':
        if (msg.what === 'block') this.letFly();
        else this.user.slowT = 0.45;
        break;
      case 'ankles':
        if (!this.user.airborne && this.handler === 1) this.breakAnkles(this.user);
        break;
      case 'clock':
        if (this.handler === 1 && (this.phase === 'live' || this.phase === 'check')) this.violation();
        break;
      case 'check':
        if (this.net.isHost) break;
        this.takeTally(msg);
        this.winner = null;
        this.setupCheck(msg.host ? 1 : 0);
        break;
      case 'over':
        if (this.net.isHost || this.phase === 'over') break;
        this.takeTally(msg);
        this.finish(this.score[0] > this.score[1] ? 0 : 1);
        break;
    }
  }

  private coolOff(side: Side) {
    this.streak[side] = 0;
    if (this.onFire[side]) this.setFire(side, false);
  }

  /** Their shot, exactly as it left their hands: same arc, same result. */
  private friendShot(msg: ShotMsg) {
    const p = this.cpu;
    const plan = { segs: unpackSegs(msg.segs), exitVel: msg.exit && new THREE.Vector3(...msg.exit) };
    if (msg.style === 'dunk') {
      const poster = msg.label === 'POSTERIZED!';
      if (poster) {
        this.user.stagger(1.5, true);
        this.fx.burst('dust', this.user.pos, 16, 1.3);
        this.sfx.thud();
      }
      return this.slamDown(1, plan, msg.label || 'SLAM!', poster);
    }
    const contested = this.contest > 0.5;
    this.ball.launch(plan.segs, plan.exitVel);
    if (msg.style === 'jump') p.startShot();
    p.hasBall = false;
    this.handler = null;
    this.windupBy = null;
    this.phase = 'shot';
    this.touched = false;
    this.flightT = 0;
    this.shot = { shooter: 1, points: msg.points, timing: msg.timing, style: msg.style };
    this.box[1].attempts++;
    if (msg.points === 2) this.box[1].twoAttempts++;
    if (contested) this.hud.popup('GOOD CONTEST', p.pos.clone().setY(2.6), 'make');
    if (msg.timing === 'perfect') this.fx.burst('sparkle', this.ball.pos, 10, 0.7);
    this.sfx.release();
  }

  /** Guest: a loose ball bounces on both screens; ease ours toward the host's. */
  private nudgeBall([pos, vel]: NonNullable<StateMsg['b']>) {
    const b = this.ball;
    const lead = this.net!.delay;
    const to = this.tmp.set(pos[0] + vel[0] * lead, pos[1], pos[2] + vel[2] * lead);
    b.pos.lerp(to, to.distanceTo(b.pos) > 1.5 ? 1 : 0.25);
    b.vel.lerp(this.tmp.set(...vel), 0.5);
  }

  // ------------------------------------------------------------ camera

  /** What the camera should look at. */
  focus(out: THREE.Vector3): THREE.Vector3 {
    out.copy(this.user.pos);
    if (this.mode !== 'practice') {
      // Lean toward the ball so you can see the action.
      out.x += (this.ball.pos.x - out.x) * 0.3;
      out.z += (this.ball.pos.z - out.z) * 0.3;
    }
    return out;
  }
}
