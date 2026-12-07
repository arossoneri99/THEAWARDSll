// The character studio: editor panel + 3D view + draft / publish.
import { initChrome, request, toast, dialog, signinUrl, twitchIcon } from './site.js';
import { t, label, lang, onLang, formatTime } from './i18n.js';
import { validateAppearance, defaultAppearance, stableStringify } from '../../src/shared/avatarSchema.js';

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
const FACE_GROUPS = ['shape', 'jaw', 'cheeks', 'brows', 'eyes', 'nose', 'mouth', 'ears'];

// ------------------------------------------------------------------------------------------------- state
const S = {
  catalog: null, kit: null, view: null, me: { user: null },
  app: null,                 // the appearance being edited (always valid & canonical)
  published: null,           // { revision, updatedAt, appearance } | null
  memory: {},                // base → last appearance used with that base (switching back restores it)
  tab: 'body',
  openGroups: new Set(['shape']),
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
    fetch('/catalog/catalog.json').then((r) => r.json()),
    fetch('/catalog/kit.json').then((r) => r.json()),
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

  // 3D
  const canvas = $('[data-canvas]');
  const loader = $('[data-loader]');
  const bar = $('[data-progress]');
  try {
    const { AvatarView } = await import('./avatar3d.js');
    S.view = new AvatarView(canvas, { kit, catalog, onProgress: (f) => { bar.style.width = `${Math.round(f * 100)}%`; } });
    await S.view.setAppearance(S.app);
    loader.classList.add('done');
  } catch (err) {
    console.error(err);
    loader.querySelector('.box').textContent = err?.message === 'webgl2' ? t('webgl.fail') : t('load.fail');
  }
  for (const b of document.querySelectorAll('[data-view]')) {
    b.addEventListener('click', () => {
      for (const o of document.querySelectorAll('[data-view]')) o.setAttribute('aria-pressed', String(o === b));
      S.view?.setView(b.dataset.view);
    });
  }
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
  S.app = n;
  S.view?.setAppearance(n);
  if (live) return;
  if (rerender) renderPanel();
  renderStatus();
  scheduleSave();
}
const edit = (fn, opts) => { const a = clone(S.app); fn(a); commit(a, opts); };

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

function setOutfit(id) {
  edit((a) => {
    a.clothing.outfit = { id };
    const hw = a.clothing.headwear?.id;
    const allowed = cat.outfits.get(id).allowsHeadwear;
    if (hw && Array.isArray(allowed) && !allowed.includes('*') && !allowed.includes(hw)) {
      delete a.clothing.headwear;
      toast(t('hw.dropped'));
    }
  });
}

function setHairColor(id) {
  edit((a) => {
    const old = a.hair.color;
    a.hair.color = id;
    if (a.brows.color === old) a.brows.color = id;            // brows and beard follow the hair while they matched it
    if (a.facialHair && a.facialHair.color === old) a.facialHair.color = id;
  });
}

function randomFace() {
  edit((a) => {
    for (const m of S.catalog.faceMorphs) {
      const span = m.max - m.min;
      const centre = m.default;
      const v = m.min >= 0 ? (Math.random() < 0.35 ? Math.random() * 0.6 * span : 0) : centre + (Math.random() * 2 - 1) * 0.45 * (span / 2);
      a.face[m.id] = Math.round(Math.min(m.max, Math.max(m.min, v)) * 100) / 100;
    }
  });
}

// ------------------------------------------------------------------------------------------------- panel UI
function buildTabs() {
  const box = $('[data-tabs]');
  box.textContent = '';
  for (const id of TABS) {
    if (id === 'extras' && !S.catalog.accessories.length) continue;
    const b = el('button', { class: 'tab', role: 'tab', type: 'button', 'aria-selected': String(S.tab === id), onclick: () => { S.tab = id; buildTabs(); renderPanel(); $('[data-panel]').scrollTop = 0; } });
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

function thumbGrid(items, { selected, onPick, src, wide = false, square = false, none = null }) {
  const grid = el('div', { class: `thumbs${wide ? ' wide' : ''}` });
  if (none) {
    grid.append(el('button', { class: `thumb${square ? ' sq' : ''}`, type: 'button', 'aria-pressed': String(selected === null), onclick: () => onPick(null) },
      el('div', { class: 'none', text: '∅' }), el('span', { text: none })));
  }
  for (const it of items) {
    grid.append(el('button', { class: `thumb${square ? ' sq' : ''}`, type: 'button', title: label(it), 'aria-pressed': String(selected === it.id), onclick: () => onPick(it.id) },
      el('img', { src: src(it), alt: '', loading: 'lazy', width: 256, height: square ? 256 : 384 }), el('span', { text: label(it) })));
  }
  return grid;
}

function swatches(items, { selected, onPick, img = null }) {
  const row = el('div', { class: 'swatches' });
  for (const it of items) {
    const b = el('button', { class: `sw${img ? ' img' : ''}`, type: 'button', title: label(it), 'aria-label': label(it), 'aria-pressed': String(selected === it.id), onclick: () => onPick(it.id) });
    if (img) b.style.backgroundImage = `url("${img(it)}")`;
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
    if (slot.free) {
      const input = el('input', { type: 'color', value: cur, 'aria-label': t('g.custom'), title: t('g.custom') });
      input.addEventListener('input', () => onSet(slot.id, input.value.toLowerCase(), { live: true }));
      input.addEventListener('change', () => onSet(slot.id, input.value.toLowerCase()));
      const custom = el('label', { class: 'sw-custom', 'data-active': String(!pal.includes(cur)), title: t('g.custom') }, input);
      if (!pal.includes(cur)) custom.style.background = cur;
      row.append(custom);
    }
    wrap.append(el('div', { class: 'slot' },
      el('div', { class: 'slot-label' }, el('span', { text: label(slot) }), !slot.free ? el('span', { class: 'note', text: `· ${t('g.paletteOnly')}` }) : null),
      row));
  }
  return wrap;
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
  const changed = S.catalog.faceMorphs.filter((m) => S.app.face[m.id] !== m.default).length;
  box.append(el('p', { class: 'info', text: t('g.faceIntro') }));
  box.append(el('div', { class: 'form-row', style: { marginBottom: '16px', gap: '8px' } },
    el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('g.random'), onclick: randomFace }),
    changed ? el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('g.reset'), onclick: () => edit((a) => { for (const m of S.catalog.faceMorphs) a.face[m.id] = m.default; }) }) : null));
  for (const g of FACE_GROUPS) {
    const morphs = S.catalog.faceMorphs.filter((m) => m.group === g);
    if (!morphs.length) continue;
    const n = morphs.filter((m) => S.app.face[m.id] !== m.default).length;
    const det = el('details', { class: 'acc', open: S.openGroups.has(g) });
    det.addEventListener('toggle', () => { if (det.open) S.openGroups.add(g); else S.openGroups.delete(g); });
    const sl = el('div', { class: 'sliders' });
    for (const m of morphs) {
      const set = (v, opts) => edit((a) => { a.face[m.id] = v; }, opts);
      sl.append(slider({ title: label(m), min: m.min, max: m.max, value: S.app.face[m.id], step: 0.02,
        // a 0 … 1 morph has no "min" picture in the catalog (its minimum is the neutral face)
        thumbs: [m.min < 0 ? `/catalog/thumbs/faceMorphs/${m.id}_min.png` : null, `/catalog/thumbs/faceMorphs/${m.id}_max.png`],
        onLive: (v) => set(v, { live: true }), onDone: (v) => set(v, { rerender: false }) }));
    }
    det.append(el('summary', {}, el('span', { text: t(`group.${g}`) }), n ? el('span', { class: 'count', text: t('group.changed', { n }) }) : null), el('div', { class: 'acc-body' }, sl));
    box.append(det);
  }
}

function tabSkin(box) {
  box.append(group(t('g.skin'), swatches(S.catalog.skinTones, { selected: S.app.skin, onPick: (id) => edit((a) => { a.skin = id; }) })));
  box.append(group(t('g.eyes'), swatches(S.catalog.eyeColors, { selected: S.app.eyes.color, img: (it) => `/catalog/thumbs/eyeColors/${it.id}.png`, onPick: (id) => edit((a) => { a.eyes = { color: id }; }) })));
  const preview = el('img', { src: `/catalog/thumbs/skinTones/${S.app.skin}.png`, alt: '', style: { width: '160px', borderRadius: '14px', marginTop: '6px', boxShadow: '0 0 0 1px var(--line)' } });
  box.append(preview);
}

function tabHair(box) {
  const body = S.app.body;
  if (S.app.clothing.headwear) box.append(el('p', { class: 'info', text: t('g.hairHidden') }));
  box.append(group(t('g.hair'), thumbGrid(S.catalog.hair.filter((h) => fits(h, body)), {
    square: true, selected: S.app.hair.style, src: (it) => `/catalog/thumbs/hair/${it.id}.png`, onPick: (id) => edit((a) => { a.hair.style = id; }),
  })));
  box.append(group(t('g.hairColor'), swatches(S.catalog.hairColors, { selected: S.app.hair.color, onPick: setHairColor })));
  box.append(group(t('g.brows'), thumbGrid(S.catalog.brows.filter((h) => fits(h, body)), {
    square: true, selected: S.app.brows.style, src: (it) => `/catalog/thumbs/brows/${it.id}.png`, onPick: (id) => edit((a) => { a.brows.style = id; }),
  })));
  box.append(group(t('g.browColor'), swatches(S.catalog.hairColors, { selected: S.app.brows.color, onPick: (id) => edit((a) => { a.brows.color = id; }) })));
  const beards = S.catalog.facialHair.filter((h) => fits(h, body));
  if (beards.length) {
    box.append(group(t('g.facialHair'), thumbGrid(beards, {
      square: true, none: t('g.none'), selected: S.app.facialHair?.style ?? null, src: (it) => `/catalog/thumbs/facialHair/${it.id}.png`,
      onPick: (id) => edit((a) => { if (id) a.facialHair = { style: id, color: a.facialHair?.color || a.hair.color }; else delete a.facialHair; }),
    })));
    if (S.app.facialHair) box.append(group(t('g.facialHairColor'), swatches(S.catalog.hairColors, { selected: S.app.facialHair.color, onPick: (id) => edit((a) => { a.facialHair.color = id; }) })));
  }
}

function tabOutfit(box) {
  const body = S.app.body;
  box.append(group(t('g.outfit'), thumbGrid(S.catalog.outfits.filter((o) => fits(o, body)), {
    wide: true, selected: S.app.clothing.outfit.id, src: (it) => `/catalog/thumbs/outfits/${it.id}.png`, onPick: setOutfit,
  })));
  const outfit = cat.outfits.get(S.app.clothing.outfit.id);
  box.append(group(t('g.outfitColors'), slotEditor(outfit, S.app.clothing.outfit.colors, (slot, c, opts) => edit((a) => { a.clothing.outfit.colors = { ...a.clothing.outfit.colors, [slot]: c }; }, opts))));
  const allowed = outfit.allowsHeadwear;
  const hws = S.catalog.headwear.filter((h) => fits(h, body) && (!Array.isArray(allowed) || allowed.includes('*') || allowed.includes(h.id)));
  if (!hws.length) { box.append(group(t('g.headwear'), el('p', { class: 'info', text: t('g.headwearNone') }))); return; }
  box.append(group(t('g.headwear'), thumbGrid(hws, {
    square: true, none: t('g.none'), selected: S.app.clothing.headwear?.id ?? null, src: (it) => `/catalog/thumbs/headwear/${it.id}.png`,
    onPick: (id) => edit((a) => { if (id) a.clothing.headwear = { id }; else delete a.clothing.headwear; }),
  })));
  if (S.app.clothing.headwear) {
    const hw = cat.headwear.get(S.app.clothing.headwear.id);
    box.append(group(t('g.headwearColors'), slotEditor(hw, S.app.clothing.headwear.colors, (slot, c, opts) => edit((a) => { a.clothing.headwear.colors = { ...a.clothing.headwear.colors, [slot]: c }; }, opts))));
  }
}

function tabExtras(box) {
  const body = S.app.body;
  const cur = S.app.accessories?.[0] || null;
  box.append(group(t('g.accessories'), thumbGrid(S.catalog.accessories.filter((x) => fits(x, body)), {
    square: true, none: t('g.none'), selected: cur?.id ?? null, src: (it) => `/catalog/thumbs/accessories/${it.id}.png`,
    onPick: (id) => edit((a) => { a.accessories = id ? [{ id }] : []; }),
  })));
  if (cur) {
    const it = cat.accessories.get(cur.id);
    box.append(group(t('g.accColors'), slotEditor(it, cur.colors, (slot, c, opts) => edit((a) => { a.accessories[0].colors = { ...a.accessories[0].colors, [slot]: c }; }, opts))));
  }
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
