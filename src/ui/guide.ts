/** What you're doing right now decides which controls are worth showing. */
export type GuideContext = 'attack' | 'defend' | 'loose' | 'friend';

/** The row that matters this instant, optionally with a better label. */
export interface GuideCue {
  id: string;
  label?: string;
}

interface Row {
  id: string;
  /** Key caps (or gestures). '+' is drawn plain, between two caps. */
  keys: string[];
  label: string;
}

interface Page {
  title: string;
  rows: Row[];
}

// U+FE0E keeps phones from drawing the arrows as emoji.
const T = '︎';

const KEYBOARD: Record<GuideContext, Page> = {
  attack: {
    title: 'YOUR BALL',
    rows: [
      { id: 'move', keys: ['W', 'A', 'S', 'D'], label: 'MOVE' },
      { id: 'shoot', keys: ['SPACE'], label: 'HOLD TO SHOOT' },
      { id: 'cross', keys: ['J', 'L'], label: 'CROSSOVER' },
      { id: 'hesi', keys: ['I'], label: 'HESITATE' },
      { id: 'stepback', keys: ['K'], label: 'STEP BACK' },
      { id: 'behind', keys: ['SHIFT', '+', 'J', 'L'], label: 'BEHIND BACK' },
      { id: 'spin', keys: ['SHIFT', '+', 'I'], label: 'SPIN' },
    ],
  },
  defend: {
    title: 'DEFENSE',
    rows: [
      { id: 'move', keys: ['W', 'A', 'S', 'D'], label: 'STAY IN FRONT' },
      { id: 'steal', keys: ['SPACE'], label: 'TAP TO STEAL' },
      { id: 'block', keys: ['SPACE'], label: 'ON THE ! TO BLOCK' },
    ],
  },
  loose: {
    title: 'LOOSE BALL',
    rows: [{ id: 'move', keys: ['W', 'A', 'S', 'D'], label: 'RUN TO THE BALL' }],
  },
  friend: {
    title: "FRIEND'S BALL",
    rows: [{ id: 'move', keys: ['W', 'A', 'S', 'D'], label: 'GET THE REBOUND' }],
  },
};

const TOUCH: Record<GuideContext, Page> = {
  attack: {
    title: 'SHOOT SIDE: HOLD OR FLICK',
    rows: [
      { id: 'shoot', keys: ['HOLD'], label: 'SHOOT' },
      { id: 'cross', keys: [`◀${T}▶${T}`], label: 'CROSS' },
      { id: 'hesi', keys: [`▲${T}`], label: 'HESITATE' },
      { id: 'stepback', keys: [`▼${T}`], label: 'STEP BACK' },
      { id: 'behind', keys: [`↙${T}↘${T}`], label: 'BEHIND' },
      { id: 'spin', keys: [`↻${T}`], label: 'SPIN' },
    ],
  },
  defend: {
    title: 'DEFENSE',
    rows: [
      { id: 'steal', keys: ['TAP'], label: 'STEAL' },
      { id: 'block', keys: ['TAP ON !'], label: 'BLOCK' },
    ],
  },
  loose: {
    title: 'LOOSE BALL',
    rows: [{ id: 'move', keys: ['STICK'], label: 'RUN TO THE BALL' }],
  },
  friend: {
    title: "FRIEND'S BALL",
    rows: [{ id: 'move', keys: ['STICK'], label: 'GET THE REBOUND' }],
  },
};

/** The controls, on screen while you play. Shows only what works right now. */
export class Guide {
  on = true;
  private el = document.getElementById('guide')!;
  private shown = '';
  private cue = '';

  setOn(on: boolean) {
    this.on = on;
    this.el.hidden = !on;
    document.body.classList.toggle('guide-on', on);
  }

  show(context: GuideContext, cue: GuideCue | null, touch: boolean) {
    if (!this.on) return;
    const page = `${touch ? 'touch' : 'keys'} ${context}`;
    if (page !== this.shown) {
      this.shown = page;
      this.cue = '';
      this.build((touch ? TOUCH : KEYBOARD)[context], touch);
    }
    const key = cue ? `${cue.id} ${cue.label ?? ''}` : '';
    if (key === this.cue) return;
    this.cue = key;
    for (const row of this.el.querySelectorAll<HTMLElement>('.guide-row')) {
      const hot = row.dataset.id === cue?.id;
      row.classList.toggle('hot', hot);
      row.querySelector('.guide-label')!.textContent = (hot && cue?.label) || row.dataset.label!;
    }
  }

  private build(page: Page, touch: boolean) {
    const make = (cls: string, text = '') => {
      const el = document.createElement('div');
      el.className = cls;
      el.textContent = text;
      return el;
    };
    const rows = make('guide-rows');
    for (const r of page.rows) {
      const row = make('guide-row');
      row.dataset.id = r.id;
      row.dataset.label = r.label;
      const keys = make('guide-keys');
      for (const k of r.keys) keys.append(make(k === '+' ? 'guide-plus' : 'guide-key', k));
      row.append(keys, make('guide-label', r.label));
      rows.append(row);
    }
    this.el.replaceChildren(make('guide-title', page.title), rows);
    if (!touch) this.el.append(make('guide-foot', 'H: HIDE THIS'));
  }
}
