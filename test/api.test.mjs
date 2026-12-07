// End-to-end test of the website against AVATAR_CONTRACT.md. Needs a running local server with DEV_LOGIN=1:
//   npx wrangler dev   (then)   BASE=http://127.0.0.1:8787 npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { validateRecord, parseAvatarInput, defaultAppearance } from '../src/shared/avatarSchema.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const catalog = JSON.parse(await readFile(new URL('../catalog/catalog.json', import.meta.url), 'utf8'));
const fixture = JSON.parse(await readFile(new URL('../fixtures/valid_single.json', import.meta.url), 'utf8'));

async function signIn(id, login) {
  const r = await fetch(`${BASE}/auth/dev?id=${id}&login=${login}&next=/studio`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  const c = r.headers.get('set-cookie');
  return c.split(';')[0];
}
const call = (cookie, method, path, body) => fetch(BASE + path, {
  method, headers: { Cookie: cookie, Origin: BASE, ...(body ? { 'Content-Type': 'application/json' } : {}) },
  body: body ? JSON.stringify(body) : undefined, redirect: 'manual',
});
const api = (token, path, headers = {}) => fetch(BASE + path, { headers: { Authorization: `Bearer ${token}`, ...headers }, redirect: 'manual' });

const RUN = String(Date.now()).slice(-7);
const A = `81${RUN}1`, B = `81${RUN}2`;
let admin, viewerA, viewerB, token;

test('sign-in and /me', async () => {
  admin = await signIn('900000099', 'show_admin');
  viewerA = await signIn(A, 'viewer_a');
  viewerB = await signIn(B, 'viewer_b');
  const me = await (await call(viewerA, 'GET', '/me')).json();
  assert.equal(me.user.id, A);
  assert.equal(me.user.isAdmin, false);
  assert.equal(me.show.showId, 'awards2');
  const anon = await (await fetch(`${BASE}/me`)).json();
  assert.equal(anon.user, null);
});

test('cross-site writes are refused', async () => {
  const r = await fetch(`${BASE}/me/publish`, { method: 'POST', headers: { Cookie: viewerA, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('draft and publish with revisions', async () => {
  const app = fixture.profiles[0].appearance;
  let r = await call(viewerA, 'PUT', '/me/draft', { appearance: app });
  assert.equal(r.status, 200);
  r = await call(viewerA, 'POST', '/me/publish', { appearance: app });
  let j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.changed, true);
  assert.equal(j.published.revision, 1);
  // same look again: no new revision
  j = await (await call(viewerA, 'POST', '/me/publish', { appearance: app })).json();
  assert.equal(j.changed, false);
  assert.equal(j.published.revision, 1);
  // a change: revision 2
  const app2 = structuredClone(app); app2.face.nose_width = 0.4;
  j = await (await call(viewerA, 'POST', '/me/publish', { appearance: app2 })).json();
  assert.equal(j.published.revision, 2);
  // viewer B publishes the default woman
  j = await (await call(viewerB, 'POST', '/me/publish', { appearance: defaultAppearance(catalog, 'F') })).json();
  assert.equal(j.published.revision, 1);
});

test('invalid appearances are refused like the Program would', async () => {
  for (const name of ['invalid_incompatible_hair', 'invalid_unknown_outfit', 'invalid_asset_path', 'invalid_colour', 'invalid_morph_type', 'invalid_too_many_accessories', 'invalid_missing_hair']) {
    const f = JSON.parse(await readFile(new URL(`../fixtures/${name}.json`, import.meta.url), 'utf8'));
    const rec = f.profiles ? f.profiles[0] : f;
    const r = await call(viewerA, 'POST', '/me/publish', { appearance: rec.appearance });
    assert.equal(r.status, 422, name);
  }
});

test('admin: tokens are for organisers only', async () => {
  assert.equal((await call(viewerA, 'GET', '/admin/api/overview')).status, 403);
  const r = await call(admin, 'POST', '/admin/api/tokens', { label: 'test' });
  assert.equal(r.status, 201);
  token = (await r.json()).token;
  const o = await (await call(admin, 'GET', '/admin/api/overview')).json();
  assert.ok(o.counts.published >= 2);
});

test('API auth: 401 without / with a wrong token, 404 unknown show', async () => {
  let r = await fetch(`${BASE}/api/v1/shows/awards2/avatars`);
  assert.equal(r.status, 401);
  assert.match(r.headers.get('www-authenticate'), /^Bearer/);
  assert.equal((await r.json()).error.code, 'unauthorized');
  r = await api('aw2_wrongwrongwrongwrongwrong', '/api/v1/shows/awards2/avatars');
  assert.equal(r.status, 401);
  r = await api(token, '/api/v1/shows/other/avatars');
  assert.equal(r.status, 404);
});

test('API single profile: envelope, ETag, 304, 404', async () => {
  let r = await api(token, `/api/v1/shows/awards2/avatars/${A}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /private, no-cache/);
  const etag = r.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  const env = await r.json();
  assert.equal(env.format, 'awards-avatars');
  assert.equal(env.profiles.length, 1);
  assert.equal(env.next, null);
  const rec = env.profiles[0];
  assert.equal(typeof rec.twitchUserId, 'string');
  assert.equal(rec.revision, 2);
  const v = validateRecord(rec, catalog, { envelope: env, expectShowId: 'awards2' });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.equal(v.warnings.length, 0, JSON.stringify(v.warnings));
  r = await api(token, `/api/v1/shows/awards2/avatars/${A}`, { 'If-None-Match': etag });
  assert.equal(r.status, 304);
  r = await api(token, '/api/v1/shows/awards2/avatars/123');
  assert.equal(r.status, 404);
  assert.equal((await r.json()).error.code, 'not_found');
});

test('API batch: paging, stable order, since, bad parameters', async () => {
  let r = await api(token, '/api/v1/shows/awards2/avatars?limit=1');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /no-store/);
  const p1 = await r.json();
  assert.equal(p1.profiles.length, 1);
  assert.ok(p1.next);
  const p2 = await (await api(token, `/api/v1/shows/awards2/avatars?limit=1&cursor=${encodeURIComponent(p1.next)}`)).json();
  assert.equal(p2.profiles.length, 1);
  assert.notEqual(p2.profiles[0].twitchUserId, p1.profiles[0].twitchUserId);
  const all = await (await api(token, '/api/v1/shows/awards2/avatars?limit=200')).json();
  assert.equal(all.next, null);
  const parsed = parseAvatarInput(all);
  assert.ok(parsed.ok);
  for (const rec of parsed.profiles) assert.ok(validateRecord(rec, catalog, { envelope: parsed.envelope }).ok);
  const keys = all.profiles.map((p) => `${p.updatedAt}|${p.twitchUserId}`);
  assert.deepEqual(keys, [...keys].sort((a, b) => (Date.parse(a.split('|')[0]) - Date.parse(b.split('|')[0])) || a.localeCompare(b)));
  // since is inclusive and in the future returns nothing
  const later = await (await api(token, '/api/v1/shows/awards2/avatars?since=2099-01-01T00:00:00Z')).json();
  assert.deepEqual(later.profiles, []);
  assert.equal(later.next, null);
  const inc = await (await api(token, `/api/v1/shows/awards2/avatars?since=${encodeURIComponent(all.profiles.at(-1).updatedAt)}`)).json();
  assert.ok(inc.profiles.some((p) => p.twitchUserId === all.profiles.at(-1).twitchUserId));
  for (const q of ['limit=0', 'limit=201', 'limit=abc', 'cursor=@@@', 'since=yesterday']) {
    r = await api(token, `/api/v1/shows/awards2/avatars?${q}`);
    assert.equal(r.status, 400, q);
    assert.ok((await r.json()).error.code);
  }
});

test('export file carries byte-for-byte the API records', async () => {
  const r = await call(admin, 'GET', '/admin/api/export');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /awards2-avatars-\d{4}-\d{2}-\d{2}\.json/);
  const file = await r.text();
  const apiText = await (await api(token, '/api/v1/shows/awards2/avatars?limit=200')).text();
  const recs = (s) => s.slice(s.indexOf('"profiles":'), s.lastIndexOf(',"next"'));
  assert.equal(recs(file), recs(apiText));
});

test('delete my data withdraws the profile; a comeback continues the revision', async () => {
  const before = await (await call(viewerB, 'GET', '/me')).json();
  assert.equal(before.published.revision, 1);
  assert.equal((await call(viewerB, 'DELETE', '/me')).status, 204);
  assert.equal((await api(token, `/api/v1/shows/awards2/avatars/${B}`)).status, 404);
  const again = await signIn(B, 'viewer_b');
  const j = await (await call(again, 'POST', '/me/publish', { appearance: defaultAppearance(catalog, 'M') })).json();
  assert.equal(j.published.revision, 2);
});

test('revoked token stops working', async () => {
  const o = await (await call(admin, 'GET', '/admin/api/overview')).json();
  const id = o.tokens.find((t) => t.label === 'test' && !t.revokedAt).id;
  assert.equal((await call(admin, 'POST', `/admin/api/tokens/${id}/revoke`, {})).status, 200);
  assert.equal((await api(token, '/api/v1/shows/awards2/avatars')).status, 401);
});
