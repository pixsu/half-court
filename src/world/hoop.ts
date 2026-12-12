import * as THREE from 'three';
import { BOARD, RIM_CENTER, RIM_R } from '../config';
import { backboardTexture } from './textures';

const NET_RINGS = 5;
const NET_SEGS = 12;
const NET_DEPTH = 0.44;

/** Pole, backboard, rim and a chain net that stretches on makes and shakes on clanks. */
export class Hoop {
  readonly group = new THREE.Group();
  private rimGroup = new THREE.Group();
  private net: THREE.LineSegments;
  private netBase: Float32Array;

  // springs
  private stretch = 0;
  private stretchV = 0;
  private shake = 0;
  private shakeV = 0;
  private sway = 0;
  private swayV = 0;
  /** Whole-hoop rock (radians) after a dunk. */
  private rock = 0;
  private rockV = 0;
  private bend = 0;
  /** Each map paints the pole its own color. */
  readonly polePaint = new THREE.MeshLambertMaterial({ color: 0x2f4a3f });
  /** Someone is hanging on the rim, so it dips. */
  hanging = false;

  constructor() {
    const paint = this.polePaint;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 3.55, 10), paint);
    pole.position.set(0, 3.55 / 2, -0.45);
    pole.castShadow = true;
    this.group.add(pole);

    const armLen = BOARD.front - BOARD.thickness - -0.45;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, armLen), paint);
    arm.position.set(0, BOARD.bottom + BOARD.height / 2, -0.45 + armLen / 2);
    arm.castShadow = true;
    this.group.add(arm);

    const boardMats = [
      new THREE.MeshLambertMaterial({ color: 0xdedbd2 }),
      new THREE.MeshLambertMaterial({ color: 0xdedbd2 }),
      new THREE.MeshLambertMaterial({ color: 0xdedbd2 }),
      new THREE.MeshLambertMaterial({ color: 0xdedbd2 }),
      new THREE.MeshLambertMaterial({ map: backboardTexture() }),
      new THREE.MeshLambertMaterial({ color: 0x9a978e }),
    ];
    const board = new THREE.Mesh(new THREE.BoxGeometry(BOARD.width, BOARD.height, BOARD.thickness), boardMats);
    board.position.set(0, BOARD.bottom + BOARD.height / 2, BOARD.front - BOARD.thickness / 2);
    board.castShadow = true;
    this.group.add(board);

    // Rim + net move together so a clank shakes both.
    this.rimGroup.position.copy(RIM_CENTER);
    this.group.add(this.rimGroup);

    const rimMat = new THREE.MeshLambertMaterial({ color: 0xe2552a });
    const rim = new THREE.Mesh(new THREE.TorusGeometry(RIM_R, 0.02, 6, 24), rimMat);
    rim.rotation.x = Math.PI / 2;
    rim.castShadow = true;
    this.rimGroup.add(rim);

    const bracket = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.05, RIM_CENTER.z - RIM_R - BOARD.front + 0.02), rimMat);
    bracket.position.set(0, 0, -(RIM_CENTER.z - BOARD.front) + bracket.geometry.parameters.depth / 2 - 0.01);
    this.rimGroup.add(bracket);

    this.net = this.buildNet();
    this.netBase = (this.net.geometry.getAttribute('position').array as Float32Array).slice();
    this.rimGroup.add(this.net);
  }

  private buildNet(): THREE.LineSegments {
    const ring = (i: number) => {
      const pts: THREE.Vector3[] = [];
      const y = (-i / (NET_RINGS - 1)) * NET_DEPTH;
      const r = RIM_R - (i / (NET_RINGS - 1)) * 0.075;
      for (let j = 0; j < NET_SEGS; j++) {
        const a = ((j + (i % 2) * 0.5) / NET_SEGS) * Math.PI * 2;
        pts.push(new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r));
      }
      return pts;
    };
    const rings = Array.from({ length: NET_RINGS }, (_, i) => ring(i));
    const verts: number[] = [];
    const push = (a: THREE.Vector3, b: THREE.Vector3) => verts.push(a.x, a.y, a.z, b.x, b.y, b.z);
    for (let i = 0; i < NET_RINGS - 1; i++) {
      for (let j = 0; j < NET_SEGS; j++) {
        const a = rings[i][j];
        const n1 = i % 2 === 0 ? j : (j + 1) % NET_SEGS;
        const n2 = i % 2 === 0 ? (j - 1 + NET_SEGS) % NET_SEGS : j;
        push(a, rings[i + 1][n1]);
        push(a, rings[i + 1][n2]);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    return new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xd9dde3 }));
  }

  /** Ball went through the net. */
  swish(clean: boolean) {
    this.stretchV += clean ? 4.2 : 3.0;
    this.swayV += (Math.random() - 0.5) * 2;
  }

  /** Ball hit the rim. strength is roughly 0..1. */
  clank(strength: number) {
    this.shakeV -= 0.35 * strength;
    this.swayV += (Math.random() - 0.5) * 4 * strength;
  }

  /** Dunked on: the rim bends and the whole thing rocks. */
  slam(strength: number) {
    this.shakeV -= 1.5 * strength;
    this.stretchV += 6 * strength;
    this.swayV += (Math.random() - 0.5) * 8 * strength;
    this.rockV += 0.34 * strength;
  }

  update(dt: number) {
    this.rockV += (-260 * this.rock - 7 * this.rockV) * dt;
    this.rock += this.rockV * dt;
    this.group.rotation.x = this.rock;
    this.bend += ((this.hanging ? 0.05 : 0) - this.bend) * (1 - Math.exp(-18 * dt));
    // Critically-ish damped springs
    this.stretchV += (-90 * this.stretch - 9 * this.stretchV) * dt;
    this.stretch += this.stretchV * dt;
    this.shakeV += (-900 * this.shake - 22 * this.shakeV) * dt;
    this.shake += this.shakeV * dt;
    this.swayV += (-60 * this.sway - 5 * this.swayV) * dt;
    this.sway += this.swayV * dt;

    this.rimGroup.position.y = RIM_CENTER.y + this.shake - this.bend;
    this.rimGroup.rotation.x = this.bend * 1.6;

    const pos = this.net.geometry.getAttribute('position') as THREE.BufferAttribute;
    const arr = pos.array as Float32Array;
    const base = this.netBase;
    for (let i = 0; i < arr.length; i += 3) {
      const depth = -base[i + 1] / NET_DEPTH; // 0 at rim, 1 at bottom
      const pinch = 1 - this.stretch * 0.45 * depth;
      arr[i] = base[i] * pinch + this.sway * 0.08 * depth;
      arr[i + 1] = base[i + 1] * (1 + this.stretch * 0.6);
      arr[i + 2] = base[i + 2] * pinch;
    }
    pos.needsUpdate = true;
  }
}
