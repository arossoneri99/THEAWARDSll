// The shared 54-joint rig (52 bones + two eyes) as plain arrays: one pose is computed here per frame and then copied
// to every kit part (each part is its own GLB with its own copy of the same skeleton).
import { Quaternion, Vector3 } from 'three';

export const LOWER_BONES = ['Hips', 'LeftUpLeg', 'LeftLeg', 'LeftFoot', 'LeftToeBase', 'RightUpLeg', 'RightLeg', 'RightFoot', 'RightToeBase'];

export class Rig {
  /** @param {{ names:string[], parents:number[], restPos:number[][], restQuat:number[][] }} d  parents before children */
  constructor(d) {
    const n = d.names.length;
    this.n = n;
    this.names = d.names.slice();
    this.parent = Int16Array.from(d.parents);
    this.index = Object.fromEntries(this.names.map((nm, i) => [nm, i]));
    this.rp = d.restPos.map((p) => new Vector3(p[0], p[1], p[2]));           // rest local offset
    this.rq = d.restQuat.map((q) => new Quaternion(q[0], q[1], q[2], q[3]));  // rest local rotation
    this.q = this.rq.map((q) => q.clone());                                    // local rotation (the pose)
    this.gq = this.rq.map(() => new Quaternion());                             // global rotation (skeleton space)
    this.gp = this.rq.map(() => new Vector3());                                // joint position (skeleton space)
    this.hips = new Vector3();                                                 // local position of the root joint
    this.root = this.parent.findIndex((p) => p < 0);
    this.hips.copy(this.rp[this.root]);
    this.lower = new Uint8Array(n);
    for (const nm of LOWER_BONES) if (this.index[nm] != null) this.lower[this.index[nm]] = 1;
    // rest pose in skeleton space
    this.fk();
    this.rgq = this.gq.map((q) => q.clone());
    this.rgp = this.gp.map((p) => p.clone());
  }
  has(name) { return this.index[name] != null; }
  i(name) { const k = this.index[name]; return k == null ? -1 : k; }
  /** recompute the global rotations / positions from the local pose (bones `from` … end; parents come first) */
  fk(from = 0) {
    const { parent, q, gq, gp, rp } = this;
    for (let i = from; i < this.n; i++) {
      const p = parent[i];
      if (p < 0) { gq[i].copy(q[i]); gp[i].copy(i === this.root ? this.hips : rp[i]); }
      else { gq[i].multiplyQuaternions(gq[p], q[i]); gp[i].copy(rp[i]).applyQuaternion(gq[p]).add(gp[p]); }
    }
  }
  /** set bone i so that its GLOBAL rotation is g (the parent's global must be current) */
  setGlobal(i, g) {
    const p = this.parent[i];
    if (p < 0) this.q[i].copy(g); else this.q[i].copy(this.gq[p]).invert().multiply(g);
    this.q[i].normalize();
  }
  toRest() { for (let i = 0; i < this.n; i++) this.q[i].copy(this.rq[i]); this.hips.copy(this.rp[this.root]); }
}

/** Rig data from a prepared kit part of AvatarView ({ bones: Bone[] } — traverse order: parents first). */
export function rigDataFromPart(part, wanted) {
  const bones = part.bones.filter((b) => !wanted || wanted.has(b.name));
  const idx = new Map(bones.map((b, i) => [b, i]));
  return {
    names: bones.map((b) => b.name),
    parents: bones.map((b) => (idx.has(b.parent) ? idx.get(b.parent) : -1)),
    restPos: bones.map((b) => [b.position.x, b.position.y, b.position.z]),
    restQuat: bones.map((b) => { const q = b.userData.rest || b.quaternion; return [q.x, q.y, q.z, q.w]; }),
  };
}

/** Copies the rig's pose to the bones of the active kit parts (by name). Rebuilt when the parts change. */
export class PartBinder {
  constructor(rig) { this.rig = rig; this.pairs = []; this.hips = []; this.key = ''; }
  bind(parts) {
    this.pairs.length = 0; this.hips.length = 0;
    for (const p of parts) {
      for (const b of p.bones) {
        const i = this.rig.index[b.name];
        if (i == null) continue;
        this.pairs.push(b, i);
        if (i === this.rig.root) this.hips.push(b);
      }
    }
  }
  write() {
    const { pairs, rig } = this;
    for (let k = 0; k < pairs.length; k += 2) pairs[k].quaternion.copy(rig.q[pairs[k + 1]]);
    for (const b of this.hips) b.position.copy(rig.hips);
  }
}
