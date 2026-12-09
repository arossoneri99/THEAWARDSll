// The actor controller of the browser: plays the show's clips on the shared rig in two layers (upper / lower body) and
// adds the procedural layers — phase-locked walking with planted feet, stops on the right foot, seated performances
// locked to their clock, gaze (eyes first, head follows), blinks, breathing, the face. A port of the essentials of the
// Program's program/actor/awards_actor.gd: same clips, same clip metadata, same numbers.
//
//   const a = new Actor(rig, clips, { id });  a.setStyle(style);
//   a.apply(st, ctx, dt)      every frame — st: { phase, t, pos: Vector3, yaw, … }  ctx: { now, applause, lookAt, … }
//   → a.rig (the pose), a.pos / a.yaw (the root), a.face (shape weights by SHAPES), a.headWorld
import { Quaternion, Vector3 } from 'three';
import { Pose, blendPose, copyPose } from './clips.js';
import { clamp, lerp, smoothstep, fposmod, angleDiff, expK, arc, rng, hashStr, TAU, UP, FWD } from './mathx.js';

export const SHAPES = ['blink', 'eyesWide', 'browUp', 'browFurrow', 'smile', 'jawOpen', 'mouthO', 'mouthE', 'mouthClose', 'mouthFV'];
const S_BLINK = 0, S_WIDE = 1, S_BROW = 2, S_FURROW = 3, S_SMILE = 4, S_JAW = 5, S_O = 6, S_E = 7, S_CLOSE = 8, S_FV = 9;

// ------------------------------------------------------------------------------------------------ tunables (awards_actor.gd)
const YAW_RATE_WALK = 12.0, YAW_RATE_STAND = 7.0, TURN_TIME = 0.6;
const HEAD_OMEGA = 8.5, HEAD_ZETA = 0.72, HEAD_VMAX_YAW = 4.2, HEAD_VMAX_PITCH = 3.0;
const EYE_RATE = 30.0, EYE_MAX_YAW = 0.52, EYE_MAX_PITCH = 0.34, EYE_COMFORT = 0.10, LOOK_MAX_YAW = 1.42, LOOK_MAX_PITCH = 0.60;
const FACE_RATE = 14.0, PELVIS_RATE = 13.0, FOOT_MAX_STRETCH = 0.36;
// awards_anim_table.gd
const SIT_HIPS_Y = 0.62275, STAND_HIPS_Y = 0.921, SEAT_CUSHION = 0.48;
const BALL = new Vector3(0, -0.0665, 0.126), HEEL = new Vector3(0, -0.0805, -0.062);
// the new v4.8 rises play the face / gaze track of the rise they grew out of until the pack carries their own
const PERF_ALIAS = { rise48_breath: 'rise43_thighs', rise48_breath_gather: 'rise43_gather', rise48_quick_up: 'rise43_quick' };
const GAZE_STAGE = 1, GAZE_HOSTS = 2, GAZE_NB = 3, GAZE_DOWN = 4, GAZE_ROOM = 5, GAZE_ROOM_L = 6, GAZE_ROOM_R = 7, GAZE_BALCONY = 8, GAZE_UP = 9;

const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), v4 = new Vector3(), v5 = new Vector3(), v6 = new Vector3();
const q1 = new Quaternion(), q2 = new Quaternion(), q3 = new Quaternion(), q4 = new Quaternion(), q5 = new Quaternion(), q6 = new Quaternion();
const X = new Vector3(1, 0, 0);

export const DEFAULT_STYLE = {
  walk: { clip: 'walk', robe: 'walk_robe', start: 'walk_start', stop: 'walk_stop', tempo: 1, settle: 0.5 },
  posture: 'sit_idle_a', idleSpeed: 1,
  listen: { attention: 0.9, glance: 14, nb: 'turn', nod: 2, nbScale: 1 },
  clapSeated: { clip: 'clap43_a', speed: 1, warm: 0.8 },
  clapStanding: { clip: 'clap43_stand_a', speed: 1, warm: 0.8 },
  speech: { jaw: 1, head: 0.8, nod: 0.45, gesture: [3.5, 7], brow: 0.6, blink: 1, gestures: ['mic_talk_a', 'mic_talk_b'] },
};

export class Actor {
  constructor(rig, clips, { id = 'me', long = false, cloak = false, female = false, height = 1.75 } = {}) {
    this.rig = rig; this.clips = clips; this.id = id;
    this.tracks = clips.tracks || {}; this.CLEAR = clips.rig?.clear ?? 0.34;
    this.long = long; this.cloak = cloak; this.female = female;
    this.S = height / 1.75;
    this.style = DEFAULT_STYLE;
    const n = rig.n;
    this.out = new Pose(n); this.tmp = new Pose(n); this.from = [new Pose(n), new Pose(n)];
    this.blendT = [1, 1]; this.blendDur = [0, 0]; this.hasOut = false;
    this.cur = ['', '']; this.clip = [null, null]; this.len = [1, 1]; this.loop = [true, true]; this.t = [0, 0]; this.rate = [1, 1];
    // bones
    const b = (nm) => rig.i(nm);
    this.bHips = b('Hips'); this.bSpine = b('Spine'); this.bSpine1 = b('Spine1'); this.bSpine2 = b('Spine2'); this.bNeck = b('Neck'); this.bHead = b('Head');
    this.bEyeL = b('LeftEye'); this.bEyeR = b('RightEye'); this.bShL = b('LeftShoulder'); this.bShR = b('RightShoulder'); this.bArmL = b('LeftArm'); this.bArmR = b('RightArm');
    this.bUp = [b('LeftUpLeg'), b('RightUpLeg')]; this.bLeg = [b('LeftLeg'), b('RightLeg')]; this.bFoot = [b('LeftFoot'), b('RightFoot')];
    this.thigh = rig.rp[this.bLeg[0]].length(); this.shin = rig.rp[this.bFoot[0]].length();
    this.rqHeadInv = rig.rgq[this.bHead].clone().invert();
    this.rqEyeL = this.bEyeL >= 0 ? rig.rgq[this.bEyeL].clone() : new Quaternion();
    this.rqEyeR = this.bEyeR >= 0 ? rig.rgq[this.bEyeR].clone() : new Quaternion();
    this.rqFootInv = [rig.rgq[this.bFoot[0]].clone().invert(), rig.rgq[this.bFoot[1]].clone().invert()];
    // face
    this.face = new Float32Array(SHAPES.length); this.ftgt = new Float32Array(SHAPES.length);
    // root
    this.pos = new Vector3(); this.yaw = 0; this.yawRate = 0; this.headWorld = new Vector3(); this.chestWorld = new Vector3();
    this.visible = true;
    this.#traits();
    this.reset();
  }

  setStyle(style) { this.style = { ...DEFAULT_STYLE, ...style }; }
  setBody({ long, cloak, female, height }) {
    if (long != null) this.long = long; if (cloak != null) this.cloak = cloak; if (female != null) this.female = female;
    if (height) this.S = height / 1.75;
  }

  reset() {
    this.first = true; this.phase = ''; this.prevPhase = ''; this.prev2Phase = ''; this.prevDur = 0; this.phaseAt = 0; this.now = 0; this.snap = false;
    this.cur[0] = this.cur[1] = ''; this.hasOut = false;
    this.appOn = false; this.appT0 = -1e9; this.appT1 = -1e9;
    this.lastPos = new Vector3(); this.vel = new Vector3(); this.gaitPhase = 0; this.walkStartLeft = 0;
    this.arriveEnd = 0; this.arriveFromWalk = false; this.turnOut = false; this.turnOutStart = false; this.settleWait = 0;
    this.tbl = false; this.st = [[], []]; this.td = [[], []]; this.tblStride = 0; this.tblSlope = 0;
    this.fPlanted = [false, false]; this.fLock = [new Vector3(), new Vector3()]; this.fLockYaw = [0, 0];
    this.fOff = [new Vector3(), new Vector3()]; this.fOff0 = [new Vector3(), new Vector3()]; this.fAdj = [new Vector3(), new Vector3()];
    this.fYoff = [0, 0]; this.fYoff0 = [0, 0]; this.fG = [0, 0]; this.fG0 = [0, 0]; this.fG1 = [0, 0]; this.fCorr = [0, 0]; this.fLift = [0, 0];
    this.fClen = [0.24, 0.24]; this.fClift = [0.035, 0.035];
    this.pel = 0; this.pelInit = false;
    this.by = 0; this.bp = 0; this.bvy = 0; this.bvp = 0; this.ey = 0; this.ep = 0; this.ayRef = 0; this.apRef = 0;
    this.sacT = 0.5; this.sacY = 0; this.sacP = 0; this.blinkAt = -1e9; this.blinkLen = 0.13;
    this.glanceLeft = 0; this.glanceYaw = 0; this.gazeT = 0; this.gazeYaw = 0; this.gazePitch = 0; this.lookPrevWant = 0;
    this.armOut = 0; this.aimClip = false; this.handsFront = false;
    this.talkOn = false; this.talkSince = 0; this.talkState = 0; this.talkTimer = 0; this.talkLeft = 0; this.thanksLeft = 0; this.thanksAt = -1e9;
    this.pfClip = ''; this.pfT = 0; this.pfNow = -1; this.pfSide = 1;
    this.clear = 0; this.clear0 = 0; this.clearT = 0; this.lastRise = ''; this.lastRiseT = 0; this.revClip = ''; this.revT = 0; this.sitFrom = -1;
    this.seatYaw = 0; this.idleStarted = false; this.nodT = 0; this.nodAt = -1e9; this.poseW = 0;
    this.face.fill(0); this.ftgt.fill(0);
  }

  #traits() {
    const r = rng(hashStr(this.id + '|anim'));
    this.rnd = r;
    this.trClapPhase = r(); this.trClapDelay = r() * 0.7; this.trClapStop = 0.1 + r() * 0.5;
    this.trClapTempo = 0.93 + r() * 0.14;              // each person's own ±7 % around the style's tempo
    this.trIdleOffset = r(); this.trBreathRate = 0.20 + r() * 0.08; this.trBreathPhase = r() * TAU;
    this.trHeadTilt = (r() - 0.5) * 0.07; this.trLean = (r() - 0.5) * 0.05; this.trBlink = 0.8 + r() * 0.5;
    this.blinkT = 0.5 + r() * 3; this.glanceT = 2 + r() * 4; this.talkFlip = r() < 0.5;
    this.pfSeed = hashStr(this.id + '|perf');
  }

  has(c) { return this.clips.has(c); }
  pick(...names) { return this.clips.pick(...names); }

  // ================================================================================================ per frame
  apply(st, ctx, delta) {
    const ph = st.phase || 'hidden';
    const vis = st.visible !== false && ph !== 'hidden';
    this.visible = vis;
    if (!vis) { this.phase = 'hidden'; this.first = true; return; }
    this.now = ctx.now ?? this.now + delta;
    this.snap = this.first || !!ctx.snap;
    const dt = Math.min(delta, 0.1);
    this.dt = dt;
    if (this.snap) this.#forget();
    // applause edges (personal start / stop delays)
    const app = !!ctx.applause;
    if (app && !this.appOn) { this.appOn = true; this.appT0 = this.now; } else if (!app && this.appOn) { this.appOn = false; this.appT1 = this.now; }
    if (this.snap && app) this.appT0 = this.now - 2;
    const newPhase = ph !== this.phase;
    if (newPhase) { this.prev2Phase = this.prevPhase; this.prevDur = this.now - this.phaseAt; this.phaseAt = this.now; this.prevPhase = this.phase; this.phase = ph; }
    const turnOut = ph === 'stand' && st.at === 'turn';
    this.turnOutStart = turnOut && !this.turnOut && !this.snap;
    this.turnOut = turnOut;
    // motion of the root
    const pos = v6.copy(st.pos);
    let dist = 0;
    if (!this.snap) { v1.subVectors(pos, this.lastPos); dist = Math.hypot(v1.x, v1.z); if (dt > 1e-5) this.vel.lerp(v1.divideScalar(dt), Math.min(1, dt * 12)); } else this.vel.set(0, 0, 0);
    this.lastPos.copy(pos);
    let yawT = st.yaw || 0;
    let advance = true, moving = false;
    const t = st.t || 0;
    switch (ph) {
      case 'sit': case 'hear': case 'neighbor':
        this.#seated(st, ph, ctx); this.seatYaw = yawT; break;
      case 'standUp':
        if (!this.#rise43(st)) { this.#both(this.pick('sit_to_stand', 'stand_idle'), 0.15, t); this.rate[0] = this.rate[1] = 1; }
        this.seatYaw = yawT; break;
      case 'sitDown':
        this.#sitDown(st, newPhase, dt); this.seatYaw = yawT; break;
      case 'react':
        this.#react(st); this.seatYaw = yawT; break;
      case 'walk':
        moving = true; yawT = this.#walk(st, dist, dt, newPhase, yawT); advance = false; break;
      case 'mic':
        this.#arrive(st, newPhase);
        if (t >= this.arriveEnd) this.#mic(st, ctx, dt);
        break;
      default:
        this.#arrive(st, newPhase || this.turnOutStart);
        if (t >= this.arriveEnd) this.#stand(st, ctx, dt);
    }
    if (advance) { this.#advance(0, dt * this.rate[0]); this.#advance(1, dt * this.rate[1]); }
    // root transform: eased turn at arrival, smoothing elsewhere
    if (st.turning && st.fromYaw != null) {
      const k = clamp(t / Math.max(0.1, st.turnDur || TURN_TIME), 0, 1);
      yawT = st.fromYaw + angleDiff(st.fromYaw, yawT) * (k * k * (3 - 2 * k));
    }
    if (this.snap) { this.yaw = yawT; this.yawRate = 0; } else {
      const py = this.yaw;
      this.yaw += angleDiff(this.yaw, yawT) * expK(dt, moving ? YAW_RATE_WALK : YAW_RATE_STAND);
      if (dt > 1e-5) this.yawRate = lerp(this.yawRate, angleDiff(py, this.yaw) / dt, Math.min(1, dt * 10));
    }
    const cl = this.#clear43(ph, dt, dist, ctx);
    this.pos.copy(pos);
    if (cl > 0) { this.pos.x += Math.sin(this.seatYaw) * cl; this.pos.z += Math.cos(this.seatYaw) * cl; }
    // the pose of the two layers
    this.#evaluate(dt);
    this.#post(st, ctx, dt, ph);
    this.first = false;
  }

  /** a cut: forget where the feet were planted and every running blend */
  #forget() {
    for (let i = 0; i < 2; i++) {
      this.fPlanted[i] = false; this.fOff[i].set(0, 0, 0); this.fOff0[i].set(0, 0, 0); this.fAdj[i].set(0, 0, 0);
      this.fYoff[i] = this.fYoff0[i] = 0; this.fCorr[i] = 0; this.fLift[i] = 0;
      this.blendT[i] = 1; this.blendDur[i] = 0;
    }
    this.pelInit = false; this.cur[0] = this.cur[1] = ''; this.hasOut = false; this.clear = 0; this.revClip = '';
    this.thanksLeft = 0; this.talkState = 0; this.armOut = 0; this.glanceLeft = 0;
  }

  // ------------------------------------------------------------------------------------------------ clip plumbing
  #play(layer, name, blend = 0.25, start = 0) {
    if (!name || this.cur[layer] === name) return false;
    const c = this.clips.get(name);
    if (!c) return false;
    const ln = c.length, lp = c.loop;
    start = lp ? fposmod(start, ln) : clamp(start, 0, ln - 0.002);
    let bl = this.snap || !this.hasOut ? 0 : blend;
    if (!lp) bl = Math.min(bl, Math.max(0, (ln - start) * 0.8));
    if (bl > 0) copyPose(this.from[layer], this.out, this.rig.lower, layer);
    this.blendT[layer] = 0; this.blendDur[layer] = bl;
    this.cur[layer] = name; this.clip[layer] = c; this.len[layer] = ln; this.loop[layer] = lp; this.t[layer] = start;
    if (layer === 1) this.#setTable(c.meta);
    else {
      this.aimClip = name.startsWith('sit_turn') || name.startsWith('host_') || name.startsWith('sidestep') || name.startsWith('turn_to') || name.startsWith('nb43_');
      this.handsFront = name.startsWith('host_') || name.startsWith('mic_') || name.startsWith('talk48_') || name.endsWith('_clap') || name.startsWith('cup_') || name.includes('43_') || name.includes('48_');
      if (name.startsWith('walk48_') || name.startsWith('stop48_')) this.handsFront = false;
    }
    return true;
  }
  #both(name, blend = 0.25, start = 0) { this.#play(0, name, blend, start); this.#play(1, name, blend, start); }
  #advance(layer, d) {
    if (!this.cur[layer]) return;
    if (this.loop[layer]) this.t[layer] = fposmod(this.t[layer] + d, this.len[layer]);
    else this.t[layer] = clamp(this.t[layer] + d, 0, this.len[layer] - 0.001);
  }
  #lockT(t) { this.t[0] = this.t[1] = t; this.rate[0] = this.rate[1] = 0; }
  #setTable(m) {
    const s = m?.stance;
    this.tbl = !!s && (s.L?.length || s.R?.length);
    this.tblStride = m?.strideLength || 0;
    this.tblSlope = m?.stepRise && m?.stepRun ? (m.name === 'stairs_down' || m.down ? -1 : 1) * m.stepRise / m.stepRun : (m?.slope || 0);
    if (this.tbl) { this.st[0] = s.L || []; this.st[1] = s.R || []; const td = m.touchdown || {}; this.td[0] = td.L || []; this.td[1] = td.R || []; }
  }
  #evaluate(dt) {
    const mask = this.rig.lower;
    for (let L = 0; L < 2; L++) {
      const c = this.clip[L];
      if (!this.cur[L] || !c) continue;
      this.clips.sample(c, this.t[L], this.tmp);
      if (this.blendT[L] < this.blendDur[L]) {
        const w = this.blendT[L] / this.blendDur[L];
        blendPose(this.out, this.from[L], this.tmp, w * w * (3 - 2 * w), mask, L);
        this.blendT[L] += dt;
      } else copyPose(this.out, this.tmp, mask, L);
    }
    this.hasOut = true;
    const rig = this.rig, Q = this.out.q;
    for (let i = 0, o = 0; i < rig.n; i++, o += 4) rig.q[i].set(Q[o], Q[o + 1], Q[o + 2], Q[o + 3]);
    rig.hips.set(this.out.hips[0], this.out.hips[1], this.out.hips[2]);
  }

  // ------------------------------------------------------------------------------------------------ phases
  clapWanted() {
    if (this.appOn) return this.now - this.appT0 >= this.trClapDelay;
    return this.appT1 > this.appT0 && this.appT1 - this.appT0 > 0.3 && this.now - this.appT1 < this.trClapStop;
  }
  #perfClip(st, part) { const n = st.perf?.clips?.[part]; return n && this.has(n) ? n : ''; }
  /** both layers on one performance clip, locked to the record's clock */
  #sync(name, t, blendU, blendL) {
    if (this.cur[1] === name && t < this.t[1] - 0.12) this.cur[0] = this.cur[1] = '';
    this.#play(0, name, blendU, t); this.#play(1, name, blendL, t);
    this.#lockT(clamp(t, 0, this.len[1] - 0.001));
    this.pfClip = name; this.pfT = t; this.pfNow = this.now; this.pfSide = name.endsWith('_l') ? 1 : -1;
  }
  #rise43(st) {
    const rc = this.#perfClip(st, 'rise');
    if (!rc) return false;
    const t = st.t || 0;
    const joined = this.cur[1] !== rc && this.cur[1].startsWith('seat43_') && this.t[1] >= this.len[1] - 0.12;
    const bl = joined ? 0.1 : 0.3;
    this.#sync(rc, t, bl, bl);
    this.lastRise = rc; this.lastRiseT = t;
    return true;
  }
  #sitDown(st, newPhase, dt) {
    if (newPhase || this.snap) {
      this.revClip = '';
      const rc = this.#perfClip(st, 'rise') || this.lastRise;
      if (rc && this.has(rc)) { this.revClip = rc; this.revT = this.clips.get(rc).length - 0.001; }
      if (st.t > 0) this.revT = Math.max(0, this.revT - st.t * 1.3);
    }
    if (this.revClip) {
      this.revT = Math.max(0, this.revT - dt * 1.3);
      if (this.cur[1] !== this.revClip) { this.#play(0, this.revClip, 0.25, this.revT); this.#play(1, this.revClip, 0.25, this.revT); }
      this.#lockT(this.revT);
      this.pfClip = this.revClip; this.pfT = this.revT; this.pfNow = this.now;
    } else {
      this.#both(this.pick('stand_to_sit', this.style.posture), 0.2, st.t || 0); this.rate[0] = this.rate[1] = 1;
    }
  }
  #seated(st, ph, ctx) {
    const sty = this.style;
    if (ph === 'hear') {
      const pc = this.#perfClip(st, 'seated');
      if (pc) { this.idleStarted = true; this.#sync(pc, st.t || 0, 0.22, 0.40); return; }
    }
    const idle = this.pick(sty.posture, 'sit_idle_a');
    if (this.cur[1] !== idle) {
      const first = !this.idleStarted;
      this.idleStarted = true;
      this.#play(1, idle, 0.4, first ? this.trIdleOffset * 10 : 0);
    }
    this.rate[1] = sty.idleSpeed;
    let want = idle, blend = 0.5, start = -1, rate = sty.idleSpeed;
    const cs = sty.clapSeated;
    if (ph === 'neighbor') {
      const tt = (st.t || 0) - (st.delay || 0);
      if (tt >= 0) {
        const side = st.side || 1;                    // +1: the winner sits on this person's left
        let turn = side > 0 ? 'sit_turn_l' : 'sit_turn_r', turnLen = 1.25;
        const s2 = st.style || '';
        if (s2 === 'delight' || s2 === 'lean') { const alt = `nb43_${s2}${side > 0 ? '_l' : '_r'}`; if (this.has(alt)) { turn = alt; turnLen = 1.5; } }
        if (tt < turnLen + this.trClapDelay * 0.5) { want = this.pick(turn, idle); blend = 0.2; start = tt; rate = 1; }
        else { want = this.pick(cs.clip, 'clap43_a', idle); blend = 0.32; start = this.trClapPhase * 3; rate = cs.speed * this.trClapTempo; }
      }
    } else if (this.clapWanted()) {
      want = this.pick(cs.clip, 'clap43_a', idle); blend = 0.28; start = this.trClapPhase * 3; rate = cs.speed * this.trClapTempo;
    }
    if (want === idle && this.cur[0] !== idle) start = this.t[1];
    this.#play(0, want, blend, Math.max(start, 0));
    this.rate[0] = rate;
  }
  #react(st) {
    const t = st.t || 0;
    this.rate[0] = this.rate[1] = 1;
    const gc = this.#perfClip(st, 'greet');
    const main = gc || this.pick('stand_react', 'stand_idle');
    const ln = this.clips.get(main)?.length ?? 4.5;
    if (gc) this.lastRiseT = 1e9;
    if (gc && (t < ln || st.small)) { this.#sync(gc, Math.min(t, ln - 0.02), 0.12, 0.12); return; }
    if (t < ln) { this.#both(main, 0.2, t); return; }
    const left = (st.aisle || 'l') === 'l';
    this.#both(this.pick(left ? 'aisle43_l' : 'aisle43_r', left ? 'turn_to_aisle_l' : 'turn_to_aisle_r', main), 0.12, t - ln);
  }
  #arrive(st, newPhase) {
    if (!newPhase) return;
    this.arriveEnd = 0;
    this.arriveFromWalk = this.prevPhase === 'walk' && !this.turnOut;
    this.talkState = 0; this.thanksLeft = 0;
    if (!this.arriveFromWalk && !this.turnOutStart) return;
    const t = st.t || 0;
    let turn = 0;
    if (st.turning && st.fromYaw != null) turn = angleDiff(st.fromYaw, st.yaw || 0);
    let c = '', start = t, rate = 1, over = 0;
    if (Math.abs(turn) > 1.05 && this.has('pivot_l') && this.has('pivot_r')) {
      c = turn > 0 ? 'pivot_l' : 'pivot_r';
      const tdur = Math.max(0.3, st.turnDur || TURN_TIME);
      rate = this.clips.get(c).length / tdur; start = t * rate; over = tdur;
    } else if (Math.abs(turn) > 0.5) c = this.pick(turn > 0 ? 'turn_l' : 'turn_r');
    else if (!this.turnOutStart) {
      const f = fposmod(this.gaitPhase, 1);
      const leftLeads = f < 0.25 || f >= 0.75;
      const stop = this.style.walk.stop || 'walk_stop';
      c = leftLeads ? this.pick(stop, 'walk_stop') : this.pick(stop + '_r', 'walk_stop_r');
      // the v3 stop is entered 0.07 s in (the gait arrives with the front foot under the body and the other one lifting);
      // the style stops are written from exactly that pose (fromPhase 0.22 / 0.72): first frame
      const fp = this.clips.get(c)?.meta.fromPhase || 0;
      start = fp > 0.1 ? t : t + 0.07;
    }
    if (c) {
      const ln = this.clips.get(c).length;
      if (over <= 0) over = ln - (start - t);
      if (t < over) { this.rate[0] = this.rate[1] = rate; this.#both(c, 0.14, start); this.arriveEnd = over; }
    }
  }
  /** the clips that go with a trophy (ctx.cup = { clip, t } a one-shot on the record's clock · { hold } the carry loop) */
  #cupClips(ctx) {
    const cup = ctx.cup;
    if (!cup) return false;
    this.rate[0] = this.rate[1] = 1;
    if (cup.clip && this.has(cup.clip)) {
      const want = clamp(cup.t || 0, 0, this.clips.get(cup.clip).length - 0.002);
      if (this.cur[0] !== cup.clip || this.cur[1] !== cup.clip) this.#both(cup.clip, 0.3, want);
      this.t[0] = this.t[1] = want; this.rate[0] = this.rate[1] = 0;
      return true;
    }
    if (cup.hold && this.has(cup.hold)) { this.#play(1, cup.hold, 0.45, 0); this.#play(0, cup.hold, 0.45, this.t[1]); return true; }
    return false;
  }
  #stand(st, ctx) {
    this.rate[0] = this.rate[1] = 1;
    if (this.#cupClips(ctx)) return;
    const idle = this.pick('stand_idle');
    this.#play(1, idle, 0.3, 0);
    if (this.clapWanted() && !ctx.cup) {
      const cs = this.style.clapStanding;
      this.#play(0, this.pick(cs.clip, 'clap43_stand_a', idle), 0.28, this.trClapPhase * 3); this.rate[0] = cs.speed * this.trClapTempo;
    } else this.#play(0, idle, 0.4, this.t[1]);
  }
  #mic(st, ctx, dt) {
    this.rate[0] = this.rate[1] = 1;
    const t = (st.t || 0) - this.arriveEnd;
    const idle = this.pick('mic_idle', 'stand_idle');
    const grand = ctx.cup?.kind === 'grand';
    if (grand && this.#cupClips(ctx)) { this.talkState = 0; return; }
    if (ctx.cup?.clip && this.#cupClips(ctx)) { this.talkState = 0; return; }
    const mini = ctx.cup?.kind === 'mini';
    if (this.arriveFromWalk && t < 1.5 && this.has('mic_settle') && !mini) { this.#both('mic_settle', 0.2, t); return; }
    const talking = !!ctx.talking;
    if (talking && !this.talkOn) { this.talkOn = true; this.talkSince = this.now; this.talkState = 0; }
    else if (!talking && this.talkOn) this.talkOn = false;
    if (ctx.thanks && this.thanksLeft <= 0 && this.now - this.thanksAt > 6 && !mini) this.thanksLeft = 2.8;
    if (this.thanksLeft > 0 && this.has('mic_thanks')) {
      if (this.cur[0] !== 'mic_thanks') this.thanksAt = this.now;
      this.#both('mic_thanks', 0.25);
      this.thanksLeft -= dt; this.talkState = 0;
      return;
    }
    if (this.cur[1] !== idle) this.#play(1, idle, 0.35, this.cur[1] === 'mic_settle' || this.cur[1] === 'mic_thanks' ? 0 : 1.5);
    // gestures come from the delivery: ctx.gesture = a clip name while one should play (the speech driver starts them on
    // phrase starts, never on every word); nothing = the hands stay joined
    const g = talking && ctx.gesture && this.has(ctx.gesture) ? ctx.gesture : '';
    if (g) {
      if (this.cur[0] !== g) { this.#play(0, g, 0.4, ctx.gestureT || 0); this.talkState = 1; }
      this.rate[0] = ctx.gestureRate || 1;
      if (!this.loop[0] && this.t[0] >= this.len[0] - 0.5) this.#play(0, idle, 0.45, this.t[1]);
    } else if (this.cur[0] !== idle) { this.#play(0, idle, 0.5, this.t[1]); this.talkState = 0; }
  }
  #walk(st, dist, dt, newPhase, yawIn) {
    const S = this.S, w = this.style.walk;
    const gait = st.gait || 'walk';
    let name;
    if (gait === 'row_l' || gait === 'row_r') name = this.pick(gait === 'row_l' ? 'sidestep_row_l' : 'sidestep_row_r', 'walk');
    else if (gait === 'up') name = this.long ? this.pick('stairs_up_robe', 'stairs_up', 'walk') : this.pick('stairs_up', 'walk');
    else if (gait === 'down') name = this.pick('stairs_down', 'walk');
    else name = this.long ? this.pick(w.robe, 'walk_robe', 'walk') : this.pick(w.clip, 'walk');
    if (!name) return yawIn;
    const c = this.clips.get(name);
    const stride = (c.meta.strideLength || 1.24) * S, ln = c.length;
    if (newPhase || this.snap) {
      if (this.prevPhase === '' || this.prevPhase === 'hidden' || this.snap) { this.gaitPhase = (st.walkDist || 0) / stride; this.walkStartLeft = 0; }
      else { this.gaitPhase = c.meta.firstStepPhase ?? 0.742; this.walkStartLeft = 0.4; }      // the phase at which this walk's feet are the standing feet
    }
    let dph = dist / Math.max(stride, 0.1);
    // the walk arrives on a chosen foot: over the last metres the cycle is stretched or shortened a little (never more than a
    // fifth) so the stop finds one foot under the body and the other one just lifting (phase 0.22 / 0.72)
    const left = st.left ?? -1;
    if (st.leftWalk != null && left > 0.05) {
      // the path knows how many cycles are left to the stop — on flat ground (leftWalk) and on stairs / in the row, where
      // the step is given (leftFixed): the correction is spread over all the flat walking that remains, a few per cent each step
      if (gait === 'walk' && dph > 0 && st.leftWalk > 0.04 && st.leftWalk + st.leftFixed < 8) {
        const et = st.endTurn || 0;
        let want = c.meta.stopPhase ?? 0.22, every = 0.5;
        if (Math.abs(et) > 1.05) { want = et > 0 ? want + 0.5 : want; every = 1; }
        if (st.wantPhase != null) { want = st.wantPhase; every = 0.5; }       // not a stop: the phase the next stretch needs (stairs: the feet meet the treads)
        const need = fposmod(want - fposmod(this.gaitPhase, 1), every);
        const total = st.leftWalk + st.leftFixed;
        let tgt = need + Math.max(0, Math.round((total - need) / every)) * every - st.leftFixed;
        if (tgt < 0.06) tgt += every;
        dph *= clamp(tgt / Math.max(st.leftWalk, 0.03), 0.86, 1.16);
      }
    } else if (left > 0.10 && left < 3.4 * S && gait === 'walk' && dph > 0) {
      const rem = left / Math.max(stride, 0.1);
      const et = st.endTurn || 0;
      let want = 0.22, every = 0.5;
      if (Math.abs(et) > 1.05) { want = et > 0 ? 0.72 : 0.22; every = 1; }
      const need = fposmod(want - fposmod(this.gaitPhase, 1), every);
      const n = Math.max(0, Math.round((rem - need) / every));
      let tgt = need + n * every;
      if (tgt < 0.06) tgt += every;
      dph *= clamp(tgt / Math.max(rem, 0.03), 0.8, 1.25);
    }
    this.gaitPhase += dph;
    const start = fposmod(this.gaitPhase, 1) * ln;
    if (!this.#play(1, name, 0.22, start)) this.#advance(1, dph * ln);
    if (this.walkStartLeft > 0 && this.has(w.start || 'walk_start') && gait === 'walk') {
      this.walkStartLeft -= dt;
      this.#play(0, w.start || 'walk_start', 0.12);
      this.#advance(0, dt);
    } else {
      this.walkStartLeft = 0;
      if (!this.#play(0, name, 0.26, start)) {
        this.#advance(0, dph * ln);
        if (Math.abs(angleDiff(this.t[0] / ln * TAU, this.t[1] / ln * TAU)) > 0.2) this.t[0] = this.t[1];
      }
    }
    return st.face ?? yawIn;
  }
  /** how far the root is in front of the seat line this frame (metres): the rises are written on a moving root */
  #clear43(ph, dt, moved, ctx) {
    const cu = this.cur[1];
    let want = -1;
    const r = this.clip[1]?.meta?.ramp;
    if (r) want = r[2] * smoothstep(r[0], r[1], this.t[1]);
    else if (cu.startsWith('greet43_') || cu.startsWith('aisle43_')) want = this.CLEAR;
    else if (ctx.clear != null) want = ctx.clear;
    if (want >= 0) { this.clear = want; this.clear0 = want; this.clearT = 0; }
    else if (this.clear > 0) {
      if (this.snap || ph === 'walk' || moved > 0.5 || !(ph === 'standUp' || ph === 'react' || ph === 'sitDown')) this.clear = 0;
      else { this.clearT += dt; this.clear = this.clear0 * (1 - smoothstep(0, 0.42, this.clearT)); }
    }
    return this.clear > 0 ? this.clear * this.S : 0;
  }

  // ================================================================================================ procedural
  #ground(ctx, x, z, fallback) {
    if (!ctx.ground) return fallback;
    const g = ctx.ground(x, z);
    return g == null || Math.abs(g - fallback) > 1.2 ? fallback : g;
  }
  #footPhase(iv, t, length, loop) {
    const n = iv.length;
    for (let k = 0; k < n; k++) { const a = iv[k]; if (t >= a[0] && (t < a[1] || a[1] >= length - 0.002)) { this.fpPlanted = true; return; } }
    this.fpPlanted = false;
    let lo = -1e9, hi = 1e9, hk = -1;
    for (let k = 0; k < n; k++) { const s = iv[k][0], e = iv[k][1]; if (e <= t && e > lo) lo = e; if (s > t && s < hi) { hi = s; hk = k; } }
    if (loop) {
      if (lo < -1e8) for (let k = 0; k < n; k++) { const e = iv[k][1] - length; if (e > lo) lo = e; }
      if (hi > 1e8) for (let k = 0; k < n; k++) { const s = iv[k][0] + length; if (s < hi) { hi = s; hk = k; } }
    } else { if (lo < -1e8) lo = 0; if (hi > 1e8) { hi = length; hk = -1; } }
    this.fpU = (t - lo) / Math.max(hi - lo, 1e-4); this.fpDt = hi - t; this.fpK = hk;
  }

  #post(st, ctx, dt, ph) {
    const rig = this.rig, S = this.S;
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const pos = this.pos;
    rig.fk();
    // ---------------- hips
    const hipsY = rig.hips.y;
    const seated = ph === 'sit' || ph === 'hear' || ph === 'neighbor' || ph === 'standUp' || ph === 'sitDown';
    let dy = 0;                                                    // hips offset, actor-local metres
    if (seated && Math.abs(S - 1) > 0.002) {
      const w = clamp((STAND_HIPS_Y - hipsY) / (STAND_HIPS_Y - SIT_HIPS_Y), 0, 1);
      dy += SEAT_CUSHION * (1 - S) * w;
    }
    // ---------------- legs: plan the feet
    if (this.settleWait > 0) this.settleWait -= dt;
    const rootY = pos.y;
    if (this.snap) for (let i = 0; i < 2; i++) this.fG[i] = this.fG0[i] = this.fG1[i] = rootY;
    let needIk = false, gLo = 1e9, gHi = -1e9, swU = -1, swG0 = 0, stG = 0, nPlanted = 0;
    const tgt = this._tgt || (this._tgt = [new Vector3(), new Vector3()]);
    const qfd = this._qfd || (this._qfd = [new Quaternion(), new Quaternion()]);
    for (let i = 0; i < 2; i++) {
      const aj = rig.gp[this.bFoot[i]], gqf = rig.gq[this.bFoot[i]];
      // animated foot: yaw / pitch and the flat-ankle reference (actor-local metres)
      const dq = q1.copy(gqf).multiply(this.rqFootInv[i]);
      const fw = v1.copy(FWD).applyQuaternion(dq);
      const yawA = Math.atan2(fw.x, fw.z);
      const pitch = -Math.asin(clamp(fw.y, -1, 1));
      let rx = aj.x * S, rz = aj.z * S;
      if (Math.abs(pitch) > 0.03) {
        const pv = v2.copy(pitch > 0 ? BALL : HEEL).multiplyScalar(S);
        const c = v3.copy(pv).applyQuaternion(dq);
        const s2 = Math.sin(yawA), c2 = Math.cos(yawA);
        rx += c.x - (pv.x * c2 + pv.z * s2);
        rz += c.z - (-pv.x * s2 + pv.z * c2);
      }
      const refX = pos.x + rx * cy + rz * sy, refZ = pos.z - rx * sy + rz * cy;      // world
      const off = this.fOff[i];
      let yoff = this.fYoff[i], g = rootY, lift = 0;
      if (this.fCorr[i] > 0) {
        // corrective re-plant: a quick low step back under the body
        this.fCorr[i] -= dt;
        const u = 1 - Math.max(this.fCorr[i], 0) / this.fClen[i];
        const s = u * u * (3 - 2 * u);
        off.copy(this.fOff0[i]).multiplyScalar(1 - s); yoff = this.fYoff0[i] * (1 - s);
        lift = this.fClift[i] * S * Math.sin(Math.PI * u);
        g = lerp(this.fG0[i], this.#ground(ctx, refX, refZ, rootY), s);
        this.fPlanted[i] = false; this.fG[i] = g;
      } else if (this.tbl) {
        this.#footPhase(this.st[i], this.t[1], this.len[1], this.loop[1]);
        const wyaw = this.yaw + yawA;
        if (this.fpPlanted) {
          if (!this.fPlanted[i]) {
            this.fPlanted[i] = true;
            this.fLock[i].set(refX + off.x, 0, refZ + off.z);
            this.fLockYaw[i] = wyaw + yoff;
            this.fG[i] = this.#ground(ctx, this.fLock[i].x, this.fLock[i].z, rootY);
          }
          off.set(this.fLock[i].x - refX, 0, this.fLock[i].z - refZ);
          yoff = angleDiff(wyaw, this.fLockYaw[i]);
          g = this.fG[i];
          if (off.lengthSq() > FOOT_MAX_STRETCH * FOOT_MAX_STRETCH * S * S || Math.abs(yoff) > 1.2) {
            this.fCorr[i] = 0.24; this.fClen[i] = 0.24; this.fClift[i] = 0.035; this.fOff0[i].copy(off); this.fYoff0[i] = yoff; this.fG0[i] = g;
          }
          nPlanted++; stG = g;
        } else {
          if (this.fPlanted[i]) {
            this.fPlanted[i] = false;
            this.fOff0[i].copy(off); this.fYoff0[i] = yoff; this.fG0[i] = this.fG[i]; this.fAdj[i].set(0, 0, 0); this.fG1[i] = this.fG[i];
          }
          const u = clamp(this.fpU, 0, 1);
          const s = u * u * (3 - 2 * u);
          // where will it land? (root at touchdown * landing reference): the tread it lands on
          if (this.tblStride > 0 && this.fpK >= 0 && u < 0.75 && ctx.ground) {
            const tdv = this.td[i][this.fpK];
            if (tdv) {
              const tleft = this.fpDt / Math.max(this.len[1], 0.05) * (this.tblStride * S) / Math.max(Math.hypot(this.vel.x, this.vel.z), 0.2);
              const fyaw = this.yaw + this.yawRate * tleft;
              const lx = tdv[0] * S, lz = tdv[1] * S, s2 = Math.sin(fyaw), c2 = Math.cos(fyaw);
              const landX = pos.x + this.vel.x * tleft + lx * c2 + lz * s2, landZ = pos.z + this.vel.z * tleft - lx * s2 + lz * c2;
              const fa = fyaw + tdv[2] * Math.PI / 180;
              const adj = this.#edgeAdjust(ctx, landX, landZ, Math.sin(fa), Math.cos(fa), rootY);
              this.fAdj[i].set(Math.sin(fa) * adj, 0, Math.cos(fa) * adj);
              this.fG1[i] = this.#ground(ctx, landX + Math.sin(fa) * adj, landZ + Math.cos(fa) * adj, rootY);
            }
          } else if (!ctx.ground) this.fG1[i] = rootY;
          off.copy(this.fOff0[i]).multiplyScalar(1 - s).addScaledVector(this.fAdj[i], s);
          yoff = this.fYoff0[i] * (1 - s);
          const g0 = this.fG0[i], g1 = this.fG1[i];
          if (g1 > g0 + 0.02) { const e = clamp(u / 0.66, 0, 1); g = lerp(g0, g1, e * e * (3 - 2 * e)); lift = ((g1 - g0) * (this.long ? 0.02 : 0.05) + 0.01 * S) * Math.sin(Math.PI * u); }
          else if (g1 < g0 - 0.02) { const e = clamp((u - 0.45) / 0.55, 0, 1); g = lerp(g0, g1, e * e * (3 - 2 * e)); }
          else g = lerp(g0, g1, s);
          this.fG[i] = g; swU = u; swG0 = g0;
        }
      } else {
        // standing / seated clips: the feet follow the animation; leftovers from locomotion ease out
        this.fPlanted[i] = false;
        const o2 = off.lengthSq();
        if (ph === 'stand' || ph === 'mic') {
          // standing after a walk: the stagger the last step left IS how people stand — it stays (no sliding on the floor).
          // Only a foot that is really out of place is brought in: one unhurried step, one foot at a time
          const lim = 0.15 * S, oOther = this.fOff[1 - i].lengthSq();
          if ((o2 > lim * lim || Math.abs(yoff) > 0.55) && this.settleWait <= 0 && this.fCorr[1 - i] <= 0 && (o2 >= oOther || oOther <= lim * lim)) {
            this.fCorr[i] = 0.44; this.fClen[i] = 0.44; this.fClift[i] = 0.05; this.fOff0[i].copy(off); this.fYoff0[i] = yoff; this.fG0[i] = this.fG[i];
            this.settleWait = 0.62;
          }
        } else if (o2 > 0.0049 * S * S || Math.abs(yoff) > 0.35) {
          this.fCorr[i] = 0.24; this.fClen[i] = 0.24; this.fClift[i] = 0.035; this.fOff0[i].copy(off); this.fYoff0[i] = yoff; this.fG0[i] = this.fG[i];
        } else if (o2 > 1e-8 || Math.abs(yoff) > 1e-4) { const kd = Math.exp(-dt * 7); off.multiplyScalar(kd); yoff *= kd; }
        else { off.set(0, 0, 0); yoff = 0; }
        g = this.#ground(ctx, refX, refZ, rootY);
        this.fG[i] = g;
      }
      this.fYoff[i] = yoff; this.fLift[i] = lift;
      if (g < gLo) gLo = g; if (g > gHi) gHi = g;
      // ankle target in skeleton space (world offset → actor-local → skeleton units)
      const olx = (off.x * cy - off.z * sy) / S, olz = (off.x * sy + off.z * cy) / S;
      tgt[i].set(aj.x + olx, aj.y + (g - rootY + lift - this.tblSlope * rz) / S, aj.z + olz);
      if (Math.abs(yoff) < 1e-4) qfd[i].copy(gqf); else qfd[i].setFromAxisAngle(UP, yoff).multiply(gqf);
      if (off.lengthSq() > 1e-8 || Math.abs(g - rootY + lift) > 1e-4 || Math.abs(yoff) > 1e-4 || this.tblSlope !== 0) needIk = true;
    }
    // ---------------- pelvis follows the supporting feet
    let sup = lerp(gLo, gHi, 0.45) - rootY;
    if (nPlanted === 1 && swU >= 0) {
      const k = swU * swU * (3 - 2 * swU);
      sup = lerp(lerp(swG0, stG, 0.5), stG >= swG0 ? lerp(stG, Math.max(stG, gHi), 0.12) : lerp(stG, gLo, 0.35), k) - rootY;
    }
    if (!this.pelInit || this.snap) { this.pel = sup; this.pelInit = true; } else this.pel += (sup - this.pel) * expK(dt, PELVIS_RATE);
    if (Math.abs(this.pel) < 1e-5) this.pel = 0;
    dy += this.pel;
    // reach protection: never ask a leg to be longer than it is
    if (needIk || Math.abs(dy) > 1e-5) {
      needIk = true;
      const lim = (this.thigh + this.shin) * 0.996;
      let drop = 0;
      for (let i = 0; i < 2; i++) {
        const hj = rig.gp[this.bUp[i]], tg = tgt[i];
        const hxz = (tg.x - hj.x) ** 2 + (tg.z - hj.z) ** 2;
        const room = Math.sqrt(Math.max(lim * lim - hxz, 0.0001));
        const over = (hj.y + dy / S) - tg.y - room;
        if (over > drop) drop = over;
      }
      dy -= Math.min(drop * S, 0.075 * S);
    }
    if (Math.abs(dy) > 1e-5) rig.hips.y += dy / S;
    if (needIk) { rig.fk(); this.#legIk(0, tgt[0], qfd[0]); this.#legIk(1, tgt[1], qfd[1]); rig.fk(); }
    this.#spine(st, ctx, dt, ph);
    this.#faceFrame(st, ctx, dt, ph);
  }

  /** shift (metres along the foot's forward axis) that keeps a landing sole off a step edge */
  #edgeAdjust(ctx, lx, lz, fx, fz, fallback) {
    const S = this.S, heel = -0.075 * S, toe = 0.215 * S;
    const gh = this.#ground(ctx, lx + fx * heel, lz + fz * heel, fallback), gt = this.#ground(ctx, lx + fx * toe, lz + fz * toe, fallback);
    if (Math.abs(gt - gh) < 0.05) return 0;
    let lo = heel, hi = toe;
    for (let it = 0; it < 5; it++) { const mid = (lo + hi) * 0.5; if (Math.abs(this.#ground(ctx, lx + fx * mid, lz + fz * mid, fallback) - gh) < 0.05) lo = mid; else hi = mid; }
    const edge = (lo + hi) * 0.5;
    const fwdShift = edge - heel + 0.025 * S, backShift = edge - toe - 0.02 * S;
    if (gt > gh) return fwdShift < 0.13 * S ? fwdShift : backShift;
    return fwdShift < -backShift ? fwdShift : backShift;
  }

  /** two-bone leg IK toward the ankle target (skeleton space), keeping the animated knee direction and the wanted foot rotation */
  #legIk(i, tg, gqf) {
    const rig = this.rig, bu = this.bUp[i], bl = this.bLeg[i], bf = this.bFoot[i];
    const h = rig.gp[bu], kj = rig.gp[bl], aj = rig.gp[bf];
    const v = v1.subVectors(tg, h);
    let d = v.length();
    if (d < 1e-4) return;
    const dirn = v.divideScalar(d);
    const l1 = this.thigh, l2 = this.shin;
    d = clamp(d, Math.abs(l1 - l2) + 0.002, (l1 + l2) * 0.9995);
    const ca = clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1), sa = Math.sqrt(1 - ca * ca);
    const pole = v2.subVectors(kj, h);
    pole.addScaledVector(dirn, -pole.dot(dirn));
    if (pole.lengthSq() < 1e-8) { pole.copy(FWD).applyQuaternion(rig.gq[this.bHips]); pole.addScaledVector(dirn, -pole.dot(dirn)); }
    pole.normalize();
    const kn = v3.copy(h).addScaledVector(dirn, l1 * ca).addScaledVector(pole, l1 * sa);
    const an = v4.copy(h).addScaledVector(dirn, d);
    const d0 = v5.subVectors(kj, h).normalize(), d1 = v6.subVectors(kn, h).normalize();
    arc(q2, d0, d1);
    const gqu = q3.multiplyQuaternions(q2, rig.gq[bu]);
    d0.subVectors(aj, kj).normalize().applyQuaternion(q2); d1.subVectors(an, kn).normalize();
    arc(q4, d0, d1);
    const gql = q5.multiplyQuaternions(q2, rig.gq[bl]).premultiply(q4);
    rig.q[bu].copy(rig.gq[this.bHips]).invert().multiply(gqu).normalize();
    rig.q[bl].copy(gqu).invert().multiply(gql).normalize();
    rig.q[bf].copy(gql).invert().multiply(gqfTmp.copy(gqf)).normalize();
  }

  // ------------------------------------------------------------------------------------------------ spine chain: gaze + breathing
  #spine(st, ctx, dt, ph) {
    const rig = this.rig, S = this.S;
    const gHd = rig.gq[this.bHead];
    // animated head (before the procedural layer): where does the clip point it?
    const hq = q1.copy(gHd).multiply(this.rqHeadInv);
    const hf = v1.copy(FWD).applyQuaternion(hq);
    const ay = Math.atan2(hf.x, hf.z), ap = Math.asin(clamp(hf.y, -1, 1));
    const headC = v2.set(0, 0.105, 0.01).applyQuaternion(hq).add(rig.gp[this.bHead]).multiplyScalar(S);     // actor-local metres
    this.#gaze(st, ctx, dt, ph, ay, ap, headC);
    // breathing (personal rate; deeper right after exertion / emotion)
    const br = Math.sin(this.now * TAU * this.trBreathRate + this.trBreathPhase);
    let bamp = 1;
    if (ph === 'mic' || ph === 'react' || ph === 'hear') bamp = 1.5; else if (ph === 'walk') bamp = 0.4;
    if (ctx.breath) bamp *= ctx.breath;
    const yw = this.by, pt = this.bp + (ctx.nodPitch || 0);
    const hd = ay + this.by;
    const right = v3.set(Math.cos(hd), 0, -Math.sin(hd));
    const lean = ph === 'sit' || ph === 'neighbor' ? this.trLean : 0;
    const pw = ctx.pose?.w || 0;
    this.poseW = pw;
    const poseTurn = pw ? (ctx.pose.turn || 0) * Math.PI / 180 * pw : 0;
    // distribute: yaw about the actor's up axis, pitch about the right axis of the look heading
    this.#chain(this.bSpine1, this.bSpine, yw * 0.08 - poseTurn * 0.5, X, 0.011 * br * bamp + lean);
    this.#chain(this.bSpine2, this.bSpine1, yw * 0.14 - poseTurn * 0.5, right, -pt * 0.10 - 0.016 * br * bamp);
    this.#chain(this.bNeck, this.bSpine2, yw * 0.30 + poseTurn * 0.4, right, -pt * 0.35 + 0.006 * br * bamp);
    this.#chain(this.bHead, this.bNeck, yw * 0.48 + poseTurn * 0.6, right, -pt * 0.55 - (pw ? (ctx.pose.chin || 0) * Math.PI / 180 * pw : 0));
    let tilt = ph === 'sit' || ph === 'stand' || ph === 'mic' || ph === 'neighbor' ? this.trHeadTilt : 0;
    if (pw) tilt = lerp(tilt, -(ctx.pose.tilt || 0) * Math.PI / 180, pw);
    if (ctx.headRoll) tilt += ctx.headRoll;
    if (tilt !== 0) {
      q2.copy(rig.gq[this.bNeck]).invert();
      q3.setFromAxisAngle(v4.copy(FWD).applyQuaternion(q2), tilt);
      rig.q[this.bHead].premultiply(q3);
    }
    // shoulders rise with the breath
    const el = 0.014 * br * bamp;
    q2.copy(rig.gq[this.bSpine2]).invert();
    const ax = v4.copy(FWD).applyQuaternion(q2);
    rig.q[this.bShL].premultiply(q3.setFromAxisAngle(ax, el));
    rig.q[this.bShR].premultiply(q3.setFromAxisAngle(ax, -el));
    // long garments / cloaks: carry the hanging arms a little away from the cloth
    let wantOut = 0;
    if ((this.long || this.cloak) && (ph === 'walk' || ph === 'stand' || ph === 'react' || ph === 'standUp') && !this.handsFront && !ctx.cup) wantOut = this.cloak ? 0.10 : 0.05;
    this.armOut += (wantOut - this.armOut) * expK(dt, 6);
    if (this.armOut > 0.002) {
      q4.multiplyQuaternions(rig.gq[this.bSpine2], rig.q[this.bShL]).invert();
      rig.q[this.bArmL].premultiply(q3.setFromAxisAngle(v5.copy(FWD).applyQuaternion(q4), this.armOut));
      q4.multiplyQuaternions(rig.gq[this.bSpine2], rig.q[this.bShR]).invert();
      rig.q[this.bArmR].premultiply(q3.setFromAxisAngle(v5.copy(FWD).applyQuaternion(q4), -this.armOut));
    }
    // eyes (parallel gaze; local = Rhead^-1 * E * Reye)
    if (this.bEyeL >= 0 && this.bEyeR >= 0) {
      q2.setFromAxisAngle(UP, this.ey + this.sacY).multiply(q3.setFromAxisAngle(X, -(this.ep + this.sacP))).premultiply(this.rqHeadInv);
      rig.q[this.bEyeL].multiplyQuaternions(q2, this.rqEyeL);
      rig.q[this.bEyeR].multiplyQuaternions(q2, this.rqEyeR);
    }
    rig.fk(this.bSpine1);
    // head and chest in the world (after the procedural layer)
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    v1.set(0, 0.105, 0.01).applyQuaternion(q1.copy(rig.gq[this.bHead]).multiply(this.rqHeadInv)).add(rig.gp[this.bHead]).multiplyScalar(S);
    this.headWorld.set(this.pos.x + v1.x * cy + v1.z * sy, this.pos.y + v1.y, this.pos.z - v1.x * sy + v1.z * cy);
    v1.copy(rig.gp[this.bSpine2]).multiplyScalar(S);
    this.chestWorld.set(this.pos.x + v1.x * cy + v1.z * sy, this.pos.y + v1.y, this.pos.z - v1.x * sy + v1.z * cy);
  }

  /** bone b turns by yawAng about the actor's up axis and by pitchAng about `axis` (both in skeleton space), on top of its pose */
  #chain(b, par, yawAng, axis, pitchAng) {
    const rig = this.rig, gPar = rig.gq[par];
    const inv = q2.copy(gPar).invert();
    q3.setFromAxisAngle(v4.copy(UP).applyQuaternion(inv), yawAng);
    q4.setFromAxisAngle(v4.copy(axis).applyQuaternion(inv), pitchAng);
    rig.q[b].premultiply(q4).premultiply(q3);
    rig.gq[b].multiplyQuaternions(gPar, rig.q[b]);
  }

  /** world point → actor-local metres */
  toLocal(p, out) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), x = p.x - this.pos.x, z = p.z - this.pos.z;
    return out.set(x * cy - z * sy, p.y - this.pos.y, x * sy + z * cy);
  }
  /** actor-local metres → world */
  toWorld(p, out) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), x = p.x, z = p.z;
    return out.set(this.pos.x + x * cy + z * sy, this.pos.y + p.y, this.pos.z - x * sy + z * cy);
  }

  #gaze(st, ctx, dt, ph, ay, ap, headC) {
    const S = this.S;
    let has = false, w = 1, aimClip = this.aimClip, hw = 1;
    const tgt = v3;
    if (ph === 'neighbor' && st.lookAt) {
      const tt = (st.t || 0) - (st.delay || 0);
      if (tt > 0) { const ra = st.riseAt ?? 1; tgt.copy(st.lookAt); tgt.y += 0.5 * smoothstep(ra, ra + 1.2, tt); has = true; }
    }
    if (!has && ctx.lookAt) { tgt.copy(ctx.lookAt); has = true; w = ctx.lookW ?? 1; }
    const cu = this.cur[0];
    if (ph === 'standUp' || ph === 'sitDown') w *= 0.45;
    else if (cu === 'mic_thanks') w *= 0.5;
    else if (ph === 'walk') w *= 0.7;
    // a seat performance says where the EYES are (track: kind + how much the head goes along)
    const gz = (this.tracks[this.pfClip] || this.tracks[PERF_ALIAS[this.pfClip]])?.gaze;
    const pf = this.pfNow === this.now && !!gz && !ctx.cup?.clip;
    if (pf) {
      let kind = 0;
      for (const row of gz) { if (this.pfT < row[0]) break; kind = row[1]; hw = row[2]; }
      has = true; aimClip = true; w = 1;
      const L = v4;
      switch (kind) {
        case GAZE_STAGE: if (ctx.stage) tgt.copy(ctx.stage); else this.toWorld(L.set(0, 1.6, 9), tgt); break;
        case GAZE_HOSTS: if (ctx.hosts || ctx.stage) tgt.copy(ctx.hosts || ctx.stage); else this.toWorld(L.set(0, 1.6, 9), tgt); break;
        case GAZE_NB: this.toWorld(L.set(this.pfSide * 0.64, 1.18, 0.06), tgt); break;
        case GAZE_DOWN: this.toWorld(L.set(0.04, 0.50 * S, 0.50), tgt); break;
        case GAZE_ROOM: this.toWorld(L.set(0, 1.50 * S, 9), tgt); break;
        case GAZE_ROOM_L: this.toWorld(L.set(4, 1.35 * S, 7), tgt); break;
        case GAZE_ROOM_R: this.toWorld(L.set(-4, 1.35 * S, 7), tgt); break;
        case GAZE_BALCONY: this.toWorld(L.set(this.pfSide * 3, 5.2, -3.5), tgt); break;
        case GAZE_UP: this.toWorld(L.set(0, 4, 2), tgt); break;
        default: has = false;
      }
    }
    // reference direction the clip gives the head (slow for posture, instant for clips that aim by themselves)
    const kf = aimClip || this.snap ? 1 : expK(dt, 1.2);
    this.ayRef += angleDiff(this.ayRef, ay) * kf;
    this.apRef += (ap - this.apRef) * (this.snap ? 1 : expK(dt, 0.8));
    let wantY = 0, wantP = 0;
    if (has) {
      const v = this.toLocal(tgt, v4).sub(headC);
      wantY = clamp(angleDiff(this.ayRef, Math.atan2(v.x, v.z)), -LOOK_MAX_YAW, LOOK_MAX_YAW) * w;
      wantP = clamp(Math.atan2(v.y, Math.hypot(v.x, v.z)) - this.apRef, -LOOK_MAX_PITCH, LOOK_MAX_PITCH) * w;
    }
    // idle life: seated, now and then a glance to a neighbour (the listening style says how often); at the mic, changes of eye-line
    if (ph === 'sit' && !pf) {
      const li = this.style.listen;
      this.glanceT -= dt;
      if (this.glanceT <= 0) {
        this.glanceT = li.glance * (0.6 + this.rnd() * 0.8);
        if (this.rnd() > 0.2) { this.glanceLeft = 1.2 + this.rnd() * 1.4; this.glanceYaw = (ctx.nbSide ? ctx.nbSide : this.rnd() > 0.5 ? 1 : -1) * 0.55 * (0.6 + this.rnd() * 0.6); }
      }
      if (ctx.glance) { this.glanceLeft = 1.6; this.glanceYaw = ctx.glance; }
      if (this.glanceLeft > 0) { this.glanceLeft -= dt; wantY = this.glanceYaw; wantP = -0.04; }
      else if (has) { wantY *= li.attention; wantP *= li.attention; }
    } else if (!has && ph === 'mic') {
      this.gazeT -= dt;
      if (this.gazeT <= 0) {
        this.gazeT = 2.6 + this.rnd() * 4.2;
        const r = this.rnd();
        this.gazeYaw = r < 0.34 ? 0 : (0.30 + this.rnd() * 0.2) * (r < 0.67 ? 1 : -1);
        this.gazePitch = -0.03 - this.rnd() * 0.07;
      }
      wantY = this.gazeYaw; wantP = this.gazePitch;
    }
    if (ctx.headYaw) wantY += ctx.headYaw;
    // a big change of gaze starts with a blink; eyes go first, head and spine follow
    if (Math.abs(wantY - this.lookPrevWant) > 0.45 && this.now - this.blinkAt > 0.5) { this.blinkAt = this.now + 0.03; this.blinkLen = 0.12; }
    this.lookPrevWant = wantY;
    let byT = wantY - clamp(wantY, -EYE_COMFORT, EYE_COMFORT) * 0.85;
    let bpT = wantP - clamp(wantP, -EYE_COMFORT * 0.6, EYE_COMFORT * 0.6) * 0.8;
    bpT *= 1 - 0.5 * Math.min(1, Math.abs(byT) / 1.2);
    if (pf) { byT *= hw; bpT *= hw; }
    if (this.snap) { this.by = byT; this.bp = bpT; this.bvy = this.bvp = 0; } else {
      const om = HEAD_OMEGA, steps = dt > 0.02 ? 2 : 1, h = dt / steps;
      for (let s = 0; s < steps; s++) {
        this.bvy += (om * om * (byT - this.by) - 2 * HEAD_ZETA * om * this.bvy) * h;
        this.bvy = clamp(this.bvy, -HEAD_VMAX_YAW, HEAD_VMAX_YAW); this.by += this.bvy * h;
        this.bvp += (om * om * (bpT - this.bp) - 2 * HEAD_ZETA * om * this.bvp) * h;
        this.bvp = clamp(this.bvp, -HEAD_VMAX_PITCH, HEAD_VMAX_PITCH); this.bp += this.bvp * h;
      }
    }
    const ke = this.snap ? 1 : expK(dt, EYE_RATE);
    this.ey += (clamp(wantY - this.by, -EYE_MAX_YAW, EYE_MAX_YAW) - this.ey) * ke;
    this.ep += (clamp(wantP - this.bp, -EYE_MAX_PITCH, EYE_MAX_PITCH) - this.ep) * ke;
    // saccades: small jumps around the target, larger ones bring a blink
    if (pf) {
      const hk = Math.imul(Math.floor(this.pfT * 2.4) * 7919 + this.pfSeed, 2654435761) >>> 0;
      this.sacY = ((hk & 0xff) / 255 - 0.5) * 0.08; this.sacP = (((hk >> 8) & 0xff) / 255 - 0.5) * 0.035;
      return;
    }
    this.sacT -= dt;
    if (this.sacT <= 0) {
      this.sacT = 0.35 + this.rnd() * (ctx.talking ? 1.4 : 2.4);
      const big = this.rnd() < 0.15;
      this.sacY = (this.rnd() - 0.5) * (big ? 0.36 : 0.11); this.sacP = (this.rnd() - 0.5) * (big ? 0.16 : 0.05);
      if (big && this.rnd() < 0.6 && this.now - this.blinkAt > 0.6) { this.blinkAt = this.now; this.blinkLen = 0.12; }
    }
  }

  // ------------------------------------------------------------------------------------------------ face
  #faceFrame(st, ctx, dt, ph) {
    const t = st.t || 0;
    let smile = 0.12, wide = 0, brow = 0, furrow = 0, jaw = 0, mo = 0, me = 0, mc = 0, fv = 0;
    const cu = this.cur[0];
    switch (ph) {
      case 'hear': wide = 0.75 * smoothstep(0.1, 0.3, t) * (1 - 0.4 * smoothstep(0.9, 1.5, t)); brow = 0.9 * smoothstep(0.08, 0.3, t); jaw = 0.35 * smoothstep(0.15, 0.35, t) * (1 - 0.6 * smoothstep(0.7, 1.2, t)); mo = 0.5 * jaw; smile = 0.15 + 0.6 * smoothstep(0.55, 1.2, t); break;
      case 'neighbor': { const tt = t - (st.delay || 0); if (tt > 0) { brow = 0.7 * smoothstep(0, 0.25, tt) * (1 - 0.5 * smoothstep(1.5, 3, tt)); wide = 0.45 * smoothstep(0, 0.2, tt) * (1 - smoothstep(1.2, 2, tt)); jaw = 0.3 * smoothstep(0.05, 0.25, tt) * (1 - smoothstep(0.7, 1.1, tt)); smile = 0.25 + 0.6 * smoothstep(0.2, 0.8, tt); } break; }
      case 'standUp': smile = 0.6; brow = 0.4; break;
      case 'react': smile = 0.78; brow = 0.3; break;
      case 'walk': smile = ctx.walkSmile ?? 0.3; break;
      case 'sitDown': smile = 0.3; break;
      case 'mic': smile = ctx.talking ? 0.3 : 0.36 + 0.12 * Math.max(0, Math.sin(this.now * 0.09 + 1)); break;
      default:
    }
    if (cu.includes('clap')) smile = Math.max(smile, 0.34 + 0.3 * ((ph === 'stand' ? this.style.clapStanding.warm : this.style.clapSeated.warm) ?? 0.8));
    if (ctx.warm && (ph === 'sit' || ph === 'neighbor')) smile = Math.max(smile, ctx.warm);
    // a seat performance carries its own face (track, a function of the performance clock); so do the trophy clips
    let ftr = this.pfNow === this.now ? this.tracks[this.pfClip] || this.tracks[PERF_ALIAS[this.pfClip]] : null;
    let fT = this.pfT;
    if (ctx.cup?.clip && this.tracks[ctx.cup.clip]) { ftr = this.tracks[ctx.cup.clip]; fT = ctx.cup.t || 0; }
    const pf = !!ftr?.face;
    let lids = 0;
    if (pf) {
      const fk = ftr.face;
      let ka = fk[0], kb = fk[fk.length - 1];
      for (const row of fk) { if (row[0] <= fT) ka = row; else { kb = row; break; } }
      if (kb[0] < ka[0]) kb = ka;
      let u = kb[0] <= ka[0] ? 0 : clamp((fT - ka[0]) / (kb[0] - ka[0]), 0, 1);
      u = u * u * (3 - 2 * u);
      smile = lerp(ka[1], kb[1], u); wide = lerp(ka[2], kb[2], u); brow = lerp(ka[3], kb[3], u); furrow = lerp(ka[4], kb[4], u);
      jaw = lerp(ka[5], kb[5], u); mo = lerp(ka[6], kb[6], u); lids = lerp(ka[7], kb[7], u);
    }
    if (this.glanceLeft > 0) smile = Math.max(smile, 0.3);
    // the official photo
    const pw = this.poseW;
    if (pw) { smile = lerp(smile, ctx.pose.smile ?? 0.45, pw); brow = lerp(brow, ctx.pose.brow ?? 0, pw); wide *= 1 - pw; jaw *= 1 - pw; }
    // speech: the five mouth shapes come from the recording's own track (ctx.mouth), nothing is invented here
    const m = ctx.talking ? ctx.mouth : null;
    if (m) {
      jaw = Math.max(jaw * 0.3, m.jawOpen || 0); mo = m.mouthO || 0; me = m.mouthE || 0; mc = m.mouthClose || 0; fv = m.mouthFV || 0;
      smile *= 0.7 * (1 - 0.6 * mc);
      brow = Math.max(brow, ctx.browAccent || 0);
    }
    // blink
    this.blinkT -= dt;
    if (this.blinkT < 0) {
      this.blinkT = (2.2 + this.rnd() * 4) * this.trBlink * (ctx.blinkRate ? 1 / ctx.blinkRate : 1);
      this.blinkAt = this.now; this.blinkLen = 0.11 + this.rnd() * 0.06;
      if (this.rnd() < 0.15) this.blinkT = 0.3;
    }
    const bt = this.now - this.blinkAt;
    let blink = 0;
    if (bt >= 0 && bt < this.blinkLen * 2.2) { const close = this.blinkLen * 0.8; blink = bt < close ? smoothstep(0, close, bt) : 1 - smoothstep(close, this.blinkLen * 2.2, bt); }
    if (pf) {
      blink = lids;
      for (const b0 of ftr.blinks || []) { const bd = fT - b0; if (bd >= 0 && bd < 0.26) blink = Math.max(blink, bd < 0.07 ? smoothstep(0, 0.07, bd) : 1 - smoothstep(0.09, 0.26, bd)); }
      this.blinkT = Math.max(this.blinkT, 0.7);
    }
    blink = Math.max(blink, clamp(-(this.ep + this.bp * 0.3) * 0.5, 0, 0.25));
    const T = this.ftgt, F = this.face;
    T[S_WIDE] = wide; T[S_BROW] = brow; T[S_FURROW] = furrow; T[S_SMILE] = smile; T[S_JAW] = jaw; T[S_O] = mo; T[S_E] = me; T[S_CLOSE] = mc; T[S_FV] = fv;
    const k = this.snap ? 1 : expK(dt, FACE_RATE);
    F[S_BLINK] = blink;
    for (let s = 1; s < 5; s++) F[s] += (T[s] - F[s]) * k;
    if (m) { for (let s = 5; s < 10; s++) F[s] = T[s]; }        // the lip-sync engine already blends between shapes
    else for (let s = 5; s < 10; s++) F[s] += (T[s] - F[s]) * k;
  }
}
const gqfTmp = new Quaternion();
