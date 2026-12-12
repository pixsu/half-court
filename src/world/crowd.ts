import * as THREE from 'three';
import { BEARDS, HAIR_STYLES, type PlayerLook } from '../player/look';
import { Player, type CelebrateKind } from '../player/player';

/** Where the spectators stand: sidelines and behind the baseline, outside the play area. */
const SPOTS: [number, number][] = [
  [-8.45, 4.2],
  [-8.55, 9.0],
  [8.4, 3.4],
  [8.6, 8.2],
  [-5.2, -0.9],
];

const SKINS = [0xf0c8a0, 0xd9a070, 0xc68a5a, 0x8a5a3a, 0x5e3a24];
const HAIR = [0x1a1414, 0x3a2414, 0x6a4422, 0xd8b060, 0x2a2a2a];
const SHIRTS = [0x2fbf71, 0xf2a03d, 0x8a5cf2, 0xf2f2f2, 0x26313f, 0xe85d9a, 0x3fb6d8, 0xd8d84a];
const pick = <T,>(a: readonly T[]) => a[(Math.random() * a.length) | 0];

/** A few locals hanging out by the fence. They watch the ball and react. */
export class Crowd {
  readonly people: Player[] = [];
  /** Lets the map's own fans join in. */
  onReact: (strength: number) => void = () => {};
  private still = { x: 0, y: 0 };
  private idleT: number[] = [];

  constructor(scene: THREE.Scene) {
    for (const [x, z] of SPOTS) {
      const shirt = pick(SHIRTS);
      const look: PlayerLook = {
        jersey: shirt,
        trim: pick(SHIRTS.filter((c) => c !== shirt)),
        number: String((Math.random() * 99) | 0),
        skin: pick(SKINS),
        hair: pick(HAIR),
        hairStyle: pick(HAIR_STYLES),
        beard: Math.random() < 0.65 ? 'none' : pick(BEARDS),
        headwear: pick(['none', 'none', 'band', 'cap', 'beanie'] as const),
        eyewear: 'none',
        sleeves: 'none',
        gear: pick([shirt, 0xffffff, 0x1a1414]),
        shoes: 0xf4f4f4,
        shorts: pick([0x26313f, 0x5a6478, 0x1a1414, 0x8a6a4a]),
      };
      const p = new Player(look);
      p.bounded = false;
      p.hasBall = false;
      p.noShadows();
      p.resetAt(x, z, Math.atan2(-x, 6 - z));
      p.root.scale.setScalar(0.92 + Math.random() * 0.12);
      scene.add(p.root);
      this.people.push(p);
      this.idleT.push(2 + Math.random() * 6);
    }
  }

  /** Make them look at something (usually the ball). */
  watch(target: THREE.Vector3) {
    for (const p of this.people) p.lookTarget = target;
  }

  /** Big moment: most of them react. */
  react(kind: 'cheer' | 'groan' | 'ooh', strength = 1) {
    if (kind !== 'groan') this.onReact(strength);
    for (const p of this.people) {
      if (Math.random() > 0.55 + strength * 0.4) continue;
      let k: CelebrateKind;
      if (kind === 'cheer') k = Math.random() < 0.6 ? 'cheer' : 'clap';
      else if (kind === 'groan') k = 'slump';
      else k = Math.random() < 0.5 ? 'clap' : 'flex';
      p.celebrate(k, kind === 'groan' ? 1.4 : 1.2 + Math.random() * 0.8);
    }
  }

  update(dt: number) {
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      // Now and then someone claps on their own.
      this.idleT[i] -= dt;
      if (this.idleT[i] <= 0) {
        this.idleT[i] = 5 + Math.random() * 10;
        if (p.mode === 'move' && Math.random() < 0.5) p.celebrate('clap', 0.8 + Math.random());
      }
      p.update(dt, this.still);
    }
  }
}
