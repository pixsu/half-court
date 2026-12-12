import * as THREE from 'three';
import './style.css';
import { Music } from './audio/music';
import { Sfx } from './audio/sfx';
import { damp, lerp } from './config';
import { Game, type Mode } from './game/game';
import { Input } from './input/input';
import { addPracticeStreak, addResult, loadRecords } from './records';
import { loadSettings, saveSettings, type Settings } from './settings';
import { cpuLook, hudColor, loadLook, saveLook } from './player/look';
import { loadNames, rivalName, saveNames } from './player/names';
import { Hud } from './ui/hud';
import { Locker } from './ui/locker';
import { MapPicker } from './ui/mapPicker';
import { Menu } from './ui/menu';
import { loadMap, saveMap } from './world/maps';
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
    resume,
    restart: () => startGame(currentMode),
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

/** Dress and name the players, and match the scoreboard to them. */
function applyLook() {
  const cpu = cpuLook(look);
  const rival = rivalName(names, menu.difficulty);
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
  },
  (next) => {
    names = next;
    saveNames(names);
    applyLook();
  },
  () => {
    sfx.unlock();
    sfx.tap();
  },
);

const mapPicker = new MapPicker(world.map, (id) => {
  sfx.unlock();
  sfx.tap();
  saveMap(id);
  world.setMap(id);
  music.setPlace(id);
});

/** Freeze the game behind a menu screen. */
function enterMenu() {
  game.paused = true;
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
    currentMode === 'versus'
      ? `${names.you || 'YOU'} ${game.score[0]} - ${game.score[1]} ${rivalName(names, menu.difficulty)} · ${menu.difficulty.toUpperCase()}`
      : `SHOOT-AROUND · ${game.stats.made}/${game.stats.attempts} MADE · BEST RUN ${game.stats.best}`,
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
  enterMenu();
  menu.show('title');
}

game.onGameOver = (r) => {
  resumable = false;
  const news = addResult(records, menu.difficulty, r.winner === 0, Math.abs(r.score[0] - r.score[1]));
  enterMenu();
  menu.showResult(r, news);
};

// Switching apps or tabs pauses the game and silences it.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause();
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
