import * as THREE from 'three';
import { Hoop } from './hoop';
import { MAPS, type Animate, type MapId } from './maps';

interface Built {
  group: THREE.Group;
  sky: THREE.Texture;
  update: Animate | null;
}

/** The hoop and lights, plus whichever map is on right now. */
export class World {
  readonly hoop = new Hoop();
  readonly sun = new THREE.DirectionalLight();
  private fill = new THREE.HemisphereLight();
  private fog = new THREE.Fog(0xffffff, 30, 75);
  /** Maps are built the first time they're picked, then kept. */
  private built = new Map<MapId, Built>();
  private current: Built | null = null;
  private t = 0;
  private hype = 0;
  map: MapId = 'cage';

  constructor(
    private scene: THREE.Scene,
    map: MapId,
  ) {
    const { sun } = this;
    sun.target.position.set(0, 0, 6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    const sc = sun.shadow.camera;
    sc.left = sc.bottom = -15;
    sc.right = sc.top = 15;
    sc.near = 1;
    sc.far = 70;
    sun.shadow.bias = -0.0008;
    scene.fog = this.fog;
    scene.add(this.fill, sun, sun.target, this.hoop.group);
    this.setMap(map);
  }

  setMap(id: MapId) {
    const def = MAPS[id];
    let next = this.built.get(id);
    if (!next) {
      const group = new THREE.Group();
      next = { group, sky: def.sky(), update: def.build(group) ?? null };
      this.built.set(id, next);
    }
    if (this.current) this.scene.remove(this.current.group);
    this.scene.add(next.group);
    this.current = next;
    this.map = id;

    this.scene.background = next.sky;
    this.fog.color.setHex(def.fog[0]);
    this.fog.near = def.fog[1];
    this.fog.far = def.fog[2];
    this.fill.color.setHex(def.fill[0]);
    this.fill.groundColor.setHex(def.fill[1]);
    this.fill.intensity = def.fill[2];
    this.sun.color.setHex(def.sun[0]);
    this.sun.intensity = def.sun[1];
    this.sun.position.set(...def.sun[2]);
    this.hoop.polePaint.color.setHex(def.pole);
  }

  /** Something big happened: get the fans going. */
  cheer(strength: number) {
    this.hype = Math.max(this.hype, strength);
  }

  update(dt: number) {
    this.t += dt;
    this.hoop.update(dt);
    this.hype = Math.max(0, this.hype - dt / 2.2);
    this.current?.update?.(dt, this.t, Math.min(1, this.hype * 2));
  }
}
