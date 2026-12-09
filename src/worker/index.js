// The Awards II — community avatar website (Cloudflare Worker).
//
//   /auth/*            Twitch sign-in (OAuth authorization code), sign-out
//   /me, /me/*         the signed-in viewer: draft, publish, delete my data
//   /api/v1/...        the read-only API the show application syncs from (AVATAR_CONTRACT.md section 5)
//   /admin/api/*       read tokens, export file, overview (Twitch ids listed in ADMIN_TWITCH_IDS)
//   everything else    static pages from ./dist
//
// Records are validated and normalised with the show application's own avatarSchema.js, so what is published here
// is exactly what the Program accepts. A published record is stored as its final JSON text and served byte for byte
// by the API and by the export file.
//
// v4.8: a viewer may also save a movement profile («الحركة والتعبير», AVATAR_CONTRACT.md section 3b) beside the
// appearance: `{ appearance, movement? }` on the draft and on publish. It is optional and never an error: what the motion
// catalog does not know is dropped and reported in `warnings`. A record published without one has no `movement` key,
// so every record published before 4.8 is stored and served exactly as it was.

import catalog from '../../catalog/catalog.json';
import { validateAppearance, validateRecord, normMovement, stableStringify, canonicalTime, AVATAR_FORMAT, AVATAR_SCHEMA_VERSION, TWITCH_USER_ID_RE, TWITCH_LOGIN_RE, LIMITS } from '../shared/avatarSchema.js';

const CATALOG_VERSION = catalog.catalogVersion;
const SESSION_COOKIE = '__Host-aw2s';
const STATE_COOKIE = '__Host-aw2o';
const SESSION_DAYS = 30;
const MAX_BODY = 32 * 1024;

// ------------------------------------------------------------------------------------------------- helpers
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
/** Server time, whole seconds: `updatedAt` / `exportedAt` and the `since` comparison use the same clock and grain. */
const nowSecMs = () => Math.floor(Date.now() / 1000) * 1000;
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

function json(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers },
  });
}
function apiError(status, code, message, headers = {}) {
  return json(status, { error: { code, message } }, headers);
}
function redirect(location, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers } });
}
function getCookie(req, name) {
  const raw = req.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
const isLocal = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';
const origin = (env, url) => (env.PUBLIC_ORIGIN || url.origin).replace(/\/+$/, '');
const adminIds = (env) => String(env.ADMIN_TWITCH_IDS || '').split(/[\s,]+/).filter((s) => TWITCH_USER_ID_RE.test(s));
const safeNext = (s) => (typeof s === 'string' && /^\/(?![/\\])[\w\-./?=&%#]*$/.test(s) ? s : '/studio');

async function readJson(req) {
  const type = req.headers.get('Content-Type') || '';
  if (!type.toLowerCase().startsWith('application/json')) throw Object.assign(new Error('Content-Type must be application/json'), { status: 415, code: 'content_type' });
  const text = await req.text();
  if (text.length > MAX_BODY) throw Object.assign(new Error('Request body is too large'), { status: 413, code: 'too_large' });
  try { return JSON.parse(text); } catch { throw Object.assign(new Error('The body is not valid JSON'), { status: 400, code: 'json' }); }
}

/** State-changing requests from the site itself only (the session cookie is SameSite=Lax; this closes the rest). */
function sameOrigin(req, env, url) {
  const o = req.headers.get('Origin');
  return !!o && (o === url.origin || o === origin(env, url));
}

// ------------------------------------------------------------------------------------------------- sessions
async function getSession(req, env) {
  const sid = getCookie(req, SESSION_COOKIE);
  if (!sid || sid.length > 100) return null;
  const row = await env.DB.prepare('SELECT twitch_user_id, twitch_login, display_name, image_url, expires_ms FROM sessions WHERE id_hash = ?')
    .bind(await sha256(sid)).first();
  if (!row || row.expires_ms < Date.now()) return null;
  return {
    id: row.twitch_user_id,
    login: row.twitch_login,
    displayName: row.display_name || row.twitch_login,
    image: row.image_url || null,
    isAdmin: adminIds(env).includes(row.twitch_user_id),
  };
}

async function startSession(env, user) {
  const sid = randomToken(32);
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_ms < ?').bind(now),
    env.DB.prepare(`INSERT INTO users (twitch_user_id, twitch_login, created_ms, last_login_ms) VALUES (?1, ?2, ?3, ?3)
                    ON CONFLICT (twitch_user_id) DO UPDATE SET twitch_login = ?2, last_login_ms = ?3`).bind(user.id, user.login, now),
    env.DB.prepare('INSERT INTO sessions (id_hash, twitch_user_id, twitch_login, display_name, image_url, created_ms, expires_ms) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256(sid), user.id, user.login, user.displayName || null, user.image || null, now, now + SESSION_DAYS * 86400e3),
  ]);
  return cookie(SESSION_COOKIE, sid, SESSION_DAYS * 86400);
}

// ------------------------------------------------------------------------------------------------- Twitch OAuth
async function authLogin(req, env, url) {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) return redirect('/?login=unavailable');
  const state = randomToken(24);
  const next = safeNext(url.searchParams.get('next'));
  const auth = new URL('https://id.twitch.tv/oauth2/authorize');
  auth.searchParams.set('response_type', 'code');
  auth.searchParams.set('client_id', env.TWITCH_CLIENT_ID);
  auth.searchParams.set('redirect_uri', `${origin(env, url)}/auth/callback`);
  auth.searchParams.set('scope', '');
  auth.searchParams.set('state', state);
  return redirect(auth.toString(), { 'Set-Cookie': cookie(STATE_COOKIE, `${state}|${next}`, 600) });
}

async function authCallback(req, env, url, ctx) {
  const saved = getCookie(req, STATE_COOKIE) || '';
  const [state, next] = [saved.slice(0, saved.indexOf('|')), saved.slice(saved.indexOf('|') + 1)];
  const clear = cookie(STATE_COOKIE, '', 0);
  if (url.searchParams.get('error')) return redirect('/?login=cancelled', { 'Set-Cookie': clear });
  const code = url.searchParams.get('code');
  if (!state || !code || url.searchParams.get('state') !== state) return redirect('/?login=failed', { 'Set-Cookie': clear });

  const tokenRes = await fetch('https://id.twitch.tv/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.TWITCH_CLIENT_ID, client_secret: env.TWITCH_CLIENT_SECRET, code,
      grant_type: 'authorization_code', redirect_uri: `${origin(env, url)}/auth/callback`,
    }),
  });
  if (!tokenRes.ok) return redirect('/?login=failed', { 'Set-Cookie': clear });
  const { access_token: accessToken } = await tokenRes.json();
  const userRes = await fetch('https://api.twitch.tv/helix/users', { headers: { Authorization: `Bearer ${accessToken}`, 'Client-Id': env.TWITCH_CLIENT_ID } });
  // the access token is only needed for this one call: give it back to Twitch straight away
  ctx.waitUntil(fetch('https://id.twitch.tv/oauth2/revoke', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.TWITCH_CLIENT_ID, token: accessToken }),
  }).catch(() => {}));
  if (!userRes.ok) return redirect('/?login=failed', { 'Set-Cookie': clear });
  const u = (await userRes.json())?.data?.[0];
  // the identity is Twitch's numeric user id, taken from Twitch here and nowhere else (contract section 2)
  if (!u || typeof u.id !== 'string' || !TWITCH_USER_ID_RE.test(u.id) || !TWITCH_LOGIN_RE.test(String(u.login || '').toLowerCase())) {
    return redirect('/?login=failed', { 'Set-Cookie': clear });
  }
  const image = typeof u.profile_image_url === 'string' && /^https:\/\/static-cdn\.jtvnw\.net\//.test(u.profile_image_url) ? u.profile_image_url : null;
  const sessionCookie = await startSession(env, { id: u.id, login: u.login.toLowerCase(), displayName: String(u.display_name || '').slice(0, 64), image });
  const headers = new Headers({ Location: safeNext(next), 'Cache-Control': 'no-store', ...SECURITY_HEADERS });
  headers.append('Set-Cookie', clear);
  headers.append('Set-Cookie', sessionCookie);
  return new Response(null, { status: 302, headers });
}

/** Local development only: sign in as a made-up viewer without Twitch. Never active on a public host. */
async function authDev(req, env, url) {
  if (env.DEV_LOGIN !== '1' || !isLocal(url)) return apiError(404, 'not_found', 'Not found');
  const id = url.searchParams.get('id') || '900000099';
  const login = (url.searchParams.get('login') || 'dev_viewer').toLowerCase();
  if (!TWITCH_USER_ID_RE.test(id) || !TWITCH_LOGIN_RE.test(login)) return apiError(400, 'bad_request', 'id / login');
  const sessionCookie = await startSession(env, { id, login, displayName: login, image: null });
  return redirect(safeNext(url.searchParams.get('next')), { 'Set-Cookie': sessionCookie });
}

async function authLogout(req, env, url) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const sid = getCookie(req, SESSION_COOKIE);
  if (sid) await env.DB.prepare('DELETE FROM sessions WHERE id_hash = ?').bind(await sha256(sid)).run();
  return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0), ...SECURITY_HEADERS } });
}

// ------------------------------------------------------------------------------------------------- the viewer
async function loadMine(env, uid) {
  const showId = env.SHOW_ID;
  const [draft, prof] = await Promise.all([
    env.DB.prepare('SELECT appearance_json, movement_json, updated_ms FROM drafts WHERE show_id = ? AND twitch_user_id = ?').bind(showId, uid).first(),
    env.DB.prepare('SELECT revision, updated_ms, published, record_json FROM profiles WHERE show_id = ? AND twitch_user_id = ?').bind(showId, uid).first(),
  ]);
  const published = prof && prof.published && prof.record_json ? JSON.parse(prof.record_json) : null;
  return {
    draft: draft ? { appearance: JSON.parse(draft.appearance_json), movement: draft.movement_json ? JSON.parse(draft.movement_json) : null, updatedAt: iso(draft.updated_ms) } : null,
    published: published ? { revision: published.revision, updatedAt: published.updatedAt, appearance: published.appearance, movement: published.movement || null } : null,
    lastRevision: prof ? prof.revision : 0,
  };
}

async function meGet(req, env) {
  const user = await getSession(req, env);
  const show = { showId: env.SHOW_ID, catalogVersion: CATALOG_VERSION };
  if (!user) return json(200, { user: null, show });
  return json(200, { user, show, ...(await loadMine(env, user.id)) });
}

/** The body of a draft / publish request: `{ appearance, movement? }`. A bad appearance is refused; a bad movement
 *  never is — unknown ids, presets and versions are dropped and come back as warnings (`movement` null = none). */
function checkDesign(body) {
  const v = validateAppearance(body?.appearance, catalog);
  if (!v.ok) return { error: json(422, { error: { code: 'invalid_appearance', message: 'The appearance does not validate against the catalog.' }, errors: v.errors }) };
  const mv = normMovement(body?.movement);
  return { appearance: v.appearance, movement: mv.movement, warnings: [...v.warnings, ...mv.warnings] };
}
/** What makes a revision: the appearance and, when there is one, the movement. Without a movement the key is the
 *  appearance alone, exactly as before 4.8, so re-publishing an older look still answers "nothing changed". */
const designKey = (appearance, movement) => (movement ? `${stableStringify(appearance)}\n${stableStringify(movement)}` : stableStringify(appearance));
const UPSERT_DRAFT = `INSERT INTO drafts (show_id, twitch_user_id, appearance_json, movement_json, updated_ms) VALUES (?1, ?2, ?3, ?4, ?5)
                      ON CONFLICT (show_id, twitch_user_id) DO UPDATE SET appearance_json = ?3, movement_json = ?4, updated_ms = ?5`;

async function meDraft(req, env, url) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const { appearance, movement, warnings, error } = checkDesign(await readJson(req));
  if (error) return error;
  const now = Date.now();
  await env.DB.prepare(UPSERT_DRAFT).bind(env.SHOW_ID, user.id, JSON.stringify(appearance), movement ? JSON.stringify(movement) : null, now).run();
  return json(200, { draft: { appearance, movement, updatedAt: iso(now) }, warnings });
}

async function mePublish(req, env, url) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const { appearance, movement, warnings, error } = checkDesign(await readJson(req));
  if (error) return error;
  const showId = env.SHOW_ID;
  const key = designKey(appearance, movement);

  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await env.DB.prepare('SELECT revision, updated_ms, published, appearance_key, twitch_login FROM profiles WHERE show_id = ? AND twitch_user_id = ?')
      .bind(showId, user.id).first();
    if (cur && cur.published && cur.appearance_key === key && cur.twitch_login === user.login) {
      return json(200, { changed: false, ...(await loadMine(env, user.id)), warnings });
    }
    // contract section 6: every published change (appearance or movement) gets a higher revision, never re-used (also after a delete)
    const revision = (cur?.revision || 0) + 1;
    const updatedMs = Math.max(nowSecMs(), cur?.updated_ms || 0);
    const input = {
      schemaVersion: AVATAR_SCHEMA_VERSION, catalogVersion: CATALOG_VERSION, showId,
      twitchUserId: user.id, twitchLogin: user.login, revision, updatedAt: iso(updatedMs), appearance,
      ...(movement ? { movement } : {}),   // no key at all without one: such a record reads as it did before 4.8
    };
    const v = validateRecord(input, catalog, { expectShowId: showId });
    if (!v.ok || v.warnings.length) return json(422, { error: { code: 'invalid_record', message: 'The record does not validate.' }, errors: v.errors, warnings: v.warnings });
    const recordJson = JSON.stringify(v.record);
    if (recordJson.length > LIMITS.recordChars) return apiError(422, 'too_large', 'The record is larger than 16 KB.');
    const etag = `"${(await sha256(recordJson)).slice(0, 32)}"`;
    const res = await env.DB.prepare(`INSERT INTO profiles (show_id, twitch_user_id, twitch_login, revision, updated_ms, published, appearance_key, record_json, etag)
                                      VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8)
                                      ON CONFLICT (show_id, twitch_user_id) DO UPDATE SET
                                        twitch_login = ?3, revision = ?4, updated_ms = ?5, published = 1, appearance_key = ?6, record_json = ?7, etag = ?8
                                      WHERE profiles.revision = ?9`)
      .bind(showId, user.id, user.login, revision, updatedMs, key, recordJson, etag, cur?.revision ?? -1).run();
    if (!res.meta.changes) continue;   // someone else published in between: read again, take the next revision
    await env.DB.prepare(UPSERT_DRAFT).bind(showId, user.id, JSON.stringify(appearance), movement ? JSON.stringify(movement) : null, Date.now()).run();
    return json(200, { changed: true, ...(await loadMine(env, user.id)), warnings });
  }
  return apiError(409, 'conflict', 'The profile changed while publishing. Try again.');
}

/** "Delete my data": drafts, sessions and the login go; the published record is withdrawn. Only the revision
 *  counter is kept (no login, no appearance) so a later profile can never re-use an old revision number. */
async function meDelete(req, env, url) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  await env.DB.batch([
    env.DB.prepare('DELETE FROM drafts WHERE twitch_user_id = ?').bind(user.id),
    env.DB.prepare(`UPDATE profiles SET published = 0, record_json = NULL, appearance_key = NULL, etag = NULL, twitch_login = '', updated_ms = ?
                    WHERE twitch_user_id = ?`).bind(nowSecMs(), user.id),
    env.DB.prepare('DELETE FROM sessions WHERE twitch_user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE twitch_user_id = ?').bind(user.id),
  ]);
  return new Response(null, { status: 204, headers: { 'Set-Cookie': cookie(SESSION_COOKIE, '', 0), ...SECURITY_HEADERS } });
}

// ------------------------------------------------------------------------------------------------- read API (section 5)
function envelopeText({ showId, exportedAt, recordTexts, next }) {
  // built as text so the records inside are byte for byte the stored records (API and export file alike)
  return `{"format":${JSON.stringify(AVATAR_FORMAT)},"schemaVersion":${AVATAR_SCHEMA_VERSION},"catalogVersion":${JSON.stringify(CATALOG_VERSION)},`
    + `"showId":${JSON.stringify(showId)},"exportedAt":${JSON.stringify(exportedAt)},"profiles":[${recordTexts.join(',')}],"next":${next === null ? 'null' : JSON.stringify(next)}}`;
}

async function apiAuth(req, env, ctx, showId) {
  const auth = req.headers.get('Authorization') || '';
  const m = /^Bearer[ ]+([A-Za-z0-9._~+/=-]{16,200})$/.exec(auth);
  const challenge = { 'WWW-Authenticate': 'Bearer realm="awards-avatars"' };
  if (!m) return { res: apiError(401, 'unauthorized', 'A read token is required (Authorization: Bearer <token>).', challenge) };
  const row = await env.DB.prepare('SELECT id, show_id, last_used_ms FROM read_tokens WHERE token_hash = ? AND revoked_ms IS NULL').bind(await sha256(m[1])).first();
  if (!row) return { res: apiError(401, 'unauthorized', 'The read token is not valid.', { ...challenge, 'WWW-Authenticate': 'Bearer realm="awards-avatars", error="invalid_token"' }) };
  if (showId !== env.SHOW_ID) return { res: apiError(404, 'not_found', 'No such show.') };
  if (row.show_id !== showId) return { res: apiError(403, 'forbidden', 'This read token may not read this show.') };
  const now = Date.now();
  if (!row.last_used_ms || now - row.last_used_ms > 600e3) ctx.waitUntil(env.DB.prepare('UPDATE read_tokens SET last_used_ms = ? WHERE id = ?').bind(now, row.id).run());
  return { token: row };
}

const API_RE = /^\/api\/v1\/shows\/([^/]+)\/avatars(?:\/([^/]+))?\/?$/;

async function api(req, env, url, ctx) {
  const mm = API_RE.exec(url.pathname);
  if (!mm) return apiError(404, 'not_found', 'No such route.');
  if (req.method !== 'GET' && req.method !== 'HEAD') return apiError(405, 'method', 'Only GET is supported.', { Allow: 'GET, HEAD' });
  const showId = decodeURIComponent(mm[1]);
  const { res } = await apiAuth(req, env, ctx, showId);
  if (res) return res;
  const vary = { Vary: 'Authorization' };

  if (mm[2] !== undefined) {
    // 5.2 one profile
    const uid = decodeURIComponent(mm[2]);
    const row = TWITCH_USER_ID_RE.test(uid)
      ? await env.DB.prepare('SELECT record_json, etag FROM profiles WHERE show_id = ? AND twitch_user_id = ? AND published = 1').bind(showId, uid).first()
      : null;
    if (!row || !row.record_json) return apiError(404, 'not_found', 'This viewer has no published profile for this show.', vary);
    const headers = { ETag: row.etag, 'Cache-Control': 'private, no-cache', ...vary };
    const inm = req.headers.get('If-None-Match');
    if (inm && (inm.trim() === '*' || inm.split(',').map((s) => s.trim().replace(/^W\//, '')).includes(row.etag))) {
      return new Response(null, { status: 304, headers: { ...headers, ...SECURITY_HEADERS } });
    }
    return json(200, envelopeText({ showId, exportedAt: iso(nowSecMs()), recordTexts: [row.record_json], next: null }), headers);
  }

  // 5.3 all profiles, paginated
  const q = url.searchParams;
  let limit = 50;
  if (q.has('limit')) {
    const s = q.get('limit');
    if (!/^\d{1,3}$/.test(s) || +s < 1 || +s > 200) return apiError(400, 'bad_limit', 'limit must be a whole number from 1 to 200.', vary);
    limit = +s;
  }
  let sinceMs = null, afterMs = -1, afterUid = '', exportedAtMs = nowSecMs();
  if (q.has('cursor')) {
    const c = q.get('cursor');
    let p = null;
    if (c.length <= LIMITS.cursorChars) {
      try { p = JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/'))); } catch { p = null; }
    }
    if (!Array.isArray(p) || p.length !== 3 || !Number.isInteger(p[0]) || typeof p[1] !== 'string' || !(p[2] === null || Number.isInteger(p[2]))) {
      return apiError(400, 'bad_cursor', 'cursor is not a cursor this service gave out.', vary);
    }
    [afterMs, afterUid, sinceMs] = p;
  } else if (q.has('since')) {
    const t = canonicalTime(q.get('since'));
    if (!t) return apiError(400, 'bad_since', 'since must be an ISO-8601 time with a time zone.', vary);
    sinceMs = Date.parse(t);
  }
  const rows = (await env.DB.prepare(`SELECT twitch_user_id, updated_ms, record_json FROM profiles
                                       WHERE show_id = ?1 AND published = 1 AND record_json IS NOT NULL AND updated_ms >= ?2
                                         AND (updated_ms > ?3 OR (updated_ms = ?3 AND twitch_user_id > ?4))
                                       ORDER BY updated_ms, twitch_user_id LIMIT ?5`)
    .bind(showId, sinceMs ?? 0, afterMs, afterUid, limit + 1).all()).results;
  let next = null;
  if (rows.length > limit) {
    rows.length = limit;
    const last = rows[rows.length - 1];
    next = btoa(JSON.stringify([last.updated_ms, last.twitch_user_id, sinceMs])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return json(200, envelopeText({ showId, exportedAt: iso(exportedAtMs), recordTexts: rows.map((r) => r.record_json), next }), { 'Cache-Control': 'private, no-store', ...vary });
}

// ------------------------------------------------------------------------------------------------- admin
async function admin(req, env, url) {
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  if (!user.isAdmin) return apiError(403, 'forbidden', 'This Twitch account is not an organiser of the show.');
  const p = url.pathname.replace(/\/+$/, '');
  const showId = env.SHOW_ID;

  if (p === '/admin/api/overview' && req.method === 'GET') {
    const [counts, tokens, recent] = await Promise.all([
      env.DB.prepare(`SELECT (SELECT COUNT(*) FROM profiles WHERE show_id = ?1 AND published = 1) AS published,
                             (SELECT COUNT(*) FROM drafts WHERE show_id = ?1) AS drafts,
                             (SELECT COUNT(*) FROM users) AS users`).bind(showId).first(),
      env.DB.prepare('SELECT id, label, show_id, created_ms, last_used_ms, revoked_ms FROM read_tokens ORDER BY created_ms DESC').all(),
      env.DB.prepare('SELECT twitch_user_id, twitch_login, revision, updated_ms FROM profiles WHERE show_id = ? AND published = 1 ORDER BY updated_ms DESC LIMIT 50').bind(showId).all(),
    ]);
    return json(200, {
      showId, catalogVersion: CATALOG_VERSION, apiBase: `${origin(env, url)}/api`, counts,
      tokens: tokens.results.map((t) => ({ id: t.id, label: t.label, showId: t.show_id, createdAt: iso(t.created_ms), lastUsedAt: t.last_used_ms ? iso(t.last_used_ms) : null, revokedAt: t.revoked_ms ? iso(t.revoked_ms) : null })),
      recent: recent.results.map((r) => ({ twitchUserId: r.twitch_user_id, twitchLogin: r.twitch_login, revision: r.revision, updatedAt: iso(r.updated_ms) })),
    });
  }
  if (p === '/admin/api/export' && req.method === 'GET') {
    const exportedAt = iso(nowSecMs());
    const rows = (await env.DB.prepare('SELECT record_json FROM profiles WHERE show_id = ? AND published = 1 AND record_json IS NOT NULL ORDER BY updated_ms, twitch_user_id LIMIT ?')
      .bind(showId, LIMITS.profiles).all()).results;
    const day = exportedAt.slice(0, 10);
    return json(200, envelopeText({ showId, exportedAt, recordTexts: rows.map((r) => r.record_json), next: null }), {
      'Content-Disposition': `attachment; filename="${showId}-avatars-${day}.json"`,
    });
  }
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  if (p === '/admin/api/tokens' && req.method === 'POST') {
    const body = await readJson(req);
    const label = String(body?.label || '').trim().slice(0, 60) || 'Show application';
    const token = `aw2_${randomToken(32)}`;
    const id = randomToken(9);
    await env.DB.prepare('INSERT INTO read_tokens (id, token_hash, show_id, label, created_ms, created_by) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(id, await sha256(token), showId, label, Date.now(), user.id).run();
    return json(201, { id, label, token });
  }
  const rv = /^\/admin\/api\/tokens\/([\w-]{6,20})\/revoke$/.exec(p);
  if (rv && req.method === 'POST') {
    await env.DB.prepare('UPDATE read_tokens SET revoked_ms = ? WHERE id = ? AND revoked_ms IS NULL').bind(Date.now(), rv[1]).run();
    return json(200, { ok: true });
  }
  return apiError(404, 'not_found', 'No such route.');
}

// ------------------------------------------------------------------------------------------------- entry
export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    const p = url.pathname;
    try {
      if (p.startsWith('/api/')) return await api(req, env, url, ctx);
      if (p === '/auth/login' && req.method === 'GET') return await authLogin(req, env, url);
      if (p === '/auth/callback' && req.method === 'GET') return await authCallback(req, env, url, ctx);
      if (p === '/auth/logout' && req.method === 'POST') return await authLogout(req, env, url);
      if (p === '/auth/dev' && req.method === 'GET') return await authDev(req, env, url);
      if (p === '/me' && req.method === 'GET') return await meGet(req, env);
      if (p === '/me' && req.method === 'DELETE') return await meDelete(req, env, url);
      if (p === '/me/draft' && req.method === 'PUT') return await meDraft(req, env, url);
      if (p === '/me/publish' && req.method === 'POST') return await mePublish(req, env, url);
      if (p.startsWith('/admin/api/')) return await admin(req, env, url);
      if (p.startsWith('/auth/') || p === '/me' || p.startsWith('/me/')) return apiError(404, 'not_found', 'No such route.');
      return env.ASSETS.fetch(req);
    } catch (err) {
      if (err && err.status) return apiError(err.status, err.code || 'bad_request', err.message);
      console.error(err);
      return apiError(500, 'internal', 'Something went wrong on our side.');
    }
  },
};
