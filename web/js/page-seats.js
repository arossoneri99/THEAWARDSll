// «اختر مقعدك»: a signed-in member picks ONE seat of the hall. The first to confirm a seat has it; a member can move
// or give the seat back until the organisers close the choice. Other members only ever see "taken" — never by whom.
// Routes: SEATS_CONTRACT.md section 3 (GET / PUT / DELETE /me/seat). The hall itself is the shared plan (seatmap.js).
import { initChrome, request, toast, dialog, signinUrl, twitchIcon } from './site.js';
import { t, onLang } from './i18n.js';
import { el } from './ui.js';
import { buildMap, buildSections, SEATS, seatOf, seatName, levelName } from './seatmap.js';

const body = document.querySelector('[data-seats-body]');
const STUDIO_LOCAL_KEY = 'aw2.studio.v1';
const POLL_MS = 20000;

let me = { user: null };
let M = null;                 // the map document of GET /me/seat (null: signed out, or not loaded)
let failed = false;           // the server could not be reached
let pending = null;           // the seat the member tapped and has not confirmed yet
let busy = false;
let map = null, sections = null, bar = null, mineCard = null, noteBox = null, legendBox = null;
let taken = new Set(), blocked = new Set();

const small = () => window.matchMedia('(max-width: 760px)').matches;
const canPick = () => !!M && !M.locked;

function take(doc) {
  M = doc;
  taken = new Set(doc?.taken || []);
  blocked = new Set(doc?.blocked || []);
  if (pending && (taken.has(pending) || blocked.has(pending) || pending === M?.mine || M?.locked)) pending = null;
}

function stateOf(id) {
  const name = seatName(id);
  if (M?.mine === id) return { cls: 'mine', label: `${name} — ${t('seats.st.mine')}`, pressed: true };
  if (blocked.has(id)) return { cls: 'blocked', label: `${name} — ${t('seats.st.blocked')}`, disabled: true };
  if (taken.has(id)) return { cls: 'taken', label: `${name} — ${t('seats.st.taken')}`, disabled: true };
  if (pending === id) return { cls: 'pick', label: `${name} — ${t('seats.st.pick')}`, pressed: true };
  if (!M) return { cls: 'idle', label: name };
  return { cls: M.locked ? 'free off' : 'free', label: `${name} — ${t('seats.st.free')}`, disabled: M.locked, pressed: false };
}
const freeIn = (sectionId) => SEATS.filter((s) => s.section === sectionId && !taken.has(s.id) && !blocked.has(s.id) && M?.mine !== s.id).length;
const badgeOf = (sectionId) => (M ? t('seats.freeN', { n: freeIn(sectionId) }) : levelName(sectionId));

function onPick(id, from) {
  if (from === 'map' && small()) {
    // on a phone the picture is the overview: it opens the section, the big buttons below do the choosing
    sections.show(seatOf(id).section);
    sections.root.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (!me.user) { toast(t('seats.signinFirst'), 'bad'); return; }
  if (!M) return;
  if (M.locked) { toast(t('seats.locked'), 'bad'); return; }
  if (M.mine === id) { pending = null; paint(); toast(t('seats.already')); return; }
  if (blocked.has(id)) { toast(t('seats.isBlocked'), 'bad'); return; }
  if (taken.has(id)) { toast(t('seats.isTaken'), 'bad'); return; }
  pending = pending === id ? null : id;
  if (from === 'map' && pending) sections.show(seatOf(id).section);
  paint();
}

// --------------------------------------------------------------------------------------------------------- server
async function load(quiet = false) {
  if (!me.user) { M = null; failed = false; if (!quiet) render(); return; }
  try {
    const doc = await request('GET', '/me/seat');
    const wasLocked = M?.locked, had = pending;
    failed = false;
    take(doc);
    if (!quiet || !map || wasLocked !== doc.locked) { render(); return; }
    // a poll: only the colours change, the keyboard keeps its place
    if (had && !pending) toast(t('seats.raceLost'), 'bad', 6000);
    drawMine(); paint();
  }
  catch (e) {
    if (e.status === 401) { me = { user: null }; M = null; render(); return; }
    if (!quiet) { failed = true; M = null; render(); }
  }
}

async function confirm() {
  if (!pending || busy) return;
  const seatId = pending;
  busy = true; paint();
  try {
    take(await request('PUT', '/me/seat', { seatId }));
    pending = null;
    toast(t('seats.saved', { seat: seatName(seatId) }));
  } catch (e) {
    const code = e.data?.error?.code;
    if (e.data?.map) take(e.data.map);
    if (pending === seatId) pending = null;
    if (code === 'seat_taken') toast(t('seats.raceLost'), 'bad', 6000);
    else if (code === 'seat_blocked') toast(t('seats.isBlocked'), 'bad', 5000);
    else if (code === 'locked') { toast(t('seats.locked'), 'bad', 5000); busy = false; await load(); return; }
    else if (e.status === 401) { location.href = signinUrl('/seats'); return; }
    else toast(code === 'unknown_seat' ? t('seats.unknown') : e.status ? t('seats.failed') : e.message, 'bad', 5000);
  }
  busy = false;
  render();
  // the bar is gone: put the keyboard on the card that says what happened, and the map's tab stop on the seat
  if (M?.mine === seatId) { map.setCursor(seatId, false); mineCard.tabIndex = -1; mineCard.focus({ preventScroll: true }); }
}

async function giveBack() {
  if (!M?.mine || busy) return;
  const ok = await dialog({ title: t('seats.leaveTitle'), text: t(M.locked ? 'seats.leaveLockedP' : 'seats.leaveP', { seat: seatName(M.mine) }), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null },
    { text: t('seats.leaveYes'), class: 'btn-dark', value: 'yes' },
  ] });
  if (ok !== 'yes') return;
  busy = true;
  try { take(await request('DELETE', '/me/seat')); toast(t('seats.left')); }
  catch (e) { toast(e.status ? t('seats.failed') : e.message, 'bad'); }
  busy = false;
  render();
}

async function deleteMyData() {
  const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('del.title'), text: t('seats.delP'), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null },
    { text: t('del.confirm'), class: 'btn-dark', value: 'yes' },
  ] });
  if (ok !== 'yes') return;
  try {
    await request('DELETE', '/me');
    try { localStorage.removeItem(STUDIO_LOCAL_KEY); } catch {}
    location.href = '/?deleted=1';
  } catch (e) { toast(e.message, 'bad'); }
}

// --------------------------------------------------------------------------------------------------------- page
function signinCard() {
  const a = el('a', { class: 'btn btn-twitch', href: signinUrl('/seats') });
  a.innerHTML = twitchIcon();
  a.append(el('span', { text: t('auth.signin') }));
  return el('section', { class: 'panel-card ans-signin' }, el('h2', { text: t('seats.signinTitle') }), el('p', { text: t('seats.signinP') }), a);
}

function legend() {
  const item = (cls, key) => el('li', {}, el('i', { class: `seat-dot ${cls}`, 'aria-hidden': 'true' }), el('span', { text: t(key) }));
  return el('ul', { class: 'seat-legend', 'aria-label': t('seats.legend') },
    item('free', 'seats.st.free'), item('mine', 'seats.st.mine'), item('pick', 'seats.lg.pick'), item('taken', 'seats.st.taken'), item('blocked', 'seats.st.blocked'));
}

function drawMine() {
  mineCard.textContent = '';
  mineCard.hidden = !M;
  if (!M) return;
  if (M.mine) {
    const s = seatOf(M.mine);
    mineCard.className = 'panel-card seat-mine has';
    mineCard.append(
      el('div', { class: 'seat-ticket', 'aria-hidden': 'true' }, el('b', { text: s.section }), el('span', { text: `${s.row}-${s.number}` })),
      el('div', { class: 'seat-mine-text' },
        el('h2', { text: t('seats.mineTitle') }),
        el('p', { class: 'seat-mine-name', text: seatName(M.mine) }),
        el('p', { class: 'seat-mine-note', text: t(M.locked ? 'seats.mineLocked' : 'seats.mineP') })),
      el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('seats.leave'), onclick: giveBack }));
  } else {
    mineCard.className = 'panel-card seat-mine';
    mineCard.append(el('div', { class: 'seat-mine-text' },
      el('h2', { text: t(M.locked ? 'seats.noneLockedTitle' : 'seats.noneTitle') }),
      el('p', { class: 'seat-mine-note', text: t(M.locked ? 'seats.noneLockedP' : 'seats.noneP') })));
  }
}

function drawBar() {
  if (!bar) return;
  const show = !!pending && canPick();
  bar.hidden = !show;
  if (!show) return;
  bar.textContent = '';
  bar.append(
    el('div', { class: 'seat-bar-text' }, el('small', { text: t(M.mine ? 'seats.barMove' : 'seats.barPick') }), el('b', { text: seatName(pending) })),
    el('div', { class: 'seat-bar-actions' },
      el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('del.cancel'), disabled: busy, onclick: () => { pending = null; paint(); } }),
      el('button', { class: 'btn btn-gold', type: 'button', 'data-seat-confirm': '', text: t(busy ? 'seats.saving' : 'seats.confirm'), disabled: busy, onclick: confirm })));
}

/** The parts that change with a tap or a poll — nothing is rebuilt, so the keyboard keeps its place. */
function paint() {
  map?.refresh();
  sections?.refresh();
  drawBar();
}

function render() {
  const keepSection = sections?.section() || (M?.mine ? seatOf(M.mine).section : 'A');
  const keepCursor = map?.cursor();
  body.textContent = '';
  if (failed) {
    body.append(el('section', { class: 'panel-card' }, el('p', { text: t('conn.fail') }), el('button', { class: 'btn btn-dark', type: 'button', text: t('ans.retry'), onclick: () => load() })));
    map = sections = bar = null;
    return;
  }
  if (!me.user) body.append(signinCard());
  noteBox = el('div', {});
  if (M?.locked) noteBox.append(el('p', { class: 'ans-note lock', role: 'status', text: t('seats.locked') }));
  mineCard = el('section', { class: 'panel-card seat-mine', 'aria-live': 'polite' });
  body.append(noteBox, mineCard);
  drawMine();

  map = buildMap({ stateOf, onPick, title: () => t('seats.mapTitle') });
  if (keepCursor) map.setCursor(keepCursor, false);
  else if (M?.mine) map.setCursor(M.mine, false);
  legendBox = legend();
  body.append(el('section', { class: 'panel-card seat-card' },
    el('div', { class: 'seat-card-head' }, el('h2', { text: t('seats.hallTitle') }), el('p', { text: t(small() ? 'seats.hallPSmall' : 'seats.hallP') })),
    legendBox,
    el('div', { class: 'seatmap-wrap' }, map.root),
    el('p', { class: 'seat-keys hide-sm', text: t('seats.keys') })));

  sections = buildSections({ stateOf, onPick, badgeOf, initial: keepSection });
  body.append(el('section', { class: 'panel-card seat-card' },
    el('div', { class: 'seat-card-head' }, el('h2', { text: t('seats.listTitle') }), el('p', { text: t('seats.listP') })),
    sections.root));

  bar = el('div', { class: 'seat-bar', role: 'region', 'aria-live': 'polite', 'aria-label': t('seats.confirm'), hidden: true });
  body.append(bar);
  body.append(el('p', { class: 'ans-foot' },
    t('seats.footPrivacy'), ' ', el('a', { href: '/privacy', text: t('footer.privacy') }),
    me.user && ' · ', me.user && el('button', { class: 'btn-link danger', type: 'button', text: t('auth.delete'), onclick: deleteMyData })));
  paint();
}

initChrome({ onDelete: deleteMyData }).then((answer) => { me = answer || { user: null }; return load(); });
onLang(() => render());
// other members book while this page is open: look again every 20 seconds while the page is in front
setInterval(() => { if (!document.hidden && me.user && M && !busy) load(true); }, POLL_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden && me.user && M && !busy) load(true); });
