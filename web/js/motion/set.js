// The small set of «جرّب شخصيتك في الحفل» — the ceremony's hall in a few strokes: near-black charcoal walls and
// seats with warm gold edges, the dark stage with its gold-framed back wall, two steps, the doors behind the house,
// one row of seats with two quiet neighbours, the microphone, the presentation stand with the miniature cup, the
// plinth of the full-size cup. Light and cheap: boxes, gold trims and cylinders are three instanced meshes, the
// neighbours one more (ellipsoids on the same rig and clips as the character) — about ten draw calls, no shadow maps.
// Coordinates are the show's own stage (src/shared/venue.js): the stage faces +Z, the house looks toward −Z.
// Every piece belongs to a GROUP (stage · hall · seats · mic · stand · plinth); a preview shows only what it needs.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Rig } from './rig.js';
import { Actor } from './actor.js';
import { ClapContact } from './hands.js';

export const VENUE = {
  deckY: 0.6, deckFrontZ: 1.6, stepsBaseZ: 2.5, stepRun: 0.45, stepRise: 0.2, stepsHalf: 2.1, deckHalf: 3.4, deckBackZ: -1.6,
  mic: new THREE.Vector3(0, 0.6, 0.75), micStand: new THREE.Vector3(0, 0.6, 1.26),
  stand: new THREE.Vector3(-0.62, 0.6, 0.98), standTop: 0.94,
  standPick: { pos: new THREE.Vector3(-0.15, 0.6, 0.8), yaw: -1.22 },
  plinth: new THREE.Vector3(1.25, 0.6, 0.30), plinthTop: 1.0,          // the full-size cup stands on it (the show's own place)
  seat: { pos: new THREE.Vector3(1.12, 0, 5.0), yaw: Math.PI }, seatPitch: 0.64,
  door: new THREE.Vector3(0, 0, 9.9), doorHalf: 0.95, doorH: 2.25,
};
/** floor height under (x, z): the deck, the two treads, the hall floor */
export function ground(x, z) {
  if (Math.abs(x) > VENUE.deckHalf) return 0;
  if (z < VENUE.deckFrontZ) return z > VENUE.deckBackZ ? VENUE.deckY : 0;
  if (Math.abs(x) > VENUE.stepsHalf) return 0;
  if (z < VENUE.deckFrontZ + VENUE.stepRun) return VENUE.deckY - VENUE.stepRise;
  if (z < VENUE.stepsBaseZ) return VENUE.deckY - 2 * VENUE.stepRise;
  return 0;
}

// the hall's own palette (web/css/site.css: --ink #111113, --ink-3 #26262b, --gold #c7a56a). The studio's lights are
// strong, so the charcoals are written darker than they read on screen.
export const HALL = { bg: 0x111113, floor: 0x1b1a1d, deck: 0x070708, step: 0x0a090b, wall: 0x080809, panel: 0x040405, seat: 0x0f0e11, seatDark: 0x080709, door: 0x110e0c,
  ivory: 0xb9b2a4, metal: 0x0b0b0d, gold: 0xc7a56a, suit: [0x101014, 0x15110f], skin: [0x5b534c, 0x4b443e], pool: 0xffc98a };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();
const _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q2 = new THREE.Quaternion();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

// the neighbours' bodies: ellipsoids between joints — [bone, child | null, half width, half depth, extra length, offset along the bone, 0 cloth | 1 skin]
const BODY = [
  ['Hips', 'Spine', 0.165, 0.115, 0.09, -0.03, 0], ['Spine', 'Spine2', 0.150, 0.105, 0.06, 0, 0], ['Spine2', 'Neck', 0.180, 0.110, 0.03, -0.01, 0], ['Neck', 'Head', 0.052, 0.052, 0.03, 0, 1],
  ['LeftShoulder', 'LeftArm', 0.055, 0.06, 0.02, 0, 0], ['RightShoulder', 'RightArm', 0.055, 0.06, 0.02, 0, 0],
  ['LeftArm', 'LeftForeArm', 0.047, 0.047, 0.02, 0, 0], ['LeftForeArm', 'LeftHand', 0.038, 0.040, 0.015, 0, 0], ['LeftHand', 'LeftHandMiddle2', 0.040, 0.016, 0.03, 0.012, 1],
  ['RightArm', 'RightForeArm', 0.047, 0.047, 0.02, 0, 0], ['RightForeArm', 'RightHand', 0.038, 0.040, 0.015, 0, 0], ['RightHand', 'RightHandMiddle2', 0.040, 0.016, 0.03, 0.012, 1],
  ['LeftUpLeg', 'LeftLeg', 0.078, 0.082, 0.03, 0, 0], ['LeftLeg', 'LeftFoot', 0.055, 0.058, 0.025, 0, 0], ['LeftFoot', 'LeftToeBase', 0.045, 0.036, 0.07, 0.02, 0],
  ['RightUpLeg', 'RightLeg', 0.078, 0.082, 0.03, 0, 0], ['RightLeg', 'RightFoot', 0.055, 0.058, 0.025, 0, 0], ['RightFoot', 'RightToeBase', 0.045, 0.036, 0.07, 0.02, 0],
];

/** boxes (or cylinders) that can be shown per group: one InstancedMesh */
class Pieces {
  constructor(geometry, material) { this.geometry = geometry; this.material = material; this.defs = []; this.mesh = null; }
  add(group, x, y, z, sx, sy, sz, color, ry = 0, rx = 0) { this.defs.push({ group, x, y, z, sx, sy, sz, color, ry, rx, on: true }); return this.defs.length - 1; }
  build() {
    this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.defs.length);
    this.mesh.frustumCulled = false;
    this.defs.forEach((d, i) => { this.set(i); this.mesh.setColorAt(i, _c.set(d.color)); });
    return this.mesh;
  }
  set(i) {
    const d = this.defs[i];
    if (!d.on) this.mesh.setMatrixAt(i, ZERO);
    else { _q.setFromEuler(_e.set(d.rx || 0, d.ry || 0, 0, 'YXZ')); this.mesh.setMatrixAt(i, _m.compose(_p.set(d.x, d.y, d.z), _q, _s.set(d.sx, d.sy, d.sz))); }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
  show(groups) { this.defs.forEach((d, i) => { const on = groups[d.group] !== false; if (on !== d.on) { d.on = on; this.set(i); } }); }
}

export class MotionSet {
  /** @param clips the clip pack (its rig numbers give the seat's measures)  @param rig the character's rig (the neighbours get copies) */
  constructor(clips, rig, { propsRoot = '/catalog/motion/props/', version = '', envMap = null } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'MotionSet';
    this.clips = clips;
    this.envMap = envMap;
    const seat = clips.rig?.seat || { cushion: 0.48, arm_y: 0.665, arm_x: 0.28, back_z: -0.3, front_z: 0.24, arm_w: 0.07, arm_z0: -0.3, arm_z1: 0.2, back_top: 1.05, back_rake: 10 };
    this.seats = [0, 1, 2].map((i) => VENUE.seat.pos.clone().add(new THREE.Vector3(i * VENUE.seatPitch, 0, 0)));
    const V = VENUE, C = HALL;
    // ---- floor: dark, fading into the hall's darkness; a warm pool of light under the character
    const disc = (stops) => {
      const cv = document.createElement('canvas'); cv.width = cv.height = 256;
      const g = cv.getContext('2d'), grad = g.createRadialGradient(128, 128, 0, 128, 128, 128);
      for (const [o, c] of stops) grad.addColorStop(o, c);
      g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
      return new THREE.CanvasTexture(cv);
    };
    // (unlit: under the studio's strong lights a lit floor turns into a grey glare at the camera's feet)
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(15, 48), new THREE.MeshBasicMaterial({ color: C.floor,
      alphaMap: disc([[0, 'rgba(255,255,255,1)'], [0.7, 'rgba(255,255,255,0.95)'], [1, 'rgba(255,255,255,0)']]), transparent: true, depthWrite: false }));
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.set(0, 0, 4.2); this.floor.renderOrder = -3;
    this.pool = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), new THREE.MeshBasicMaterial({ color: C.pool, map: disc([[0, 'rgba(255,255,255,0.11)'], [0.45, 'rgba(255,255,255,0.045)'], [1, 'rgba(255,255,255,0)']]),
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }));
    this.pool.rotation.x = -Math.PI / 2; this.pool.renderOrder = -2;
    this.group.add(this.floor, this.pool);
    // ---- the pieces
    const B = new Pieces(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xffffff }));
    const G = new Pieces(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.32, metalness: 1, envMap, envMapIntensity: 1.1 }));
    const Y = new Pieces(new THREE.CylinderGeometry(1, 1, 1, 20), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.9, envMap, envMapIntensity: 1.0 }));
    const gold = (group, x, y, z, sx, sy, sz, ry = 0, rx = 0) => G.add(group, x, y, z, sx, sy, sz, C.gold, ry, rx);
    // the stage: deck, two treads with gold nosings, the back wall with its gold-framed screen and the two fins
    const deckD = V.deckFrontZ - V.deckBackZ, sw = V.stepsHalf * 2;
    B.add('stage', 0, V.deckY / 2, (V.deckFrontZ + V.deckBackZ) / 2, V.deckHalf * 2, V.deckY, deckD, C.deck);
    B.add('stage', 0, (V.deckY - V.stepRise) / 2, V.deckFrontZ + V.stepRun / 2, sw, V.deckY - V.stepRise, V.stepRun, C.step);
    B.add('stage', 0, (V.deckY - 2 * V.stepRise) / 2, V.deckFrontZ + 1.5 * V.stepRun, sw + 0.4, V.deckY - 2 * V.stepRise, V.stepRun, C.step);
    gold('stage', 0, V.deckY - 0.012, V.deckFrontZ + 0.004, V.deckHalf * 2, 0.024, 0.02);
    gold('stage', 0, V.deckY - V.stepRise - 0.01, V.deckFrontZ + V.stepRun + 0.004, sw, 0.02, 0.016);
    gold('stage', 0, V.deckY - 2 * V.stepRise - 0.01, V.stepsBaseZ + 0.004, sw + 0.4, 0.02, 0.016);
    const bz = V.deckBackZ - 0.1, top = V.deckY + 3.5;
    B.add('stage', 0, (top + V.deckY) / 2, bz, V.deckHalf * 2 + 1.6, top - V.deckY, 0.16, C.wall);
    B.add('stage', 0, V.deckY + 2.05, bz + 0.09, 4.3, 2.3, 0.04, C.panel);                                    // the screen
    for (const sy of [-1, 1]) gold('stage', 0, V.deckY + 2.05 + sy * 1.17, bz + 0.12, 4.42, 0.06, 0.05);
    for (const sx of [-1, 1]) gold('stage', sx * 2.18, V.deckY + 2.05, bz + 0.12, 0.06, 2.4, 0.05);
    for (const sx of [-1, 1]) { B.add('stage', sx * 3.05, V.deckY + 1.7, bz + 0.2, 0.5, 3.4, 0.22, C.panel); gold('stage', sx * 2.79, V.deckY + 1.7, bz + 0.32, 0.03, 3.4, 0.03); }
    // the hall behind the house: the wall, the doorway and its gold frame, two leaves (animated: doorOpen 0…1), a gold line
    const dz = V.door.z + 0.45, wallH = 3.2;
    for (const sx of [-1, 1]) B.add('hall', sx * (V.doorHalf + 2.6), wallH / 2, dz, 5.2, wallH, 0.12, C.wall);
    B.add('hall', 0, V.doorH + (wallH - V.doorH) / 2, dz, V.doorHalf * 2, wallH - V.doorH, 0.12, C.wall);
    for (const sx of [-1, 1]) gold('hall', sx * (V.doorHalf + 0.03), V.doorH / 2, dz - 0.07, 0.05, V.doorH, 0.03);
    gold('hall', 0, V.doorH + 0.03, dz - 0.07, V.doorHalf * 2 + 0.11, 0.05, 0.03);
    for (const sx of [-1, 1]) gold('hall', sx * (V.doorHalf + 2.63), 2.62, dz - 0.07, 5.15, 0.022, 0.02);
    this.doorIdx = [B.add('hall', -V.doorHalf / 2, V.doorH / 2, dz, V.doorHalf, V.doorH, 0.05, C.door), B.add('hall', V.doorHalf / 2, V.doorH / 2, dz, V.doorHalf, V.doorH, 0.05, C.door)];
    // the row: three seats (cushion, base, raked back, two armrests on pillars) with a gold line on every armrest and back
    const rake = (seat.back_rake || 10) * Math.PI / 180, f = -1;                                            // the seats face −Z
    for (const p of this.seats) {
      const mz = p.z + f * (seat.front_z + seat.back_z) / 2, ax = seat.arm_x + seat.arm_w / 2 + 0.005, backH = seat.back_top - seat.cushion + 0.1;
      B.add('seats', p.x, seat.cushion - 0.06, mz, 0.50, 0.12, seat.front_z - seat.back_z, C.seat);
      B.add('seats', p.x, 0.21, mz + 0.03, 0.46, 0.42, 0.40, C.seatDark);
      B.add('seats', p.x, (seat.cushion + seat.back_top) / 2 + 0.02, p.z - f * 0.33, 0.50, backH, 0.09, C.seat, 0, -f * rake);
      gold('seats', p.x, seat.back_top + 0.075, p.z - f * 0.33 + Math.sin(rake) * backH / 2, 0.50, 0.014, 0.095, 0, -f * rake);
      for (const sx of [-1, 1]) {
        B.add('seats', p.x + sx * ax, seat.arm_y - 0.03, p.z + f * (seat.arm_z0 + seat.arm_z1) / 2, seat.arm_w, 0.06, seat.arm_z1 - seat.arm_z0, C.seatDark);
        B.add('seats', p.x + sx * ax, (seat.arm_y - 0.06) / 2, p.z - f * 0.05, seat.arm_w * 0.8, seat.arm_y - 0.06, 0.30, C.seatDark);
        gold('seats', p.x + sx * ax, seat.arm_y - 0.034, p.z + f * seat.arm_z1 + f * 0.004, seat.arm_w, 0.05, 0.008);
      }
    }
    // the microphone, as on the show's stage: a gold stand half a metre in front of the speaker, a short boom up to the
    // capsule — which stays under the chin line of whoever speaks (setSpeaker)
    Y.add('mic', V.micStand.x, V.deckY + 0.012, V.micStand.z, 0.14, 0.024, 0.14, C.gold);
    this.micPole = Y.add('mic', V.micStand.x, V.deckY + 0.6, V.micStand.z, 0.011, 1.2, 0.011, C.gold);
    this.micBoom = Y.add('mic', V.micStand.x, V.deckY + 1.27, V.micStand.z - 0.07, 0.008, 0.2, 0.008, C.gold, 0, -0.75);
    this.micHead = Y.add('mic', V.micStand.x, V.deckY + 1.36, V.micStand.z - 0.155, 0.021, 0.085, 0.021, C.metal, 0, -0.75);
    // the presentation stand of the miniature (ivory top, gold collar) and the plinth of the full-size cup
    Y.add('stand', V.stand.x, V.deckY + 0.012, V.stand.z, 0.16, 0.024, 0.16, C.metal); Y.add('stand', V.stand.x, V.deckY + V.standTop / 2, V.stand.z, 0.03, V.standTop, 0.03, C.metal);
    Y.add('stand', V.stand.x, V.deckY + V.standTop - 0.045, V.stand.z, 0.152, 0.014, 0.152, C.gold); Y.add('stand', V.stand.x, V.deckY + V.standTop - 0.018, V.stand.z, 0.15, 0.036, 0.15, C.ivory);
    B.add('plinth', V.plinth.x, V.deckY + V.plinthTop / 2, V.plinth.z, 0.46, V.plinthTop, 0.36, C.ivory);
    gold('plinth', V.plinth.x, V.deckY + V.plinthTop - 0.09, V.plinth.z, 0.47, 0.025, 0.37);
    this.B = B; this.G = G; this.Y = Y;
    this.group.add(B.build(), G.build(), Y.build());
    // ---- the two neighbours (the same rig, clips and controller as the character; drawn as soft figures in dark formalwear)
    this.people = [];
    const names = ['nbA', 'nbB'];
    const perBody = BODY.length + 1;
    this.bodies = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7, metalness: 0 }), perBody * 2);
    this.bodies.frustumCulled = false;
    for (let i = 0; i < 2; i++) {
      const r = new Rig({ names: rig.names, parents: Array.from(rig.parent), restPos: rig.rp.map((p) => [p.x, p.y, p.z]), restQuat: rig.rq.map((q) => [q.x, q.y, q.z, q.w]) });
      const a = new Actor(r, clips, { id: names[i], height: i === 0 ? 1.70 : 1.78 });
      a.setStyle({ posture: i === 0 ? 'sit_idle_d' : 'sit_idle_a', idleSpeed: 0.95, clapSeated: { clip: i === 0 ? 'clap43_b' : 'clap43_a', speed: 1, warm: 0.7 }, listen: { attention: 0.8, glance: 16, nb: 'turn', nod: 1 } });
      this.people.push({ actor: a, clap: new ClapContact(names[i]), seat: this.seats[i + 1], segs: BODY.map((b) => [r.i(b[0]), b[1] ? r.i(b[1]) : -1, b[2], b[3], b[4], b[5]]), head: r.i('Head'), st: { phase: 'sit', pos: this.seats[i + 1], yaw: VENUE.seat.yaw, t: 0 } });
      BODY.forEach((b, k) => this.bodies.setColorAt(i * perBody + k, _c.set(b[6] ? C.skin[i] : C.suit[i])));
      this.bodies.setColorAt(i * perBody + BODY.length, _c.set(C.skin[i]));
    }
    this.group.add(this.bodies);
    // ---- the miniature cup (and, scaled up, the full-size cup): the show's own model, slimmed (no textures)
    this.cup = new THREE.Group(); this.cup.visible = false;
    this.group.add(this.cup);
    this.cupReady = new GLTFLoader().loadAsync(`${propsRoot}mini_cup.glb${version ? `?v=${version}` : ''}`).then((gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const n = o.material?.name || '';
        const isGold = /Gold/i.test(n);
        o.material = new THREE.MeshStandardMaterial({ color: isGold ? 0xd4af6a : 0x17161a, roughness: isGold ? (/Polished/i.test(n) ? 0.18 : 0.34) : (/Satin/i.test(n) ? 0.35 : 0.62), metalness: isGold ? 1 : 0.15, envMap: this.envMap || null, envMapIntensity: 1 });
        o.frustumCulled = false;
      });
      this.cup.add(gltf.scene);
    }).catch((e) => {
      // no model: a plain stand-in of the same height so the grip still has something to hold
      console.warn('[motion] mini_cup.glb did not load', e?.message || e);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.2, 0.028), new THREE.MeshStandardMaterial({ color: 0xd4af6a, roughness: 0.3, metalness: 1 }));
      m.position.y = 0.1; this.cup.add(m);
    });
    this.doorOpen = -1; this.setDoors(0);
    this.showPeople = true; this.speakerH = 0; this.setSpeaker(1.75);
  }

  /** what of the set is drawn: { stage, hall, seats, mic, stand, plinth, people, floor, pool } — a key left out is shown */
  show(g = {}) {
    this.B.show(g); this.G.show(g); this.Y.show(g);
    this.showPeople = g.people !== false; this.floor.visible = g.floor !== false; this.pool.visible = g.pool !== false && g.floor !== false;
    this.bodies.visible = this.showPeople;
  }
  setDoors(open) {
    if (Math.abs(open - this.doorOpen) < 0.002) return;
    this.doorOpen = open;
    const V = VENUE, a = open * 1.45, dz = V.door.z + 0.45;
    for (let k = 0; k < 2; k++) {
      const sx = k === 0 ? -1 : 1, hinge = sx * V.doorHalf, half = V.doorHalf / 2, d = this.B.defs[this.doorIdx[k]];
      d.ry = -sx * a; d.x = hinge - sx * half * Math.cos(a); d.z = dz + half * Math.sin(a);       // each leaf swings about its outer edge
      if (d.on) this.B.set(this.doorIdx[k]);
    }
  }
  /** the microphone is set for the person who speaks: the capsule a hand under the chin (height in metres) */
  setSpeaker(h) {
    if (Math.abs(h - this.speakerH) < 0.004) return;
    this.speakerH = h;
    const V = VENUE, D = this.Y.defs, cap = V.deckY + 0.785 * h;                    // capsule centre; the jaw line is at 0.868 h
    const head = D[this.micHead], boom = D[this.micBoom], pole = D[this.micPole];
    head.y = cap; boom.y = cap - 0.09; pole.sy = cap - 0.165 - V.deckY; pole.y = V.deckY + pole.sy / 2;
    for (const i of [this.micHead, this.micBoom, this.micPole]) if (D[i].on) this.Y.set(i);
  }
  /** the warm pool of light follows the character (set-local coordinates) */
  setPool(x, y, z) { this.pool.position.set(x, y + 0.006, z); }

  /** the cup's place this frame: position, rotation, uniform scale (world); null = hidden */
  setCup(pos, quat, scale) {
    if (!pos) { this.cup.visible = false; return; }
    this.cup.visible = true; this.cup.position.copy(pos); this.cup.quaternion.copy(quat); this.cup.scale.setScalar(scale);
  }

  /**
   * The neighbours, every frame.
   * @param o { now, dt, snap, applause, winner: null | { t, head: Vector3, riseAt, style } (the person beside them heard their name), stage: Vector3 }
   */
  update(o) {
    if (!this.showPeople) return;
    const perBody = BODY.length + 1;
    for (let k = 0; k < this.people.length; k++) {
      const p = this.people[k], a = p.actor, st = p.st;
      if (o.winner) { st.phase = 'neighbor'; st.t = o.winner.t; st.delay = 0.3 + k * 0.35; st.lookAt = o.winner.head; st.riseAt = o.winner.riseAt; st.side = 1; st.style = k === 0 ? o.winner.style || '' : ''; }
      else { st.phase = 'sit'; st.t = 0; st.lookAt = null; }
      const ctx = this._ctx || (this._ctx = {});
      ctx.now = o.now + k * 3.7; ctx.snap = o.snap; ctx.applause = o.applause; ctx.lookAt = o.stage; ctx.lookW = 0.8; ctx.stage = o.stage; ctx.warm = o.warm || 0;
      a.apply(st, ctx, o.dt);
      const co = p.co || (p.co = { cloak: false, cup: false });
      co.clip = a.cur[0]; co.style = a.clip[0]?.meta.clapStyle || null; co.now = ctx.now; co.dt = o.dt; co.lane = 0.265 / a.S;
      p.clap.apply(a.rig, co);
      // draw: one ellipsoid per segment
      const r = a.rig;
      _m2.compose(a.pos, _q2.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, a.yaw), _s.setScalar(a.S));
      let i = k * perBody;
      for (const s of p.segs) {
        const A = r.gp[s[0]];
        let len = 0.06;
        if (s[1] >= 0) { len = _v.subVectors(r.gp[s[1]], A).length(); _v.normalize(); } else _v.set(0, 1, 0).applyQuaternion(r.gq[s[0]]);
        const half = len / 2 + s[4];
        _p.copy(A).addScaledVector(_v, len / 2 + s[5]);
        // the bone's own frame turned so its Y runs along the segment (keeps the body's width across, depth front to back)
        _v2.set(0, 1, 0).applyQuaternion(r.gq[s[0]]);
        _q.setFromUnitVectors(_v2, _v).multiply(r.gq[s[0]]);
        this.bodies.setMatrixAt(i++, _m.compose(_p, _q, _s.set(s[2], half, s[3])).premultiply(_m2));
      }
      _q.copy(r.gq[p.head]);
      _p.set(0, 0.10, 0.012).applyQuaternion(_q).add(r.gp[p.head]);
      this.bodies.setMatrixAt(i++, _m.compose(_p, _q, _s.set(0.088, 0.118, 0.103)).premultiply(_m2));
    }
    this.bodies.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.group.traverse((o) => { if (o.isMesh) { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : [m]).forEach((x) => { x?.alphaMap?.dispose?.(); x?.map?.dispose?.(); x?.dispose?.(); }); } });
    this.group.removeFromParent();
  }
}
