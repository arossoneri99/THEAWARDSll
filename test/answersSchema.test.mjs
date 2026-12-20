// The shared rules file of «أسئلة الحفل» (src/shared/answersSchema.js) on its own — no server needed.
// Invisible characters are written as code-point numbers on purpose, never as the characters themselves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  ANSWERS_FORMAT, ANSWERS_CATALOG_FORMAT, ANSWER_LIMITS, cleanText, countChars, hasLink, checkText, clampMaxChars, baseMime, sniffAudio,
  parseScopes, hasScope, validateSheet, validateCatalog, parseAnswersInput, orderedAnswers, isLocked, compareQuestions,
} from '../src/shared/answersSchema.js';

const C = (...n) => String.fromCodePoint(...n);

test('the file itself carries no invisible character and no import', async () => {
  const src = await readFile(new URL('../src/shared/answersSchema.js', import.meta.url), 'utf8');
  assert.ok(!/^\s*import\s/m.test(src), 'pure: no imports');
  for (const ch of src) {
    const c = ch.codePointAt(0);
    const invisible = (c < 0x20 && c !== 9 && c !== 10 && c !== 13) || (c >= 0x7f && c < 0xa0) || c === 0xad || (c >= 0x2000 && c <= 0x200f) || (c >= 0x2028 && c <= 0x202f) || (c >= 0x2060 && c <= 0x206f) || c === 0xfeff;
    assert.ok(!invisible, `U+${c.toString(16)} in the source`);
  }
});

test('cleanText: NFC, invisible characters removed, white space folded, one line', () => {
  assert.equal(cleanText('  a \n\t b  '), 'a b');
  assert.equal(cleanText(`a${C(0x200b)}b`), 'ab', 'zero-width space');
  assert.equal(cleanText(`a${C(0x202e)}b${C(0x202c)}`), 'ab', 'bidi override');
  assert.equal(cleanText(`${C(0x2066)}a${C(0x2069)}${C(0x200f)}${C(0x200e)}${C(0x61c)}`), 'a', 'isolates and marks');
  assert.equal(cleanText(`a${C(0)}${C(7)}${C(0x1b)}${C(0x7f)}${C(0x85)}b`), 'ab', 'C0, DEL and C1 controls go (the contract, section 5)');
  assert.equal(cleanText(`a${C(0xa0)}${C(0x2003)}${C(0x3000)}b`), 'a b', 'every kind of space is a space');
  assert.equal(cleanText(`a${C(0x2028)}b${C(0x2029)}c`), 'a b c', 'line and paragraph separators');
  assert.equal(cleanText(`a${C(0xfeff)}b${C(0xad)}c`), 'abc', 'BOM and soft hyphen');
  assert.equal(cleanText(`a${C(0xd800)}b`), 'ab', 'an unpaired surrogate');
  assert.equal(cleanText(`a${C(0x1f600)}b`), `a${C(0x1f600)}b`, 'an emoji stays');
  assert.equal(cleanText(`a${C(0xe0041)}b${C(0xe000)}c`), 'abc', 'tag characters and private use');
  assert.equal(cleanText(`${C(0x645)}${C(0x200c)}${C(0x646)}`).length, 3, 'ZWNJ stays');
  assert.equal(cleanText(`e${C(0x301)}`), C(0xe9), 'NFC composes');
  assert.equal(cleanText(`${C(0x627)}${C(0x653)}`), C(0x622), 'NFC composes Arabic alef + madda');
  for (const v of [null, undefined, 5, {}, []]) assert.equal(cleanText(v), '');
  const once = cleanText(`  مرحبا${C(0x200b)}   بكم \n في الحفل  `);
  assert.equal(once, 'مرحبا بكم في الحفل');
  assert.equal(cleanText(once), once, 'cleaning a cleaned text changes nothing');
});

test('countChars counts code points', () => {
  assert.equal(countChars('abc'), 3);
  assert.equal(countChars(`a${C(0x1f600)}`), 2);
  assert.equal(countChars('مرحبا'), 5);
  assert.equal(countChars(''), 0);
});

test('hasLink: links are found, ordinary dotted words are not', () => {
  for (const s of ['http://x.y', 'HTTPS://EXAMPLE', 'ftp://a', 'www.example', 'see www2.site', 'example.com', 'twitch.tv/someone', 'discord.gg/abc', 'a@b.com',
    'موقع.com', '1.2.3.4', `exa${C(0x200d)}mple.com`, `example${C(0xff0e)}com`, 'x.io!', 'go to bit.ly/abc now']) assert.equal(hasLink(s), true, s);
  for (const s of ['Mr.Beast', 'node.js', '3.5', 'v1.2.3', 'done. Net result', 'file.community', 'انتهى. شكرا', 'كلمة.كلمة', 'e.g. this', 'wwwhat', 'a.b', '10.5.2', 'مرحبا بالجميع، وبالتوفيق!']) assert.equal(hasLink(s), false, s);
});

test('checkText: limits, links, types; nothing is ever cut', () => {
  assert.deepEqual(checkText('  hello   there '), { ok: true, text: 'hello there', count: 11 });
  assert.deepEqual(checkText(''), { ok: true, text: '', count: 0 });
  assert.deepEqual(checkText(undefined), { ok: true, text: '', count: 0 });
  let r = checkText('x'.repeat(31), 30);
  assert.equal(r.ok, false); assert.equal(r.code, 'too-long'); assert.equal(r.max, 30); assert.equal(r.count, 31); assert.ok(r.en && r.ar);
  assert.equal(checkText('x'.repeat(30), 30).ok, true);
  r = checkText('x'.repeat(401), 9999);
  assert.equal(r.code, 'too-long'); assert.equal(r.max, 400, 'no limit above the hard maximum');
  assert.equal(checkText('x'.repeat(400), 9999).ok, true);
  assert.equal(checkText('see example.com').code, 'link');
  assert.equal(checkText(5).code, 'not-text');
  assert.equal(checkText({}).code, 'not-text');
  // counted after cleaning: 30 letters with invisible characters between them still fit 30
  assert.equal(checkText(Array(30).fill('x').join(C(0x200b)), 30).ok, true);
  // an emoji is one character
  assert.equal(checkText(C(0x1f600).repeat(20), 20).ok, true);
  assert.equal(checkText(C(0x1f600).repeat(21), 20).code, 'too-long');
});

test('clampMaxChars', () => {
  assert.equal(clampMaxChars(220), 220);
  assert.equal(clampMaxChars(5), 20);
  assert.equal(clampMaxChars(4000), 400);
  assert.equal(clampMaxChars('abc'), 220);
  assert.equal(clampMaxChars(99.6), 100);
  assert.equal(ANSWER_LIMITS.maxCharsHard, 400);
});

test('audio: baseMime and sniffAudio', () => {
  assert.equal(baseMime('audio/webm;codecs=opus'), 'audio/webm');
  assert.equal(baseMime(' Audio/MP4 ; x=y'), 'audio/mp4');
  assert.equal(baseMime(null), '');
  const pad = (head, at = 0) => { const b = new Uint8Array(32); b.set(head, at); return b; };
  assert.equal(sniffAudio(pad([0x1a, 0x45, 0xdf, 0xa3])), 'audio/webm');
  assert.equal(sniffAudio(pad([0x4f, 0x67, 0x67, 0x53])), 'audio/ogg');
  assert.equal(sniffAudio(pad([0x66, 0x74, 0x79, 0x70], 4)), 'audio/mp4');
  assert.equal(sniffAudio(pad([0x49, 0x44, 0x33])), 'audio/mpeg');
  assert.equal(sniffAudio(pad([0xff, 0xfb, 0x90, 0x00])), 'audio/mpeg');
  const wav = pad([0x52, 0x49, 0x46, 0x46]); wav.set([0x57, 0x41, 0x56, 0x45], 8);
  assert.equal(sniffAudio(wav), 'audio/wav');
  assert.equal(sniffAudio(pad([0x3c, 0x68, 0x74, 0x6d, 0x6c])), null, 'HTML is not audio');
  assert.equal(sniffAudio(pad([0x4d, 0x5a])), null, 'an executable is not audio');
  assert.equal(sniffAudio(new Uint8Array(4)), null);
  assert.equal(sniffAudio(null), null);
});

test('token scopes', () => {
  assert.deepEqual(parseScopes('voices:write   answers nonsense'), ['answers', 'voices:write']);
  assert.deepEqual(parseScopes(['avatars', 'avatars']), ['avatars']);
  assert.deepEqual(parseScopes(''), []);
  assert.equal(hasScope('avatars', 'answers'), false);
  assert.equal(hasScope('answers voices:write', 'voices:write'), true);
});

const SHA = 'ab'.repeat(32);
const sheet = () => ({
  schemaVersion: 1, showId: 'awards2', twitchUserId: '123456789', twitchLogin: 'viewer_07', revision: 4, updatedAt: '2026-12-21T10:00:00Z', voiceId: 'Voice0001abcdEFGH',
  answers: [
    { questionId: 'q_zz99', questionRev: 1, text: 'أتوقع مفاجأة', updatedAt: '2026-12-21T10:00:00Z' },
    { questionId: 'q_aa11', questionRev: 2, text: '', updatedAt: '2026-12-21T09:00:00Z', recording: { sha256: SHA, bytes: 5000, mime: 'audio/webm', durationMs: 1200 } },
  ],
});

test('validateSheet: canonical, sorted by questionId, stable', () => {
  const v = validateSheet(sheet(), { expectShowId: 'awards2' });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(Object.keys(v.sheet), ['schemaVersion', 'showId', 'twitchUserId', 'twitchLogin', 'revision', 'updatedAt', 'voiceId', 'answers']);
  assert.deepEqual(v.sheet.answers.map((a) => a.questionId), ['q_aa11', 'q_zz99']);
  assert.deepEqual(Object.keys(v.sheet.answers[0]), ['questionId', 'questionRev', 'text', 'updatedAt', 'recording']);
  assert.deepEqual(Object.keys(v.sheet.answers[1]), ['questionId', 'questionRev', 'text', 'updatedAt']);
  const again = validateSheet(JSON.parse(JSON.stringify(v.sheet)));
  assert.equal(JSON.stringify(again.sheet), JSON.stringify(v.sheet));
  assert.deepEqual(v.ident, { showId: 'awards2', twitchUserId: '123456789', twitchLogin: 'viewer_07', revision: 4, withdrawn: false });
});

test('validateSheet: identity problems refuse the sheet', () => {
  const bad = (patch, code) => { const v = validateSheet({ ...sheet(), ...patch }, { expectShowId: 'awards2' }); assert.equal(v.ok, false, code); assert.equal(v.sheet, null); assert.ok(v.errors.some((e) => e.code === code), `${code}: ${JSON.stringify(v.errors)}`); };
  bad({ twitchUserId: 123456789 }, 'user-id-type');
  bad({ twitchUserId: 'abc' }, 'user-id');
  bad({ revision: 0 }, 'revision');
  bad({ revision: 1.5 }, 'revision');
  bad({ schemaVersion: 2 }, 'schema-version');
  bad({ showId: 'other' }, 'show-mismatch');
  bad({ updatedAt: 'yesterday' }, 'updated-at');
  bad({ answers: 'none' }, 'answers-type');
  assert.equal(validateSheet(null).ok, false);
  assert.equal(validateSheet([]).ok, false);
  // test data only: a non-numeric id with { fixture: true }
  assert.equal(validateSheet({ ...sheet(), twitchUserId: 'sim-sim_001' }).ok, false);
  assert.equal(validateSheet({ ...sheet(), twitchUserId: 'sim-sim_001' }, { fixture: true }).ok, true);
});

test('validateSheet: one bad answer is dropped with a warning, the rest stays', () => {
  const s = sheet();
  s.answers.push({ questionId: 'q_link', questionRev: 1, text: 'visit example.com', updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'q_dirty', questionRev: 1, text: ' two  spaces ', updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'q_long', questionRev: 1, text: 'x'.repeat(401), updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'NOT-AN-ID', questionRev: 1, text: 'x', updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'q_zz99', questionRev: 1, text: 'again', updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'q_empty', questionRev: 1, text: '', updatedAt: s.updatedAt });
  s.answers.push({ questionId: 'q_badrec', questionRev: 1, text: 'kept', updatedAt: s.updatedAt, recording: { sha256: 'nope', bytes: 1, mime: 'audio/webm' } });
  s.answers.push('junk');
  s.extra = 1;
  const v = validateSheet(s);
  assert.ok(v.ok);
  assert.deepEqual(v.sheet.answers.map((a) => a.questionId), ['q_aa11', 'q_badrec', 'q_zz99']);
  assert.equal(v.sheet.answers[1].recording, undefined);
  assert.deepEqual(v.warnings.map((w) => w.code).sort(), ['answer-duplicate', 'answer-empty', 'answer-question', 'answer-text', 'answer-text', 'answer-text', 'answer-type', 'recording', 'unknown-field']);
  for (const w of v.warnings) assert.ok(w.en && w.ar);
});

test('validateSheet: the tombstone', () => {
  const v = validateSheet({ schemaVersion: 1, showId: 'awards2', twitchUserId: '123456789', twitchLogin: '', revision: 5, updatedAt: '2026-12-22T08:00:00Z', withdrawn: true, voiceId: null, answers: [] });
  assert.ok(v.ok);
  assert.deepEqual(v.warnings, []);
  assert.equal(JSON.stringify(v.sheet), '{"schemaVersion":1,"showId":"awards2","twitchUserId":"123456789","twitchLogin":"","revision":5,"updatedAt":"2026-12-22T08:00:00Z","withdrawn":true,"voiceId":null,"answers":[]}');
  assert.equal(v.ident.withdrawn, true);
  // a tombstone that still carries content loses it
  const w = validateSheet({ ...sheet(), withdrawn: true });
  assert.ok(w.ok);
  assert.deepEqual(w.sheet.answers, []);
  assert.equal(w.sheet.twitchLogin, '');
  assert.equal(w.sheet.voiceId, null);
  assert.deepEqual(w.warnings.map((x) => x.code), ['withdrawn-content']);
});

const catalog = () => ({
  format: ANSWERS_CATALOG_FORMAT, schemaVersion: 1, showId: 'awards2', updatedAt: '2026-12-21T09:00:00Z',
  questions: [
    { id: 'q_win1', kind: 'winner', stage: true, text: 'كلمتك لو فزت؟', hint: '', maxChars: 300, allowRecording: true, position: 1, status: 'open', rev: 1, updatedAt: '2026-12-21T09:00:00Z' },
    { id: 'q_zz99', kind: 'interview', stage: false, text: 'السؤال الثاني؟', hint: '', maxChars: 220, allowRecording: true, position: 2, status: 'open', rev: 3, updatedAt: '2026-12-21T09:00:00Z' },
    { id: 'q_aa11', kind: 'interview', stage: false, text: 'السؤال الأول؟', hint: 'تلميح', maxChars: 220, allowRecording: true, position: 1, status: 'closed', rev: 2, updatedAt: '2026-12-21T09:00:00Z' },
  ],
  voices: [{ voiceId: 'Voice0001abcdEFGH', name: 'صوت أول', gender: 'm', note: '', position: 1, enabled: true, sample: { sha256: SHA, bytes: 4000, mime: 'audio/mpeg' }, updatedAt: '2026-12-21T09:00:00Z' }],
  settings: { locked: false, deadline: null, recordingsEnabled: true },
});

test('validateCatalog: ordered — interview questions by position, then winner questions', () => {
  const v = validateCatalog(catalog(), { expectShowId: 'awards2' });
  assert.ok(v.ok, JSON.stringify(v.errors));
  assert.deepEqual(v.warnings, []);
  assert.deepEqual(v.catalog.questions.map((q) => q.id), ['q_aa11', 'q_zz99', 'q_win1']);
  assert.equal(JSON.stringify(validateCatalog(v.catalog).catalog), JSON.stringify(v.catalog));
  assert.equal(validateCatalog({ ...catalog(), format: 'x' }).ok, false);
  assert.equal(validateCatalog(catalog(), { expectShowId: 'other' }).ok, false);
  // a bad question or voice is dropped, a second "stage" loses the mark
  const c = catalog();
  c.questions.push({ id: 'q_win2', kind: 'winner', stage: true, text: 'ثانٍ؟', hint: '', maxChars: 220, allowRecording: true, position: 2, status: 'open', rev: 1, updatedAt: null });
  c.questions.push({ id: 'bad id', kind: 'winner', text: 'x', maxChars: 220, status: 'open', rev: 1 });
  c.voices.push({ voiceId: 'x', name: 'y' });
  const w = validateCatalog(c);
  assert.ok(w.ok);
  assert.equal(w.catalog.questions.length, 4);
  assert.equal(w.catalog.questions.filter((q) => q.stage).length, 1);
  assert.deepEqual(w.warnings.map((x) => x.code).sort(), ['question', 'stage-many', 'voice']);
  assert.ok(compareQuestions(c.questions[2], c.questions[0]) < 0, 'interview before winner');
});

test('orderedAnswers: the member\'s answers in the hosts\' order, with "the question changed" marked', () => {
  const c = validateCatalog(catalog()).catalog;
  const s = validateSheet(sheet()).sheet;
  let items = orderedAnswers(c, s);
  assert.deepEqual(items.map((i) => i.question.id), ['q_aa11', 'q_zz99']);
  assert.deepEqual(items.map((i) => i.changed), [false, true], 'q_zz99 was answered at rev 1, the question is at rev 3');
  assert.equal(items[0].answer.recording.sha256, SHA);
  assert.deepEqual(orderedAnswers(c, s, { kinds: ['winner'] }), []);
  // an answer to a question that is not in the catalog is not on the air
  const s2 = { ...s, answers: [...s.answers, { questionId: 'q_gone', questionRev: 1, text: 'x', updatedAt: s.updatedAt }] };
  assert.equal(orderedAnswers(c, s2).length, 2);
  // a withdrawn sheet has nothing
  assert.deepEqual(orderedAnswers(c, { ...s, withdrawn: true }), []);
  assert.deepEqual(orderedAnswers(null, s), []);
});

test('isLocked: the switch or a passed deadline', () => {
  assert.equal(isLocked({ locked: false, deadline: null }), false);
  assert.equal(isLocked({ locked: true, deadline: null }), true);
  assert.equal(isLocked({ locked: false, deadline: '2026-12-21T10:00:00Z' }, Date.parse('2026-12-21T09:59:59Z')), false);
  assert.equal(isLocked({ locked: false, deadline: '2026-12-21T10:00:00Z' }, Date.parse('2026-12-21T10:00:00Z')), true);
  assert.equal(isLocked(null), false);
});

test('parseAnswersInput: envelope, export file with a catalog, bare sheet', () => {
  const env = { format: ANSWERS_FORMAT, schemaVersion: 1, showId: 'awards2', exportedAt: '2026-12-21T10:05:00Z', sheets: [sheet()], next: null };
  let p = parseAnswersInput(env);
  assert.ok(p.ok);
  assert.equal(p.kind, 'envelope');
  assert.equal(p.sheets.length, 1);
  assert.equal(p.catalog, null);
  assert.equal(p.envelope.exportedAt, '2026-12-21T10:05:00Z');
  assert.ok(validateSheet(p.sheets[0], { envelope: p.envelope }).ok);
  p = parseAnswersInput({ ...env, catalog: catalog(), next: 'abc' });
  assert.ok(p.catalog && validateCatalog(p.catalog).ok);
  assert.equal(p.envelope.next, 'abc');
  p = parseAnswersInput(sheet());
  assert.equal(p.kind, 'sheet');
  assert.equal(parseAnswersInput({ ...env, format: 'awards-avatars' }).ok, false);
  assert.equal(parseAnswersInput({ ...env, schemaVersion: 9 }).ok, false);
  assert.equal(parseAnswersInput({ ...env, sheets: {} }).ok, false);
  assert.equal(parseAnswersInput('x').ok, false);
  assert.equal(parseAnswersInput({ hello: 1 }).ok, false);
  // a sheet of another show inside an envelope is refused by validateSheet
  assert.equal(validateSheet({ ...sheet(), showId: 'other' }, { envelope: p.envelope.showId ? p.envelope : { showId: 'awards2' } }).ok, false);
});
