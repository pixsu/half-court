import * as THREE from 'three';
import './style.css';
import { Music } from './audio/music';
import { Sfx } from './audio/sfx';
import { damp, lerp } from './config';
import { Game, type Mode } from './game/game';
import { Input } from './input/input';
import { Session, inviteLink, invitedCode, newCode, type EndReason, type Friend, type Role } from './net/session';
import { addPracticeStreak, addResult, loadRecords } from './records';
import { loadSettings, saveSettings, type Settings } from './settings';
import { cpuLook, friendLook, hudColor, loadLook, saveLook } from './player/look';
import { loadNames, rivalName, saveNames } from './player/names';
import { Hud } from './ui/hud';
import { Invite } from './ui/invite';
import { Locker } from './ui/locker';
import { MapPicker } from './ui/mapPicker';
import { Menu } from './ui/menu';
import { loadMap, saveMap, type MapId } from './world/maps';
import { World } from './world/world';

// ---------------------------------------------------------------- setup

const canvas = document.getElementById('game') as HTMLCanvasElement;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 200);
const world = new World(scene, loadMap());

const input = new Input(canvas);
const hud = new Hud(camera, canvas);
const sfx = new Sfx();
input.onFirstInteraction(() => sfx.unlock());
const music = new Music(() => sfx.context);
music.setPlace(world.map);

const game = new Game(scene, world.hoop, input, hud, sfx);
game.crowd.onReact = (strength) => world.cheer(strength);

/**
 * Render at a low resolution and scale up with crisp pixels. Slow devices
 * step down a level (fewer pixels, then no shadows) automatically.
 */
const QUALITY = [
  { pixels: 540, shadows: true },
  { pixels: 432, shadows: true },
  { pixels: 360, shadows: false },
];
let quality = 0;
let portrait = false;
/** Phone held sideways (or an ultrawide screen): little height, so aim higher. */
let wide = false;

function resize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  portrait = h > w;
  wide = w / h > 1.9;
  const scale = Math.min(window.devicePixelRatio, QUALITY[quality].pixels / Math.max(h, w * 0.56));
  renderer.setPixelRatio(scale);
  renderer.setSize(w, h);
  camera.aspect = w / h;
  camera.fov = portrait ? 60 : wide ? 50 : 45;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);
// Some phones report the old size right after rotating.
window.addEventListener('orientationchange', () => window.setTimeout(resize, 250));
resize();

/** Average frame time over the last few seconds of real (visible, unthrottled) frames. */
const perf = { sum: 0, n: 0, t: 0 };
function trackPerformance(frameMs: number) {
  if (document.hidden || frameMs > 100 || game.paused) return;
  perf.sum += frameMs;
  perf.n++;
  perf.t += frameMs;
  if (perf.t < 3000) return;
  const avg = perf.sum / perf.n;
  perf.sum = perf.n = perf.t = 0;
  // Under ~40 fps for 3 seconds: drop a level.
  if (avg > 25 && quality < QUALITY.length - 1) {
    quality++;
    world.sun.castShadow = QUALITY[quality].shadows;
    resize();
    console.info(`[half-court] running slow (${avg.toFixed(1)} ms/frame): quality ${quality}`);
  }
}

// ---------------------------------------------------------------- settings, records, menus

const settings = loadSettings();
const records = loadRecords();
let currentMode: Mode = 'versus';
/** A game is in progress, so pausing (and resuming) makes sense. */
let resumable = false;
let shakeOn = settings.shake;

function applySettings(s: Settings) {
  sfx.setVolume(s.sfx);
  music.setVolume(s.music);
  input.setHaptics(s.haptics);
  shakeOn = s.shake;
  document.body.classList.toggle('lefty', s.lefty);
  hud.guide.setOn(s.guide);
}
applySettings(settings);

const canFullscreen = !!document.documentElement.requestFullscreen && document.fullscreenEnabled;
function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
}
document.addEventListener('fullscreenchange', () => {
  menu.syncFullscreen();
  resize();
});

const menu = new Menu(
  settings,
  records,
  {
    play: (mode) => startGame(mode),
    friend: () => hostGame(),
    resume,
    restart: () => (friend ? askRematch() : startGame(currentMode)),
    quit: toTitle,
    settingsChanged: (s) => {
      saveSettings(s);
      applySettings(s);
      sfx.unlock();
      music.ensure();
    },
    toggleFullscreen,
    tap: () => {
      sfx.unlock();
      sfx.tap();
    },
  },
  canFullscreen,
  'vibrate' in navigator,
);

let look = loadLook();
let names = loadNames();
/** Online: the connection, and who's on the other end once they're in. */
let session: Session | null = null;
let friend: Friend | null = null;
/** Who we played last, so a game that got cut off can carry on. */
let lastFriend = '';
/** Games won against this friend: [you, them]. */
let wins: [number, number] = [0, 0];
// Kept for this tab, so a refresh in the middle of a game doesn't lose the count.
const SERIES_KEY = 'hc-series';
try {
  const s = JSON.parse(sessionStorage.getItem(SERIES_KEY) ?? 'null');
  if (typeof s?.id === 'string' && Array.isArray(s.wins) && s.wins.length === 2 && s.wins.every(Number.isInteger)) {
    lastFriend = s.id;
    wins = s.wins;
  }
} catch {
  // no storage: the count just starts over
}
function setSeries(id: string, w: [number, number]) {
  lastFriend = id;
  wins = w;
  try {
    sessionStorage.setItem(SERIES_KEY, JSON.stringify({ id, wins }));
  } catch {
    // see above
  }
}
let rematch = { me: false, them: false };
const friendName = () => friend?.name || 'FRIEND';

/** Dress and name the players, and match the scoreboard to them. */
function applyLook() {
  const cpu = friend ? friendLook(look, friend.look) : cpuLook(look);
  const rival = friend ? friendName() : rivalName(names, menu.difficulty);
  game.wear(look, cpu, names.you, rival);
  hud.setNames(names.you || 'YOU', rival);
  menu.setNames(names.you || 'YOU', rival);
  syncPauseInfo();
  document.documentElement.style.setProperty('--you', hudColor(look.jersey));
  document.documentElement.style.setProperty('--cpu', hudColor(cpu.jersey));
}
applyLook();
const locker = new Locker(
  look,
  names,
  (next) => {
    look = next;
    saveLook(look);
    applyLook();
    session?.sayHello();
  },
  (next) => {
    names = next;
    saveNames(names);
    applyLook();
    session?.sayHello();
  },
  () => {
    sfx.unlock();
    sfx.tap();
  },
);

const mapPicker = new MapPicker(world.map, (id) => {
  sfx.unlock();
  sfx.tap();
  if (friend) session?.send({ t: 'map', map: id });
  else saveMap(id);
  showMap(id);
});

function showMap(id: MapId) {
  if (world.map === id) return;
  world.setMap(id);
  music.setPlace(id);
}

/** Freeze the game behind a menu screen. */
function enterMenu() {
  // You can't freeze a friend, so online the game carries on behind the menu.
  game.paused = !friend;
  hud.clearPopups();
  hud.hideMeter();
  document.body.classList.add('in-menu');
  music.setDucked(true);
}

function leaveMenu() {
  menu.hide();
  document.body.classList.remove('in-menu');
  music.setDucked(false);
}

function savePracticeBest() {
  if (currentMode === 'practice') addPracticeStreak(records, game.stats.best);
}

function syncPauseInfo() {
  menu.setPauseInfo(
    friend
      ? `${names.you || 'YOU'} ${game.score[0]} - ${game.score[1]} ${friendName()}`
      : currentMode === 'versus'
      ? `${names.you || 'YOU'} ${game.score[0]} - ${game.score[1]} ${rivalName(names, menu.difficulty)} · ${menu.difficulty.toUpperCase()}`
      : `SHOOT-AROUND · ${game.stats.made}/${game.stats.attempts} MADE · BEST RUN ${game.stats.best}`,
    friend ? 'STILL PLAYING' : 'PAUSED',
  );
}

function pause() {
  if (!resumable || menu.open) return;
  enterMenu();
  syncPauseInfo();
  menu.show('pause');
}

function resume() {
  if (!resumable) return;
  sfx.tap();
  leaveMenu();
  game.paused = false;
}

const defenderBtn = document.getElementById('btn-defender') as HTMLButtonElement;
function setDefender(on: boolean) {
  settings.defender = on;
  saveSettings(settings);
  game.setDefender(on);
  syncDefender();
}
function syncDefender() {
  document.getElementById('defender-state')!.textContent = settings.defender ? 'ON' : 'OFF';
  defenderBtn.classList.toggle('on', settings.defender);
  defenderBtn.setAttribute('aria-pressed', String(settings.defender));
}
game.defenderOn = settings.defender;
syncDefender();
defenderBtn.addEventListener('click', () => {
  sfx.tap();
  setDefender(!settings.defender);
  // Give the keyboard back to the game, so Space shoots instead of clicking this again.
  defenderBtn.blur();
});

function startGame(mode: Mode) {
  sfx.unlock();
  sfx.tap();
  savePracticeBest();
  leaveOnline();
  currentMode = mode;
  resumable = true;
  leaveMenu();
  applyLook(); // the level decides who you face
  game.start(mode, menu.difficulty);
  updateCamera(0, true);
}

function toTitle() {
  sfx.tap();
  savePracticeBest();
  resumable = false;
  leaveOnline();
  enterMenu();
  menu.show('title');
}

// ---------------------------------------------------------------- play a friend

const invite = new Invite({
  join: () => joinGame(),
  cancel: () => toTitle(),
  tap: () => {
    sfx.unlock();
    sfx.tap();
  },
});

function hostGame() {
  sfx.unlock();
  sfx.tap();
  savePracticeBest();
  const code = newCode();
  invite.host(inviteLink(code));
  menu.show('online');
  connect('host', code);
}

function joinGame() {
  const code = invitedCode();
  if (!code) return toTitle();
  invite.joining();
  menu.show('online');
  connect('guest', code);
}

/** This page was opened from an invite. */
function checkInvite() {
  if (!invitedCode()) return;
  if (session) leaveOnline(true);
  resumable = false;
  enterMenu();
  invite.invited();
  menu.show('online');
}
window.addEventListener('hashchange', checkInvite);

function connect(role: Role, code: string) {
  session?.close();
  session = new Session(role, code, () => ({ name: names.you, look, map: world.map }), {
    status: (s) => invite.status(s),
    joined: (f) => {
      friend = f;
      const back = f.id !== '' && f.id === lastFriend;
      setSeries(f.id, back ? wins : [0, 0]);
      currentMode = 'online';
      if (role === 'guest') showMap(f.map); // meet on the host's court
      mapPicker.show(world.map);
      applyLook();
      startOnline(Math.random() < 0.5 ? 0 : 1, back);
      // Still in the chat app, sending the link? They wait for you.
      if (document.hidden) stepAway(true);
    },
    updated: (f) => {
      friend = f;
      applyLook();
    },
    map: (id) => {
      showMap(id);
      mapPicker.show(id);
    },
    away: (on) => game.setAway('friend', on),
    game: (msg) => game.receive(msg),
    rematch: () => {
      rematch.them = true;
      if (menu.open && menu.screen === 'result') menu.setAgain(rematch.me ? 'WAITING...' : 'REMATCH', rematch.me, `${friendName()} WANTS A REMATCH`);
      tryRematch();
    },
    ended: (reason) => friendGone(role, reason),
  });
}

function startOnline(first: 0 | 1, resume = false) {
  rematch = { me: false, them: false };
  resumable = true;
  leaveMenu();
  game.paused = false;
  game.startOnline(session!, first, resume);
  updateCamera(0, true);
  sfx.fire();
}

function askRematch() {
  sfx.tap();
  rematch.me = true;
  session?.send({ t: 'rematch' });
  menu.setAgain('WAITING...', true, `WAITING FOR ${friendName()}`);
  tryRematch();
}

/** Both want to: go again, and whoever lost gets the ball first. */
function tryRematch() {
  if (rematch.me && rematch.them) startOnline(game.score[0] > game.score[1] ? 1 : 0);
}

/** I left the page, or came back. */
function stepAway(on: boolean) {
  session?.send({ t: 'away', on });
  game.setAway('me', on);
}

function friendGone(role: Role, reason: EndReason) {
  const playing = friend !== null;
  if (playing) backToCourt();
  resumable = false;
  enterMenu();
  if (role === 'host' && reason !== 'offline') {
    invite.friendGone(reason);
  } else if (session && !session.over) {
    invite.rejoining();
  } else {
    session = null;
    invite.problem(reason, role === 'host' ? hostGame : joinGame);
  }
  menu.show('online');
}

/** The friend is off the court: your own map and rival again. */
function backToCourt() {
  friend = null;
  currentMode = 'versus';
  game.stopOnline();
  showMap(loadMap());
  mapPicker.show(world.map);
  applyLook();
}

function leaveOnline(keepInvite = false) {
  session?.close();
  session = null;
  setSeries('', [0, 0]);
  if (friend) backToCourt();
  if (!keepInvite && location.hash) history.replaceState(null, '', location.pathname + location.search);
}

// Closing the page: tell them, so they aren't left waiting.
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) session?.close();
});

game.onGameOver = (r) => {
  resumable = false;
  if (friend) {
    // Games against friends don't touch your record against the CPU.
    wins[r.winner]++;
    setSeries(lastFriend, wins);
    enterMenu();
    menu.showResult(r, `GAMES: ${names.you || 'YOU'} ${wins[0]} - ${wins[1]} ${friendName()}`);
    if (rematch.them) menu.setAgain('REMATCH', false, `${friendName()} WANTS A REMATCH`);
    return;
  }
  const news = addResult(records, menu.difficulty, r.winner === 0, Math.abs(r.score[0] - r.score[1]));
  enterMenu();
  menu.showResult(r, news);
};

// Switching apps or tabs pauses the game and silences it.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) session?.wake();
  // Against a friend the game waits for you by itself, without the menu.
  if (friend) stepAway(document.hidden);
  else if (document.hidden) pause();
  const ctx = sfx.context;
  if (ctx) void (document.hidden ? ctx.suspend() : ctx.resume());
});
document.getElementById('btn-menu')!.addEventListener('click', () => pause());
window.addEventListener('keydown', (e) => {
  // The menu handles Esc itself while it's open (and marks the event).
  if (e.code === 'Escape' && !e.defaultPrevented && !menu.open) pause();
  if (e.code === 'KeyG' && !e.repeat && !menu.open && currentMode === 'practice') setDefender(!settings.defender);
  if (e.code === 'KeyH' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !menu.open) toggleGuide();
});

/** H: show or hide the controls while playing. */
function toggleGuide() {
  settings.guide = !settings.guide;
  saveSettings(settings);
  hud.guide.setOn(settings.guide);
  const hint = 'H: SHOW CONTROLS';
  hud.setHint(settings.guide ? '' : hint);
  window.setTimeout(() => hud.clearHint(hint), 2500);
}

// ---------------------------------------------------------------- camera

const camTarget = new THREE.Vector3();
const camPos = new THREE.Vector3();
const desired = new THREE.Vector3();
const focus = new THREE.Vector3();
const offset = new THREE.Vector3();
let menuOrbit = 0;

function updateCamera(dt: number, snap = false) {
  if (game.paused && (!resumable || menu.screen === 'map')) {
    // Slow drift behind the title, results and map picker (a paused game keeps its view).
    menuOrbit += dt * 0.12;
    desired.set(Math.sin(menuOrbit) * 2.5, 1.2, 6);
    offset.set(Math.sin(menuOrbit) * 3, 7.5, 11);
  } else {
    game.focus(focus);
    const follow = portrait ? 0.8 : 0.55;
    desired.set(lerp(0, focus.x, follow), wide ? 1.75 : 1.2, lerp(3, focus.z, 0.55));
    if (portrait) offset.set(0, 9.5, 12);
    else offset.set(0, 6.8, 9.6);
  }
  if (snap) camTarget.copy(desired);
  else camTarget.lerp(desired, damp(4, dt));
  // Push in a little on dunks.
  offset.multiplyScalar(1 - 0.2 * game.zoom);
  const want = desired.copy(camTarget).add(offset);
  if (snap) camPos.copy(want);
  else camPos.lerp(want, damp(4, dt));
  camera.position.copy(camPos);
  camera.lookAt(camTarget);

  // Shake: trauma squared, so small bumps stay small and big hits really jolt.
  const t = shakeOn ? game.shake * game.shake : 0;
  if (t > 0.0001) {
    const n = performance.now() / 1000;
    camera.position.x += Math.sin(n * 47.3) * 0.32 * t;
    camera.position.y += Math.sin(n * 59.1 + 1.7) * 0.24 * t;
    camera.rotation.z += Math.sin(n * 41.7 + 3.1) * 0.035 * t;
  }
}

// ---------------------------------------------------------------- loop

let last = performance.now();
updateCamera(0, true);
enterMenu();
menu.show('title');
checkInvite();

function frame(now: number) {
  const frameMs = now - last;
  const dt = Math.min(0.05, frameMs / 1000);
  last = now;
  trackPerformance(frameMs);

  input.update();
  music.ensure();
  music.heat = game.isOnFire(0);
  if (!game.paused) game.update(dt);
  world.update(dt);
  updateCamera(dt);

  if (menu.open && menu.screen === 'look') locker.render(dt, renderer);
  else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// Handy for debugging in the console.
(window as unknown as { __game: unknown }).__game = { game, renderer, scene, camera, startGame, input, music, sfx, menu, locker, mapPicker, world, records, quality: () => quality };
