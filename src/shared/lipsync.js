// v4.8 — the mouth engine: speech → the five mouth shape keys, for the website's «تجربة الكلام» and for the ceremony.
//
// Pure ES module: no DOM, no Node API, no dependency except the motion catalog beside it (the site carries a verbatim
// copy of both files). Everything is a pure function of its input; nothing here plays or loads audio.
//
//   trackFromCues(cues, { duration })   timed visemes (`<audio>.visemes.json`.cues) → track
//   analyse(pcm, sampleRate)            audio alone (Float32Array, mono, −1…1) → the same kind of track
//   sample(track, t, style?)            → { jawOpen, mouthO, mouthE, mouthClose, mouthFV, energy, phrase } at second t
//   phraseEvents(track)                 → [{ t, type: 'phrase' | 'emphasis', phrase, strength }] for nods, brows, gestures
//   new Live({ sampleRate })            the same output for a stream, without look-ahead (feedPcm / feedSpectrum / feedSnapshot)
//   rest()                              the mouth at rest (what a paused or stopped speech shows)
//
// HOW A TRACK IS BUILT (both sources end in the same cue list, so there is one co-articulation model)
//   * A cue = [t, visemeId, gain?]: the moment a sound starts; it lasts until the next cue. `sil` = pause / end.
//     `gain` (optional, 0…1.5, default 1) is how strongly the shape is made; the audio analysis writes it from loudness.
//   * Vowel layer (jawOpen, mouthO, mouthE): every cue has a target from `VISEMES`; neighbours blend over the catalog's
//     `out` / `in` times, the blend starting a little BEFORE the sound (articulators anticipate). Consonants whose jaw
//     is free (ك ق ح ع ه ر) take part of their neighbouring vowels' opening and lip shape, so the jaw does not snap shut
//     and open again on every consonant. A cue shorter than 35 ms is merged into its neighbour. The jaw is then held
//     under a speed limit (the largest curve below the target that never moves faster than JAW_RATE): a vowel too short
//     to be reached is simply not reached — no machine-gun flapping.
//   * Closures (visemes with a `hold`: م ب → mouthClose, ف → mouthFV) are a layer on top with absolute priority: the
//     shape starts `lead` before its sound, is complete after `in`, stays complete until the next sound starts — and
//     never less than `hold` — then releases over `out`. While it is complete the weights ARE the closure's weights
//     (jaw shut, lips pressed), whatever the neighbours are.
//   * `sil` has no shape: the mouth settles to rest in a pause and after the last sound.
//   * The delivery style (`OPTIONS.speech[i]`, or `{ jaw }`, or a number) only scales how far the jaw and lips go.
//     Timing always follows the recording; closures are never scaled.
//
// TIME: `sample` is a pure function of the playback position. Pause → show `rest()`; resume / seek → call `sample`
// with the new position; nothing has to be reset. `Live` has state: call `reset()` on pause / seek / source change.

import { VISEMES, MOUTH_SHAPES } from './motionCatalog.js';

export const LIPSYNC_VERSION = 1;
/** Frames per second of a baked track (5 ms: fine enough for a 60 ms closure hold). */
export const TRACK_FPS = 200;

const K = MOUTH_SHAPES.length;
const JAW = MOUTH_SHAPES.indexOf('jawOpen');
const RND = MOUTH_SHAPES.indexOf('mouthO');
const WIDE = MOUTH_SHAPES.indexOf('mouthE');

/** The numbers that shape the motion (seconds, weight units per second). */
export const TUNING = Object.freeze({
  minCue: 0.035,        // a shorter non-closure cue is merged into its neighbour
  anticipate: 0.4,      // share of a blend that happens before the sound starts
  jawRate: 6.5,         // top speed of the jaw in the vowel layer (0.72 → 0 in about 110 ms)
  lipRate: 10,          // top speed of rounding / spreading
  jawRateMax: 10,       // top speed of the jaw once closures are applied (a bilabial release is quick)
  releaseLead: 0.01,    // a closure starts to release this long before the next sound
  tail: 0.3,            // baked after `duration` so the last shape can blend out
  phraseGap: 0.22,      // a silence at least this long separates two phrases
  shortVowel: 0.62,     // a vowel of 60 ms or less opens this share of its shape; 130 ms or more opens all of it
  freeJaw: 0.55,        // how far a jaw-free consonant (ك ق ح ع ه ر) follows the opening of its neighbouring vowels
  boundJaw: 0.3,        // the same for the other consonants (the tongue tip needs the jaw high)
  glideJaw: 0.45,       // the same for a short و / ي between two other vowels
  restBy: 0.15,         // the mouth is at rest this long after the last sound (asserted by the tests)
});

const VOWELS = new Set(['aa', 'ih', 'ou']);
const FREE_JAW = new Set(['kk', 'HH', 'RR']);
const isClosure = (id) => VISEMES[id].hold > 0;
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const smooth = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** The mouth at rest. */
export function rest(out = {}) {
  for (let k = 0; k < K; k++) out[MOUTH_SHAPES[k]] = 0;
  out.energy = 0; out.phrase = -1;
  return out;
}

// ------------------------------------------------------------------------------------------------ cues → segments
function segmentsFromCues(cues, durationIn) {
  const list = [];
  for (const c of cues || []) {
    let t, id, g;
    if (Array.isArray(c)) { t = c[0]; id = c[1]; g = c[2]; } else if (c && typeof c === 'object') { t = c.t; id = c.id; g = c.gain; } else continue;
    t = Number(t);
    if (!Number.isFinite(t) || !Object.prototype.hasOwnProperty.call(VISEMES, id)) continue;   // an unknown shape: the previous one goes on
    list.push({ t: Math.max(0, t), id, g: g == null || !Number.isFinite(Number(g)) ? 1 : clamp(Number(g), 0, 1.5) });
  }
  list.sort((a, b) => a.t - b.t);
  let duration = Number(durationIn);
  if (!Number.isFinite(duration) || duration <= 0) {
    const last = list[list.length - 1];
    duration = last ? last.t + (last.id === 'sil' ? 0.2 : 0.4) : 0;
  }
  let segs = [];
  if (!list.length || list[0].t > 0) segs.push({ t0: 0, t1: list.length ? Math.min(list[0].t, duration) : duration, id: 'sil', g: 1 });
  for (let i = 0; i < list.length; i++) {
    const t0 = Math.min(list[i].t, duration), t1 = Math.min(i + 1 < list.length ? list[i + 1].t : duration, duration);
    if (t1 - t0 > 1e-6) segs.push({ t0, t1, id: list[i].id, g: list[i].g });
  }
  const joinSame = (a) => {
    const o = [];
    for (const s of a) {
      const p = o[o.length - 1];
      if (p && p.id === s.id && Math.abs(p.t1 - s.t0) < 1e-6) { p.g = (p.g * (p.t1 - p.t0) + s.g * (s.t1 - s.t0)) / (s.t1 - p.t0); p.t1 = s.t1; } else o.push({ ...s });
    }
    return o;
  };
  segs = joinSame(segs);
  // very short cues: a closure is never dropped (it gets its hold); anything else gives its time to a neighbour
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (isClosure(s.id) || s.t1 - s.t0 >= TUNING.minCue || segs.length === 1) continue;
    const p = segs[i - 1], n = segs[i + 1];
    if (p && !isClosure(p.id) && (p.id !== 'sil' || !n)) p.t1 = s.t1;
    else if (n) n.t0 = s.t0;
    else if (p) p.t1 = s.t1;
    segs.splice(i, 1); i--;
  }
  segs = joinSame(segs);
  if (!segs.length || segs[segs.length - 1].id !== 'sil' || segs[segs.length - 1].t1 < duration + TUNING.tail) {
    const lastEnd = segs.length ? segs[segs.length - 1].t1 : 0;
    if (segs.length && segs[segs.length - 1].id === 'sil') segs[segs.length - 1].t1 = duration + TUNING.tail;
    else segs.push({ t0: lastEnd, t1: duration + TUNING.tail, id: 'sil', g: 1 });
  }
  for (const s of segs) s.v = VISEMES[s.id];
  return { segs, duration };
}

/**
 * What the vowel layer aims at during each segment (jaw, round, wide).
 * Co-articulation: a short vowel is not opened fully; a consonant follows the opening of the vowels around it (a lot
 * when its jaw is free, a little when the tongue tip needs the jaw high); a glide between two other vowels (the و of
 * «تَوَقَّعت») does the same; lips keep a rounding / spreading that both neighbours share and anticipate the next one.
 */
function vowelTargets(segs) {
  for (const s of segs) {
    const w = s.v.w, g = s.id === 'sil' ? 0 : s.g, dur = s.t1 - s.t0;
    const reach = VOWELS.has(s.id) ? clamp(TUNING.shortVowel + (1 - TUNING.shortVowel) * (dur - 0.06) / 0.07, TUNING.shortVowel, 1) : 1;
    s.base = [w[JAW] * g * reach, w[RND] * g, w[WIDE] * g];
  }
  const near = (i, step) => {                       // the vowel next to segment i in one direction, within the same flow of speech
    for (let j = i + step, hops = 0; j >= 0 && j < segs.length && hops < 2; j += step, hops++) {
      if (segs[j].id === 'sil') return null;
      if (VOWELS.has(segs[j].id)) return segs[j];
    }
    return null;
  };
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    let [jaw, o, e] = s.base;
    const vowel = VOWELS.has(s.id);
    if (s.id !== 'sil' && !isClosure(s.id)) {
      const a = near(i, -1), b = near(i, 1);
      const glide = vowel && s.t1 - s.t0 < 0.11 && a && b && a === segs[i - 1] && b === segs[i + 1] && a.id !== s.id && b.id !== s.id;
      if (!vowel || glide) {
        const js = [a, b].filter(Boolean).map((x) => x.base[0]);
        const mix = glide ? TUNING.glideJaw : FREE_JAW.has(s.id) ? TUNING.freeJaw : TUNING.boundJaw;
        if (js.length) jaw += (js.reduce((p, c) => p + c, 0) / js.length - jaw) * mix;
      }
      if (!vowel) {
        for (const k of [RND, WIDE]) {
          const pa = a ? a.base[k] : 0, pb = b ? b.base[k] : 0;
          const carry = Math.max(0.6 * Math.min(pa, pb), 0.35 * pb);
          if (k === RND) o = Math.max(o, carry); else e = Math.max(e, carry);
        }
      }
    }
    s.tgt = [jaw, o, e];
  }
}

function bake(segs, duration, energyIn, energyFps) {
  const fps = TRACK_FPS, dt = 1 / fps;
  const n = Math.ceil((duration + TUNING.tail) * fps) + 1;
  const w = new Float32Array(n * K);
  const energy = new Float32Array(n);
  vowelTargets(segs);
  // --- the blend into each segment: [s0, s1], centred a little before its sound
  for (let j = 0; j < segs.length; j++) {
    const s = segs[j];
    if (j === 0) { s.s0 = -Infinity; s.s1 = -Infinity; continue; }
    const d = Math.max(0.02, 0.5 * (segs[j - 1].v.out + s.v.in));
    s.s0 = s.t0 - s.v.lead - TUNING.anticipate * d; s.s1 = s.s0 + d;
  }
  const S = (j, t) => (j <= 0 ? 1 : j >= segs.length ? 0 : smooth((t - segs[j].s0) / (segs[j].s1 - segs[j].s0)));
  const loud = (s) => (s.id === 'sil' ? 0 : isClosure(s.id) ? 0.3 : VOWELS.has(s.id) ? Math.min(1, s.g) : 0.55 * Math.min(1, s.g));
  let p = 0;
  for (let i = 0; i < n; i++) {
    const t = i * dt;
    while (p < segs.length - 1 && t >= segs[p].t1) p++;
    let sum = 0, a = 0, b = 0, c = 0;
    for (let j = Math.max(0, p - 3); j <= Math.min(segs.length - 1, p + 3); j++) {
      const wj = S(j, t) * (1 - S(j + 1, t));
      if (wj <= 0) continue;
      const g = segs[j].tgt;
      sum += wj; a += wj * g[0]; b += wj * g[1]; c += wj * g[2];
    }
    if (sum < 1e-6) { const g = segs[p].tgt; a = g[0]; b = g[1]; c = g[2]; sum = 1; }
    w[i * K + JAW] = a / sum; w[i * K + RND] = b / sum; w[i * K + WIDE] = c / sum;
    energy[i] = loud(segs[p]);
  }
  // --- speed limit: the largest curve under the target that never moves faster than `rate`
  const limit = (k, rate) => {
    const step = rate * dt;
    for (let i = 1; i < n; i++) { const m = w[(i - 1) * K + k] + step; if (w[i * K + k] > m) w[i * K + k] = m; }
    for (let i = n - 2; i >= 0; i--) { const m = w[(i + 1) * K + k] + step; if (w[i * K + k] > m) w[i * K + k] = m; }
  };
  limit(JAW, TUNING.jawRate); limit(RND, TUNING.lipRate); limit(WIDE, TUNING.lipRate);
  // --- closures on top: reached, held, released
  const cs = new Float32Array(n), ts = new Float32Array(n * K);
  for (let j = 0; j < segs.length; j++) {
    const s = segs[j];
    if (!isClosure(s.id) || s.g <= 0) continue;
    const a0 = s.t0 - s.v.lead, a1 = a0 + s.v.in;
    const r0 = Math.max(s.t1 - TUNING.releaseLead, a1 + s.v.hold), r1 = r0 + s.v.out;
    s.full = [a1, r0];
    const g = Math.min(1, s.g);
    for (let i = Math.max(0, Math.floor(a0 * fps)); i <= Math.min(n - 1, Math.ceil(r1 * fps)); i++) {
      const t = i * dt;
      const c = g * smooth((t - a0) / s.v.in) * (1 - smooth((t - r0) / s.v.out));
      if (c <= 0) continue;
      cs[i] += c;
      for (let k = 0; k < K; k++) ts[i * K + k] += c * s.v.w[k];
    }
  }
  for (let i = 0; i < n; i++) {
    if (cs[i] <= 0) continue;
    const c = Math.min(1, cs[i]);
    for (let k = 0; k < K; k++) w[i * K + k] = w[i * K + k] * (1 - c) + (ts[i * K + k] / cs[i]) * c;
  }
  // the jaw as a whole (vowels + closures) keeps a top speed too: it starts to close earlier instead of snapping
  limit(JAW, TUNING.jawRateMax);
  // --- loudness: from the audio when the analysis gives it, otherwise a plausible envelope from the cues
  if (energyIn && energyIn.length) {
    for (let i = 0; i < n; i++) {
      const x = i * dt * energyFps, i0 = Math.floor(x);
      const e0 = i0 < energyIn.length ? energyIn[i0] : 0, e1 = i0 + 1 < energyIn.length ? energyIn[i0 + 1] : 0;
      energy[i] = e0 + (e1 - e0) * (x - i0);
    }
  } else {
    const r = Math.round(0.03 * fps);
    for (let pass = 0; pass < 2; pass++) {
      const src = Float32Array.from(energy);
      let acc = 0;
      for (let i = -r; i < n + r; i++) {
        if (i + r < n) acc += src[i + r];
        if (i - r - 1 >= 0) acc -= src[i - r - 1];
        if (i >= 0 && i < n) energy[i] = acc / (2 * r + 1);
      }
    }
  }
  return { n, w, energy };
}

function phrasesOf(segs) {
  const out = [];
  let cur = null;
  for (const s of segs) {
    if (s.id === 'sil') {
      if (cur && s.t1 - s.t0 >= TUNING.phraseGap) { out.push(cur); cur = null; }
      continue;
    }
    if (!cur) cur = { index: out.length, t0: s.t0, t1: s.t1 }; else cur.t1 = s.t1;
  }
  if (cur) out.push(cur);
  return out;
}

function makeTrack(cues, duration, source, energyIn, energyFps) {
  const { segs, duration: d } = segmentsFromCues(cues, duration);
  const baked = bake(segs, d, energyIn, energyFps);
  return {
    format: 'awards-lipsync-track', version: LIPSYNC_VERSION, source, duration: d, fps: TRACK_FPS, frames: baked.n,
    shapes: MOUTH_SHAPES, weights: baked.w, energy: baked.energy,
    cues: segs.map((s) => ({ t: s.t0, end: s.t1, id: s.id, gain: s.g, full: s.full || null })),
    phrases: phrasesOf(segs),
  };
}

/**
 * Timed visemes → track.
 * @param {Array} cues  `[[t, id], …]` (or `[t, id, gain]`, or `{ t, id, gain }`), e.g. `visemes.json`.cues
 * @param {{ duration?: number }} [opts]  length of the recording in seconds (default: a little after the last cue)
 */
export function trackFromCues(cues, opts = {}) {
  return makeTrack(cues, opts.duration, 'cues');
}

/**
 * The mouth at playback position `t` (seconds).
 * @param track  from `trackFromCues` / `analyse`
 * @param style  the chosen delivery: a catalog speech option (`{ jaw }`) or a number; default 1
 * @returns {{ jawOpen:number, mouthO:number, mouthE:number, mouthClose:number, mouthFV:number, energy:number, phrase:number }}
 *          weights 0…1 · `energy` 0…1 loudness · `phrase` index of the phrase being spoken, −1 in a pause
 */
export function sample(track, t, style, out = {}) {
  if (!track || !(t >= 0) || !track.frames) return rest(out);
  const x = t * track.fps, i0 = Math.floor(x);
  if (i0 >= track.frames - 1) return rest(out);
  const f = x - i0, w = track.weights, a = i0 * K, b = a + K;
  const gain = styleGain(style);
  for (let k = 0; k < K; k++) {
    let v = w[a + k] + (w[b + k] - w[a + k]) * f;
    if (k === JAW || k === RND || k === WIDE) v *= gain;
    out[MOUTH_SHAPES[k]] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  out.energy = track.energy[i0] + (track.energy[i0 + 1] - track.energy[i0]) * f;
  out.phrase = -1;
  for (const p of track.phrases) if (t >= p.t0 && t < p.t1) { out.phrase = p.index; break; }
  return out;
}

function styleGain(style) {
  const g = typeof style === 'number' ? style : style && typeof style === 'object' ? style.jaw : 1;
  return Number.isFinite(g) ? clamp(g, 0.3, 1.5) : 1;
}

/**
 * Where a head nod, a brow accent or a hand gesture may land: the start of each phrase, and at most one or two
 * stressed vowels inside a long phrase — never every word.
 * @returns {Array<{ t:number, type:'phrase'|'emphasis', phrase:number, strength:number }>} sorted by time
 */
export function phraseEvents(track) {
  const ev = [];
  if (!track) return ev;
  let prevEnd = -Infinity;
  for (const p of track.phrases) {
    const pause = p.t0 - prevEnd;
    ev.push({ t: p.t0, type: 'phrase', phrase: p.index, strength: pause >= 0.5 ? 1 : 0.7 });
    prevEnd = p.t1;
    // stressed vowels: long and loud, not right at the phrase start, at least 1.2 s apart
    const cand = track.cues.filter((c) => VOWELS.has(c.id) && c.t >= p.t0 + 0.45 && c.t < p.t1)
      .map((c) => ({ t: c.t, score: Math.min(0.3, c.end - c.t) * c.gain * (c.id === 'aa' ? 1 : 0.8) }))
      .sort((a, b) => b.score - a.score);
    const max = p.t1 - p.t0 >= 2.4 ? 2 : p.t1 - p.t0 >= 1.1 ? 1 : 0;
    const picked = [];
    for (const c of cand) {
      if (picked.length >= max) break;
      if (picked.every((q) => Math.abs(q.t - c.t) >= 1.2)) picked.push(c);
    }
    const top = picked.length ? picked[0].score : 1;
    for (const c of picked) ev.push({ t: c.t, type: 'emphasis', phrase: p.index, strength: +(0.5 + 0.5 * (c.score / top)).toFixed(3) });
  }
  return ev.sort((a, b) => a.t - b.t);
}

// ================================================================================================ audio → features
// 10 ms frames. Per frame: the level (dBFS, mean square) and the level of seven bands that separate what the mouth
// needs to know: voice bar / nasal murmur (80–400 Hz), first formant (400–750, 750–1300), second formant
// (1300–2300), upper formants (2300–3500), and frication (3500–5000, 5000–8000).
export const FRAME_SECONDS = 0.01;
const BAND_EDGES = [80, 400, 750, 1300, 2300, 3500, 5000, 8000];
const NB = BAND_EDGES.length - 1;
const DB_FLOOR = -120;
const toDb = (p) => (p > 1e-12 ? 10 * Math.log10(p) : DB_FLOOR);

class Fft {
  constructor(n) {
    this.n = n;
    this.rev = new Uint32Array(n);
    const bits = Math.log2(n);
    for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); this.rev[i] = r; }
    this.cos = new Float64Array(n / 2); this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) { this.cos[i] = Math.cos((2 * Math.PI * i) / n); this.sin[i] = Math.sin((2 * Math.PI * i) / n); }
    this.re = new Float64Array(n); this.im = new Float64Array(n);
  }
  /** In: this.re filled with n real samples (already bit-reversed by `load`). Out: this.re / this.im. */
  run() {
    const { n, re, im, cos, sin } = this;
    for (let size = 2; size <= n; size <<= 1) {
      const half = size >> 1, step = n / size;
      for (let i = 0; i < n; i += size) {
        for (let j = 0, k = 0; j < half; j++, k += step) {
          const a = i + j, b = a + half;
          const tr = re[b] * cos[k] + im[b] * sin[k], ti = im[b] * cos[k] - re[b] * sin[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
  }
}

/** Turns windows of PCM (or an analyser's spectrum) into { db, bands[7] }. One instance per sample rate. */
class FrameAnalyser {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    let n = 256;
    while (n < sampleRate * 0.02) n <<= 1;          // 1024 at 44.1 / 48 kHz, 512 at 16 – 24 kHz
    this.size = n;
    this.fft = new Fft(n);
    this.window = new Float64Array(n);
    let ws = 0;
    for (let i = 0; i < n; i++) { this.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n); ws += this.window[i] * this.window[i]; }
    this.norm = 2 / (n * ws);                         // one-sided power → mean square of the windowed signal
    this.binEdges = bandBins(n / 2, sampleRate / 2);
    this.bands = new Float64Array(NB);
    this.db = DB_FLOOR;
  }
  /** `get(i)` returns sample i of the window (0 … size−1). */
  fromSamples(get) {
    const { fft, size, window } = this;
    for (let i = 0; i < size; i++) { fft.re[fft.rev[i]] = get(i) * window[i]; }
    fft.im.fill(0);
    fft.run();
    let total = 0;
    for (let b = 0; b < NB; b++) {
      let p = 0;
      for (let k = this.binEdges[b]; k < this.binEdges[b + 1]; k++) p += fft.re[k] * fft.re[k] + fft.im[k] * fft.im[k];
      p *= this.norm; total += p;
      this.bands[b] = toDb(p);
    }
    this.db = toDb(total);
    return this;
  }
}
function bandBins(bins, nyquist) {
  const e = new Uint32Array(NB + 1);
  for (let b = 0; b <= NB; b++) e[b] = Math.min(bins, Math.max(1, Math.round((BAND_EDGES[b] / nyquist) * bins)));
  return e;
}

/**
 * The features of a whole recording (exported for the calibration tool and the tests).
 * @returns {{ n:number, db:Float32Array, bands:Float32Array, nb:number }} `bands[i * nb + b]`, dBFS
 */
export function spectralFrames(pcm, sampleRate) {
  const fa = new FrameAnalyser(sampleRate);
  const hop = sampleRate * FRAME_SECONDS, half = fa.size / 2;
  const n = Math.max(0, Math.floor(pcm.length / hop));
  const db = new Float32Array(n), bands = new Float32Array(n * NB);
  const len = pcm.length;
  for (let i = 0; i < n; i++) {
    const start = Math.round((i + 0.5) * hop) - half;      // the window is centred on the middle of frame i
    fa.fromSamples((k) => { const j = start + k; return j >= 0 && j < len ? pcm[j] : 0; });
    db[i] = fa.db;
    for (let b = 0; b < NB; b++) bands[i * NB + b] = fa.bands[b];
  }
  return { n, db, bands, nb: NB };
}

// ================================================================================================ frame → kind of sound
// Thresholds in dB. They come from measuring the seven bands on phoneme-labelled Arabic speech (tools/v48/voice/calib:
// one synthetic male voice, so treat them as a first calibration — docs/v48/STATUS_voice.md has the measured accuracy).
export const ANALYSIS = Object.freeze({
  gate: 34,             // a frame this far below the speech level is silence
  minRefDb: -50,        // a recording whose speech level is below this (dBFS) is treated as having no speech at all
  floorDb: -66,         // nothing below this absolute level is ever a sound
  murmur: 18,           // voice bar / nasal: the 80–400 Hz band is this far above every other band
  labialMax: 3.0,       // …and it is a م / ب when (1300–2300 Hz) − (750–1300 Hz) is at most this; ن ل د are 5.5 or more
  labialNo: 5.5,
  voiced: 12,           // a vowel keeps its 80–400 Hz band within this of its strongest band (applause and hiss do not)
  open: 7,              // open vowel: first-formant bands within this of the voice band
  front: 8,             // front vowel (ي): upper formants this far above the 750–1300 Hz gap
  round: 10,            // rounded vowel (و): 750–1300 Hz this far above 1300–2300 Hz
  sibilant: 22,         // a hiss at most this far below the speech level is a س / ش; weaker is ف-like
  fricativeMin: 0.06,   // a weak hiss shorter than this is the burst of a stop, not a ف
  stopGap: 0.2,         // a silence shorter than this inside speech is a stop (ت ك ق), not a pause
  noiseMax: 0.32,       // a hiss longer than this is not a consonant (applause, air) and gets no shape
  murmurMax: 0.32,      // a hum longer than this is not a consonant either
});
const SND = { SIL: 0, AA: 1, IH: 2, OU: 3, MID: 4, MURMUR: 5, SS: 6, CH: 7, FF: 8, BREATH: 9 };   // from SS on: unvoiced
const SND_ID = ['sil', 'aa', 'ih', 'ou', 'HH', 'DD', 'SS', 'CH', 'FF', 'HH'];

/** One frame → SND.* . `b` = seven band levels (dB), `db` = frame level, `ref` = speech level. */
function classify(db, b, o, ref) {
  if (db < ref - ANALYSIS.gate || db < ANALYSIS.floorDb) return SND.SIL;
  const low = b[o], f1 = Math.max(b[o + 1], b[o + 2]), up = Math.max(b[o + 3], b[o + 4]), hiss = Math.max(b[o + 5], b[o + 6]);
  const rest = Math.max(f1, up, hiss);
  if (low - rest >= ANALYSIS.murmur) return SND.MURMUR;
  if (hiss > Math.max(low, f1) + 3 && hiss >= up - 2) {
    if (db < ref - ANALYSIS.sibilant) return SND.FF;
    return b[o + 6] >= b[o + 5] - 2 && b[o + 6] >= b[o + 4] ? SND.SS : SND.CH;
  }
  if (up > Math.max(low, f1) + 6 && b[o + 4] >= b[o + 3] && db >= ref - ANALYSIS.sibilant) return SND.CH;     // ش with little above 5 kHz
  if (low < rest - ANALYSIS.voiced) return hiss >= Math.max(f1, up) - 3 && db < ref - ANALYSIS.sibilant ? SND.FF : SND.BREATH;   // unvoiced: a flat weak hiss is ف-like, a formant-shaped one (ح خ) is open with no lips
  if (f1 - low >= -ANALYSIS.open) return SND.AA;
  if (up - b[o + 2] >= ANALYSIS.front) return SND.IH;
  if (b[o + 2] - b[o + 3] >= ANALYSIS.round || b[o + 1] - b[o + 3] >= ANALYSIS.round + 8) return SND.OU;
  return SND.MID;
}
const labialGain = (x32) => clamp((ANALYSIS.labialNo - x32) / (ANALYSIS.labialNo - ANALYSIS.labialMax), 0, 1);
const loudGain = (db, ref) => clamp(1 + (db - (ref - 4)) / 20, 0.4, 1.1);

/**
 * Audio alone → track (for a recording that has no `.visemes.json`). Mono Float32Array −1…1.
 * Voiced energy opens the jaw, the spectrum's shape rounds or spreads the lips, a voice bar / nasal murmur with a low
 * second-formant region closes them (م ب), a weak hiss brings the lower lip to the teeth, silence has no shape.
 * @param {{ refDb?: number }} [opts]  `refDb`: the speech level of this channel in dBFS when the caller knows it
 *        (default: measured from the buffer). Anything 34 dB below it — bleed, a quiet bed — never moves the mouth.
 */
export function analyse(pcm, sampleRate, opts = {}) {
  const duration = pcm.length / sampleRate;
  const { n, db, bands } = spectralFrames(pcm, sampleRate);
  let ref = Number(opts.refDb);
  if (!Number.isFinite(ref)) {
    const live = [];
    for (let i = 0; i < n; i++) if (db[i] > ANALYSIS.floorDb) live.push(db[i]);
    live.sort((a, b) => a - b);
    ref = live.length ? live[Math.min(live.length - 1, Math.floor(live.length * 0.95))] : DB_FLOOR;
  }
  const energy = new Float32Array(n);
  if (n === 0 || ref < ANALYSIS.minRefDb) return makeTrack([[0, 'sil']], duration, 'audio', energy, 1 / FRAME_SECONDS);
  // --- every frame's kind, with single-frame flickers removed
  const kind = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    kind[i] = classify(db[i], bands, i * NB, ref);
    energy[i] = clamp((db[i] - (ref - ANALYSIS.gate)) / (ANALYSIS.gate - 4), 0, 1);
  }
  for (let i = 1; i < n - 1; i++) if (kind[i - 1] === kind[i + 1] && kind[i] !== kind[i - 1]) kind[i] = kind[i - 1];
  // --- runs
  let runs = [];
  for (let i = 0; i < n;) {
    let j = i; while (j < n && kind[j] === kind[i]) j++;
    runs.push({ k: kind[i], i0: i, i1: j });
    i = j;
  }
  const len = (r) => (r.i1 - r.i0) * FRAME_SECONDS;
  const isVowel = (k) => k >= SND.AA && k <= SND.MID;
  const isNoise = (k) => k >= SND.SS;
  // a single odd frame inside voiced speech joins the longer neighbour (a murmur needs 30 ms to count)
  for (let r = 0; r < runs.length; r++) {
    const x = runs[r], min = x.k === SND.MURMUR ? 3 : 2;
    if (x.k === SND.SIL || x.i1 - x.i0 >= min || runs.length === 1) continue;
    const p = runs[r - 1], q = runs[r + 1];
    const into = p && q ? (p.k !== SND.SIL && (q.k === SND.SIL || p.i1 - p.i0 >= q.i1 - q.i0) ? p : q.k !== SND.SIL ? q : p) : p || q;
    if (into === p) p.i1 = x.i1; else q.i0 = x.i0;
    runs.splice(r, 1); r--;
  }
  const merged = [];
  for (const r of runs) { const p = merged[merged.length - 1]; if (p && p.k === r.k) p.i1 = r.i1; else merged.push(r); }
  runs = merged;
  // --- runs → cues
  const cues = [];
  const mean = (r, f) => { let s = 0, c = 0; const a = r.i1 - r.i0 >= 4 ? r.i0 + 1 : r.i0, z = r.i1 - r.i0 >= 4 ? r.i1 - 1 : r.i1; for (let i = a; i < z; i++) { s += f(i); c++; } return c ? s / c : 0; };
  const voicedNear = (idx) => {
    for (const step of [-1, 1]) {
      let gap = 0;
      for (let j = idx + step; j >= 0 && j < runs.length; j += step) {
        if (isVowel(runs[j].k) || runs[j].k === SND.MURMUR) return true;
        gap += len(runs[j]);
        if (gap > 0.12) break;
      }
    }
    return false;
  };
  for (let r = 0; r < runs.length; r++) {
    const x = runs[r], t = x.i0 * FRAME_SECONDS;
    if (x.k === SND.SIL) {
      const inside = r > 0 && r < runs.length - 1 && len(x) < ANALYSIS.stopGap;
      cues.push(inside ? [t, 'DD', 0.7] : [t, 'sil']);                    // a stop inside speech: teeth nearly together, lips apart
    } else if (x.k === SND.MURMUR) {
      // the voice dying away into a stop or a pause is not a consonant of its own
      const tail = len(x) < 0.05 && r > 0 && isVowel(runs[r - 1].k) && (r + 1 >= runs.length || runs[r + 1].k === SND.SIL);
      const g = tail || len(x) > ANALYSIS.murmurMax ? 0 : labialGain(mean(x, (i) => bands[i * NB + 3] - bands[i * NB + 2]));
      cues.push(g >= 0.35 ? [t, 'PP', g] : [t, 'DD', 1]);
    } else if (isNoise(x.k)) {
      const ok = len(x) <= ANALYSIS.noiseMax && voicedNear(r);
      if (!ok) cues.push([t, 'sil']);
      else if (x.k === SND.FF && len(x) < ANALYSIS.fricativeMin) cues.push([t, 'DD', 0.7]);       // a short weak hiss is the burst of a ت / ك
      else cues.push([t, SND_ID[x.k], x.k === SND.FF ? 0.8 : 1]);
    } else {
      cues.push([t, SND_ID[x.k], loudGain(mean(x, (i) => db[i]), ref)]);
    }
  }
  if (!cues.length || cues[0][0] > 0) cues.unshift([0, 'sil']);
  const track = makeTrack(cues, duration, 'audio', energy, 1 / FRAME_SECONDS);
  track.refDb = ref;
  return track;
}

/** A track's cues in the `.visemes.json` shape (`[[t, id]]`, or `[t, id, gain]` where the gain is not 1). */
export function cuesOf(track) {
  return track.cues.filter((c) => c.t < track.duration).map((c) => (Math.abs(c.gain - 1) < 0.005 || c.id === 'sil' ? [+c.t.toFixed(3), c.id] : [+c.t.toFixed(3), c.id, +c.gain.toFixed(2)]));
}

// ================================================================================================ live (no look-ahead)
/**
 * The same mouth for a stream: feed what is playing, read the weights. No look-ahead, so a closure is seen about
 * 30 ms after it starts and the shapes are a little softer than a baked track's.
 *
 *   const live = new Live({ sampleRate: ctx.sampleRate });
 *   live.feedSpectrum(dbBins, dt)   AnalyserNode.getFloatFrequencyData (smoothingTimeConstant = 0), once per tick
 *   live.feedSnapshot(samples, dt)  AnalyserNode.getFloatTimeDomainData, once per tick
 *   live.feedPcm(block)             contiguous PCM blocks of any size (worklet, decoder)
 *   live.value(style)               → { jawOpen, mouthO, mouthE, mouthClose, mouthFV, energy, phrase }
 *   live.reset()                    on pause / seek / stop / a new source: the mouth is at rest at once
 *
 * @param {{ sampleRate:number, refDb?:number }} opts  `refDb`: the channel's speech level (dBFS) if known; otherwise
 *        it is learned from the loudest voiced sound so far (starting at −30 dBFS, never below −50).
 */
export class Live {
  constructor(opts = {}) {
    this.sampleRate = opts.sampleRate || 48000;
    this.fixedRef = Number.isFinite(opts.refDb) ? opts.refDb : null;
    this._fa = new Map();
    this._bands = new Float64Array(NB);
    this._ring = null; this._ringPos = 0; this._ringFill = 0; this._sinceHop = 0;
    this.reset();
  }
  reset() {
    this.w = new Float64Array(K);
    this.energy = 0; this.phrase = -1; this._phrases = 0;
    this.ref = this.fixedRef ?? -30;
    this._kind = SND.SIL; this._kindFor = 0; this._silFor = 1; this._x32 = 0; this._holdClose = 0; this._closing = 0;
    this._target = new Float64Array(K); this._in = 0.1; this._out = 0.1;
    if (this._ring) { this._ring.fill(0); this._ringFill = 0; this._sinceHop = 0; }
    return this;
  }
  _analyser(size) {
    let fa = this._fa.get(size);
    if (!fa) { fa = new FrameAnalyser(this.sampleRate); if (fa.size !== size) fa = sizedAnalyser(this.sampleRate, size); this._fa.set(size, fa); }
    return fa;
  }
  /** Contiguous PCM (Float32Array, any block size). */
  feedPcm(block) {
    const fa = this._analyser(new FrameAnalyser(this.sampleRate).size), size = fa.size;
    if (!this._ring || this._ring.length !== size) { this._ring = new Float32Array(size); this._ringPos = 0; this._ringFill = 0; this._sinceHop = 0; }
    const hop = Math.round(this.sampleRate * FRAME_SECONDS), ring = this._ring;
    for (let i = 0; i < block.length; i++) {
      ring[this._ringPos] = block[i]; this._ringPos = (this._ringPos + 1) % size;
      if (this._ringFill < size) this._ringFill++;
      if (++this._sinceHop >= hop) {
        this._sinceHop = 0;
        const pos = this._ringPos;
        fa.fromSamples((k) => ring[(pos + k) % size]);
        this._step(fa.db, fa.bands, hop / this.sampleRate);
      }
    }
    return this;
  }
  /** The newest window of the playing signal (e.g. `analyser.getFloatTimeDomainData(buf)`), `dt` seconds since the last call. */
  feedSnapshot(samples, dt) {
    let size = 256; while (size * 2 <= samples.length) size <<= 1;
    const fa = this._analyser(size), off = samples.length - size;
    fa.fromSamples((k) => samples[off + k]);
    this._step(fa.db, fa.bands, dt);
    return this;
  }
  /** An analyser's spectrum in dB (`analyser.getFloatFrequencyData(bins)`, smoothingTimeConstant 0), `dt` seconds since the last call. */
  feedSpectrum(dbBins, dt) {
    const bins = dbBins.length, e = bandBins(bins, this.sampleRate / 2), b = this._bands;
    let total = 0;
    for (let i = 0; i < NB; i++) {
      let p = 0;
      for (let k = e[i]; k < e[i + 1]; k++) { const v = dbBins[k]; if (v > -200) p += Math.pow(10, v / 10); }
      p *= 6.56;                                    // Blackman-windowed |X|²/N² summed over a band → mean square (+8.17 dB)
      total += p; b[i] = toDb(p);
    }
    this._step(toDb(total), b, dt);
    return this;
  }
  _step(db, b, dt) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    if (this.fixedRef == null) this.ref = Math.max(ANALYSIS.minRefDb + 8, this.ref - 0.4 * dt);       // forget slowly
    let k = classify(db, b, 0, this.ref);
    const voiced = (k >= SND.AA && k <= SND.MID) || k === SND.MURMUR;
    if (this.fixedRef == null && voiced && db - 3 > this.ref) this.ref += (db - 3 - this.ref) * Math.min(1, dt / 0.05);
    if (k === this._kind) this._kindFor += dt; else { this._kind = k; this._kindFor = dt; this._x32 = b[3] - b[2]; }
    if (k === SND.MURMUR) this._x32 += (b[3] - b[2] - this._x32) * 0.5;
    // silence / phrases
    if (k === SND.SIL) this._silFor += dt;
    else {
      if (voiced && this._silFor >= TUNING.phraseGap && this.phrase < 0) this.phrase = this._phrases++;
      if (voiced) this._silFor = 0;
    }
    if (this._silFor >= TUNING.phraseGap) this.phrase = -1;
    // what the mouth aims at now
    let id = 'sil', gain = 1;
    if (k >= SND.AA && k <= SND.MID) { id = SND_ID[k]; gain = loudGain(db, this.ref); }
    else if (k === SND.MURMUR) {
      const g = this._kindFor > ANALYSIS.murmurMax ? 0 : labialGain(this._x32);
      if (this._kindFor >= 0.02 && g >= 0.35) { id = 'PP'; gain = g; this._holdClose = VISEMES.PP.hold; } else { id = 'DD'; }
    } else if (k >= SND.SS) {
      const speechNear = this._silFor < 0.25;
      if (speechNear && this._kindFor <= ANALYSIS.noiseMax && (k !== SND.FF || this._kindFor >= ANALYSIS.fricativeMin)) { id = SND_ID[k]; gain = k === SND.FF ? 0.8 : 1; }
      else if (k === SND.FF && speechNear && this._kindFor < ANALYSIS.fricativeMin) { id = 'DD'; gain = 0.7; }
    } else if (this._silFor < 0.08 && this.phrase >= 0) { id = 'DD'; gain = 0.7; }       // probably a stop: stay nearly closed, not at rest yet
    if (this._holdClose > 0 && id !== 'PP') { this._holdClose -= dt; if (this._holdClose > 0 && this.w[MOUTH_SHAPES.indexOf('mouthClose')] > 0.5) { id = 'PP'; gain = 1; } }
    const v = VISEMES[id], tgt = this._target;
    const closure = v.hold > 0;
    for (let i = 0; i < K; i++) tgt[i] = v.w[i] * (i === JAW || i === RND || i === WIDE ? (closure ? 1 : gain) : Math.min(1, gain));
    // follow it: quick for a closure, at the catalog's pace otherwise, the jaw under its speed limit
    const tau = (closure ? v.in : id === 'sil' ? v.in : 0.5 * (v.in + v.out)) / 2.2;
    const a = 1 - Math.exp(-dt / tau);
    for (let i = 0; i < K; i++) {
      let next = this.w[i] + (tgt[i] - this.w[i]) * a;
      if (i === JAW) { const m = TUNING.jawRateMax * dt; next = clamp(next, this.w[i] - m, this.w[i] + m); }
      this.w[i] = next;
    }
    const e = clamp((db - (this.ref - ANALYSIS.gate)) / (ANALYSIS.gate - 4), 0, 1);
    this.energy += (e - this.energy) * Math.min(1, dt / 0.03);
  }
  /** The mouth now. `style` as in `sample`. */
  value(style, out = {}) {
    const gain = styleGain(style);
    for (let k = 0; k < K; k++) out[MOUTH_SHAPES[k]] = clamp(this.w[k] * (k === JAW || k === RND || k === WIDE ? gain : 1), 0, 1);
    out.energy = this.energy; out.phrase = this.phrase;
    return out;
  }
}
function sizedAnalyser(sampleRate, size) {
  const fa = Object.create(FrameAnalyser.prototype);
  fa.sampleRate = sampleRate; fa.size = size; fa.fft = new Fft(size); fa.window = new Float64Array(size);
  let ws = 0;
  for (let i = 0; i < size; i++) { fa.window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / size); ws += fa.window[i] * fa.window[i]; }
  fa.norm = 2 / (size * ws); fa.binEdges = bandBins(size / 2, sampleRate / 2); fa.bands = new Float64Array(NB); fa.db = DB_FLOOR;
  return fa;
}
