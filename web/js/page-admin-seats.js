// The organisers' seats page: reserve seats for nominees and guests before the members choose, close whole rows,
// see who booked what, clear a booking, close the choice. Routes: SEATS_CONTRACT.md section 4 (/admin/api/seats…).
// The names of the people who will sit in a reserved seat are never typed here — only a reason from a fixed list.
import { initChrome, request, toast, dialog, signinUrl } from './site.js';
import { t, onLang, formatTime } from './i18n.js';
import { el } from './ui.js';
import { buildMap, buildSections, SEATS, isSeatId, seatName } from './seatmap.js';

const body = document.querySelector('[data-admin-body]');
const REASONS = ['nominee', 'vip', 'closed'];

let me = { user: null };
let D = null;                       // the answer of GET /admin/api/seats
const selected = new Set();
let reason = 'nominee';
let busy = false;
let map = null, sections = null, actions = null, cards = null, tables = null, pasteBox = null;
let bookedBy = new Map(), blockedAs = new Map();

function take(doc) {
  D = doc;
  bookedBy = new Map(doc.bookings.map((b) => [b.seatId, b]));
  blockedAs = new Map(doc.blocked.map((b) => [b.seatId, b]));
}
const who = (b) => b.displayName || b.twitchLogin || b.twitchUserId;
/** the account name is shown under the display name only when it says something else */
const sameName = (b) => !b.twitchLogin || !b.displayName || b.displayName.trim().toLowerCase() === b.twitchLogin.toLowerCase();

function stateOf(id) {
  const name = seatName(id), on = selected.has(id);
  const b = bookedBy.get(id), k = blockedAs.get(id);
  const state = b ? t('ads.st.booked', { who: who(b) }) : k ? t('ads.st.blocked', { reason: t(`ads.reason.${k.reason}`) }) : t('seats.st.free');
  return { cls: `${b ? 'taken' : k ? `blocked r-${k.reason}` : 'free'}${on ? ' sel' : ''}`, label: `${name} — ${state}${on ? ` — ${t('ads.st.selected')}` : ''}`, pressed: on };
}
const badgeOf = (sectionId) => {
  const n = SEATS.filter((s) => s.section === sectionId && selected.has(s.id)).length;
  return n ? t('ads.selN', { n }) : '';
};

function toggle(ids, force = null) {
  const want = force === null ? !ids.every((id) => selected.has(id)) : force;
  for (const id of ids) { if (want) selected.add(id); else selected.delete(id); }
  paint();
}
const onPick = (id) => toggle([id]);
const rowExtra = ({ seats }) => el('button', { type: 'button', class: 'btn-link row-all', text: t('ads.wholeRow'), onclick: () => toggle(seats.map((s) => s.id)) });

// --------------------------------------------------------------------------------------------------------- server
async function load() {
  try { take(await request('GET', '/admin/api/seats')); }
  catch (e) { D = null; renderDenied(e.status); return; }
  render();
}

async function send(method, path, payload, okText) {
  if (busy) return null;
  busy = true; drawActions();
  try {
    const out = await request(method, path, payload);
    take(out);
    if (okText) toast(typeof okText === 'function' ? okText(out) : okText);
    return out;
  } catch (e) {
    if (e.status === 409 && e.data?.error?.code === 'seats_booked') return { refused: e.data.booked || [] };
    toast(e.data?.unknown ? t('ads.unknown', { list: e.data.unknown.join(' ') }) : e.status ? `${t('ads.failed')} (${e.status})` : e.message, 'bad', 5000);
    return null;
  } finally { busy = false; }
}

async function block() {
  const seats = [...selected];
  if (!seats.length) return;
  let out = await send('POST', '/admin/api/seats/block', { seats, reason });
  if (out?.refused) {
    const list = out.refused.map((b) => `${b.seatId}${b.twitchLogin ? ` (${b.twitchLogin})` : ''}`).join(' · ');
    const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('ads.forceTitle', { n: out.refused.length }), text: `${t('ads.forceP')} ${list}`, buttons: [
      { text: t('del.cancel'), class: 'btn-ghost', value: null },
      { text: t('ads.forceYes'), class: 'btn-dark', value: 'yes' },
    ] });
    if (ok !== 'yes') { drawAll(); return; }
    out = await send('POST', '/admin/api/seats/block', { seats, reason, force: true });
  }
  if (out && !out.refused) { toast(t('ads.blockedN', { n: seats.length }) + (out.removed?.length ? ` · ${t('ads.removedN', { n: out.removed.length })}` : '')); selected.clear(); }
  drawAll();
}
async function unblock() {
  const seats = [...selected].filter((id) => blockedAs.has(id));
  if (!seats.length) { toast(t('ads.noneBlocked'), 'bad'); return; }
  const out = await send('POST', '/admin/api/seats/unblock', { seats });
  if (out) { toast(t('ads.unblockedN', { n: out.unblocked })); selected.clear(); }
  drawAll();
}
async function clearBooking(b) {
  const ok = await dialog({ title: t('ads.clearTitle'), text: t('ads.clearP', { who: who(b), seat: seatName(b.seatId) }), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null },
    { text: t('ads.clearYes'), class: 'btn-dark', value: 'yes' },
  ] });
  if (ok !== 'yes') return;
  await send('DELETE', `/admin/api/seats/booking/${encodeURIComponent(b.twitchUserId)}`, undefined, t('ads.cleared'));
  drawAll();
}
async function setLock(locked) {
  await send('PUT', '/admin/api/seats/lock', { locked }, t(locked ? 'ads.lockedNow' : 'ads.unlockedNow'));
  drawAll();
}

/** A pasted list — "A1-1, B2-3 C1-5" — added to the selection. Anything that is not a seat of the hall is named. */
function addPasted() {
  const words = pasteBox.value.toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean);
  const good = [...new Set(words.filter(isSeatId))], bad = [...new Set(words.filter((w) => !isSeatId(w)))];
  if (!words.length) return;
  for (const id of good) selected.add(id);
  if (bad.length) { toast(t('ads.unknown', { list: bad.slice(0, 12).join(' ') }), 'bad', 6000); pasteBox.value = bad.join(' '); }
  else pasteBox.value = '';
  if (good.length) toast(t('ads.pastedN', { n: good.length }));
  paint();
}

// --------------------------------------------------------------------------------------------------------- page
function renderDenied(status) {
  body.textContent = '';
  const card = el('div', { class: 'panel-card', style: 'margin-top:26px' });
  if (status === 401 || !me?.user) card.append(el('p', { text: t('admin.signin') }), el('a', { class: 'btn btn-twitch', href: signinUrl('/admin-seats'), text: t('auth.signin') }));
  else if (status === 403) card.append(el('h2', { text: t('admin.denied') }), el('p', {}, t('admin.deniedId', { id: me.user.id })));
  else card.append(el('p', { text: t('conn.fail') }), el('button', { class: 'btn btn-dark', type: 'button', text: t('ans.retry'), onclick: load }));
  body.append(card);
}

function drawCards() {
  cards.textContent = '';
  const card = (k, v) => el('div', { class: 'card' }, el('div', { class: 'k', text: t(k) }), el('div', { class: 'v', text: String(v) }));
  cards.append(card('ads.cFree', D.counts.free), card('ads.cBooked', D.counts.booked), card('ads.cBlocked', D.counts.blocked),
    el('div', { class: `card lock-card${D.locked ? ' on' : ''}` },
      el('div', { class: 'k', text: t('ads.lock') }),
      el('div', { class: 'lock-state' }, el('span', { class: `pill${D.locked ? ' off' : ''}`, text: t(D.locked ? 'ads.lockOn' : 'ads.lockOff') })),
      el('button', { class: 'btn btn-dark btn-sm', type: 'button', 'data-seat-lock': '', text: t(D.locked ? 'ads.unlock' : 'ads.lockNow'), onclick: () => setLock(!D.locked) })));
}

function drawActions() {
  if (!actions) return;
  actions.textContent = '';
  const n = selected.size, nBlocked = [...selected].filter((id) => blockedAs.has(id)).length;
  const select = el('select', { class: 'input seat-reason', 'aria-label': t('ads.reason'), onchange: (e) => { reason = e.target.value; } },
    REASONS.map((r) => el('option', { value: r, selected: r === reason, text: t(`ads.reason.${r}`) })));
  actions.append(
    el('b', { class: 'sel-count', 'aria-live': 'polite', text: t('ads.selected', { n }) }),
    el('label', { class: 'reason-label' }, el('span', { text: t('ads.reason') }), select),
    el('button', { class: 'btn btn-gold btn-sm', type: 'button', 'data-seat-block': '', text: t('ads.block'), disabled: !n || busy, onclick: block }),
    el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('ads.unblock'), disabled: !nBlocked || busy, onclick: unblock }),
    el('button', { class: 'btn-link', type: 'button', text: t('ads.clearSel'), disabled: !n, onclick: () => { selected.clear(); paint(); } }));
}

function drawTables() {
  tables.textContent = '';
  const bookings = el('section', { class: 'panel-card' }, el('h2', {}, t('ads.bookings'), ' ', el('span', { class: 'count', text: String(D.bookings.length) })), el('p', { text: t('ads.bookingsP') }));
  if (!D.bookings.length) bookings.append(el('p', { class: 'info', text: t('ads.noBookings') }));
  else {
    bookings.append(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, el('th', { text: t('ads.thSeat') }), el('th', { text: t('ads.thWho') }), el('th', { text: t('ads.thWhen') }), el('th', {}))),
      el('tbody', {}, D.bookings.map((b) => el('tr', {},
        el('td', {}, el('b', { class: 'ltr', text: b.seatId })),
        el('td', {}, el('span', { text: b.displayName || b.twitchLogin || '—' }), sameName(b) ? null : el('small', { class: 'tbl-sub ltr', text: `@${b.twitchLogin}` })),
        el('td', { class: 'num', text: formatTime(b.bookedAt) }),
        el('td', {}, el('button', { class: 'btn-link danger', type: 'button', text: t('ads.clear'), onclick: () => clearBooking(b) }))))))));
  }
  const blocks = el('section', { class: 'panel-card' }, el('h2', {}, t('ads.blockedList'), ' ', el('span', { class: 'count', text: String(D.blocked.length) })), el('p', { text: t('ads.blockedListP') }));
  if (!D.blocked.length) blocks.append(el('p', { class: 'info', text: t('ads.noBlocked') }));
  else {
    for (const r of REASONS) {
      const ids = D.blocked.filter((b) => b.reason === r).map((b) => b.seatId);
      if (!ids.length) continue;
      blocks.append(el('div', { class: 'blocked-group' },
        el('div', { class: 'blocked-head' }, el('b', { text: `${t(`ads.reason.${r}`)} · ${ids.length}` }), el('button', { class: 'btn-link', type: 'button', text: t('ads.selectThese'), onclick: () => { toggle(ids, true); actions.scrollIntoView({ behavior: 'smooth', block: 'center' }); } })),
        el('p', { class: 'seat-ids ltr', text: ids.join('  ') })));
    }
  }
  tables.append(bookings, blocks);
}

function paint() { map?.refresh(); sections?.refresh(); drawActions(); }
function drawAll() { if (!D) return; drawCards(); drawTables(); paint(); }

function render() {
  if (!D) return;
  const keepSection = sections?.section() || 'A';
  body.textContent = '';
  cards = el('div', { class: 'cards' });
  body.append(cards);

  map = buildMap({ stateOf, onPick, title: () => t('ads.mapTitle') });
  sections = buildSections({ stateOf, onPick, badgeOf, rowExtra, initial: keepSection });
  actions = el('div', { class: 'seat-actions' });
  pasteBox = el('textarea', { class: 'input seat-paste', rows: '2', dir: 'ltr', spellcheck: 'false', placeholder: 'A1-1 A1-2 B1-1 …', 'aria-label': t('ads.paste') });
  const legend = el('ul', { class: 'seat-legend' },
    ...[['free', 'seats.st.free'], ['taken', 'ads.lg.booked'], ['blocked', 'ads.lg.blocked'], ['free sel', 'ads.lg.selected']].map(([cls, key]) => el('li', {}, el('i', { class: `seat-dot ${cls}`, 'aria-hidden': 'true' }), el('span', { text: t(key) }))));
  body.append(el('section', { class: 'panel-card seat-card' },
    el('div', { class: 'seat-card-head' }, el('h2', { text: t('ads.reserve') }), el('p', { text: t('ads.reserveP') })),
    legend,
    el('div', { class: 'seatmap-wrap' }, map.root),
    sections.root,
    el('details', { class: 'seat-paste-box' }, el('summary', { text: t('ads.paste') }), el('p', { class: 'sub', text: t('ads.pasteP') }),
      el('div', { class: 'form-row' }, pasteBox, el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('ads.pasteAdd'), onclick: addPasted }))),
    actions));
  tables = el('div', {});
  body.append(tables);
  drawAll();
}

initChrome().then((answer) => { me = answer || { user: null }; return load(); });
onLang(() => { if (D) render(); else renderDenied(me?.user ? 403 : 401); });
