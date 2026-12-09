// MotionStage — the motion player of «الحركة والتعبير». It attaches to the studio's AvatarView (same canvas, renderer
// and character, in the outfit that is worn right now) and plays the viewer's movement profile with the show's own
// clips: one option in a loop (`preview`), the whole evening in a minute (`playSequence`, «جرّب شخصيتك في الحفل») and
// the bundled sentence (`speak`, «تجربة الكلام»). Loaded lazily — nothing here runs until the tab asks for it.
//
//   const stage = new MotionStage(view, { motion, clipsUrl, speechRoot });   await stage.ready;
//   stage.setAppearanceTraits({ long, cloak, jacket });  stage.setMovement(movement);
//   await stage.preview(slot, optionId);  await stage.playSequence({ from: 'enter' });  await stage.speak({ camera: 'close' });
//   stage.seek(momentId); stage.pause(); stage.resume(); stage.stop();  stage.on('moment' | 'progress' | 'end' | 'state', cb);
import * as THREE from 'three';
import { Rig, PartBinder, rigDataFromPart } from './rig.js';
import { ClipSet } from './clips.js';
import { Actor, SHAPES } from './actor.js';
import { ClapContact } from './hands.js';
import { Cloth } from './cloth.js';
import { Trophy, MINI_REACH, MINI_LIFT, MINI_CLIP_CONTACT, GRAND_REACH, GRAND_LIFT, GRAND_CLIP_CONTACT } from './trophy.js';
import { MotionSet, VENUE, HALL, ground } from './set.js';
import { clamp, lerp, smoothstep, ease, hashStr, expK } from './mathx.js';
import { resolveMovement, option as catalogOption, SPEECH_SAMPLE, SLOTS } from '../../../src/shared/motionCatalog.js';
import * as lipsync from '../../../src/shared/lipsync.js';

export const MOMENTS = [
  { id: 'enter', ar: 'الدخول', en: 'Entrance' }, { id: 'toSeat', ar: 'إلى المقعد', en: 'To the seat' }, { id: 'sit', ar: 'الجلوس', en: 'Sitting' },
  { id: 'applaud', ar: 'التصفيق', en: 'Applause' }, { id: 'hear', ar: 'سماع اسمك', en: 'Your name' }, { id: 'stand', ar: 'القيام', en: 'Standing up' },
  { id: 'toMic', ar: 'إلى المسرح', en: 'To the stage' }, { id: 'trophy', ar: 'الكأس', en: 'The trophy' }, { id: 'speak', ar: 'الكلمة', en: 'The speech' },
  { id: 'pose', ar: 'الصورة', en: 'The photo' },
];
// ways to rise: clip, the clip to play while the pack does not have it yet, long garment?, free armrests needed, sided?
const RISES = {
  thighs: { clip: 'rise43_thighs', long: false }, armrests: { clip: 'rise43_armrests', long: false, arm: 2 }, quick: { clip: 'rise43_quick', long: false, from: 'fwd' },
  onearm: { clip: 'rise43_onearm', long: false, arm: 1, sided: true }, gather: { clip: 'rise43_gather', long: true }, gatherarm: { clip: 'rise43_gatherarm', long: true, arm: 1, sided: true },
  breath: { clip: 'rise48_breath', fb: 'rise43_thighs', long: false }, breathgather: { clip: 'rise48_breath_gather', fb: 'rise43_gather', long: true }, quickup: { clip: 'rise48_quick_up', fb: 'rise43_thighs', long: false },
};
const STAIR_LEAD = 0.45;                             // metres from where the root begins to climb to the middle of the first tread (half a tread before the riser + half a tread)
const SEATED_FWD = new Set(['energetic']);          // seated reactions that end leaning over the feet
const PI = Math.PI;
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion();
const UPV = new THREE.Vector3(0, 1, 0);
const inWindow = (list, t) => { for (let i = 0; i < list.length; i++) if (t >= list[i][0] && t < list[i][1]) return true; return false; };

export class MotionStage {
  constructor(view, { motion = null, clipsUrl = '/catalog/motion/clips.json', speechRoot = '/catalog/motion/', propsRoot = null } = {}) {
    this.view = view; this.motion = motion; this.speechRoot = speechRoot;
    this.propsRoot = propsRoot || speechRoot + 'props/';
    this.moments = MOMENTS;
    this.listeners = new Map();
    this.mode = 'idle'; this.paused = false; this.active = false;
    this.movement = null; this.traits = null;
    this.time = 0; this.tl = null; this.segIndex = -1; this.momentId = null;
    this.clock = 'auto'; this.pending = 0; this.last = 0; this.cut = true;
    this.st = { phase: 'hidden', pos: V3(0, 0, 0), yaw: 0, t: 0 };
    this.ctx = { now: 0 };
    this.anchor = V3(0, 0, 0); this.rot = 0; this.shift = V3(0, 0, 0); this.follow = false;
    this.cam = { eye: V3(0, 1.5, 4), tgt: V3(0, 1, 0), fov: 28, id: '' };
    this.mouth = {}; this.morphs = []; this.sent = new Float32Array(SHAPES.length).fill(-1);
    this.audio = null; this.audioOn = false; this.speechCam = 'close';
    this.frameMs = 0;                               // smoothed cost of one motion frame (ms), for the lab's read-out
    view.motion = this;
    this.ready = this.#load(clipsUrl);
  }

  // ------------------------------------------------------------------------------------------------ events
  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }
  #emit(event, data) { for (const cb of this.listeners.get(event) || []) { try { cb(data); } catch (e) { console.error(e); } } }
  #state(extra = {}) { this.#emit('state', { mode: this.mode, paused: this.paused, ...extra }); }

  // ------------------------------------------------------------------------------------------------ loading
  async #load(clipsUrl) {
    const [clips, vis] = await Promise.all([
      ClipSet.load(clipsUrl),
      fetch(this.speechRoot + (this.motion?.speechSample?.visemes || SPEECH_SAMPLE.visemes)).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    this.clips = clips;
    this.visemes = vis;
    this.track = vis ? lipsync.trackFromCues(vis.cues, { duration: vis.duration }) : null;
    this.events = this.track ? lipsync.phraseEvents(this.track) : [];
    this.speechDur = vis?.duration || 6;
    this.#attach();
  }
  /** build the rig, the controller and the set once the view has a character */
  #attach() {
    if (this.actor || !this.clips) return !!this.actor;
    const base = [...this.view.active.entries()].find(([k]) => k.startsWith('base/'))?.[1];
    if (!base) return false;
    const rig = new Rig(rigDataFromPart(base, new Set(this.clips.bones)));
    this.clips.bind(rig);
    this.rig = rig;
    this.actor = new Actor(rig, this.clips, { id: 'me' });
    this.clap = new ClapContact('me');
    this.trophy = new Trophy();
    this.cloth = new Cloth(rig);
    this.binder = new PartBinder(rig);
    this.set = new MotionSet(this.clips, rig, { propsRoot: this.propsRoot, envMap: this.view.envTex });
    this.set.group.visible = false;
    this.view.scene.add(this.set.group);
    this.#bindParts();
    return true;
  }
  #bindParts() {
    const v = this.view, parts = [...v.active.values()];
    this.binder.bind(parts);
    const app = v.app, outfit = app?.clothing?.outfit?.id || '';
    const def = v.kit?.parts?.[`outfits/${outfit}`] || {};
    const t = this.traits || {};
    this.body = { long: t.long ?? !!def.long, cloak: t.cloak ?? !!def.cloak, jacket: t.jacket ?? /^(suit|tux|blazer)/.test(outfit), female: v.bodies?.get(app?.body)?.base === 'F', height: v.height || 1.75 };
    this.actor.setBody(this.body);
    this.cloth.bind(parts, outfit, this.body.cloak);
    // a covered mouth: the fabric stays where it is — expression goes to the eyes, the brows and the head
    const worn = [app?.clothing?.headwear?.id, ...(app?.accessories || []).map((x) => x.id)].filter(Boolean).join(' ');
    this.veiled = /niqab|ninja_mask|mask/.test(worn);
    // morph targets by name (missing ones are simply not driven)
    this.morphs = SHAPES.map(() => []);
    for (const p of parts) for (const { mesh } of p.meshes) {
      const d = mesh.morphTargetDictionary;
      if (!d) continue;
      SHAPES.forEach((name, s) => { if (d[name] != null) this.morphs[s].push(mesh.morphTargetInfluences, d[name]); });
    }
    this.sent.fill(-1);
    this.dirtyTl = true;
  }

  // ------------------------------------------------------------------------------------------------ hooks of AvatarView
  onAppearance() { if (this.#attach()) { this.#bindParts(); if (this.active) this.#rebuild(); } }
  overlayMorphs(w) { if (!this.active || !this.actor) return; const f = this.actor.face; for (let s = 0; s < SHAPES.length; s++) w[SHAPES[s]] = this.#shape(s, f[s]); }
  frame(now) {
    if (!this.active) return;
    let dt = 0;
    if (this.clock === 'manual') { dt = this.pending; this.pending = 0; if (dt <= 0 && !this.cut) return; }
    else { dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 0; this.last = now; if (this.paused) dt = 0; }
    const t0 = performance.now();
    this.#advance(dt);
    this.frameMs += (performance.now() - t0 - this.frameMs) * 0.05;
    this.view.dirty = true;
  }

  // ------------------------------------------------------------------------------------------------ public
  setAppearanceTraits(traits) { this.traits = traits ? { ...traits } : null; if (this.actor) { this.#bindParts(); if (this.active) this.#rebuild(); } }
  setMovement(movement) { this.movement = movement ? { ...movement } : null; this.dirtyTl = true; if (this.active && this.mode === 'sequence') this.#rebuild(); }
  /** 'manual' = time only moves through step(dt) (captures, tests); 'auto' = the display's clock */
  setClock(mode) { this.clock = mode === 'manual' ? 'manual' : 'auto'; this.last = 0; }
  step(dt) { this.pending += dt; }
  /** run `seconds` of the show at once, without drawing (tools: jump to an exact instant with the simulation warmed up) */
  advance(seconds, h = 1 / 60) { for (let left = seconds; left > 1e-6 && this.active; left -= h) this.#advance(Math.min(h, left)); this.view.dirty = true; }
  get duration() { return this.tl?.total || 0; }

  /** loop a short demonstration of ONE option on the viewer's own character, in the studio's own camera (body / close-up) */
  async preview(slot, optionId, opts = {}) {
    await this.#begin();
    const id = optionId || this.#resolved()[slot]?.id;
    this.previewOf = { slot, id, opts };
    this.sound = !!opts.audio;
    if (this.sound && slot === 'speech') await this.#audioLoad();
    this.#start('preview', this.#previewTimeline(slot, id, opts), 0);
    this.#state({ slot, option: id });
  }
  /** «جرّب شخصيتك في الحفل» — { from: a moment id, trophy: 'mini' (default) | 'grand', sound: false to keep it silent } */
  async playSequence({ from = 'enter', trophy = 'mini', sound = true, align = null } = {}) {
    await this.#begin();
    this.seqOpts = { trophy, sound, align };
    this.sound = !!sound;
    if (sound) this.#audioLoad();
    const tl = this.#sequenceTimeline(this.seqOpts);
    this.#start('sequence', tl, tl.momentAt[from] ?? 0);
    this.#state();
  }
  /** «تجربة الكلام» — the bundled sentence with the chosen delivery; camera 'close' (the lips) | 'mic' (the microphone shot) */
  async speak({ camera = 'close', sound = true, trophy = null } = {}) {
    await this.#begin();
    this.speechCam = camera;
    this.view.setView(camera === 'mic' ? 'body' : 'head', camera !== 'mic' && this.clock !== 'manual');
    this.sound = !!sound;
    if (sound) await this.#audioLoad();
    this.#start('speech', this.#speechTimeline({ trophy, loop: false }), 0);
    this.#state({ camera });
  }
  setCamera(id) {
    this.speechCam = id;
    if (this.mode === 'speech' || this.mode === 'preview') { this.view.setView(id === 'mic' ? 'body' : 'head', false); this.#camMode(this.#wantScripted()); this.cut = true; this.view.dirty = true; }
    this.#state({ camera: id });
  }
  seek(momentId) {
    if (this.mode !== 'sequence' || !this.tl) return;
    if (this.dirtyTl) this.tl = this.#sequenceTimeline(this.seqOpts);
    this.#jump(this.tl.momentAt[momentId] ?? 0);
  }
  pause() { if (this.mode === 'idle' || this.paused) return; this.paused = true; this.audio?.ctx.suspend?.(); this.#state(); }
  resume() { if (this.mode === 'idle' || !this.paused) return; this.paused = false; this.last = 0; this.audio?.ctx.resume?.(); this.#state(); }
  /** back to the still studio pose */
  stop() {
    const was = this.mode;
    this.#audioStop();
    if (this.active) this.#release();
    this.mode = 'idle'; this.paused = false; this.tl = null;
    if (was !== 'idle') this.#state();
  }
  dispose() { this.stop(); this.set?.dispose(); if (this.view.motion === this) this.view.motion = null; }

  // ------------------------------------------------------------------------------------------------ start / stop
  async #begin() {
    await this.ready;
    if (!this.#attach()) throw new Error('no character yet');
    await this.set.cupReady;
  }
  #start(mode, tl, time) {
    this.#audioStop();
    if (!this.active) this.#take();
    this.mode = mode; this.paused = false; this.tl = tl; this.dirtyTl = false;
    this.#dress();
    this.#camMode(this.#wantScripted());
    this.#jump(time);
  }
  #jump(time) {
    this.#audioStop();
    this.time = time; this.cut = true; this.segIndex = -1; this.last = 0;
    if (this.clock === 'auto') this.#advance(0);
    this.view.dirty = true;
  }
  #rebuild() {
    if (this.mode === 'sequence') { const m = this.momentId; this.tl = this.#sequenceTimeline(this.seqOpts); this.dirtyTl = false; this.#dress(); this.#jump(this.tl.momentAt[m] ?? 0); }
    else if (this.mode === 'preview' && this.previewOf) { this.tl = this.#previewTimeline(this.previewOf.slot, this.previewOf.id, this.previewOf.opts); this.dirtyTl = false; this.#dress(); this.#jump(0); }
  }
  /** only the pieces of the set this timeline needs; the microphone at the height of this person's chin */
  #dress() { this.set.show(this.tl?.show || {}); this.set.setSpeaker(this.body?.height || 1.75); }
  /** the sequence has its own cameras; so has «من مسافة المايك» (the ceremony's microphone shot); everything else is the studio's orbit camera */
  #wantScripted() { return this.mode === 'sequence' || (!!this.tl?.micShot && this.speechCam === 'mic' && this.mode === 'speech'); }
  /** take the character over from the still studio view */
  #take() {
    const v = this.view;
    this.active = true;
    this.saved = { noBlink: v.noBlink, lim: [v.controls.minDistance, v.controls.maxDistance, v.controls.minPolarAngle, v.controls.maxPolarAngle], scale: v.rig.scale.x };
    v.noBlink = true;
    // the hall's own darkness behind the set (the studio's light page comes back with the still pose); `backdrop = false` keeps the page
    this.saved.bg = v.scene.background; this.saved.fog = v.scene.fog;
    if (this.backdrop !== false) { v.scene.background = this._bg || (this._bg = new THREE.Color(HALL.bg)); v.scene.fog = this._fog || (this._fog = new THREE.Fog(HALL.bg, 12, 30)); }
    this.set.group.visible = true;
    this.actor.reset(); this.clap.reset(); this.trophy.reset();
    this.shift.set(0, 0, 0);
  }
  #release() {
    const v = this.view;
    this.active = false;
    this.#camMode(false);
    this.set.group.visible = false; this.set.setCup(null);
    v.scene.background = this.saved.bg ?? null; v.scene.fog = this.saved.fog ?? null;
    v.noBlink = this.saved.noBlink;
    v.rig.position.set(0, 0, 0); v.rig.rotation.set(0, 0, 0);
    v.shadow?.position.set(0, 0.002, 0);
    this.rig.toRest(); this.binder.write(); this.cloth.rest();
    for (const list of this.morphs) for (let k = 0; k < list.length; k += 2) list[k][list[k + 1]] = 0;
    v.resetPose();
    v.setView(v.view, false);
  }
  /** scripted cameras (the sequence) own the view; previews and the speech test keep the studio's orbit camera */
  #camMode(scripted) {
    const c = this.view.controls;
    if (scripted === !!this.scripted) return;
    this.scripted = scripted;
    const cam = this.view.camera;
    if (scripted) {
      this.savedCam = { pos: cam.position.clone(), tgt: c.target.clone(), fov: cam.fov };
      c.enabled = false; c.minDistance = 0; c.maxDistance = Infinity; c.minPolarAngle = 0; c.maxPolarAngle = PI; this.cam.id = '';
    } else if (this.saved) {
      // the studio's orbit camera goes back to where the viewer had it
      if (this.savedCam) { cam.position.copy(this.savedCam.pos); c.target.copy(this.savedCam.tgt); cam.fov = this.savedCam.fov; cam.updateProjectionMatrix(); }
      c.enabled = true; [c.minDistance, c.maxDistance, c.minPolarAngle, c.maxPolarAngle] = this.saved.lim;
      this.view.setView(this.view.view, false);
    }
  }

  // ------------------------------------------------------------------------------------------------ what the person does
  #resolved() {
    const b = this.body || {};
    return resolveMovement(this.movement, { long: !!b.long, cloak: !!b.cloak, jacket: !!b.jacket, neighbour: true }, { fill: true });
  }
  /** the profile as the controller's style and the performance clips of this seat (a neighbour on the right, the aisle on the left) */
  #plan(over = null) {
    const r = this.#resolved(), b = this.body, clips = this.clips;
    const opt = (slot) => (over && over.slot === slot && catalogOption(slot, over.id)) || r[slot].option;
    const walk = opt('walk'), sit = opt('sit'), listen = opt('listen'), cs = opt('clapSeated'), cst = opt('clapStanding'), speech = opt('speech');
    const style = {
      walk: { clip: walk.clip, robe: walk.robe, start: walk.start, stop: walk.stop, tempo: walk.tempo, settle: walk.settle },
      posture: sit.clip, idleSpeed: sit.idleSpeed, listen: { attention: listen.attention, glance: listen.glance, nb: listen.nb, nod: listen.nod, nbScale: listen.nbScale ?? 1 },
      clapSeated: { clip: cs.clip, speed: cs.speed, warm: cs.warm }, clapStanding: { clip: cst.clip, speed: cst.speed, warm: cst.warm }, speech,
    };
    const NB = 'r', HAND = 'l', AISLE = 'l';
    const side = (base, s) => (clips.has(base) ? base : clips.has(`${base}_${s}`) ? `${base}_${s}` : clips.has(`${base}_l`) ? `${base}_l` : '');
    const hear = opt('hearName');
    const seated = side(`seat43_${hear.seated}`, NB) || 'seat43_stunned';
    const from = (hear.ends ? hear.ends === 'fwd' : SEATED_FWD.has(hear.seated)) ? 'fwd' : 'up';      // the pose the seated reaction ends in
    const riseOpt = opt('rise');
    const fits = (id, strict) => { const R = RISES[id]; return !!R && R.long === !!b.long && (R.arm || 0) <= 1 && (!R.from || R.from === from) && (!strict || (R.from || 'up') === from); };
    const riseId = riseOpt.rises.find((id) => fits(id, true)) || riseOpt.rises.find((id) => fits(id, false)) || (b.long ? 'gather' : 'thighs');
    const R = RISES[riseId];
    const riseClip = (n) => (n ? side(n, HAND) : '');
    const rise = clips.pick(riseClip(R.clip) || R.clip, riseClip(R.fb), b.long ? 'rise43_gather' : 'rise43_thighs');
    const plain = b.long ? 'rise43_gather' : 'rise43_thighs';          // sitting down / the ovation: an unhurried rise, played both ways
    const gr = opt('greet');
    const greet = side(`greet43_${gr.greet}`, gr.greet === 'button' ? AISLE : HAND) || 'greet43_nod';
    const ack = opt('trophy').ack;
    const len = (n) => clips.get(n)?.length || 0;
    const walkClip = b.long ? clips.pick(walk.robe, 'walk_robe', 'walk') : clips.pick(walk.clip, 'walk');
    const wc = clips.get(walkClip);
    return { r, style, seated, rise, plain, greet, ack, pose: opt('pose'), speech, len, aisle: AISLE, hand: HAND, nb: NB, hearId: hear.seated,
      speed: (wc.meta.strideLength || 1.24) * this.actor.S / wc.length, tempo: walk.tempo || 1, settle: walk.settle ?? 0.5 };
  }

  // ------------------------------------------------------------------------------------------------ timelines
  /** a walk along straight legs: [{ a, b, gait, speed, face }] → a segment */
  #walkSeg(m, legs, { stop = false, endTurn = 0, cam, settle = 0.5 } = {}) {
    let t = 0, d = 0;
    const S = this.actor.S, clips = this.clips, wk = this.#walkClip();
    for (const L of legs) {
      L.len = Math.hypot(L.b.x - L.a.x, L.b.z - L.a.z); L.t0 = t; L.d0 = d; L.yaw = Math.atan2(L.b.x - L.a.x, L.b.z - L.a.z);
      L.dur = L.len / L.speed; t += L.dur; d += L.len;
      // gait cycles this leg takes; on stairs and in the row the step length is given, on the flat it can give a little
      L.fixed = !!L.gait && L.gait !== 'walk';
      const stride = (L.gait === 'up' ? clips.get('stairs_up')?.meta.strideLength || 0.9 : L.fixed ? clips.get('sidestep_row_l')?.meta.strideLength || 0.84 : wk.meta.strideLength || 1.24) * S;
      L.cycles = L.len / stride;
    }
    for (let i = legs.length - 1, w = 0, f = 0; i >= 0; i--) { legs[i].afterW = w; legs[i].afterF = f; if (legs[i].fixed) f += legs[i].cycles; else w += legs[i].cycles; }
    // before a flight of steps the walk is timed for the steps, not for the stop: the stairs clip puts a foot down 0.30 m ahead of the
    // root at phase 0 / 0.5, and the first tread's middle is STAIR_LEAD beyond where the climb begins — so the feet meet the treads
    const up = legs.findIndex((L) => L.gait === 'up');
    for (let i = up - 1, w = 0; i >= 0; i--) { const L = legs[i]; if (L.fixed) break; L.toStairs = w; w += L.cycles; }
    const stairPhase = up >= 0 ? ((-(STAIR_LEAD - 0.30) / ((clips.get('stairs_up')?.meta.strideLength || 0.9) * S)) % 0.5 + 0.5) % 0.5 : 0;
    // the last metre before a stop is taken a little slower (the stop clip then plants the leading foot)
    const last = legs[legs.length - 1];
    let dd = 0;
    if (stop) { dd = Math.min(last.len * 0.6, 0.9 * settle); const full = (last.len - dd) / last.speed, dec = dd / (0.75 * last.speed); t += full + dec - last.dur; last.dur = full + dec; last.tDec = full; last.dDec = dec; }
    const total = d;
    return { m, dur: t, cam, endYaw: last.yaw, fn: (tl, st) => {
      let L = legs[0];
      for (const x of legs) if (tl >= x.t0) L = x;
      let s = (tl - L.t0) * L.speed;
      if (L.tDec != null && tl - L.t0 > L.tDec) { const u = clamp((tl - L.t0 - L.tDec) / L.dDec, 0, 1); s = (L.len - dd) + dd * (u - 0.25 * u * u) / 0.75; }
      const u = clamp(s / Math.max(L.len, 1e-6), 0, 1);
      st.phase = 'walk'; st.pos.lerpVectors(L.a, L.b, u); st.yaw = L.yaw; st.gait = L.gait || 'walk'; st.face = L.face ?? null;
      st.left = stop ? total - (L.d0 + u * L.len) : -1; st.endTurn = endTurn; st.walkDist = L.d0 + u * L.len;
      const rem = (1 - u) * L.cycles;
      if (L.toStairs != null) { st.left = 9; st.leftWalk = L.toStairs + rem; st.leftFixed = 0; st.wantPhase = stairPhase; }
      else if (stop) { st.leftWalk = L.afterW + (L.fixed ? 0 : rem); st.leftFixed = L.afterF + (L.fixed ? rem : 0); st.wantPhase = null; }
      else { st.leftWalk = null; st.wantPhase = null; }
    } };
  }
  #walkClip() { const b = this.body, w = this.actor.style.walk; return this.clips.get(b.long ? this.clips.pick(w.robe, 'walk_robe', 'walk') : this.clips.pick(w.clip, 'walk')); }
  #finish(segs, extra = {}) {
    let t = 0; const momentAt = {};
    for (const s of segs) { s.t0 = t; t += s.dur; if (s.m && momentAt[s.m] == null) momentAt[s.m] = s.t0; }
    return { segs, total: t, momentAt, applause: [], nbApplause: [], loop: false, ...extra };
  }

  /** when each moment of this person's sequence begins (seconds) — two people can then be lined up (see `align`) */
  momentTimes(opts = {}) { return { ...this.#sequenceTimeline({ ...this.seqOpts, ...opts, align: null }).momentAt }; }

  #sequenceTimeline({ trophy = 'mini', align = null } = {}) {
    const P = this.#plan(), V = VENUE, S = this.actor.S, clips = this.clips;
    this.actor.setStyle(P.style);
    const CLEAR = this.actor.CLEAR * S;
    const seat = V.seat.pos, sy = V.seat.yaw;
    const front = V3(seat.x + Math.sin(sy) * CLEAR, 0, seat.z + Math.cos(sy) * CLEAR);
    const aisle = V3(0, 0, front.z), door = V3(0, 0, V.door.z - 0.25), mid = V3(0, 0, 7.4);
    const rowSpeed = 0.78 * P.tempo, stairSpeed = 0.86 * P.tempo;
    const segs = [];
    const state = (m, phase, pos, yaw, dur, more = null, cam = null) => { const s = { m, dur, cam, fn: (tl, st, ctx) => { st.phase = phase; st.pos.copy(pos); st.yaw = yaw; st.t = tl; if (more) more(tl, st, ctx); } }; segs.push(s); return s; };
    const tl = { applause: [], nbApplause: [] };
    // `align`: { applaud, hear, speak, pose } earliest start of those moments — the idle before them is held longer
    const pad = (m) => { const want = align?.[m], now = segs.reduce((a, x) => a + x.dur, 0); if (want > now && segs.length) segs[segs.length - 1].dur += want - now; };
    // ---- enter → down the aisle → into the row
    segs.push(this.#walkSeg('enter', [{ a: door, b: mid, speed: P.speed }], { cam: 'entrance' }));
    segs.push(this.#walkSeg('toSeat', [{ a: mid, b: aisle, speed: P.speed }, { a: aisle, b: front, speed: rowSpeed, gait: 'row_r', face: sy }], { cam: 'entrance' }));
    // ---- sit down (an unhurried rise played backwards: the shoes stay planted), then listen
    const sitPerf = { clips: { rise: P.plain } };
    const sitDur = P.len(P.plain) / 1.3 + 0.15;
    state('sit', 'sitDown', seat, sy, sitDur, (t, st) => { st.perf = sitPerf; }, 'seat');
    state('sit', 'sit', seat, sy, 3.6, (t, st, ctx) => { if (t > 1.5 && t < 1.56) ctx.glance = -0.5; }, 'seat');
    // ---- applause: seated, then the room stands
    pad('applaud');
    let t0 = segs.reduce((a, s) => a + s.dur, 0);
    state('applaud', 'sit', seat, sy, 3.6, null, 'seat');
    state('applaud', 'standUp', seat, sy, P.len(P.plain), (t, st) => { st.perf = sitPerf; }, 'seat');
    state('applaud', 'stand', seat, sy, 3.2, (t, st, ctx) => { ctx.clear = this.actor.CLEAR; }, 'seat');
    let t1 = segs.reduce((a, s) => a + s.dur, 0);
    tl.applause.push([t0 + 0.2, t1 - 0.4]); tl.nbApplause.push([t0, t1 + 0.6]);
    state('applaud', 'sitDown', seat, sy, sitDur, (t, st) => { st.perf = sitPerf; }, 'seat');
    state('applaud', 'sit', seat, sy, 1.3, null, 'seat');
    // ---- the name: the seated reaction, the rise, the greeting (once clear of the seat)
    const perf = { clips: { seated: P.seated, rise: P.rise, greet: P.greet } };
    pad('hear');
    tl.hearAt = segs.reduce((a, s) => a + s.dur, 0); tl.riseAt = P.len(P.seated); tl.hearEnd = tl.hearAt + P.len(P.seated) + P.len(P.rise) + P.len(P.greet);
    state('hear', 'hear', seat, sy, P.len(P.seated), (t, st) => { st.perf = perf; }, 'name');
    state('stand', 'standUp', seat, sy, P.len(P.rise), (t, st) => { st.perf = perf; }, 'seat');
    state('stand', 'react', seat, sy, P.len(P.greet), (t, st) => { st.perf = perf; st.aisle = P.aisle; st.t = t; }, 'seat');
    // ---- to the stage: the turn to the aisle, out of the row, down the aisle, the steps, to the stand
    const gl = P.len(P.greet);
    state('toMic', 'react', seat, sy, 0.6, (t, st) => { st.perf = perf; st.aisle = P.aisle; st.t = gl + t; }, 'walkup');
    const kind = trophy === 'grand' ? 'grand' : 'mini';
    const pick = kind === 'grand' ? { pos: V3(V.plinth.x - 0.28, V.deckY, V.plinth.z - 0.40), yaw: 0 } : V.standPick;
    // up the steps to the side of the microphone stand, then across the deck (the show's own stage entrance)
    // (the root climbs on a ramp through the middles of the treads: it starts half a tread before the first riser and ends half a tread onto the deck)
    const s0 = V3(0.6, 0, V.stepsBaseZ + V.stepRun / 2), s1 = V3(0.75, V.deckY, V.deckFrontZ - V.stepRun / 2), way = kind === 'grand' ? V3(0.55, V.deckY, 0.5) : V3(0.75, V.deckY, 1.32);
    const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
    const lastYaw = Math.atan2(pick.pos.x - way.x, pick.pos.z - way.z);
    const endTurn = wrap(pick.yaw - lastYaw);
    tl.nbApplause.push([tl.hearAt + 1.2, 0]);
    segs.push(this.#walkSeg('toMic', [{ a: front, b: aisle, speed: rowSpeed, gait: 'row_l', face: sy }, { a: aisle, b: s0, speed: P.speed }, { a: s0, b: s1, speed: stairSpeed, gait: 'up' }, { a: s1, b: way, speed: P.speed }, { a: way, b: pick.pos, speed: P.speed }],
      { stop: true, endTurn, cam: 'walkup', settle: P.settle }));
    const turnDur = Math.abs(endTurn) > 1.05 ? 1.2 : 0.6;
    state('toMic', 'stand', pick.pos, pick.yaw, turnDur + 0.15, (t, st) => { st.turning = true; st.fromYaw = lastYaw; st.turnDur = turnDur; }, 'walkup');
    t1 = segs.reduce((a, s) => a + s.dur, 0);
    tl.nbApplause[tl.nbApplause.length - 1][1] = t1 + 1.5;
    // ---- the trophy: taken from the stand (miniature) or lifted off the plinth (full-size cup), then shown at the microphone
    tl.cup = { kind, at: t1, stand: kind === 'grand' ? V3(V.plinth.x, V.deckY + V.plinthTop, V.plinth.z) : V3(V.stand.x, V.deckY + V.standTop, V.stand.z) };
    const reach = kind === 'grand' ? GRAND_REACH + GRAND_LIFT : MINI_REACH + MINI_LIFT;
    state('trophy', 'stand', pick.pos, pick.yaw, reach + 0.25, null, 'trophy');
    const mic = V.mic;
    const toMicTurn = Math.atan2(Math.sin(0 - pick.yaw), Math.cos(0 - pick.yaw));
    const step = Math.abs(toMicTurn) > 1.05 ? 1.2 : Math.abs(toMicTurn) > 0.5 ? 0.6 : 0.45;
    const from = pick.pos.clone();
    if (from.distanceTo(mic) > 0.45) {
      // too far for one step (the full-size cup's plinth): a short walk with the cup, then the turn to the house
      const legYaw = Math.atan2(mic.x - from.x, mic.z - from.z), et = wrap(0 - legYaw), td = Math.abs(et) > 1.05 ? 1.2 : 0.6;
      segs.push(this.#walkSeg('trophy', [{ a: from, b: mic, speed: P.speed * 0.85 }], { stop: true, endTurn: et, cam: 'mic', settle: P.settle }));
      state('trophy', 'stand', mic, 0, td + 0.1, (t, st) => { st.turning = true; st.fromYaw = legYaw; st.turnDur = td; }, 'mic');
    } else state('trophy', 'stand', mic, 0, step + 0.1, (t, st) => { st.pos.lerpVectors(from, mic, ease(t / step)); st.at = 'turn'; st.turning = true; st.fromYaw = pick.yaw; st.turnDur = step; }, 'mic');
    tl.ack = { id: P.ack, at: segs.reduce((a, s) => a + s.dur, 0) + 0.3, dur: P.len(`cup_ack_${P.ack}_${kind === 'grand' ? 'g' : 'm'}`) || 4 };
    state('trophy', 'mic', mic, 0, tl.ack.dur + 0.5, null, 'mic');
    // ---- the speech, then the official photo
    pad('speak');
    tl.speech = { at: segs.reduce((a, s) => a + s.dur, 0) + 0.5, dur: this.speechDur };
    state('speak', 'mic', mic, 0, this.speechDur + 1.2, null, 'speech');
    pad('pose');
    tl.poseAt = segs.reduce((a, s) => a + s.dur, 0);
    state('pose', 'mic', mic, 0, 4.2, null, 'photo');
    return this.#finish(segs, { ...tl, plan: P, anchor: V3(0, 0, 0), rot: 0, follow: false, doors: true, show: { plinth: kind === 'grand', stand: kind !== 'grand' } });
  }

  /** a short loop that shows one option — on the same set, with the character brought to the studio's own spot */
  #previewTimeline(slot, id, opts = {}) {
    const P = this.#plan(id ? { slot, id } : null), V = VENUE, S = this.actor.S;
    this.actor.setStyle(P.style);
    const CLEAR = this.actor.CLEAR * S;
    const seat = V.seat.pos, sy = V.seat.yaw, mic = V.mic;
    const front = V3(seat.x + Math.sin(sy) * CLEAR, 0, seat.z + Math.cos(sy) * CLEAR);
    const segs = [], tl = { applause: [], nbApplause: [] };
    const state = (phase, pos, yaw, dur, more = null) => { const s = { m: null, dur, fn: (t, st, ctx) => { st.phase = phase; st.pos.copy(pos); st.yaw = yaw; st.t = t; if (more) more(t, st, ctx); } }; segs.push(s); return s; };
    const at = () => segs.reduce((a, s) => a + s.dur, 0);
    const plainPerf = { clips: { rise: P.plain } };
    const perf = { clips: { seated: P.seated, rise: P.rise, greet: P.greet } };
    let anchor = seat, rot = PI - sy + PI, follow = true, cupKind = '';
    rot = -sy;                                   // the character faces the studio camera (+Z)
    const kind = opts.trophy === 'grand' ? 'grand' : 'mini';
    switch (slot) {
      case 'walk': {
        // in through the doors and up the aisle: the studio camera stands in the aisle ahead, nothing of the stage is in its way
        const stopAt = V3(0, 0, 7.2), a = V3(0, 0, stopAt.z + 3.5);
        tl.doorsOpen = true;
        segs.push(this.#walkSeg(null, [{ a, b: stopAt, speed: P.speed }], { stop: true, settle: P.settle }));
        state('stand', stopAt, PI, 1.7);
        anchor = stopAt; rot = -PI; follow = false; break;
      }
      case 'sit':
        state('stand', seat, sy, 0.5, (t, st, ctx) => { ctx.clear = this.actor.CLEAR; });
        state('sitDown', seat, sy, P.len(P.plain) / 1.3 + 0.1, (t, st) => { st.perf = plainPerf; });
        state('sit', seat, sy, 6.5);
        break;
      case 'listen': {
        const nbLook = V3(0, 0, 0);
        state('sit', seat, sy, 3.0, (t, st, ctx) => { if (t > 1.4 && t < 1.46) ctx.glance = -0.5; });
        tl.nbWinAt = at();
        state('neighbor', seat, sy, 4.6, (t, st) => { st.side = -1; st.delay = 0.25; st.style = P.style.listen.nb === 'turn' ? '' : P.style.listen.nb; st.lookAt = nbLook.copy(this.set.people[0].actor.headWorld); nbLook.x += Math.sin(sy) * 0.38; nbLook.z += Math.cos(sy) * 0.38; st.riseAt = 99; });
        state('sit', seat, sy, 1.6);
        break;
      }
      case 'clapSeated':
        state('sit', seat, sy, 6.4); tl.applause.push([0.7, 5.2]); tl.nbApplause.push([0.4, 5.6]); break;
      case 'clapStanding':
        state('stand', seat, sy, 6.4, (t, st, ctx) => { ctx.clear = this.actor.CLEAR; }); tl.applause.push([0.7, 5.2]); tl.nbApplause.push([0.4, 5.6]); anchor = front; break;
      case 'hearName':
        state('sit', seat, sy, 0.8);
        tl.hearAt = at(); tl.riseAt = 99; tl.hearEnd = tl.hearAt + P.len(P.seated) + 0.5;
        state('hear', seat, sy, P.len(P.seated) + 0.5, (t, st) => { st.perf = perf; });
        break;
      case 'rise':
        state('sit', seat, sy, 0.9);
        state('standUp', seat, sy, P.len(P.rise), (t, st) => { st.perf = perf; });
        state('stand', seat, sy, 1.3, (t, st, ctx) => { ctx.clear = this.actor.CLEAR; });
        anchor = V3(seat.x, 0, (seat.z + front.z) / 2); break;
      case 'greet':
        state('stand', seat, sy, 0.6, (t, st, ctx) => { ctx.clear = this.actor.CLEAR; });
        state('react', seat, sy, P.len(P.greet) + 0.5, (t, st) => { st.perf = perf; st.small = true; });
        anchor = front; break;
      case 'trophy':
        cupKind = kind;
        state('mic', mic, 0, 0.7);
        tl.ack = { id: P.ack, at: at(), dur: P.len(`cup_ack_${P.ack}_${kind === 'grand' ? 'g' : 'm'}`) || 4 };
        state('mic', mic, 0, tl.ack.dur + 0.8);
        anchor = mic; rot = 0; break;
      case 'pose':
        cupKind = kind;
        state('mic', mic, 0, 0.7); tl.poseAt = at(); state('mic', mic, 0, 3.6); tl.poseEnd = at(); state('mic', mic, 0, 0.7);
        anchor = mic; rot = 0; break;
      case 'speech':
      default:
        return this.#speechTimeline({ trophy: opts.trophy || null, loop: true, plan: P });
    }
    if (cupKind) tl.cup = { kind: cupKind, at: -99, stand: null };
    // the stretch that shows the option best (the thumbnails are cut from it)
    const seg = (i) => (segs[i] ? [segs.slice(0, i).reduce((a, x) => a + x.dur, 0), segs.slice(0, i + 1).reduce((a, x) => a + x.dur, 0)] : [0, 1]);
    const wl = this.clips.get(this.body.long ? this.clips.pick(P.style.walk.robe, 'walk_robe') : this.clips.pick(P.style.walk.clip, 'walk')).length;
    const claps = (n) => { const c = this.clips.get(this.clips.pick(n, 'clap43_a')); return 2 * c.length / (c.meta.claps || 8); };
    const window = { walk: [0.9, 0.9 + wl], sit: [seg(2)[0] + 1.2, seg(2)[0] + 3.6], listen: [(tl.nbWinAt || 0) - 0.2, (tl.nbWinAt || 0) + 2.2], clapSeated: [2.6, 2.6 + claps(P.style.clapSeated.clip)], clapStanding: [2.6, 2.6 + claps(P.style.clapStanding.clip)],
      hearName: seg(1), rise: [seg(1)[0] - 0.1, seg(1)[1] + 0.3], greet: seg(1), trophy: tl.ack ? [tl.ack.at, tl.ack.at + tl.ack.dur] : null, pose: tl.poseAt != null ? [tl.poseAt - 0.3, tl.poseAt + 1.5] : null }[slot];
    // only what this option needs is on the set: the row for what happens at the seat, the doors for the walk, the stage for the cup
    const atSeat = { stage: false, mic: false, stand: false, plinth: false }, onStage = { hall: false, seats: false, people: false, mic: false, stand: false, plinth: false };
    const show = slot === 'walk' ? { stage: false, seats: false, people: false, mic: false, stand: false, plinth: false } : slot === 'trophy' ? { ...onStage, stand: kind === 'mini', plinth: kind === 'grand' } : slot === 'pose' ? onStage : atSeat;
    return this.#finish(segs, { ...tl, plan: P, anchor: anchor.clone(), rot, follow, loop: true, doors: false, show, window, lock: !!opts.lock });
  }

  #speechTimeline({ trophy = null, loop = false, plan = null } = {}) {
    const P = plan || this.#plan(), mic = VENUE.mic;
    this.actor.setStyle(P.style);
    const segs = [{ m: null, cam: 'mic', dur: 0.45 + this.speechDur + 1.0, fn: (t, st) => { st.phase = 'mic'; st.pos.copy(mic); st.yaw = 0; st.t = t + 5; } }];
    const tl = { speech: { at: 0.45, dur: this.speechDur } };
    if (trophy) tl.cup = { kind: trophy === 'grand' ? 'grand' : 'mini', at: -99, stand: null };
    return this.#finish(segs, { ...tl, plan: P, anchor: mic.clone(), rot: 0, follow: true, loop, doors: false, micShot: true, window: [0.5, 2.9],
      show: { hall: false, seats: false, people: false, stand: false, plinth: false } });
  }

  // ------------------------------------------------------------------------------------------------ one frame
  #advance(dt) {
    const tl = this.tl, a = this.actor;
    if (!tl || !a) return;
    // ---- the clock: the frame's, or the recording's while the speech sound plays
    const sp = tl.speech;
    if (sp && this.sound && this.audio && !this.audioOn && dt > 0 && this.time >= sp.at && this.time < sp.at + 0.3) this.#audioStart(this.time - sp.at);
    if (this.audioOn && sp) this.time = sp.at + this.audio.ctx.currentTime - this.audioT0;
    else this.time += dt;
    if (this.time >= tl.total) {
      if (tl.loop) { this.time = this.time % tl.total; this.cut = true; this.#audioStop(); }
      else { this.time = tl.total; this.#end(); return; }
    }
    let i = this.segIndex;
    if (i < 0 || this.time < tl.segs[i].t0 || this.time >= tl.segs[i].t0 + tl.segs[i].dur) { i = tl.segs.findIndex((s) => this.time < s.t0 + s.dur); if (i < 0) i = tl.segs.length - 1; this.segIndex = i; }
    const seg = tl.segs[i], t = this.time, st = this.st, ctx = this.ctx, P = tl.plan;
    if (seg.m && seg.m !== this.momentId) { this.momentId = seg.m; this.#emit('moment', { id: seg.m, index: MOMENTS.findIndex((m) => m.id === seg.m) }); }
    // ---- the record of this instant
    st.gait = 'walk'; st.face = null; st.left = -1; st.leftWalk = null; st.leftFixed = 0; st.wantPhase = null; st.endTurn = 0; st.walkDist = 0; st.perf = null; st.turning = false; st.fromYaw = null; st.at = ''; st.small = false; st.lookAt = null; st.side = 0; st.style = ''; st.delay = 0;
    ctx.now = t + 100; ctx.snap = this.cut; ctx.ground = ground; ctx.clear = null; ctx.glance = 0; ctx.lookAt = null; ctx.lookW = 1; ctx.cup = null; ctx.talking = false; ctx.mouth = null;
    ctx.gesture = ''; ctx.browAccent = 0; ctx.nodPitch = 0; ctx.headYaw = 0; ctx.headRoll = 0; ctx.blinkRate = 0; ctx.pose = null; ctx.warm = 0; ctx.thanks = false; ctx.nbSide = -1;
    ctx.applause = inWindow(tl.applause, t);
    seg.fn(t - seg.t0, st, ctx);
    const seated = st.phase === 'sit' || st.phase === 'hear' || st.phase === 'neighbor' || st.phase === 'standUp' || st.phase === 'sitDown' || st.phase === 'react';
    const stagePt = this._stagePt || (this._stagePt = V3(VENUE.mic.x, VENUE.deckY + 1.6, VENUE.mic.z)), room = this._room || (this._room = V3(0, 1.3, 9));
    ctx.stage = stagePt;
    if (seated) ctx.lookAt = stagePt;                         // the presenter at the microphone
    else if (st.phase === 'mic' || (st.phase === 'stand' && tl.cup)) { ctx.lookAt = room; ctx.lookW = 0.6; }
    // ---- the trophy
    let cup = null;
    if (tl.cup && t >= tl.cup.at) {
      const kind = tl.cup.kind, ct = t - tl.cup.at, grand = kind === 'grand';
      cup = this._cup || (this._cup = { kind: '', clip: '', t: 0, hold: '' });
      cup.kind = kind; cup.clip = ''; cup.t = 0; cup.hold = grand ? 'cup_grand_hold' : '';
      const reach = grand ? GRAND_REACH + GRAND_LIFT : MINI_REACH + MINI_LIFT;
      const ack = tl.ack && t >= tl.ack.at && t < tl.ack.at + tl.ack.dur ? tl.ack : null;
      if (tl.cup.stand && ct < reach) { cup.clip = grand ? 'cup_grand_lift' : 'cup_mini_pick'; cup.t = ct + (grand ? GRAND_CLIP_CONTACT - GRAND_REACH : MINI_CLIP_CONTACT - MINI_REACH); }
      else if (ack) { cup.clip = `cup_ack_${ack.id}_${grand ? 'g' : 'm'}`; cup.t = t - ack.at; }
      ctx.cup = cup;
    }
    // ---- the speech: the mouth follows the recording's own track; nods, brows and gestures follow its phrases
    // (while the sound plays, what is HEARD is `outputLatency` behind the audio clock: the mouth is sampled where the ear is)
    if (sp && t >= sp.at - 0.2 && t < sp.at + sp.dur + 0.4) this.#speechFrame(t - sp.at - (this.audioOn ? this.audio.ctx.outputLatency || 0 : 0), P.speech, ctx, cup);
    // ---- the official photo
    if (tl.poseAt != null && t >= tl.poseAt && (tl.poseEnd == null || t < tl.poseEnd + 0.6)) {
      const w = ease((t - tl.poseAt) / 0.7) * (tl.poseEnd != null ? 1 - ease((t - tl.poseEnd) / 0.5) : 1);
      const pz = this._pose || (this._pose = {});
      pz.w = w; pz.smile = P.pose.smile; pz.tilt = P.pose.tilt; pz.chin = P.pose.chin; pz.turn = P.pose.turn; pz.brow = P.pose.brow;
      ctx.pose = pz; ctx.lookAt = this.#cameraInVenue(_c); ctx.lookW = lerp(0.6, 1, w);
    }
    // ---- the character
    const tr = this.trophy;
    let cupLook = null;
    if (cup) {
      const co = this._co || (this._co = {});
      co.kind = cup.kind; co.t = t - tl.cup.at; co.stand = tl.cup.stand; co.standYaw = 0; co.dt = dt; co.snap = this.cut;
      co.ack = cup.clip.startsWith('cup_ack_') ? this._ack || (this._ack = { id: '', t: 0 }) : null;
      if (co.ack) { co.ack.id = tl.ack.id; co.ack.t = cup.t; }
      co.present = tl.poseAt != null && t >= tl.poseAt && (tl.poseEnd == null || t < tl.poseEnd) ? 1 : 0;
      co.atMic = st.phase === 'mic' ? 1 : 0; co.presenter = null;
      // the eyes: last frame's cup (it moves little in a frame)
      if (!this.cut && !ctx.pose) cupLook = tr.lookAt(a, co, _b);
      if (cupLook) { ctx.lookAt = cupLook; ctx.lookW = 1; }
    }
    a.apply(st, ctx, dt);
    const S = a.S;
    const co2 = this._clapO || (this._clapO = {});
    co2.clip = a.cur[0]; co2.style = a.clip[0]?.meta.clapStyle || null; co2.cup = !!cup; co2.cloak = a.cloak; co2.lane = seated || ctx.clear != null ? 0.265 / S : 0; co2.now = ctx.now; co2.dt = dt;
    this.clap.apply(a.rig, co2);
    if (cup) { tr.pose(a, this._co); this.set.setCup(tr.pos, tr.quat, tr.scale); }
    else if (tl.cup?.stand && tl.cup.kind === 'mini') this.set.setCup(tl.cup.stand, _q.identity(), clamp(S, 0.88, 1.12));
    else if (tl.cup?.stand) this.set.setCup(tl.cup.stand, _q.identity(), 1.3 / 0.55594);
    else this.set.setCup(null);
    this.cloth.update(a, dt, { snap: this.cut, micStand: VENUE.micStand });
    this.binder.write();
    this.#morphs();
    // ---- the neighbours, the doors
    const so = this._so || (this._so = {});
    so.now = ctx.now; so.dt = dt; so.snap = this.cut; so.stage = stagePt; so.warm = 0;
    so.applause = inWindow(tl.nbApplause, t);
    so.winner = null;
    if (tl.hearAt != null && t >= tl.hearAt && t < tl.hearEnd + 2.5) { const w = this._win || (this._win = {}); w.t = t - tl.hearAt; w.head = a.headWorld; w.riseAt = tl.riseAt; w.style = 'delight'; so.winner = w; }
    this.set.update(so);
    if (tl.doors) this.set.setDoors(smoothstep(-0.2, 0.9, t) * (1 - smoothstep(3.2, 4.6, t)));
    else this.set.setDoors(tl.doorsOpen ? 1 : 0);
    this.set.setPool(a.pos.x, ground(a.pos.x, a.pos.z), a.pos.z);
    // ---- where it all stands in the studio view, and the camera
    this.#place(dt, tl, seg);
    this.cut = false;
    const pr = this._prog || (this._prog = { t: 0, duration: 0, fraction: 0, moment: null });
    pr.t = t; pr.duration = tl.total; pr.fraction = tl.total ? t / tl.total : 0; pr.moment = this.momentId;
    this.#emit('progress', pr);
  }

  #end() {
    const mode = this.mode;
    this.stop();
    this.#emit('end', { mode });
  }

  #speechFrame(ts, opt, ctx, cup) {
    const veiled = this.veiled;
    ctx.talking = ts >= -0.05 && ts < this.speechDur + 0.2;
    const m = lipsync.sample(this.track, ts, opt, this.mouth);
    if (veiled) { m.jawOpen *= 0.25; m.mouthO = 0; m.mouthE = 0; m.mouthClose = 0; m.mouthFV = 0; }
    ctx.mouth = m;
    const head = (opt.head ?? 0.8) * (veiled ? 1.3 : 1), browK = (opt.brow ?? 0.6) * (veiled ? 1.6 : 1);
    ctx.blinkRate = opt.blink || 1;
    // nods on (some) phrase starts and brows on the stressed syllables — never on every word
    let nod = 0, brow = 0, gestT = -1, gestK = -1;
    if (this._rollsFor !== opt.id) { this._rollsFor = opt.id; this._rolls = this.events.map((e) => (hashStr(`${e.t.toFixed(2)}|${opt.id || ''}`) & 1023) / 1023); }
    for (let i = 0; i < this.events.length; i++) {
      const e = this.events[i], d = ts - e.t, roll = this._rolls[i];
      if (e.type === 'phrase') {
        if (roll < (opt.nod ?? 0.4) + (e.phrase === 0 ? 0.25 : 0) && d > -0.08 && d < 0.55) nod += 0.085 * e.strength * Math.sin(PI * clamp((d + 0.08) / 0.63, 0, 1)) ** 2;
        if (d >= 0 && opt.gesture && (gestT < 0 || e.t - gestT >= opt.gesture[0] * 0.6)) { gestT = e.t; gestK++; }
      } else if (d > -0.12 && d < 0.5) {
        brow = Math.max(brow, browK * 0.55 * e.strength * Math.sin(PI * clamp((d + 0.12) / 0.62, 0, 1)));
        if (roll < (opt.nod ?? 0.4) * 0.7) nod += 0.04 * Math.sin(PI * clamp((d + 0.12) / 0.62, 0, 1)) ** 2;
      }
    }
    ctx.nodPitch = -nod * head; ctx.browAccent = Math.min(1, brow);
    ctx.headYaw = head * (0.035 * Math.sin(ts * 1.3 + 0.6) + 0.085 * Math.sin(ts * 0.42 + 1.1)) * (ctx.talking ? 1 : 0.4);
    ctx.headRoll = head * 0.028 * Math.sin(ts * 0.9 + 2.0);
    // hands: with the miniature only the free (left) hand talks; with the full-size cup both hands stay on it
    if (gestT >= 0 && ctx.talking && !(cup && cup.kind === 'grand')) {
      let list = opt.gestures || [];
      if (cup) list = list.includes('mic_talk_b') ? ['mic_talk_b'] : [];
      const name = list.length ? this.clips.pick(list[gestK % list.length], 'mic_talk_a') : '';
      const c = name && this.clips.get(name);
      if (c) {
        const rate = Math.max(1, c.length / Math.max(2.2, this.speechDur - gestT + 0.4));       // the hand is back by the last word
        if ((ts - gestT) * rate < c.length - 0.45) { ctx.gesture = name; ctx.gestureRate = rate; ctx.gestureT = (ts - gestT) * rate; }
      }
    }
  }

  /** the studio camera's position in venue coordinates (for the eyes in the photo) */
  #cameraInVenue(out) {
    out.copy(this.view.camera.position).sub(this.shift);
    out.applyAxisAngle(UPV, -this.rot).add(this.anchor);
    return out;
  }

  #place(dt, tl, seg) {
    const v = this.view, a = this.actor;
    this.anchor.copy(tl.anchor); this.rot = tl.rot;
    // previews and the speech test: the studio's own orbit camera; in the close-up the head is kept on its mark
    if (!this.scripted) {
      const want = _a.set(0, 0, 0);
      if (tl.follow && v.view === 'head') {
        want.copy(a.headWorld).sub(this.anchor).applyAxisAngle(UPV, this.rot).negate();
        want.y += 0.925 * (v.height || 1.75);
      } else if (tl.follow) {
        want.y = -(a.pos.y - this.anchor.y);
      }
      if (tl.lock) { _c.copy(a.pos).sub(this.anchor).applyAxisAngle(UPV, this.rot); want.x = -_c.x; want.z = -_c.z; if (v.view !== 'head') this.shift.copy(want); }
      if (this.cut) this.shift.copy(want); else this.shift.lerp(want, expK(dt, 2.4));
    } else this.shift.set(0, 0, 0);
    const c = Math.cos(this.rot), s = Math.sin(this.rot);
    const px = a.pos.x - this.anchor.x, pz = a.pos.z - this.anchor.z;
    v.rig.position.set(px * c + pz * s + this.shift.x, a.pos.y - this.anchor.y + this.shift.y, -px * s + pz * c + this.shift.z);
    v.rig.rotation.y = a.yaw + this.rot;
    const g = this.set.group;
    g.position.set(-this.anchor.x * c - this.anchor.z * s + this.shift.x, -this.anchor.y + this.shift.y, this.anchor.x * s - this.anchor.z * c + this.shift.z);
    g.rotation.y = this.rot;
    if (v.shadow) v.shadow.position.set(v.rig.position.x, ground(a.pos.x, a.pos.z) - this.anchor.y + this.shift.y + 0.004, v.rig.position.z);
    if (this.scripted) this.#camera(dt, seg);
  }

  /** the sequence's own cameras: one per stretch, following the character; a change of camera is a cut */
  #camera(dt, seg) {
    const a = this.actor, cam = this.cam, v = this.view, V = VENUE, h = a.S;
    const id = seg.cam || 'seat';
    const eye = _a, tgt = _b;
    let fov = 30, rate = 3;
    const head = a.headWorld, chest = a.chestWorld;
    switch (id) {
      case 'entrance': {
        const z = clamp(a.pos.z - 5.2, 0.9, 4.6);
        eye.set(-1.35, 1.45, z); tgt.set(a.pos.x * 0.8 + 0.25, a.pos.y + 0.98 * h, a.pos.z); fov = 34; rate = 2.2; break;
      }
      case 'seat': eye.set(-0.15, 1.30, 1.35); tgt.set(V.seat.pos.x + 0.30, 0.80, V.seat.pos.z - 0.1); tgt.y += (head.y - 1.25) * 0.3; fov = 36; break;
      case 'name': eye.set(0.5, 1.26, 2.45); tgt.set(head.x + 0.14, head.y - 0.2, head.z); fov = 28; break;
      case 'walkup': eye.set(-2.7, V.deckY + 1.55, 0.35); tgt.set(chest.x * 0.85 - 0.1, chest.y - 0.12, chest.z); fov = 36; rate = 2.6; break;
      case 'trophy': eye.set(-2.45, V.deckY + 1.5, 1.75); tgt.set(chest.x - 0.25, chest.y + 0.0, chest.z + 0.05); fov = 30; break;
      // (the microphone stand is half a metre in front of the speaker: these three stand a little to the side of it)
      // (the show's own shots at the microphone — program/src/core/cameras.gd _speech and _speech_close: off-axis, the capsule under the chin)
      case 'mic': { const H = 1.75 * h; eye.set(a.pos.x + 1.05, a.pos.y + H * 0.96, a.pos.z + 3.15); tgt.set(a.pos.x + 0.05, a.pos.y + H * 0.8, a.pos.z); fov = 29; break; }
      case 'speech': { const H = 1.75 * h; eye.set(a.pos.x - 0.85, a.pos.y + H * 0.93, a.pos.z + 2.45); tgt.set(a.pos.x - 0.03, a.pos.y + H * 0.855, a.pos.z); fov = 22; break; }
      case 'photo': default: eye.set(-0.95, V.deckY + 1.42 * h, V.mic.z + 2.55); tgt.set(head.x * 0.5 - 0.04, chest.y + 0.12, chest.z); fov = 22; break;
    }
    if (cam.id !== id || this.cut) { cam.eye.copy(eye); cam.tgt.copy(tgt); cam.fov = fov; cam.id = id; }
    else { const k = expK(dt, rate); cam.eye.lerp(eye, k); cam.tgt.lerp(tgt, k); cam.fov += (fov - cam.fov) * k; }
    if (Math.abs(v.camera.fov - cam.fov) > 0.01) { v.camera.fov = cam.fov; v.camera.updateProjectionMatrix(); }
    v.controls.target.copy(cam.tgt).sub(this.anchor); v.camera.position.copy(cam.eye).sub(this.anchor);
  }

  // ------------------------------------------------------------------------------------------------ face
  #shape(s, value) { return s >= 5 && this.veiled ? value * 0.2 : value; }
  #morphs() {
    const f = this.actor.face, sent = this.sent;
    for (let s = 0; s < SHAPES.length; s++) {
      const val = this.#shape(s, f[s]);
      if (Math.abs(val - sent[s]) < 0.003) continue;
      sent[s] = val;
      const list = this.morphs[s];
      for (let k = 0; k < list.length; k += 2) list[k][list[k + 1]] = val;
    }
  }

  // ------------------------------------------------------------------------------------------------ sound (WebAudio: its clock is the speech's clock)
  async #audioLoad() {
    if (this.audio || this.clock === 'manual') return this.audio;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      const ctx = new AC();
      const res = await fetch(this.speechRoot + (this.motion?.speechSample?.audio || SPEECH_SAMPLE.audio));
      const buf = await ctx.decodeAudioData(await res.arrayBuffer());
      this.audio = { ctx, buf, src: null };
    } catch (e) { console.warn('[motion] the speech sound did not load: the mouth follows the timed track silently', e?.message || e); this.audio = null; }
    return this.audio;
  }
  #audioStart(offset) {
    const au = this.audio;
    if (!au || this.audioOn || this.clock === 'manual' || au.ctx.state === 'closed') return;
    if (au.ctx.state === 'suspended') au.ctx.resume?.();
    if (au.ctx.state !== 'running') return;               // no user gesture yet: stay silent, the frame clock drives the mouth
    const src = au.ctx.createBufferSource();
    src.buffer = au.buf; src.connect(au.ctx.destination);
    src.start(0, Math.max(0, offset));
    src.onended = () => { if (au.src === src) { au.src = null; this.audioOn = false; } };
    au.src = src; this.audioT0 = au.ctx.currentTime - Math.max(0, offset); this.audioOn = true;
  }
  #audioStop() {
    const au = this.audio;
    if (au?.src) { const s = au.src; au.src = null; try { s.onended = null; s.stop(); } catch {} }
    this.audioOn = false;
  }
}

