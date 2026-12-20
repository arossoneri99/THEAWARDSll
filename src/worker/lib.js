// Shared helpers of the Worker: responses, cookies, sessions, bodies, bearer tokens, paging.
// (Moved here unchanged from index.js when the answers routes arrived, so both files use the same code.)

import { TWITCH_USER_ID_RE, canonicalTime, LIMITS } from '../shared/avatarSchema.js';
import { hasScope } from '../shared/answersSchema.js';

export const SESSION_COOKIE = '__Host-aw2s';
export const STATE_COOKIE = '__Host-aw2o';
export const SESSION_DAYS = 30;
export const MAX_BODY = 32 * 1024;

const enc = new TextEncoder();
export const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
export const sha256Bytes = async (bytes) => hex(await crypto.subtle.digest('SHA-256', bytes));
const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));
/** Server time, whole seconds: `updatedAt` / `exportedAt` and the `since` comparison use the same clock and grain. */
export const nowSecMs = () => Math.floor(Date.now() / 1000) * 1000;
export const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z');

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

export function json(status, body, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers },
  });
}
export function apiError(status, code, message, headers = {}) {
  return json(status, { error: { code, message } }, headers);
}
export function redirect(location, headers = {}) {
  return new Response(null, { status: 302, headers: { Location: location, 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers } });
}
/** An error the entry point turns into the usual error body. */
export const fail = (status, code, message, extra = {}) => Object.assign(new Error(message), { status, code, ...extra });

export function getCookie(req, name) {
  const raw = req.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
export const cookie = (name, value, maxAge) => `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
export const isLocal = (url) => url.hostname === 'localhost' || url.hostname === '127.0.0.1';
export const origin = (env, url) => (env.PUBLIC_ORIGIN || url.origin).replace(/\/+$/, '');
export const adminIds = (env) => String(env.ADMIN_TWITCH_IDS || '').split(/[\s,]+/).filter((s) => TWITCH_USER_ID_RE.test(s));
export const safeNext = (s) => (typeof s === 'string' && /^\/(?![/\\])[\w\-./?=&%#]*$/.test(s) ? s : '/studio');

/**
 * The request body as bytes, never more than `max`: refused on `Content-Length` before a byte is read, and counted
 * while reading (a body without a length, or with a false one, is cut off at the limit).
 */
export async function readBytes(req, max) {
  const declared = req.headers.get('Content-Length');
  if (declared !== null) {
    if (!/^\d{1,15}$/.test(declared.trim())) throw fail(400, 'bad_request', 'Content-Length is not a number.');
    if (Number(declared) > max) throw fail(413, 'too_large', 'Request body is too large');
  }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      try { await reader.cancel(); } catch { /* the sender went away */ }
      throw fail(413, 'too_large', 'Request body is too large');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/** A JSON body of at most `max` characters (and never more than 4 bytes per character read off the wire). */
export async function readJson(req, max = MAX_BODY) {
  const type = req.headers.get('Content-Type') || '';
  if (!type.toLowerCase().startsWith('application/json')) throw fail(415, 'content_type', 'Content-Type must be application/json');
  const text = new TextDecoder().decode(await readBytes(req, max * 4));
  if (text.length > max) throw fail(413, 'too_large', 'Request body is too large');
  try { return JSON.parse(text); } catch { throw fail(400, 'json', 'The body is not valid JSON'); }
}

/** State-changing requests from the site itself only (the session cookie is SameSite=Lax; this closes the rest). */
export function sameOrigin(req, env, url) {
  const o = req.headers.get('Origin');
  return !!o && (o === url.origin || o === origin(env, url));
}

export async function getSession(req, env) {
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

/**
 * The bearer token of the show application. `scope`: what the route needs ('avatars' | 'answers' | 'voices:write' | 'seats').
 * → `{ token }` or `{ res }` (the error response: 401 no / wrong token, 404 unknown show, 403 another show's token
 * or a token without the scope).
 */
export async function apiAuth(req, env, ctx, showId, scope) {
  const auth = req.headers.get('Authorization') || '';
  const m = /^Bearer[ ]+([A-Za-z0-9._~+/=-]{16,200})$/.exec(auth);
  const challenge = { 'WWW-Authenticate': 'Bearer realm="awards-avatars"' };
  if (!m) return { res: apiError(401, 'unauthorized', 'A read token is required (Authorization: Bearer <token>).', challenge) };
  const row = await env.DB.prepare('SELECT id, show_id, scope, last_used_ms FROM read_tokens WHERE token_hash = ? AND revoked_ms IS NULL').bind(await sha256(m[1])).first();
  if (!row) return { res: apiError(401, 'unauthorized', 'The read token is not valid.', { ...challenge, 'WWW-Authenticate': 'Bearer realm="awards-avatars", error="invalid_token"' }) };
  if (showId !== env.SHOW_ID) return { res: apiError(404, 'not_found', 'No such show.') };
  if (row.show_id !== showId) return { res: apiError(403, 'forbidden', 'This read token may not read this show.') };
  if (!hasScope(row.scope, scope)) {
    return { res: apiError(403, 'insufficient_scope', `This token does not carry the "${scope}" scope.`, { 'WWW-Authenticate': `Bearer realm="awards-avatars", error="insufficient_scope", scope="${scope}"` }) };
  }
  const now = Date.now();
  if (!row.last_used_ms || now - row.last_used_ms > 600e3) ctx.waitUntil(env.DB.prepare('UPDATE read_tokens SET last_used_ms = ? WHERE id = ?').bind(now, row.id).run());
  return { token: row };
}

/** `If-None-Match` against a strong ETag (also `*` and the weak form of the same tag). */
export function etagMatches(req, etag) {
  const inm = req.headers.get('If-None-Match');
  return !!inm && !!etag && (inm.trim() === '*' || inm.split(',').map((s) => s.trim().replace(/^W\//, '')).includes(etag));
}

/**
 * `limit`, `cursor`, `since` of a paginated feed (AVATAR_CONTRACT.md 5.3, VOICE_CONTRACT.md 7.3).
 * → `{ limit, sinceMs, afterMs, afterUid }` or `{ error }` (a 400 response).
 */
export function parsePaging(url, headers = {}) {
  const q = url.searchParams;
  let limit = 50;
  if (q.has('limit')) {
    const s = q.get('limit');
    if (!/^\d{1,3}$/.test(s) || +s < 1 || +s > 200) return { error: apiError(400, 'bad_limit', 'limit must be a whole number from 1 to 200.', headers) };
    limit = +s;
  }
  let sinceMs = null, afterMs = -1, afterUid = '';
  if (q.has('cursor')) {
    const c = q.get('cursor');
    let p = null;
    if (c.length <= LIMITS.cursorChars) {
      try { p = JSON.parse(atob(c.replace(/-/g, '+').replace(/_/g, '/'))); } catch { p = null; }
    }
    if (!Array.isArray(p) || p.length !== 3 || !Number.isInteger(p[0]) || typeof p[1] !== 'string' || !(p[2] === null || Number.isInteger(p[2]))) {
      return { error: apiError(400, 'bad_cursor', 'cursor is not a cursor this service gave out.', headers) };
    }
    [afterMs, afterUid, sinceMs] = p;
  } else if (q.has('since')) {
    const t = canonicalTime(q.get('since'));
    if (!t) return { error: apiError(400, 'bad_since', 'since must be an ISO-8601 time with a time zone.', headers) };
    sinceMs = Date.parse(t);
  }
  return { limit, sinceMs, afterMs, afterUid };
}
/** The cursor that continues after the row (`updated_ms`, `twitch_user_id`). */
export const nextCursor = (updatedMs, uid, sinceMs) => btoa(JSON.stringify([updatedMs, uid, sinceMs])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
