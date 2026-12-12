import type { Difficulty } from '../ai/ai';

/** What the players are called. Empty means "not set". */
export interface Names {
  you: string;
  rival: string;
}

export const NAME_MAX = 10;

/** Who you face on each level, unless you name your rival yourself. */
const CPU_NAMES: Record<Difficulty, string> = { easy: 'MILO', normal: 'DEUCE', hard: 'KINGPIN' };

const NICKNAMES = [
  'BUCKETS', 'TURBO', 'SMOOTH', 'JETS', 'CRICKET', 'BIG COZY', 'NOODLE', 'SPLASH', 'ROCKET', 'WAFFLES',
  'GHOST', 'PICKLES', 'TANK', 'ZIGZAG', 'CLUTCH', 'MANGO', 'SKY', 'BISCUIT', 'FLASH', 'TWO-STEP',
];

const KEY = 'hc-names';

/** Capitals, numbers and a little punctuation, short enough for the scoreboard. */
export function cleanName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw
    .normalize('NFC')
    .toUpperCase()
    .replace(/[^\p{L}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...text].slice(0, NAME_MAX).join('').trim();
}

export function loadNames(): Names {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Names> | null;
    return { you: cleanName(raw?.you), rival: cleanName(raw?.rival) };
  } catch {
    return { you: '', rival: '' };
  }
}

export function saveNames(names: Names) {
  try {
    localStorage.setItem(KEY, JSON.stringify(names));
  } catch {
    /* storage full or blocked: the names just last until you leave */
  }
}

export const rivalName = (names: Names, level: Difficulty) => names.rival || CPU_NAMES[level];

export function randomNames(): Names {
  const you = NICKNAMES[(Math.random() * NICKNAMES.length) | 0];
  const rest = NICKNAMES.filter((n) => n !== you);
  return { you, rival: rest[(Math.random() * rest.length) | 0] };
}
