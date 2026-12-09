// Hands: palm frames measured from the rig, two-bone arm IK that keeps the animated twist, finger poses, and the
// applause contact layer. A port of the Program's program/src/world/trophy_grip.gd and clap_contact.gd onto the Rig
// (skeleton space; "rig metres" = the 1.75 m rig the clips were written for).
import { Quaternion, Vector3 } from 'three';
import { Xf, arc, twist, signedAngle, rotateAbout, clamp, smoothstep, ease, moveToward, quatFromBasis, hashStr, TAU } from './mathx.js';

const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3(), v6 = new Vector3(), v7 = new Vector3();
const q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), q4 = new Quaternion(), q5 = new Quaternion();
const DOWN = new Vector3(0, -1, 0);
const IDENT = new Quaternion();

// ---------------------------------------------------------------- calibration (once per rig)
export function calibrate(rig) {
  if (rig._grip) return rig._grip;
  const out = { ok: false, spine: rig.i('Spine'), spine1: rig.i('Spine1'), spine2: rig.i('Spine2'), head: rig.i('Head') };
  let nOk = 0;
  for (const side of ['Left', 'Right']) {
    const k = side === 'Left' ? 'l' : 'r';
    const arm = rig.i(side + 'Arm'), fore = rig.i(side + 'ForeArm'), hand = rig.i(side + 'Hand');
    out['arm_' + k] = arm; out['fore_' + k] = fore; out['hand_' + k] = hand; out['fingers_' + k] = [];
    if (arm < 0 || fore < 0 || hand < 0) continue;
    nOk++;
    const o = rig.rgp[hand];
    const m1 = rig.i(side + 'HandMiddle1'), i1 = rig.i(side + 'HandIndex1'), p1 = rig.i(side + 'HandPinky1');
    const z = new Vector3().subVectors(o, rig.rgp[fore]).normalize();
    let palmLen = 0.09;
    if (m1 >= 0) { const v = new Vector3().subVectors(rig.rgp[m1], o); if (v.length() > 1e-4) { palmLen = v.length(); z.copy(v).divideScalar(palmLen); } }
    const n = new Vector3(0, -1, 0);                       // rest pose = T-pose, palms down
    if (i1 >= 0 && p1 >= 0) {
      const c = new Vector3().subVectors(rig.rgp[i1], o).cross(new Vector3().subVectors(rig.rgp[p1], o));
      if (c.length() > 1e-6) { n.copy(c).normalize(); if (n.y > 0) n.negate(); }
    }
    n.addScaledVector(z, -n.dot(z)).normalize();
    const x = new Vector3().crossVectors(n, z);
    // the palm's surface under its centre: 0.20 x palm length below the joint plane
    const centre = new Vector3().copy(o).addScaledVector(z, palmLen * 0.60).addScaledVector(n, palmLen * 0.20);
    const gbInv = rig.rgq[hand].clone().invert();
    const palm = new Xf();
    palm.q.copy(gbInv).multiply(quatFromBasis(new Quaternion(), x, n, z));
    palm.o.copy(centre).sub(o).applyQuaternion(gbInv);
    out['palm_' + k] = palm; out['palm_len_' + k] = palmLen;
    const t = new Vector3();
    if (i1 >= 0 && p1 >= 0) t.subVectors(rig.rgp[i1], rig.rgp[p1]).normalize();
    let fi = 0;
    for (const f of ['Index', 'Middle', 'Ring', 'Pinky', 'Thumb']) {
      for (const j of [1, 2, 3]) {
        const b = rig.i(`${side}Hand${f}${j}`);
        if (b < 0) continue;
        const nb = rig.i(`${side}Hand${f}${j + 1}`);
        const d = z.clone();
        if (nb >= 0) d.subVectors(rig.rgp[nb], rig.rgp[b]).normalize();
        else if (j > 1) { const pb = rig.i(`${side}Hand${f}${j - 1}`); if (pb >= 0) d.subVectors(rig.rgp[b], rig.rgp[pb]).normalize(); }
        const ax = new Vector3().crossVectors(d, n);
        if (ax.length() < 1e-5) ax.copy(x);
        const inv = rig.rgq[b].clone().invert();
        let spread = 0;
        if (j === 1 && f !== 'Thumb' && t.lengthSq() > 0) spread = (new Vector3().crossVectors(n, d).dot(t) > 0 ? 1 : -1) * (1.5 - fi) / 1.5;
        out['fingers_' + k].push({ b, thumb: f === 'Thumb', j, axis: ax.normalize().applyQuaternion(inv), fi, nrm: n.clone().applyQuaternion(inv), spread, rest: rig.rq[b].clone() });
      }
      fi++;
    }
  }
  out.ok = nOk === 2;
  rig._grip = out;
  return out;
}

// ---------------------------------------------------------------- arms
const _s = new Vector3(), _el = new Vector3(), _h = new Vector3(), _dir = new Vector3(), _pole = new Vector3(), _en = new Vector3(), _hn = new Vector3();
const _d0 = new Vector3(), _d1 = new Vector3(), _a1 = new Quaternion(), _a2 = new Quaternion(), _nArm = new Quaternion(), _nFore = new Quaternion(), _pq = new Quaternion();
/**
 * Two-bone IK that keeps the animated twist: the upper arm and the forearm are swung so the wrist lands on `target`
 * (skeleton space), elbow toward `pole`; blended with the animation by `w`. The rig's globals must be current; they are
 * refreshed from the arm down before returning. Returns how far the wrist stays short of the target.
 */
export function armIk(rig, bArm, bFore, bHand, target, poleDir, w) {
  if (bArm < 0 || bFore < 0 || bHand < 0 || w <= 0.001) return 0;
  const par = rig.parent[bArm];
  if (par >= 0) _pq.copy(rig.gq[par]); else _pq.identity();
  _s.copy(rig.gp[bArm]); _el.copy(rig.gp[bFore]); _h.copy(rig.gp[bHand]);
  const l1 = _s.distanceTo(_el), l2 = _el.distanceTo(_h);
  _dir.subVectors(target, _s);
  const want = _dir.length();
  const d = clamp(want, Math.abs(l1 - l2) + 0.002, (l1 + l2) * 0.998);
  if (d < 1e-4) return 0;
  _dir.divideScalar(want || 1);
  const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const sa = Math.sqrt(1 - ca * ca);
  _pole.copy(poleDir).addScaledVector(_dir, -poleDir.dot(_dir));
  if (_pole.lengthSq() < 1e-8) _pole.copy(DOWN).addScaledVector(_dir, -DOWN.dot(_dir));
  _pole.normalize();
  _en.copy(_s).addScaledVector(_dir, l1 * ca).addScaledVector(_pole, l1 * sa);
  _hn.copy(_s).addScaledVector(_dir, d);
  _d0.subVectors(_el, _s).normalize(); _d1.subVectors(_en, _s).normalize();
  arc(_a1, _d0, _d1);
  _nArm.multiplyQuaternions(_a1, rig.gq[bArm]);
  _d0.subVectors(_h, _el).normalize().applyQuaternion(_a1); _d1.subVectors(_hn, _en).normalize();
  arc(_a2, _d0, _d1);
  _nFore.multiplyQuaternions(_a1, rig.gq[bFore]).premultiply(_a2);
  q1.copy(_pq).invert().multiply(_nArm).normalize();
  rig.q[bArm].slerp(q1, w);
  q1.copy(_nArm).invert().multiply(_nFore).normalize();
  rig.q[bFore].slerp(q1, w);
  rig.fk(bArm);
  return Math.max(0, want - d);
}

const _hb = new Quaternion(), _wrist = new Vector3(), _hl = new Quaternion(), _tw = new Quaternion(), _part = new Quaternion(), _axis = new Vector3();
/**
 * Put the palm of one hand on `palm` (palm frame in skeleton space: origin = contact point, +Y into the surface, +Z along
 * the fingers): arm IK for the wrist, the hand bone turned to the frame, part of the roll taken by the forearm.
 */
export function placeHand(rig, cal, k, palm, pole, w, rollShare = 0.55) {
  const pl = cal['palm_' + k];
  if (w <= 0.001 || !pl) return 0;
  const bArm = cal['arm_' + k], bFore = cal['fore_' + k], bHand = cal['hand_' + k];
  _hb.copy(pl.q).invert().premultiply(palm.q);                      // wanted hand-bone rotation, skeleton space
  _wrist.copy(pl.o).applyQuaternion(_hb).negate().add(palm.o);
  const short = armIk(rig, bArm, bFore, bHand, _wrist, pole, w);
  _hl.copy(rig.gq[bFore]).invert().multiply(_hb).normalize();
  _axis.copy(rig.rp[bHand]);
  if (_axis.length() > 1e-5) _axis.normalize(); else _axis.set(0, 1, 0);
  q2.copy(rig.rq[bHand]).invert().premultiply(_hl);
  twist(_tw, q2, _axis);
  if (_tw.w < 0) _tw.set(-_tw.x, -_tw.y, -_tw.z, -_tw.w);
  _part.identity().slerp(_tw, rollShare * w);
  rig.q[bFore].multiply(_part).normalize();
  q2.copy(_part).invert().multiply(_hl).normalize();
  rig.q[bHand].slerp(q2, w);
  rig.fk(bFore);
  return short;
}

/** Finger pose from a marker's record ({ curl: [[knuckle, middle, tip] x4], thumb: [3], spread }); `close` scales the curl. */
export function fingers(rig, cal, k, pose, w, close = 1) {
  if (w <= 0.001) return;
  const curl = pose.curl || [], thumb = pose.thumb || [], spread = pose.spread || 0;
  for (const f of cal['fingers_' + k]) {
    const j = f.j - 1;
    let ang = 0.6;
    if (f.thumb) { if (!thumb.length) continue; ang = j < thumb.length ? thumb[j] : 0.3; }
    else if (f.fi < curl.length && j < curl[f.fi].length) ang = curl[f.fi][j];
    q1.copy(f.rest);
    if (f.spread !== 0 && spread !== 0) q1.multiply(q2.setFromAxisAngle(f.nrm, spread * f.spread));
    q1.multiply(q2.setFromAxisAngle(f.axis, ang * close)).normalize();
    rig.q[f.b].slerp(q1, w);
  }
}
/** a finger pose that closes finger by finger (index first): k 0 = open … 1 = the authored grip */
const _staged = { curl: [[0, 0, 0], [0, 0, 0], [0, 0, 0], [0, 0, 0]], thumb: [0, 0, 0], spread: 0 };
export function staged(pose, k, open = 0.22) {
  if (k >= 0.999) return pose;
  for (let i = 0; i < 4; i++) {
    const f = open + (1 - open) * ease(k * 1.45 - i * 0.15), c = pose.curl[i];
    _staged.curl[i][0] = c[0] * f; _staged.curl[i][1] = c[1] * f; _staged.curl[i][2] = c[2] * f;
  }
  const ft = open + (1 - open) * ease(k * 1.6);
  for (let i = 0; i < 3; i++) _staged.thumb[i] = (pose.thumb[i] || 0) * ft;
  _staged.spread = (pose.spread || 0) + 0.10 * (1 - k);
  return _staged;
}

/** The torso leans (pitch, forward +) and turns (yaw, to the character's left +) on top of the animation (Spine / Spine1 / Spine2). */
const SHARE = [0.4, 0.35, 0.25];
export function lean(rig, cal, pitch, yaw, right, up) {
  if (Math.abs(pitch) < 1e-4 && Math.abs(yaw) < 1e-4) return;
  const bones = [cal.spine, cal.spine1, cal.spine2];
  for (let i = 0; i < 3; i++) {
    const b = bones[i];
    if (b < 0) continue;
    const par = rig.parent[b];
    if (par >= 0) q3.copy(rig.gq[par]); else q3.identity();
    q1.setFromAxisAngle(up, yaw * SHARE[i]).multiply(q2.setFromAxisAngle(right, pitch * SHARE[i]));
    q4.copy(q3).invert().multiply(q1).multiply(q3).multiply(rig.q[b]).normalize();
    rig.q[b].copy(q4);
    rig.fk(b);
  }
}

// ================================================================ applause contact (clap_contact.gd)
const WRISTS_AT_HIT = 0.048, RIG_PALM = 0.0942, PAD = 0.003, MAX_TIP = 0.70, WEDGE = 0.075, LAG = 0.10;
const SEAT_HALF = 0.265, SEAT_HALF_CLOAK = 0.245, PART_OUT = 0.055, PART = 0.08, CLOAK_UP = 0.42;
/** per clip: the hand that does the work, the largest cross between the hands (rad), how far they hinge open, how far the working hand draws back */
const STYLE = {
  clap43_a: ['r', 0.30, 0.26, 0.22], clap43_b: ['l', 0.24, 0.18, 0.18], clap43_c: ['r', 0.20, 0.30, 0.24], clap43_d: ['r', 0.52, 0.16, 0.10],
  clap43_stand_a: ['r', 0.30, 0.26, 0.22], clap43_stand_b: ['l', 0.24, 0.18, 0.18],
  clap48_stand_c: ['r', 0.20, 0.30, 0.24], clap48_stand_d: ['r', 0.52, 0.16, 0.10],
};
const STYLE_V3 = ['r', 0.22, 0.22, 0.18];
const CURL_OPEN = [[0.12, 0.18], [0.13, 0.19], [0.15, 0.21], [0.17, 0.23]], CURL_FLAT = [[0.03, 0.05], [0.03, 0.05], [0.03, 0.05], [0.04, 0.06]];
const YAW_OPEN = [-0.045, 0.0, 0.04, 0.075], YAW_FLAT = [-0.075, 0.0, 0.06, 0.11];
const THUMB_OPEN = [0.30, 0.08, 0.10, 0.08], THUMB_FLAT = [0.14, -0.06, 0.02, 0.0];

export const isClap = (clip) => !!clip && (clip.endsWith('clap') || clip.endsWith('clap_b') || clip.startsWith('clap43') || clip.startsWith('clap48'));

/** The finger joints of both hands: [{ b, open, flat }] — closed up and softly curved while apart, flat at the hit. */
function clapFingers(rig, cal) {
  if (rig._clap) return rig._clap;
  const out = [];
  for (const k of ['l', 'r']) {
    const hb = rig.rgq[cal['hand_' + k]].clone().multiply(cal['palm_' + k].q);
    const hx = new Vector3(1, 0, 0).applyQuaternion(hb), hz = new Vector3(0, 0, 1).applyQuaternion(hb);
    const yaw = {};
    for (const f of cal['fingers_' + k]) {
      if (f.j !== 1) continue;
      const nb = rig.i(rig.names[f.b].slice(0, -1) + '2');
      if (nb < 0) continue;
      const d = new Vector3().subVectors(rig.rgp[nb], rig.rgp[f.b]);
      yaw[f.fi] = Math.atan2(d.dot(hx), d.dot(hz));
    }
    const side = Math.sign(yaw[4] ?? 1) || 1;       // which way the thumb is
    const line = yaw[1] ?? 0;                        // the middle finger at rest
    for (const f of cal['fingers_' + k]) {
      const j = f.j - 1, fi = f.fi;
      const open = f.rest.clone(), flat = f.rest.clone();
      if (f.thumb) {
        if (j === 0 && yaw[4] != null) {
          open.multiply(new Quaternion().setFromAxisAngle(f.nrm, side * THUMB_OPEN[0] - yaw[4]));
          flat.multiply(new Quaternion().setFromAxisAngle(f.nrm, side * THUMB_FLAT[0] - yaw[4]));
        }
        open.multiply(new Quaternion().setFromAxisAngle(f.axis, THUMB_OPEN[j + 1]));
        flat.multiply(new Quaternion().setFromAxisAngle(f.axis, THUMB_FLAT[j + 1]));
      } else {
        if (j > 1) continue;                         // the tip joints keep the clip's
        if (j === 0 && yaw[fi] != null) {
          open.multiply(new Quaternion().setFromAxisAngle(f.nrm, line + side * YAW_OPEN[fi] - yaw[fi]));
          flat.multiply(new Quaternion().setFromAxisAngle(f.nrm, line + side * YAW_FLAT[fi] - yaw[fi]));
        }
        open.multiply(new Quaternion().setFromAxisAngle(f.axis, CURL_OPEN[fi][j]));
        flat.multiply(new Quaternion().setFromAxisAngle(f.axis, CURL_FLAT[fi][j]));
      }
      out.push({ b: f.b, open: open.normalize(), flat: flat.normalize() });
    }
  }
  rig._clap = out;
  return out;
}

const _lat = new Vector3(), _up = new Vector3();
/** The elbow direction for arm `k` when the wrist goes to `wrist`: the clip's own, swung about the shoulder-wrist line
 *  (down rather than up) when the elbow would be further than `room` from the middle of the seat. Writes into `pole`. */
function lanePole(rig, cal, k, wrist, pole, lat, up, cLat, room) {
  const s = rig.gp[cal['arm_' + k]], el = rig.gp[cal['fore_' + k]];
  const sgn = k === 'l' ? 1 : -1;
  if ((el.dot(lat) - cLat) * sgn < room * 0.86) return pole;
  const l1 = s.distanceTo(el), l2 = el.distanceTo(rig.gp[cal['hand_' + k]]);
  v1.subVectors(wrist, s);
  const d = clamp(v1.length(), Math.abs(l1 - l2) + 0.002, (l1 + l2) * 0.998);
  if (d < 1e-4) return pole;
  const dirn = v1.normalize();
  const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  const r = l1 * Math.sqrt(1 - ca * ca);
  const uu = v2.copy(pole).addScaledVector(dirn, -pole.dot(dirn));
  if (r < 1e-5 || uu.lengthSq() < 1e-8) return pole;
  uu.normalize();
  const vv = v3.crossVectors(dirn, uu);
  const xc = (v4.copy(s).addScaledVector(dirn, l1 * ca).dot(lat) - cLat) * sgn;
  const ux = uu.dot(lat) * sgn, vx = vv.dot(lat) * sgn;
  const rr = r * Math.sqrt(ux * ux + vx * vx);
  if (rr < 1e-6 || xc + r * ux <= room) return pole;
  const q = (room - xc) / rr;
  const phi0 = Math.atan2(vx, ux);
  let phi = phi0 + Math.PI;
  if (q > -1) {
    const da = Math.acos(Math.min(q, 1));
    const uy = uu.dot(up), vy = vv.dot(up);
    phi = Math.cos(phi0 + da) * uy + Math.sin(phi0 + da) * vy <= Math.cos(phi0 - da) * uy + Math.sin(phi0 - da) * vy ? phi0 + da : phi0 - da;
  }
  return pole.copy(uu).multiplyScalar(Math.cos(phi)).addScaledVector(vv, Math.sin(phi));
}

const _hlx = new Xf(), _hrx = new Xf(), _plx = new Xf(), _prx = new Xf(), _tl = new Xf(), _tr = new Xf();
const _ax = new Vector3(), _n = new Vector3(), _nv = new Vector3(), _zl = new Vector3(), _zr = new Vector3(), _mid = new Vector3(), _off = new Vector3();
const _poleL = new Vector3(), _poleR = new Vector3(), _wr = new Vector3(), _bx = new Vector3(), _by = new Vector3(), _bz = new Vector3(), _pu = new Vector3();

/** One person's applause contact state. `apply()` runs after the controller's clips, before the pose is written out. */
export class ClapContact {
  constructor(id = '') {
    this.w = 0; this.k = 0; this.b = 0; this.upper = false; this.g = 0; this.v = 0; this.gap = -1;
    const hs = hashStr(id + '|clap');
    this.period = 2.3 + 1.9 * (hs & 1023) / 1023; this.phase = TAU * ((hs >> 10) & 1023) / 1023;
  }
  reset() { this.w = 0; this.k = 0; this.gap = -1; }
  /**
   * @param rig  the pose so far (globals current)
   * @param o    { clip: upper clip name, cup: holds a trophy, cloak, lane: null | half-width of the own seat (skeleton units), now, dt }
   * @returns true when the hands were rebuilt
   */
  apply(rig, o) {
    const on = isClap(o.clip);
    let w = this.w;
    this.gap = -1;
    if (!on && w <= 0) return false;
    if (o.cup) { this.w = 0; return false; }
    const dt = o.dt;
    const was = w;
    w = moveToward(w, on ? 1 : 0, dt / (on ? 0.25 : 0.5));
    this.w = w;
    if (w <= 0.001) { this.k = 0; return false; }
    const cal = calibrate(rig);
    if (!cal.ok) return false;
    const hl = _hlx.set(rig.gq[cal.hand_l], rig.gp[cal.hand_l]), hr = _hrx.set(rig.gq[cal.hand_r], rig.gp[cal.hand_r]);
    const u = cal.palm_len_l / RIG_PALM;
    const ax = _ax.subVectors(rig.gp[cal.arm_l], rig.gp[cal.arm_r]).normalize();
    if (was <= 0) {
      this.b = PART * (1 - smoothstep(0.08, 0.20, v1.subVectors(hl.o, hr.o).dot(ax) / u));
      this.upper = hl.o.y > hr.o.y;
    }
    const folded = this.b;
    const part = (on ? folded * Math.sin(Math.PI * Math.pow(w, 0.6)) : Math.max(folded, PART_OUT) * Math.pow(Math.max(0, Math.sin(Math.PI * w)), 0.7)) * u;
    const lane = o.lane > 0;
    if (lane) { _lat.set(1, 0, 0); _up.set(0, 1, 0); }
    const room = lane ? (o.cloak ? SEAT_HALF_CLOAK : SEAT_HALF) * (o.lane / SEAT_HALF) : 0;
    if (part > 0.002 * u) {
      for (const k of ['l', 'r']) {
        const hp = k === 'l' ? hl : hr;
        _wr.copy(hp.o).addScaledVector(ax, k === 'l' ? part : -part);
        if (folded > 0.001 && (k === 'l') === this.upper) _wr.y += part * 0.9;
        _poleL.subVectors(rig.gp[cal['fore_' + k]], rig.gp[cal['arm_' + k]]);
        if (lane) lanePole(rig, cal, k, _wr, _poleL, _lat, _up, 0, room);
        q5.copy(hp.q);
        armIk(rig, cal['arm_' + k], cal['fore_' + k], cal['hand_' + k], _wr, _poleL, 1);
        rig.q[cal['hand_' + k]].copy(rig.gq[cal['fore_' + k]]).invert().multiply(q5).normalize();
        rig.fk(cal['hand_' + k]);
      }
      hl.set(rig.gq[cal.hand_l], rig.gp[cal.hand_l]); hr.set(rig.gq[cal.hand_r], rig.gp[cal.hand_r]);
    }
    const pl = _plx.mul(hl, cal.palm_l), pr = _prx.mul(hr, cal.palm_r);
    // the contact plane the clip asks for: its normal runs from the right palm into the left one
    const n = _n.copy(ax);
    let dw = 0, valid = false;
    pl.axisY(v1); pr.axisY(v2);
    _nv.subVectors(v2, v1);
    if (_nv.lengthSq() >= 0.64) {
      _nv.normalize();
      const tip = Math.acos(clamp(_nv.dot(ax), -1, 1));
      if (tip <= 1.4) {
        if (tip <= MAX_TIP) n.copy(_nv);
        else { v3.crossVectors(ax, _nv).normalize(); rotateAbout(n.copy(ax), v3, MAX_TIP).normalize(); }
        dw = v3.subVectors(hl.o, hr.o).dot(n) / u;
        pl.axisZ(_zl); _zl.addScaledVector(n, -_zl.dot(n));
        pr.axisZ(_zr); _zr.addScaledVector(n, -_zr.dot(n));
        valid = dw >= -0.05 && dw <= 0.6 && _zl.lengthSq() >= 0.04 && _zr.lengthSq() >= 0.04;
      }
    }
    const wf = Math.min(1, w * 3);
    const hands = clapFingers(rig, cal);
    if (!valid) {
      this.k = 0;
      for (const f of hands) { if (wf >= 0.999) rig.q[f.b].copy(f.open); else rig.q[f.b].slerp(f.open, wf); }
      rig.fk(cal.hand_l);
      return true;
    }
    _zl.normalize(); _zr.normalize();
    const style = o.style || STYLE[o.clip] || STYLE_V3;        // the pack carries the row of a clip (`clapStyle`); the table is the v4.7 one
    const domL = style[0] === 'l';
    const gap = Math.max(0, dw - WRISTS_AT_HIT) * (1 + 0.14 * Math.sin(TAU * o.now / this.period + this.phase));
    let vel = this.v;
    if (dt > 0.0005) vel += (clamp((gap - this.g) / dt, -2, 2) - vel) * Math.min(1, dt / 0.045);
    this.g = gap; this.v = vel; this.gap = gap;
    // the cross between the two hands, limited: they overlap, they do not make an X
    const chi = signedAngle(_zr, _zl, n);
    const lim = style[1];
    if (Math.abs(chi) > lim) { const ex = (Math.abs(chi) - lim) * 0.5 * Math.sign(chi); rotateAbout(_zl, n, -ex); rotateAbout(_zr, n, ex); }
    if (o.cloak) {
      _pu.set(0, 1, 0).addScaledVector(n, -n.y);
      if (_pu.lengthSq() > 0.04) {
        _pu.normalize();
        rotateAbout(_zl, n, clamp(signedAngle(_zl, _pu, n), -CLOAK_UP, CLOAK_UP));
        rotateAbout(_zr, n, clamp(signedAngle(_zr, _pu, n), -CLOAK_UP, CLOAK_UP));
      }
    }
    _mid.addVectors(pl.o, pr.o).multiplyScalar(0.5);
    _off.subVectors(pl.o, _mid); _off.addScaledVector(n, -_off.dot(n));
    const half = (gap + PAD) * 0.5;
    const th = WEDGE - style[2] * smoothstep(0, 0.06, gap) + LAG * vel;
    const thHi = Math.asin(clamp((half + 0.0065) / 0.105, 0, 1)), thLo = -Math.asin(clamp((half + 0.003) / 0.045, 0, 1));
    const thL = clamp(th * (domL ? 1.25 : 0.75), thLo, thHi), thR = clamp(th * (domL ? 0.75 : 1.25), thLo, thHi);
    const back = style[3] * gap * u;
    // left palm: +Y (out of the palm) = -n
    _by.copy(n).negate();
    _bx.crossVectors(_by, _zl);
    v1.copy(_by).multiplyScalar(Math.cos(thL)).addScaledVector(_zl, -Math.sin(thL));
    v2.copy(_zl).multiplyScalar(Math.cos(thL)).addScaledVector(_by, Math.sin(thL));
    quatFromBasis(_tl.q, _bx, v1, v2);
    _tl.o.copy(_mid).add(_off).addScaledVector(n, half * u).addScaledVector(_zl, domL ? -back : 0);
    _bx.crossVectors(n, _zr);
    v1.copy(n).multiplyScalar(Math.cos(thR)).addScaledVector(_zr, -Math.sin(thR));
    v2.copy(_zr).multiplyScalar(Math.cos(thR)).addScaledVector(n, Math.sin(thR));
    quatFromBasis(_tr.q, _bx, v1, v2);
    _tr.o.copy(_mid).sub(_off).addScaledVector(n, -half * u).addScaledVector(_zr, domL ? 0 : -back);
    // elbows: where the clip has them, kept inside the seat's own width while the person is at the seat
    _poleL.subVectors(rig.gp[cal.fore_l], rig.gp[cal.arm_l]);
    _poleR.subVectors(rig.gp[cal.fore_r], rig.gp[cal.arm_r]);
    if (lane) {
      q1.copy(cal.palm_l.q).invert().premultiply(_tl.q); v5.copy(cal.palm_l.o).applyQuaternion(q1).negate().add(_tl.o);
      lanePole(rig, cal, 'l', v5, _poleL, _lat, _up, 0, room);
      q1.copy(cal.palm_r.q).invert().premultiply(_tr.q); v5.copy(cal.palm_r.o).applyQuaternion(q1).negate().add(_tr.o);
      lanePole(rig, cal, 'r', v5, _poleR, _lat, _up, 0, room);
    }
    const k = moveToward(this.k, 1, dt / 0.2);
    this.k = k;
    const ww = (on ? w : clamp(1 - (1 - w) * 6, 0, 1)) * ease(k);
    placeHand(rig, cal, 'l', _tl, _poleL, ww, 0.4);
    placeHand(rig, cal, 'r', _tr, _poleR, ww, 0.4);
    const flat = 1 - ease(gap / 0.04);
    for (const f of hands) {
      const q = flat <= 0.004 ? f.open : flat >= 0.996 ? f.flat : q3.copy(f.open).slerp(f.flat, flat);
      if (wf >= 0.999) rig.q[f.b].copy(q); else rig.q[f.b].slerp(q, wf);
    }
    rig.fk(cal.hand_l);
    return true;
  }
}

/** How far apart the two palm pads are right now, across the contact plane (rig metres; the pads touch at ~0.003) — for
 *  tests and the lab's read-out. `out.lateral` = how far the two palm centres are offset inside the plane. */
export function palmGap(rig, out = null) {
  const cal = calibrate(rig);
  if (!cal.ok) return NaN;
  _hlx.set(rig.gq[cal.hand_l], rig.gp[cal.hand_l]); _hrx.set(rig.gq[cal.hand_r], rig.gp[cal.hand_r]);
  _plx.mul(_hlx, cal.palm_l); _prx.mul(_hrx, cal.palm_r);
  _plx.axisY(v1); _prx.axisY(v2);
  _nv.subVectors(v2, v1);
  const u = cal.palm_len_l / RIG_PALM;
  if (_nv.lengthSq() < 0.25) { if (out) out.lateral = NaN; return _plx.o.distanceTo(_prx.o) / u; }
  _nv.normalize();
  v3.subVectors(_plx.o, _prx.o);
  const d = v3.dot(_nv);
  if (out) out.lateral = Math.sqrt(Math.max(0, v3.lengthSq() - d * d)) / u;
  return d / u;
}
export { IDENT };
