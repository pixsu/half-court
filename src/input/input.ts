import type { MoveCmd } from '../player/moves';
import { GESTURE_START, readFlick, turning, type Pt } from './flick';

/** Stick radius in CSS pixels (the knob's travel). */
const JOY_R = 52;
/** Past this the stick base slides along with the thumb. */
const JOY_FOLLOW = 1.35;
const DEAD_ZONE = 0.14;

/** While you dribble, a touch waits this long (ms) to see if it's a flick before it starts a shot. */
const FLICK_WAIT = 90;
/** A flick is decided by now (ms) even if the finger is still down... */
const FLICK_MAX = 240;
/** ...unless it's curving, which may become a half circle. */
const CURVE_MAX = 480;

/** Keep receiving a finger's moves even if it slides off the element. */
function capture(el: HTMLElement, id: number) {
  try {
    el.setPointerCapture(id);
  } catch {
    /* pointer already gone */
  }
}

/**
 * Move (stick / WASD / arrows), one action button (touch action zone / Space /
 * mouse hold on the court), and dribble moves (J K L I / flicks on the action zone).
 */
export class Input {
  readonly move = { x: 0, y: 0 };
  actionHeld = false;
  /** True only on the frame the action button went down. */
  actionPressed = false;
  touchMode = false;
  /** Phone vibration on big moments (saved). */
  hapticsOn = true;
  /** Set by the game while you're dribbling: flicks on the action zone are moves. */
  flicksOn = false;

  private keys = new Set<string>();
  private prevHeld = false;
  private keyAction = false;
  private mouseAction = false;
  private touchAction = false;
  private actionPointer = -1;
  private moveCmd: MoveCmd | null = null;
  /** A touch on the action zone that could still turn into a flick. */
  private gesture: { t0: number; path: Pt[] } | null = null;
  /** Catches presses that start and end between two frames (very quick taps). */
  private pressLatch = false;
  private joy = { id: -1, ox: 0, oy: 0, x: 0, y: 0 };
  private firstCbs: (() => void)[] = [];
  private gotFirst = false;

  private touchEl = document.getElementById('touch')!;
  private joyZone = document.getElementById('joy-zone')!;
  private joyBase = document.getElementById('joy-base')!;
  private joyKnob = document.getElementById('joy-knob')!;
  private actZone = document.getElementById('act-zone')!;
  private shootBtn = document.getElementById('btn-shoot')!;

  constructor(canvas: HTMLCanvasElement) {
    const ACTION_KEYS = new Set(['Space', 'Enter']);
    const BLOCK = new Set([...ACTION_KEYS, 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

    window.addEventListener('keydown', (e) => {
      this.first();
      // In the menus, Space / Enter / arrows belong to the buttons.
      const inMenu = document.body.classList.contains('in-menu');
      if (BLOCK.has(e.code) && !inMenu) e.preventDefault();
      if (inMenu) return;
      this.keys.add(e.code);
      if (ACTION_KEYS.has(e.code) && !e.repeat) {
        this.keyAction = true;
        this.pressLatch = true;
      }
      if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) this.moveKey(e.code, e.shiftKey);
    });
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (ACTION_KEYS.has(e.code)) this.keyAction = false;
    });
    window.addEventListener('blur', () => this.releaseAll());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.releaseAll();
    });

    // Mouse: hold anywhere on the court to shoot.
    canvas.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      this.first();
      this.mouseAction = true;
      this.pressLatch = true;
    });
    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'mouse') this.mouseAction = false;
    });

    // Touch UI
    if (window.matchMedia('(pointer: coarse)').matches) this.enableTouch();
    window.addEventListener('touchstart', () => this.enableTouch(), { passive: true, once: true });

    this.joyZone.addEventListener('pointerdown', (e) => {
      if (this.joy.id !== -1) return;
      this.first();
      this.joy.id = e.pointerId;
      this.joy.ox = e.clientX;
      this.joy.oy = e.clientY;
      this.joy.x = this.joy.y = 0;
      capture(this.joyZone, e.pointerId);
      this.placeJoyBase(e.clientX, e.clientY);
    });
    this.joyZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.joy.id) return;
      let dx = e.clientX - this.joy.ox;
      let dy = e.clientY - this.joy.oy;
      let len = Math.hypot(dx, dy);
      // Floating stick: drag far enough and the base follows the thumb.
      if (len > JOY_R * JOY_FOLLOW) {
        const pull = len - JOY_R * JOY_FOLLOW;
        this.joy.ox += (dx / len) * pull;
        this.joy.oy += (dy / len) * pull;
        this.placeJoyBase(this.joy.ox, this.joy.oy);
        dx = e.clientX - this.joy.ox;
        dy = e.clientY - this.joy.oy;
        len = Math.hypot(dx, dy);
      }
      if (len > JOY_R) {
        dx = (dx / len) * JOY_R;
        dy = (dy / len) * JOY_R;
      }
      this.joy.x = dx / JOY_R;
      this.joy.y = -dy / JOY_R;
      this.joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
    });
    const endJoy = (e: PointerEvent) => {
      if (e.pointerId === this.joy.id) this.resetJoy();
    };
    this.joyZone.addEventListener('pointerup', endJoy);
    this.joyZone.addEventListener('pointercancel', endJoy);
    this.joyZone.addEventListener('lostpointercapture', endJoy);

    // Action: the whole right-hand zone works, not just the drawn button,
    // so a thumb that lands a little off still shoots.
    this.actZone.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.actionPointer !== -1) return;
      this.first();
      this.actionPointer = e.pointerId;
      capture(this.actZone, e.pointerId);
      this.shootBtn.classList.add('down');
      if (this.flicksOn) this.gesture = { t0: performance.now(), path: [{ x: e.clientX, y: e.clientY }] };
      else this.pressAction();
    });
    this.actZone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== this.actionPointer || !this.gesture) return;
      // Fast flicks can land several points in one event.
      const all = e.getCoalescedEvents?.() ?? [];
      for (const p of all.length ? all : [e]) this.gesture.path.push({ x: p.clientX, y: p.clientY });
    });
    const endAction = (e: PointerEvent) => {
      if (e.pointerId !== this.actionPointer) return;
      if (this.gesture && e.type === 'pointerup') {
        this.gesture.path.push({ x: e.clientX, y: e.clientY });
        const flick = readFlick(this.gesture.path);
        if (flick) this.moveCmd = flick;
        else this.pressLatch = true; // just a quick tap
      }
      this.gesture = null;
      this.actionPointer = -1;
      this.touchAction = false;
      this.shootBtn.classList.remove('down');
    };
    this.actZone.addEventListener('pointerup', endAction);
    this.actZone.addEventListener('pointercancel', endAction);
    this.actZone.addEventListener('lostpointercapture', endAction);
    for (const el of [this.actZone, this.joyZone]) el.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  /** Short vibration on phones that support it (Android; iOS Safari ignores it). */
  vibrate(pattern: number | number[]) {
    if (!this.touchMode || !this.hapticsOn || !('vibrate' in navigator)) return;
    try {
      navigator.vibrate(pattern);
    } catch {
      /* some browsers throw without a recent user gesture */
    }
  }

  setHaptics(on: boolean) {
    this.hapticsOn = on;
  }

  private pressAction() {
    this.touchAction = true;
    this.pressLatch = true;
  }

  /** J / L: crossover left / right, K: step-back, I: hesitation. Shift: behind the back / spin. */
  private moveKey(code: string, shift: boolean) {
    if (code === 'KeyJ') this.moveCmd = { kind: shift ? 'behind' : 'cross', dir: -1 };
    else if (code === 'KeyL') this.moveCmd = { kind: shift ? 'behind' : 'cross', dir: 1 };
    else if (code === 'KeyI') this.moveCmd = { kind: shift ? 'spin' : 'hesi', dir: 0 };
    else if (code === 'KeyK') this.moveCmd = { kind: 'stepback', dir: 0 };
  }

  /** The dribble move asked for since the last call, if any. */
  takeMove(): MoveCmd | null {
    const m = this.moveCmd;
    this.moveCmd = null;
    return m;
  }

  /** Decide whether a touch that's still down is a shot or a flick. */
  private updateGesture() {
    const g = this.gesture;
    if (!g) return;
    const age = performance.now() - g.t0;
    const a = g.path[0];
    const far = g.path.some((p) => Math.hypot(p.x - a.x, p.y - a.y) > GESTURE_START);
    if (!far) {
      // Holding still: it's a shot.
      if (age < FLICK_WAIT && this.flicksOn) return;
      this.gesture = null;
      this.pressAction();
      return;
    }
    const curving = Math.abs(turning(g.path)) > 0.8;
    if (age < (curving ? CURVE_MAX : FLICK_MAX)) return;
    this.gesture = null;
    const flick = readFlick(g.path);
    if (flick) this.moveCmd = flick;
    else this.pressAction();
  }

  private releaseAll() {
    this.gesture = null;
    this.moveCmd = null;
    this.keys.clear();
    this.keyAction = this.mouseAction = this.touchAction = false;
    this.actionPointer = -1;
    this.shootBtn.classList.remove('down');
    this.resetJoy();
  }

  onFirstInteraction(cb: () => void) {
    if (this.gotFirst) cb();
    else this.firstCbs.push(cb);
  }

  update() {
    let x = 0;
    let y = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.joy.id !== -1) {
      // Dead zone, then rescale so the stick still reaches full speed.
      const len = Math.hypot(this.joy.x, this.joy.y);
      if (len > DEAD_ZONE) {
        const k = Math.min(1, (len - DEAD_ZONE) / (1 - DEAD_ZONE - 0.08)) / len;
        x = this.joy.x * k;
        y = this.joy.y * k;
      }
    }
    this.move.x = x;
    this.move.y = y;

    this.updateGesture();
    this.actionHeld = this.keyAction || this.mouseAction || this.touchAction;
    this.actionPressed = (this.actionHeld && !this.prevHeld) || this.pressLatch;
    this.pressLatch = false;
    this.prevHeld = this.actionHeld;
  }

  private enableTouch() {
    if (this.touchMode) return;
    this.touchMode = true;
    this.touchEl.hidden = false;
    document.body.classList.add('touch');
  }

  private placeJoyBase(x: number, y: number) {
    const r = this.joyZone.getBoundingClientRect();
    this.joyBase.style.left = `${x - r.left}px`;
    this.joyBase.style.top = `${y - r.top}px`;
    this.joyBase.classList.add('active');
  }

  private resetJoy() {
    this.joy.id = -1;
    this.joy.x = this.joy.y = 0;
    this.joyKnob.style.transform = '';
    this.joyBase.style.left = '';
    this.joyBase.style.top = '';
    this.joyBase.classList.remove('active');
  }

  private first() {
    if (this.gotFirst) return;
    this.gotFirst = true;
    for (const cb of this.firstCbs) cb();
    this.firstCbs = [];
  }
}
