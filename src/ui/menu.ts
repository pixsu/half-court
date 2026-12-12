import type { Difficulty } from '../ai/ai';
import type { Result } from '../game/game';
import { recordLine, type RecordNews, type Records } from '../records';
import type { Settings } from '../settings';

export type Screen = 'title' | 'pause' | 'result' | 'settings' | 'howto' | 'look' | 'map' | 'online';

export interface MenuActions {
  play(mode: 'versus' | 'practice'): void;
  /** Invite a friend. */
  friend(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  /** Settings changed (already saved by the caller). */
  settingsChanged(s: Settings): void;
  toggleFullscreen(): void;
  /** Menu click sound. */
  tap(): void;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * All the overlay screens: title, pause, results, settings, how-to-play.
 * Settings and how-to keep a back stack so they return to whoever opened them.
 */
export class Menu {
  readonly root = $('menu');
  screen: Screen = 'title';
  difficulty: Difficulty;
  private stack: Screen[] = [];
  private page = 0;
  private rival = 'CPU';
  private pages: HTMLElement[];

  constructor(
    private settings: Settings,
    private records: Records,
    private actions: MenuActions,
    private canFullscreen: boolean,
    private canVibrate: boolean,
  ) {
    this.difficulty = (localStorage.getItem('hc-difficulty') as Difficulty) || 'normal';
    this.pages = [...this.root.querySelectorAll<HTMLElement>('.page')];

    // Title
    $('btn-versus').addEventListener('click', () => this.actions.play('versus'));
    $('btn-practice').addEventListener('click', () => this.actions.play('practice'));
    $('btn-friend').addEventListener('click', () => this.actions.friend());
    this.root.querySelectorAll<HTMLButtonElement>('.diff[data-diff]').forEach((b) =>
      b.addEventListener('click', () => {
        this.difficulty = b.dataset.diff as Difficulty;
        localStorage.setItem('hc-difficulty', this.difficulty);
        this.actions.tap();
        this.syncTitle();
      }),
    );

    // Pause / results
    $('btn-resume').addEventListener('click', () => this.actions.resume());
    $('btn-restart').addEventListener('click', () => this.actions.restart());
    $('btn-quit').addEventListener('click', () => this.actions.quit());
    $('btn-again').addEventListener('click', () => this.actions.restart());
    $('btn-to-title').addEventListener('click', () => this.actions.quit());

    // Sub-screens
    this.root.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) =>
      b.addEventListener('click', () => {
        this.actions.tap();
        this.push(b.dataset.go as Screen);
      }),
    );
    this.root.querySelectorAll<HTMLButtonElement>('[data-back]').forEach((b) => b.addEventListener('click', () => this.back()));

    this.bindSettings();
    this.bindPager();
    this.bindKeys();
    this.syncTitle();
  }

  get open() {
    return !this.root.hidden;
  }

  /** Show a top-level screen (clears the back stack). */
  show(screen: Screen) {
    this.stack = [];
    this.go(screen);
  }

  hide() {
    this.root.hidden = true;
  }

  /** Open a sub-screen that BACK returns from. */
  push(screen: Screen) {
    this.stack.push(this.screen);
    this.go(screen);
  }

  back() {
    const prev = this.stack.pop();
    if (!prev) return false;
    this.actions.tap();
    this.go(prev);
    return true;
  }

  setNames(you: string, rival: string) {
    this.rival = rival;
    $('result-you').textContent = you;
    $('result-cpu').textContent = rival;
  }

  setPauseInfo(text: string, title = 'PAUSED') {
    $('pause-title').textContent = title;
    $('pause-score').textContent = text;
  }

  /** `news`: your record against the CPU, or a line to show instead (online). */
  showResult(r: Result, news: RecordNews | string) {
    const won = r.winner === 0;
    const title = $('result-title');
    title.textContent = won ? 'YOU WIN!' : `${this.rival} WINS`;
    title.className = `screen-title ${won ? 'win' : 'lose'}`;
    $('result-score').textContent = `${r.score[0]} - ${r.score[1]}`;

    const tags = $('result-tags');
    tags.replaceChildren(
      ...(typeof news === 'string' ? [] : news.tags).map((t) => {
        const el = document.createElement('span');
        el.className = 'tag';
        el.textContent = t;
        return el;
      }),
    );

    const [you, cpu] = r.box;
    const pct = (m: number, a: number) => (a ? `${m}/${a} · ${Math.round((m / a) * 100)}%` : '0/0');
    const rows: [string, string, string, number, number][] = [
      ['FIELD GOALS', pct(you.made, you.attempts), pct(cpu.made, cpu.attempts), you.made / (you.attempts || 1), cpu.made / (cpu.attempts || 1)],
      ['2-POINTERS', pct(you.twoMade, you.twoAttempts), pct(cpu.twoMade, cpu.twoAttempts), you.twoMade, cpu.twoMade],
      ['DUNKS', `${you.dunks}`, `${cpu.dunks}`, you.dunks, cpu.dunks],
      ['STEALS', `${you.steals}`, `${cpu.steals}`, you.steals, cpu.steals],
      ['BLOCKS', `${you.blocks}`, `${cpu.blocks}`, you.blocks, cpu.blocks],
    ];
    $('result-box').replaceChildren(
      ...rows.map(([label, a, b, na, nb]) => {
        const tr = document.createElement('tr');
        const th = document.createElement('th');
        th.textContent = label;
        const ta = document.createElement('td');
        ta.textContent = a;
        if (na > nb) ta.className = 'lead';
        const tb = document.createElement('td');
        tb.textContent = b;
        if (nb > na) tb.className = 'lead';
        tr.append(th, ta, tb);
        return tr;
      }),
    );
    $('result-record').textContent = typeof news === 'string' ? news : `VS ${this.difficulty.toUpperCase()} CPU: ${recordLine(news.record)}`;
    this.setAgain(typeof news === 'string' ? 'REMATCH' : 'PLAY AGAIN');
    this.show('result');
  }

  /** The results' main button, and what's happening with a rematch. */
  setAgain(label: string, waiting = false, line = '') {
    const b = $<HTMLButtonElement>('btn-again');
    b.textContent = label;
    b.disabled = waiting;
    if (line) $('result-record').textContent = line;
  }

  /** Refresh the title screen's difficulty buttons and record line. */
  syncTitle() {
    this.root.querySelectorAll<HTMLButtonElement>('.diff[data-diff]').forEach((b) => {
      b.classList.toggle('active', b.dataset.diff === this.difficulty);
    });
    const rec = this.records[this.difficulty];
    let line = `VS ${this.difficulty.toUpperCase()}: ${recordLine(rec)}`;
    if (this.records.practiceStreak > 0) line += ` · SHOOT-AROUND BEST ${this.records.practiceStreak} IN A ROW`;
    $('title-record').textContent = line;
  }

  syncFullscreen() {
    this.setToggle($('set-fullscreen'), !!document.fullscreenElement);
  }

  // ------------------------------------------------------------ internals

  private go(screen: Screen) {
    this.screen = screen;
    this.root.hidden = false;
    this.root.classList.toggle('look-open', screen === 'look');
    this.root.classList.toggle('map-open', screen === 'map');
    for (const s of this.root.querySelectorAll<HTMLElement>('.screen')) s.hidden = s.dataset.screen !== screen;
    if (screen === 'title') this.syncTitle();
    if (screen === 'howto') this.setPage(this.page);
    if (screen === 'settings') this.syncSettings();
    // Put keyboard focus on the main button so Enter / arrows work right away.
    const first = this.current().querySelector<HTMLElement>('.btn.primary, .btn, input, .toggle');
    first?.focus({ preventScroll: true });
  }

  private current() {
    return this.root.querySelector<HTMLElement>(`.screen[data-screen="${this.screen}"]`)!;
  }

  private bindSettings() {
    const sfx = $<HTMLInputElement>('set-sfx');
    const music = $<HTMLInputElement>('set-music');
    const update = () => {
      this.settings.sfx = Number(sfx.value) / 100;
      this.settings.music = Number(music.value) / 100;
      this.syncSettings();
      this.actions.settingsChanged(this.settings);
    };
    sfx.addEventListener('input', update);
    music.addEventListener('input', update);
    sfx.addEventListener('change', () => this.actions.tap());

    const toggle = (id: string, key: 'shake' | 'guide' | 'lefty' | 'haptics') =>
      $(id).addEventListener('click', () => {
        this.settings[key] = !this.settings[key];
        this.syncSettings();
        this.actions.settingsChanged(this.settings);
        this.actions.tap();
      });
    toggle('set-shake', 'shake');
    toggle('set-guide', 'guide');
    toggle('set-lefty', 'lefty');
    toggle('set-haptics', 'haptics');
    $('set-fullscreen').addEventListener('click', () => {
      this.actions.tap();
      this.actions.toggleFullscreen();
    });
    $('row-fullscreen').hidden = !this.canFullscreen;
    $('row-haptics').hidden = !this.canVibrate;
  }

  private syncSettings() {
    const s = this.settings;
    $<HTMLInputElement>('set-sfx').value = String(Math.round(s.sfx * 100));
    $<HTMLInputElement>('set-music').value = String(Math.round(s.music * 100));
    $('set-sfx-val').textContent = s.sfx === 0 ? 'OFF' : `${Math.round(s.sfx * 100)}`;
    $('set-music-val').textContent = s.music === 0 ? 'OFF' : `${Math.round(s.music * 100)}`;
    this.setToggle($('set-shake'), s.shake);
    this.setToggle($('set-guide'), s.guide);
    this.setToggle($('set-lefty'), s.lefty);
    this.setToggle($('set-haptics'), s.haptics);
    this.syncFullscreen();
  }

  private setToggle(el: HTMLElement, on: boolean) {
    el.textContent = on ? 'ON' : 'OFF';
    el.classList.toggle('on', on);
    el.setAttribute('aria-pressed', String(on));
  }

  private bindPager() {
    const dots = $('page-dots');
    this.pages.forEach((_, i) => {
      const d = document.createElement('button');
      d.type = 'button';
      d.className = 'dot';
      d.setAttribute('aria-label', `Page ${i + 1}`);
      d.addEventListener('click', () => this.setPage(i));
      dots.append(d);
    });
    $('page-prev').addEventListener('click', () => this.setPage(this.page - 1));
    $('page-next').addEventListener('click', () => this.setPage(this.page + 1));

    // Swipe between pages on phones.
    let sx = 0;
    const pagesEl = this.root.querySelector<HTMLElement>('.pages')!;
    pagesEl.addEventListener('pointerdown', (e) => (sx = e.clientX));
    pagesEl.addEventListener('pointerup', (e) => {
      const dx = e.clientX - sx;
      if (Math.abs(dx) > 50) this.setPage(this.page + (dx < 0 ? 1 : -1));
    });
  }

  private setPage(i: number) {
    const n = this.pages.length;
    const next = Math.max(0, Math.min(n - 1, i));
    if (next !== this.page) this.actions.tap();
    this.page = next;
    this.pages.forEach((p, k) => (p.hidden = k !== this.page));
    $('page-dots')
      .querySelectorAll('.dot')
      .forEach((d, k) => d.classList.toggle('active', k === this.page));
    $<HTMLButtonElement>('page-prev').disabled = this.page === 0;
    $<HTMLButtonElement>('page-next').disabled = this.page === n - 1;
  }

  /** My player: up / down jump between rows (left / right then move inside one). */
  private moveRow(from: HTMLElement | null, step: number) {
    const rows = [...this.current().querySelectorAll<HTMLElement>('.look-tabs, .look-row, .look-actions')];
    const at = rows.findIndex((r) => r.contains(from));
    const row = rows[(at + step + rows.length) % rows.length];
    (row.querySelector<HTMLElement>('.active, .primary') ?? row.querySelector<HTMLElement>('button, input'))?.focus();
  }

  /** Arrow keys move between buttons; Esc goes back. */
  private bindKeys() {
    window.addEventListener('keydown', (e) => {
      if (!this.open) return;
      if (e.code === 'Escape') {
        e.preventDefault();
        if (this.back()) return;
        if (this.screen === 'pause') this.actions.resume();
        if (this.screen === 'online') $('online-cancel').click();
        return;
      }
      const focused = document.activeElement as HTMLElement | null;
      // Left / right belong to sliders and to the cursor in a text box.
      const onSlider = focused instanceof HTMLInputElement && !focused.readOnly;
      if (this.screen === 'howto' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
        e.preventDefault();
        this.setPage(this.page + (e.code === 'ArrowRight' ? 1 : -1));
        return;
      }
      if (this.screen === 'look' && (e.code === 'ArrowDown' || e.code === 'ArrowUp')) {
        e.preventDefault();
        this.moveRow(focused, e.code === 'ArrowDown' ? 1 : -1);
        return;
      }
      const vertical = e.code === 'ArrowDown' || e.code === 'ArrowUp';
      const horizontal = (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !onSlider;
      if (!vertical && !horizontal) return;
      e.preventDefault();
      const items = [...this.current().querySelectorAll<HTMLElement>('button, input')].filter(
        (el) => el.offsetParent !== null && !(el as HTMLButtonElement).disabled,
      );
      if (!items.length) return;
      const i = focused ? items.indexOf(focused) : -1;
      const step = e.code === 'ArrowDown' || e.code === 'ArrowRight' ? 1 : -1;
      items[(i + step + items.length) % items.length].focus();
    });
  }
}
