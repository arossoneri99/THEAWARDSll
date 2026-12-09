// The small set of «جرّب شخصيتك في الحفل»: a floor, the doors behind, one row of seats with two quiet neighbours,
// three steps, the stage deck, the microphone, the presentation stand with the miniature cup. Light and cheap: boxes
// and cylinders are two instanced meshes, the neighbours one more (ellipsoids on the same rig and clips as the
// character) — about ten draw calls, no shadow maps. Coordinates are the show's own stage (src/shared/venue.js):
// the stage faces +Z, the house looks toward −Z.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Rig } from './rig.js';
import { Actor } from './actor.js';
import { ClapContact } from './hands.js';

export const VENUE = {
  deckY: 0.6, deckFrontZ: 1.6, stepsBaseZ: 2.5, stepRun: 0.45, stepRise: 0.2, stepsHalf: 1.5, deckHalf: 3.4, deckBackZ: -1.6,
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

// (the studio's lights are strong: these read two stops brighter on screen)
const COL = { floor: 0x6f6a67, deck: 0x58524e, step: 0x625c58, seat: 0x6a4a40, seatDark: 0x4a352e, wall: 0x7d7773, door: 0x4a3a31, metal: 0x1c1b1a, gold: 0xb08a45, mannequin: 0x77716c };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color(), _e = new THREE.Euler();
const _m2 = new THREE.Matrix4(), _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q2 = new THREE.Quaternion();

// the neighbours' bodies: ellipsoids between joints — [bone, child | null, half width, half depth, extra length, offset along the bone]
const BODY = [
  ['Hips', 'Spine', 0.165, 0.115, 0.09, -0.03], ['Spine', 'Spine2', 0.150, 0.105, 0.06, 0], ['Spine2', 'Neck', 0.180, 0.110, 0.03, -0.01], ['Neck', 'Head', 0.052, 0.052, 0.03, 0],
  ['LeftShoulder', 'LeftArm', 0.055, 0.06, 0.02, 0], ['RightShoulder', 'RightArm', 0.055, 0.06, 0.02, 0],
  ['LeftArm', 'LeftForeArm', 0.047, 0.047, 0.02, 0], ['LeftForeArm', 'LeftHand', 0.038, 0.040, 0.015, 0], ['LeftHand', 'LeftHandMiddle2', 0.040, 0.016, 0.03, 0.012],
  ['RightArm', 'RightForeArm', 0.047, 0.047, 0.02, 0], ['RightForeArm', 'RightHand', 0.038, 0.040, 0.015, 0], ['RightHand', 'RightHandMiddle2', 0.040, 0.016, 0.03, 0.012],
  ['LeftUpLeg', 'LeftLeg', 0.078, 0.082, 0.03, 0], ['LeftLeg', 'LeftFoot', 0.055, 0.058, 0.025, 0], ['LeftFoot', 'LeftToeBase', 0.045, 0.036, 0.07, 0.02],
  ['RightUpLeg', 'RightLeg', 0.078, 0.082, 0.03, 0], ['RightLeg', 'RightFoot', 0.055, 0.058, 0.025, 0], ['RightFoot', 'RightToeBase', 0.045, 0.036, 0.07, 0.02],
];

export class MotionSet {
  /** @param clips the clip pack (its rig numbers give the seat's measures)  @param rig the character's rig (the neighbours get copies) */
  constructor(clips, rig, { propsRoot = '/catalog/motion/props/', version = '' } = {}) {
    this.group = new THREE.Group();
    this.group.name = 'MotionSet';
    this.clips = clips;
    const seat = clips.rig?.seat || { cushion: 0.48, arm_y: 0.665, arm_x: 0.28, back_z: -0.3, front_z: 0.24, arm_w: 0.07, arm_z0: -0.3, arm_z1: 0.2, back_top: 1.05, back_rake: 10 };
    this.seats = [0, 1, 2].map((i) => VENUE.seat.pos.clone().add(new THREE.Vector3(i * VENUE.seatPitch, 0, 0)));
    // ---- floor: a soft disc that fades into the page behind the canvas
    const fc = document.createElement('canvas'); fc.width = fc.height = 256;
    const g = fc.getContext('2d');
    const grad = g.createRadialGradient(128, 128, 20, 128, 128, 128);
    grad.addColorStop(0, 'rgba(255,255,255,1)'); grad.addColorStop(0.6, 'rgba(255,255,255,0.85)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 256, 256);
    const ft = new THREE.CanvasTexture(fc);
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(13, 48), new THREE.MeshStandardMaterial({ color: COL.floor, roughness: 0.95, metalness: 0, alphaMap: ft, transparent: true, depthWrite: false }));
    this.floor.rotation.x = -Math.PI / 2; this.floor.position.set(0, 0, 4.2); this.floor.renderOrder = -2;
    this.group.add(this.floor);
    // ---- boxes and cylinders (instanced, coloured per instance)
    const boxes = [], cyls = [];
    const box = (x, y, z, sx, sy, sz, color, ry = 0, rx = 0) => boxes.push({ x, y, z, sx, sy, sz, color, ry, rx });
    const cyl = (x, y, z, r, h, color) => cyls.push({ x, y, z, r, h, color });
    const V = VENUE;
    // stage deck and the two treads
    box(0, V.deckY / 2, (V.deckFrontZ + V.deckBackZ) / 2, V.deckHalf * 2, V.deckY, V.deckFrontZ - V.deckBackZ, COL.deck);
    box(0, (V.deckY - V.stepRise) / 2, V.deckFrontZ + V.stepRun / 2, V.stepsHalf * 2, V.deckY - V.stepRise, V.stepRun, COL.step);
    box(0, (V.deckY - 2 * V.stepRise) / 2, V.deckFrontZ + 1.5 * V.stepRun, V.stepsHalf * 2, V.deckY - 2 * V.stepRise, V.stepRun, COL.step);
    // back wall with the doorway, two leaves (animated: this.doorOpen 0…1)
    const dz = V.door.z + 0.45;
    this.wallIdx = [boxes.length, boxes.length + 5];
    box(-(V.doorHalf + 1.6), 1.4, dz, 3.2, 2.8, 0.12, COL.wall); box(V.doorHalf + 1.6, 1.4, dz, 3.2, 2.8, 0.12, COL.wall);
    box(0, V.doorH + (2.8 - V.doorH) / 2, dz, V.doorHalf * 2, 2.8 - V.doorH, 0.12, COL.wall);
    this.doorIdx = [boxes.length, boxes.length + 1];
    box(-V.doorHalf / 2, V.doorH / 2, dz, V.doorHalf, V.doorH, 0.05, COL.door); box(V.doorHalf / 2, V.doorH / 2, dz, V.doorHalf, V.doorH, 0.05, COL.door);
    // the row: three seats (cushion, back, two armrests, a plinth)
    const rake = (seat.back_rake || 10) * Math.PI / 180;
    for (const p of this.seats) {
      const f = -1;                                   // the seats face −Z
      box(p.x, seat.cushion - 0.06, p.z + f * (seat.front_z + seat.back_z) / 2, 0.50, 0.12, seat.front_z - seat.back_z, COL.seat);
      box(p.x, 0.21, p.z + f * (seat.front_z + seat.back_z) / 2 + 0.03, 0.46, 0.42, 0.40, COL.seatDark);
      box(p.x, (seat.cushion + seat.back_top) / 2 + 0.02, p.z - f * 0.33, 0.50, seat.back_top - seat.cushion + 0.1, 0.09, COL.seat, 0, -f * rake);
      for (const sx of [-1, 1]) box(p.x + sx * (seat.arm_x + seat.arm_w / 2 + 0.005), seat.arm_y - 0.03, p.z + f * (seat.arm_z0 + seat.arm_z1) / 2, seat.arm_w, 0.06, seat.arm_z1 - seat.arm_z0, COL.seatDark);
      for (const sx of [-1, 1]) box(p.x + sx * (seat.arm_x + seat.arm_w / 2 + 0.005), (seat.arm_y - 0.06) / 2, p.z - f * 0.05, seat.arm_w * 0.8, seat.arm_y - 0.06, 0.30, COL.seatDark);
    }
    // microphone: base, pole, head; presentation stand: column, top; the plinth of the full-size cup
    cyl(V.micStand.x, V.deckY + 0.012, V.micStand.z, 0.15, 0.024, COL.metal); // (the capsule sits a hand below the mouth: from the house the face stays clear)
    cyl(V.micStand.x, V.deckY + 0.64, V.micStand.z, 0.011, 1.26, COL.metal);
    box(V.micStand.x, V.deckY + 1.30, V.micStand.z - 0.04, 0.034, 0.034, 0.13, COL.metal, 0, -0.6);
    cyl(V.stand.x, V.deckY + 0.012, V.stand.z, 0.17, 0.024, COL.metal); cyl(V.stand.x, V.deckY + V.standTop / 2, V.stand.z, 0.022, V.standTop, COL.metal);
    cyl(V.stand.x, V.deckY + V.standTop - 0.012, V.stand.z, 0.15, 0.024, COL.gold);
    this.plinthIdx = boxes.length;
    box(V.plinth.x, V.deckY + V.plinthTop / 2, V.plinth.z, 0.42, V.plinthTop, 0.34, COL.metal);
    const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.82, metalness: 0.02 });
    this.boxes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), mat, boxes.length);
    this.boxDefs = boxes;
    boxes.forEach((b, i) => { this.#setBox(i, b); this.boxes.setColorAt(i, _c.set(b.color)); });
    this.cyls = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 20), mat, cyls.length);
    cyls.forEach((c, i) => { this.cyls.setMatrixAt(i, _m.compose(_p.set(c.x, c.y, c.z), _q.identity(), _s.set(c.r, c.h, c.r))); this.cyls.setColorAt(i, _c.set(c.color)); });
    this.boxes.frustumCulled = this.cyls.frustumCulled = false;
    this.group.add(this.boxes, this.cyls);
    // ---- the two neighbours (the same rig, clips and controller as the character; drawn as soft mannequins)
    this.people = [];
    const names = ['nbA', 'nbB'];
    for (let i = 0; i < 2; i++) {
      const r = new Rig({ names: rig.names, parents: Array.from(rig.parent), restPos: rig.rp.map((p) => [p.x, p.y, p.z]), restQuat: rig.rq.map((q) => [q.x, q.y, q.z, q.w]) });
      const a = new Actor(r, clips, { id: names[i], height: i === 0 ? 1.70 : 1.78 });
      a.setStyle({ posture: i === 0 ? 'sit_idle_d' : 'sit_idle_a', idleSpeed: 0.95, clapSeated: { clip: i === 0 ? 'clap43_b' : 'clap43_a', speed: 1, warm: 0.7 }, listen: { attention: 0.8, glance: 16, nb: 'turn', nod: 1 } });
      this.people.push({ actor: a, clap: new ClapContact(names[i]), seat: this.seats[i + 1], segs: BODY.map((b) => [r.i(b[0]), b[1] ? r.i(b[1]) : -1, b[2], b[3], b[4], b[5]]), head: r.i('Head'), st: { phase: 'sit', pos: this.seats[i + 1], yaw: VENUE.seat.yaw, t: 0 } });
    }
    const perBody = BODY.length + 1;
    this.bodies = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), new THREE.MeshStandardMaterial({ color: COL.mannequin, roughness: 0.7, metalness: 0 }), perBody * 2);
    this.bodies.frustumCulled = false;
    this.group.add(this.bodies);
    // ---- the miniature cup (and, scaled up, the full-size cup): the show's own model, slimmed (no textures)
    this.cup = new THREE.Group(); this.cup.visible = false;
    this.group.add(this.cup);
    this.cupReady = new GLTFLoader().loadAsync(`${propsRoot}mini_cup.glb${version ? `?v=${version}` : ''}`).then((gltf) => {
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        const n = o.material?.name || '';
        const gold = /Gold/i.test(n);
        o.material = new THREE.MeshStandardMaterial({ color: gold ? 0xd4af6a : 0x17161a, roughness: gold ? (/Polished/i.test(n) ? 0.18 : 0.34) : (/Satin/i.test(n) ? 0.35 : 0.62), metalness: gold ? 1 : 0.15, envMap: this.envMap || null, envMapIntensity: 1 });
        o.frustumCulled = false;
      });
      this.cup.add(gltf.scene);
    }).catch((e) => {
      // no model: a plain stand-in of the same height so the grip still has something to hold
      console.warn('[motion] mini_cup.glb did not load', e?.message || e);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.2, 0.028), new THREE.MeshStandardMaterial({ color: 0xd4af6a, roughness: 0.3, metalness: 1 }));
      m.position.y = 0.1; this.cup.add(m);
    });
    this.doorOpen = 0; this.#doors();
    this.showPeople = true;
  }

  setEnv(tex) { this.envMap = tex; this.cup.traverse((o) => { if (o.isMesh) { o.material.envMap = tex; o.material.needsUpdate = true; } }); }

  #setBox(i, b) {
    _q.setFromEuler(_e.set(b.rx || 0, b.ry || 0, 0, 'YXZ'));
    this.boxes.setMatrixAt(i, _m.compose(_p.set(b.x, b.y, b.z), _q, _s.set(b.sx, b.sy, b.sz)));
  }
  #doors() {
    const V = VENUE, a = this.doorOpen * 1.45, dz = V.door.z + 0.45;
    for (let k = 0; k < 2; k++) {
      const sx = k === 0 ? -1 : 1, hinge = sx * V.doorHalf, half = V.doorHalf / 2;
      const b = this.boxDefs[this.doorIdx[k]];
      // each leaf swings about its outer edge, into the hall behind
      b.ry = -sx * a; b.x = hinge - sx * half * Math.cos(a); b.z = dz + half * Math.sin(a);
      this.#setBox(this.doorIdx[k], b);
    }
    this.boxes.instanceMatrix.needsUpdate = true;
  }
  /** what of the set is drawn: { floor, walls, people, seats } (thumbnails show the character alone, or with its seat) */
  dress({ floor = true, walls = true, people = true, boxes = true } = {}) {
    this.floor.visible = floor; this.showPeople = people; this.boxes.visible = boxes; this.cyls.visible = boxes;
    for (let i = this.wallIdx[0]; i < this.wallIdx[1]; i++) {
      const b = this.boxDefs[i];
      if (b.keep == null) b.keep = [b.sx, b.sy, b.sz];
      [b.sx, b.sy, b.sz] = walls ? b.keep : [1e-4, 1e-4, 1e-4];
      this.#setBox(i, b);
    }
    this.boxes.instanceMatrix.needsUpdate = true;
  }
  setDoors(open) { if (Math.abs(open - this.doorOpen) > 0.002) { this.doorOpen = open; this.#doors(); } }
  /** show the plinth only when the full-size cup is in play */
  setPlinth(on) { const b = this.boxDefs[this.plinthIdx]; const want = on ? 0.42 : 0.0001; if (b.sx !== want) { b.sx = want; b.sy = on ? VENUE.plinthTop : 0.0001; b.sz = on ? 0.34 : 0.0001; this.#setBox(this.plinthIdx, b); this.boxes.instanceMatrix.needsUpdate = true; } }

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
    this.bodies.visible = this.showPeople;
    if (!this.showPeople) return;
    const perBody = BODY.length + 1;
    for (let k = 0; k < this.people.length; k++) {
      const p = this.people[k], a = p.actor, st = p.st;
      if (o.winner) { st.phase = 'neighbor'; st.t = o.winner.t; st.delay = 0.3 + k * 0.35; st.lookAt = o.winner.head; st.riseAt = o.winner.riseAt; st.side = 1; st.style = k === 0 ? o.winner.style || '' : ''; }
      else { st.phase = 'sit'; st.t = 0; st.lookAt = null; }
      const ctx = this._ctx || (this._ctx = {});
      ctx.now = o.now + k * 3.7; ctx.snap = o.snap; ctx.applause = o.applause; ctx.lookAt = o.stage; ctx.lookW = 0.8; ctx.stage = o.stage; ctx.warm = o.warm || 0;
      a.apply(st, ctx, o.dt);
      p.clap.apply(a.rig, { clip: a.cur[0], now: ctx.now, dt: o.dt, cloak: false, lane: 0.265 / a.S });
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
    this.group.traverse((o) => { if (o.isMesh) { o.geometry?.dispose?.(); const m = o.material; (Array.isArray(m) ? m : [m]).forEach((x) => { x?.alphaMap?.dispose?.(); x?.dispose?.(); }); } });
    this.group.removeFromParent();
  }
}
