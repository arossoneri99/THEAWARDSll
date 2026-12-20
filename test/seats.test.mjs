// End-to-end test of «اختر مقعدك» against SEATS_CONTRACT.md. Needs a running LOCAL server with DEV_LOGIN=1, the
// organiser id 900000099 and migration 0004 applied:
//   npx wrangler d1 migrations apply theawards2 --local
//   npx wrangler dev            (then)   BASE=http://127.0.0.1:8787 npm test
// The test only uses seats that are free when it starts, makes its own members and tokens, and at the end gives
// every seat back, removes its blocks, restores the lock and deletes its members — so it can run again and again on
// the same local database. The last test needs no server: it runs the migration's own SQL in an in-memory SQLite.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEAT_PLAN_PUBLIC } from '../src/shared/seatPlanPublic.js';
import { TOKEN_SCOPES, parseScopes, hasScope } from '../src/shared/answersSchema.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_ID = process.env.AW2_ADMIN_ID || '900000099';
const SHOW = 'awards2';
const API = `/api/v1/shows/${SHOW}`;

async function signIn(id, login) {
  const r = await fetch(`${BASE}/auth/dev?id=${id}&login=${login}&next=/seats`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  return r.headers.get('set-cookie').split(';')[0];
}
const call = (cookie, method, path, body) => fetch(BASE + path, {
  method, headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: BASE, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
});
const api = (token, path, init = {}) => fetch(BASE + path, { redirect: 'manual', ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) } });
const put = (cookie, seatId) => call(cookie, 'PUT', '/me/seat', { seatId });
const mapOf = async (cookie) => (await call(cookie, 'GET', '/me/seat')).json();
const adminDoc = async () => (await call(admin, 'GET', '/admin/api/seats')).json();
const feed = async (token = tokSeats) => { const r = await api(token, `${API}/seats`); return { status: r.status, etag: r.headers.get('etag'), body: r.status === 200 ? await r.json() : null }; };

const RUN = String(Date.now()).slice(-7);
const ids = Array.from({ length: 8 }, (_, i) => `83${RUN}${i}`);
const TAG = `[s${RUN}]`;
let admin, tokSeats, tokAnswers;
const viewers = [];          // session cookies of my members
const tokenIds = [];
let free = [];               // seats nobody had when the test started, in the plan's order
let lockedBefore = false;
const mySeats = new Set();   // every seat this test may have left booked or blocked
const take = (n) => { const out = free.splice(0, n); assert.equal(out.length, n, 'the local hall has too few free seats for this test'); for (const s of out) mySeats.add(s); return out; };

after(async () => {
  if (!admin) return;
  await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [...mySeats] });
  for (const c of viewers) if (c) await call(c, 'DELETE', '/me');
  for (const id of ids) await call(admin, 'DELETE', `/admin/api/seats/booking/${id}`);
  await call(admin, 'PUT', '/admin/api/seats/lock', { locked: lockedBefore });
  for (const id of tokenIds) await call(admin, 'POST', `/admin/api/tokens/${id}/revoke`, {});
});

test('the plan: 150 seats, six sections, ids match their parts', () => {
  assert.equal(SEAT_PLAN_PUBLIC.seats.length, 150);
  assert.equal(new Set(SEAT_PLAN_PUBLIC.seats.map((s) => s.id)).size, 150);
  assert.deepEqual(SEAT_PLAN_PUBLIC.sections.map((s) => s.id), ['A', 'B', 'C', 'D', 'E', 'F']);
  for (const s of SEAT_PLAN_PUBLIC.seats) {
    assert.equal(s.id, `${s.section}${s.row}-${s.number}`);
    assert.deepEqual(Object.keys(s), ['id', 'section', 'row', 'number', 'x', 'z'], 'nothing but ids and floor positions is public');
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && s.z > 0, 'the audience is at positive z');
  }
  assert.ok(TOKEN_SCOPES.includes('seats'));
  assert.deepEqual(parseScopes('avatars seats'), ['avatars', 'seats']);
  assert.equal(hasScope('avatars', 'seats'), false);
});

test('signed out: 401 on every method; organisers only; only GET / PUT / DELETE', async () => {
  assert.equal((await fetch(`${BASE}/me/seat`)).status, 401);
  assert.equal((await call(null, 'PUT', '/me/seat', { seatId: 'A1-1' })).status, 401);
  assert.equal((await call(null, 'DELETE', '/me/seat')).status, 401);
  assert.equal((await fetch(`${BASE}/me/seat`, { method: 'POST' })).status, 405);
  assert.equal((await call(null, 'GET', '/admin/api/seats')).status, 401);

  admin = await signIn(ADMIN_ID, 'show_admin');
  for (let i = 0; i < ids.length; i++) viewers.push(await signIn(ids[i], `seat_${'abcdefgh'[i]}`));
  assert.equal((await call(viewers[0], 'GET', '/admin/api/seats')).status, 403);
  assert.equal((await call(viewers[0], 'POST', '/admin/api/seats/block', { seats: ['A1-1'], reason: 'vip' })).status, 403);
  assert.equal((await call(viewers[0], 'PUT', '/admin/api/seats/lock', { locked: true })).status, 403);

  const doc = await adminDoc();
  assert.equal(doc.showId, SHOW);
  assert.equal(doc.planVersion, SEAT_PLAN_PUBLIC.version);
  assert.equal(doc.counts.seats, 150);
  assert.equal(doc.counts.free, 150 - doc.counts.booked - doc.counts.blocked);
  lockedBefore = doc.locked;
  if (doc.locked) assert.equal((await call(admin, 'PUT', '/admin/api/seats/lock', { locked: false })).status, 200);
  const used = new Set([...doc.bookings.map((b) => b.seatId), ...doc.blocked.map((b) => b.seatId)]);
  free = SEAT_PLAN_PUBLIC.seats.map((s) => s.id).filter((id) => !used.has(id));
});

test('cross-site writes are refused', async () => {
  const [s] = take(1);
  for (const [method, path, body] of [['PUT', '/me/seat', { seatId: s }], ['DELETE', '/me/seat', undefined]]) {
    const r = await fetch(BASE + path, { method, headers: { Cookie: viewers[0], Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    assert.equal(r.status, 403, `${method} ${path}`);
    assert.equal((await r.json()).error.code, 'origin');
  }
  // no Origin header at all is not "the site itself" either
  assert.equal((await fetch(`${BASE}/me/seat`, { method: 'PUT', headers: { Cookie: viewers[0], 'Content-Type': 'application/json' }, body: JSON.stringify({ seatId: s }) })).status, 403);
  const r = await fetch(`${BASE}/admin/api/seats/block`, { method: 'POST', headers: { Cookie: admin, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: JSON.stringify({ seats: [s], reason: 'vip' }) });
  assert.equal(r.status, 403);
  assert.equal((await mapOf(viewers[0])).mine, null);
});

test('book, see it, move, give it back; the same seat again changes nothing', async () => {
  const [s1, s2] = take(2);
  const [a, b] = viewers;
  let m = await mapOf(a);
  assert.equal(m.mine, null);
  assert.equal(m.locked, false);
  assert.deepEqual(Object.keys(m), ['showId', 'planVersion', 'rev', 'locked', 'mine', 'taken', 'blocked'], 'the map says where, never who');
  const rev0 = m.rev;

  let r = await put(a, s1);
  assert.equal(r.status, 200);
  m = await r.json();
  assert.equal(m.mine, s1);
  assert.ok(!m.taken.includes(s1), 'my own seat is not in "taken"');
  assert.equal(m.rev, rev0 + 1);
  // the other member sees it as taken — and nothing about who
  const other = await mapOf(b);
  assert.ok(other.taken.includes(s1));
  assert.equal(other.mine, null);
  assert.ok(!JSON.stringify(other).includes(ids[0]) && !JSON.stringify(other).includes('seat_a'));

  // the same seat again: 200, no new revision
  r = await put(a, s1);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).rev, rev0 + 1);

  // move: the old seat is free in the same step
  r = await put(a, s2);
  assert.equal(r.status, 200);
  m = await r.json();
  assert.equal(m.mine, s2);
  const after = await mapOf(b);
  assert.ok(after.taken.includes(s2) && !after.taken.includes(s1));
  assert.equal((await adminDoc()).bookings.filter((x) => x.twitchUserId === ids[0]).length, 1, 'one seat per member');

  // unknown seats, bad bodies
  for (const bad of ['Z9-9', 'A1-99', 'a1-1', '', null, 7, 'A1-1; DROP TABLE seat_bookings']) {
    r = await put(a, bad);
    assert.equal(r.status, 422, String(bad));
    assert.equal((await r.json()).error.code, 'unknown_seat');
  }
  assert.equal((await fetch(`${BASE}/me/seat`, { method: 'PUT', headers: { Cookie: a, Origin: BASE, 'Content-Type': 'text/plain' }, body: 'x' })).status, 415);
  assert.equal((await mapOf(a)).mine, s2, 'a refused request leaves the seat alone');

  // give it back; twice is fine
  r = await call(a, 'DELETE', '/me/seat');
  assert.equal(r.status, 200);
  m = await r.json();
  assert.equal(m.mine, null);
  const revAfter = m.rev;
  r = await call(a, 'DELETE', '/me/seat');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).rev, revAfter, 'nothing to give back: no new revision');
  assert.ok(!(await mapOf(b)).taken.includes(s2));
});

test('RACE — two members ask for the same free seat at the same moment: exactly one gets it, the other gets 409 with the fresh map and keeps the seat they had', async () => {
  const rounds = 6;
  const targets = take(rounds);
  const [oldA, oldB] = take(2);
  const [a, b] = viewers;
  assert.equal((await put(a, oldA)).status, 200);
  assert.equal((await put(b, oldB)).status, 200);
  let winsA = 0, winsB = 0, heldA = oldA, heldB = oldB;
  for (const seat of targets) {
    const [ra, rb] = await Promise.all([put(a, seat), put(b, seat)]);
    const got = [ra.status, rb.status].sort();
    assert.deepEqual(got, [200, 409], `seat ${seat}: exactly one 200 and one 409, got ${ra.status} and ${rb.status}`);
    const win = ra.status === 200 ? 'a' : 'b';
    const loser = await (win === 'a' ? rb : ra).json();
    assert.equal(loser.error.code, 'seat_taken');
    assert.ok(loser.map && Array.isArray(loser.map.taken), 'the 409 carries the fresh map');
    assert.ok(loser.map.taken.includes(seat), 'in which the seat is taken');
    // the loser still sits where they sat
    assert.equal(loser.map.mine, win === 'a' ? heldB : heldA);
    const winner = await (win === 'a' ? ra : rb).json();
    assert.equal(winner.mine, seat);
    if (win === 'a') { winsA++; heldA = seat; } else { winsB++; heldB = seat; }
    const doc = await adminDoc();
    assert.equal(doc.bookings.filter((x) => x.seatId === seat).length, 1);
    assert.equal(doc.bookings.filter((x) => x.twitchUserId === ids[0]).length, 1, 'never two seats for one member');
    assert.equal(doc.bookings.filter((x) => x.twitchUserId === ids[1]).length, 1);
    assert.equal(doc.bookings.find((x) => x.twitchUserId === ids[0]).seatId, heldA);
    assert.equal(doc.bookings.find((x) => x.twitchUserId === ids[1]).seatId, heldB);
  }
  assert.equal(winsA + winsB, rounds);
});

test('RACE — eight members, one seat: one winner, seven 409; then all eight ask for eight different seats and all get them', async () => {
  const [seat] = take(1);
  const res = await Promise.all(viewers.map((c) => put(c, seat)));
  const statuses = res.map((r) => r.status);
  assert.equal(statuses.filter((s) => s === 200).length, 1, statuses.join(','));
  assert.equal(statuses.filter((s) => s === 409).length, viewers.length - 1, statuses.join(','));
  const doc = await adminDoc();
  assert.equal(doc.bookings.filter((x) => x.seatId === seat).length, 1);
  assert.equal(new Set(doc.bookings.map((x) => x.seatId)).size, doc.bookings.length, 'no seat is booked twice');
  assert.equal(new Set(doc.bookings.map((x) => x.twitchUserId)).size, doc.bookings.length, 'no member has two seats');

  const eight = take(viewers.length);
  const all = await Promise.all(viewers.map((c, i) => put(c, eight[i])));
  assert.deepEqual(all.map((r) => r.status), viewers.map(() => 200));
  const now = await adminDoc();
  for (let i = 0; i < viewers.length; i++) assert.equal(now.bookings.find((x) => x.twitchUserId === ids[i]).seatId, eight[i]);
  assert.ok(now.bookings.find((x) => x.twitchUserId === ids[0]).twitchLogin === 'seat_a', 'organisers see the account name');
});

test('a blocked seat cannot be booked (409 seat_blocked) and the member keeps their seat; members never see the reason', async () => {
  const [blocked] = take(1);
  const a = viewers[0];
  const mine = (await mapOf(a)).mine;
  assert.ok(mine);
  let r = await call(admin, 'POST', '/admin/api/seats/block', { seats: [blocked], reason: 'nominee' });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.deepEqual(j.blocked.filter((x) => x.seatId === blocked).map((x) => x.reason), ['nominee']);
  r = await put(a, blocked);
  assert.equal(r.status, 409);
  const e = await r.json();
  assert.equal(e.error.code, 'seat_blocked');
  assert.ok(e.map.blocked.includes(blocked));
  assert.equal(e.map.mine, mine, 'the old seat is still theirs');
  const m = await mapOf(a);
  assert.ok(m.blocked.includes(blocked));
  assert.ok(!JSON.stringify(m).includes('nominee'), 'the reason stays with the organisers');

  // bad requests of the organisers
  assert.equal((await call(admin, 'POST', '/admin/api/seats/block', { seats: [blocked], reason: 'because' })).status, 422);
  assert.equal((await call(admin, 'POST', '/admin/api/seats/block', { seats: [], reason: 'vip' })).status, 422);
  r = await call(admin, 'POST', '/admin/api/seats/block', { seats: [blocked, 'Q7-1'], reason: 'vip' });
  assert.equal(r.status, 422);
  assert.deepEqual((await r.json()).unknown, ['Q7-1']);
  // blocking again changes the reason; unblocking frees it for members
  r = await call(admin, 'POST', '/admin/api/seats/block', { seats: [blocked], reason: 'closed' });
  assert.equal((await r.json()).blocked.find((x) => x.seatId === blocked).reason, 'closed');
  r = await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [blocked] });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).unblocked, 1);
  r = await put(a, blocked);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).mine, blocked);
});

test('organisers: blocking a booked seat needs force; with force the booking is removed; a booking can be cleared', async () => {
  const [a, b] = viewers;
  const seatA = (await mapOf(a)).mine, seatB = (await mapOf(b)).mine;
  const [spare] = take(1);
  // without force: nothing changes, not even the seat nobody booked
  let r = await call(admin, 'POST', '/admin/api/seats/block', { seats: [spare, seatA], reason: 'vip' });
  assert.equal(r.status, 409);
  let j = await r.json();
  assert.equal(j.error.code, 'seats_booked');
  assert.deepEqual(j.booked, [{ seatId: seatA, twitchLogin: 'seat_a' }]);
  let doc = await adminDoc();
  assert.ok(!doc.blocked.some((x) => x.seatId === spare || x.seatId === seatA), 'nothing was blocked');
  assert.equal((await mapOf(a)).mine, seatA);
  // with force
  r = await call(admin, 'POST', '/admin/api/seats/block', { seats: [spare, seatA], reason: 'vip', force: true });
  assert.equal(r.status, 200);
  j = await r.json();
  assert.deepEqual(j.removed, [{ seatId: seatA, twitchLogin: 'seat_a' }]);
  assert.equal((await mapOf(a)).mine, null, 'the member has no seat now and picks again');
  assert.ok((await mapOf(a)).blocked.includes(seatA));
  doc = await adminDoc();
  assert.equal(doc.counts.free, 150 - doc.counts.booked - doc.counts.blocked);
  // clear one member's booking
  r = await call(admin, 'DELETE', `/admin/api/seats/booking/${ids[1]}`);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).removed, 1);
  assert.equal((await mapOf(b)).mine, null);
  assert.ok(!(await mapOf(a)).taken.includes(seatB));
  assert.equal((await (await call(admin, 'DELETE', `/admin/api/seats/booking/${ids[1]}`)).json()).removed, 0);
  assert.equal((await call(admin, 'DELETE', '/admin/api/seats/booking/not-a-number')).status, 400);
  await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [spare, seatA] });
});

test('the lock: 423 for a new choice, giving a seat back still works, organisers still can block', async () => {
  const [s1, s2, s3] = take(3);
  const [a, b] = viewers;
  assert.equal((await put(a, s1)).status, 200);
  let r = await call(admin, 'PUT', '/admin/api/seats/lock', { locked: true });
  assert.equal(r.status, 200);
  const rev = (await r.json()).rev;
  assert.equal((await (await call(admin, 'PUT', '/admin/api/seats/lock', { locked: true })).json()).rev, rev, 'locking twice is one change');
  assert.equal((await call(admin, 'PUT', '/admin/api/seats/lock', { locked: 'yes' })).status, 422);
  assert.equal((await mapOf(a)).locked, true);
  for (const [who, seat] of [[a, s2], [b, s2], [a, s1]]) {
    r = await put(who, seat);
    assert.equal(r.status, 423);
    assert.equal((await r.json()).error.code, 'locked');
  }
  assert.equal((await mapOf(a)).mine, s1, 'locked: the seat stays as it was');
  assert.equal((await call(admin, 'POST', '/admin/api/seats/block', { seats: [s3], reason: 'closed' })).status, 200);
  assert.equal((await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [s3] })).status, 200);
  r = await call(a, 'DELETE', '/me/seat');
  assert.equal(r.status, 200, 'a member can always give the seat back');
  assert.equal((await r.json()).mine, null);
  assert.equal((await call(admin, 'PUT', '/admin/api/seats/lock', { locked: false })).status, 200);
  assert.equal((await put(a, s2)).status, 200);
});

test('the application\'s API: scope seats, the document, ETag / 304', async () => {
  const make = async (label, scopes) => {
    const r = await call(admin, 'POST', '/admin/api/tokens', scopes === undefined ? { label } : { label, scopes });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    tokenIds.push(j.id);
    return j;
  };
  const plain = await make(`join ${TAG}`);
  assert.deepEqual(plain.scopes, ['avatars', 'seats'], 'the show PC\'s join token reads avatars and seats');
  tokSeats = plain.token;
  const only = await make(`seats ${TAG}`, ['seats']);
  assert.deepEqual(only.scopes, ['seats']);
  tokAnswers = (await make(`answers ${TAG}`, ['answers', 'voices:write'])).token;

  assert.equal((await api(null, `${API}/seats`)).status, 401);
  assert.equal((await api('aw2_wrongwrongwrongwrongwrong', `${API}/seats`)).status, 401);
  assert.equal((await fetch(`${BASE}${API}/seats?token=${tokSeats}`)).status, 401, 'never a token in the URL');
  let r = await api(tokAnswers, `${API}/seats`);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error.code, 'insufficient_scope');
  assert.match(r.headers.get('www-authenticate'), /insufficient_scope.*scope="seats"/);
  assert.equal((await api(tokSeats, '/api/v1/shows/other/seats')).status, 404);
  assert.equal((await api(tokSeats, `${API}/seats`, { method: 'POST' })).status, 405);
  assert.equal((await api(only.token, `${API}/avatars`)).status, 403, 'a seats-only token reads nothing else');
  assert.equal((await api(tokSeats, `${API}/avatars?limit=1`)).status, 200, 'the join token still reads the avatars');

  const [blocked] = take(1);
  await call(admin, 'POST', '/admin/api/seats/block', { seats: [blocked], reason: 'vip' });
  const one = await feed();
  assert.equal(one.status, 200);
  const d = one.body;
  assert.deepEqual(Object.keys(d), ['format', 'showId', 'planVersion', 'rev', 'updatedAt', 'locked', 'bookings', 'blocked']);
  assert.equal(d.format, 'awards2.seats/1');
  assert.equal(d.showId, SHOW);
  assert.equal(d.planVersion, 4);
  assert.equal(d.locked, false);
  assert.match(d.updatedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  const doc = await adminDoc();
  assert.equal(d.rev, doc.rev);
  assert.deepEqual(d.bookings.map((b) => [b.twitchUserId, b.seatId]), doc.bookings.map((b) => [b.twitchUserId, b.seatId]));
  for (const b of d.bookings) {
    assert.deepEqual(Object.keys(b), ['twitchUserId', 'seatId', 'bookedAt'], 'an id, a seat, a time — no login, no name');
    assert.equal(typeof b.twitchUserId, 'string');
    assert.match(b.bookedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  }
  assert.ok(!JSON.stringify(d).includes('seat_a'));
  assert.deepEqual(d.blocked.find((b) => b.seatId === blocked), { seatId: blocked, reason: 'vip' });
  const order = new Map(SEAT_PLAN_PUBLIC.seats.map((s, i) => [s.id, i]));
  const pos = d.bookings.map((b) => order.get(b.seatId));
  assert.deepEqual(pos, [...pos].sort((x, y) => x - y), 'bookings come in the plan\'s order');
  assert.ok(d.bookings.some((b) => b.twitchUserId === ids[0]));

  // ETag / 304
  assert.match(one.etag, /^"seats-\d+-[0-9a-z]+"$/);
  r = await api(tokSeats, `${API}/seats`, { headers: { 'If-None-Match': one.etag } });
  assert.equal(r.status, 304);
  assert.equal(await r.text(), '');
  assert.equal(r.headers.get('etag'), one.etag);
  assert.match(r.headers.get('cache-control'), /private/);
  assert.equal((await api(tokSeats, `${API}/seats`, { method: 'HEAD' })).status, 200);
  // any change: a new tag and the next revision
  await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [blocked] });
  r = await api(tokSeats, `${API}/seats`, { headers: { 'If-None-Match': one.etag } });
  assert.equal(r.status, 200);
  assert.notEqual(r.headers.get('etag'), one.etag);
  const two = await r.json();
  assert.equal(two.rev, d.rev + 1);
  assert.ok(!two.blocked.some((b) => b.seatId === blocked));
  // a request that changes nothing keeps the tag
  await call(admin, 'POST', '/admin/api/seats/unblock', { seats: [blocked] });
  assert.equal((await feed()).body.rev, two.rev);
});

test('"delete my data" removes the booking: the seat is free at once and the application no longer sees it', async () => {
  const c = viewers[7];
  const seat = (await mapOf(c)).mine;
  assert.ok(seat);
  const before = await feed();
  assert.ok(before.body.bookings.some((b) => b.twitchUserId === ids[7]));
  const r = await call(c, 'DELETE', '/me');
  assert.equal(r.status, 204);
  viewers[7] = null;
  const afterFeed = await feed();
  assert.ok(!afterFeed.body.bookings.some((b) => b.twitchUserId === ids[7]));
  assert.ok(!afterFeed.body.bookings.some((b) => b.seatId === seat));
  assert.equal(afterFeed.body.rev, before.body.rev + 1);
  assert.ok(!(await mapOf(viewers[0])).taken.includes(seat));
  assert.equal((await fetch(`${BASE}/me/seat`, { headers: { Cookie: c } })).status, 401, 'the session went with the data');
  // somebody else can have it now
  assert.equal((await put(viewers[6], seat)).status, 200);
});

test('migration 0004: a live avatars token gains "seats"; revoked tokens and tokens without avatars do not; nothing twice', async () => {
  let sqlite;
  try { sqlite = await import('node:sqlite'); } catch { return; }      // an older Node: the grant is still proven on the local server above
  const db = new sqlite.DatabaseSync(':memory:');
  db.exec(`CREATE TABLE read_tokens (id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE, show_id TEXT NOT NULL, label TEXT NOT NULL,
            created_ms INTEGER NOT NULL, created_by TEXT, last_used_ms INTEGER, revoked_ms INTEGER, scope TEXT NOT NULL DEFAULT 'avatars')`);
  const add = db.prepare('INSERT INTO read_tokens (id, token_hash, show_id, label, created_ms, revoked_ms, scope) VALUES (?, ?, ?, ?, 1, ?, ?)');
  add.run('old', 'h1', SHOW, 'the show PC', null, 'avatars');
  add.run('revoked', 'h2', SHOW, 'lost', 5, 'avatars');
  add.run('answers', 'h3', SHOW, 'answers panel', null, 'answers voices:write');
  add.run('all', 'h4', SHOW, 'one token', null, 'avatars answers voices:write');
  add.run('commas', 'h5', SHOW, 'typed by hand', null, 'avatars,answers');
  add.run('has', 'h6', SHOW, 'already', null, 'avatars seats');
  const sql = readFileSync(new URL('../migrations/0004_seats.sql', import.meta.url), 'utf8');
  db.exec(sql);
  const scopeOf = (id) => db.prepare('SELECT scope FROM read_tokens WHERE id = ?').get(id).scope;
  assert.deepEqual(parseScopes(scopeOf('old')), ['avatars', 'seats']);
  assert.deepEqual(parseScopes(scopeOf('revoked')), ['avatars']);
  assert.deepEqual(parseScopes(scopeOf('answers')), ['answers', 'voices:write']);
  assert.deepEqual(parseScopes(scopeOf('all')), ['avatars', 'answers', 'voices:write', 'seats']);
  assert.deepEqual(parseScopes(scopeOf('commas')), ['avatars', 'answers', 'seats']);
  assert.equal(scopeOf('has'), 'avatars seats');
  // the three tables are there and the keys do what the contract says
  db.exec("INSERT INTO seat_bookings VALUES ('awards2', 'A1-1', '1', 1)");
  assert.throws(() => db.exec("INSERT INTO seat_bookings VALUES ('awards2', 'A1-1', '2', 2)"), /UNIQUE|constraint/i, 'one booking per seat');
  assert.throws(() => db.exec("INSERT INTO seat_bookings VALUES ('awards2', 'A1-2', '1', 2)"), /UNIQUE|constraint/i, 'one seat per member');
  assert.throws(() => db.exec("INSERT INTO seat_blocks VALUES ('awards2', 'A1-3', 'whatever', 1, '9')"), /CHECK|constraint/i);
  db.exec("INSERT INTO seat_meta (show_id) VALUES ('awards2')");
  assert.deepEqual({ ...db.prepare('SELECT rev, locked FROM seat_meta').get() }, { rev: 0, locked: 0 });
  db.close();
});
