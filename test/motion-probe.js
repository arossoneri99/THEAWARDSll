// Numbers from the motion runtime without a browser (the controller is plain three.js maths):
//   node test/motion-probe.js            from handoff/website
// Reads the shipped clip pack (catalog/motion/clips.*) or, while it does not exist, the dev pack (build/v48/weblab).
// Prints, per walk style: stance-foot slide while walking and through the stop; per applause style: the palm gap at
// each hit and at the widest point; per rise: how far the shoes move.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Vector3 } from 'three';
import { Rig } from '../web/js/motion/rig.js';
import { ClipSet } from '../web/js/motion/clips.js';
import { Actor, DEFAULT_STYLE } from '../web/js/motion/actor.js';
import { ClapContact, palmGap } from '../web/js/motion/hands.js';
import { OPTIONS } from '../src/shared/motionCatalog.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const site = path.resolve(here, '..');
const root = path.resolve(site, '../..');
function loadPack() {
  for (const [j, b] of [[path.join(site, 'catalog/motion/clips.json'), path.join(site, 'catalog/motion/clips.bin')], [path.join(root, 'build/v48/weblab/devclips.json'), path.join(root, 'build/v48/weblab/devclips.bin')]]) {
    if (fs.existsSync(j) && fs.existsSync(b)) { const buf = fs.readFileSync(b); console.log('pack:', path.relative(root, j)); return ClipSet.parse(JSON.parse(fs.readFileSync(j, 'utf8')), buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)); }
  }
  throw new Error('no clip pack');
}
export function rigFromGlb(file, wanted) {
  const b = fs.readFileSync(file);
  const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString('utf8'));
  const par = {}; json.nodes.forEach((n, i) => (n.children || []).forEach((c) => { par[c] = i; }));
  const joints = json.skins[0].joints.filter((j) => !wanted || wanted.has(json.nodes[j].name));
  const order = []; const seen = new Set();
  const visit = (j) => { if (seen.has(j)) return; if (par[j] != null && joints.includes(par[j])) visit(par[j]); seen.add(j); order.push(j); };
  joints.forEach(visit);
  return new Rig({ names: order.map((j) => json.nodes[j].name), parents: order.map((j) => order.indexOf(par[j])), restPos: order.map((j) => json.nodes[j].translation || [0, 0, 0]), restQuat: order.map((j) => json.nodes[j].rotation || [0, 0, 0, 1]) });
}

const clips = loadPack();
const rig = rigFromGlb(path.join(site, 'catalog/glb/base_M.glb'), new Set(clips.bones));
clips.bind(rig);
const DT = 1 / 60;
const world = (a, bone, out) => a.toWorld(out.copy(a.rig.gp[bone]).multiplyScalar(a.S), out);

function walkProbe(opt, long, S = 1) {
  const a = new Actor(rig, clips, { id: 'probe', long, height: 1.75 * S });
  a.setStyle({ ...DEFAULT_STYLE, walk: opt });
  const name = long ? clips.pick(opt.robe, 'walk_robe') : clips.pick(opt.clip, 'walk');
  const c = clips.get(name);
  const speed = c.meta.strideLength * S / c.length;
  const D = 5.0;
  const pos = new Vector3(0, 0, 0);
  const ctx = { now: 0, ground: () => 0 };
  const p = new Vector3(), q = new Vector3(), last = [null, null], lastKind = [0, 0];
  const BALL = new Vector3(0, -0.0665, 0.126), HEEL = new Vector3(0, -0.0805, -0.062);
  // the point of the sole that carries the foot this frame (ball when the heel is up, heel when the toes are up), world
  const contact = (i, out) => {
    const dq = a.rig.gq[a.bFoot[i]].clone().multiply(a.rqFootInv[i]);
    const b = BALL.clone().applyQuaternion(dq).add(a.rig.gp[a.bFoot[i]]), h = HEEL.clone().applyQuaternion(dq).add(a.rig.gp[a.bFoot[i]]);
    const kind = b.y < h.y - 0.004 ? 1 : h.y < b.y - 0.004 ? 2 : 0;
    a.toWorld(out.copy(kind === 1 ? b : kind === 2 ? h : b.add(h).multiplyScalar(0.5)).multiplyScalar(a.S), out);
    return kind;
  };
  let acc = [0, 0];
  let slideWalk = 0, slideStop = 0, t = 0, minY = 9, stopped = false, tStop = 0, lastMove = 0;
  const prev = [new Vector3(), new Vector3()];
  for (let f = 0; f < 60 * 9; f++) {
    t += DT; ctx.now = t;
    let st;
    if (pos.z < D) { pos.z = Math.min(D, pos.z + speed * DT); st = { phase: 'walk', pos, yaw: 0, left: D - pos.z, gait: 'walk' }; }
    else { if (!stopped) { stopped = true; tStop = 0; } tStop += DT; st = { phase: 'stand', pos, yaw: 0, t: tStop }; }
    a.apply(st, ctx, DT);
    for (let i = 0; i < 2; i++) {
      world(a, a.bFoot[i], p);
      minY = Math.min(minY, p.y - 0.0805 * S);
      const planted = a.tbl ? a.fPlanted[i] : stopped;
      const kind = contact(i, q);
      if (planted) {
        if (last[i] && lastKind[i] === kind) acc[i] += Math.hypot(q.x - last[i].x, q.z - last[i].z);
        if (!last[i]) last[i] = q.clone(); else last[i].copy(q);
        lastKind[i] = kind;
        if (stopped) slideStop = Math.max(slideStop, acc[i]); else slideWalk = Math.max(slideWalk, acc[i]);
      } else { last[i] = null; acc[i] = 0; }
      if (stopped && Math.hypot(p.x - prev[i].x, p.z - prev[i].z) > 0.0005) lastMove = tStop;
      prev[i].copy(p);
    }
  }
  return { clip: name, stop: a.cur[1], speed: +speed.toFixed(3), slideWalkMm: +(slideWalk * 1000).toFixed(1), slideStopMm: +(slideStop * 1000).toFixed(1), feetStillAfter: +lastMove.toFixed(2), soleMinMm: +(minY * 1000).toFixed(1) };
}

function clapProbe(name, phase) {
  const a = new Actor(rig, clips, { id: 'probe' });
  a.setStyle({ ...DEFAULT_STYLE, clapSeated: { clip: name, speed: 1, warm: 0.8 }, clapStanding: { clip: name, speed: 1, warm: 0.8 } });
  const cc = new ClapContact('probe');
  const pos = new Vector3();
  const ctx = { now: 0, applause: false };
  let t = 0, min = 9, max = 0, hits = 0, below = false, rawMin = 9;
  const c = clips.get(clips.pick(name));
  for (let f = 0; f < 60 * 8; f++) {
    t += DT; ctx.now = t; ctx.applause = t > 0.5;
    a.apply({ phase, pos, yaw: 0, t }, ctx, DT);
    a.rig.fk();
    if (t > 2.5) rawMin = Math.min(rawMin, palmGap(a.rig));
    const raw = palmGap(a.rig);
    cc.apply(a.rig, { clip: a.cur[0], style: a.clip[0]?.meta.clapStyle, now: t, dt: DT, cloak: false, lane: phase === 'sit' ? 0.265 : 0 });
    if (t > 2.5) {
      const g = palmGap(a.rig);
      min = Math.min(min, g); max = Math.max(max, g);
      if (g < 0.008 && !below) { hits++; below = true; } else if (g > 0.02) below = false;
    }
  }
  return { clip: a.cur[0], claps: c?.meta.claps, hitsIn5_5s: hits, gapAtHitMm: +(min * 1000).toFixed(1), widestMm: +(max * 1000).toFixed(1), clipAloneMinMm: +(rawMin * 1000).toFixed(1) };
}

console.log('\n== walking: stance-foot slide (mm), the stop, when the feet are still (s after the root stops) ==');
for (const o of OPTIONS.walk) { console.log(o.id.padEnd(16), JSON.stringify(walkProbe(o, false))); console.log((o.id + ' (robe)').padEnd(16), JSON.stringify(walkProbe(o, true))); }
console.log('walk_formal 1.60m'.padEnd(16), JSON.stringify(walkProbe(OPTIONS.walk[0], false, 1.6 / 1.75)));
console.log('\n== applause: palm pad to palm pad (mm) with the contact layer; "clipAlone" = the clip without it ==');
for (const o of OPTIONS.clapSeated) console.log(o.id.padEnd(22), JSON.stringify(clapProbe(o.clip, 'sit')));
for (const o of OPTIONS.clapStanding) console.log(o.id.padEnd(22), JSON.stringify(clapProbe(o.clip, 'stand')));
