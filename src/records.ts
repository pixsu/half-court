import type { Difficulty } from './ai/ai';

/** Win/loss record against one CPU level. */
export interface LevelRecord {
  wins: number;
  losses: number;
  /** Current run of wins (0 after a loss). */
  streak: number;
  bestStreak: number;
  /** Biggest winning margin. */
  bestMargin: number;
}

export interface Records {
  easy: LevelRecord;
  normal: LevelRecord;
  hard: LevelRecord;
  /** Longest make streak in shoot-around. */
  practiceStreak: number;
}

/** Highlights from the game that just finished, for the results screen. */
export interface RecordNews {
  tags: string[];
  record: LevelRecord;
}

const KEY = 'hc-records';
const empty = (): LevelRecord => ({ wins: 0, losses: 0, streak: 0, bestStreak: 0, bestMargin: 0 });

export function loadRecords(): Records {
  const base: Records = { easy: empty(), normal: empty(), hard: empty(), practiceStreak: 0 };
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return base;
    const r = JSON.parse(raw) as Partial<Records>;
    return {
      easy: { ...empty(), ...r.easy },
      normal: { ...empty(), ...r.normal },
      hard: { ...empty(), ...r.hard },
      practiceStreak: r.practiceStreak ?? 0,
    };
  } catch {
    return base;
  }
}

function save(r: Records) {
  localStorage.setItem(KEY, JSON.stringify(r));
}

/** Record a finished 1v1 and say what's worth celebrating. */
export function addResult(r: Records, level: Difficulty, won: boolean, margin: number): RecordNews {
  const rec = r[level];
  const tags: string[] = [];
  const name = level.toUpperCase();
  if (won) {
    if (rec.wins === 0) tags.push(`FIRST WIN ON ${name}!`);
    rec.wins++;
    rec.streak++;
    if (rec.streak > rec.bestStreak) {
      rec.bestStreak = rec.streak;
      if (rec.streak >= 2) tags.push(`BEST WIN STREAK: ${rec.streak}`);
    } else if (rec.streak >= 2) {
      tags.push(`${rec.streak} WINS IN A ROW`);
    }
    if (margin > rec.bestMargin) {
      if (rec.wins > 1) tags.push(`BIGGEST WIN: +${margin}`);
      rec.bestMargin = margin;
    }
    if (margin >= 11) tags.push('SHUTOUT!');
  } else {
    rec.losses++;
    rec.streak = 0;
  }
  save(r);
  return { tags, record: rec };
}

/** Returns true if this is a new shoot-around best. */
export function addPracticeStreak(r: Records, streak: number): boolean {
  if (streak <= r.practiceStreak) return false;
  r.practiceStreak = streak;
  save(r);
  return true;
}

export function recordLine(rec: LevelRecord): string {
  if (rec.wins + rec.losses === 0) return 'NO GAMES YET';
  let s = `${rec.wins}W · ${rec.losses}L`;
  if (rec.streak >= 2) s += ` · ${rec.streak} STRAIGHT`;
  return s;
}
