import { MAPS, MAP_IDS, type MapId } from '../world/maps';

/** The MAPS screen. The court behind it is the preview, so picking one switches right away. */
export class MapPicker {
  private chips = new Map<MapId, HTMLButtonElement>();

  constructor(current: MapId, picked: (id: MapId) => void) {
    const list = document.getElementById('map-list')!;
    for (const id of MAP_IDS) {
      const { name, short, chip } = MAPS[id];
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'map-chip';
      b.setAttribute('aria-label', name);
      const art = document.createElement('i');
      ['--sky', '--court', '--key'].forEach((v, i) => art.style.setProperty(v, chip[i]));
      b.append(art, short);
      b.addEventListener('click', () => {
        picked(id);
        this.show(id);
      });
      this.chips.set(id, b);
      list.append(b);
    }
    this.show(current);
  }

  private show(id: MapId) {
    document.getElementById('map-name')!.textContent = MAPS[id].name;
    document.getElementById('map-tagline')!.textContent = MAPS[id].tagline;
    for (const [k, b] of this.chips) {
      b.classList.toggle('active', k === id);
      b.setAttribute('aria-pressed', String(k === id));
    }
  }
}
