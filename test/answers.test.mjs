// End-to-end test of «أسئلة الحفل» against VOICE_CONTRACT.md. Needs a running LOCAL server with DEV_LOGIN=1, the
// organiser id 900000099, migration 0003 applied and the MEDIA binding (local KV):
//   npx wrangler d1 migrations apply theawards2 --local
//   npx wrangler dev            (then)   BASE=http://127.0.0.1:8787 npm test
// Recordings are synthesized bytes (a real container signature, then filler): no microphone, no audio device.
// The test makes its own questions, voices, tokens and members and removes them at the end, so it can run again and
// again on the same local database.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import {
  ANSWERS_FORMAT, ANSWERS_CATALOG_FORMAT, ANSWER_LIMITS, validateSheet, validateCatalog, parseAnswersInput, orderedAnswers,
} from '../src/shared/answersSchema.js';

const BASE = process.env.BASE || 'http://127.0.0.1:8787';
const ADMIN_ID = process.env.AW2_ADMIN_ID || '900000099';
const SHOW = 'awards2';
const API = `/api/v1/shows/${SHOW}`;

async function signIn(id, login) {
  const r = await fetch(`${BASE}/auth/dev?id=${id}&login=${login}&next=/answers`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  return r.headers.get('set-cookie').split(';')[0];
}
const call = (cookie, method, path, body) => fetch(BASE + path, {
  method, headers: { ...(cookie ? { Cookie: cookie } : {}), Origin: BASE, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
  body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
});
/** A raw body (audio bytes) from the site itself. */
const send = (cookie, method, path, bytes, type, headers = {}) => fetch(BASE + path, { method, headers: { Cookie: cookie, Origin: BASE, 'Content-Type': type, ...headers }, body: bytes, redirect: 'manual' });
const api = (token, path, init = {}) => fetch(BASE + path, { redirect: 'manual', ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init.headers || {}) } });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

const HEADS = {
  'audio/webm': [0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81],
  'audio/ogg': [0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, 0, 0, 0, 0, 0, 0],
  'audio/mp4': [0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x4d, 0x34, 0x41, 0x20],
  'audio/mpeg': [0x49, 0x44, 0x33, 0x04, 0x00, 0x00, 0, 0, 0, 0, 0, 0],
};
/** Bytes that start like the container and are different for every `seed`. */
function fakeAudio(type, size, seed = 1) {
  const b = new Uint8Array(size);
  let x = (seed * 2654435761) >>> 0;
  for (let i = 0; i < size; i++) { x = (x * 1664525 + 1013904223) >>> 0; b[i] = x >>> 24; }
  b.set(HEADS[type], 0);
  return b;
}

const RUN = String(Date.now()).slice(-7);
const A = `82${RUN}1`, B = `82${RUN}2`, C = `82${RUN}3`, D = `82${RUN}4`;
const VOICE = `TestVoice${RUN}a`, VOICE2 = `TestVoice${RUN}b`;
const TAG = `[t${RUN}]`;
let admin, viewerA, viewerB, viewerC, viewerD;
let tokAvatars, tokAnswers, tokBoth;
const tokenIds = [];
const Q = {};          // my questions by name
let limits;

const questionsOf = async (cookie) => (await (await call(cookie, 'GET', '/me/answers')).json()).questions;
const mine = (list) => list.filter((q) => Object.values(Q).some((x) => x.id === q.id));
const overview = async () => (await call(admin, 'GET', '/admin/api/answers/overview')).json();
const newQuestion = async (name, body) => {
  const r = await call(admin, 'POST', '/admin/api/questions', { ...body, text: `${body.text} ${TAG}` });
  const j = await r.json();
  assert.equal(r.status, 201, JSON.stringify(j));
  Q[name] = j.question;
  return j.question;
};
const save = (cookie, answers, extra = {}) => call(cookie, 'PUT', '/me/answers', { consent: true, voiceId: null, answers, ...extra });
const sheetOf = async (token, uid) => { const r = await api(token, `${API}/answers/${uid}`); return { status: r.status, etag: r.headers.get('etag'), text: r.status === 200 ? await r.text() : '' }; };
const oneSheet = (text) => text.slice(text.indexOf('"sheets":[') + 10, text.lastIndexOf('],"next"'));

after(async () => {
  // leave the local database as it was found: no test question on the member page, no test voice, no test token, unlocked
  if (!admin) return;
  await call(admin, 'PUT', '/admin/api/settings', { locked: false, deadline: null, recordingsEnabled: true });
  for (const q of Object.values(Q)) await call(admin, 'DELETE', `/admin/api/questions/${q.id}`);
  for (const v of [VOICE, VOICE2]) await call(admin, 'DELETE', `/admin/api/voices/${v}`);
  for (const id of tokenIds) await call(admin, 'POST', `/admin/api/tokens/${id}/revoke`, {});
  for (const c of [viewerA, viewerB, viewerC, viewerD]) if (c) await call(c, 'DELETE', '/me');
});

test('sign-in; the page data works signed out, with no voice at all', async () => {
  admin = await signIn(ADMIN_ID, 'show_admin');
  viewerA = await signIn(A, 'answers_a');
  viewerB = await signIn(B, 'answers_b');
  const anon = await (await fetch(`${BASE}/me/answers`)).json();
  assert.equal(anon.user, null);
  assert.equal(anon.sheet, null);
  assert.equal(anon.show.showId, SHOW);
  assert.ok(Array.isArray(anon.questions) && Array.isArray(anon.voices));
  assert.equal(anon.limits.maxCharsHard, 400);
  assert.deepEqual(anon.limits.recordingMimes, ['audio/webm', 'audio/ogg', 'audio/mp4']);
  const me = await (await call(viewerA, 'GET', '/me/answers')).json();
  assert.equal(me.user.id, A);
  assert.equal(me.sheet, null);
  limits = me.limits;
  // a clean start for the lock tests below
  assert.equal((await call(admin, 'PUT', '/admin/api/settings', { locked: false, deadline: null, recordingsEnabled: true })).status, 200);
});

test('organisers only; cross-site writes refused; signed-out writes refused', async () => {
  assert.equal((await call(viewerA, 'GET', '/admin/api/answers/overview')).status, 403);
  assert.equal((await call(viewerA, 'POST', '/admin/api/questions', { kind: 'interview', text: 'x' })).status, 403);
  assert.equal((await call(null, 'GET', '/admin/api/answers/overview')).status, 401);
  let r = await fetch(`${BASE}/me/answers`, { method: 'PUT', headers: { Cookie: viewerA, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
  r = await fetch(`${BASE}/admin/api/questions`, { method: 'POST', headers: { Cookie: admin, Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{"kind":"interview","text":"x"}' });
  assert.equal(r.status, 403);
  assert.equal((await call(null, 'PUT', '/me/answers', { consent: true, answers: [] })).status, 401);
  assert.equal((await fetch(`${BASE}/me/answers`, { method: 'POST' })).status, 405);
});

test('questions: create, status (a draft is invisible), text rules, one "stage" question', async () => {
  await newQuestion('one', { kind: 'interview', text: 'السؤال الأول؟', status: 'open', maxChars: 60 });
  await newQuestion('two', { kind: 'interview', text: 'السؤال الثاني؟', status: 'open', hint: 'تلميح قصير' });
  await newQuestion('three', { kind: 'interview', text: 'السؤال الثالث؟', status: 'open' });
  await newQuestion('draft', { kind: 'interview', text: 'مسودة لا يراها أحد؟' });
  await newQuestion('win', { kind: 'winner', text: 'كلمتك لو فزت؟', status: 'open', stage: true, maxChars: 9999 });
  await newQuestion('win2', { kind: 'winner', text: 'لمن تهدي الفوز؟', status: 'open', stage: true });
  assert.equal(Q.one.rev, 1);
  assert.equal(Q.one.maxChars, 60);
  assert.equal(Q.draft.status, 'draft', 'a question made without a status is a draft');
  assert.equal(Q.win.maxChars, 400, 'no question may allow more than 400');
  assert.match(Q.one.id, /^q_[a-z0-9]{4,24}$/);
  // only one stage question: marking win2 took the mark off win
  const o = await overview();
  assert.equal(o.questions.filter((q) => q.stage).length, 1);
  assert.equal(o.questions.find((q) => q.stage).id, Q.win2.id);
  // a stage mark on an interview question is ignored
  const r0 = await call(admin, 'PUT', `/admin/api/questions/${Q.one.id}`, { stage: true });
  assert.equal((await r0.json()).question.stage, false);

  // what a member sees: open questions only, interview first then winner, in order
  const seen = mine(await questionsOf(viewerA));
  assert.deepEqual(seen.map((q) => q.id), [Q.one.id, Q.two.id, Q.three.id, Q.win.id, Q.win2.id]);
  assert.ok(!seen.some((q) => q.id === Q.draft.id));
  assert.deepEqual(seen.map((q) => q.kind), ['interview', 'interview', 'interview', 'winner', 'winner']);
  assert.equal(seen[1].hint, 'تلميح قصير');

  // rules for the question text itself
  for (const [body, why] of [[{ kind: 'interview', text: '' }, 'empty'], [{ kind: 'interview', text: 'see example.com' }, 'link'], [{ kind: 'interview', text: 'x'.repeat(201) }, 'too long'],
    [{ kind: 'nope', text: 'x' }, 'kind'], [{ kind: 'interview', text: 'x', status: 'published' }, 'status'], [{ kind: 'interview', text: 'x', maxChars: 'many' }, 'maxChars']]) {
    const r = await call(admin, 'POST', '/admin/api/questions', body);
    assert.equal(r.status, 422, why);
    const j = await r.json();
    assert.equal(j.error.code, 'invalid_question');
    assert.ok(j.errors[0].en && j.errors[0].ar, why);
  }
  assert.equal((await call(admin, 'PUT', '/admin/api/questions/q_doesnotexist', { text: 'x' })).status, 404);
});

test('ordering: up / down is a new order of the same questions; another list is refused', async () => {
  const kindIds = async (kind) => (await overview()).questions.filter((q) => q.kind === kind && q.status !== 'archived').map((q) => q.id);
  const before = await kindIds('interview');
  const i = before.indexOf(Q.three.id), j = before.indexOf(Q.one.id);
  assert.ok(j < i);
  const wanted = [...before];
  wanted.splice(i, 1);
  wanted.splice(j, 0, Q.three.id);           // "three" moves up, in front of "one"
  let r = await call(admin, 'PUT', '/admin/api/questions/order', { kind: 'interview', ids: wanted });
  assert.equal(r.status, 200);
  assert.deepEqual(await kindIds('interview'), wanted);
  assert.deepEqual(mine(await questionsOf(viewerA)).filter((q) => q.kind === 'interview').map((q) => q.id), [Q.three.id, Q.one.id, Q.two.id]);
  // positions a member sees are 1…n inside the kind
  const all = await questionsOf(viewerA);
  for (const kind of ['interview', 'winner']) assert.deepEqual(all.filter((q) => q.kind === kind).map((q) => q.position), all.filter((q) => q.kind === kind).map((_, k) => k + 1));
  // not the same set: refused, nothing moves
  for (const ids of [wanted.slice(1), [...wanted, 'q_extra1'], [...wanted.slice(1), wanted[1]], [...wanted.slice(0, -1), Q.win.id]]) {
    r = await call(admin, 'PUT', '/admin/api/questions/order', { kind: 'interview', ids });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'order_mismatch');
  }
  assert.deepEqual(await kindIds('interview'), wanted);
  // back to one, two, three for the rest of the file
  const back = wanted.filter((id) => id !== Q.three.id);
  back.splice(back.indexOf(Q.two.id) + 1, 0, Q.three.id);
  assert.equal((await call(admin, 'PUT', '/admin/api/questions/order', { kind: 'interview', ids: back })).status, 200);
  assert.deepEqual(mine(await questionsOf(viewerA)).filter((q) => q.kind === 'interview').map((q) => q.id), [Q.one.id, Q.two.id, Q.three.id]);
});

test('save: consent first, then revisions (a change is +1, the same again is not)', async () => {
  let r = await call(viewerA, 'PUT', '/me/answers', { voiceId: null, answers: [{ questionId: Q.one.id, text: 'إجابة' }] });
  assert.equal(r.status, 422);
  let j = await r.json();
  assert.equal(j.error.code, 'consent_required');
  assert.ok(j.errors[0].ar);
  assert.equal((await (await call(viewerA, 'GET', '/me/answers')).json()).sheet, null, 'nothing was stored');

  r = await save(viewerA, [{ questionId: Q.one.id, text: '  أتوقع   مفاجأة \n الليلة ' }, { questionId: Q.three.id, text: 'القهوة أولاً' }]);
  j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.changed, true);
  assert.equal(j.sheet.revision, 1);
  assert.ok(j.sheet.consentAt);
  assert.equal(j.sheet.answers.find((a) => a.questionId === Q.one.id).text, 'أتوقع مفاجأة الليلة', 'white space folded, one line');
  assert.equal(j.sheet.answers.length, 2);
  // the same again (consent is remembered): nothing changes
  j = await (await call(viewerA, 'PUT', '/me/answers', { voiceId: null, answers: [{ questionId: Q.one.id, text: 'أتوقع مفاجأة الليلة' }, { questionId: Q.three.id, text: 'القهوة أولاً' }] })).json();
  assert.equal(j.changed, false);
  assert.equal(j.sheet.revision, 1);
  // one text changes: revision 2, only that answer's time moves
  j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }, { questionId: Q.three.id, text: 'القهوة أولاً' }])).json();
  assert.equal(j.changed, true);
  assert.equal(j.sheet.revision, 2);
  // an answer left out of the list is removed (whole-sheet save): revision 3
  j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }])).json();
  assert.equal(j.sheet.revision, 3);
  assert.deepEqual(j.sheet.answers.map((a) => a.questionId), [Q.one.id]);
  // a member answers only SOME questions; a second member is independent
  j = await (await save(viewerB, [{ questionId: Q.two.id, text: 'جاي أدعم الكل' }, { questionId: Q.win.id, text: 'شكراً لكل من صوّت' }])).json();
  assert.equal(j.sheet.revision, 1);
});

test('limits and rules: too long, a link, a wrong shape — refused whole, nothing stored', async () => {
  const before = await (await call(viewerA, 'GET', '/me/answers')).json();
  const refused = async (answers, code, qid) => {
    const r = await save(viewerA, answers);
    const j = await r.json();
    assert.equal(r.status, 422, JSON.stringify(j));
    assert.equal(j.error.code, 'invalid_answers');
    assert.equal(j.errors[0].code, code);
    assert.equal(j.errors[0].questionId, qid);
    assert.ok(j.errors[0].en && j.errors[0].ar);
  };
  await refused([{ questionId: Q.one.id, text: 'x'.repeat(61) }], 'too-long', Q.one.id);            // this question allows 60
  await refused([{ questionId: Q.two.id, text: 'تابعوني على twitch.tv/someone' }], 'link', Q.two.id);
  await refused([{ questionId: Q.two.id, text: 'http://example.org' }, { questionId: Q.one.id, text: 'ok' }], 'link', Q.two.id);
  await refused([{ questionId: Q.win.id, text: 'x'.repeat(401) }], 'too-long', Q.win.id);           // the hard maximum
  await refused([{ questionId: Q.one.id, text: 5 }], 'not-text', Q.one.id);
  for (const body of [{ consent: true, answers: 'x' }, { consent: true, answers: [{ text: 'no id' }] }, { consent: true, answers: [{ questionId: Q.one.id, text: 'a' }, { questionId: Q.one.id, text: 'b' }] }, []]) {
    const r = await call(viewerA, 'PUT', '/me/answers', body);
    assert.equal(r.status, 422);
    assert.equal((await r.json()).error.code, 'bad_answers');
  }
  assert.equal((await fetch(`${BASE}/me/answers`, { method: 'PUT', headers: { Cookie: viewerA, Origin: BASE, 'Content-Type': 'text/plain' }, body: '{}' })).status, 415);
  assert.equal((await fetch(`${BASE}/me/answers`, { method: 'PUT', headers: { Cookie: viewerA, Origin: BASE, 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await fetch(`${BASE}/me/answers`, { method: 'PUT', headers: { Cookie: viewerA, Origin: BASE, 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true, answers: [], pad: 'x'.repeat(400000) }) })).status, 413);
  // exactly at the limit is fine, and 60 is counted after cleaning
  const r = await save(viewerA, [{ questionId: Q.one.id, text: `${'س'.repeat(30)}   ${'ص'.repeat(29)}` }]);
  assert.equal(r.status, 200);
  const after = await (await call(viewerA, 'GET', '/me/answers')).json();
  assert.equal(after.sheet.revision, before.sheet.revision + 1, 'only the one valid save made a revision');
  // an answer to a draft / unknown question is ignored with a warning, never stored
  const j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }, { questionId: Q.draft.id, text: 'لا يُحفظ' }, { questionId: 'q_unknown0', text: 'لا يُحفظ' }])).json();
  assert.deepEqual(j.sheet.answers.map((a) => a.questionId), [Q.one.id]);
  assert.deepEqual(j.warnings.map((w) => w.code), ['question_closed', 'question_closed']);
});

test('tokens carry scopes; a token without the scope gets 403', async () => {
  const make = async (label, scopes) => {
    const r = await call(admin, 'POST', '/admin/api/tokens', scopes === undefined ? { label } : { label, scopes });
    const j = await r.json();
    assert.equal(r.status, 201, JSON.stringify(j));
    tokenIds.push(j.id);
    return j;
  };
  const a = await make(`avatars ${TAG}`);
  assert.deepEqual(a.scopes, ['avatars', 'seats'], 'a token made without naming scopes is the show PC\'s join token: avatars and, since 5.2, seats');
  tokAvatars = a.token;
  const b = await make(`answers ${TAG}`, ['answers']);
  tokAnswers = b.token;
  const c = await make(`app ${TAG}`, ['voices:write', 'answers', 'junk']);
  assert.deepEqual(c.scopes, ['answers', 'voices:write']);
  tokBoth = c.token;
  assert.equal((await call(admin, 'POST', '/admin/api/tokens', { label: 'none', scopes: ['junk'] })).status, 422);
  const o = await (await call(admin, 'GET', '/admin/api/overview')).json();
  assert.deepEqual(o.tokens.find((t) => t.id === c.id).scopes, ['answers', 'voices:write']);

  // no token / wrong token / wrong show
  for (const path of [`${API}/answers/catalog`, `${API}/answers`, `${API}/answers/${A}`, `${API}/recordings/${A}/${Q.one.id}`]) {
    let r = await api(null, path);
    assert.equal(r.status, 401, path);
    assert.match(r.headers.get('www-authenticate'), /^Bearer/);
    r = await api('aw2_wrongwrongwrongwrongwrong', path);
    assert.equal(r.status, 401, path);
    // an avatar token may not read answers
    r = await api(tokAvatars, path);
    assert.equal(r.status, 403, path);
    assert.equal((await r.json()).error.code, 'insufficient_scope');
    assert.match(r.headers.get('www-authenticate'), /insufficient_scope.*scope="answers"/);
  }
  assert.equal((await api(tokAnswers, '/api/v1/shows/other/answers')).status, 404);
  // an answers token may not read avatars, and may not write voices
  let r = await api(tokAnswers, `${API}/avatars`);
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error.code, 'insufficient_scope');
  assert.equal((await api(tokAvatars, `${API}/avatars?limit=1`)).status, 200);
  for (const t of [tokAnswers, tokAvatars]) {
    r = await api(t, `${API}/voices/${VOICE}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x' }) });
    assert.equal(r.status, 403);
    assert.match(r.headers.get('www-authenticate'), /scope="voices:write"/);
  }
  assert.equal((await api(null, `${API}/voices/${VOICE}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"name":"x"}' })).status, 401);
  // the token is never accepted in the URL, and the read routes take GET only
  assert.equal((await fetch(`${BASE}${API}/answers?token=${tokAnswers}`)).status, 401);
  assert.equal((await api(tokAnswers, `${API}/answers`, { method: 'POST' })).status, 405);
  assert.equal((await api(tokBoth, `${API}/voices/${VOICE}`)).status, 405, 'the voice list is read from the catalog');
  assert.equal((await api(tokBoth, `${API}/nothing`)).status, 404);
});

test('voices: the write route (the one exception), samples, the public sample', async () => {
  const put = (token, id, body) => api(token, `${API}/voices/${id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  let r = await put(tokBoth, VOICE, { name: '  صوت   هادئ ', gender: 'm', note: 'للتجربة' });
  let j = await r.json();
  assert.equal(r.status, 201, JSON.stringify(j));
  assert.deepEqual({ ...j.voice, updatedAt: null, position: null }, { voiceId: VOICE, name: 'صوت هادئ', gender: 'm', note: 'للتجربة', position: null, enabled: true, sample: null, updatedAt: null });
  r = await put(tokBoth, VOICE, { name: 'صوت هادئ', gender: 'm', note: '' });
  assert.equal(r.status, 200, 'the second time it is an update');
  for (const [body, why] of [[{}, 'no name'], [{ name: '' }, 'empty'], [{ name: 'x'.repeat(41) }, 'long'], [{ name: 'see example.com' }, 'link'], [{ name: 'ok', gender: 'x' }, 'gender'], [{ name: 'ok', enabled: 'yes' }, 'enabled'], [[], 'shape']]) {
    r = await put(tokBoth, VOICE2, body);
    assert.equal(r.status, 422, why);
    assert.equal((await r.json()).error.code, 'invalid_voice');
  }
  assert.equal((await put(tokBoth, 'bad id!', { name: 'x' })).status, 400);
  // no sample yet: the public address answers 404
  assert.equal((await fetch(`${BASE}/pub/voices/${VOICE}/sample`)).status, 404);

  // the sample: type, first bytes, size
  const sample = fakeAudio('audio/mpeg', 6000, 7);
  const putSample = (id, bytes, type, token = tokBoth) => api(token, `${API}/voices/${id}/sample`, { method: 'PUT', headers: { 'Content-Type': type }, body: bytes });
  assert.equal((await putSample(VOICE, sample, 'text/html')).status, 415);
  assert.equal((await putSample(VOICE, sample, 'audio/ogg')).status, 422, 'the bytes are MP3, the type says Ogg');
  assert.equal((await putSample(VOICE, fakeAudio('audio/mpeg', 500), 'audio/mpeg')).status, 422, 'too short');
  assert.equal((await putSample(VOICE, fakeAudio('audio/mpeg', ANSWER_LIMITS.sampleMaxBytes + 1), 'audio/mpeg')).status, 413);
  assert.equal((await putSample(VOICE2, sample, 'audio/mpeg')).status, 404, 'no such voice yet');
  assert.equal((await putSample(VOICE, sample, 'audio/mpeg', tokAnswers)).status, 403);
  r = await putSample(VOICE, sample, 'audio/mpeg');
  j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.deepEqual(j.voice.sample, { sha256: sha256(sample), bytes: 6000, mime: 'audio/mpeg' });

  // members see the voice, with a sample address on the site itself
  const me = await (await call(viewerA, 'GET', '/me/answers')).json();
  const v = me.voices.find((x) => x.voiceId === VOICE);
  assert.deepEqual({ name: v.name, gender: v.gender }, { name: 'صوت هادئ', gender: 'm' });
  assert.match(v.sampleUrl, new RegExp(`^/pub/voices/${VOICE}/sample\\?v=[0-9a-f]{12}$`));
  r = await fetch(BASE + v.sampleUrl);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/mpeg');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.match(r.headers.get('cache-control'), /immutable/);
  assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(sample));
  // a browser's range request
  r = await fetch(`${BASE}/pub/voices/${VOICE}/sample`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 0-99/6000');
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), sample.slice(0, 100));
  r = await fetch(`${BASE}/pub/voices/${VOICE}/sample`, { headers: { Range: 'bytes=9000-' } });
  assert.equal(r.status, 416);
  assert.equal((await fetch(`${BASE}/pub/voices/${VOICE}/sample`, { headers: { 'If-None-Match': `"${sha256(sample)}"` } })).status, 304);
  assert.equal((await fetch(`${BASE}/pub/voices/${VOICE}/sample`, { method: 'POST' })).status, 405);

  // a member picks it; an unknown voice is refused
  j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }], { voiceId: VOICE })).json();
  assert.equal(j.changed, true);
  assert.equal(j.sheet.voiceId, VOICE);
  r = await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }], { voiceId: 'NoSuchVoice00000' });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'unknown_voice');

  // the organisers' manual way uses the same code: a second voice, disabled — members do not see it, its sample is not public
  r = await call(admin, 'PUT', `/admin/api/voices/${VOICE2}`, { name: 'صوت ثانٍ', gender: 'f', enabled: false });
  assert.equal(r.status, 201);
  r = await send(admin, 'PUT', `/admin/api/voices/${VOICE2}/sample`, fakeAudio('audio/mp4', 3000, 9), 'audio/mp4');
  assert.equal(r.status, 200);
  assert.ok(!(await (await call(viewerA, 'GET', '/me/answers')).json()).voices.some((x) => x.voiceId === VOICE2));
  assert.equal((await fetch(`${BASE}/pub/voices/${VOICE2}/sample`)).status, 404);
  assert.equal((await save(viewerB, [{ questionId: Q.two.id, text: 'جاي أدعم الكل' }, { questionId: Q.win.id, text: 'شكراً لكل من صوّت' }], { voiceId: VOICE2 })).status, 422, 'a disabled voice cannot be picked');
  const o = await overview();
  assert.equal(o.voices.find((x) => x.voiceId === VOICE).chosen, 1);
  assert.equal(o.voices.find((x) => x.voiceId === VOICE2).enabled, false);
});

test('catalog: ordered questions, voices, settings; ETag and 304; drafts never leave the site', async () => {
  let r = await api(tokAnswers, `${API}/answers/catalog`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /private, no-cache/);
  const etag = r.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{32}"$/);
  const text = await r.text();
  const cat = JSON.parse(text);
  assert.equal(cat.format, ANSWERS_CATALOG_FORMAT);
  assert.equal(cat.showId, SHOW);
  const v = validateCatalog(cat, { expectShowId: SHOW });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.warnings, []);
  assert.equal(JSON.stringify(v.catalog), text, 'canonical: the validator returns it byte for byte');
  assert.deepEqual(mine(cat.questions).map((q) => q.id), [Q.one.id, Q.two.id, Q.three.id, Q.win.id, Q.win2.id]);
  assert.ok(!cat.questions.some((q) => q.id === Q.draft.id));
  assert.ok(cat.questions.every((q) => q.status === 'open' || q.status === 'closed'));
  assert.equal(cat.questions.filter((q) => q.stage).length, 1);
  assert.deepEqual(cat.settings, { locked: false, deadline: null, recordingsEnabled: true });
  assert.equal(cat.voices.find((x) => x.voiceId === VOICE).sample.mime, 'audio/mpeg');
  assert.equal(cat.voices.find((x) => x.voiceId === VOICE2).enabled, false, 'the application also sees disabled voices');
  assert.equal((await api(tokAnswers, `${API}/answers/catalog`, { headers: { 'If-None-Match': etag } })).status, 304);

  // rewording a question raises its rev and changes the ETag; a draft changing does not show in the body
  r = await call(admin, 'PUT', `/admin/api/questions/${Q.two.id}`, { text: `السؤال الثاني بصياغة جديدة؟ ${TAG}` });
  Q.two = (await r.json()).question;
  assert.equal(Q.two.rev, 2);
  r = await api(tokAnswers, `${API}/answers/catalog`, { headers: { 'If-None-Match': etag } });
  assert.equal(r.status, 200);
  assert.notEqual(r.headers.get('etag'), etag);
  assert.equal((await r.json()).questions.find((q) => q.id === Q.two.id).rev, 2);
  // a change that is not the text keeps the rev
  r = await call(admin, 'PUT', `/admin/api/questions/${Q.two.id}`, { hint: 'تلميح آخر', maxChars: 200 });
  assert.equal((await r.json()).question.rev, 2);
});

test('sheets API: one sheet (ETag, 304, byte for byte canonical), the feed (paging, since), 404', async () => {
  let s = await sheetOf(tokAnswers, A);
  assert.equal(s.status, 200);
  assert.match(s.etag, /^"[0-9a-f]{32}"$/);
  const env = JSON.parse(s.text);
  assert.equal(env.format, ANSWERS_FORMAT);
  assert.equal(env.sheets.length, 1);
  assert.equal(env.next, null);
  const parsed = parseAnswersInput(env);
  assert.ok(parsed.ok);
  const v = validateSheet(parsed.sheets[0], { envelope: parsed.envelope, expectShowId: SHOW });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.warnings, []);
  assert.equal(JSON.stringify(v.sheet), oneSheet(s.text), 'canonical: the validator returns it byte for byte');
  assert.equal(v.sheet.twitchUserId, A);
  assert.equal(v.sheet.twitchLogin, 'answers_a');
  assert.equal(v.sheet.voiceId, VOICE);
  assert.deepEqual(v.sheet.answers.map((a) => [a.questionId, a.text, a.questionRev]), [[Q.one.id, 'أتوقع مفاجأة كبيرة', 1]]);
  assert.equal((await api(tokAnswers, `${API}/answers/${A}`, { headers: { 'If-None-Match': s.etag } })).status, 304);
  assert.equal((await api(tokAnswers, `${API}/answers/123`)).status, 404);
  assert.equal((await api(tokAnswers, `${API}/answers/not-a-number`)).status, 404);

  // the feed
  let r = await api(tokAnswers, `${API}/answers?limit=1`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control'), /no-store/);
  const p1 = await r.json();
  assert.equal(p1.sheets.length, 1);
  assert.ok(p1.next);
  const p2 = await (await api(tokAnswers, `${API}/answers?limit=1&cursor=${encodeURIComponent(p1.next)}`)).json();
  assert.equal(p2.sheets.length, 1);
  assert.notEqual(p2.sheets[0].twitchUserId, p1.sheets[0].twitchUserId);
  const all = [];
  for (let cursor = null, guard = 0; guard < 500; guard++) {
    const page = await (await api(tokAnswers, `${API}/answers?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).json();
    all.push(...page.sheets);
    if (!page.next) break;
    cursor = page.next;
  }
  for (const sh of all) assert.ok(validateSheet(sh, { expectShowId: SHOW }).ok);
  assert.ok(all.some((x) => x.twitchUserId === A) && all.some((x) => x.twitchUserId === B));
  const keys = all.map((x) => `${x.updatedAt}|${x.twitchUserId}`);
  assert.deepEqual(keys, [...keys].sort((a, b) => (Date.parse(a.split('|')[0]) - Date.parse(b.split('|')[0])) || (a.split('|')[1] < b.split('|')[1] ? -1 : 1)), 'ordered by updatedAt, then twitchUserId');
  assert.equal(new Set(all.map((x) => x.twitchUserId)).size, all.length, 'no member twice');
  const later = await (await api(tokAnswers, `${API}/answers?since=2099-01-01T00:00:00Z`)).json();
  assert.deepEqual(later.sheets, []);
  assert.equal(later.next, null);
  const mineA = all.find((x) => x.twitchUserId === A);
  const inc = await (await api(tokAnswers, `${API}/answers?limit=200&since=${encodeURIComponent(mineA.updatedAt)}`)).json();
  assert.ok(inc.sheets.some((x) => x.twitchUserId === A), 'since is inclusive');
  for (const q of ['limit=0', 'limit=201', 'limit=abc', 'cursor=@@@', 'since=yesterday']) {
    r = await api(tokAnswers, `${API}/answers?${q}`);
    assert.equal(r.status, 400, q);
    assert.ok((await r.json()).error.code);
  }
});

test('the hosts\' order reaches the answers: orderedAnswers over the catalog and a sheet; reordering never touches a sheet', async () => {
  viewerC = await signIn(C, 'answers_c');
  let j = await (await save(viewerC, [{ questionId: Q.three.id, text: 'ثالث' }, { questionId: Q.one.id, text: 'أول' }, { questionId: Q.win.id, text: 'كلمة الفوز' }])).json();
  assert.equal(j.sheet.revision, 1);
  const before = await sheetOf(tokAnswers, C);
  const cat1 = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  const sheet = JSON.parse(before.text).sheets[0];
  assert.deepEqual(orderedAnswers(cat1, sheet).map((i) => i.answer.text), ['أول', 'ثالث', 'كلمة الفوز']);
  assert.deepEqual(orderedAnswers(cat1, sheet, { kinds: ['winner'] }).map((i) => i.question.id), [Q.win.id]);
  // the hosts put "three" first
  const ids = (await overview()).questions.filter((q) => q.kind === 'interview' && q.status !== 'archived').map((q) => q.id);
  const wanted = [Q.three.id, ...ids.filter((id) => id !== Q.three.id)];
  assert.equal((await call(admin, 'PUT', '/admin/api/questions/order', { kind: 'interview', ids: wanted })).status, 200);
  const cat2 = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.deepEqual(orderedAnswers(cat2, sheet).map((i) => i.answer.text), ['ثالث', 'أول', 'كلمة الفوز']);
  const after = await sheetOf(tokAnswers, C);
  assert.equal(after.etag, before.etag, 'the sheet did not change');
  assert.equal(after.text.slice(after.text.indexOf('"sheets"')), before.text.slice(before.text.indexOf('"sheets"')));
  // closing a question: the answer stays and is still served; the member cannot change it any more
  assert.equal((await call(admin, 'PUT', `/admin/api/questions/${Q.three.id}`, { status: 'closed' })).status, 200);
  j = await (await save(viewerC, [{ questionId: Q.three.id, text: 'محاولة تعديل' }, { questionId: Q.one.id, text: 'أول' }, { questionId: Q.win.id, text: 'كلمة الفوز' }])).json();
  assert.equal(j.changed, false);
  assert.equal(j.sheet.answers.find((a) => a.questionId === Q.three.id).text, 'ثالث');
  assert.deepEqual(j.warnings.map((w) => w.code), ['question_closed']);
  // a save that leaves the closed question out does not remove its answer either
  j = await (await save(viewerC, [{ questionId: Q.one.id, text: 'أول' }, { questionId: Q.win.id, text: 'كلمة الفوز' }])).json();
  assert.equal(j.changed, false);
  assert.equal(j.sheet.answers.length, 3);
  assert.equal((await questionsOf(viewerC)).find((q) => q.id === Q.three.id).status, 'closed');
  // archived: it leaves the catalog, so its answer is off the air — the sheet is still untouched
  assert.equal((await call(admin, 'DELETE', `/admin/api/questions/${Q.three.id}`)).status, 200);
  const cat3 = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.ok(!cat3.questions.some((q) => q.id === Q.three.id));
  assert.deepEqual(orderedAnswers(cat3, sheet).map((i) => i.answer.text), ['أول', 'كلمة الفوز']);
  assert.equal((await sheetOf(tokAnswers, C)).etag, before.etag);
  // and back (re-opened questions go to the end of their kind)
  assert.equal((await call(admin, 'PUT', `/admin/api/questions/${Q.three.id}`, { status: 'open' })).status, 200);
  assert.deepEqual(mine(await questionsOf(viewerC)).filter((q) => q.kind === 'interview').map((q) => q.id), [Q.one.id, Q.two.id, Q.three.id]);
});

test('"the question changed after this answer": questionRev stays until the member confirms or rewrites', async () => {
  // B answered question two at rev 1; it is at rev 2 now
  let s = JSON.parse((await sheetOf(tokAnswers, B)).text).sheets[0];
  assert.equal(s.answers.find((a) => a.questionId === Q.two.id).questionRev, 1);
  const cat = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.equal(orderedAnswers(cat, s).find((i) => i.question.id === Q.two.id).changed, true);
  const rev0 = s.revision;
  // saving the same text without confirming changes nothing
  let j = await (await save(viewerB, [{ questionId: Q.two.id, text: 'جاي أدعم الكل' }, { questionId: Q.win.id, text: 'شكراً لكل من صوّت' }])).json();
  assert.equal(j.changed, false);
  // confirming (the page sends the rev it showed): a new revision, same text
  j = await (await save(viewerB, [{ questionId: Q.two.id, text: 'جاي أدعم الكل', questionRev: 2 }, { questionId: Q.win.id, text: 'شكراً لكل من صوّت' }])).json();
  assert.equal(j.changed, true);
  s = JSON.parse((await sheetOf(tokAnswers, B)).text).sheets[0];
  assert.equal(s.revision, rev0 + 1);
  assert.equal(s.answers.find((a) => a.questionId === Q.two.id).questionRev, 2);
  assert.equal(orderedAnswers(cat, s).find((i) => i.question.id === Q.two.id).changed, false);
});

// ---- own-voice recordings (synthesized bytes; the real microphone is never involved)
const recPath = (qid) => `/me/answers/${qid}/recording`;
let recA1;

test('recording upload: consent, type, first bytes, size, claimed length', async () => {
  viewerD = await signIn(D, 'answers_d');
  const webm = fakeAudio('audio/webm', 9000, 1);
  // no sheet (no consent) yet
  let r = await send(viewerD, 'PUT', recPath(Q.one.id), webm, 'audio/webm');
  assert.equal(r.status, 409);
  assert.equal((await r.json()).error.code, 'consent_required');
  assert.equal((await save(viewerD, [])).status, 200);
  // signed out / cross-site
  assert.equal((await fetch(BASE + recPath(Q.one.id), { method: 'PUT', headers: { Origin: BASE, 'Content-Type': 'audio/webm' }, body: webm })).status, 401);
  assert.equal((await fetch(BASE + recPath(Q.one.id), { method: 'PUT', headers: { Cookie: viewerD, Origin: 'https://evil.example', 'Content-Type': 'audio/webm' }, body: webm })).status, 403);
  // the type must be on the list …
  for (const type of ['audio/mpeg', 'audio/wav', 'video/webm', 'application/octet-stream', 'text/html']) {
    r = await send(viewerD, 'PUT', recPath(Q.one.id), webm, type);
    assert.equal(r.status, 415, type);
  }
  // … and the first bytes must say the same
  r = await send(viewerD, 'PUT', recPath(Q.one.id), webm, 'audio/mp4');
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'bad_audio');
  const html = new TextEncoder().encode(`<html><script>alert(1)</script>${'x'.repeat(4000)}`);
  r = await send(viewerD, 'PUT', recPath(Q.one.id), html, 'audio/webm');
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'bad_audio');
  // size: under 2 KB, over 400 KB (by the declared length, and counted when the length is not declared)
  r = await send(viewerD, 'PUT', recPath(Q.one.id), fakeAudio('audio/webm', 1000), 'audio/webm');
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'too_short');
  const big = fakeAudio('audio/webm', ANSWER_LIMITS.recordingMaxBytes + 1);
  r = await send(viewerD, 'PUT', recPath(Q.one.id), big, 'audio/webm');
  assert.equal(r.status, 413);
  assert.equal((await r.json()).error.code, 'too_large');
  const stream = new ReadableStream({ start(c) { for (let i = 0; i < big.length; i += 65536) c.enqueue(big.slice(i, i + 65536)); c.close(); } });
  r = await fetch(BASE + recPath(Q.one.id), { method: 'PUT', headers: { Cookie: viewerD, Origin: BASE, 'Content-Type': 'audio/webm' }, body: stream, duplex: 'half' });
  assert.equal(r.status, 413, 'a body without a declared length is cut off at the limit');
  await r.arrayBuffer();
  // claimed length
  r = await send(viewerD, 'PUT', recPath(Q.one.id), webm, 'audio/webm', { 'X-Duration-Ms': '40000' });
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error.code, 'too_long');
  assert.equal((await send(viewerD, 'PUT', recPath(Q.one.id), webm, 'audio/webm', { 'X-Duration-Ms': 'long' })).status, 400);
  // a draft, an unknown question, a bad id
  assert.equal((await send(viewerD, 'PUT', recPath(Q.draft.id), webm, 'audio/webm')).status, 404);
  assert.equal((await send(viewerD, 'PUT', recPath('q_unknown0'), webm, 'audio/webm')).status, 404);
  assert.equal((await send(viewerD, 'PUT', '/me/answers/NOPE/recording', webm, 'audio/webm')).status, 404);
  // a question that does not take recordings
  assert.equal((await call(admin, 'PUT', `/admin/api/questions/${Q.win2.id}`, { allowRecording: false })).status, 200);
  r = await send(viewerD, 'PUT', recPath(Q.win2.id), webm, 'audio/webm');
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error.code, 'recordings_off');
  // nothing of all that was stored
  const me = await (await call(viewerD, 'GET', '/me/answers')).json();
  assert.deepEqual(me.sheet.answers, []);
  assert.equal(me.sheet.revision, 1);
  assert.equal((await call(viewerD, 'GET', recPath(Q.one.id))).status, 404);
});

test('recording: stored, listed in the sheet with its sha256, downloaded byte for byte (member and API), replaced, removed', async () => {
  recA1 = fakeAudio('audio/webm', 12000, 11);
  const rev0 = (await (await call(viewerA, 'GET', '/me/answers')).json()).sheet.revision;
  let r = await send(viewerA, 'PUT', recPath(Q.one.id), recA1, 'audio/webm;codecs=opus', { 'X-Duration-Ms': '14200' });
  let j = await r.json();
  assert.equal(r.status, 200, JSON.stringify(j));
  assert.equal(j.changed, true);
  assert.equal(j.sheet.revision, rev0 + 1);
  let a = j.sheet.answers.find((x) => x.questionId === Q.one.id);
  assert.equal(a.text, 'أتوقع مفاجأة كبيرة', 'the typed answer stays beside the recording');
  assert.deepEqual(a.recording, { sha256: sha256(recA1), bytes: 12000, mime: 'audio/webm', durationMs: 14200 });
  // the same bytes again: nothing changes
  j = await (await send(viewerA, 'PUT', recPath(Q.one.id), recA1, 'audio/webm')).json();
  assert.equal(j.changed, false);

  // the member listens to their own
  r = await call(viewerA, 'GET', recPath(Q.one.id));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/webm');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(r.headers.get('content-security-policy'), "default-src 'none'; sandbox");
  assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(recA1));
  assert.equal((await call(viewerB, 'GET', recPath(Q.one.id))).status, 404, 'another member has no recording there');
  assert.equal((await fetch(BASE + recPath(Q.one.id))).status, 401);

  // the application: the sheet names it, the bytes match the sha256 it names
  const sheet = JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0];
  const ref = sheet.answers.find((x) => x.questionId === Q.one.id).recording;
  assert.deepEqual(ref, { sha256: sha256(recA1), bytes: 12000, mime: 'audio/webm', durationMs: 14200 });
  r = await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'audio/webm');
  assert.equal(r.headers.get('etag'), `"${ref.sha256}"`);
  assert.equal(r.headers.get('content-length'), '12000');
  assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin');
  const got = new Uint8Array(await r.arrayBuffer());
  assert.equal(got.length, ref.bytes);
  assert.equal(sha256(got), ref.sha256, 'sha256 round trip');
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`, { headers: { 'If-None-Match': `"${ref.sha256}"` } })).status, 304);
  r = await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`, { headers: { Range: 'bytes=100-199' } });
  assert.equal(r.status, 206);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), recA1.slice(100, 200));
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.two.id}`)).status, 404);
  assert.equal((await api(tokAnswers, `${API}/recordings/${B}/${Q.one.id}`)).status, 404);
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/bad`)).status, 404);
  assert.equal((await api(tokAvatars, `${API}/recordings/${A}/${Q.one.id}`)).status, 403);
  // an organiser listens on the organisers' page
  r = await call(admin, 'GET', `/admin/api/answers/${A}/recording/${Q.one.id}`);
  assert.equal(r.status, 200);
  assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), ref.sha256);
  assert.equal((await call(viewerB, 'GET', `/admin/api/answers/${A}/recording/${Q.one.id}`)).status, 403);

  // a recording without any typed answer is an answer too (text "")
  const recOnly = fakeAudio('audio/ogg', 5000, 12);
  j = await (await send(viewerA, 'PUT', recPath(Q.two.id), recOnly, 'audio/ogg')).json();
  a = j.sheet.answers.find((x) => x.questionId === Q.two.id);
  assert.equal(a.text, '');
  assert.equal(a.recording.mime, 'audio/ogg');
  assert.equal(a.recording.durationMs, null);
  assert.equal(a.questionRev, 2, 'recorded while looking at the current wording');
  // replace: a new sha256, one more revision; the old bytes are gone from the API
  const rec2 = fakeAudio('audio/mp4', 20000, 13);
  j = await (await send(viewerA, 'PUT', recPath(Q.one.id), rec2, 'audio/mp4')).json();
  assert.equal(j.sheet.revision, rev0 + 3);
  assert.equal(j.sheet.answers.find((x) => x.questionId === Q.one.id).recording.sha256, sha256(rec2));
  r = await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`);
  assert.equal(r.headers.get('content-type'), 'audio/mp4');
  assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(rec2));
  // a whole-sheet text save keeps the recordings; clearing the text of a recorded answer keeps the answer
  j = await (await save(viewerA, [], { voiceId: VOICE })).json();
  assert.equal(j.changed, true);
  assert.deepEqual(j.sheet.answers.map((x) => [x.questionId, x.text, !!x.recording]).sort(), [[Q.one.id, '', true], [Q.two.id, '', true]].sort());
  // remove one: the answer had no text, so it goes entirely
  r = await call(viewerA, 'DELETE', recPath(Q.two.id));
  j = await r.json();
  assert.equal(r.status, 200);
  assert.equal(j.changed, true);
  assert.deepEqual(j.sheet.answers.map((x) => x.questionId), [Q.one.id]);
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.two.id}`)).status, 404);
  assert.equal((await call(viewerA, 'GET', recPath(Q.two.id))).status, 404);
  assert.equal((await (await call(viewerA, 'DELETE', recPath(Q.two.id))).json()).changed, false);
  // put the text back for the tests below
  j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'أتوقع مفاجأة كبيرة' }], { voiceId: VOICE })).json();
  assert.equal(j.sheet.answers[0].recording.sha256, sha256(rec2));
  const o = await overview();
  assert.equal(o.questions.find((q) => q.id === Q.one.id).counts.recordings, 1);
  assert.ok(o.totals.recordings >= 1 && o.totals.recordingBytes >= 20000);
});

test('recording numbers: uploads per member per day, room for all recordings (only on a server set up with small numbers)', async (t) => {
  if (limits.uploadsPerDay > 8) { t.skip(`uploadsPerDay is ${limits.uploadsPerDay}: start the local server with --var REC_USER_PUTS_PER_DAY:6 to run this`); return; }
  // D has uploaded nothing that was stored so far
  let stored = 0, r;
  for (let i = 0; i < limits.uploadsPerDay + 1; i++) {
    r = await send(viewerD, 'PUT', recPath(Q.one.id), fakeAudio('audio/webm', 3000, 100 + i), 'audio/webm');
    if (r.status !== 200) break;
    stored += 1;
  }
  assert.equal(stored, limits.uploadsPerDay);
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 60);
  const j = await r.json();
  assert.equal(j.error.code, 'upload_limit');
  assert.match(j.errors[0].ar, /احفظ إجابتك نصاً أو جرّب التسجيل غداً/);
  // the typed answer still saves
  assert.equal((await save(viewerD, [{ questionId: Q.one.id, text: 'نصاً إذن' }])).status, 200);
  assert.equal((await call(viewerD, 'DELETE', recPath(Q.one.id))).status, 200);

  if (limits.recordingsTotalBytes > 8 * 1024 * 1024) { t.diagnostic('recordingsTotalBytes is large: the "storage full" answer was not exercised'); return; }
  // fill what is left with B and C until the show's total is reached
  let full = null;
  outer: for (const [cookie, qs] of [[viewerB, [Q.one, Q.two, Q.three, Q.win]], [viewerC, [Q.one, Q.two, Q.three, Q.win]]]) {
    for (const q of qs) {
      r = await send(cookie, 'PUT', recPath(q.id), fakeAudio('audio/webm', ANSWER_LIMITS.recordingMaxBytes, 200 + qs.indexOf(q) + (cookie === viewerB ? 0 : 10)), 'audio/webm');
      if (r.status === 507) { full = await r.json(); break outer; }
      assert.equal(r.status, 200, `${r.status} ${await r.text()}`);
    }
  }
  if (!full) { t.diagnostic('the total was not reached with 8 recordings of 400 KB: "storage full" not exercised'); return; }
  assert.equal(full.error.code, 'storage_full');
  for (const [cookie, qs] of [[viewerB, [Q.one, Q.two, Q.three, Q.win]], [viewerC, [Q.one, Q.two, Q.three, Q.win]]]) for (const q of qs) await call(cookie, 'DELETE', recPath(q.id));
});

test('hide: an organiser takes one answer off the sheet the application reads; the member still sees it, marked', async () => {
  const before = JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0];
  assert.ok(before.answers.some((a) => a.questionId === Q.one.id));
  let list = await (await call(admin, 'GET', `/admin/api/answers?question=${Q.one.id}`)).json();
  const row = list.sheets.find((s) => s.twitchUserId === A);
  assert.equal(row.answers.length, 1);
  assert.equal(row.answers[0].hidden, false);
  assert.ok(row.answers[0].recording);
  assert.equal((await call(viewerA, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: true })).status, 403);
  let r = await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: true });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).changed, true);
  assert.equal((await (await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: true })).json()).changed, false);
  const hidden = JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0];
  assert.equal(hidden.revision, before.revision + 1);
  assert.ok(!hidden.answers.some((a) => a.questionId === Q.one.id), 'not in the sheet any more');
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`)).status, 404, 'its recording is not served either');
  const me = await (await call(viewerA, 'GET', '/me/answers')).json();
  assert.equal(me.sheet.answers.find((a) => a.questionId === Q.one.id).hidden, true);
  list = await (await call(admin, 'GET', `/admin/api/answers?q=answers_a`)).json();
  assert.equal(list.sheets.find((s) => s.twitchUserId === A).answers.find((a) => a.questionId === Q.one.id).hidden, true);
  assert.equal((await overview()).questions.find((q) => q.id === Q.one.id).counts.hidden, 1);
  // rewriting a hidden answer does not bring it back by itself
  await save(viewerA, [{ questionId: Q.one.id, text: 'صياغة ألطف' }], { voiceId: VOICE });
  assert.ok(!JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0].answers.some((a) => a.questionId === Q.one.id));
  // show it again
  r = await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: false });
  assert.equal((await r.json()).changed, true);
  const shown = JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0];
  assert.equal(shown.answers.find((a) => a.questionId === Q.one.id).text, 'صياغة ألطف');
  assert.equal(shown.revision, hidden.revision + 2);
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`)).status, 200);
  assert.equal((await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: 'bad', hidden: true })).status, 400);
  assert.equal((await call(admin, 'POST', `/admin/api/answers/123/hide`, { questionId: Q.one.id, hidden: true })).status, 404);
});

test('export file: the same sheets as the API, byte for byte, plus the catalog', async () => {
  const r = await call(admin, 'GET', '/admin/api/answers/export');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-disposition'), /awards2-answers-\d{4}-\d{2}-\d{2}\.json/);
  const file = await r.text();
  let apiText = '';
  const texts = [];
  for (let cursor = null, guard = 0; guard < 500; guard++) {
    apiText = await (await api(tokAnswers, `${API}/answers?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)).text();
    texts.push(oneSheet(apiText));
    cursor = JSON.parse(apiText).next;
    if (!cursor) break;
  }
  assert.equal(oneSheet(file), texts.filter(Boolean).join(','));
  const parsed = parseAnswersInput(JSON.parse(file));
  assert.ok(parsed.ok);
  assert.equal(parsed.envelope.next, null);
  const cat = validateCatalog(parsed.catalog, { expectShowId: SHOW });
  assert.ok(cat.ok);
  assert.equal(JSON.stringify(cat.catalog), await (await api(tokAnswers, `${API}/answers/catalog`)).text());
  assert.equal((await call(viewerA, 'GET', '/admin/api/answers/export')).status, 403);
});

test('lock: the switch and the deadline stop every member change (423); deleting still works', async () => {
  let r = await call(admin, 'PUT', '/admin/api/settings', { locked: true });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).settings.lockedNow, true);
  const cat = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.equal(cat.settings.locked, true);
  const before = await sheetOf(tokAnswers, A);
  r = await save(viewerA, [{ questionId: Q.one.id, text: 'بعد الإغلاق' }], { voiceId: VOICE });
  assert.equal(r.status, 423);
  let j = await r.json();
  assert.equal(j.error.code, 'locked');
  assert.ok(j.errors[0].ar);
  assert.equal((await send(viewerA, 'PUT', recPath(Q.one.id), fakeAudio('audio/webm', 4000, 50), 'audio/webm')).status, 423);
  assert.equal((await call(viewerA, 'DELETE', recPath(Q.one.id))).status, 423);
  assert.equal((await sheetOf(tokAnswers, A)).etag, before.etag);
  assert.equal((await (await call(viewerA, 'GET', '/me/answers')).json()).locked, true);
  // an organiser can still hide while locked
  assert.equal((await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: true })).status, 200);
  assert.equal((await call(admin, 'POST', `/admin/api/answers/${A}/hide`, { questionId: Q.one.id, hidden: false })).status, 200);
  // unlocked, but a deadline in the past is a lock as well
  r = await call(admin, 'PUT', '/admin/api/settings', { locked: false, deadline: '2020-01-01T00:00:00Z' });
  j = await r.json();
  assert.equal(j.settings.locked, false);
  assert.equal(j.settings.lockedNow, true);
  assert.equal((await save(viewerA, [{ questionId: Q.one.id, text: 'بعد الموعد' }], { voiceId: VOICE })).status, 423);
  // a deadline in the future is not
  r = await call(admin, 'PUT', '/admin/api/settings', { deadline: '2099-01-01T00:00:00+03:00' });
  j = await r.json();
  assert.equal(j.settings.deadline, '2098-12-31T21:00:00Z');
  assert.equal(j.settings.lockedNow, false);
  assert.equal((await save(viewerA, [{ questionId: Q.one.id, text: 'قبل الموعد' }], { voiceId: VOICE })).status, 200);
  for (const body of [{ locked: 'yes' }, { deadline: 'tomorrow' }, { recordingsEnabled: 1 }, []]) assert.equal((await call(admin, 'PUT', '/admin/api/settings', body)).status, 422);
  // recordings switched off for everybody: uploads refused, the catalog says so, existing ones stay
  r = await call(admin, 'PUT', '/admin/api/settings', { deadline: null, recordingsEnabled: false });
  assert.equal((await r.json()).settings.recordingsEnabled, false);
  r = await send(viewerA, 'PUT', recPath(Q.one.id), fakeAudio('audio/webm', 4000, 51), 'audio/webm');
  assert.equal(r.status, 403);
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`)).status, 200);
  assert.equal((await (await api(tokAnswers, `${API}/answers/catalog`)).json()).settings.recordingsEnabled, false);
  // locked again for the next check, then "delete my data" must still work
  await call(admin, 'PUT', '/admin/api/settings', { locked: true, recordingsEnabled: true });
});

test('delete my data: the sheet becomes a tombstone, the recordings are gone; a comeback continues the revision', async () => {
  const before = JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0];
  assert.ok(before.answers[0].recording);
  const mark = before.updatedAt;
  assert.equal((await call(viewerA, 'DELETE', '/me')).status, 204, 'works while the sheets are locked');
  let s = await sheetOf(tokAnswers, A);
  assert.equal(s.status, 200, 'the single-sheet route serves the tombstone');
  const stone = JSON.parse(s.text).sheets[0];
  assert.deepEqual(stone, { schemaVersion: 1, showId: SHOW, twitchUserId: A, twitchLogin: '', revision: before.revision + 1, updatedAt: stone.updatedAt, withdrawn: true, voiceId: null, answers: [] });
  const v = validateSheet(stone, { expectShowId: SHOW });
  assert.ok(v.ok);
  assert.deepEqual(v.warnings, []);
  assert.equal(JSON.stringify(v.sheet), oneSheet(s.text));
  assert.ok(!s.text.includes('answers_a') && !s.text.includes('مفاجأة') && !s.text.includes('قبل الموعد'), 'no login, no text left');
  // the removal reaches a client that syncs with `since`
  const feed = await (await api(tokAnswers, `${API}/answers?limit=200&since=${encodeURIComponent(mark)}`)).json();
  assert.equal(feed.sheets.find((x) => x.twitchUserId === A).withdrawn, true);
  // the recordings are gone: API, organisers' page
  assert.equal((await api(tokAnswers, `${API}/recordings/${A}/${Q.one.id}`)).status, 404);
  assert.equal((await call(admin, 'GET', `/admin/api/answers/${A}/recording/${Q.one.id}`)).status, 404);
  const list = await (await call(admin, 'GET', '/admin/api/answers?q=answers_a')).json();
  assert.ok(!list.sheets.some((x) => x.twitchUserId === A));
  const o = await overview();
  assert.equal(o.voices.find((x) => x.voiceId === VOICE).chosen, 0);
  assert.equal(o.totals.orphans, 0, 'every stored byte of the member was deleted');
  // the avatar side of "delete my data" still does what it did
  assert.equal((await call(viewerA, 'GET', '/me')).status, 200);
  assert.equal((await (await call(viewerA, 'GET', '/me')).json()).user, null, 'signed out');

  // a comeback: consent again, the revision continues, no `withdrawn`
  await call(admin, 'PUT', '/admin/api/settings', { locked: false });
  viewerA = await signIn(A, 'answers_a2');
  const me = await (await call(viewerA, 'GET', '/me/answers')).json();
  assert.equal(me.sheet, null);
  let r = await call(viewerA, 'PUT', '/me/answers', { answers: [{ questionId: Q.one.id, text: 'عدت' }] });
  assert.equal(r.status, 422, 'the old consent went with the data');
  r = await save(viewerA, [{ questionId: Q.one.id, text: 'عدت' }]);
  assert.equal(r.status, 200);
  s = await sheetOf(tokAnswers, A);
  const back = JSON.parse(s.text).sheets[0];
  assert.equal(back.revision, stone.revision + 1);
  assert.equal(back.withdrawn, undefined);
  assert.equal(back.twitchLogin, 'answers_a2');
  assert.deepEqual(back.answers.map((a) => [a.text, !!a.recording]), [['عدت', false]]);
  // deleting twice / with no sheet is fine
  viewerD = await signIn(D, 'answers_d');
  assert.equal((await call(viewerD, 'DELETE', '/me')).status, 204);
  viewerD = await signIn(D, 'answers_d');
  assert.equal((await call(viewerD, 'DELETE', '/me')).status, 204);
  viewerD = null;
});

// ---- the sample taken from ElevenLabs' own preview clip. A stand-in for ElevenLabs runs inside this test; the local
// server must have been started with ELEVEN_ORIGIN pointing at it (docs/v52/site/tools/local.mjs does that and sets
// ELEVEN_MOCK here). Without it the test is skipped: it never calls the real service.
test('voices: the sample from the ElevenLabs preview — the key is used once and kept nowhere', async (t) => {
  const MOCK = process.env.ELEVEN_MOCK || '';
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK)) { t.skip('no stand-in for ElevenLabs (ELEVEN_MOCK is not set)'); return; }
  const KEY = `sk_test_${'k'.repeat(32)}`;                       // made up; no real key is used anywhere
  const V_AR = `TestVoice${RUN}ar`, V_LIB = `TestVoice${RUN}lib`, V_NONE = `TestVoice${RUN}none`, V_MUTE = `TestVoice${RUN}mute`;
  const clipAr = fakeAudio('audio/mpeg', 5200, 31), clipGeneral = fakeAudio('audio/mpeg', 4800, 32);
  const seen = [];                                                 // what reached the stand-in
  const server = createServer((req, res) => {
    const u = new URL(req.url, MOCK);
    seen.push({ path: u.pathname + u.search, key: req.headers['xi-api-key'] || null });
    const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(typeof body === 'string' || body instanceof Uint8Array ? body : JSON.stringify(body)); };
    if (u.pathname === '/files/ar.mp3') return send(200, clipAr, 'audio/mpeg');
    if (u.pathname === '/files/general.mp3') return send(200, clipGeneral, 'audio/mpeg');
    if (u.pathname === '/files/page.mp3') return send(200, '<html>not audio</html>'.padEnd(3000, ' '), 'text/html');
    if (req.headers['xi-api-key'] !== KEY) return send(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } });
    if (u.pathname === `/v1/voices/${V_AR}`) return send(200, { voice_id: V_AR, name: 'x', preview_url: `${MOCK}/files/general.mp3`, verified_languages: [{ language: 'en', model_id: 'm', preview_url: `${MOCK}/files/general.mp3` }, { language: 'ar', model_id: 'm', preview_url: `${MOCK}/files/ar.mp3` }] });
    if (u.pathname === `/v1/voices/${V_MUTE}`) return send(200, { voice_id: V_MUTE, name: 'x', preview_url: `${MOCK}/files/page.mp3` });
    if (u.pathname.startsWith('/v1/voices/')) return send(404, { detail: { status: 'voice_not_found' } });
    if (u.pathname === '/v1/shared-voices') return send(200, { voices: u.searchParams.get('search') === V_LIB ? [{ voice_id: 'SomeOtherVoice00', preview_url: `${MOCK}/files/ar.mp3` }, { voice_id: V_LIB, public_owner_id: 'o', preview_url: `${MOCK}/files/general.mp3` }] : [], has_more: false });
    return send(404, {});
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(new URL(MOCK).port), '127.0.0.1', resolve); });
  try {
    for (const v of [V_AR, V_LIB, V_NONE, V_MUTE]) assert.equal((await call(admin, 'PUT', `/admin/api/voices/${v}`, { name: 'صوت معاينة', gender: 'm' })).status, 201);
    const pull = (cookie, id, body) => call(cookie, 'POST', `/admin/api/voices/${id}/sample/eleven`, body);
    const code = async (r) => (await r.json()).error.code;

    // organisers only; no key, a key ElevenLabs refuses
    assert.equal((await pull(viewerA, V_AR, { key: KEY })).status, 403);
    assert.equal((await pull(null, V_AR, { key: KEY })).status, 401);
    let r = await pull(admin, V_AR, {});
    assert.equal(r.status, 422); assert.equal(await code(r), 'eleven_no_key');
    r = await pull(admin, V_AR, { key: `sk_wrong_${'w'.repeat(32)}` });
    assert.equal(r.status, 422); assert.equal(await code(r), 'eleven_key');
    assert.equal((await fetch(`${BASE}/pub/voices/${V_AR}/sample`)).status, 404, 'nothing was stored');

    // a voice of the account: its Arabic preview wins over the general one
    seen.length = 0;
    r = await pull(admin, V_AR, { key: KEY });
    let j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.arabic, true);
    assert.deepEqual(j.voice.sample, { sha256: sha256(clipAr), bytes: clipAr.length, mime: 'audio/mpeg' });
    assert.ok(!JSON.stringify(j).includes(KEY));
    const got = new Uint8Array(await (await fetch(`${BASE}/pub/voices/${V_AR}/sample`)).arrayBuffer());
    assert.deepEqual(sha256(got), sha256(clipAr), 'members hear exactly the clip ElevenLabs has');
    assert.ok((await (await fetch(`${BASE}/me/answers`)).json()).voices.find((x) => x.voiceId === V_AR).sampleUrl, 'a signed-out visitor gets the address of the sample');
    // the key went to the API only — never with the request for the public clip
    assert.deepEqual(seen.map((x) => [x.path, x.key === KEY]), [[`/v1/voices/${V_AR}`, true], ['/files/ar.mp3', false]]);
    assert.equal(seen[1].key, null);

    // a voice only the public library knows: found there by its id; its preview is not marked Arabic
    r = await pull(admin, V_LIB, { key: KEY });
    j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.equal(j.arabic, false);
    assert.equal(j.voice.sample.sha256, sha256(clipGeneral));

    // unknown to ElevenLabs; a "preview" that is not audio
    r = await pull(admin, V_NONE, { key: KEY });
    assert.equal(r.status, 404); assert.equal(await code(r), 'eleven_voice');
    r = await pull(admin, V_MUTE, { key: KEY });
    assert.equal(r.status, 422); assert.equal(await code(r), 'eleven_bad_audio');
    assert.equal((await pull(admin, `TestVoice${RUN}zz`, { key: KEY })).status, 404, 'a voice this site does not have');

    // the key is kept nowhere: not in the organisers' page data, not in the export
    const o = await (await call(admin, 'GET', '/admin/api/answers/overview')).text();
    assert.ok(!o.includes(KEY) && JSON.parse(o).elevenKeySet === false);
    assert.ok(!(await (await call(admin, 'GET', '/admin/api/answers/export')).text()).includes(KEY));
    assert.equal(JSON.parse(o).voices.find((x) => x.voiceId === V_NONE).sample, null);
  } finally {
    for (const v of [V_AR, V_LIB, V_NONE, V_MUTE]) await call(admin, 'DELETE', `/admin/api/voices/${v}`);
    await new Promise((resolve) => server.close(resolve));
  }
});

// ---- «تجربة الصوت» and «الأداء الصوتي». The same stand-in idea as above: this test is ElevenLabs.
test('try the voice: [ضحكة] and a mistyped [laguth[ leave as [laughs], with a model that follows audio tags; the sound is kept nowhere', async (t) => {
  const MOCK = process.env.ELEVEN_MOCK || '';
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(MOCK)) { t.skip('no stand-in for ElevenLabs (ELEVEN_MOCK is not set)'); return; }
  const KEY = `sk_test_${'t'.repeat(32)}`;                       // made up
  const V = `TestVoice${RUN}try`;
  const clip = fakeAudio('audio/mpeg', 7000, 41);
  const got = [];                                                  // every speech request the stand-in received
  const server = createServer((req, res) => {
    const u = new URL(req.url, MOCK);
    let raw = '';
    req.on('data', (d) => { raw += d; });
    req.on('end', () => {
      const send = (status, body, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type }); res.end(body instanceof Uint8Array ? body : JSON.stringify(body)); };
      if (req.headers['xi-api-key'] !== KEY) return send(401, { detail: { status: 'invalid_api_key', message: 'Invalid API key' } });
      if (req.method !== 'POST' || u.pathname !== `/v1/text-to-speech/${V}`) return send(404, {});
      const body = JSON.parse(raw);
      got.push({ query: u.search, body });
      if (body.text.includes('رصيد')) return send(401, { detail: { status: 'quota_exceeded', message: 'You have 0 credits remaining.' } });
      if (body.text.includes('مكتبة')) return send(400, { detail: { code: 'voice_access_denied', message: `Voice Library voices cannot be used through the API on Free. key=${KEY}` } });
      return send(200, clip, 'audio/mpeg');
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(Number(new URL(MOCK).port), '127.0.0.1', resolve); });
  try {
    assert.equal((await call(admin, 'PUT', `/admin/api/voices/${V}`, { name: 'صوت التجربة', gender: 'm' })).status, 201);
    const say = (cookie, body, id = V) => call(cookie, 'POST', `/admin/api/voices/${id}/try`, body);
    const code = async (r) => (await r.json()).error.code;
    const SENT = 'يا معاذ، [laughs] للحين ما فتحت الظرف؟';

    // organisers only; a key and a sentence are needed
    assert.equal((await say(viewerA, { key: KEY, text: 'مرحبا' })).status, 403);
    assert.equal((await say(null, { key: KEY, text: 'مرحبا' })).status, 401);
    let r = await say(admin, { text: 'مرحبا' });
    assert.equal(r.status, 422); assert.equal(await code(r), 'eleven_no_key');
    for (const text of ['', '   ', '[ضحكة]', '[بهمس] [laughs]']) { r = await say(admin, { key: KEY, text }); assert.equal(r.status, 422, text); assert.equal(await code(r), 'try_empty'); }
    r = await say(admin, { key: KEY, text: 'زوروا example.com' });
    assert.equal(r.status, 422); assert.equal(await code(r), 'invalid_text');
    assert.equal((await say(admin, { key: KEY, text: 'x'.repeat(401) })).status, 422);
    assert.equal((await say(admin, { key: KEY, text: 'مرحبا' }, `TestVoice${RUN}zz`)).status, 404);
    r = await say(admin, { key: `sk_wrong_${'w'.repeat(32)}`, text: 'مرحبا' });
    assert.equal(r.status, 422); assert.equal(await code(r), 'eleven_key');
    assert.equal(got.length, 0, 'nothing of all that reached ElevenLabs as a speech request');

    // the owner's sentence, three ways of writing the laugh: all leave as [laughs]
    for (const text of ['يا معاذ، [ضحكة] للحين ما فتحت الظرف؟', 'يا معاذ، [laguth[ للحين ما فتحت الظرف؟', SENT]) {
      got.length = 0;
      r = await say(admin, { key: KEY, text });
      assert.equal(r.status, 200, text);
      assert.equal(r.headers.get('content-type'), 'audio/mpeg');
      assert.match(r.headers.get('cache-control'), /no-store/);
      assert.equal(decodeURIComponent(r.headers.get('x-sent-text')), SENT);
      assert.equal(r.headers.get('x-audio-model'), 'eleven_v4');
      assert.equal(sha256(new Uint8Array(await r.arrayBuffer())), sha256(clip), 'the organiser hears exactly what ElevenLabs returned');
      // what left the site: the sentence and the model — nothing else in the body
      assert.deepEqual(got, [{ query: '?output_format=mp3_44100_128', body: { text: SENT, model_id: 'eleven_v4' } }]);
    }
    // whisper and calm; an unknown bracket never leaves; the other model can be asked for, a model without tags cannot
    got.length = 0;
    r = await say(admin, { key: KEY, model: 'eleven_v3', text: '[بهمس] لا تقول لأحد [موسيقى] [بهدوء] الفائز معروف' });
    assert.equal(r.status, 200);
    assert.deepEqual(got[0].body, { text: '[whispers] لا تقول لأحد [calm] الفائز معروف', model_id: 'eleven_v3' });
    await say(admin, { key: KEY, model: 'eleven_multilingual_v2', text: 'مرحبا [ضحكة]' });
    assert.equal(got[1].body.model_id, 'eleven_v4', 'a model that does not follow audio tags is not used for a try');

    // ElevenLabs says no: out of credits; its own reason is passed on, without the key
    r = await say(admin, { key: KEY, text: 'انتهى رصيدي' });
    assert.equal(r.status, 402); assert.equal(await code(r), 'eleven_quota');
    r = await say(admin, { key: KEY, text: 'صوت من مكتبة' });
    let j = await r.json();
    assert.equal(r.status, 422); assert.equal(j.error.code, 'eleven_refused');
    assert.match(j.errors[0].ar, /voice_access_denied.*cannot be used through the API on Free/);
    assert.ok(!JSON.stringify(j).includes(KEY), 'the key is cut out of what ElevenLabs said');

    // nothing was stored: the voice still has no sample
    assert.equal((await fetch(`${BASE}/pub/voices/${V}/sample`)).status, 404);
  } finally {
    await call(admin, 'DELETE', `/admin/api/voices/${V}`);
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the switch for members: «الأداء الصوتي» is off until an organiser turns it on; the catalog does not change', async () => {
  const me = async () => (await (await call(viewerA, 'GET', '/me/answers')).json()).tagsEnabled;
  const before = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.equal(await me(), false);
  assert.equal((await call(admin, 'PUT', '/admin/api/settings', { tagsEnabled: 'yes' })).status, 422);
  assert.equal((await call(viewerA, 'PUT', '/admin/api/settings', { tagsEnabled: true })).status, 403);
  let r = await call(admin, 'PUT', '/admin/api/settings', { tagsEnabled: true });
  assert.equal((await r.json()).settings.tagsEnabled, true);
  assert.equal(await me(), true);
  assert.equal((await (await call(admin, 'GET', '/admin/api/answers/overview')).json()).settings.tagsEnabled, true);
  const after = await (await api(tokAnswers, `${API}/answers/catalog`)).json();
  assert.deepEqual(Object.keys(after.settings).sort(), Object.keys(before.settings).sort(), 'the application\'s catalog carries the same settings as before');
  r = await call(admin, 'PUT', '/admin/api/settings', { tagsEnabled: false });
  assert.equal((await r.json()).settings.tagsEnabled, false);
  assert.equal(await me(), false);
});

test('voices: disabling, deleting — a sheet that picked the voice keeps its id', async () => {
  let j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'عدت' }], { voiceId: VOICE })).json();
  assert.equal(j.sheet.voiceId, VOICE);
  let r = await api(tokBoth, `${API}/voices/${VOICE}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'صوت هادئ', gender: 'm', enabled: false }) });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).voice.sample.bytes, 6000, 'changing the fields keeps the sample');
  assert.equal((await fetch(`${BASE}/pub/voices/${VOICE}/sample`)).status, 404, 'a disabled voice has no public sample');
  assert.ok(!(await (await call(viewerA, 'GET', '/me/answers')).json()).voices.some((x) => x.voiceId === VOICE));
  // the member saves again without touching the voice: it stays on the sheet
  j = await (await save(viewerA, [{ questionId: Q.one.id, text: 'عدت مرة ثانية' }], { voiceId: VOICE })).json();
  assert.equal(j.sheet.voiceId, VOICE);
  // sample off, voice off
  assert.equal((await api(tokBoth, `${API}/voices/${VOICE}/sample`, { method: 'DELETE' })).status, 204);
  assert.equal((await (await api(tokAnswers, `${API}/answers/catalog`)).json()).voices.find((x) => x.voiceId === VOICE).sample, null);
  assert.equal((await api(tokBoth, `${API}/voices/${VOICE}`, { method: 'DELETE' })).status, 204);
  assert.equal((await api(tokBoth, `${API}/voices/${VOICE}`, { method: 'DELETE' })).status, 204, 'deleting what is not there is fine');
  assert.ok(!(await (await api(tokAnswers, `${API}/answers/catalog`)).json()).voices.some((x) => x.voiceId === VOICE));
  assert.equal(JSON.parse((await sheetOf(tokAnswers, A)).text).sheets[0].voiceId, VOICE, 'the application decides the fallback');
  assert.equal((await call(admin, 'DELETE', `/admin/api/voices/${VOICE2}`)).status, 204);
  assert.equal((await overview()).totals.orphans, 0);
});

test('the microphone is allowed on /answers only; media comes from the site only', async () => {
  const policy = async (path) => { const r = await fetch(BASE + path, { redirect: 'manual' }); await r.arrayBuffer(); return { status: r.status, pp: r.headers.get('permissions-policy'), csp: r.headers.get('content-security-policy') }; };
  const answers = await policy('/answers');
  assert.equal(answers.status, 200);
  assert.equal(answers.pp, 'camera=(), microphone=(self), geolocation=()');
  for (const p of ['/', '/studio', '/privacy', '/admin', '/admin-questions']) {
    const x = await policy(p);
    assert.equal(x.status, 200, p);
    assert.equal(x.pp, 'camera=(), microphone=(), geolocation=()', p);
    assert.match(x.csp, /media-src 'self' blob:/, p);
    assert.match(x.csp, /connect-src 'self'/, p);
  }
  assert.match(answers.csp, /media-src 'self' blob:/);
  assert.match(answers.csp, /default-src 'self'/);
});

test('a revoked token stops working', async () => {
  const id = tokenIds[1];
  assert.equal((await call(admin, 'POST', `/admin/api/tokens/${id}/revoke`, {})).status, 200);
  assert.equal((await api(tokAnswers, `${API}/answers/catalog`)).status, 401);
  assert.equal((await api(tokBoth, `${API}/answers/catalog`)).status, 200);
});
