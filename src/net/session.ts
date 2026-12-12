import type { DataConnection, Peer } from 'peerjs';
import type { PlayerLook } from '../player/look';
import type { MapId } from '../world/maps';
import { VERSION, parse, type GameMsg, type Msg, type RoomMsg } from './protocol';

export type Role = 'host' | 'guest';

export interface Friend {
  /** The same after a reconnect or a refresh. */
  id: string;
  name: string;
  look: PlayerLook;
  map: MapId;
}

/**
 * starting  reaching the meeting service
 * waiting   host: the link works, nobody has opened it yet
 * joining   guest: looking for the host
 * asleep    guest: the host isn't reachable right now (probably in another app), still trying
 */
export type Status = 'starting' | 'waiting' | 'joining' | 'asleep';

/**
 * left      they quit or closed the page
 * lost      the connection dropped
 * blocked   the two networks won't let each other through
 * full      someone else is already playing with the host
 * version   one of you has an old copy of the game
 * offline   can't reach the meeting service
 */
export type EndReason = 'left' | 'lost' | 'blocked' | 'full' | 'version' | 'offline';

export interface SessionEvents {
  status(s: Status): void;
  joined(friend: Friend): void;
  /** Their look or name changed. */
  updated(friend: Friend): void;
  map(map: MapId): void;
  away(on: boolean): void;
  game(msg: GameMsg): void;
  /** They want to play again. */
  rematch(): void;
  /** The friend is gone. A host goes back to waiting on the same link; a guest is done unless `over` is still false. */
  ended(reason: EndReason): void;
}

/** Peer ids are shared by everyone using the service, so ours get a prefix. */
const PREFIX = 'half-court-';
/** No 0/O or 1/I/L, so a code can be read out loud. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;

const RETRY_MS = 2500;
/** A connection that hasn't opened by now is being blocked. */
const CONNECT_MS = 20000;
const SILENCE_MS = 12000;
/** A friend this quiet can be replaced by whoever opens the link. */
const QUIET_MS = 3000;
/** Someone who said they stepped away gets longer. */
const AWAY_MS = 120000;
/** Don't pile up position updates on a slow connection. */
const MAX_BACKLOG = 32 * 1024;

export function newCode(): string {
  // Values past the last full round of the alphabet would favor the first letters.
  const limit = 256 - (256 % LETTERS.length);
  let code = '';
  while (code.length < CODE_LENGTH) {
    for (const n of crypto.getRandomValues(new Uint8Array(CODE_LENGTH))) {
      if (n < limit && code.length < CODE_LENGTH) code += LETTERS[n % LETTERS.length];
    }
  }
  return code;
}

/** Who this tab is, so a game can carry on after a refresh. */
const MY_ID = (() => {
  const KEY = 'hc-me';
  try {
    const id = sessionStorage.getItem(KEY) ?? newCode();
    sessionStorage.setItem(KEY, id);
    return id;
  } catch {
    return newCode();
  }
})();

export function inviteLink(code: string) {
  return `${location.origin}${location.pathname}#join=${code}`;
}

/** The code in this page's address, if it was opened from an invite. */
export function invitedCode(): string | null {
  const code = /^#join=([a-z0-9]+)$/i.exec(location.hash)?.[1].toUpperCase() ?? '';
  return code.length === CODE_LENGTH ? code : null;
}

/**
 * A direct connection between two browsers. PeerJS's free service only
 * introduces them to each other; the game itself goes straight between them.
 */
export class Session {
  /** Seconds a message takes to get there (half a round trip). */
  delay = 0;
  connected = false;
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private closed = false;
  private friendAway = false;
  private lastHeard = 0;
  private lastTick = 0;
  private ticker = 0;
  private retry = 0;
  private giveUp = 0;
  /** Guest: we were playing, and are trying to get back in. */
  private rejoining = false;
  /** Guest: the last try found nobody there. */
  private asleep = false;

  constructor(
    readonly role: Role,
    public code: string,
    private me: () => Omit<Friend, 'id'>,
    private on: SessionEvents,
  ) {
    void this.open();
  }

  /** Finished for good, rather than trying to get back in. */
  get over() {
    return this.closed;
  }

  get isHost() {
    return this.role === 'host';
  }

  send(msg: Msg) {
    if (!this.conn?.open) return;
    if (msg.t === 's' && (this.conn.dataChannel?.bufferedAmount ?? 0) > MAX_BACKLOG) return;
    void this.conn.send(msg);
  }

  /** My look, name or court changed. */
  sayHello() {
    const { name, look, map } = this.me();
    this.send({ t: 'hello', v: VERSION, id: MY_ID, name, look, map });
  }

  /** Leave for good. */
  close() {
    if (this.closed) return;
    this.closed = true;
    this.send({ t: 'bye' });
    this.connected = false;
    window.clearInterval(this.ticker);
    window.clearTimeout(this.retry);
    window.clearTimeout(this.giveUp);
    // Give the goodbye a moment to go out.
    const peer = this.peer;
    window.setTimeout(() => peer?.destroy(), 200);
  }

  /** Back from another app: phones drop the line to the meeting service while away. */
  wake() {
    this.lastHeard = performance.now();
    this.reconnect();
  }

  // ------------------------------------------------------------ meeting

  private async open() {
    this.on.status('starting');
    let Lib: typeof Peer;
    try {
      Lib = (await import('peerjs')).Peer;
    } catch {
      if (!this.closed) this.end('offline');
      return;
    }
    if (this.closed) return;
    const peer = this.isHost ? new Lib(PREFIX + this.code) : new Lib();
    this.peer = peer;
    peer.on('open', () => {
      if (this.closed || this.conn?.open) return;
      if (this.isHost) this.on.status('waiting');
      else this.call();
    });
    peer.on('connection', (c) => this.answer(c));
    peer.on('disconnected', () => {
      if (this.closed || peer.destroyed) return;
      window.clearTimeout(this.retry);
      this.retry = window.setTimeout(() => this.reconnect(), RETRY_MS);
    });
    peer.on('error', (e) => this.onError(e.type));
  }

  private reconnect() {
    const p = this.peer;
    if (this.closed || !p || p.destroyed || !p.disconnected) return;
    try {
      p.reconnect();
    } catch {
      /* still down: 'disconnected' fires again and we retry */
    }
  }

  private onError(type: string) {
    if (this.closed) return;
    if (type === 'peer-unavailable') {
      // The host is in another app or hasn't come back yet.
      this.conn = null;
      window.clearTimeout(this.giveUp);
      this.asleep = true;
      this.on.status('asleep');
      window.clearTimeout(this.retry);
      this.retry = window.setTimeout(() => this.call(), RETRY_MS);
      return;
    }
    if (type === 'unavailable-id') {
      // Our own code is still registered from a moment ago: try again shortly.
      this.peer?.destroy();
      window.clearTimeout(this.retry);
      this.retry = window.setTimeout(() => !this.closed && void this.open(), RETRY_MS);
      return;
    }
    // Once two players are connected, the meeting service no longer matters.
    if (this.connected) return;
    if (this.peer?.destroyed || type === 'browser-incompatible') this.end('offline');
  }

  /** Guest: ring the host. */
  private call() {
    const p = this.peer;
    if (this.closed || this.connected || !p || p.destroyed) return;
    if (p.disconnected) return this.reconnect();
    if (!this.asleep) this.on.status('joining');
    this.adopt(p.connect(PREFIX + this.code, { reliable: true, serialization: 'json' }));
    window.clearTimeout(this.giveUp);
    this.giveUp = window.setTimeout(() => !this.connected && this.end(this.rejoining ? 'lost' : 'blocked'), CONNECT_MS);
  }

  /** Host: someone opened the link. */
  private answer(c: DataConnection) {
    if (this.closed || !this.isHost) return c.close();
    const old = this.conn;
    // The same friend coming back, before we noticed they were gone.
    if (old?.open && (old.peer === c.peer || performance.now() - this.lastHeard > QUIET_MS)) this.drop('lost');
    if (this.conn?.open) {
      c.on('open', () => {
        void c.send({ t: 'full' } satisfies RoomMsg);
        window.setTimeout(() => c.close(), 500);
      });
      return;
    }
    this.adopt(c);
  }

  private adopt(c: DataConnection) {
    this.conn = c;
    c.on('open', () => {
      if (this.closed || this.conn !== c) return c.close();
      window.clearTimeout(this.giveUp);
      this.lastHeard = this.lastTick = performance.now();
      this.friendAway = false;
      window.clearInterval(this.ticker);
      this.ticker = window.setInterval(() => this.tick(), 1000);
      this.sayHello();
    });
    c.on('data', (raw) => {
      if (this.closed || this.conn !== c) return;
      const msg = parse(raw);
      if (msg) this.receive(msg);
    });
    c.on('close', () => this.conn === c && this.drop('lost'));
    // One message that failed to send isn't the end; a dead line also closes.
    c.on('error', () => this.conn === c && !c.open && this.drop(this.connected ? 'lost' : 'blocked'));
  }

  // ------------------------------------------------------------ connected

  private receive(msg: Msg) {
    this.lastHeard = performance.now();
    switch (msg.t) {
      case 'hello': {
        if (msg.v !== VERSION) return this.drop('version');
        const friend: Friend = { id: msg.id, name: msg.name, look: msg.look, map: msg.map };
        if (this.connected) return this.on.updated(friend);
        this.connected = true;
        this.rejoining = this.asleep = false;
        return this.on.joined(friend);
      }
      case 'ping':
        return this.send({ t: 'pong', at: msg.at });
      case 'pong': {
        const half = (performance.now() - msg.at) / 2000;
        if (half < 0 || half > 5) return;
        this.delay = this.delay ? this.delay + (half - this.delay) * 0.3 : half;
        return;
      }
      case 'away':
        this.friendAway = msg.on;
        return this.on.away(msg.on);
      case 'map':
        return this.on.map(msg.map);
      case 'rematch':
        return this.on.rematch();
      case 'full':
        return this.drop('full');
      case 'bye':
        return this.drop('left');
      default:
        if (this.connected) this.on.game(msg);
    }
  }

  /** Once a second: measure the delay and notice a dead line. */
  private tick() {
    const now = performance.now();
    // This page was asleep, so the silence is ours.
    if (now - this.lastTick > 4000) this.lastHeard = now;
    this.lastTick = now;
    this.send({ t: 'ping', at: now });
    if (now - this.lastHeard > (this.friendAway ? AWAY_MS : SILENCE_MS)) this.drop('lost');
  }

  /** This friend is gone. */
  private drop(reason: EndReason) {
    if (this.closed) return;
    const c = this.conn;
    const was = this.connected;
    this.conn = null;
    this.connected = false;
    this.delay = 0;
    window.clearInterval(this.ticker);
    window.setTimeout(() => c?.close(), 200);
    if (!this.isHost) {
      if (reason !== 'lost' || !(was || this.rejoining)) return this.end(reason);
      this.rejoining = true;
      if (was) this.on.ended(reason);
      window.clearTimeout(this.retry);
      this.retry = window.setTimeout(() => this.call(), 800);
      return;
    }
    // The host's link still works, so the friend (or another one) can come back.
    this.on.status('waiting');
    if (was || reason === 'version') this.on.ended(reason);
    this.reconnect();
  }

  private end(reason: EndReason) {
    if (this.closed) return;
    this.close();
    this.on.ended(reason);
  }
}
