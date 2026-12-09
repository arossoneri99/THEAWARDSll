// Garments in motion: the `Dyn_*` chains of the kit parts (hem and skirt panels, the bisht, sleeves, hair, ghutra …).
//   DRAPE   every frame each hem / cloak chain is posed from the legs: a thigh that comes FORWARD (a step, a stair, a
//           seat) carries the front panels with it and the knee's bend lets the rest hang from the knee; a leg that goes
//           BACK takes the back panels a little. One-sided on purpose: cloth is pushed, never pulled.
//   SPRINGS on top of that pose (it is their rest shape): follow-through after a turn or a stop, per kind of cloth, and
//           collisions with the legs, the forearms, the hands and the microphone stand so nothing passes through.
// A port of the essentials of program/actor/awards_actor.gd (_setup_springs, _setup_drape, _drape_frame) with a
// VRM-style verlet spring (what Godot's SpringBoneSimulator3D is), stepped at a fixed 60 Hz.
import { Quaternion, Vector3 } from 'three';
import { clamp, lerp, smoothstep, arc } from './mathx.js';

// [stiffness, drag, gravity, radius] — bisht sheer and light; thobe dense; abaya heavy crepe; gown satin, the liveliest hem
const CLOTH = {
  bisht: { cloak: [1.7, 0.22, 0.35, 0.035], hem: [5.0, 0.60, 0.4, 0.04], sleeve: [2.0, 0.36, 0.5, 0.03] },
  thobe: { hem: [5.0, 0.60, 0.4, 0.04], sleeve: [3.0, 0.55, 0.5, 0.03] },
  abaya: { hem: [3.0, 0.46, 0.4, 0.04], cloak: [3.0, 0.46, 0.4, 0.04], sleeve: [2.2, 0.45, 0.5, 0.03] },
  gown: { hem: [2.6, 0.28, 0.4, 0.04], sleeve: [2.4, 0.4, 0.5, 0.03] },
  '': { hem: [3.0, 0.5, 0.4, 0.035], cloak: [2.4, 0.4, 0.35, 0.035], sleeve: [2.4, 0.45, 0.5, 0.03] },
};
function dynGroup(low, cfg) {
  if (cfg?.group) return cfg.group;
  if (/hair|tail|bang/.test(low)) return 'hair';
  if (/sleeve|cuff/.test(low)) return 'sleeve';
  if (/bisht|cloak|cape/.test(low)) return 'cloak';
  if (/skirt|hem|robe|abaya|thobe/.test(low)) return 'hem';
  if (/shemagh|ghutra|scarf|veil|hijab|shayla/.test(low)) return 'headwear';
  if (/tie/.test(low)) return 'tie';
  return '';
}
export function garmentOf(outfitId) {
  const id = String(outfitId || '');
  return id.includes('bisht') ? 'bisht' : id.includes('thobe') ? 'thobe' : id.includes('abaya') ? 'abaya' : id.includes('gown') ? 'gown' : '';
}

const STEP = 1 / 60;
const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3();
const q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), q4 = new Quaternion();
const d1 = [new Quaternion(), new Quaternion()], d2 = [new Quaternion(), new Quaternion()];
const wq = new Quaternion(), wp = new Vector3(), yq = new Quaternion();
const UPV = new Vector3(0, 1, 0);

const toW = (p, out, S, pos) => out.copy(p).multiplyScalar(S).applyQuaternion(yq).add(pos);
function capsule(c, tail, R) {
  const ab = v4.subVectors(c.b, c.a);
  const t = clamp(v5.subVectors(tail, c.a).dot(ab) / Math.max(ab.lengthSq(), 1e-8), 0, 1);
  v5.copy(c.a).addScaledVector(ab, t);
  const d = v4.subVectors(tail, v5), l = d.length();
  if (l < R && l > 1e-6) { tail.copy(v5).addScaledVector(d, R / l); return true; }
  return false;
}
function ball(c, tail, R) { const d = v4.subVectors(tail, c.c), l = d.length(); if (l < R && l > 1e-6) { tail.copy(c.c).addScaledVector(d, R / l); return true; } return false; }

export class Cloth {
  constructor(rig) {
    this.rig = rig; this.chains = []; this.acc = 0; this.fresh = true; this.warm = false; this.lastPos = new Vector3();
    const b = (n) => rig.i(n);
    this.bHips = b('Hips'); this.bUp = [b('LeftUpLeg'), b('RightUpLeg')]; this.bLeg = [b('LeftLeg'), b('RightLeg')];
    this.qUpRest = this.bUp.map((i) => rig.rq[i].clone()); this.qLegRest = this.bLeg.map((i) => rig.rq[i].clone());
    this.qUpRestInv = this.qUpRest.map((q) => q.clone().invert()); this.qLegRestInv = this.qLegRest.map((q) => q.clone().invert());
    this.dTh = [0, 1].map((i) => rig.rp[this.bLeg[i]].clone().applyQuaternion(this.qUpRest[i]).normalize());
    // colliders (world space, refreshed every frame): capsules [a, b, r, kind], balls [c, r, kind]
    const cap = (bone, child, r, kind) => ({ bone: b(bone), child: b(child), r, kind, a: new Vector3(), b: new Vector3() });
    this.legCaps = [cap('LeftUpLeg', 'LeftLeg', 0.082, 1), cap('RightUpLeg', 'RightLeg', 0.082, 1), cap('LeftLeg', 'LeftFoot', 0.062, 1), cap('RightLeg', 'RightFoot', 0.062, 1)];
    this.armCaps = [cap('LeftForeArm', 'LeftHand', 0.07, 2), cap('RightForeArm', 'RightHand', 0.07, 2)];
    this.handBalls = [{ bone: b('LeftHand'), r: 0.052, kind: 4, c: new Vector3() }, { bone: b('RightHand'), r: 0.052, kind: 4, c: new Vector3() }];
    this.pole = { a: new Vector3(), b: new Vector3(), r: 0.055, kind: 8, on: false }; this.base = { c: new Vector3(), r: 0.19, kind: 8, on: false };
  }

  /** (re)build the chains for the parts that are worn now. `parts` = the view's active parts, `outfitId` picks the cloth table. */
  bind(parts, outfitId, cloak) {
    const rig = this.rig;
    this.chains.length = 0; this.fresh = true;
    const table = CLOTH[garmentOf(outfitId)] || CLOTH[''];
    const hipsInvQ = rig.rgq[this.bHips].clone().invert(), hipsP = rig.rgp[this.bHips];
    for (const part of parts) {
      const dyn = part.bones.filter((x) => x.name.startsWith('Dyn_'));
      if (!dyn.length) continue;
      const cfg = Object.fromEntries((part.def.dyn || []).map((d) => [d.name, d]));
      for (const rootBone of dyn) {
        if (rootBone.parent?.name?.startsWith('Dyn_')) continue;
        const par = rig.index[rootBone.parent?.name];
        if (par == null) continue;
        const bones = [rootBone];
        for (;;) { const nx = bones[bones.length - 1].children.find((c) => c.isBone && c.name.startsWith('Dyn_')); if (!nx) break; bones.push(nx); }
        const c = cfg[rootBone.name] || {};
        const group = dynGroup(rootBone.name.toLowerCase(), c);
        let p = [1.0, 0.5, 0.5, 0.02];
        if (group === 'hair') p = [1.7, 0.45, 0.25, 0.02];
        else if (group === 'headwear') p = [1.2, 0.55, 0.45, 0.02];
        else if (group === 'hem' || group === 'cloak' || group === 'sleeve') p = table[group] || CLOTH[''][group];
        else p = [c.stiffness != null ? c.stiffness * 2.4 + 0.3 : 1.0, c.drag ?? c.damping ?? 0.5, c.gravity ?? 0.5, c.radius ?? 0.02];
        const restQ = bones.map((x) => (x.userData.rest || x.quaternion).clone()), restP = bones.map((x) => x.position.clone());
        const tip = c.tip ?? 0.05;
        const lens = bones.map((x, i) => (i + 1 < bones.length ? restP[i + 1].length() : tip));
        const axes = bones.map((x, i) => (i + 1 < bones.length && restP[i + 1].lengthSq() > 1e-8 ? restP[i + 1].clone().normalize() : new Vector3(0, 1, 0)));
        const ch = { bones, restQ, restP, par, group, stiff: p[0], drag: p[1], grav: p[2], radius: p[3], lens, axes, drape: null,
          poseQ: restQ.map((q) => q.clone()), tail: bones.map(() => new Vector3()), prev: bones.map(() => new Vector3()),
          cols: group === 'cloak' ? 1 | 2 | 4 | 8 : group === 'hem' ? 1 | 8 : group === 'sleeve' ? 4 : 0 };
        if (group === 'cloak' && !cloak) ch.cols = 1 | 8;
        // ---- drape record (hem / cloak chains that hang from the hips)
        if ((group === 'hem' || group === 'cloak') && par === this.bHips) {
          // rest of the chain's first bone in hips space
          const head = restP[0].clone().applyQuaternion(rig.rgq[par]).add(rig.rgp[par]).sub(hipsP).applyQuaternion(hipsInvQ);
          const k0 = head.y > 0.12 && bones.length >= 3 ? 1 : 0;
          const ang = c.angle != null ? c.angle * Math.PI / 180 : Math.atan2(head.x, head.z);
          const a = Math.abs(ang);
          const wf = a <= 0.87 ? 1 : clamp(1 - (a - 0.87) / 1.3, 0, 1);
          const wb = group === 'cloak' ? 0 : clamp((a - 1.05) / 1.3, 0, 0.7);
          const side = a < 0.2 || a > 2.94 ? 0 : Math.sign(ang);
          // rest orientation of the parent of bone k0 in hips space (identity for a chain rooted on the hips)
          const parQ = new Quaternion();
          for (let i = 0; i < k0; i++) parQ.multiply(restQ[i]);
          const kq = parQ.clone().multiply(restQ[k0]).invert();
          ch.drape = { k0, side, wf, wb, parQ, parQInv: parQ.clone().invert(), cj: [kq.clone().multiply(this.qUpRest[0]), kq.clone().multiply(this.qUpRest[1])], has2: bones.length > k0 + 1 };
          ch.drape.cjInv = ch.drape.cj.map((q) => q.clone().invert());
        }
        this.chains.push(ch);
      }
    }
    return this.chains.length;
  }

  /**
   * @param actor { pos, yaw, S, rig } — the rig's pose must be final for this frame (globals current)
   * @param o { snap, micStand: Vector3 | null (world floor point of the microphone stand), strength }
   */
  update(actor, dt, o = {}) {
    if (!this.chains.length) return;
    const rig = this.rig, S = actor.S;
    yq.setFromAxisAngle(UPV, actor.yaw);
    // ---- the legs' deltas from rest (hips space) for the drape
    let fl = 0, fr = 0;
    for (let i = 0; i < 2; i++) {
      d1[i].multiplyQuaternions(rig.q[this.bUp[i]], this.qUpRestInv[i]);
      d2[i].multiplyQuaternions(rig.q[this.bLeg[i]], this.qLegRestInv[i]);
      const f = v1.copy(this.dTh[i]).applyQuaternion(d1[i]).z - this.dTh[i].z;       // > 0: that thigh is forward of where it hangs at rest
      if (i === 0) fl = f; else fr = f;
    }
    // ---- colliders in the world
    const P = actor.pos;
    for (const c of this.legCaps) { toW(rig.gp[c.bone], c.a, S, P); toW(rig.gp[c.child], c.b, S, P); }
    for (const c of this.armCaps) { toW(rig.gp[c.bone], c.a, S, P); toW(rig.gp[c.child], c.b, S, P); }
    for (const c of this.handBalls) { v1.set(0, 0.05, 0).applyQuaternion(rig.gq[c.bone]).add(rig.gp[c.bone]); toW(v1, c.c, S, P); }
    const ms = o.micStand;
    this.pole.on = this.base.on = !!ms && (ms.x - actor.pos.x) ** 2 + (ms.z - actor.pos.z) ** 2 < 1.7;
    if (this.pole.on) { this.pole.a.set(ms.x, ms.y, ms.z); this.pole.b.set(ms.x, ms.y + 1.7, ms.z); this.base.c.set(ms.x, ms.y - 0.06, ms.z); }
    const snap = !!o.snap || this.fresh;
    this.fresh = false;
    // the frame after a cut: the cloth takes over the body's velocity (a walk that starts mid-stride would otherwise
    // leave the hem behind and swing it forward a second later)
    if (this.warm && !snap && dt > 1e-4) {
      v1.subVectors(P, this.lastPos);
      if (v1.lengthSq() < 0.04) for (const ch of this.chains) for (let j = 0; j < ch.tail.length; j++) { ch.tail[j].add(v1); ch.prev[j].copy(ch.tail[j]).addScaledVector(v1, -STEP / dt); }
    }
    this.warm = snap; this.lastPos.copy(P);
    this.acc = snap ? STEP : Math.min(this.acc + dt, STEP * 3);
    let steps = Math.floor(this.acc / STEP + 1e-6);
    this.acc -= steps * STEP;
    if (snap) steps = 1;

    for (const ch of this.chains) {
      // ---- drape: the posed (rest) rotations of this frame
      const dr = ch.drape;
      if (dr) {
        let left = dr.side > 0;
        if (dr.side === 0) left = dr.wf > 0 ? fl >= fr : fl <= fr;        // the centre panels go with whichever leg pushes them
        const f = left ? fl : fr, li = left ? 0 : 1;
        const w = Math.max(dr.wf * smoothstep(0, 0.14, f) * lerp(0.62, 1, smoothstep(0.62, 0.95, f)), dr.wb * smoothstep(0, 0.14, -f));
        q1.copy(dr.parQInv).multiply(d1[li]).multiply(dr.parQ).normalize();
        q2.identity().slerp(q1, w);
        ch.poseQ[dr.k0].multiplyQuaternions(q2, ch.restQ[dr.k0]).normalize();
        if (dr.has2) {
          q1.copy(dr.cj[li]).multiply(d2[li]).multiply(dr.cjInv[li]).normalize();
          q2.identity().slerp(q1, dr.wf * smoothstep(0, 0.14, f) * lerp(0.7, 1, smoothstep(0.62, 0.95, f)));
          ch.poseQ[dr.k0 + 1].multiplyQuaternions(q2, ch.restQ[dr.k0 + 1]).normalize();
        }
      }
      // ---- springs
      const n = ch.bones.length;
      for (let s = 0; s < Math.max(steps, 1); s++) {
        const integrate = steps > 0;
        wq.multiplyQuaternions(yq, rig.gq[ch.par]);
        toW(rig.gp[ch.par], wp, S, P);
        for (let j = 0; j < n; j++) {
          const head = v1.copy(ch.restP[j]).multiplyScalar(S).applyQuaternion(wq).add(wp);       // this joint in the world
          const restWQ = q3.multiplyQuaternions(wq, ch.poseQ[j]);                                 // its orientation without the spring
          const len = ch.lens[j] * S;
          const restDir = v2.copy(ch.axes[j]).applyQuaternion(restWQ);
          const tail = ch.tail[j], prev = ch.prev[j];
          if (snap) { tail.copy(head).addScaledVector(restDir, len); prev.copy(tail); }
          else if (integrate) {
            v3.subVectors(tail, prev).multiplyScalar(1 - ch.drag);
            prev.copy(tail);
            tail.add(v3).addScaledVector(restDir, ch.stiff * STEP);
            tail.y -= ch.grav * STEP;
            // keep the bone's length, then stay out of the body
            v3.subVectors(tail, head).normalize(); tail.copy(head).addScaledVector(v3, len);
            if (ch.cols) this.#collide(ch, tail, head, len, S);
          }
          const dir = v3.subVectors(tail, head).normalize();
          arc(q4, restDir, dir);
          const boneWQ = q4.multiply(restWQ);
          q1.copy(wq).invert().multiply(boneWQ).normalize();
          if (s === Math.max(steps, 1) - 1) ch.bones[j].quaternion.copy(q1);
          wq.copy(boneWQ); wp.copy(head);
        }
      }
    }
  }

  #collide(ch, tail, head, len, S) {
    const r0 = ch.radius * S;
    let hit = false;
    if (ch.cols & 1) for (const c of this.legCaps) hit = capsule(c, tail, c.r * S + r0) || hit;
    if (ch.cols & 2) for (const c of this.armCaps) hit = capsule(c, tail, c.r * S + r0) || hit;
    if (ch.cols & 4) for (const c of this.handBalls) hit = ball(c, tail, c.r * S + r0) || hit;
    if ((ch.cols & 8) && this.pole.on) { hit = capsule(this.pole, tail, this.pole.r + r0) || hit; hit = ball(this.base, tail, this.base.r + r0) || hit; }
    if (hit) { v4.subVectors(tail, head).normalize(); tail.copy(head).addScaledVector(v4, len); }
  }

  /** back to the authored shape (the still studio pose) */
  rest() { for (const ch of this.chains) ch.bones.forEach((b, i) => b.quaternion.copy(ch.restQ[i])); this.fresh = true; }
}
