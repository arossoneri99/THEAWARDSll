// Small math helpers of the motion runtime (three.js types, no allocations in the hot path: callers pass outputs).
import { Quaternion, Vector3 } from 'three';

export const TAU = Math.PI * 2;
export const UP = Object.freeze(new Vector3(0, 1, 0));
export const FWD = Object.freeze(new Vector3(0, 0, 1));
export const RIGHT = Object.freeze(new Vector3(1, 0, 0));

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smoothstep = (a, b, x) => { if (a === b) return x < a ? 0 : 1; const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const fposmod = (a, b) => ((a % b) + b) % b;
/** shortest signed way from angle a to angle b */
export const angleDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; else if (d < -Math.PI) d += TAU; return d; };
export const lerpAngle = (a, b, t) => a + angleDiff(a, b) * t;
export const moveToward = (v, to, step) => (Math.abs(to - v) <= step ? to : v + Math.sign(to - v) * step);
export const expK = (dt, rate) => 1 - Math.exp(-dt * rate);

/** smooth keyed value: keys = [t0, v0, t1, v1, …] (ascending t), eased between neighbours, clamped outside */
export function track(keys, t) {
  const n = keys.length >> 1;
  if (!n) return 0;
  if (t <= keys[0]) return keys[1];
  for (let i = 1; i < n; i++) {
    const t1 = keys[i * 2];
    if (t < t1) { const t0 = keys[i * 2 - 2]; return lerp(keys[i * 2 - 1], keys[i * 2 + 1], ease((t - t0) / Math.max(t1 - t0, 1e-4))); }
  }
  return keys[n * 2 - 1];
}

/** deterministic small PRNG (mulberry32) and string hash (FNV-1a), as src/shared/celebrate.js */
export function hashStr(s) { let h = 2166136261 >>> 0; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h >>> 0; }
export function rng(seed) { let a = (seed >>> 0) || 0x9e3779b9; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const _v = new Vector3();
/** out = the shortest rotation that takes unit vector a to unit vector b (identity when they already agree) */
export function arc(out, a, b) {
  if (a.dot(b) >= 0.999999) return out.identity();
  return out.setFromUnitVectors(a, b);
}
/** rotation of q about the unit axis a (swing-twist decomposition) */
export function twist(out, q, a) {
  const d = q.x * a.x + q.y * a.y + q.z * a.z;
  out.set(a.x * d, a.y * d, a.z * d, q.w);
  if (out.lengthSq() < 1e-10) return out.identity();
  return out.normalize();
}
/** signed angle from a to b about axis n */
export function signedAngle(a, b, n) {
  _v.crossVectors(a, b);
  const ang = Math.atan2(_v.length(), a.dot(b));
  return _v.dot(n) < 0 ? -ang : ang;
}
/** v rotated about the unit axis n by ang (in place) */
const _q = new Quaternion();
export function rotateAbout(v, n, ang) { return v.applyQuaternion(_q.setFromAxisAngle(n, ang)); }

/** A rigid frame: rotation + origin (Godot's Transform3D with an orthonormal basis). */
export class Xf {
  constructor() { this.q = new Quaternion(); this.o = new Vector3(); }
  copy(x) { this.q.copy(x.q); this.o.copy(x.o); return this; }
  set(q, o) { this.q.copy(q); this.o.copy(o); return this; }
  /** this = a * b */
  mul(a, b) { _v.copy(b.o).applyQuaternion(a.q).add(a.o); this.q.multiplyQuaternions(a.q, b.q); this.o.copy(_v); return this; }
  /** out = this * v */
  apply(v, out = v) { return out.copy(v).applyQuaternion(this.q).add(this.o); }
  /** out = this⁻¹ * v */
  applyInv(v, out = v) { return out.copy(v).sub(this.o).applyQuaternion(_q.copy(this.q).invert()); }
  /** basis from three unit axes (columns x, y, z) */
  setBasis(x, y, z) { this.q.setFromRotationMatrix(_m.makeBasis(x, y, z)); return this; }
  axisX(out) { return out.set(1, 0, 0).applyQuaternion(this.q); }
  axisY(out) { return out.set(0, 1, 0).applyQuaternion(this.q); }
  axisZ(out) { return out.set(0, 0, 1).applyQuaternion(this.q); }
}
import { Matrix4 } from 'three';
const _m = new Matrix4();
export function quatFromBasis(out, x, y, z) { return out.setFromRotationMatrix(_m.makeBasis(x, y, z)); }
