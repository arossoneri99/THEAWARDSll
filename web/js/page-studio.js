// The character studio: editor panel + 3D view + draft / publish.
import { initChrome, request, toast, dialog, signinUrl, twitchIcon, BUILD, v } from './site.js';
import { t, label, lang, onLang, formatTime } from './i18n.js';
import { validateAppearance, defaultAppearance, stableStringify } from '../../src/shared/avatarSchema.js';
import { MORPH_ENDS, SHAPES, SHAPE_STRENGTH, FEATURES, FACES, faceValues, EXTRA_COLORS, LOOKS, applyLook, wearsLook, isCostume, GAME_SETS, SET_FAMILIES, applySet, wearsSet, BEARD_ENDS, coversNeck } from './presets.js';
import { SLOTS, OPTIONS, PRESETS, SPEECH_SAMPLE, MOVEMENT_VERSION, option as mvOption, preset as mvPreset, allowed as mvAllowed, validateMovement, resolveMovement, fromPreset, matchesPreset, motionCatalogJson } from '../../src/shared/motionCatalog.js';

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
  motion: '<circle cx="13.5" cy="4.3" r="2.2"/><path d="M13 8.2 10.8 14l3.2 2.6.8 4.9M10.8 14l-2.6 6.5M13 8.2 9.2 10l-1.4 3.2M13 8.2l3.2 2.8 2.8.4"/><path d="M3.5 9.5h2.6M2.5 13h2.6" opacity=".55"/>',
};
const TABS = ['body', 'face', 'skin', 'hair', 'outfit', 'extras', 'motion'];
// the camera follows the tab: face work is done close up
const TAB_VIEW = { body: 'body', face: 'head', skin: 'head', hair: 'head', outfit: 'body', extras: 'head', motion: 'body' };

// ------------------------------------------------------------------------------------------------- state
const S = {
  catalog: null, kit: null, view: null, me: { user: null },
  app: null,                 // the appearance being edited (always valid & canonical)
  mov: null,                 // the movement profile being edited (valid & canonical), or null = the show picks everything
  published: null,           // { revision, updatedAt, appearance, movement } | null
  memory: {},                // base → last appearance used with that base (switching back restores it)
  tab: 'body',
  openFeature: 'faces',      // the open section of the face tab
  openSlot: null,            // the open section of the movement tab
  fineTune: new Set(),       // face sections showing their sliders
  moreColors: new Set(),     // colour slots showing the extra colours
  undo: [], redo: [],        // earlier / undone designs: { app, mov }
  liveStart: null,           // the design before a slider drag began
  saving: null, publishing: false,
  stage: null, stageLoading: null,   // the motion player (web/js/motion, or its stand-in), loaded when the movement tab opens
  play: { mode: 'idle', paused: false, moment: null, slot: null, option: null },   // what the player is showing
  speechCam: 'close',        // «تجربة الكلام» starts close enough to judge the lips
  cup: 'mini',               // which trophy the previews hand over: the miniature (right hand) or the full-size cup (both hands)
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
  ({ app: S.app, mov: S.mov } = pickStart());
  // /studio?tab=motion (or #motion) opens a tab directly
  const wanted = new URLSearchParams(location.search).get('tab') || location.hash.slice(1);
  if (TABS.includes(wanted)) S.tab = wanted;

  buildTabs();
  renderPanel();
  renderStatus();
  onLang(() => { buildTabs(); renderPanel(); renderStatus(); renderPlay(); });
  initPlayBar();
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
    if (S.tab === 'motion') ensureStage();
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

/** Where editing starts: the newest of this browser's draft, the server draft and the published design
 *  (the appearance and the movement profile always come from the same one). */
function pickStart() {
  let local = null;
  try { local = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null'); } catch {}
  const cands = [];
  if (local?.appearance) cands.push({ app: local.appearance, mov: local.movement, at: Date.parse(local.savedAt) || 0 });
  if (S.me.draft?.appearance) cands.push({ app: S.me.draft.appearance, mov: S.me.draft.movement, at: Date.parse(S.me.draft.updatedAt) || 0 });
  if (S.me.published?.appearance) cands.push({ app: S.me.published.appearance, mov: S.me.published.movement, at: Date.parse(S.me.published.updatedAt) || 0 });
  cands.sort((a, b) => b.at - a.at);
  for (const c of cands) { const n = normalise(c.app); if (n) return { app: n, mov: validateMovement(c.mov).movement }; }
  return { app: defaultAppearance(S.catalog, 'M'), mov: null };
}

// ------------------------------------------------------------------------------------------------- edits
// One history for the whole design: a step back takes back the last change, whether it was a colour or a walk.
const snap = () => ({ app: S.app, mov: S.mov });
const sameDesign = (a, b) => stableStringify(a.app) === stableStringify(b.app) && stableStringify(a.mov) === stableStringify(b.mov);
function remember(before) {
  if (sameDesign(before, snap())) return;
  S.undo.push(before);
  if (S.undo.length > 100) S.undo.shift();
  S.redo = [];
}

/** Apply an edit. `live` = while a slider moves: update the view only, re-render nothing. */
function commit(next, { live = false, rerender = true } = {}) {
  const n = normalise(next);
  if (!n) { toast(t('pub.invalid', { msg: validateAppearance(next, S.catalog).errors[0]?.[lang()] || '' }), 'bad'); return; }
  const before = S.liveStart || snap();
  if (live) S.liveStart ||= snap();
  const swapsBefore = swapCount(before.app);
  S.app = n;
  S.view?.setAppearance(n);
  if (live) return;
  S.liveStart = null;
  remember(before);
  syncStage();
  // the outfit never deletes a movement choice: it is kept, and the viewer is told once what happens instead
  if (S.tab !== 'motion' && swapsBefore === 0 && swapCount(n) > 0) toast(t('mv.outfitSwap'), 'ok', 7000);
  renderHistory();
  if (rerender) renderPanel();
  renderStatus();
  scheduleSave();
}
const edit = (fn, opts) => { const a = clone(S.app); fn(a); commit(a, opts); };

/** Apply a change of the movement profile (`null` = nothing chosen: the show picks). */
function commitMovement(next) {
  const before = snap();
  S.mov = next ? validateMovement(next).movement : null;
  remember(before);
  syncStage();
  renderHistory(); renderPanel(); renderStatus(); scheduleSave();
}

function restore(design) {
  S.app = design.app;
  S.mov = design.mov;
  S.view?.setAppearance(S.app);
  syncStage();
  renderPanel(); renderStatus(); renderHistory(); scheduleSave();
}
function undo() { if (!S.undo.length) return; S.redo.push(snap()); restore(S.undo.pop()); }
function redo() { if (!S.redo.length) return; S.undo.push(snap()); restore(S.redo.pop()); }
function renderHistory() {
  const u = $('[data-undo]'), r = $('[data-redo]');
  if (u) u.disabled = !S.undo.length;
  if (r) r.disabled = !S.redo.length;
}

function setView(view) {
  if (S.view && S.view.view !== view) S.view.setView(view);
  syncViewButtons(view);
}
/** The «كامل / الوجه» buttons show the framing in use, also when the motion player chose it. */
function syncViewButtons(view = S.view?.view) {
  for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed', String(o.dataset.view === view));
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
  if (message) toast(message, 'ok', 7000, { label: t('hist.undo'), onClick: () => { if (stableStringify(S.undo[S.undo.length - 1]?.app) === stableStringify(before)) undo(); else { S.undo.push(snap()); restore({ app: before, mov: S.mov }); } } });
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
    const b = el('button', { class: `tab${id === 'motion' ? ' tab-motion' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(S.tab === id), onclick: () => openTab(id) });
    b.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ICONS[id]}</svg>`;
    b.append(el('span', { text: t(`tab.${id}`) }));
    box.append(b);
  }
}

function openTab(id) {
  if (S.tab === id) return;
  if (S.tab === 'motion') stopPlayback();      // leaving the movement tab: the character goes back to the still studio pose
  S.tab = id;
  buildTabs(); renderPanel(); renderPlay();
  $('[data-panel]').scrollTop = 0;
  setView(TAB_VIEW[id]);
}

function renderPanel() {
  const box = $('[data-panel]');
  const scroll = box.scrollTop;
  box.textContent = '';
  if (!S.me.user && S.tab === 'body') box.append(signinCard());
  ({ body: tabBody, face: tabFace, skin: tabSkin, hair: tabHair, outfit: tabOutfit, extras: tabExtras, motion: tabMotion })[S.tab](box);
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

// ------------------------------------------------------------------------------------------------- «الحركة والتعبير»
// The movement profile (AVATAR_CONTRACT.md section 3b). Names, hints, personalities and every rule come from the
// motion catalog (src/shared/motionCatalog.js): this file draws them and never keeps an id of its own. A choice is a
// preference; the outfit may replace it (shown, never deleted), and nothing chosen = the show picks.

/** What the outfit allows — the same three rules as the show (src/shared/celebrate.js `outfitTraits`). */
const outfitTraits = (app = S.app) => {
  const id = app?.clothing?.outfit?.id || '';
  return { long: /^(thobe|abaya|gown|wizard)/.test(id), cloak: /bisht/.test(id), jacket: /^(suit|tux|blazer)/.test(id) };
};
const mvName = (o) => (o ? (lang() === 'ar' ? o.ar : o.en) || o.id : '');
const mvHint = (o) => (o && lang() === 'ar' ? o.hintAr || '' : '');
/** A name inside a sentence: «…» (“…” in English), unless the name brings its own marks («أنا؟»). */
const quoted = (o) => { const n = mvName(o); return /^[«“"]/.test(n) ? n : lang() === 'ar' ? `«${n}»` : `“${n}”`; };
/** What will really play: every chosen slot against the outfit (`fill` = with the preview defaults where nothing is chosen). */
const resolved = (app = S.app, fill = false) => resolveMovement(S.mov, outfitTraits(app), { fill });
/** A choice that is kept but replaced by the outfit (any reason the catalog gives, except the two below). */
const outfitSwap = (r) => !!r.chosen && r.why !== 'chosen' && r.why !== 'follows';
/** How many of the viewer's choices the outfit replaces. */
const swapCount = (app = S.app) => (S.mov ? Object.values(resolved(app)).filter(outfitSwap).length : 0);
/** Why this outfit cannot do an option, in words. */
function whyNot(o, c) {
  const n = o?.needs || {};
  if (n.long === false && c.long) return t('mv.need.notLong');
  if (n.cloak === false && c.cloak) return t('mv.need.notCloak');
  if (n.jacket === true && !c.jacket) return t('mv.need.jacket');
  if (n.cloak === true && !c.cloak) return t('mv.need.cloak');
  return t('mv.need.other');
}

const SLOT = Object.fromEntries(SLOTS.map((s) => [s.id, s]));
// the ceremony in four acts: the order the viewer lives it
const PHASES = [
  { id: 'arrive', slots: ['walk'] },
  { id: 'seat', slots: ['sit', 'listen', 'clapSeated', 'clapStanding'] },
  { id: 'win', slots: ['hearName', 'rise', 'greet'] },
  { id: 'stage', slots: ['trophy', 'speech', 'pose'] },
];
const DEFAULT_MOMENTS = ['enter', 'toSeat', 'sit', 'applaud', 'hear', 'stand', 'toMic', 'trophy', 'speak', 'pose'].map((id) => ({ id }));
const moments = () => (Array.isArray(S.stage?.moments) && S.stage.moments.length ? S.stage.moments.map((m) => (typeof m === 'string' ? { id: m } : m)) : DEFAULT_MOMENTS);
const momentName = (m) => { const k = `moment.${m.id}`; const s = t(k); return s === k ? m.ar || m.id : s; };

const PLAY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.3v13.4a1 1 0 0 0 1.52.86l10.9-6.7a1 1 0 0 0 0-1.72L9.52 4.44A1 1 0 0 0 8 5.3Z"/></svg>';
const PAUSE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z"/></svg>';
const MIC_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/></svg>';
function iconBtn(cls, icon, text, onclick, props = {}) {
  const b = el('button', { class: cls, type: 'button', onclick, ...props });
  b.innerHTML = icon;
  b.append(el('span', { text }));
  return b;
}

// ---- animated thumbnails: one sprite sheet per option (/img/motion/<optionId>.webp, frames of 3:4 in one row), played
//      with CSS steps(). Until a sheet exists the card shows a still line drawing of the moment.
const STILLS = {
  walk: '<circle cx="26" cy="11" r="5"/><path d="M25 17 22 36M22 36l-7 18M22 36l8 8 1 11M25 20l-8 7-2 8M25 20l8 6 5 1"/>',
  sit: '<circle cx="21" cy="13" r="5"/><path d="M21 19v19h13v16M21 25l8 7h6M12 22v32M12 40h9"/>',
  listen: '<circle cx="21" cy="22" r="8"/><path d="M7 54c2-10 7-15 14-15s12 5 14 15M35 15c2.4 2 3.6 4.3 3.6 7s-1.2 5-3.6 7M40 10c3.7 3.4 5.5 7.4 5.5 12s-1.8 8.6-5.5 12"/>',
  clapSeated: '<circle cx="21" cy="13" r="5"/><path d="M21 19v19h13v16M21 24l9 7 5-5M21 24l10 3 4-1M12 22v32M12 40h9M40 18l3-3M41 24h4"/>',
  clapStanding: '<circle cx="22" cy="10" r="5"/><path d="M22 16v22M22 38l-5 18M22 38l5 18M22 21l9 7 5-6M22 21l10 2 4-1M41 14l3-3M42 21h4"/>',
  hearName: '<circle cx="21" cy="25" r="8"/><path d="M7 57c2-10 7-15 14-15s12 5 14 15M39 7v10M39 22.5v.5M31 6l2 3.5M47 6l-2 3.5"/>',
  rise: '<circle cx="22" cy="14" r="5"/><path d="M21 20 18 36l12 3v15M21 24l9 6M10 30v24M10 42h9M40 27V10M35 15l5-5 5 5"/>',
  greet: '<circle cx="22" cy="12" r="5"/><path d="M22 18v21M22 39l-5 17M22 39l5 17M22 23l-8 9M22 23l9-5 3-10M39 5l3-2M41 11h4"/>',
  trophy: '<path d="M16 12h16v9a8 8 0 0 1-16 0v-9ZM16 15h-5c0 6 2 9 6 9.5M32 15h5c0 6-2 9-6 9.5M24 29v8M19 37h10v7H19zM16 48h16"/>',
  pose: '<circle cx="24" cy="25" r="7"/><path d="M11 50c2-9 6-13 13-13s11 4 13 13M6 14V8h6M42 14V8h-6M6 50v6h6M42 50v6h-6"/>',
  speech: '<circle cx="19" cy="21" r="8"/><path d="M5 55c2-10 7-15 14-15s12 5 14 15M40 30v-8a3 3 0 0 0-6 0v8a3 3 0 0 0 6 0ZM31 30a6 6 0 0 0 12 0M37 36v6"/>',
};
// the walks are what the four personality cards show: each gets a drawing of its own (posture, stride, arms)
const WALK_STILLS = {
  walk_formal: '<circle cx="24" cy="10" r="5"/><path d="M24 16v20M24 36l-5 19M24 36l5 19M24 20l-4 14M24 20l4 14"/>',
  walk_calm: '<circle cx="24" cy="11" r="5"/><path d="M24 17v19M24 36l-3 19M24 36l4 18M24 21l-5 9 5 4M24 21l5 9-5 4"/>',
  walk_confident: '<circle cx="25" cy="9" r="5"/><path d="M24.5 15 22 35M22 35l-9 20M22 35l10 19M24 19l-9 11M24 19l10 10"/>',
  walk_energetic: '<circle cx="30" cy="11" r="5"/><path d="M28.5 17 22 35M22 35l-9 14-5 3M22 35l9 8-1 12M27 20l-8 4-1-7M27 20l8 6 5-5M6 24h5M4 30h6"/>',
  walk_easy: '<circle cx="26" cy="11" r="5"/><path d="M25.5 17c-1.5 6-2.5 12-2.5 19M23 36l-6 18M23 36l7 9v10M25 20l-5 9 2 6M25 20l7 8 1 7"/>',
};
const SPRITES = new Map();   // option id → { frames } once its sheet has loaded · false = no sheet · 'loading'
const spriteUrl = (id) => v(`/img/motion/${id}.webp`);
function showSprite(box, id) {
  const n = SPRITES.get(id).frames;
  box.classList.add('has-sheet');
  box.style.backgroundImage = `url("${spriteUrl(id)}")`;
  box.style.backgroundSize = `${n * 100}% 100%`;
  box.style.setProperty('--mv-end', `${(100 * n) / (n - 1)}%`);
  box.style.setProperty('--mv-still', `${(100 * Math.floor(n / 3)) / (n - 1)}%`);   // the frame shown when motion is reduced
  box.style.animation = `mv-sprite ${(n / 10).toFixed(2)}s steps(${n}) infinite`;
}
function sprite(id, slotId) {
  const box = el('div', { class: 'mv-thumb', 'data-sprite': id, 'aria-hidden': 'true' });
  box.innerHTML = `<svg viewBox="0 0 48 64" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${WALK_STILLS[id] || STILLS[slotId] || STILLS.walk}</svg>`;
  const known = SPRITES.get(id);
  if (known && known !== 'loading') showSprite(box, id);
  else if (known === undefined) {
    SPRITES.set(id, 'loading');
    const img = new Image();
    img.onload = () => {
      const frames = Math.round((img.naturalWidth / img.naturalHeight) * (4 / 3));
      if (!(frames >= 2)) { SPRITES.set(id, false); return; }
      SPRITES.set(id, { frames });
      for (const b of document.querySelectorAll(`[data-sprite="${id}"]`)) showSprite(b, id);
    };
    img.onerror = () => SPRITES.set(id, false);
    img.src = spriteUrl(id);
  }
  return box;
}

// ---- the player (stream webrt's MotionStage on the studio's own AvatarView; a stand-in with the same interface otherwise)
let playSeq = 0;
const IDLE = { mode: 'idle', paused: false, moment: null, slot: null, option: null };
function setPlay(patch) { Object.assign(S.play, patch); renderPlay(); }
function syncStage() {
  if (!S.stage) return;
  try { S.stage.setAppearanceTraits(outfitTraits()); S.stage.setMovement(S.mov); } catch (e) { console.error(e); }
}
function ensureStage() {
  if (S.stage || !S.view) return Promise.resolve(S.stage);
  S.stageLoading ||= (async () => {
    const opts = { motion: motionCatalogJson(), clipsUrl: v('/catalog/motion/clips.json'), speechRoot: '/catalog/motion/' };
    const stub = () => import('./motion-stub.js');
    let stage = null;
    try {
      const mod = await import('aw2:motion');          // scripts/build.mjs: the real player when it exists, else the stand-in
      stage = new mod.MotionStage(S.view, opts);
      if (stage.ready && typeof stage.ready.then === 'function') await stage.ready;
    } catch (e) {
      console.error('[studio] the motion player could not start; using the stand-in', e);
      try { stage?.stop?.(); } catch {}
      stage = new (await stub()).MotionStage(S.view, opts);
    }
    stage.on('moment', (e) => { syncViewButtons(); const id = typeof e === 'string' ? e : e?.id; if (id && S.play.mode === 'sequence' && S.play.moment !== id) setPlay({ moment: id }); });
    stage.on('progress', (e) => {
      const f = typeof e === 'number' ? e : e?.fraction ?? (e?.duration ? e.t / e.duration : 0);
      const bar = $('[data-play-progress]');
      if (bar) bar.style.width = `${Math.max(0, Math.min(1, f || 0)) * 100}%`;
    });
    // the moment or the sentence is over: the character goes back to the still studio pose, facing the viewer
    // (after the player has finished its own bookkeeping for this frame, and only if the viewer did not start something else)
    stage.on('end', (e) => {
      const seq = playSeq;
      setTimeout(() => { if (seq === playSeq && S.play.mode !== 'idle' && S.play.mode !== 'preview' && (!e?.mode || e.mode === S.play.mode)) stopPlayback(); }, 0);
    });
    stage.on('state', (e) => { syncViewButtons(); if (e && typeof e.paused === 'boolean' && S.play.mode !== 'idle' && e.paused !== S.play.paused) setPlay({ paused: e.paused }); });
    S.stage = stage;
    syncStage();
    if (S.tab === 'motion') { renderPanel(); renderPlay(); }
    return stage;
  })();
  return S.stageLoading;
}
/** The sequence films the character with its own cameras; afterwards the studio looks at the character from the front again. */
function frontCamera(view = null) {
  try { if (view) S.view?.setView(view, false); S.view?.setAngle(0, false); } catch (e) { console.error(e); }
  syncViewButtons();
}
async function startPlay(patch, run) {
  const my = ++playSeq;
  if (!S.stage && S.view) setPlay({ ...IDLE, mode: 'loading' });      // the clips are on their way: say so instead of doing nothing
  const stage = await ensureStage();
  if (my !== playSeq) return;                                        // the viewer asked for something else meanwhile
  if (!stage) { setPlay(IDLE); toast(t('mv.noView'), 'bad', 5000); return; }
  const afterSequence = S.play.mode === 'sequence' && patch.mode !== 'sequence';
  setPlay({ ...IDLE, ...patch });
  try {
    await run(stage);
    if (afterSequence && my === playSeq) frontCamera();
  } catch (e) {
    console.error(e);
    if (my === playSeq) { stopPlayback(); toast(t('mv.previewFail'), 'bad', 5000); }
  }
}
/** One option on the viewer's own character, in the slot's camera — what will REALLY play for this outfit. */
function previewSlot(slotId) {
  if (slotId === 'speech') return trySpeech();
  const id = resolved(S.app, true)[slotId].id;
  setView(SLOT[slotId].view);
  return startPlay({ mode: 'preview', slot: slotId, option: id }, (stage) => stage.preview(slotId, id, slotId === 'trophy' ? { trophy: S.cup } : {}));
}
/** «جرّب شخصيتك في الحفل», from any moment. */
function playSequence(from = 'enter') {
  if (S.play.mode === 'sequence' && S.stage) {
    try { S.stage.seek(from); if (S.play.paused) S.stage.resume(); } catch (e) { console.error(e); }
    setPlay({ moment: from, paused: false });
    return Promise.resolve();
  }
  return startPlay({ mode: 'sequence', moment: from }, (stage) => stage.playSequence({ from, trophy: S.cup }));
}
/** «تجربة الكلام»: the bundled sentence with the chosen delivery. */
function trySpeech(camera = S.speechCam) {
  S.speechCam = camera;
  return startPlay({ mode: 'speech', slot: 'speech', option: resolved(S.app, true).speech.id }, (stage) => stage.speak({ camera }));
}
function setSpeechCam(id) {
  S.speechCam = id;
  for (const b of document.querySelectorAll('[data-cam]')) b.setAttribute('aria-pressed', String(b.dataset.cam === id));
  if (S.play.mode !== 'speech') return;
  if (typeof S.stage?.setCamera === 'function') S.stage.setCamera(id); else trySpeech(id);
}
function stopPlayback() {
  playSeq++;
  const was = S.play.mode;
  try { S.stage?.stop(); } catch (e) { console.error(e); }
  if (was === 'sequence') frontCamera(TAB_VIEW[S.tab]);
  if (was !== 'idle') setPlay(IDLE);
}
/** A moment of the strip: the sequence jumps there and the section that shapes it opens. */
function jumpTo(momentId) {
  const slot = SLOTS.find((s) => s.moments.includes(momentId));
  if (slot && S.tab === 'motion') showSlot(slot.id);
  playSequence(momentId);
}
function showSlot(slotId) {
  S.openSlot = slotId;
  renderPanel();
  requestAnimationFrame(() => document.querySelector(`details.mv-slot[data-slot="${slotId}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
}

function momentStrip() {
  const row = el('div', { class: 'moments', role: 'group', 'aria-label': t('mv.moments') });
  moments().forEach((m, i) => row.append(el('button', { class: 'moment', type: 'button', 'data-moment': m.id,
    'aria-current': S.play.mode === 'sequence' && S.play.moment === m.id ? 'step' : null, onclick: () => jumpTo(m.id) },
    el('i', { text: String(i + 1) }), el('span', { text: momentName(m) }))));
  return row;
}
const camButton = (id) => el('button', { type: 'button', 'data-cam': id, 'aria-pressed': String(S.speechCam === id), text: t(`mv.cam.${id}`), onclick: () => setSpeechCam(id) });

/** The transport on the stage: always in sight while something plays (the stage is sticky on a phone). */
function initPlayBar() {
  $('[data-play-toggle]').addEventListener('click', () => {
    const pause = !S.play.paused;
    try { if (pause) S.stage?.pause(); else S.stage?.resume(); } catch (e) { console.error(e); }
    setPlay({ paused: pause });
  });
  $('[data-play-stop]').addEventListener('click', stopPlayback);
  $('[data-try]').addEventListener('click', () => playSequence('enter'));
  renderPlay();
}
function renderPlay() {
  const bar = $('[data-play]'), cta = $('[data-try]');
  if (!bar || !cta) return;
  const p = S.play;
  const on = p.mode !== 'idle' && S.tab === 'motion';
  bar.hidden = !on;
  cta.hidden = S.tab !== 'motion' || on;
  for (const b of document.querySelectorAll('.panel [data-moment]')) {
    if (p.mode === 'sequence' && b.dataset.moment === p.moment) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  if (!on) return;
  bar.dataset.mode = p.mode;
  const title = $('[data-play-title]');
  title.textContent = '';
  if (p.mode === 'sequence') {
    const list = moments(), i = list.findIndex((m) => m.id === p.moment);
    title.append(el('span', { text: i >= 0 ? momentName(list[i]) : t('mv.try') }));
  } else if (p.mode === 'speech') title.append(el('span', { text: t('mv.speechTry') }));
  else if (p.mode === 'loading') title.append(el('span', { text: t('mv.loading') }));
  else title.append(el('small', { text: mvName(SLOT[p.slot]) }), el('span', { text: mvName(mvOption(p.slot, p.option)) }));
  const toggle = $('[data-play-toggle]');
  toggle.innerHTML = p.paused ? PLAY_ICON : PAUSE_ICON;
  toggle.setAttribute('aria-label', t(p.paused ? 'mv.resume' : 'mv.pause'));
  toggle.title = t(p.paused ? 'mv.resume' : 'mv.pause');
  toggle.hidden = p.mode === 'preview' || p.mode === 'loading';
  const stop = $('[data-play-stop]');
  stop.setAttribute('aria-label', t('mv.stop')); stop.title = t('mv.stop');
  const cam = $('[data-play-cam]');
  cam.hidden = p.mode !== 'speech';
  if (p.mode === 'speech') cam.replaceChildren(camButton('close'), camButton('mic'));
  const row = $('[data-play-moments]');
  row.hidden = p.mode !== 'sequence';
  if (p.mode === 'sequence') {
    row.replaceChildren(...momentStrip().children);
    row.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  }
  const still = p.mode === 'preview' || p.mode === 'loading';
  $('[data-play-progress]').parentElement.hidden = still;
  if (still) $('[data-play-progress]').style.width = '0';
}

// ---- choosing
function pickPreset(id) {
  const before = S.mov;
  if (before?.preset === id && matchesPreset(before)) { previewSlot('walk'); return; }
  const handMade = !!before && !matchesPreset(before);     // choices made slot by slot are about to be replaced
  commitMovement(fromPreset(id));
  if (handMade) {
    toast(t('mv.presetApplied', { name: quoted(mvPreset(id)) }), 'ok', 7000, { label: t('hist.undo'),
      onClick: () => { if (stableStringify(S.undo[S.undo.length - 1]?.mov) === stableStringify(before)) undo(); else commitMovement(before); } });
  }
  previewSlot('walk');
}
function pickOption(slot, o) {
  const c = outfitTraits();
  const on = S.mov?.[slot.id] === o.id;
  if (!on && !mvAllowed(slot.id, o.id, c)) { toast(t('mv.disabledToast', { name: quoted(o), why: whyNot(o, c) }), 'ok', 4500); return; }
  if (!on) commitMovement({ ...(S.mov || { version: MOVEMENT_VERSION }), [slot.id]: o.id });
  previewSlot(slot.id);
}
function leaveToShow(slotId) {
  const m = { ...S.mov };
  delete m[slotId];
  commitMovement(m);
}

/** Which trophy the previews use. Not a saved choice: the show decides what is handed over on the night. */
function cupTester() {
  const b = (id) => el('button', { type: 'button', 'aria-pressed': String(S.cup === id), text: t(`mv.cup.${id}`), onclick: () => {
    if (S.cup === id) return;
    S.cup = id;
    const playing = S.play.mode;
    renderPanel();
    if (playing === 'sequence') { stopPlayback(); playSequence('trophy'); } else previewSlot('trophy');
  } });
  return el('div', { class: 'speech-try' }, el('div', { class: 'speech-row' },
    el('span', { class: 'mv-lead', text: t('mv.cup') }), el('div', { class: 'seg seg-sm', role: 'group', 'aria-label': t('mv.cup') }, b('mini'), b('grand'))));
}

function speechTester() {
  return el('div', { class: 'speech-try' },
    el('blockquote', { lang: 'ar', dir: 'rtl', text: `«${SPEECH_SAMPLE.text}»` }),
    el('div', { class: 'speech-row' },
      iconBtn('btn btn-dark btn-sm', PLAY_ICON, t('mv.speechTry'), () => trySpeech()),
      el('div', { class: 'seg seg-sm', role: 'group', 'aria-label': t('mv.cam') }, camButton('close'), camButton('mic'))));
}

function slotSection(slot, r, c) {
  const chosen = r.chosen ? mvOption(slot.id, r.chosen) : null;
  const swap = !!chosen && r.why !== 'chosen';         // the choice is kept, something else plays: the outfit cannot do it ('fallback',
                                                       // 'auto', or a reason this build does not know), or another choice decides ('follows')
  const follows = swap && r.why === 'follows';         // the rise after a reaction that ends leaning forward
  const reaction = follows ? resolved().hearName.option : null;
  const why = !swap ? '' : follows ? t('mv.need.follows', { name: quoted(reaction) }) : whyNot(chosen, c);
  const det = el('details', { class: 'acc feat mv-slot', 'data-slot': slot.id, open: S.openSlot === slot.id });
  det.addEventListener('toggle', () => {
    if (det.open) {
      S.openSlot = slot.id;
      for (const o of document.querySelectorAll('details.mv-slot')) if (o !== det) o.open = false;
    } else if (S.openSlot === slot.id) S.openSlot = null;
  });
  const now = !chosen ? t('mv.auto') : !swap ? mvName(chosen) : r.id ? t('mv.insteadShort', { name: mvName(r.option) }) : t('mv.showPicks');
  const body = [];
  if (mvHint(slot)) body.push(el('p', { class: 'mv-hint', text: mvHint(slot) }));
  if (slot.id === 'speech') body.push(speechTester());
  if (slot.id === 'trophy') body.push(cupTester());
  if (follows) body.push(el('p', { class: 'info mv-kept', text: t('mv.keptFollows', { chosen: quoted(chosen), reaction: quoted(reaction), name: quoted(r.option) }) }));
  else if (swap) body.push(el('p', { class: 'info mv-kept', text: t(r.id ? 'mv.keptInstead' : 'mv.keptAuto', { chosen: quoted(chosen), why, name: r.option ? quoted(r.option) : '' }) }));
  const grid = el('div', { class: 'thumbs mv-opts' });
  for (const o of OPTIONS[slot.id]) {
    const ok = mvAllowed(slot.id, o.id, c);
    const on = r.chosen === o.id;
    const plays = swap && r.id === o.id;
    const kept = on && swap;
    grid.append(el('button', { class: `thumb mv-opt${kept ? ' kept' : ''}${plays ? ' plays' : ''}`, type: 'button', 'aria-pressed': String(on), 'aria-disabled': !ok && !on ? 'true' : null,
      title: mvHint(o) || mvName(o), onclick: () => pickOption(slot, o) },
      sprite(o.id, slot.id), el('span', { text: mvName(o) }),
      !ok ? el('em', { class: 'why', text: whyNot(o, c) }) : kept ? el('em', { class: 'why', text: why }) : plays ? el('em', { class: 'why plays', text: t('mv.playsInstead') }) : mvHint(o) ? el('small', { text: mvHint(o) }) : null));
  }
  body.push(grid);
  const notes = [];
  if (chosen && !swap && chosen.needs?.neighbour) {
    const fb = (chosen.fallback || []).map((f) => mvOption(slot.id, f)).find((f) => f && mvAllowed(slot.id, f.id, c));
    if (fb) notes.push(t('mv.neighbourNote', { name: quoted(fb) }));
  }
  if (slot.id === 'hearName') notes.push(t('mv.winNote'));
  if (slot.id === 'trophy') notes.push(t('mv.cupNote'));
  if (!chosen) notes.push(t('mv.autoNote'));
  body.push(el('div', { class: 'fine-bar mv-bar' },
    el('span', { class: 'mv-note', text: notes.join(' ') }),
    chosen ? el('button', { class: 'btn-link', type: 'button', text: t('mv.leaveToShow'), onclick: () => leaveToShow(slot.id) }) : null));
  det.append(el('summary', {}, el('span', { text: mvName(slot) }), el('span', { class: `count${swap ? ' swap' : ''}`, text: now })), el('div', { class: 'acc-body' }, ...body));
  return det;
}

function tabMotion(box) {
  ensureStage();
  const c = outfitTraits();
  const res = resolved();
  const cur = S.mov?.preset ? mvPreset(S.mov.preset) : null;
  const edited = !!cur && !matchesPreset(S.mov);

  // 1 — the four personalities: one tap fills every movement
  const row = el('div', { class: 'persona-row', role: 'group', 'aria-label': t('mv.personas') });
  for (const p of PRESETS) {
    const on = cur?.id === p.id;
    row.append(el('button', { class: 'persona', type: 'button', 'aria-pressed': String(on), title: mvHint(p) || mvName(p), onclick: () => pickPreset(p.id) },
      sprite(p.slots.walk, 'walk'), el('b', { text: mvName(p) }), on && edited ? el('span', { class: 'tag-edited', text: t('mv.edited') }) : null));
  }
  let line;
  if (cur) {
    const n = SLOTS.filter((s) => S.mov[s.id] !== cur.slots[s.id]).length;
    line = el('p', { class: 'persona-line' },
      el('span', { text: edited ? t('mv.editedLine', { name: quoted(cur), n }) : mvHint(cur) || mvName(cur) }),
      edited ? el('button', { class: 'btn-link', type: 'button', text: t('mv.backToPreset', { name: quoted(cur) }), onclick: () => commitMovement(fromPreset(cur.id)) }) : null);
  } else line = el('p', { class: 'persona-line' }, el('span', { text: t(S.mov ? 'mv.customLine' : 'mv.intro') }));
  box.append(group([el('span', { text: t('mv.personas') }), el('span', { class: 'note', text: t('mv.personasNote') })], row, line));
  const swaps = Object.values(res).filter(outfitSwap).length;
  if (swaps) box.append(el('p', { class: 'info mv-kept', text: t('mv.swaps', { n: swaps }) }));

  // 2 — watch it: the whole moment, or from any point of it
  box.append(el('div', { class: 'tryit' },
    iconBtn('btn btn-gold btn-lg tryit-btn', PLAY_ICON, t('mv.try'), () => playSequence('enter')),
    el('p', { text: t('mv.tryP') }),
    momentStrip(),
    el('div', { class: 'tryit-more' }, iconBtn('btn btn-ghost btn-sm', MIC_ICON, t('mv.speechTry'), () => { showSlot('speech'); trySpeech(); })),
    S.stage?.isStub ? el('p', { class: 'tryit-note', text: t('mv.stub') }) : null));

  // 3 — every moment of the ceremony, one section each
  for (const ph of PHASES) {
    box.append(el('h3', { class: 'mv-phase', text: t(`mv.phase.${ph.id}`) }));
    for (const id of ph.slots) box.append(slotSection(SLOT[id], res[id], c));
  }
  if (S.mov) {
    box.append(el('div', { class: 'mv-foot' }, el('button', { class: 'btn-link', type: 'button', text: t('mv.autoAll'), onclick: () => {
      const before = S.mov;
      commitMovement(null);
      toast(t('mv.autoAllDone'), 'ok', 7000, { label: t('hist.undo'), onClick: () => { if (stableStringify(S.undo[S.undo.length - 1]?.mov) === stableStringify(before)) undo(); else commitMovement(before); } });
    } })));
  }
}

// ------------------------------------------------------------------------------------------------- status, save, publish
function isDirty() {
  return !S.published || stableStringify(S.published.appearance) !== stableStringify(S.app)
    || stableStringify(S.published.movement ?? null) !== stableStringify(S.mov);
}
/** What is saved and published: the appearance and, when the viewer chose any, the movement profile. */
const design = () => (S.mov ? { appearance: S.app, movement: S.mov } : { appearance: S.app });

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
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify({ appearance: S.app, movement: S.mov, savedAt: new Date().toISOString() })); } catch {}
}

let saveTimer = 0;
function scheduleSave() {
  saveLocal();
  if (!S.me.user) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await request('PUT', '/me/draft', design()); }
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
    const res = await request('POST', '/me/publish', design());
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
