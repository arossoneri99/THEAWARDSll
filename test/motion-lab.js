// Test-only page (built when AW2_PARITY=1): any fixture appearance with any movement profile, two people side by side.
//
//   /motion-lab.html?a=03&ma=calm&b=01&mb=energetic            two profiles (parity fixtures kit_fixture_NN, presets by id)
//   …&a=06+acc:niqab_classic  …&a=05+outfit:thobe              modifiers: +acc:<id> +hw:<id> +outfit:<id> +body:<id>
//   …&ma={"version":1,"walk":"walk_easy"}                      a movement profile as JSON (URL-encoded)
//   …&clay=1       one neutral colour for the whole character (the thumbnails' mannequin)
//   …&one=1        one person only            …&bare=1         no labels / controls (captures)
//   …&clear=1      transparent page           …&manual=1       time only moves through lab.step(dt)
//   …&auto=sequence | preview:<slot>:<optionId> | speech:<close|mic>      start at once
//
// window.lab (for the capture tool tools/v48/webcap):
//   await lab.ready            lab.people = [{ view, stage, name }]
//   await lab.sequence({ from, trophy, sound })   await lab.preview(slot, optionId, opts)   await lab.speak({ camera, sound })
//   lab.seek(momentId)  lab.pause()  lab.resume()  lab.stop()  lab.step(dt)  lab.setManual(bool)  lab.info()
import { AvatarView } from '../web/js/avatar3d.js';
import { validateAppearance, validateRecord } from '../src/shared/avatarSchema.js';
import { MotionStage, MOMENTS, palmGap } from '../web/js/motion/index.js';
import { fromPreset, validateMovement, motionCatalogJson, SLOTS, OPTIONS, PRESETS } from '../src/shared/motionCatalog.js';

const q = new URLSearchParams(location.search);
const bust = `?t=${Date.now()}`;
const [catalog, kit] = await Promise.all(['/catalog/catalog.json', '/catalog/kit.json'].map((u) => fetch(u).then((r) => r.json())));
if (q.get('bare')) document.body.classList.add('bare');
if (q.get('clear')) document.body.classList.add('clear');

async function appearanceOf(spec) {
  const [id, ...mods] = String(spec || '01').split('+');
  const rec = await fetch(`/parity/fixtures/kit_fixture_${id.padStart(2, '0')}.json`).then((r) => r.json());
  const record = rec.profiles ? rec.profiles[0] : rec;
  const app = structuredClone(validateRecord(record, catalog, { fixture: true }).record.appearance);
  for (const m of mods) {
    const [k, v] = m.split(':');
    if (k === 'acc') app.accessories = [...(app.accessories || []), { id: v }];
    else if (k === 'hw') app.clothing.headwear = v === 'none' ? null : { id: v };
    else if (k === 'outfit') app.clothing.outfit = { id: v };
    else if (k === 'body') app.body = v;
    else if (k === 'nobeard') app.facialHair = null;
    else if (k === 'noacc') app.accessories = [];
  }
  const res = validateAppearance(app, catalog);
  if (!res.ok) throw new Error(`appearance ${spec}: ${JSON.stringify(res.errors)}`);
  return res.appearance;
}
function movementOf(spec) {
  if (!spec) return null;
  if (spec.trim().startsWith('{')) return validateMovement(JSON.parse(spec)).movement;
  return fromPreset(spec);
}
const outfitTraits = (app) => { const id = app?.clothing?.outfit?.id || ''; return { long: /^(thobe|abaya|gown|wizard)/.test(id), cloak: /bisht/.test(id), jacket: /^(suit|tux|blazer)/.test(id) }; };

const specs = [{ a: q.get('a') || '03', m: q.get('ma') ?? 'calm' }];
if (!q.get('one')) specs.push({ a: q.get('b') || '01', m: q.get('mb') ?? 'energetic' });
const panels = document.getElementById('panels');
const people = [];
for (const s of specs) {
  const el = document.createElement('div'); el.className = 'panel';
  el.innerHTML = '<canvas></canvas><div class="tag"></div><div class="read"></div>';
  panels.append(el);
  const view = new AvatarView(el.querySelector('canvas'), { kit, catalog });
  const app = await appearanceOf(s.a);
  await view.setAppearance(app);
  if (q.get('clay')) {
    const THREE = await import('three');
    const clay = new THREE.MeshStandardMaterial({ color: 0x4f4a47, roughness: 0.8, metalness: 0 });
    view.rig.traverse((o) => { if (o.isMesh) o.material = clay; });
  }
  const stage = new MotionStage(view, { motion: motionCatalogJson(), clipsUrl: `/catalog/motion/clips.json${bust}`, speechRoot: '/catalog/motion/' });
  const movement = movementOf(s.m);
  stage.setAppearanceTraits(outfitTraits(app));
  stage.setMovement(movement);
  const preset = PRESETS.find((p) => p.id === movement?.preset);
  el.querySelector('.tag').textContent = `${preset ? preset.ar : movement ? 'مخصّص' : 'بلا اختيار'} · ${app.clothing.outfit.id}`;
  const p = { view, stage, el, app, movement, name: s.m, moment: '', log: [] };
  stage.on('moment', (e) => { p.moment = e.id; syncMoments(); });
  stage.on('end', (e) => { p.log.push(`end ${e.mode}`); });
  people.push(p);
}
await Promise.all(people.map((p) => p.stage.ready));

// ---- controls
const bar = document.getElementById('bar');
const btn = (text, fn, cls = '') => { const b = document.createElement('button'); b.textContent = text; b.className = cls; b.onclick = fn; bar.append(b); return b; };
const sep = () => { const s = document.createElement('span'); s.className = 'sep'; bar.append(s); };
const all = (fn) => Promise.all(people.map(fn));
const lab = {
  people, MOMENTS, SLOTS, OPTIONS,
  ready: Promise.resolve(true),
  /** the sequence for everybody; `sync` (default on): applause, the name, the speech and the photo begin together for both */
  sequence: async (o = {}) => {
    await all((p) => p.stage.ready);
    let align = null;
    if (o.sync !== false && people.length > 1) {
      // each moment starts when the later person reaches it; what is added before a moment moves everything after it
      const times = people.map((p) => p.stage.momentTimes({ trophy: o.trophy || 'mini' }));
      let add = people.map(() => 0);
      align = {};
      for (const m of ['applaud', 'hear', 'speak', 'pose']) { const at = Math.max(...times.map((x, i) => x[m] + add[i])); add = times.map((x) => at - x[m]); align[m] = at; }
    }
    return all((p) => p.stage.playSequence({ ...o, align }));
  },
  preview: (slot, id, opts) => all((p) => p.stage.preview(slot, id, opts)),
  speak: (o = {}) => all((p) => p.stage.speak(o)),
  seek: (m) => people.forEach((p) => p.stage.seek(m)),
  pause: () => people.forEach((p) => p.stage.pause()),
  resume: () => people.forEach((p) => p.stage.resume()),
  stop: () => people.forEach((p) => p.stage.stop()),
  setManual: (on = true) => people.forEach((p) => p.stage.setClock(on ? 'manual' : 'auto')),
  step: (dt) => people.forEach((p) => p.stage.step(dt)),
  advance: (sec) => people.forEach((p) => p.stage.advance(sec)),
  setView: (v, deg) => people.forEach((p) => { p.view.setView(v, false); if (deg != null) p.view.setAngle(deg, false); }),
  /** another character / profile in panel i (specs as in the URL) */
  setPerson: async (i, aSpec, mSpec, clay = false) => {
    const p = people[i];
    p.stage.stop();
    if (aSpec) { p.app = await appearanceOf(aSpec); await p.view.setAppearance(p.app); }
    if (clay) { const THREE = await import('three'); const mat = new THREE.MeshStandardMaterial({ color: 0x4f4a47, roughness: 0.8, metalness: 0 }); p.view.rig.traverse((o) => { if (o.isMesh) o.material = mat; }); }
    p.movement = mSpec === undefined ? p.movement : movementOf(mSpec || '');
    p.stage.setAppearanceTraits(outfitTraits(p.app)); p.stage.setMovement(p.movement);
    const preset = PRESETS.find((x) => x.id === p.movement?.preset);
    p.el.querySelector('.tag').textContent = `${preset ? preset.ar : p.movement ? 'مخصّص' : 'بلا اختيار'} · ${p.app.clothing.outfit.id}`;
  },
  /** show only panel i (null = all) */
  solo: (i) => { people.forEach((p, k) => { p.el.style.display = i == null || i === k ? '' : 'none'; }); window.dispatchEvent(new Event('resize')); },
  info: () => people.map((p) => { const s = p.stage, a = s.actor; return { mode: s.mode, t: +s.time.toFixed(3), total: +(s.duration || 0).toFixed(2), moment: s.momentId, phase: a?.phase, upper: a?.cur[0], lower: a?.cur[1], gap: a ? +(palmGap(a.rig) * 1000).toFixed(1) : null, frameMs: +s.frameMs.toFixed(3), calls: p.view.renderer.info.render.calls, tris: p.view.renderer.info.render.triangles }; }),
};
window.lab = lab;
btn('جرّب شخصيتك في الحفل', () => lab.sequence({ from: 'enter' }), 'on');
const momentBtns = MOMENTS.map((m) => btn(m.ar, () => { if (people[0].stage.mode === 'sequence') lab.seek(m.id); else lab.sequence({ from: m.id }); }));
function syncMoments() { momentBtns.forEach((b, i) => b.classList.toggle('on', MOMENTS[i].id === people[0].moment && people[0].stage.mode === 'sequence')); }
sep();
const slotSel = document.createElement('select'); SLOTS.forEach((s) => slotSel.append(new Option(s.ar, s.id))); bar.append(slotSel);
const optSel = document.createElement('select'); bar.append(optSel);
const fillOpts = () => { optSel.replaceChildren(new Option('(اختيار الملف)', ''), ...OPTIONS[slotSel.value].map((o) => new Option(o.ar, o.id))); };
slotSel.onchange = fillOpts; fillOpts();
btn('معاينة', () => { lab.setView(SLOTS.find((s) => s.id === slotSel.value).view); lab.preview(slotSel.value, optSel.value || undefined); });
sep();
btn('تجربة الكلام (قريب)', () => lab.speak({ camera: 'close' }));
btn('الكلام (كاميرا المايك)', () => lab.speak({ camera: 'mic' }));
sep();
let paused = false;
btn('إيقاف مؤقت', (e) => { paused = !paused; paused ? lab.pause() : lab.resume(); e.target.classList.toggle('on', paused); });
btn('رجوع للوضع الثابت', () => lab.stop());
btn('الكأس الكبير', () => lab.sequence({ from: 'toMic', trophy: 'grand' }));

// ---- read-out
setInterval(() => {
  const info = lab.info();
  people.forEach((p, i) => { const x = info[i]; p.el.querySelector('.read').textContent = x.mode === 'idle' ? 'idle' : `${x.mode} ${x.t}/${x.total}s  ${x.moment || ''}  ${x.phase}  ${x.upper} | ${x.lower}\nmotion ${x.frameMs} ms/frame  ${x.calls} draw calls  ${x.tris} tris  palms ${x.gap} mm`; });
}, 250);

if (q.get('manual')) lab.setManual(true);
const auto = q.get('auto');
if (auto) {
  const [kind, x, y] = auto.split(':');
  if (kind === 'sequence') await lab.sequence({ from: x || 'enter', trophy: y || 'mini', sound: !q.get('manual') });
  else if (kind === 'preview') { lab.setView(SLOTS.find((s) => s.id === x)?.view || 'body'); await lab.preview(x, y || undefined); }
  else if (kind === 'speech') await lab.speak({ camera: x || 'close', sound: !q.get('manual') });
}
document.body.dataset.ready = '1';
