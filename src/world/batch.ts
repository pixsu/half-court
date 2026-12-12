import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Collects lots of small colored shapes and turns them into one mesh,
 * so a whole map's props cost a single draw call.
 */
export class Batch {
  private geos: THREE.BufferGeometry[] = [];
  private color = new THREE.Color();
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();

  private add(geo: THREE.BufferGeometry, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    this.q.setFromEuler(this.e.set(rx, ry, rz));
    this.m.makeRotationFromQuaternion(this.q).setPosition(x, y, z);
    geo.applyMatrix4(this.m);
    geo.deleteAttribute('uv');
    const n = geo.getAttribute('position').count;
    const c = new Float32Array(n * 3);
    this.color.setHex(color);
    for (let i = 0; i < n; i++) this.color.toArray(c, i * 3);
    geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
    this.geos.push(geo);
    return this;
  }

  /** Box centered at x, y, z. */
  box(w: number, h: number, d: number, color: number, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }

  cyl(rTop: number, rBottom: number, h: number, color: number, x: number, y: number, z: number, sides = 8) {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, sides), color, x, y, z);
  }

  cone(r: number, h: number, color: number, x: number, y: number, z: number, sides = 7, ry = 0) {
    return this.add(new THREE.ConeGeometry(r, h, sides), color, x, y, z, 0, ry, 0);
  }

  /** `glow`: unlit, for lamps and neon. */
  mesh({ shadow = false, glow = false } = {}): THREE.Mesh {
    const geo = mergeGeometries(this.geos);
    for (const g of this.geos) g.dispose();
    this.geos = [];
    const mat = glow ? new THREE.MeshBasicMaterial({ vertexColors: true }) : new THREE.MeshLambertMaterial({ vertexColors: true });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = shadow;
    mesh.receiveShadow = !glow;
    return mesh;
  }
}
