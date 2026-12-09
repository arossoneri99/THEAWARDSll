// The clip pack (catalog/motion/clips.json + clips.bin, built by tools/v48/webpack_clips.mjs from the show's animation
// libraries) and a sampler that writes poses in rig order. Poses are flat arrays: no allocation per frame.

export class Pose {
  constructor(n) { this.q = new Float32Array(n * 4); this.hips = new Float32Array(3); }
  copy(p) { this.q.set(p.q); this.hips.set(p.hips); return this; }
}

/** out = nlerp(a, b, w) for the bones whose mask value equals `flag` (flag < 0: every bone); the Hips position goes with the lower layer */
export function blendPose(out, a, b, w, mask, flag) {
  const A = a.q, B = b.q, O = out.q, n = A.length >> 2, v = 1 - w;
  for (let i = 0; i < n; i++) {
    if (flag >= 0 && mask[i] !== flag) continue;
    const o = i * 4;
    const s = A[o] * B[o] + A[o + 1] * B[o + 1] + A[o + 2] * B[o + 2] + A[o + 3] * B[o + 3] < 0 ? -w : w;
    const x = A[o] * v + B[o] * s, y = A[o + 1] * v + B[o + 1] * s, z = A[o + 2] * v + B[o + 2] * s, ww = A[o + 3] * v + B[o + 3] * s;
    const l = 1 / (Math.sqrt(x * x + y * y + z * z + ww * ww) || 1);
    O[o] = x * l; O[o + 1] = y * l; O[o + 2] = z * l; O[o + 3] = ww * l;
  }
  if (flag !== 0) for (let c = 0; c < 3; c++) out.hips[c] = a.hips[c] * v + b.hips[c] * w;
}
export function copyPose(out, a, mask, flag) {
  const A = a.q, O = out.q, n = A.length >> 2;
  for (let i = 0; i < n; i++) { if (flag >= 0 && mask[i] !== flag) continue; const o = i * 4; O[o] = A[o]; O[o + 1] = A[o + 1]; O[o + 2] = A[o + 2]; O[o + 3] = A[o + 3]; }
  if (flag !== 0) out.hips.set(a.hips);
}

export class ClipSet {
  constructor() { this.clips = new Map(); this.bones = []; this.map = null; this.missing = new Set(); this.tracks = {}; this.rig = {}; }

  /** fetch clips.json and the binary beside it */
  static async load(url, fetcher = (u) => fetch(u)) {
    const res = await fetcher(url);
    if (!res.ok) throw new Error('clips ' + res.status);
    const json = await res.json();
    const q = String(url).includes('?') ? String(url).slice(String(url).indexOf('?')) : '';
    const br = await fetcher(String(url).replace(/[^/]*$/, '') + (json.bin || 'clips.bin') + q);
    if (!br.ok) throw new Error('clips.bin ' + br.status);
    return ClipSet.parse(json, await br.arrayBuffer());
  }

  /**
   * The pack of tools/v48/webpack_clips.mjs ("awards-clips" 1; the layout is documented at the top of that script):
   * per clip, first one int16 quaternion for every bone that is constant in it, then `frames` records of
   * [Hips x y z, one quaternion per animated bone]. Local bone rotations, Hips in rig metres × 1 / posScale.
   */
  static parse(json, buf) {
    if (json.format !== 'awards-clips' || json.version !== 1) throw new Error('unknown clip pack: ' + json.format + ' ' + json.version);
    const set = new ClipSet();
    set.bones = json.bones; set.tracks = json.tracks || {}; set.rig = json.rig || {}; set.posScale = json.posScale;
    const nb = json.bones.length;
    for (const c of json.clips) {
      const anim = c.anim, na = anim.length, isAnim = new Uint8Array(nb);
      for (const i of anim) isAnim[i] = 1;
      const konst = []; for (let i = 0; i < nb; i++) if (!isAnim[i]) konst.push(i);
      const rec = 3 + 4 * na;
      set.clips.set(c.name, { name: c.name, length: c.length, loop: !!c.loop, fps: c.fps, frames: c.frames, meta: c, anim: Int16Array.from(anim), konst: Int16Array.from(konst), rec,
        kq: new Int16Array(buf, c.offset, konst.length * 4), fr: new Int16Array(buf, c.offset + konst.length * 8, c.frames * rec) });
    }
    return set;
  }

  /** pack bone order → rig bone order */
  bind(rig) { this.map = Int16Array.from(this.bones.map((b) => (rig.index[b] == null ? -1 : rig.index[b]))); return this; }
  has(name) { return this.clips.has(name); }
  get(name) { return this.clips.get(name) || null; }
  /** the first of the names that the pack has; a missing wanted name is logged once */
  pick(...names) {
    for (let i = 0; i < names.length; i++) {
      const n = names[i];
      if (n && this.clips.has(n)) {
        if (i > 0 && names[0] && !this.missing.has(names[0])) { this.missing.add(names[0]); console.info('[motion] clip "' + names[0] + '" is not in the pack yet: playing "' + n + '"'); }
        return n;
      }
    }
    return '';
  }

  /** the pose of clip `c` at time `t` (seconds, clamped to the clip) into `pose` (rig order) */
  sample(c, t, pose) {
    const last = c.frames - 1;
    let f = t * c.fps;
    if (!(f > 0)) f = 0; else if (f > last) f = last;
    const i0 = f | 0, i1 = i0 < last ? i0 + 1 : last, u = f - i0, v = 1 - u;
    const map = this.map, O = pose.q, K = c.kq, konst = c.konst, s = 1 / 32767;
    for (let k = 0, a = 0; k < konst.length; k++, a += 4) {
      const ri = map[konst[k]];
      if (ri < 0) continue;
      const o = ri * 4;
      O[o] = K[a] * s; O[o + 1] = K[a + 1] * s; O[o + 2] = K[a + 2] * s; O[o + 3] = K[a + 3] * s;
    }
    const F = c.fr, anim = c.anim, rec = c.rec;
    let a = i0 * rec + 3, b = i1 * rec + 3;
    for (let k = 0; k < anim.length; k++, a += 4, b += 4) {
      const ri = map[anim[k]];
      if (ri < 0) continue;
      const x = F[a] * v + F[b] * u, y = F[a + 1] * v + F[b + 1] * u, z = F[a + 2] * v + F[b + 2] * u, w = F[a + 3] * v + F[b + 3] * u;
      const l = 1 / (Math.sqrt(x * x + y * y + z * z + w * w) || 1);
      const o = ri * 4;
      O[o] = x * l; O[o + 1] = y * l; O[o + 2] = z * l; O[o + 3] = w * l;
    }
    const h0 = i0 * rec, h1 = i1 * rec, ps = this.posScale;
    pose.hips[0] = (F[h0] * v + F[h1] * u) * ps; pose.hips[1] = (F[h0 + 1] * v + F[h1 + 1] * u) * ps; pose.hips[2] = (F[h0 + 2] * v + F[h1 + 2] * u) * ps;
  }
}
