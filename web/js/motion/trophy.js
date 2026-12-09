// The trophy in the hands: the miniature in the RIGHT hand with a real grip (the left hand stays free to gesture), the
// full-size cup in BOTH hands. A port of the essentials of program/src/world/trophies.gd (grip_point, _mini_xf,
// _mini_pose, grand_hold, grand_hands) and of the grips of trophy_grip.gd / mini_cup.json, on the browser rig.
// Called every frame after the controller and the applause layer: it places the cup, then the arm(s) on it.
import { Quaternion, Vector3 } from 'three';
import { Xf, clamp, lerp, ease, lerpAngle, angleDiff, track, quatFromBasis, UP } from './mathx.js';
import { calibrate, placeHand, fingers, staged } from './hands.js';

export const MINI_REACH = 0.9, MINI_LIFT = 1.1, MINI_CLIP_CONTACT = 0.9, MINI_YAW = 0.25;
export const GRAND_REACH = 1.2, GRAND_LIFT = 2.6, GRAND_CLIP_CONTACT = 1.2;
const MINI_GRIP = new Vector3(-0.00997, 0.08, 0);                       // centre of the waist the fist closes around (mini_cup.json)
const MINI_R = { o: new Vector3(-0.03321, 0.08006, 0), q: new Quaternion(-0.014384, -0.019184, -0.599736, 0.799839).normalize(),
  fingers: { curl: [[1.05, 1.3, 0.7], [1.09, 1.34, 0.7], [1.13, 1.38, 0.7], [1.17, 1.42, 0.7]], thumb: [0.7, 0.45, 0.4], spread: 0 } };
export const GRAND_SCALE = 1.3, GRAND_H = 0.2 / 0.55594, MINI_TO_GRAND = 1 / 0.55594;   // the full-size cup is the same design: the page draws the miniature × 1 / 0.556 × 1.3
// the authored grips of the full-size cup (cup space, model scale 1): palm frame = contact point, +Y into the surface, +Z along the fingers
const G43 = {
  steady: { pos: [0.0253, 0.205, 0.001], into: [-1, 0, 0], along: [0.0, 0.60, 0.80], fingers: { curl: [[1.32, 0.42, 0.50], [1.34, 0.45, 0.52], [1.36, 0.48, 0.54], [1.38, 0.52, 0.56]], thumb: [0.42, 0.25, 0.2], spread: 0 } },
  clasp: { pos: [-0.0565, 0.099, 0.001], into: [1, 0, 0], along: [0.0, 0.25, 0.97], fingers: { curl: [[1.30, 0.45, 0.50], [1.32, 0.48, 0.52], [1.34, 0.50, 0.54], [1.36, 0.54, 0.56]], thumb: [0.42, 0.25, 0.2], spread: 0 } },
};
for (const g of Object.values(G43)) {
  const y = new Vector3(...g.into).normalize(), z = new Vector3(...g.along);
  z.addScaledVector(y, -z.dot(y)).normalize();
  g.xf = new Xf(); quatFromBasis(g.xf.q, new Vector3().crossVectors(y, z), y, z); g.xf.o.set(...g.pos);
}
/** where the cup goes during an acknowledgment, relative to the carry: tracks [t, v, …] (trophies.gd ACK) */
const ACK = {
  cherish: {
    g: { dy: [0.5, 0, 1.3, 0.055, 2.6, 0.06, 3.5, 0], dz: [0.5, 0, 1.3, -0.022, 2.6, -0.022, 3.5, 0], pitch: [0.5, 0, 1.35, -0.17, 2.6, -0.19, 3.6, 0] },
    m: { dx: [0.5, 0, 1.3, 0.055, 2.6, 0.055, 3.6, 0], dy: [0.5, 0, 1.3, 0.085, 2.6, 0.09, 3.6, 0], dz: [0.5, 0, 1.3, 0.02, 2.6, 0.02, 3.6, 0], pitch: [0.5, 0, 1.35, -0.38, 2.6, -0.42, 3.6, 0] },
  },
  toBalcony: {
    g: { dx: [0.45, 0, 1.35, 0.13, 2.65, 0.13, 3.5, 0], dy: [0, 0, 0.48, -0.03, 1.35, 0.28, 1.95, 0.30, 2.65, 0.28, 3.5, -0.012, 4.0, 0], dz: [0.45, 0, 1.35, 0.10, 2.65, 0.10, 3.5, 0], pitch: [0.45, 0, 1.35, 0.13, 2.65, 0.13, 3.5, 0], roll: [0.45, 0, 1.35, -0.07, 2.65, -0.07, 3.5, 0] },
    m: { dx: [0.4, 0, 1.3, -0.07, 2.65, -0.07, 3.5, 0], dy: [0, 0, 0.48, -0.02, 1.3, 0.50, 1.9, 0.535, 2.65, 0.50, 3.5, 0], dz: [0.4, 0, 1.3, 0.08, 2.65, 0.08, 3.5, 0], pitch: [0.4, 0, 1.3, 0.2, 2.65, 0.2, 3.5, 0] },
  },
  toChest: {
    g: { dx: [0, 0, 0.8, -0.03, 3.0, -0.03, 3.8, 0], dy: [0, 0, 0.8, 0.07, 3.0, 0.07, 3.8, 0], dz: [0, 0, 0.8, -0.055, 3.0, -0.055, 3.8, 0], pitch: [0, 0, 0.8, -0.12, 3.0, -0.12, 3.8, 0] },
    m: { dx: [0, 0, 0.8, 0.14, 3.0, 0.14, 3.8, 0], dy: [0, 0, 0.8, 0.095, 3.0, 0.095, 3.8, 0], dz: [0, 0, 0.8, -0.075, 3.0, -0.075, 3.8, 0], pitch: [0, 0, 0.8, -0.2, 3.0, -0.2, 3.8, 0] },
  },
  toRoom: {
    g: { dy: [0, 0, 0.9, 0.02, 3.5, 0.02, 4.4, 0], dz: [0, 0, 0.9, 0.17, 3.5, 0.17, 4.4, 0], pitch: [0, 0, 0.9, 0.07, 3.5, 0.07, 4.4, 0] },
    m: { dx: [0, 0, 0.9, 0.03, 3.5, 0.03, 4.4, 0], dy: [0, 0, 0.9, 0.17, 3.5, 0.17, 4.4, 0], dz: [0, 0, 0.9, 0.16, 3.5, 0.16, 4.4, 0], pitch: [0, 0, 0.9, 0.1, 3.5, 0.1, 4.4, 0] },
  },
};
const ROOM_SWEEP = [0.6, 0, 2.15, 1, 3.35, -1, 4.0, 0];
const G_SAG = [0.95, 0, 1.22, -0.042, 1.55, -0.014, 2.0, 0], G_SETTLE = [2.0, 0, 2.26, -0.022, 2.46, 0.005, 2.6, 0], G_TILT = [1.0, 0, 1.7, -0.10, 2.3, -0.03, 2.6, 0];

const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3();
const q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), yq = new Quaternion(), yqInv = new Quaternion();
const palm = new Xf(), palmS = new Xf(), cupX = new Xf(), mk = new Xf();
const RIGHTV = new Vector3(1, 0, 0), FWDV = new Vector3(0, 0, 1);

export class Trophy {
  constructor() {
    this.pos = new Vector3(); this.quat = new Quaternion(); this.scale = 1; this.visible = false;
    this.off = [0, 0, 0, 0, 0]; this.reset();
  }
  reset() { this.present = 0; this.carry = 0; this.smoothYaw = null; this.w = 0; }

  /** how far the chest is turned away from where the root faces (rad, + = to the holder's left): the cup goes with the chest */
  #chestTwist(rig, cal) {
    q1.copy(rig.rgq[cal.spine2]).invert().premultiply(rig.gq[cal.spine2]);
    const f = v1.copy(FWDV).applyQuaternion(q1);
    return clamp(Math.atan2(f.x, f.z) * 0.6, -0.3, 0.3);
  }

  /**
   * @param actor the controller (pose final except the arms)
   * @param o { kind: 'mini' | 'grand', t: seconds since the hand set out for the cup (≥ reach + lift: simply carried),
   *            stand: Vector3 world point the cup stands on before it is taken, standYaw, ack: null | { id, t },
   *            present: 0 | 1 (the official photo: the cup comes up and to the middle), atMic: 0…1, dt, snap }
   */
  pose(actor, o) {
    const rig = actor.rig, cal = calibrate(rig), S = actor.S;
    if (!cal.ok) return;
    const dt = o.dt;
    if (o.snap || this.smoothYaw == null) { this.smoothYaw = actor.yaw; this.present = o.present || 0; this.carry = actor.phase === 'walk' ? 1 : 0; }
    this.smoothYaw += angleDiff(this.smoothYaw, actor.yaw) * Math.min(1, dt * 8);
    const want = o.present || 0;
    if (Math.abs(want - this.present) > 0.001) this.present = clamp(this.present + Math.sign(want - this.present) * dt / 0.6, 0, 1);
    const carryT = actor.phase === 'walk' ? 1 : 0;
    this.carry = lerp(this.carry, carryT, Math.min(1, dt * 4));
    yq.setFromAxisAngle(UP, actor.yaw); yqInv.copy(yq).invert();
    const off = this.off;
    const a = o.ack && ACK[o.ack.id] ? ACK[o.ack.id][o.kind === 'grand' ? 'g' : 'm'] : null;
    off[0] = a?.dx ? track(a.dx, o.ack.t) : 0; off[1] = a?.dy ? track(a.dy, o.ack.t) : 0; off[2] = a?.dz ? track(a.dz, o.ack.t) : 0;
    off[3] = a?.pitch ? track(a.pitch, o.ack.t) : 0; off[4] = a?.roll ? track(a.roll, o.ack.t) : 0;
    this.visible = true;
    if (o.kind === 'grand') this.#grand(actor, rig, cal, S, o); else this.#mini(actor, rig, cal, S, o);
  }

  #mini(actor, rig, cal, S, o) {
    const t = o.t, present = this.present, off = this.off;
    const twist = this.#chestTwist(rig, cal);
    const hy = this.smoothYaw;
    const pitchBase = off[3] + 0.14 * this.carry * (1 - present);
    const sc = clamp(S, 0.88, 1.12);
    // ---- where the waist of the cup is (world)
    const g = v2;
    const ho = v1.set(lerp(-0.13, -0.085, present), lerp(-0.07, 0, present), lerp(0.255, 0.27, present));
    ho.lerp(v3.set(-0.165, -0.175, 0.215), this.carry * (1 - present));
    ho.x += off[0]; ho.y += off[1]; ho.z += off[2];
    q1.setFromAxisAngle(UP, actor.yaw + twist);
    g.copy(ho).multiplyScalar(S).applyQuaternion(q1).add(actor.chestWorld);
    let yaw = hy + MINI_YAW + twist, pitch = pitchBase;
    const picking = o.stand && t < MINI_REACH + MINI_LIFT;
    if (picking) {
      const onStand = v3.copy(MINI_GRIP).multiplyScalar(sc).add(o.stand);
      if (t < MINI_REACH + 0.1) g.copy(onStand);
      else {
        // light: it comes off the stand quickly, arcs up and over to the carry and stops with a small bounce
        const u = clamp((t - MINI_REACH - 0.1) / (MINI_LIFT - 0.1), 0, 1);
        const kk = 1 - Math.pow(1 - u, 2.4);
        const arcY = 0.075 * Math.sin(Math.PI * Math.min(1, u * 1.25)) + 0.012 * Math.sin(Math.PI * 2 * clamp((u - 0.8) / 0.2, 0, 1)) * (1 - u);
        g.lerpVectors(onStand, g, kk); g.y += arcY;
      }
      const tl = t - MINI_REACH;
      yaw = lerpAngle(o.standYaw || 0, yaw, ease((tl - 0.1) / (MINI_LIFT * 0.75)));
      pitch += -0.22 * Math.sin(Math.PI * clamp((tl - 0.08) / 0.75, 0, 1));
    }
    if (present > 0.001) { yaw = lerpAngle(yaw, hy, present); pitch *= 1 - present; }
    // the cup: upright, turned `yaw`, tipped about the holder's right axis
    q1.setFromAxisAngle(UP, yaw);
    v3.copy(RIGHTV).applyQuaternion(q2.setFromAxisAngle(UP, hy - yaw));
    this.quat.copy(q1).multiply(q2.setFromAxisAngle(v3, pitch));
    this.scale = sc;
    this.pos.copy(MINI_GRIP).multiplyScalar(sc).applyQuaternion(this.quat).negate().add(g);
    // ---- the fist keeps its own direction on the arm (fingers ahead of the holder, palm to the holder's left); the cup turns inside it
    const w = picking || t < MINI_REACH + MINI_LIFT + 0.01 ? ease(t / (MINI_REACH * 0.8)) : 1;
    const closing = o.stand ? ease((t - MINI_REACH + 0.24) / 0.30) : 1;
    let hp = pitchBase;
    if (picking) hp += -0.22 * Math.sin(Math.PI * clamp((t - MINI_REACH - 0.08) / 0.75, 0, 1));
    hp *= 1 - present;
    q1.setFromAxisAngle(v3.copy(RIGHTV).applyQuaternion(q2.setFromAxisAngle(UP, hy)), hp).multiply(q2.setFromAxisAngle(UP, hy + twist + MINI_YAW));   // hb
    palm.q.copy(q1).multiply(MINI_R.q);
    const centre = v3.copy(MINI_GRIP).multiplyScalar(sc).applyQuaternion(this.quat).add(this.pos);
    palm.o.copy(MINI_R.o).sub(MINI_GRIP).multiplyScalar(sc).applyQuaternion(q1).add(centre);
    if (o.stand && t < MINI_REACH) {
      // arriving: the open hand comes in from the holder's side of the cup
      const hover = 0.08 * (1 - ease((t / MINI_REACH - 0.25) / 0.6));
      palm.axisY(v4); palm.o.addScaledVector(v4, -hover);
      palm.axisZ(v4); palm.o.addScaledVector(v4, -hover * 0.6);
      palm.o.y += 0.09 * Math.sin(Math.PI * clamp(t / (MINI_REACH * 0.92), 0, 1));
    }
    this.#toSkel(actor, palm, palmS);
    placeHand(rig, cal, 'r', palmS, v4.set(-0.75, -0.6, -0.3), w);
    fingers(rig, cal, 'r', closing < 0.999 ? staged(MINI_R.fingers, closing) : MINI_R.fingers, w, 1);
    rig.fk(cal.hand_r);
    this.w = w;
  }

  #grand(actor, rig, cal, S, o) {
    const off = this.off, present = this.present, atMic = o.atMic || 0;
    const tc = o.t - GRAND_REACH;                       // seconds after both hands closed on it
    // ---- the carry: upright and CLOSE to the body, a little to the holder's left, its top under the chin
    const twist = this.#chestTwist(rig, cal);
    const chest = actor.chestWorld, headY = actor.pos.y + rig.gp[cal.head].y * S;
    const cupH = GRAND_H * GRAND_SCALE;
    const rim = headY - 0.06 * S;
    const baseY = clamp(rim - cupH, chest.y - 0.60 * S, chest.y - 0.22 * S);
    const ho = v1.set(lerp(0.06, 0.19, atMic), 0.05 * present - 0.05 * atMic * (1 - present), 0.215 + 0.03 * present);
    let pitch = lerp(-0.06, -0.09, present), roll = off[4];
    ho.x += off[0]; ho.y += off[1]; ho.z += off[2]; pitch += off[3];
    q1.setFromAxisAngle(UP, actor.yaw + twist);
    const hold = v2.copy(ho).multiplyScalar(S).applyQuaternion(q1); hold.x += chest.x; hold.y += baseY; hold.z += chest.z;
    cupX.q.copy(q1).multiply(q2.setFromAxisAngle(UP, -0.10 * present)).multiply(q2.setFromAxisAngle(RIGHTV, pitch)).multiply(q2.setFromAxisAngle(FWDV, roll));
    cupX.o.copy(hold);
    let wL = 1, wR = 1, closeL = 1, closeR = 1, hoverL = 0, hoverR = 0;
    if (o.stand && tc < GRAND_LIFT) {
      // the lift off the plinth (simplified from trophies.gd _grand_pose): both hands are on the cup BEFORE anything moves,
      // it leaves the plinth slowly, the weight lands in the arms (a small sag), it is drawn in and settles a little low
      const k = ease((tc - 1.0) / 1.2);
      const rise = 0.075 * ease((tc - 0.40) / 0.60);
      const onP = v3.copy(o.stand); onP.y += rise + track(G_SAG, tc);
      cupX.o.lerpVectors(onP, hold, k); cupX.o.y += track(G_SETTLE, tc) * k;
      q3.setFromAxisAngle(UP, o.standYaw || 0).multiply(q2.setFromAxisAngle(RIGHTV, track(G_TILT, tc)));
      cupX.q.copy(q3).slerp(q1.copy(cupX.q), k);
      const tr = o.t;                                    // reach: the left hand lands first, then the right
      wL = ease(tr / (GRAND_REACH - 0.36)); wR = ease((tr - 0.12) / (GRAND_REACH - 0.34));
      hoverL = 0.07 * (1 - ease((tc + 0.60) / 0.30)); hoverR = 0.07 * (1 - ease((tc + 0.46) / 0.30));
      closeL = ease((tc + 0.40) / 0.24); closeR = ease((tc + 0.26) / 0.22);
    }
    this.quat.copy(cupX.q); this.pos.copy(cupX.o); this.scale = GRAND_SCALE * MINI_TO_GRAND;
    // ---- both hands: LEFT steadies the side wall of the body, RIGHT is closed round the waist of the cup
    this.#placeG(actor, rig, cal, 'r', G43.clasp, wR, hoverR, closeR, -0.5, -0.62, -0.6);
    this.#placeG(actor, rig, cal, 'l', G43.steady, wL, hoverL, closeL, 0.45, -0.85, -0.25);
    rig.fk(cal.hand_l);
    this.w = Math.min(wL, wR);
  }

  #placeG(actor, rig, cal, k, g, w, hover, close, px, py, pz) {
    mk.q.copy(cupX.q).multiply(g.xf.q);
    mk.o.copy(g.xf.o).multiplyScalar(GRAND_SCALE).applyQuaternion(cupX.q).add(cupX.o);
    if (hover > 0) { mk.axisY(v4); mk.o.addScaledVector(v4, -hover); mk.axisZ(v4); mk.o.addScaledVector(v4, -hover * 0.45); }
    this.#toSkel(actor, mk, palmS);
    placeHand(rig, cal, k, palmS, v4.set(px, py, pz), w);
    fingers(rig, cal, k, staged(g.fingers, close, 0.25), w, 1);
  }

  /** a world frame → skeleton space of the actor */
  #toSkel(actor, x, out) {
    out.q.copy(yqInv).multiply(x.q);
    out.o.copy(x.o).sub(actor.pos).applyQuaternion(yqInv).divideScalar(actor.S);
    return out;
  }

  /** where the eyes go because of the cup (world point into `out`), or null: the cup while the hands close on it, the acknowledgment's own eye-line */
  lookAt(actor, o, out) {
    const t = o.t, mini = o.kind !== 'grand';
    const cupAt = v5.copy(this.pos); cupAt.y += mini ? 0.12 : GRAND_H * GRAND_SCALE * 0.6;
    if (o.stand) {
      if (mini && t > 0.1 && t < MINI_REACH + 0.8) return out.copy(cupAt);
      if (!mini && t > 0.15 && t < GRAND_REACH + 1.7) return out.copy(cupAt);
    }
    const a = o.ack;
    if (!a) return null;
    if (a.id === 'cherish') return a.t > 0.55 && a.t < 2.75 ? out.copy(cupAt) : null;
    if (a.id === 'toBalcony') return a.t > 0.3 && a.t < 3.0 ? actor.toWorld(v4.set(0, 5.2, 9.0), out) : null;
    if (a.id === 'toChest') return a.t > 1.0 && a.t < 2.9 && o.presenter ? out.copy(o.presenter) : null;
    if (a.id === 'toRoom') return a.t > 0.4 && a.t < 4.0 ? actor.toWorld(v4.set(4.6 * track(ROOM_SWEEP, a.t), 1.75, 6.5), out) : null;
    return null;
  }
}
