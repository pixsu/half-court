/** Player settings, saved in localStorage. */
export interface Settings {
  /** Sound effects volume, 0..1. */
  sfx: number;
  /** Music volume, 0..1. */
  music: number;
  /** Phone vibration. */
  haptics: boolean;
  /** Camera shake on big hits. */
  shake: boolean;
  /** Touch: stick on the right, action on the left. */
  lefty: boolean;
  /** Shoot-around: a defender to try dribble moves on. */
  defender: boolean;
  /** Show the controls on screen while you play. */
  guide: boolean;
}

const KEY = 'hc-settings';

const DEFAULTS: Settings = { sfx: 0.8, music: 0.6, haptics: true, shake: true, lefty: false, defender: false, guide: true };

export function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* fall through to defaults */
  }
  // Carry over the separate toggles from before settings existed.
  const s = { ...DEFAULTS };
  if (localStorage.getItem('hc-music') === 'off') s.music = 0;
  if (localStorage.getItem('hc-haptics') === 'off') s.haptics = false;
  return s;
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
