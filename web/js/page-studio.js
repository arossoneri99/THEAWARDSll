// The character studio: editor panel + 3D view + draft / publish.
import { initChrome, request, toast, dialog, signinUrl, twitchIcon, BUILD, v } from './site.js';
import { t, label, lang, onLang, formatTime } from './i18n.js';
import { validateAppearance, defaultAppearance, stableStringify } from '../../src/shared/avatarSchema.js';
import { MORPH_ENDS, SHAPES, SHAPE_STRENGTH, FEATURES, FACES, faceValues, EXTRA_COLORS, LOOKS, applyLook, wearsLook, isCostume, GAME_SETS, SET_FAMILIES, applySet, wearsSet, BEARD_ENDS, coversNeck } from './presets.js';

const LOCAL_KEY = 'aw2.studio.v1';
const $ = (s, r = document) => r.querySelector(s);
const clone = (o) => JSON.parse(JSON.stringify(o));
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
};

const ICONS = {
  body: '<path d="M12 3.2a2.3 2.3 0 1 1 0 4.6 2.3 2.3 0 0 1 0-4.6ZM7 10.5l5-1.5 5 1.5M12 9v6.5M9.5 21l2.5-5.5 2.5 5.5"/>',
  face: '<circle cx="12" cy="11" r="7.5"/><path d="M9 10h.01M15 10h.01" stroke-width="2.6"/><path d="M9.5 14.5c.8.8 1.6 1.1 2.5 1.1s1.7-.3 2.5-1.1"/>',
  skin: '<path d="M12 3.5c3 3.6 5.5 6.9 5.5 10a5.5 5.5 0 0 1-11 0c0-3.1 2.5-6.4 5.5-10Z"/>',
  hair: '<path d="M5 13c0-5 3-8.5 7-8.5s7 3.5 7 8.5"/><path d="M5 13c1.5-2.5 4-4 7-4.5M19 13c-1-2-2.6-3.3-4.5-4"/><path d="M6.5 13.5v5M17.5 13.5v5"/>',
  outfit: '<path d="M9 3.5 12 6l3-2.5 4.5 2.5-1.5 4.5-2-1v11h-8v-11l-2 1L4.5 6 9 3.5Z"/>',
  extras: '<circle cx="7" cy="13" r="3.2"/><circle cx="17" cy="13" r="3.2"/><path d="M10.2 12.5c1.2-.8 2.4-.8 3.6 0M3.8 12 2.5 9.5M20.2 12l1.3-2.5"/>',
};
const TABS = ['body', 'face', 'skin', 'hair', 'outfit', 'extras'];
// the camera follows the tab: face work is done close up
const TAB_VIEW = { body: 'body', face: 'head', skin: 'head', hair: 'head', outfit: 'body', extras: 'head' };

// ------------------------------------------------------------------------------------------------- state
const S = {
  catalog: null, kit: null, view: null, me: { user: null },
  app: null,                 // the appearance being edited (always valid & canonical)
  published: null,           // { revision, updatedAt, appearance } | null
  memory: {},                // base → last appearance used with that base (switching back restores it)
  tab: 'body',
  openFeature: 'faces',      // the open section of the face tab
  fineTune: new Set(),       // face sections showing their sliders
  moreColors: new Set(),     // colour slots showing the extra colours
  undo: [], redo: [],        // earlier / undone appearances
  liveStart: null,           // the appearance before a slider drag began
  saving: null, publishing: false,
};
const cat = {};

function fits(item, bodyId) {
  const body = cat.bodies.get(bodyId);
  return !item.bodies || item.bodies.includes('*') || item.bodies.includes(bodyId) || item.bodies.includes(body.base);
}
const baseOf = (app) => cat.bodies.get(app.body).base;
function normalise(app) {
  const v = validateAppearance(app, S.catalog);
  return v.ok ? v.appearance : null;
}

// ------------------------------------------------------------------------------------------------- boot
async function boot() {
  const [catalog, kit, me] = await Promise.all([
    fetch(v('/catalog/catalog.json')).then((r) => r.json()),
    fetch(v('/catalog/kit.json')).then((r) => r.json()),
    initChrome({ onDelete: deleteMyData }),
  ]);
  S.catalog = catalog; S.kit = kit; S.me = me || { user: null };
  for (const k of ['bodies', 'bodyMorphs', 'faceMorphs', 'skinTones', 'eyeColors', 'hairColors', 'brows', 'hair', 'facialHair', 'outfits', 'headwear', 'accessories']) {
    cat[k] = new Map((catalog[k] || []).map((x) => [x.id, x]));
  }
  S.published = S.me.published || null;
  S.app = pickStart();

  buildTabs();
  renderPanel();
  renderStatus();
  onLang(() => { buildTabs(); renderPanel(); renderStatus(); });
  $('[data-publish]').addEventListener('click', publish);
  $('[data-undo]').addEventListener('click', undo);
  $('[data-redo]').addEventListener('click', redo);
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && e.target.type !== 'range') return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); redo(); }
  });
  renderHistory();

  // 3D
  const canvas = $('[data-canvas]');
  const loader = $('[data-loader]');
  const bar = $('[data-progress]');
  try {
    const { AvatarView } = await import('./avatar3d.js');
    S.view = new AvatarView(canvas, { kit, catalog, version: BUILD, onProgress: (f) => { bar.style.width = `${Math.round(f * 100)}%`; } });
    await S.view.setAppearance(S.app);
    loader.classList.add('done');
  } catch (err) {
    console.error(err);
    loader.querySelector('.box').textContent = err?.message === 'webgl2' ? t('webgl.fail') : t('load.fail');
  }
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => setView(b.dataset.view));
  setView(TAB_VIEW[S.tab]);
  const smile = $('[data-smile]');
  smile.addEventListener('click', () => {
    const on = smile.getAttribute('aria-pressed') !== 'true';
    smile.setAttribute('aria-pressed', String(on));
    S.view?.setSmile(on);
  });
  window.addEventListener('beforeunload', () => saveLocal());
}

/** Where editing starts: the newest of this browser's draft, the server draft and the published look. */
function pickStart() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch {}
  const cands = [];
  if (local?.appearance) cands.push({ app: local.appearance, at: Date.parse(local.savedAt) || 0 });
  if (S.me.draft?.appearance) cands.push({ app: S.me.draft.appearance, at: Date.parse(S.me.draft.updatedAt) || 0 });
  if (S.me.published?.appearance) cands.push({ app: S.me.published.appearance, at: Date.parse(S.me.published.updatedAt) || 0 });
  cands.sort((a, b) => b.at - a.at);
  for (const c of cands) { const n = normalise(c.app); if (n) return n; }
  return defaultAppearance(S.catalog, 'M');
}

// ------------------------------------------------------------------------------------------------- edits
/** Apply an edit. `live` = while a slider moves: update the view only, re-render nothing. */
function commit(next, { live = false, rerender = true } = {}) {
  const n = normalise(next);
  if (!n) { toast(t('pub.invalid', { msg: validateAppearance(next, S.catalog).errors[0]?.[lang()] || '' }), 'bad'); return; }
  const before = S.liveStart || S.app;
  if (live) S.liveStart ||= S.app;
  S.app = n;
  S.view?.setAppearance(n);
  if (live) return;
  S.liveStart = null;
  if (stableStringify(before) !== stableStringify(n)) {
    S.undo.push(before);
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
  }
  renderHistory();
  if (rerender) renderPanel();
  renderStatus();
  scheduleSave();
}
const edit = (fn, opts) => { const a = clone(S.app); fn(a); commit(a, opts); };

function restore(app) {
  S.app = app;
  S.view?.setAppearance(app);
  renderPanel(); renderStatus(); renderHistory(); scheduleSave();
}
function undo() { if (!S.undo.length) return; S.redo.push(S.app); restore(S.undo.pop()); }
function redo() { if (!S.redo.length) return; S.undo.push(S.app); restore(S.redo.pop()); }
function renderHistory() {
  const u = $('[data-undo]'), r = $('[data-redo]');
  if (u) u.disabled = !S.undo.length;
  if (r) r.disabled = !S.redo.length;
}

function setView(view) {
  for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed', String(o.dataset.view === view));
  if (S.view && S.view.view !== view) S.view.setView(view);
}

function setBase(base) {
  if (baseOf(S.app) === base) return;
  S.memory[baseOf(S.app)] = clone(S.app);
  let next = S.memory[base] ? clone(S.memory[base]) : defaultAppearance(S.catalog, base);
  if (!S.memory[base]) {
    // the face, skin and eyes carry over; everything that depends on the body comes from the defaults
    next.face = clone(S.app.face); next.skin = S.app.skin; next.eyes = clone(S.app.eyes);
  }
  commit(next);
}

// ---- accessories by slot (eyes = glasses, face = niqab, vest / feet / hands / neck = layers of the game sets)
const accSlot = (id) => cat.accessories.get(id)?.slot || 'eyes';
const accIn = (app, slot) => (app.accessories || []).find((x) => accSlot(x.id) === slot) || null;
function putAccessory(a, slot, id, colors) {
  a.accessories = (a.accessories || []).filter((x) => accSlot(x.id) !== slot);
  if (id) a.accessories.push(colors ? { id, colors: { ...colors } } : { id });
}
const LAYER_SLOTS = ['vest', 'feet', 'hands', 'neck'];
const layersOf = (outfitId) => cat.outfits.get(outfitId)?.layers || [];

/** An edit that can be taken back from the toast: tells what changed and offers «تراجع». */
function editWithUndo(fn, message) {
  const before = clone(S.app);
  edit(fn);
  if (message) toast(message, 'ok', 7000, { label: t('hist.undo'), onClick: () => { if (stableStringify(S.undo[S.undo.length - 1]) === stableStringify(before)) undo(); else { S.undo.push(S.app); restore(before); } } });
}

function setOutfit(id) {
  const dropped = [];
  edit((a) => {
    a.clothing.outfit = { id };
    const hw = a.clothing.headwear?.id;
    const allowed = cat.outfits.get(id).allowsHeadwear;
    if (hw && Array.isArray(allowed) && !allowed.includes('*') && !allowed.includes(hw)) {
      delete a.clothing.headwear;
      dropped.push(label(cat.headwear.get(hw)));
    }
    const ok = layersOf(id);
    for (const sl of LAYER_SLOTS) {
      const cur = accIn(a, sl);
      if (cur && !ok.includes(sl)) { putAccessory(a, sl, null); dropped.push(label(cat.accessories.get(cur.id))); }
    }
  });
  if (dropped.length) toast(t('layer.dropped', { items: dropped.join('، ') }), 'ok', 6000);
}

function setHairColor(id) {
  edit((a) => {
    const old = a.hair.color;
    a.hair.color = id;
    if (a.brows.color === old) a.brows.color = id;            // brows and beard follow the hair while they matched it
    if (a.facialHair && a.facialHair.color === old) a.facialHair.color = id;
  });
}

/** A random but believable face: a random style for each part, softened a little. */
function randomFace() {
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  edit((a) => {
    for (const m of faceOnly()) a.face[m.id] = m.default;
    for (const f of FEATURES) {
      const st = Math.random() < 0.3 ? f.styles[0] : pick(f.styles);
      const k = 0.6 + Math.random() * 0.4;
      for (const [id, v] of Object.entries(st.v)) a.face[id] = Math.round(v * k * 100) / 100;
    }
    for (const id of ['head_width', 'face_length', 'face_fullness', 'face_age']) a.face[id] = Math.round((Math.random() * 2 - 1) * 35) / 100;
  });
}

// ------------------------------------------------------------------------------------------------- face styles
const featMorphs = (fid) => S.catalog.faceMorphs.filter((m) => m.group === fid);
const near = (x, y) => Math.abs(x - y) < 0.005;
/** The style of a face part the character has now, or null (custom). */
function currentStyle(f) {
  const face = S.app.face;
  if (f.id === 'shape') {
    let best = null, bv = 0;
    for (const id of SHAPES) if (face[id] > bv + 1e-6) { best = id; bv = face[id]; }
    return best ? f.styles.find((s) => Object.keys(s.v)[0] === best) : f.styles[0];
  }
  const morphs = featMorphs(f.id);
  return f.styles.find((s) => morphs.every((m) => near(face[m.id], s.v[m.id] ?? m.default))) || null;
}
function applyStyle(f, style) {
  edit((a) => {
    if (f.id === 'shape') {
      const strength = Math.max(...SHAPES.map((id) => a.face[id])) || SHAPE_STRENGTH;
      for (const id of SHAPES) a.face[id] = 0;
      for (const id of Object.keys(style.v)) a.face[id] = strength > 0.15 ? strength : SHAPE_STRENGTH;
    } else {
      for (const m of featMorphs(f.id)) a.face[m.id] = style.v[m.id] ?? m.default;
    }
  });
}
const faceOnly = () => S.catalog.faceMorphs.filter((m) => m.group !== 'beard');
const currentFace = () => FACES.find((fc) => { const v = faceValues(fc, faceOnly()); return faceOnly().every((m) => near(S.app.face[m.id], v[m.id])); }) || null;

// ------------------------------------------------------------------------------------------------- panel UI
function buildTabs() {
  const box = $('[data-tabs]');
  box.textContent = '';
  for (const id of TABS) {
    if (id === 'extras' && !S.catalog.accessories.length) continue;
    const b = el('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; buildTabs(); renderPanel(); $('[data-panel]').scrollTop = 0; setView(TAB_VIEW[id]); } });
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[id]}</svg>`;
    b.append(el('span', { text: t(`tab.${id}`) }));
    box.append(b);
  }
}

function renderPanel() {
  const box = $('[data-panel]');
  const scroll = box.scrollTop;
  box.textContent = '';
  if (!S.me.user && S.tab === 'body') box.append(signinCard());
  ({ body: tabBody, face: tabFace, skin: tabSkin, hair: tabHair, outfit: tabOutfit, extras: tabExtras })[S.tab](box);
  box.scrollTop = scroll;
}

const group = (title, ...kids) => el('div', { class: 'group' }, el('h3', {}, ...(Array.isArray(title) ? title : [el('span', { text: title })])), ...kids);

function thumbGrid(items, { selected, onPick, src, wide = false, square = false, none = null, ratio = '' }) {
  const grid = el('div', { class: `thumbs${wide ? ' wide' : ''}${ratio ? ` ${ratio}` : ''}` });
  if (none) {
    grid.append(el('button', { class: `thumb${square ? ' sq' : ''}`, type: 'button', 'aria-pressed': String(selected === null), onclick: () => onPick(null) },
      el('div', { class: 'none', text: '∅' }), el('span', { text: none })));
  }
  for (const it of items) {
    grid.append(el('button', { class: `thumb${square ? ' sq' : ''}`, type: 'button', title: label(it), 'aria-pressed': String(selected === it.id), onclick: () => onPick(it.id) },
      el('img', { src: v(src(it)), alt: '', width: 256, height: square ? 256 : 384 }), el('span', { text: label(it) })));
  }
  return grid;
}

function swatches(items, { selected, onPick, img = null }) {
  const row = el('div', { class: 'swatches' });
  for (const it of items) {
    const b = el('button', { class: `sw${img ? ' img' : ''}`, type: 'button', title: label(it), 'aria-label': label(it), 'aria-pressed': String(selected === it.id), onclick: () => onPick(it.id) });
    if (img) b.style.backgroundImage = `url("${v(img(it))}")`;
    else b.style.background = it.hex;
    row.append(b);
  }
  return row;
}

/** The colour slots of an outfit / headwear / glasses: palette swatches, plus a free colour where the slot allows it. */
function slotEditor(item, colors, onSet) {
  const wrap = el('div');
  for (const slot of item.colorSlots || []) {
    const cur = (colors?.[slot.id] || slot.default).toLowerCase();
    const pal = (slot.palette || []).map((c) => c.toLowerCase());
    const row = el('div', { class: 'swatches' });
    for (const c of [...new Set(pal)]) {
      const b = el('button', { class: 'sw', type: 'button', title: c, 'aria-label': c, 'aria-pressed': String(cur === c), onclick: () => onSet(slot.id, c) });
      b.style.background = c;
      row.append(b);
    }
    const more = slot.free && S.moreColors.has(`${item.id}.${slot.id}`);
    if (more) {
      for (const c of EXTRA_COLORS.filter((x) => !pal.includes(x))) {
        const b = el('button', { class: 'sw', type: 'button', title: c, 'aria-label': c, 'aria-pressed': String(cur === c), onclick: () => onSet(slot.id, c) });
        b.style.background = c;
        row.append(b);
      }
    }
    if (slot.free) {
      const input = el('input', { type: 'color', value: cur, 'aria-label': t('g.custom'), title: t('g.custom') });
      input.addEventListener('input', () => onSet(slot.id, input.value.toLowerCase(), { live: true }));
      input.addEventListener('change', () => onSet(slot.id, input.value.toLowerCase()));
      const custom = el('label', { class: 'sw-custom', 'data-active': String(!pal.includes(cur)), title: t('g.custom') }, input);
      if (!pal.includes(cur) && !(more && EXTRA_COLORS.includes(cur))) custom.style.background = cur;
      else custom.dataset.active = 'false';
      row.append(custom);
      const key = `${item.id}.${slot.id}`;
      row.append(el('button', { class: 'sw-more', type: 'button', text: more ? t('g.lessColors') : t('g.moreColors'),
        onclick: () => { if (more) S.moreColors.delete(key); else S.moreColors.add(key); renderPanel(); } }));
    }
    wrap.append(el('div', { class: 'slot' },
      el('div', { class: 'slot-label' }, el('span', { text: label(slot) }), !slot.free ? el('span', { class: 'note', text: `· ${t('g.paletteOnly')}` }) : null),
      row));
  }
  return wrap;
}

/** A face slider: the words at its ends say what it does; a small button puts it back to neutral. */
function wordSlider({ title, min, max, value, neutral, ends, onLive, onDone }) {
  const input = el('input', { type: 'range', min, max, step: 0.02, value, 'aria-label': title });
  input.addEventListener('input', () => onLive(+input.value));
  input.addEventListener('change', () => onDone(+input.value));
  const reset = !near(value, neutral) ? el('button', { class: 'sl-reset', type: 'button', title: t('g.resetOne'), 'aria-label': t('g.resetOne'), text: '↺', onclick: () => onDone(neutral) }) : null;
  const pct = ((neutral - min) / (max - min)) * 100;
  input.style.setProperty('--mid', `${pct}%`);
  return el('div', { class: 'sl words' },
    el('div', { class: 'sl-head' }, el('span', { text: title }), reset),
    el('span', { class: 'end', text: ends ? ends[0][lang()] : '−' }), input, el('span', { class: 'end', text: ends ? ends[1][lang()] : '+' }));
}

function slider({ title, min, max, step = 0.01, value, unit = '', thumbs = null, onLive, onDone }) {
  const input = el('input', { type: 'range', min, max, step, value, 'aria-label': title });
  const out = el('output', { text: fmt(value, unit) });
  input.addEventListener('input', () => { const v = +input.value; out.textContent = fmt(v, unit); onLive(v); });
  input.addEventListener('change', () => onDone(+input.value));
  const row = el('div', { class: `sl${thumbs ? '' : ' no-thumbs'}` }, el('div', { class: 'sl-head' }, el('span', { text: title }), out));
  const pic = (src) => (src ? el('img', { class: 'mt', src, alt: '', loading: 'lazy' }) : el('span', { class: 'mt blank' }));
  if (thumbs) row.append(pic(thumbs[0]), input, pic(thumbs[1]));
  else row.append(input);
  return row;
}
const fmt = (v, unit) => (unit === 'm' ? `${v.toFixed(2)} m` : `${v > 0 ? '+' : ''}${v.toFixed(2)}`);

function signinCard() {
  const a = el('a', { class: 'btn btn-twitch', href: signinUrl('/studio') });
  a.innerHTML = twitchIcon();
  a.append(el('span', { text: t('auth.signin') }));
  return el('div', { class: 'signin-card' }, el('b', { text: t('signin.title') }), el('p', { text: t('signin.p') }), a);
}

// --- tabs
function tabBody(box) {
  const base = baseOf(S.app);
  box.append(group(t('g.base'), el('div', { class: 'seg' },
    ...['M', 'F'].map((b) => el('button', { type: 'button', 'aria-pressed': String(base === b), onclick: () => setBase(b), text: t(`g.base.${b}`) })))));
  const bodies = S.catalog.bodies.filter((b) => b.base === base);
  box.append(group(t('g.bodies'), thumbGrid(bodies, {
    selected: S.app.body, src: (it) => `/catalog/thumbs/bodies/${it.id}.png`,
    onPick: (id) => edit((a) => { a.body = id; delete a.bodyMorphs; }),
  })));
  const preset = cat.bodies.get(S.app.body);
  const sliders = el('div', { class: 'sliders' });
  for (const m of S.catalog.bodyMorphs || []) {
    const value = S.app.bodyMorphs?.[m.id] ?? preset[m.id] ?? 0;
    const set = (v, opts) => edit((a) => { a.bodyMorphs = { ...(a.bodyMorphs || {}), [m.id]: v }; }, opts);
    sliders.append(slider({ title: label(m), min: m.min, max: m.max, value, unit: m.unit || '', step: m.unit === 'm' ? 0.01 : 0.02,
      onLive: (v) => set(v, { live: true }), onDone: (v) => set(v, { rerender: false }) }));
  }
  const reset = S.app.bodyMorphs ? el('button', { class: 'btn-link', type: 'button', text: t('g.reset'), onclick: () => edit((a) => { delete a.bodyMorphs; }) }) : null;
  box.append(group([el('span', { text: t('g.bodyShape') }), reset], sliders));
}

function tabFace(box) {
  const base = baseOf(S.app);
  const pic = (name) => `/img/presets/${base}/${name}.webp`;
  const anyChanged = faceOnly().some((m) => !near(S.app.face[m.id], m.default));
  box.append(el('p', { class: 'info', text: t('g.faceIntro') }));
  box.append(el('div', { class: 'form-row face-actions' },
    el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: `🎲 ${t('g.random')}`, onclick: randomFace }),
    anyChanged ? el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('g.resetFace'), onclick: () => edit((a) => { for (const m of faceOnly()) a.face[m.id] = m.default; }) }) : null));

  const section = (id, title, current, body) => {
    const det = el('details', { class: 'acc feat', open: S.openFeature === id });
    det.addEventListener('toggle', () => {
      if (det.open) {
        S.openFeature = id;
        for (const o of box.querySelectorAll('details.feat')) if (o !== det) o.open = false;
      } else if (S.openFeature === id) S.openFeature = null;
    });
    det.append(el('summary', {}, el('span', { text: title }), current ? el('span', { class: 'count', text: current }) : null), el('div', { class: 'acc-body' }, ...body));
    box.append(det);
  };

  // whole faces
  const cf = currentFace();
  section('faces', t('g.readyFaces'), cf ? label(cf) : t('g.customStyle'), [
    thumbGrid(FACES, { square: true, selected: cf?.id ?? null, src: (it) => pic(`face_${it.id}`),
      onPick: (id) => edit((a) => { Object.assign(a.face, faceValues(FACES.find((x) => x.id === id), faceOnly())); }) }),
  ]);

  // «اللحية والشارب» (men): styles with pictures, length / moustache controls, colour, a one-tap side view
  if (base === 'M') {
    const beards = S.catalog.facialHair.filter((h) => fits(h, S.app.body));
    const isMous = (h) => h.id.startsWith('mustache_') || h.id === 'beard_mustache';
    const pickBeard = (id) => { edit((a) => { if (id) a.facialHair = { style: id, color: a.facialHair?.color || a.hair.color }; else delete a.facialHair; }); setView('head'); };
    const opts = (none) => ({ square: true, none, selected: S.app.facialHair?.style ?? null, src: (it) => `/catalog/thumbs/facialHair/${it.id}.png`, onPick: pickBeard });
    const fh = S.app.facialHair;
    const body = [el('div', { class: 'form-row', style: { marginBottom: '10px' } }, profileButton()),
      el('div', { class: 'sub', text: t('g.facialHair') }), thumbGrid(beards.filter((h) => !isMous(h)), opts(t('g.cleanShaven'))),
      el('div', { class: 'sub', text: t('g.mustache') }), thumbGrid(beards.filter(isMous), opts(null))];
    if (fh) {
      const shell = !!S.kit.parts[`facialHair/${fh.style}`]?.file;
      if (shell) {
        const sl = el('div', { class: 'sliders fine' });
        for (const m of S.catalog.faceMorphs.filter((x) => x.group === 'beard')) {
          const set = (v, o) => edit((a) => { a.face[m.id] = v; }, o);
          sl.append(wordSlider({ title: label(m), min: m.min, max: m.max, value: S.app.face[m.id] ?? 0, neutral: m.default, ends: BEARD_ENDS[m.id],
            onLive: (v) => set(v, { live: true }), onDone: (v) => set(v) }));
        }
        body.push(sl);
      }
      body.push(el('div', { class: 'sub', text: t('g.facialHairColor') }), swatches(S.catalog.hairColors, { selected: fh.color, onPick: (id) => edit((a) => { a.facialHair.color = id; }) }));
    }
    section('beard', t('g.beardSection'), fh ? label(cat.facialHair.get(fh.style)) : t('g.cleanShaven'), body);
  }

  for (const f of FEATURES) {
    const cur = currentStyle(f);
    const body = [];
    if (f.id === 'brows') {
      // the brow hair itself (shape and colour) lives here too: it is part of the face
      body.push(el('div', { class: 'sub', text: t('g.browStyle') }), thumbGrid(S.catalog.brows.filter((h) => fits(h, S.app.body)), {
        square: true, selected: S.app.brows.style, src: (it) => `/catalog/thumbs/brows/${it.id}.png`, onPick: (id) => edit((a) => { a.brows.style = id; }),
      }));
      body.push(el('div', { class: 'sub', text: t('g.browColor') }), swatches(S.catalog.hairColors, { selected: S.app.brows.color, onPick: (id) => edit((a) => { a.brows.color = id; }) }));
      body.push(el('div', { class: 'sub', text: t('g.browPos') }));
    }
    body.push(thumbGrid(f.styles, { square: f.crop === 'face', ratio: f.crop === 'face' ? '' : 'r32', selected: cur?.id ?? null, src: (it) => pic(`${f.id}_${it.id}`), onPick: (id) => applyStyle(f, f.styles.find((x) => x.id === id)) }));

    // fine-tuning
    const open = S.fineTune.has(f.id);
    const changed = featMorphs(f.id).some((m) => !near(S.app.face[m.id], m.default));
    body.push(el('div', { class: 'fine-bar' },
      el('button', { class: 'btn-link', type: 'button', 'aria-expanded': String(open), text: open ? t('g.fineHide') : t('g.fineShow'),
        onclick: () => { if (open) S.fineTune.delete(f.id); else S.fineTune.add(f.id); renderPanel(); } }),
      changed ? el('button', { class: 'btn-link', type: 'button', text: t('g.resetPart'),
        onclick: () => edit((a) => { for (const m of featMorphs(f.id)) a.face[m.id] = m.default; }) }) : null));
    if (open) {
      const sl = el('div', { class: 'sliders fine' });
      const set = (id) => (v, opts) => edit((a) => { a.face[id] = v; }, opts);
      if (f.id === 'shape') {
        const shapeId = SHAPES.find((id) => S.app.face[id] > 0 && S.app.face[id] === Math.max(...SHAPES.map((x) => S.app.face[x])));
        if (shapeId) {
          const v = S.app.face[shapeId];
          const setS = (val, opts) => edit((a) => { a.face[shapeId] = Math.max(0.02, val); }, opts);
          sl.append(wordSlider({ title: t('g.strength'), min: 0, max: 1, value: v, neutral: SHAPE_STRENGTH, ends: [{ ar: 'خفيف', en: 'Subtle' }, { ar: 'قوي', en: 'Strong' }],
            onLive: (x) => setS(x, { live: true }), onDone: (x) => setS(x) }));
        }
      }
      for (const m of featMorphs(f.id)) {
        if (SHAPES.includes(m.id)) continue;
        sl.append(wordSlider({ title: label(m), min: m.min, max: m.max, value: S.app.face[m.id], neutral: m.default, ends: MORPH_ENDS[m.id],
          onLive: (v) => set(m.id)(v, { live: true }), onDone: (v) => set(m.id)(v) }));
      }
      body.push(sl);
    }
    const name = f.id === 'brows' ? t('group.browsAll') : t(`group.${f.id}`);
    section(f.id, name, cur ? label(cur) : t('g.customStyle'), body);
  }
}

function tabSkin(box) {
  box.append(group(t('g.skin'), swatches(S.catalog.skinTones, { selected: S.app.skin, onPick: (id) => edit((a) => { a.skin = id; }) })));
  box.append(group(t('g.eyes'), swatches(S.catalog.eyeColors, { selected: S.app.eyes.color, img: (it) => `/catalog/thumbs/eyeColors/${it.id}.png`, onPick: (id) => edit((a) => { a.eyes = { color: id }; }) })));
  const preview = el('img', { src: v(`/catalog/thumbs/skinTones/${S.app.skin}.png`), alt: '', style: { width: '160px', borderRadius: '14px', marginTop: '6px', boxShadow: '0 0 0 1px var(--line)' } });
  box.append(preview);
}

function tabHair(box) {
  const body = S.app.body;
  if (S.app.clothing.headwear) box.append(el('p', { class: 'info', text: t('g.hairHidden') }));
  box.append(group(t('g.hair'), thumbGrid(S.catalog.hair.filter((h) => fits(h, body)), {
    square: true, selected: S.app.hair.style, src: (it) => `/catalog/thumbs/hair/${it.id}.png`, onPick: (id) => edit((a) => { a.hair.style = id; }),
  })));
  box.append(group(t('g.hairColor'), swatches(S.catalog.hairColors, { selected: S.app.hair.color, onPick: setHairColor })));
  if (baseOf(S.app) === 'M') box.append(el('p', { class: 'info', text: t('g.beardMoved') }));
}

function setPicker(base) {
  // «أطقم الألعاب»: complete sets by family; trying one changes only the clothes (face, beard and body stay)
  const wrap = el('div');
  for (const fam of SET_FAMILIES) {
    const sets = GAME_SETS.filter((x) => x.family === fam.id);
    wrap.append(el('div', { class: 'sub', text: label(fam) }));
    wrap.append(thumbGrid(sets, { wide: true, selected: GAME_SETS.find((x) => wearsSet(S.app, x, base))?.id ?? null,
      src: (it) => `/img/presets/sets/${base}/${it.id}.webp`, onPick: (id) => trySet(GAME_SETS.find((x) => x.id === id)) }));
  }
  return wrap;
}

function trySet(set) {
  const base = baseOf(S.app);
  editWithUndo((a) => applySet(a, set, base, S.catalog), t('set.worn', { name: label(set) }));
}

function layerPicker(box, outfit) {
  for (const sl of layersOf(outfit.id)) {
    const items = S.catalog.accessories.filter((x) => x.slot === sl && fits(x, S.app.body));
    if (!items.length) continue;
    if (sl === 'neck' && coversNeck(S.app.clothing.headwear?.id)) { box.append(group(t('slot.neck'), el('p', { class: 'info', text: t('slot.neckScarf') }))); continue; }
    const cur = accIn(S.app, sl);
    box.append(group([el('span', { text: t(`slot.${sl}`) }), el('span', { class: 'note', text: t('slot.note') })], thumbGrid(items, {
      square: true, none: t('g.none'), selected: cur?.id ?? null, src: (it) => `/catalog/thumbs/accessories/${it.id}.png`,
      onPick: (id) => {
        const old = accIn(S.app, sl);
        if (id && old && old.id !== id) {
          editWithUndo((a) => putAccessory(a, sl, id), t('slot.swapped', { old: label(cat.accessories.get(old.id)), new: label(cat.accessories.get(id)), slot: t(`slot.${sl}`) }));
        } else edit((a) => putAccessory(a, sl, id));
      },
    })));
    if (cur) {
      const it = cat.accessories.get(cur.id);
      box.append(group(t('g.layerColors', { name: label(it) }), slotEditor(it, cur.colors, (slot, c, opts) => edit((a) => { const x = accIn(a, sl); x.colors = { ...x.colors, [slot]: c }; }, opts))));
    }
  }
}

const SCARVES = ['hijab', 'shayla'];
const mainOf = (item, colors) => (colors?.main || item?.colorSlots?.find((x) => x.id === 'main')?.default || '#131315').toLowerCase();
function setFaceCover(id) {
  // A niqab is worn over a hijab or shayla. Putting the first one on adds the scarf if needed and gives it the niqab's
  // colour, so the two read as one garment; taking the niqab off puts the earlier headwear back.
  let droppedNeck = null;
  edit((a) => {
    const allowed = cat.outfits.get(a.clothing.outfit.id).allowsHeadwear;
    const may = (x) => !Array.isArray(allowed) || allowed.includes('*') || allowed.includes(x);
    const hw = a.clothing.headwear?.id;
    const prev = accIn(a, 'face');
    if (id) {
      const item = cat.accessories.get(id);
      if (!prev) {
        const before = a.clothing.headwear ? clone(a.clothing.headwear) : null;
        const main = hw === 'niqab' ? mainOf(cat.headwear.get('niqab'), a.clothing.headwear.colors) : mainOf(item);
        const pick = SCARVES.includes(hw) ? hw : SCARVES.find(may);
        if (pick) a.clothing.headwear = { id: pick, colors: { ...(pick === hw ? a.clothing.headwear.colors : {}), main } };
        if (pick && accIn(a, 'neck')) { droppedNeck = label(cat.accessories.get(accIn(a, 'neck').id)); putAccessory(a, 'neck', null); }
        S.beforeNiqab = { headwear: before, scarf: pick || hw || null };
        putAccessory(a, 'face', id, hw === 'niqab' ? { main } : undefined);
      } else {
        // another cut: keep the colours the two cuts share
        const keep = Object.fromEntries(Object.entries(prev.colors || {}).filter(([k]) => item.colorSlots?.some((x) => x.id === k)));
        putAccessory(a, 'face', id, Object.keys(keep).length ? keep : undefined);
      }
    } else {
      putAccessory(a, 'face', null);
      const b = S.beforeNiqab;
      S.beforeNiqab = null;
      // the earlier headwear returns, unless the viewer changed the scarf while the niqab was on
      const sc = a.clothing.headwear;
      const untouched = b && prev && (sc?.id || null) === b.scarf
        && (!sc || !SCARVES.includes(sc.id) || mainOf(cat.headwear.get(sc.id), sc.colors) === mainOf(cat.accessories.get(prev.id), prev.colors));
      if (untouched) { if (b.headwear) a.clothing.headwear = b.headwear; else delete a.clothing.headwear; }
    }
  });
  if (droppedNeck) toast(t('layer.underScarf', { items: droppedNeck }), 'ok', 6000);
  if (id) setView('head');
}
/** The niqab's colour; a scarf that had the same colour follows it. */
function setFaceCoverColor(slot, c, opts) {
  edit((a) => {
    const x = accIn(a, 'face');
    const sc = a.clothing.headwear;
    if (slot === 'main' && sc && SCARVES.includes(sc.id) && mainOf(cat.headwear.get(sc.id), sc.colors) === mainOf(cat.accessories.get(x.id), x.colors)) sc.colors = { ...sc.colors, main: c };
    x.colors = { ...x.colors, [slot]: c };
  }, opts);
}

/** «أغطية الوجه»: the niqab cuts, their colour and the one-tap side view. A man's character gets a pointer instead. */
function faceCovers(box, body, base) {
  const covers = S.catalog.accessories.filter((x) => x.slot === 'face' && fits(x, body));
  if (!covers.length) {
    if (base === 'M' && S.catalog.accessories.some((x) => x.slot === 'face')) {
      box.append(group(t('g.faceCovers'), el('p', { class: 'info', text: t('g.faceCoversWomen') }),
        el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('g.faceCoversSwitch'), onclick: () => { setBase('F'); $('[data-panel]').scrollTop = 0; } })));
    }
    return;
  }
  const cur = accIn(S.app, 'face');
  box.append(group([el('span', { text: t('g.faceCovers') }), el('span', { class: 'note', text: t('g.faceCoversNote') })], thumbGrid(covers, {
    square: true, none: t('g.none'), selected: cur?.id ?? null, src: (it) => `/catalog/thumbs/accessories/${it.id}.png`, onPick: setFaceCover,
  }), cur ? el('div', { class: 'form-row', style: { marginTop: '10px' } }, profileButton()) : null));
  if (cur) box.append(group(t('g.faceCoverColors'), slotEditor(cat.accessories.get(cur.id), cur.colors, setFaceCoverColor)));
}

function tabOutfit(box) {
  const body = S.app.body;
  const base = baseOf(S.app);
  const all = S.catalog.outfits.filter((o) => fits(o, body));
  const grid = (list) => thumbGrid(list, { wide: true, selected: S.app.clothing.outfit.id, src: (it) => `/catalog/thumbs/outfits/${it.id}.png`, onPick: setOutfit });
  if (base === 'F') faceCovers(box, body, base);
  box.append(group([el('span', { text: t('g.gameSets') }), el('span', { class: 'note', text: t('g.gameSetsNote') })], setPicker(base)));
  box.append(group(t('g.outfitFormal'), grid(all.filter((o) => !isCostume(o.id) && !o.set))));
  const games = all.filter((o) => isCostume(o.id));
  if (games.length) box.append(group([el('span', { text: t('g.outfitGames') }), el('span', { class: 'note', text: t('g.outfitGamesNote') })], grid(games)));
  const setPieces = all.filter((o) => o.set);
  if (setPieces.length) box.append(group(t('g.setPieces'), grid(setPieces)));
  const outfit = cat.outfits.get(S.app.clothing.outfit.id);
  const looks = LOOKS[outfit.id] || [];
  if (looks.length) {
    const on = looks.find((l) => wearsLook(S.app, l));
    box.append(group([el('span', { text: t('g.looks') }), el('span', { class: 'note', text: t('g.looksNote') })], thumbGrid(looks, {
      selected: on?.id ?? null, src: (it) => `/img/presets/looks/${outfit.id}_${it.id}.webp`,
      onPick: (id) => edit((a) => applyLook(a, looks.find((l) => l.id === id), outfit.allowsHeadwear, base)),
    })));
  }
  box.append(group(t('g.outfitColors'), slotEditor(outfit, S.app.clothing.outfit.colors, (slot, c, opts) => edit((a) => { a.clothing.outfit.colors = { ...a.clothing.outfit.colors, [slot]: c }; }, opts))));
  layerPicker(box, outfit);
  const allowed = outfit.allowsHeadwear;
  const hws = S.catalog.headwear.filter((h) => fits(h, body) && (!Array.isArray(allowed) || allowed.includes('*') || allowed.includes(h.id)));
  if (!hws.length) box.append(group(t('g.headwear'), el('p', { class: 'info', text: t('g.headwearNone') })));
  else {
    box.append(group(t('g.headwear'), thumbGrid(hws, {
      square: true, none: t('g.none'), selected: S.app.clothing.headwear?.id ?? null, src: (it) => `/catalog/thumbs/headwear/${it.id}.png`,
      onPick: (id) => {
        const neck = coversNeck(id) ? accIn(S.app, 'neck') : null;
        edit((a) => {
          if (id) a.clothing.headwear = { id }; else delete a.clothing.headwear;
          const fc = accIn(a, 'face');
          if (fc && SCARVES.includes(id)) a.clothing.headwear.colors = { main: mainOf(cat.accessories.get(fc.id), fc.colors) };   // the other scarf, in the niqab's colour
          else if (fc) putAccessory(a, 'face', null);      // a niqab needs its scarf
          if (neck) putAccessory(a, 'neck', null);
          S.beforeNiqab = null;
        });
        if (neck) toast(t('layer.underScarf', { items: label(cat.accessories.get(neck.id)) }), 'ok', 6000);
      },
    })));
    if (S.app.clothing.headwear) {
      const hw = cat.headwear.get(S.app.clothing.headwear.id);
      box.append(group(t('g.headwearColors'), slotEditor(hw, S.app.clothing.headwear.colors, (slot, c, opts) => edit((a) => { a.clothing.headwear.colors = { ...a.clothing.headwear.colors, [slot]: c }; }, opts))));
    }
  }
  if (base !== 'F') faceCovers(box, body, base);
}

function tabExtras(box) {
  const body = S.app.body;
  const cur = accIn(S.app, 'eyes');
  box.append(group(t('g.accessories'), thumbGrid(S.catalog.accessories.filter((x) => x.slot === 'eyes' && fits(x, body)), {
    square: true, none: t('g.none'), selected: cur?.id ?? null, src: (it) => `/catalog/thumbs/accessories/${it.id}.png`,
    onPick: (id) => edit((a) => putAccessory(a, 'eyes', id)),
  })));
  if (cur) {
    const it = cat.accessories.get(cur.id);
    box.append(group(t('g.accColors'), slotEditor(it, cur.colors, (slot, c, opts) => edit((a) => { const x = accIn(a, 'eyes'); x.colors = { ...x.colors, [slot]: c }; }, opts))));
  }
}

/** One tap: turn the preview to the side (and back). */
function profileButton() {
  const on = S.profile;
  return el('button', { class: 'btn btn-ghost btn-sm', type: 'button', 'aria-pressed': String(!!on), text: on ? t('view.front') : t('view.profile'),
    onclick: () => { S.profile = !on; S.view?.setAngle(S.profile ? 90 : 0); renderPanel(); } });
}

// ------------------------------------------------------------------------------------------------- status, save, publish
function isDirty() { return !S.published || stableStringify(S.published.appearance) !== stableStringify(S.app); }

function renderStatus() {
  const box = $('[data-status]');
  const btn = $('[data-publish]');
  const badge = $('[data-badge]');
  const dot = badge.querySelector('.dot');
  const set = (title, sub, state) => {
    box.textContent = '';
    box.append(el('b', { text: title }), el('span', { text: sub }));
    dot.className = `dot ${state}`;
    badge.lastElementChild.textContent = title;
  };
  if (!S.me.user) {
    set(t('pub.guest'), t('pub.guestSub'), '');
    btn.textContent = t('pub.signin');
    btn.className = 'btn btn-twitch';
    btn.disabled = false;
    return;
  }
  btn.className = 'btn btn-gold';
  btn.textContent = S.publishing ? t('pub.publishing') : t('pub.publish');
  btn.disabled = S.publishing || !isDirty();
  if (!S.published) set(t('pub.never'), t('pub.pendingNever'), 'pending');
  else if (isDirty()) set(t('pub.pending'), t('pub.pendingSub', { rev: S.published.revision }), 'pending');
  else set(t('pub.live', { rev: S.published.revision }), t('pub.liveSub', { time: formatTime(S.published.updatedAt) }), 'live');
}

function saveLocal() {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ appearance: S.app, savedAt: new Date().toISOString() })); } catch {}
}

let saveTimer = 0;
function scheduleSave() {
  saveLocal();
  if (!S.me.user) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await request('PUT', '/me/draft', { appearance: S.app }); }
    catch (e) { if (e.status === 401) { S.me.user = null; renderStatus(); } else toast(t('save.fail'), 'bad'); }
  }, 1500);
}

async function publish() {
  if (!S.me.user) { saveLocal(); location.href = signinUrl('/studio'); return; }
  if (S.publishing) return;
  S.publishing = true;
  renderStatus();
  try {
    clearTimeout(saveTimer);
    const res = await request('POST', '/me/publish', { appearance: S.app });
    S.published = res.published;
    saveLocal();
    if (res.changed) {
      dialog({ seal: 'II', title: t('pub.doneT'), text: t('pub.doneP', { rev: res.published.revision }), buttons: [{ text: t('pub.ok'), class: 'btn-gold', value: 'ok' }] });
    } else toast(t('pub.same'));
  } catch (e) {
    if (e.status === 401) { saveLocal(); location.href = signinUrl('/studio'); return; }
    toast(t('pub.fail', { msg: e.message }), 'bad', 6000);
  } finally {
    S.publishing = false;
    renderStatus();
  }
}

async function deleteMyData() {
  const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('del.title'), text: t('del.p'), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null },
    { text: t('del.confirm'), class: 'btn-dark', value: 'yes' },
  ] });
  if (ok !== 'yes') return;
  try {
    await request('DELETE', '/me');
    try { localStorage.removeItem(LOCAL_KEY); } catch {}
    location.href = '/?deleted=1';
  } catch (e) { toast(e.message, 'bad'); }
}

boot().catch((e) => { console.error(e); toast(t('conn.fail'), 'bad', 8000); });
