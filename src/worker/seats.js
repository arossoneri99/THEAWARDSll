// «اختر مقعدك» (v5.2): a member chooses ONE seat of the hall; organisers block seats and can lock the choice; the
// show application reads the whole thing as one small document. The agreement is SEATS_CONTRACT.md.
//
//   /me/seat                          GET · PUT { seatId } · DELETE          (the signed-in member)
//   /api/v1/shows/{showId}/seats      GET, bearer token with the scope `seats`, ETag / 304
//   /admin/api/seats                  GET the organisers' list
//   /admin/api/seats/block            POST { seats, reason, force? }
//   /admin/api/seats/unblock          POST { seats }
//   /admin/api/seats/booking/{uid}    DELETE
//   /admin/api/seats/lock             PUT { locked }
//
// First come, first served: `seat_bookings` has the primary key (show_id, seat_id) and a unique (show_id,
// twitch_user_id). A member's PUT is ONE D1 batch (= one transaction): give the old seat back and take the new one,
// both only when the new one is free, not blocked and the choice is not locked. So a member who loses a race keeps
// the seat they had. Every change raises `seat_meta.rev` in the same batch; the API's ETag follows it.
//
// The website holds no roster: which seats belong to nominees is whatever an organiser blocked by hand.
import { SEAT_PLAN_PUBLIC } from '../shared/seatPlanPublic.js';
import { TWITCH_USER_ID_RE } from '../shared/avatarSchema.js';
import { SECURITY_HEADERS, json, apiError, readJson, sameOrigin, getSession, apiAuth, etagMatches, iso } from './lib.js';

export const SEATS_FORMAT = 'awards2.seats/1';
export const BLOCK_REASONS = Object.freeze(['nominee', 'vip', 'closed']);
const ORDER = new Map(SEAT_PLAN_PUBLIC.seats.map((s, i) => [s.id, i]));
const isSeat = (id) => typeof id === 'string' && ORDER.has(id);
const byPlan = (a, b) => ORDER.get(a) - ORDER.get(b);
const secIso = (ms) => iso(Math.floor(ms / 1000) * 1000);

const SEATS_API_RE = /^\/api\/v1\/shows\/([^/]+)\/seats\/?$/;
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return ''; } };

// ------------------------------------------------------------------------------------------------- reading
/** Everything about one show's seats, read in one batch so the three lists belong to the same moment. */
async function load(env, showId) {
  const [meta, bookings, blocks] = await env.DB.batch([
    env.DB.prepare('SELECT rev, locked, updated_ms FROM seat_meta WHERE show_id = ?').bind(showId),
    env.DB.prepare('SELECT seat_id, twitch_user_id, booked_ms FROM seat_bookings WHERE show_id = ?').bind(showId),
    env.DB.prepare('SELECT seat_id, reason, blocked_ms FROM seat_blocks WHERE show_id = ?').bind(showId),
  ]);
  const m = meta.results[0] || { rev: 0, locked: 0, updated_ms: 0 };
  return {
    rev: m.rev, locked: !!m.locked, updatedMs: m.updated_ms,
    // a seat id that is not in today's plan (the plan changed after it was stored) is never served
    bookings: bookings.results.filter((b) => isSeat(b.seat_id)).sort((a, b) => byPlan(a.seat_id, b.seat_id)),
    blocks: blocks.results.filter((b) => isSeat(b.seat_id)).sort((a, b) => byPlan(a.seat_id, b.seat_id)),
  };
}

/** What a member sees: their own seat, which seats are taken (never by whom), which are blocked (never why). */
function memberMap(showId, s, uid) {
  const mine = s.bookings.find((b) => b.twitch_user_id === uid);
  return {
    showId, planVersion: SEAT_PLAN_PUBLIC.version, rev: s.rev, locked: s.locked,
    mine: mine ? mine.seat_id : null,
    taken: s.bookings.filter((b) => b.twitch_user_id !== uid).map((b) => b.seat_id),
    blocked: s.blocks.map((b) => b.seat_id),
  };
}

/** `+1` on the show's change counter. `when`: an SQL condition over ?1 (show) … — the counter moves only if it holds. */
function bump(env, showId, now, when = 'true', extra = []) {
  return env.DB.prepare(`INSERT INTO seat_meta (show_id, rev, locked, updated_ms) SELECT ?1, 1, 0, ?2 WHERE ${when}
                         ON CONFLICT (show_id) DO UPDATE SET rev = rev + 1, updated_ms = ?2`).bind(showId, now, ...extra);
}
const isConstraint = (e) => /constraint|UNIQUE/i.test(String(e?.message || e?.cause?.message || ''));

// ------------------------------------------------------------------------------------------------- the member
export async function meSeat(req, env, url) {
  const method = req.method;
  if (method !== 'GET' && method !== 'PUT' && method !== 'DELETE') return apiError(405, 'method', 'GET, PUT or DELETE.', { Allow: 'GET, PUT, DELETE' });
  if (method !== 'GET' && !sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const showId = env.SHOW_ID;

  if (method === 'GET') return json(200, memberMap(showId, await load(env, showId), user.id));

  if (method === 'DELETE') {
    // giving a seat back is always allowed, also when the choice is locked
    const now = Date.now();
    await env.DB.batch([
      bump(env, showId, now, 'EXISTS (SELECT 1 FROM seat_bookings WHERE show_id = ?1 AND twitch_user_id = ?3)', [user.id]),
      env.DB.prepare('DELETE FROM seat_bookings WHERE show_id = ? AND twitch_user_id = ?').bind(showId, user.id),
    ]);
    return json(200, memberMap(showId, await load(env, showId), user.id));
  }

  // PUT { seatId }
  const body = await readJson(req);
  const seatId = body?.seatId;
  if (!isSeat(seatId)) return apiError(422, 'unknown_seat', 'There is no such seat in the hall.');
  const before = await load(env, showId);
  if (before.locked) return apiError(423, 'locked', 'The organisers have closed the seat choice.');
  if (before.bookings.some((b) => b.twitch_user_id === user.id && b.seat_id === seatId)) return json(200, memberMap(showId, before, user.id));

  const now = Date.now();
  // the three conditions are the same in both statements, so either both happen or neither does
  const free = `NOT EXISTS (SELECT 1 FROM seat_blocks k WHERE k.show_id = ?1 AND k.seat_id = ?3)
            AND NOT EXISTS (SELECT 1 FROM seat_bookings o WHERE o.show_id = ?1 AND o.seat_id = ?3)
            AND NOT EXISTS (SELECT 1 FROM seat_meta m WHERE m.show_id = ?1 AND m.locked = 1)`;
  let took = false;
  try {
    const res = await env.DB.batch([
      env.DB.prepare(`DELETE FROM seat_bookings WHERE show_id = ?1 AND twitch_user_id = ?2 AND ${free}`).bind(showId, user.id, seatId),
      env.DB.prepare(`INSERT INTO seat_bookings (show_id, seat_id, twitch_user_id, booked_ms) SELECT ?1, ?3, ?2, ?4 WHERE ${free}`).bind(showId, user.id, seatId, now),
      bump(env, showId, now, 'EXISTS (SELECT 1 FROM seat_bookings WHERE show_id = ?1 AND seat_id = ?3 AND twitch_user_id = ?4 AND booked_ms = ?2)', [seatId, user.id]),
    ]);
    took = res[1].meta.changes === 1;
  } catch (e) {
    // the primary key decided a tie: the whole batch was rolled back, the member still has the seat they had
    if (!isConstraint(e)) throw e;
  }
  const after = await load(env, showId);
  const map = memberMap(showId, after, user.id);
  if (took || map.mine === seatId) return json(200, map);
  if (after.blocks.some((b) => b.seat_id === seatId)) return json(409, { error: { code: 'seat_blocked', message: 'This seat is reserved and cannot be chosen.' }, map });
  if (after.locked) return apiError(423, 'locked', 'The organisers have closed the seat choice.');
  return json(409, { error: { code: 'seat_taken', message: 'Somebody took this seat a moment ago.' }, map });
}

/** For "delete my data" (index.js → meDelete): the statements that remove a member's booking, for its batch. */
export function withdrawSeat(env, uid) {
  const now = Date.now();
  return [
    bump(env, env.SHOW_ID, now, 'EXISTS (SELECT 1 FROM seat_bookings WHERE show_id = ?1 AND twitch_user_id = ?3)', [uid]),
    env.DB.prepare('DELETE FROM seat_bookings WHERE twitch_user_id = ?').bind(uid),
  ];
}

// ------------------------------------------------------------------------------------------------- the application
/** `GET /api/v1/shows/{showId}/seats` — null when the path is not this route. */
export async function seatsApi(req, env, url, ctx) {
  const m = SEATS_API_RE.exec(url.pathname);
  if (!m) return null;
  if (req.method !== 'GET' && req.method !== 'HEAD') return apiError(405, 'method', 'Only GET is supported.', { Allow: 'GET, HEAD' });
  const showId = safeDecode(m[1]);
  const { res } = await apiAuth(req, env, ctx, showId, 'seats');
  if (res) return res;
  const s = await load(env, showId);
  // the tag carries the time as well as the counter: a database that was emptied and filled again never repeats one
  const etag = `"seats-${s.rev}-${s.updatedMs.toString(36)}"`;
  const headers = { ETag: etag, 'Cache-Control': 'private, no-cache', Vary: 'Authorization' };
  if (etagMatches(req, etag)) return new Response(null, { status: 304, headers: { ...headers, ...SECURITY_HEADERS } });
  return json(200, {
    format: SEATS_FORMAT, showId, planVersion: SEAT_PLAN_PUBLIC.version, rev: s.rev,
    updatedAt: s.updatedMs ? secIso(s.updatedMs) : null, locked: s.locked,
    bookings: s.bookings.map((b) => ({ twitchUserId: b.twitch_user_id, seatId: b.seat_id, bookedAt: secIso(b.booked_ms) })),
    blocked: s.blocks.map((b) => ({ seatId: b.seat_id, reason: b.reason })),
  }, headers);
}

// ------------------------------------------------------------------------------------------------- organisers
async function adminDoc(env, showId) {
  const s = await load(env, showId);
  const who = new Map();
  if (s.bookings.length) {
    const rows = (await env.DB.prepare(`SELECT u.twitch_user_id AS id, u.twitch_login AS login,
                                          (SELECT x.display_name FROM sessions x WHERE x.twitch_user_id = u.twitch_user_id ORDER BY x.created_ms DESC LIMIT 1) AS name
                                        FROM users u WHERE u.twitch_user_id IN (SELECT twitch_user_id FROM seat_bookings WHERE show_id = ?)`).bind(showId).all()).results;
    for (const r of rows) who.set(r.id, r);
  }
  return {
    showId, planVersion: SEAT_PLAN_PUBLIC.version, rev: s.rev, locked: s.locked, updatedAt: s.updatedMs ? secIso(s.updatedMs) : null,
    counts: { seats: SEAT_PLAN_PUBLIC.seats.length, booked: s.bookings.length, blocked: s.blocks.length, free: SEAT_PLAN_PUBLIC.seats.length - s.bookings.length - s.blocks.length },
    bookings: s.bookings.map((b) => ({ seatId: b.seat_id, twitchUserId: b.twitch_user_id, twitchLogin: who.get(b.twitch_user_id)?.login || '', displayName: who.get(b.twitch_user_id)?.name || '', bookedAt: secIso(b.booked_ms) })),
    blocked: s.blocks.map((b) => ({ seatId: b.seat_id, reason: b.reason, blockedAt: secIso(b.blocked_ms) })),
  };
}

/** The seat ids of a request body: known seats, no repeats, in the plan's order. → `{ ids }` or `{ res }`. */
function seatList(body) {
  const raw = body?.seats;
  if (!Array.isArray(raw) || !raw.length) return { res: apiError(422, 'no_seats', 'seats must be a list of seat ids.') };
  if (raw.length > 400) return { res: apiError(422, 'no_seats', 'Too many seats in one request.') };
  const unknown = [...new Set(raw.filter((id) => !isSeat(id)).map((id) => String(id).slice(0, 12)))];
  if (unknown.length) return { res: json(422, { error: { code: 'unknown_seat', message: 'Some of these are not seats of the hall.' }, unknown: unknown.slice(0, 40) }) };
  return { ids: [...new Set(raw)].sort(byPlan) };
}

/** The organisers' routes. → a response, or null when the path is not one of them (index.js → admin, after its checks). */
export async function seatsAdmin(req, env, url, user, p) {
  if (!/^\/admin\/api\/seats(?:\/|$)/.test(p)) return null;
  const showId = env.SHOW_ID, method = req.method;
  if (p === '/admin/api/seats' && (method === 'GET' || method === 'HEAD')) return json(200, await adminDoc(env, showId));
  if (method === 'GET' || method === 'HEAD') return apiError(404, 'not_found', 'No such route.');
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const now = Date.now();
  let m;

  if (p === '/admin/api/seats/block' && method === 'POST') {
    const body = await readJson(req);
    const { ids, res } = seatList(body);
    if (res) return res;
    if (!BLOCK_REASONS.includes(body.reason)) return apiError(422, 'bad_reason', 'reason must be nominee, vip or closed.');
    const list = JSON.stringify(ids), force = body.force === true;
    const bookedNow = async () => (await env.DB.prepare(`SELECT b.seat_id AS seatId, COALESCE(u.twitch_login, '') AS twitchLogin FROM seat_bookings b
                                                         LEFT JOIN users u ON u.twitch_user_id = b.twitch_user_id
                                                         WHERE b.show_id = ?1 AND b.seat_id IN (SELECT value FROM json_each(?2))`).bind(showId, list).all()).results.sort((a, b) => byPlan(a.seatId, b.seatId));
    const refused = (booked) => json(409, { error: { code: 'seats_booked', message: 'Some of these seats are booked. Send force: true to block them and remove those bookings.' }, booked });
    const booked = await bookedNow();
    if (booked.length && !force) return refused(booked);
    // without `force` the block happens only while none of the seats is booked — also if a member books one right now
    const noneBooked = 'NOT EXISTS (SELECT 1 FROM seat_bookings WHERE show_id = ?1 AND seat_id IN (SELECT value FROM json_each(?3)))';
    const upsert = (when) => env.DB.prepare(`INSERT INTO seat_blocks (show_id, seat_id, reason, blocked_ms, blocked_by)
                                             SELECT ?1, value, ?4, ?2, ?5 FROM json_each(?3) WHERE ${when}
                                             ON CONFLICT (show_id, seat_id) DO UPDATE SET reason = excluded.reason, blocked_ms = excluded.blocked_ms, blocked_by = excluded.blocked_by`)
      .bind(showId, now, list, body.reason, user.id);
    const batch = force
      ? [env.DB.prepare('DELETE FROM seat_bookings WHERE show_id = ?1 AND seat_id IN (SELECT value FROM json_each(?2))').bind(showId, list), upsert('true'), bump(env, showId, now)]
      : [upsert(noneBooked), bump(env, showId, now, noneBooked, [list])];
    const out = await env.DB.batch(batch);
    if (!force && !out[0].meta.changes) return refused(await bookedNow());
    return json(200, { ok: true, blocked: ids.length, removed: force ? booked : [], ...(await adminDoc(env, showId)) });
  }

  if (p === '/admin/api/seats/unblock' && method === 'POST') {
    const { ids, res } = seatList(await readJson(req));
    if (res) return res;
    const list = JSON.stringify(ids);
    const out = await env.DB.batch([
      bump(env, showId, now, 'EXISTS (SELECT 1 FROM seat_blocks WHERE show_id = ?1 AND seat_id IN (SELECT value FROM json_each(?3)))', [list]),
      env.DB.prepare('DELETE FROM seat_blocks WHERE show_id = ?1 AND seat_id IN (SELECT value FROM json_each(?2))').bind(showId, list),
    ]);
    return json(200, { ok: true, unblocked: out[1].meta.changes, ...(await adminDoc(env, showId)) });
  }

  if ((m = /^\/admin\/api\/seats\/booking\/([^/]+)$/.exec(p)) && method === 'DELETE') {
    const uid = safeDecode(m[1]);
    if (!TWITCH_USER_ID_RE.test(uid)) return apiError(400, 'bad_request', 'twitchUserId must be the numeric Twitch id.');
    const out = await env.DB.batch([
      bump(env, showId, now, 'EXISTS (SELECT 1 FROM seat_bookings WHERE show_id = ?1 AND twitch_user_id = ?3)', [uid]),
      env.DB.prepare('DELETE FROM seat_bookings WHERE show_id = ? AND twitch_user_id = ?').bind(showId, uid),
    ]);
    return json(200, { ok: true, removed: out[1].meta.changes, ...(await adminDoc(env, showId)) });
  }

  if (p === '/admin/api/seats/lock' && method === 'PUT') {
    const body = await readJson(req);
    if (typeof body?.locked !== 'boolean') return apiError(422, 'bad_request', 'locked must be true or false.');
    const want = body.locked ? 1 : 0;
    // the counter moves only when the lock really changes (no row yet = unlocked)
    await env.DB.prepare(`INSERT INTO seat_meta (show_id, rev, locked, updated_ms)
                          SELECT ?1, 1, ?3, ?2 WHERE ?3 = 1 OR EXISTS (SELECT 1 FROM seat_meta WHERE show_id = ?1)
                          ON CONFLICT (show_id) DO UPDATE SET rev = rev + 1, locked = ?3, updated_ms = ?2 WHERE seat_meta.locked <> ?3`).bind(showId, now, want).run();
    return json(200, { ok: true, ...(await adminDoc(env, showId)) });
  }
  return apiError(404, 'not_found', 'No such route.');
}
