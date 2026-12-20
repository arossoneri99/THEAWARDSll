// The hall as a picture and as a list, for «اختر مقعدك» and the organisers' seats page. Both are drawn from the one
// shared plan (src/shared/seatPlanPublic.js — the show application's own seats), nothing here knows a seat by itself.
//
//   buildMap(opts)      an SVG: the stage at the top, the floor (A / B and the raised sides C / D), then the upper
//                       balcony (E / F) on its own strip, because it hangs over the back rows. Same projection as the
//                       seat map of the show's Director, so the organisers and a member look at the same picture.
//                       One tab stop; the arrow keys walk from seat to seat; Enter / Space picks.
//   buildSections(opts) the same seats as plain buttons: a tab per section, a line per row, 44 px targets. This is
//                       the phone layout and the text alternative of the picture.
// `stateOf(id)` → { cls, label, disabled?, pressed?, mark? } decides how a seat looks and what a screen reader says.
import { SEAT_PLAN_PUBLIC as PLAN } from '../../src/shared/seatPlanPublic.js';
import { t } from './i18n.js';
import { el } from './ui.js';

export { PLAN };
export const SEATS = PLAN.seats;
export const SECTIONS = PLAN.sections;
const BY_ID = new Map(SEATS.map((s) => [s.id, s]));
const LEVEL = new Map(SECTIONS.map((s) => [s.id, s.level]));
export const seatOf = (id) => BY_ID.get(id) || null;
export const isSeatId = (id) => BY_ID.has(id);
export const seatName = (id) => { const s = seatOf(id); return s ? t('seat.name', { section: s.section, row: s.row, number: s.number }) : String(id ?? ''); };
export const sectionName = (id) => t('seat.section', { section: id });
export const levelName = (sectionId) => t(`seat.level.${LEVEL.get(sectionId) || 'orchestra'}`);
/** The seats of one section as rows: [{ row, seats: [seat…] }], row 1 (nearest the stage) first. */
export function rowsOf(sectionId) {
  const rows = new Map();
  for (const s of SEATS) if (s.section === sectionId) { if (!rows.has(s.row)) rows.set(s.row, []); rows.get(s.row).push(s); }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]).map(([row, seats]) => ({ row, seats: seats.sort((a, b) => a.number - b.number) }));
}

// ------------------------------------------------------------------------------------------------------- geometry
// metres → picture. x is mirrored (as in the Director's map): sections A, C, E are on the right, B, D, F on the left.
const K = 40, W = 880, CX = W / 2, R = 11;
const isBalcony = (s) => LEVEL.get(s.section) === 'balcony';
const floor = SEATS.filter((s) => !isBalcony(s)), balcony = SEATS.filter(isBalcony);
const FLOOR_Z0 = Math.min(...floor.map((s) => s.z)), FLOOR_Z1 = Math.max(...floor.map((s) => s.z));
const BALC_Z0 = Math.min(...balcony.map((s) => s.z)), BALC_Z1 = Math.max(...balcony.map((s) => s.z));
const FLOOR_TOP = 66, BALC_TOP = FLOOR_TOP + (FLOOR_Z1 - FLOOR_Z0) * K + 96;
const H = Math.ceil(BALC_TOP + (BALC_Z1 - BALC_Z0) * K + 44);
const px = (s) => CX - s.x * K;
const py = (s) => (isBalcony(s) ? BALC_TOP + (s.z - BALC_Z0) * K : FLOOR_TOP + (s.z - FLOOR_Z0) * K);

const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined && v !== false) e.setAttribute(k, v);
  for (const k of kids) if (k) e.append(k);
  return e;
}
const svgText = (cls, x, y, text) => { const e = svg('text', { class: cls, x, y, 'text-anchor': 'middle' }); e.textContent = text; return e; };

/**
 * @param {object} o
 * @param {(id) => {cls, label, disabled?, pressed?}} o.stateOf
 * @param {(id) => void} o.onPick
 * @param {() => string} o.title     the picture's accessible name
 */
export function buildMap({ stateOf, onPick, title }) {
  const root = svg('svg', { class: 'seatmap', viewBox: `0 0 ${W} ${H}`, role: 'group' });
  root.append(svg('defs', {}, svg('pattern', { id: 'seat-hatch', patternUnits: 'userSpaceOnUse', width: 6, height: 6, patternTransform: 'rotate(45)' },
    svg('rect', { width: 6, height: 6, fill: '#ebe6e2' }), svg('line', { x1: 0, y1: 0, x2: 0, y2: 6, stroke: '#8f8780', 'stroke-width': 2.4 }))));
  const texts = [];        // [element, () => text] — written again when the language changes
  const say = (cls, x, y, fn) => { const e = svgText(cls, x, y, ''); texts.push([e, fn]); root.append(e); return e; };

  // the stage, where everybody looks
  root.append(svg('rect', { class: 'sm-stage', x: CX - 4.4 * K, y: 6, width: 8.8 * K, height: 34, rx: 10 }));
  say('sm-stage-t', CX, 29, () => t('seat.stage'));
  // the balcony's own strip
  root.append(svg('line', { class: 'balc-line', x1: 24, x2: W - 24, y1: BALC_TOP - 58, y2: BALC_TOP - 58 }));
  say('cap-t', CX, BALC_TOP - 32, () => t('seat.balcony'));
  for (const sec of SECTIONS) {
    const ss = SEATS.filter((s) => s.section === sec.id);
    const cx = ss.reduce((n, s) => n + px(s), 0) / ss.length, bottom = Math.max(...ss.map(py));
    say('sec-t', cx, bottom + R + 22, () => sec.id);
  }

  const nodes = new Map();
  for (const s of SEATS) {
    const g = svg('g', { class: 'seat', role: 'button', tabindex: -1, 'data-seat': s.id, transform: `translate(${px(s).toFixed(1)} ${py(s).toFixed(1)})` },
      svg('circle', { r: R }), svg('path', { class: 'tick', d: 'M-5 0.5 L-1.5 4 L5.5 -4' }));
    nodes.set(s.id, g);
    root.append(g);
  }
  let cursor = SEATS[0].id;
  nodes.get(cursor).setAttribute('tabindex', 0);        // one tab stop for the whole picture; the arrows do the rest
  const setCursor = (id, focus) => {
    if (!nodes.has(id)) return;
    nodes.get(cursor)?.setAttribute('tabindex', -1);
    cursor = id;
    nodes.get(id).setAttribute('tabindex', 0);
    if (focus) nodes.get(id).focus();
  };
  /** The nearest seat in the direction of an arrow key, measured on the picture. */
  function neighbour(id, dx, dy) {
    const from = seatOf(id), fx = px(from), fy = py(from);
    let best = null, bestScore = Infinity;
    for (const s of SEATS) {
      if (s.id === id) continue;
      const ax = px(s) - fx, ay = py(s) - fy;
      const along = ax * dx + ay * dy, across = Math.abs(ax * dy) + Math.abs(ay * dx);
      if (along < 6 || across > along * 1.4) continue;
      const score = along + across * 2.2;
      if (score < bestScore) { bestScore = score; best = s.id; }
    }
    return best;
  }
  root.addEventListener('click', (e) => { const g = e.target.closest?.('[data-seat]'); if (!g) return; setCursor(g.dataset.seat, false); onPick(g.dataset.seat, 'map'); });
  root.addEventListener('keydown', (e) => {
    const g = e.target.closest?.('[data-seat]'); if (!g) return;
    const id = g.dataset.seat;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(id, 'map'); return; }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    const next = neighbour(id, dir[0], dir[1]);
    if (next) setCursor(next, true);
  });

  function refresh() {
    root.setAttribute('aria-label', title());
    for (const [e, fn] of texts) e.textContent = fn();
    for (const [id, g] of nodes) {
      const st = stateOf(id);
      g.setAttribute('class', `seat ${st.cls || ''}`);
      g.setAttribute('aria-label', st.label);
      if (st.disabled) g.setAttribute('aria-disabled', 'true'); else g.removeAttribute('aria-disabled');
      if (st.pressed === undefined) g.removeAttribute('aria-pressed'); else g.setAttribute('aria-pressed', String(!!st.pressed));
    }
  }
  return { root, refresh, setCursor, cursor: () => cursor };
}

/**
 * The sections as tabs and rows of buttons.
 * @param {object} o
 * @param {(id) => {cls, label, disabled?, pressed?}} o.stateOf
 * @param {(id) => void} o.onPick
 * @param {(sectionId) => string} [o.badgeOf]   a short note on the tab («12 متاح»)
 * @param {(row: {section,row,seats}) => Node|null} [o.rowExtra]   something at the start of a row (the organisers' «الصف كله»)
 */
export function buildSections({ stateOf, onPick, badgeOf = null, rowExtra = null, initial = 'A' }) {
  let current = SECTIONS.some((s) => s.id === initial) ? initial : SECTIONS[0].id;
  const tabs = el('div', { class: 'seat-tabs', role: 'tablist' });
  const panel = el('div', { class: 'seat-panel', role: 'tabpanel', id: 'seat-panel' });
  const root = el('div', { class: 'seat-sections' }, tabs, panel);
  const tabOf = new Map(), btnOf = new Map();

  function drawTabs() {
    tabs.textContent = '';
    tabOf.clear();
    tabs.setAttribute('aria-label', t('seat.tabs'));
    for (const sec of SECTIONS) {
      const on = sec.id === current;
      const b = el('button', { type: 'button', class: 'seat-tab', role: 'tab', id: `seat-tab-${sec.id}`, 'aria-selected': String(on), 'aria-controls': 'seat-panel', tabindex: on ? 0 : -1, 'aria-label': `${sectionName(sec.id)} — ${levelName(sec.id)}`,
        onclick: () => show(sec.id, true) },
      el('b', { text: sec.id }), el('small', { text: badgeOf ? badgeOf(sec.id) : levelName(sec.id) }));
      b.addEventListener('keydown', (e) => {
        // (the tabs follow the page's direction: in Arabic the next one is to the left)
        const rtl = document.documentElement.dir === 'rtl';
        const step = e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : e.key === 'ArrowRight' ? (rtl ? -1 : 1) : 0;
        if (!step) return;
        e.preventDefault();
        const i = SECTIONS.findIndex((x) => x.id === sec.id);
        show(SECTIONS[(i + step + SECTIONS.length) % SECTIONS.length].id, true);
      });
      tabOf.set(sec.id, b);
      tabs.append(b);
    }
  }
  function drawPanel() {
    panel.textContent = '';
    btnOf.clear();
    panel.setAttribute('aria-labelledby', `seat-tab-${current}`);
    // seat 1 is next to the centre aisle: on the picture that is the left end of a row for A / C / E (the right half)
    // and the right end for B / D / F. The rows read in that direction, so seat 1 is always the first one on screen.
    const rightHalf = px(SEATS.find((s) => s.section === current)) > CX;
    panel.append(el('div', { class: 'seat-panel-head' }, el('b', { text: `${sectionName(current)} · ${levelName(current)}` }), el('span', { class: 'stage-chip', text: t('seat.stageAhead') })));
    const rows = el('div', { class: 'seat-rows', dir: rightHalf ? 'ltr' : 'rtl' });
    for (const r of rowsOf(current)) {
      const line = el('div', { class: 'seat-row', role: 'group', 'aria-label': t('seat.rowOf', { section: current, row: r.row }) });
      line.append(el('span', { class: 'row-name', text: t('seat.row', { row: r.row }) }));
      const extra = rowExtra ? rowExtra({ section: current, row: r.row, seats: r.seats }) : null;
      if (extra) line.append(extra);
      const box = el('div', { class: 'row-seats' });
      for (const s of r.seats) {
        const b = el('button', { type: 'button', class: 'seat-btn', 'data-seat': s.id, onclick: () => onPick(s.id, 'list') }, el('span', { text: String(s.number) }));
        btnOf.set(s.id, b);
        box.append(b);
      }
      line.append(box);
      rows.append(line);
    }
    const hint = el('p', { class: 'seat-scroll-hint', hidden: true, text: t('seat.rowsScroll') });
    panel.append(rows, hint);
    requestAnimationFrame(() => { hint.hidden = rows.scrollWidth <= rows.clientWidth + 2; });
  }
  function paint() {
    for (const [id, b] of btnOf) {
      const st = stateOf(id);
      b.className = `seat-btn ${st.cls || ''}`;
      b.setAttribute('aria-label', st.label);
      if (st.disabled) b.setAttribute('aria-disabled', 'true'); else b.removeAttribute('aria-disabled');
      if (st.pressed === undefined) b.removeAttribute('aria-pressed'); else b.setAttribute('aria-pressed', String(!!st.pressed));
    }
    for (const [id, b] of tabOf) if (badgeOf) b.querySelector('small').textContent = badgeOf(id);
  }
  function show(id, focus = false) {
    if (!SECTIONS.some((s) => s.id === id)) return;
    current = id;
    drawTabs(); drawPanel(); paint();
    if (focus) tabOf.get(id)?.focus();
  }
  /** Everything again (the language changed). */
  function redraw() { drawTabs(); drawPanel(); paint(); }
  redraw();
  return { root, refresh: paint, redraw, show, section: () => current, focusSeat: (id) => btnOf.get(id)?.focus() };
}
