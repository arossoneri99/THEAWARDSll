// A stand-in for the motion player (web/js/motion/, stream webrt) with the same interface, so that the editor works
// — choosing, saving, the moment strip, the transport — in a build that does not carry the player.
// It animates NOTHING: it only keeps time, moves the studio camera between its two views and sends the events.
// scripts/build.mjs points the editor at the real module when it exists; the editor also falls back to this file when
// the real one cannot start (see ensureStage in page-studio.js).

export const isStub = true;

const MOMENTS = [
  { id: 'enter', ar: 'الدخول' }, { id: 'toSeat', ar: 'إلى المقعد' }, { id: 'sit', ar: 'الجلوس' }, { id: 'applaud', ar: 'التصفيق' },
  { id: 'hear', ar: 'سماع اسمك' }, { id: 'stand', ar: 'القيام' }, { id: 'toMic', ar: 'إلى المسرح' }, { id: 'trophy', ar: 'الكأس' },
  { id: 'speak', ar: 'الكلمة' }, { id: 'pose', ar: 'الصورة' },
];
const MOMENT_SECONDS = 2.4;
const CLOSE = new Set(['hear', 'speak', 'pose']);   // moments the stand-in shows close up

export class MotionStage {
  constructor(view, { motion = null, speechRoot = '' } = {}) {
    this.view = view;
    this.motion = motion;
    this.speechRoot = speechRoot;
    this.moments = MOMENTS;
    this.isStub = true;
    this.ready = Promise.resolve();
    this.listeners = new Map();
    this.mode = 'idle';
    this.paused = false;
    this.index = 0;
    this.elapsed = 0;       // seconds into the current moment / the speech
    this.timer = 0;
    this.audio = null;
  }

  on(event, cb) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(cb);
    return () => this.listeners.get(event)?.delete(cb);
  }
  #emit(event, data) { for (const cb of this.listeners.get(event) || []) { try { cb(data); } catch (e) { console.error(e); } } }
  #state(extra = {}) { this.#emit('state', { mode: this.mode, paused: this.paused, ...extra }); }
  #clear() {
    clearInterval(this.timer); this.timer = 0;
    if (this.audio) { this.audio.pause(); this.audio = null; }
  }

  setAppearanceTraits(traits) { this.traits = { ...traits }; }
  setMovement(movement) { this.movement = movement ? { ...movement } : null; }

  async preview(slot, optionId) {
    this.#clear();
    this.mode = 'preview'; this.paused = false;
    const view = this.motion?.slots?.find((s) => s.id === slot)?.view || 'body';
    this.view?.setView(view);
    this.#state({ slot, option: optionId });
  }

  async playSequence({ from = 'enter' } = {}) {
    this.#clear();
    this.mode = 'sequence'; this.paused = false;
    this.#goto(from);
    this.#run();
    this.#state();
  }
  #goto(id) {
    const i = MOMENTS.findIndex((m) => m.id === id);
    this.index = i < 0 ? 0 : i;
    this.elapsed = 0;
    const m = MOMENTS[this.index];
    this.view?.setView(CLOSE.has(m.id) ? 'head' : 'body');
    this.#emit('moment', { id: m.id, index: this.index });
    this.#progress();
  }
  #progress() {
    const total = MOMENTS.length * MOMENT_SECONDS;
    const t = this.index * MOMENT_SECONDS + this.elapsed;
    this.#emit('progress', { t, duration: total, fraction: t / total, moment: MOMENTS[this.index].id });
  }
  #run() {
    clearInterval(this.timer);
    this.timer = setInterval(() => {
      if (this.paused) return;
      this.elapsed += 0.1;
      if (this.mode === 'sequence') {
        if (this.elapsed >= MOMENT_SECONDS) {
          if (this.index + 1 >= MOMENTS.length) return this.#finish();
          this.#goto(MOMENTS[this.index + 1].id);
        } else this.#progress();
      } else if (this.mode === 'speech') {
        const d = this.audio && Number.isFinite(this.audio.duration) ? this.audio.duration : 5.5;
        const t = this.audio && !this.audio.error ? this.audio.currentTime : this.elapsed;
        this.#emit('progress', { t, duration: d, fraction: Math.min(1, t / d) });
        if ((this.audio && this.audio.ended) || (!this.audio && this.elapsed >= d) || this.elapsed > d + 3) this.#finish();
      }
    }, 100);
  }
  #finish() {
    const mode = this.mode;
    this.#clear();
    this.mode = 'idle'; this.paused = false;
    this.#emit('end', { mode });
    this.#state();
  }

  seek(momentId) { if (this.mode === 'sequence') { this.#goto(momentId); this.#state(); } }
  pause() { if (this.mode === 'idle') return; this.paused = true; this.audio?.pause(); this.#state(); }
  resume() { if (this.mode === 'idle') return; this.paused = false; this.audio?.play().catch(() => {}); this.#state(); }
  stop() {
    this.#clear();
    const was = this.mode;
    this.mode = 'idle'; this.paused = false;
    if (was !== 'idle') this.#state();
  }

  async speak({ camera = 'close' } = {}) {
    this.#clear();
    this.mode = 'speech'; this.paused = false; this.elapsed = 0;
    this.view?.setView(camera === 'mic' ? 'body' : 'head');
    const file = this.motion?.speechSample?.audio;
    if (file && typeof Audio !== 'undefined') {
      const a = new Audio(this.speechRoot + file);
      a.addEventListener('error', () => { if (this.audio === a) this.audio = null; });
      this.audio = a;
      a.play().catch(() => { if (this.audio === a) this.audio = null; });
    }
    this.#run();
    this.#state({ camera });
  }
}
