// «أسئلة الحفل» — the questions the hosts write and order, the voices, the members' answer sheets and their
// own-voice recordings (VOICE_CONTRACT.md).
//
//   /me/answers                         the member: questions, voices, own sheet (GET), whole-sheet save (PUT)
//   /me/answers/{qid}/recording         the member's own-voice recording for one question (PUT raw bytes, GET, DELETE)
//   /pub/voices/{voiceId}/sample        the sample of an enabled voice (public)
//   /api/v1/shows/{s}/answers/catalog   show application, scope `answers`: ordered questions, voices, settings
//   /api/v1/shows/{s}/answers[/{uid}]   show application, scope `answers`: the sheets (tombstones included)
//   /api/v1/shows/{s}/recordings/{uid}/{qid}   show application, scope `answers`: the bytes
//   /api/v1/shows/{s}/voices/{id}[/sample]     show application, scope `voices:write`: the ONE write exception
//   /admin/api/questions… voices… answers… settings   the organisers' page
//
// Saving is publishing: there is no draft and no approval queue. What keeps it safe is the text rules
// (src/shared/answersSchema.js, the same file the application runs), the length limit, «إخفاء» by an organiser, the
// lock — and, in the application, the operator seeing the text before anything plays. A recording is only stored
// here; whether it is ever played is decided in the application after a host listened to it.
//
// A sheet is stored twice in its row: `answers_json` is everything the member wrote (hidden answers included, so the
// member still sees them), `record_json` is the final text served to the application, byte for byte, by the API and
// by the export file. Recording bytes live in Workers KV (binding MEDIA) under content-addressed keys; D1 holds the
// reference.

import {
  SECURITY_HEADERS, sha256, sha256Bytes, nowSecMs, iso, json, apiError, fail, origin, readJson, readBytes, sameOrigin, getSession,
  apiAuth, etagMatches, parsePaging, nextCursor,
} from './lib.js';
import { TWITCH_USER_ID_RE } from '../shared/avatarSchema.js';
import {
  ANSWERS_FORMAT, ANSWERS_CATALOG_FORMAT, ANSWERS_SCHEMA_VERSION, ANSWER_LIMITS, QUESTION_KINDS, QUESTION_STATUSES, LIVE_STATUSES,
  QUESTION_ID_RE, VOICE_ID_RE, VOICE_GENDERS, RECORDING_MIMES, SAMPLE_MIMES,
  checkText, cleanText, clampMaxChars, baseMime, sniffAudio, validateSheet, isLocked, canonicalTime, parseScopes,
} from '../shared/answersSchema.js';
import { AUDIO_TAG_MODELS, toEleven, stripTags } from '../shared/audioTags.js';

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const parse = (text, fallback) => { if (!text) return fallback; try { return JSON.parse(text); } catch { return fallback; } };
const intVar = (v, d) => (/^\d{1,12}$/.test(String(v ?? '')) ? Number(v) : d);
/** Limits an operator may lower with a variable (local trials); the defaults are the contract's numbers. */
const cfg = (env) => ({
  uploadsPerDay: intVar(env.REC_USER_PUTS_PER_DAY, 12),
  uploadsPerDayAll: intVar(env.REC_PUTS_PER_DAY, 800),
  recordingsTotalBytes: intVar(env.REC_TOTAL_MAX_BYTES, ANSWER_LIMITS.recordingsTotalBytes),
});
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);
const secondsToUtcMidnight = (ms) => Math.max(60, 86400 - Math.floor((ms % 86400e3) / 1000));
const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return ''; } };
const byQuestionId = (a, b) => (a.questionId < b.questionId ? -1 : a.questionId > b.questionId ? 1 : 0);
const newQuestionId = () => `q_${[...crypto.getRandomValues(new Uint8Array(10))].map((b) => (b % 36).toString(36)).join('')}`;

// ------------------------------------------------------------------------------------------------- messages
const MSG = {
  consent_required: ['Tick the consent box first, then save.', 'وافق على الإقرار أولاً ثم احفظ.'],
  locked: ['The hosts have closed the answers: nothing can be changed any more.', 'أغلق المنظمون باب الإجابات، ولم يعد التعديل ممكناً.'],
  invalid_answers: ['Some answers break the text rules.', 'بعض الإجابات تخالف قواعد النص.'],
  bad_answers: ['"answers" must be a list of { questionId, text }, one per question.', 'صيغة الإجابات غير صحيحة.'],
  unknown_voice: ['This voice is not on the list.', 'هذا الصوت غير موجود في القائمة.'],
  question_closed: ['This question is not open any more; its answer was left as it is.', 'هذا السؤال لم يعد مفتوحاً، وبقيت إجابته كما هي.'],
  conflict: ['Your sheet changed in another window while saving. Try again.', 'تغيّرت ورقتك من نافذة أخرى أثناء الحفظ. حاول مرة أخرى.'],
  no_question: ['This question is not open for answers.', 'هذا السؤال غير مفتوح للإجابة.'],
  recordings_off: ['Voice recording is not available for this question.', 'التسجيل الصوتي غير متاح لهذا السؤال.'],
  content_type: ['The recording must be audio/webm, audio/ogg or audio/mp4.', 'نوع التسجيل غير مدعوم (المقبول: webm أو ogg أو mp4).'],
  bad_audio: ['The file is not the audio type it says it is.', 'الملف ليس تسجيلاً صوتياً من النوع المذكور.'],
  too_short: ['The recording is too short.', 'التسجيل قصير جداً.'],
  too_long: ['The recording is longer than 30 seconds.', 'التسجيل أطول من 30 ثانية.'],
  too_large: ['The recording is larger than 400 KB.', 'حجم التسجيل أكبر من 400 كيلوبايت.'],
  upload_limit: ['You have reached today\'s number of recordings. Save your answer as text, or record again tomorrow.', 'وصلت إلى حد التسجيلات لهذا اليوم. احفظ إجابتك نصاً أو جرّب التسجيل غداً.'],
  storage_busy: ['Recordings cannot be stored right now. Save your answer as text, or try recording tomorrow.', 'تعذّر حفظ التسجيلات حالياً. احفظ إجابتك نصاً أو جرّب التسجيل غداً.'],
  storage_full: ['The space for recordings is full. Save your answer as text.', 'امتلأت مساحة التسجيلات. احفظ إجابتك نصاً.'],
  invalid_question: ['The question does not pass the rules.', 'السؤال لا يطابق القواعد.'],
  too_many_questions: ['There are already 40 questions. Archive one first.', 'يوجد 40 سؤالاً بالفعل. أرشف سؤالاً أولاً.'],
  order_mismatch: ['The list of questions changed meanwhile. Reload and order again.', 'تغيّرت قائمة الأسئلة في هذه الأثناء. حدّث الصفحة ثم رتّب من جديد.'],
  invalid_voice: ['The voice does not pass the rules (a name of 1–40 characters, gender m / f / n).', 'بيانات الصوت لا تطابق القواعد (اسم من 1 إلى 40 حرفاً).'],
  too_many_voices: ['There are already 24 voices. Remove one first.', 'يوجد 24 صوتاً بالفعل. احذف صوتاً أولاً.'],
  sample_type: ['The sample must be MP3, M4A, OGG, WebM or WAV audio.', 'نوع العيّنة غير مدعوم (المقبول: MP3 أو M4A أو OGG أو WebM أو WAV).'],
  sample_large: ['The sample is larger than 1 MB.', 'حجم العيّنة أكبر من 1 ميغابايت.'],
  eleven_no_key: ['Paste your ElevenLabs API key first.', 'الصق مفتاح ElevenLabs أولاً.'],
  eleven_key: ['ElevenLabs refused the key (wrong key, or a key that may not read voices).', 'رفض ElevenLabs المفتاح: المفتاح خاطئ أو ليست له صلاحية قراءة الأصوات.'],
  eleven_voice: ['ElevenLabs shows no voice with this id to this key. Add the voice to "My Voices" in ElevenLabs, or upload a sample file.', 'لا يرى هذا المفتاح صوتاً بهذا المعرّف في ElevenLabs. أضف الصوت إلى «My Voices» في حسابك هناك، أو ارفع ملف عيّنة.'],
  eleven_no_preview: ['ElevenLabs has no preview clip for this voice. Upload a sample file instead.', 'لا توجد معاينة لهذا الصوت في ElevenLabs. ارفع ملف عيّنة بدلاً منها.'],
  eleven_busy: ['ElevenLabs asks to slow down. Try again in a minute.', 'ElevenLabs يطلب التمهّل. حاول بعد دقيقة.'],
  eleven_down: ['ElevenLabs did not answer. Try again.', 'ElevenLabs لا يستجيب الآن. حاول مرة أخرى.'],
  eleven_quota: ['Your ElevenLabs credits are used up.', 'انتهى رصيدك في ElevenLabs.'],
  try_empty: ['Write a sentence first.', 'اكتب جملة أولاً.'],
  eleven_bad_audio: ['The preview ElevenLabs returned is not audio this site accepts. Upload a sample file instead.', 'المعاينة التي أرسلها ElevenLabs ليست صوتاً يقبله الموقع. ارفع ملف عيّنة بدلاً منها.'],
  invalid_settings: ['The settings are not valid.', 'الإعدادات غير صحيحة.'],
};
/** An error with a message in both languages (`errors[0]` is what the pages show). */
function problem(status, code, headers = {}, extra = {}) {
  const [en, ar] = MSG[code] || [code, code];
  return json(status, { error: { code, message: en }, errors: [{ code, en, ar }], ...extra }, headers);
}
const lockedProblem = () => problem(423, 'locked');
const notFound = (message = 'No such route.') => apiError(404, 'not_found', message);

// ------------------------------------------------------------------------------------------------- settings
async function loadSettings(env, showId) {
  const rows = (await env.DB.prepare("SELECT key, value FROM settings WHERE show_id = ? AND key IN ('locked', 'deadline', 'recordings', 'touched', 'tags')").bind(showId).all()).results;
  const m = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const num = (v) => (/^\d{1,15}$/.test(String(v ?? '')) ? Number(v) : null);
  const deadlineMs = num(m.deadline);
  return { locked: m.locked === '1', deadline: deadlineMs ? iso(deadlineMs) : null, recordingsEnabled: m.recordings !== '0' && !!env.MEDIA, touchedMs: num(m.touched), tagsEnabled: m.tags === '1' };
}
const setSetting = (env, showId, key, value, now) => env.DB.prepare(`INSERT INTO settings (show_id, key, value, updated_ms) VALUES (?1, ?2, ?3, ?4)
                                                                    ON CONFLICT (show_id, key) DO UPDATE SET value = ?3, updated_ms = ?4`).bind(showId, key, value, now);
/** The catalog's change mark: every change of a question, a voice or a setting moves it. */
const touch = (env, showId, now) => setSetting(env, showId, 'touched', String(now), now);
const publicSettings = (s) => ({ locked: s.locked, deadline: s.deadline, recordingsEnabled: s.recordingsEnabled });

// ------------------------------------------------------------------------------------------------- catalog
const QUESTION_ORDER = "ORDER BY CASE kind WHEN 'interview' THEN 0 ELSE 1 END, position, id";
const loadQuestions = async (env, showId) => (await env.DB.prepare(`SELECT * FROM questions WHERE show_id = ? ${QUESTION_ORDER}`).bind(showId).all()).results;
const loadVoices = async (env, showId) => (await env.DB.prepare('SELECT * FROM voices WHERE show_id = ? ORDER BY position, voice_id').bind(showId).all()).results;
const questionOut = (r) => ({
  id: r.id, kind: r.kind, stage: r.kind === 'winner' && !!r.stage, text: r.text_ar, hint: r.hint_ar || '', maxChars: r.max_chars,
  allowRecording: !!r.allow_recording, position: r.position, status: r.status, rev: r.rev, updatedAt: iso(r.updated_ms),
});
const voiceOut = (r) => ({
  voiceId: r.voice_id, name: r.name_ar, gender: r.gender || null, note: r.note_ar || '', position: r.position, enabled: !!r.enabled,
  sample: r.sample_sha256 ? { sha256: r.sample_sha256, bytes: r.sample_bytes, mime: r.sample_mime } : null, updatedAt: iso(r.updated_ms),
});
/** The questions members and the application see: open and closed ones, numbered 1…n inside each kind. */
function liveQuestions(rows) {
  const n = { interview: 0, winner: 0 };
  return rows.filter((r) => LIVE_STATUSES.includes(r.status)).map((r) => ({ ...questionOut(r), position: ++n[r.kind] }));
}
async function buildCatalog(env, showId) {
  const [questions, voices, settings] = await Promise.all([loadQuestions(env, showId), loadVoices(env, showId), loadSettings(env, showId)]);
  return {
    format: ANSWERS_CATALOG_FORMAT, schemaVersion: ANSWERS_SCHEMA_VERSION, showId, updatedAt: settings.touchedMs ? iso(settings.touchedMs) : null,
    questions: liveQuestions(questions), voices: voices.map(voiceOut), settings: publicSettings(settings),
  };
}

// ------------------------------------------------------------------------------------------------- sheets
const sheetRow = (env, showId, uid) => env.DB.prepare('SELECT * FROM answer_sheets WHERE show_id = ? AND twitch_user_id = ?').bind(showId, uid).first();
/** One stored answer, keys in the fixed order. */
const answerOf = (a) => ({ questionId: a.questionId, questionRev: a.questionRev, text: a.text || '', updatedAt: a.updatedAt, ...(a.recording ? { recording: a.recording } : {}) });
const storedAnswers = (row) => (row && row.state === 'active' ? parse(row.answers_json, []).map(answerOf) : []);
const storedHidden = (row) => (row && row.state === 'active' ? parse(row.hidden_json, []) : []);
const nextUpdatedMs = (cur) => Math.max(nowSecMs(), cur?.updated_ms || 0);

/** What the member's own page gets: every answer, the hidden ones marked. */
function memberSheet(row) {
  if (!row || row.state !== 'active') return null;
  const hidden = storedHidden(row);
  return {
    revision: row.revision, updatedAt: iso(row.updated_ms), consentAt: row.consent_ms ? iso(row.consent_ms) : null, voiceId: row.voice_id || null,
    answers: storedAnswers(row).map((a) => (hidden.includes(a.questionId) ? { ...a, hidden: true } : a)),
  };
}

/** The sheet as the application reads it (no hidden answers), proven by the shared validator, as final JSON text. */
function recordText({ showId, uid, login, revision, updatedMs, voiceId, answers, hidden }) {
  const v = validateSheet({
    schemaVersion: ANSWERS_SCHEMA_VERSION, showId, twitchUserId: uid, twitchLogin: login, revision, updatedAt: iso(updatedMs),
    voiceId: voiceId || null, answers: answers.filter((a) => !hidden.includes(a.questionId)),
  }, { expectShowId: showId });
  if (!v.ok || v.warnings.length) throw fail(422, 'invalid_sheet', 'The answer sheet does not validate.');
  return JSON.stringify(v.sheet);
}
function tombstoneText({ showId, uid, revision, updatedMs }) {
  const v = validateSheet({ schemaVersion: ANSWERS_SCHEMA_VERSION, showId, twitchUserId: uid, twitchLogin: '', revision, updatedAt: iso(updatedMs), withdrawn: true, voiceId: null, answers: [] });
  if (!v.ok) throw fail(500, 'internal', 'The tombstone does not validate.');
  return JSON.stringify(v.sheet);
}
const etagOf = async (text) => `"${(await sha256(text)).slice(0, 32)}"`;

const UPSERT_SHEET = `INSERT INTO answer_sheets (show_id, twitch_user_id, twitch_login, revision, updated_ms, state, consent_ms, voice_id, answers_json, hidden_json, record_json, etag, up_day, up_count)
                      VALUES (?1, ?2, ?3, ?4, ?5, 'active', ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                      ON CONFLICT (show_id, twitch_user_id) DO UPDATE SET
                        twitch_login = ?3, revision = ?4, updated_ms = ?5, state = 'active', consent_ms = ?6, voice_id = ?7, answers_json = ?8,
                        hidden_json = ?9, record_json = ?10, etag = ?11, up_day = ?12, up_count = ?13
                      WHERE answer_sheets.revision = ?14`;
/**
 * The statement that stores the next revision of a sheet — it only takes effect when nobody changed the row since
 * `cur` was read (`meta.changes` says which). `next`: `{ login, answers, hidden, voiceId, consentMs, updatedMs, upDay?, upCount? }`.
 */
async function sheetStatement(env, showId, uid, cur, next) {
  const revision = (cur?.revision || 0) + 1;
  const answers = next.answers.map(answerOf).sort(byQuestionId);
  const text = recordText({ showId, uid, login: next.login, revision, updatedMs: next.updatedMs, voiceId: next.voiceId, answers, hidden: next.hidden });
  if (text.length > ANSWER_LIMITS.sheetChars) throw fail(422, 'too_large', 'The answer sheet is larger than 64 KB.');
  const stmt = env.DB.prepare(UPSERT_SHEET).bind(
    showId, uid, next.login, revision, next.updatedMs, next.consentMs, next.voiceId || null, JSON.stringify(answers),
    next.hidden.length ? JSON.stringify(next.hidden) : null, text, await etagOf(text), next.upDay ?? cur?.up_day ?? null, next.upCount ?? cur?.up_count ?? 0, cur?.revision ?? -1,
  );
  return { stmt, revision };
}

// ------------------------------------------------------------------------------------------------- media store
const AUDIO_HEADERS = {
  ...SECURITY_HEADERS,
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Accept-Ranges': 'bytes',
};
/** Stored audio, with the headers set here (the `_headers` file does not apply to Worker responses). One byte range is honoured. */
function audioResponse(req, bytes, mime, { etag = null, cache = 'private, no-store', vary = null } = {}) {
  const type = RECORDING_MIMES.includes(mime) || SAMPLE_MIMES.includes(mime) ? mime : 'application/octet-stream';
  const headers = { 'Content-Type': type, 'Cache-Control': cache, ...AUDIO_HEADERS };
  if (etag) headers.ETag = etag;
  if (vary) headers.Vary = vary;
  const total = bytes.byteLength;
  const head = req.method === 'HEAD';
  const range = /^bytes=(\d*)-(\d*)$/.exec((req.headers.get('Range') || '').trim());
  if (range && (range[1] || range[2])) {
    let start, end;
    if (range[1] === '') { start = Math.max(0, total - Number(range[2])); end = total - 1; }
    else { start = Number(range[1]); end = range[2] === '' ? total - 1 : Math.min(Number(range[2]), total - 1); }
    if (!(start <= end) || start >= total) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${total}` } });
    return new Response(head ? null : bytes.slice(start, end + 1), { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(head ? null : bytes, { status: 200, headers: { ...headers, 'Content-Length': String(total) } });
}
const audio304 = (etag, cache, vary = null) => new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cache, ...(vary ? { Vary: vary } : {}), ...AUDIO_HEADERS } });

/** Delete stored bytes. A key that could not be deleted is written down (`orphan:<key>`) and tried again from the organisers' page. */
async function removeKeys(env, items) {
  if (!items.length) return;
  const done = await Promise.allSettled(items.map((it) => (env.MEDIA ? env.MEDIA.delete(it.key) : Promise.reject(new Error('no media store')))));
  const left = items.filter((_, i) => done[i].status === 'rejected');
  if (!left.length) return;
  try { await env.DB.batch(left.map((it) => setSetting(env, it.showId, `orphan:${it.key}`, '', Date.now()))); } catch (e) { console.error('orphan note failed', e); }
}
async function purgeOrphans(env, showId) {
  const rows = (await env.DB.prepare("SELECT key FROM settings WHERE show_id = ? AND key LIKE 'orphan:%' LIMIT 200").bind(showId).all()).results;
  let removed = 0;
  for (const r of rows) {
    try {
      if (!env.MEDIA) break;
      await env.MEDIA.delete(r.key.slice(7));
      await env.DB.prepare('DELETE FROM settings WHERE show_id = ? AND key = ?').bind(showId, r.key).run();
      removed += 1;
    } catch (e) { console.error('orphan purge failed', e); break; }
  }
  return { removed, left: rows.length - removed };
}
/** One more write went to the media store today (KV's free plan has a daily number of them). */
const countPut = (env, showId, day, now) => env.DB.batch([
  env.DB.prepare(`INSERT INTO settings (show_id, key, value, updated_ms) VALUES (?1, ?2, '1', ?3)
                  ON CONFLICT (show_id, key) DO UPDATE SET value = CAST(CAST(value AS INTEGER) + 1 AS TEXT), updated_ms = ?3`).bind(showId, `puts:${day}`, now),
  env.DB.prepare("DELETE FROM settings WHERE show_id = ? AND key LIKE 'puts:%' AND key <> ?").bind(showId, `puts:${day}`),
]);
const putsToday = async (env, showId, day) => Number((await env.DB.prepare('SELECT value FROM settings WHERE show_id = ? AND key = ?').bind(showId, `puts:${day}`).first())?.value || 0);

// ------------------------------------------------------------------------------------------------- the member
export async function meAnswers(req, env, url, ctx) {
  const p = url.pathname.replace(/\/+$/, '');
  if (p === '/me/answers') {
    if (req.method === 'GET') return meSheetGet(req, env);
    if (req.method === 'PUT') return meSheetPut(req, env, url);
    return apiError(405, 'method', 'GET or PUT.', { Allow: 'GET, PUT' });
  }
  const m = /^\/me\/answers\/([^/]+)\/recording$/.exec(p);
  if (!m || !QUESTION_ID_RE.test(m[1])) return notFound();
  if (req.method === 'GET' || req.method === 'HEAD') return meRecordingGet(req, env, m[1]);
  if (req.method === 'PUT') return meRecordingPut(req, env, url, m[1]);
  if (req.method === 'DELETE') return meRecordingDelete(req, env, url, m[1]);
  return apiError(405, 'method', 'GET, PUT or DELETE.', { Allow: 'GET, PUT, DELETE' });
}

async function meSheetGet(req, env) {
  const showId = env.SHOW_ID;
  const user = await getSession(req, env);
  const [questions, voices, settings, row] = await Promise.all([
    loadQuestions(env, showId), loadVoices(env, showId), loadSettings(env, showId), user ? sheetRow(env, showId, user.id) : null,
  ]);
  const c = cfg(env);
  return json(200, {
    user, show: { showId },
    locked: isLocked(settings), deadline: settings.deadline, recordingsEnabled: settings.recordingsEnabled,
    tagsEnabled: settings.tagsEnabled,   // «الأداء الصوتي»: the button beside the answer fields (the page only; the catalog does not carry it)
    limits: {
      maxCharsHard: ANSWER_LIMITS.maxCharsHard, recordingMaxBytes: ANSWER_LIMITS.recordingMaxBytes, recordingMinBytes: ANSWER_LIMITS.recordingMinBytes,
      recordingMaxMs: ANSWER_LIMITS.recordingMaxMs, recordingMimes: RECORDING_MIMES, uploadsPerDay: c.uploadsPerDay, recordingsTotalBytes: c.recordingsTotalBytes,
    },
    questions: liveQuestions(questions),
    voices: voices.filter((v) => v.enabled).map((v) => ({
      voiceId: v.voice_id, name: v.name_ar, gender: v.gender || null, note: v.note_ar || '',
      sampleUrl: v.sample_sha256 ? `/pub/voices/${v.voice_id}/sample?v=${v.sample_sha256.slice(0, 12)}` : null,
    })),
    sheet: memberSheet(row),
  });
}

/** Whole-sheet save: `{ consent, voiceId, answers: [{ questionId, text, questionRev? }] }`. An open question that is
 *  not in the list, or has an empty text, loses its text (its recording, if any, stays). Closed questions keep
 *  their answers whatever the body says. */
async function meSheetPut(req, env, url) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const body = await readJson(req, 96 * 1024);
  if (!isObj(body)) return problem(422, 'bad_answers');
  const list = body.answers === undefined || body.answers === null ? [] : body.answers;
  if (!Array.isArray(list) || list.length > ANSWER_LIMITS.answers) return problem(422, 'bad_answers');
  const wanted = new Map();
  for (const a of list) {
    if (!isObj(a) || typeof a.questionId !== 'string' || wanted.has(a.questionId)) return problem(422, 'bad_answers');
    wanted.set(a.questionId, a);
  }
  const showId = env.SHOW_ID;
  const [settings, questions, voices] = await Promise.all([loadSettings(env, showId), loadQuestions(env, showId), loadVoices(env, showId)]);
  if (isLocked(settings)) return lockedProblem();
  const byId = new Map(questions.map((q) => [q.id, q]));
  const enabledVoices = new Set(voices.filter((v) => v.enabled).map((v) => v.voice_id));

  for (let attempt = 0; attempt < 3; attempt++) {
    const cur = await sheetRow(env, showId, user.id);
    const active = !!cur && cur.state === 'active';
    const consentMs = active && cur.consent_ms ? cur.consent_ms : (body.consent === true ? Date.now() : null);
    if (!consentMs) return problem(422, 'consent_required');
    const updatedMs = nextUpdatedMs(cur);
    const answers = new Map(storedAnswers(cur).map((a) => [a.questionId, a]));
    const errors = [], warnings = [];
    for (const q of questions) {
      if (q.status !== 'open') continue;
      const entry = wanted.get(q.id);
      const c = checkText(entry ? entry.text : '', q.max_chars);
      if (!c.ok) { errors.push({ questionId: q.id, code: c.code, en: c.en, ar: c.ar }); continue; }
      const old = answers.get(q.id);
      if (c.text === (old?.text || '')) {
        // the same words: only "I have seen the new wording" can change (the page sends the rev it showed)
        if (old && entry && entry.questionRev === q.rev && old.questionRev < q.rev) answers.set(q.id, { ...old, questionRev: q.rev });
        continue;
      }
      if (!c.text && !old?.recording) { answers.delete(q.id); continue; }
      answers.set(q.id, answerOf({ questionId: q.id, questionRev: q.rev, text: c.text, updatedAt: iso(updatedMs), recording: old?.recording }));
    }
    for (const [qid, entry] of wanted) {
      const q = byId.get(qid);
      if (q && q.status === 'open') continue;
      if (cleanText(entry.text ?? '') !== (answers.get(qid)?.text || '')) warnings.push({ questionId: qid.slice(0, 40), code: 'question_closed', en: MSG.question_closed[0], ar: MSG.question_closed[1] });
    }
    let voiceId = null;
    if (body.voiceId !== undefined && body.voiceId !== null && body.voiceId !== '') {
      // a voice that was taken off the list stays on the sheet of a member who had it (the application falls back)
      if (typeof body.voiceId === 'string' && (enabledVoices.has(body.voiceId) || (active && body.voiceId === cur.voice_id))) voiceId = body.voiceId;
      else return problem(422, 'unknown_voice');
    }
    if (errors.length) return json(422, { error: { code: 'invalid_answers', message: MSG.invalid_answers[0] }, errors });

    const nextAnswers = [...answers.values()].sort(byQuestionId);
    const same = active && !!cur.consent_ms && (cur.voice_id || null) === voiceId && cur.twitch_login === user.login
      && JSON.stringify(nextAnswers) === JSON.stringify(storedAnswers(cur).sort(byQuestionId));
    if (same) return json(200, { changed: false, sheet: memberSheet(cur), warnings });
    const { stmt } = await sheetStatement(env, showId, user.id, cur, { login: user.login, answers: nextAnswers, hidden: storedHidden(cur), voiceId, consentMs, updatedMs });
    const res = await stmt.run();
    if (!res.meta.changes) continue;   // saved from another window in between: read again, take the next revision
    return json(200, { changed: true, sheet: memberSheet(await sheetRow(env, showId, user.id)), warnings });
  }
  return problem(409, 'conflict');
}

const recordingRow = (env, showId, uid, qid) => env.DB.prepare('SELECT * FROM recordings WHERE show_id = ? AND twitch_user_id = ? AND question_id = ?').bind(showId, uid, qid).first();

async function meRecordingGet(req, env, qid) {
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const row = await recordingRow(env, env.SHOW_ID, user.id, qid);
  if (!row || !env.MEDIA) return notFound('No recording for this question.');
  const etag = `"${row.sha256}"`;
  if (etagMatches(req, etag)) return audio304(etag, 'private, no-cache', 'Cookie');
  const bytes = await env.MEDIA.get(row.kv_key, 'arrayBuffer');
  if (!bytes) return notFound('No recording for this question.');
  return audioResponse(req, bytes, row.mime, { etag, cache: 'private, no-cache', vary: 'Cookie' });
}

/** The raw audio body of one own-voice recording. Checked in this order: who, lock, question, consent, type, claimed
 *  length, daily numbers, size (while reading), first bytes, room — and only then stored. */
async function meRecordingPut(req, env, url, qid) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const showId = env.SHOW_ID;
  const c = cfg(env);
  const [settings, q, cur0] = await Promise.all([
    loadSettings(env, showId),
    env.DB.prepare('SELECT * FROM questions WHERE show_id = ? AND id = ?').bind(showId, qid).first(),
    sheetRow(env, showId, user.id),
  ]);
  if (isLocked(settings)) return lockedProblem();
  if (!q || q.status !== 'open') return problem(404, 'no_question');
  if (!env.MEDIA) return problem(503, 'storage_busy');
  if (!settings.recordingsEnabled || !q.allow_recording) return problem(403, 'recordings_off');
  if (!cur0 || cur0.state !== 'active' || !cur0.consent_ms) return problem(409, 'consent_required');
  const mime = baseMime(req.headers.get('Content-Type'));
  if (!RECORDING_MIMES.includes(mime)) return problem(415, 'content_type');
  let durationMs = null;
  const claimed = req.headers.get('X-Duration-Ms');
  if (claimed !== null) {
    if (!/^\d{1,7}$/.test(claimed.trim())) return apiError(400, 'bad_request', 'X-Duration-Ms must be a whole number of milliseconds.');
    durationMs = Number(claimed);
    if (durationMs > ANSWER_LIMITS.recordingMaxMs + ANSWER_LIMITS.recordingSlackMs) return problem(422, 'too_long');
  }
  const now = Date.now();
  const day = utcDay(now);
  const retry = { 'Retry-After': String(secondsToUtcMidnight(now)) };
  const used = cur0.up_day === day ? cur0.up_count : 0;
  if (used >= c.uploadsPerDay) return problem(429, 'upload_limit', retry);
  if (await putsToday(env, showId, day) >= c.uploadsPerDayAll) return problem(503, 'storage_busy', retry);

  let bytes;
  try { bytes = await readBytes(req, ANSWER_LIMITS.recordingMaxBytes); } catch (e) { if (e.status === 413) return problem(413, 'too_large'); throw e; }
  if (bytes.byteLength < ANSWER_LIMITS.recordingMinBytes) return problem(422, 'too_short');
  if (sniffAudio(bytes) !== mime) return problem(422, 'bad_audio');
  const [old, sum] = await Promise.all([
    recordingRow(env, showId, user.id, qid),
    env.DB.prepare('SELECT COALESCE(SUM(bytes), 0) AS total FROM recordings WHERE show_id = ?').bind(showId).first(),
  ]);
  if (sum.total - (old?.bytes || 0) + bytes.byteLength > c.recordingsTotalBytes) return problem(507, 'storage_full');
  const sha = await sha256Bytes(bytes);
  if (old && old.sha256 === sha) return json(200, { changed: false, sheet: memberSheet(cur0) });

  const key = `rec/${showId}/${user.id}/${qid}/${sha}`;
  try { await env.MEDIA.put(key, bytes); } catch (e) { console.error('media put failed', e); return problem(503, 'storage_busy', retry); }
  try { await countPut(env, showId, day, now); } catch (e) { console.error('put counter failed', e); }

  const recording = { sha256: sha, bytes: bytes.byteLength, mime, durationMs };
  for (let attempt = 0; attempt < 4; attempt++) {
    const cur = attempt ? await sheetRow(env, showId, user.id) : cur0;
    if (!cur || cur.state !== 'active' || !cur.consent_ms) break;   // the member deleted their data meanwhile
    const updatedMs = nextUpdatedMs(cur);
    const answers = storedAnswers(cur).filter((a) => a.questionId !== qid);
    const before = storedAnswers(cur).find((a) => a.questionId === qid);
    answers.push(answerOf({ questionId: qid, questionRev: q.rev, text: before?.text || '', updatedAt: iso(updatedMs), recording }));
    const { stmt, revision } = await sheetStatement(env, showId, user.id, cur, {
      login: user.login, answers, hidden: storedHidden(cur), voiceId: cur.voice_id, consentMs: cur.consent_ms, updatedMs,
      upDay: day, upCount: (cur.up_day === day ? cur.up_count : 0) + 1,
    });
    // the reference follows the sheet: it is only written when the sheet took this revision (one transaction)
    const res = await env.DB.batch([stmt, env.DB.prepare(`INSERT INTO recordings (show_id, twitch_user_id, question_id, sha256, bytes, mime, duration_ms, kv_key, created_ms)
                                                         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9
                                                         WHERE EXISTS (SELECT 1 FROM answer_sheets WHERE show_id = ?1 AND twitch_user_id = ?2 AND revision = ?10 AND state = 'active')
                                                         ON CONFLICT (show_id, twitch_user_id, question_id) DO UPDATE SET
                                                           sha256 = ?4, bytes = ?5, mime = ?6, duration_ms = ?7, kv_key = ?8, created_ms = ?9`)
      .bind(showId, user.id, qid, sha, bytes.byteLength, mime, durationMs, key, now, revision)]);
    if (!res[0].meta.changes) continue;
    if (old && old.kv_key !== key) await removeKeys(env, [{ showId, key: old.kv_key }]);
    return json(200, { changed: true, sheet: memberSheet(await sheetRow(env, showId, user.id)) });
  }
  await removeKeys(env, [{ showId, key }]);
  return problem(409, 'conflict');
}

async function meRecordingDelete(req, env, url, qid) {
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const user = await getSession(req, env);
  if (!user) return apiError(401, 'signin', 'Sign in with Twitch first.');
  const showId = env.SHOW_ID;
  if (isLocked(await loadSettings(env, showId))) return lockedProblem();
  for (let attempt = 0; attempt < 3; attempt++) {
    const [cur, old] = await Promise.all([sheetRow(env, showId, user.id), recordingRow(env, showId, user.id, qid)]);
    const before = storedAnswers(cur).find((a) => a.questionId === qid);
    if (!cur || cur.state !== 'active' || !before?.recording) return json(200, { changed: false, sheet: memberSheet(cur) });
    const updatedMs = nextUpdatedMs(cur);
    const answers = storedAnswers(cur).filter((a) => a.questionId !== qid);
    if (before.text) answers.push(answerOf({ questionId: qid, questionRev: before.questionRev, text: before.text, updatedAt: iso(updatedMs) }));
    const { stmt, revision } = await sheetStatement(env, showId, user.id, cur, { login: user.login, answers, hidden: storedHidden(cur), voiceId: cur.voice_id, consentMs: cur.consent_ms, updatedMs });
    const res = await env.DB.batch([stmt, env.DB.prepare(`DELETE FROM recordings WHERE show_id = ?1 AND twitch_user_id = ?2 AND question_id = ?3
                                                         AND EXISTS (SELECT 1 FROM answer_sheets WHERE show_id = ?1 AND twitch_user_id = ?2 AND revision = ?4)`).bind(showId, user.id, qid, revision)]);
    if (!res[0].meta.changes) continue;
    if (old) await removeKeys(env, [{ showId, key: old.kv_key }]);
    return json(200, { changed: true, sheet: memberSheet(await sheetRow(env, showId, user.id)) });
  }
  return problem(409, 'conflict');
}

/** For "delete my data" (index.js): the statements that turn every sheet of this member into a tombstone and drop the
 *  recording references, and `removeMedia()` to delete the bytes once the batch is through. */
export async function withdrawAnswers(env, uid) {
  const [sheets, recs] = await Promise.all([
    env.DB.prepare("SELECT show_id, revision, updated_ms FROM answer_sheets WHERE twitch_user_id = ? AND state = 'active'").bind(uid).all(),
    env.DB.prepare('SELECT show_id, kv_key FROM recordings WHERE twitch_user_id = ?').bind(uid).all(),
  ]);
  const statements = [];
  for (const s of sheets.results) {
    const revision = s.revision + 1;
    const updatedMs = Math.max(nowSecMs(), s.updated_ms);
    const text = tombstoneText({ showId: s.show_id, uid, revision, updatedMs });
    statements.push(env.DB.prepare(`UPDATE answer_sheets SET state = 'withdrawn', twitch_login = '', revision = ?, updated_ms = ?, consent_ms = NULL, voice_id = NULL,
                                      answers_json = NULL, hidden_json = NULL, record_json = ?, etag = ?
                                    WHERE show_id = ? AND twitch_user_id = ?`).bind(revision, updatedMs, text, await etagOf(text), s.show_id, uid));
  }
  statements.push(env.DB.prepare('DELETE FROM recordings WHERE twitch_user_id = ?').bind(uid));
  const keys = recs.results.map((r) => ({ showId: r.show_id, key: r.kv_key }));
  return { statements, removeMedia: () => removeKeys(env, keys) };
}

// ------------------------------------------------------------------------------------------------- public media
export async function pubMedia(req, env, url) {
  const m = /^\/pub\/voices\/([^/]+)\/sample\/?$/.exec(url.pathname);
  if (!m || !VOICE_ID_RE.test(m[1])) return notFound();
  if (req.method !== 'GET' && req.method !== 'HEAD') return apiError(405, 'method', 'Only GET is supported.', { Allow: 'GET, HEAD' });
  const row = await env.DB.prepare('SELECT sample_key, sample_sha256, sample_mime FROM voices WHERE show_id = ? AND voice_id = ? AND enabled = 1').bind(env.SHOW_ID, m[1]).first();
  if (!row || !row.sample_key || !env.MEDIA) return notFound('No sample for this voice.');
  const etag = `"${row.sample_sha256}"`;
  // the page asks with ?v=<hash of the sample>: that address never changes its content
  const cache = url.searchParams.get('v') === row.sample_sha256.slice(0, 12) ? 'public, max-age=31536000, immutable' : 'public, max-age=300';
  if (etagMatches(req, etag)) return audio304(etag, cache);
  const bytes = await env.MEDIA.get(row.sample_key, 'arrayBuffer');
  if (!bytes) return notFound('No sample for this voice.');
  return audioResponse(req, bytes, row.sample_mime, { etag, cache });
}

// ------------------------------------------------------------------------------------------------- voices (application + organisers)
const voiceRow = (env, showId, voiceId) => env.DB.prepare('SELECT * FROM voices WHERE show_id = ? AND voice_id = ?').bind(showId, voiceId).first();

/** Create or change a voice: `{ name, gender?, note?, enabled?, position? }`. → `{ created, voice }` or `{ res }`. */
async function saveVoice(env, showId, voiceId, body, by) {
  if (!isObj(body)) return { res: problem(422, 'invalid_voice') };
  const name = checkText(body.name, ANSWER_LIMITS.voiceNameChars);
  const note = checkText(body.note ?? '', ANSWER_LIMITS.voiceNoteChars);
  const gender = body.gender === undefined || body.gender === null || body.gender === '' ? null : body.gender;
  if (!name.ok || !name.text || !note.ok || (gender !== null && !VOICE_GENDERS.includes(gender))
    || (body.enabled !== undefined && typeof body.enabled !== 'boolean')
    || (body.position !== undefined && body.position !== null && !(Number.isInteger(body.position) && body.position >= 1 && body.position <= 999))) return { res: problem(422, 'invalid_voice') };
  const cur = await voiceRow(env, showId, voiceId);
  const stats = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(position), 0) AS top FROM voices WHERE show_id = ?').bind(showId).first();
  if (!cur && stats.n >= ANSWER_LIMITS.voices) return { res: problem(409, 'too_many_voices') };
  const enabled = body.enabled === undefined ? (cur ? cur.enabled : 1) : (body.enabled ? 1 : 0);
  const position = Number.isInteger(body.position) ? body.position : (cur ? cur.position : stats.top + 1);
  const now = nowSecMs();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO voices (show_id, voice_id, name_ar, gender, note_ar, position, enabled, updated_ms, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                    ON CONFLICT (show_id, voice_id) DO UPDATE SET name_ar = ?3, gender = ?4, note_ar = ?5, position = ?6, enabled = ?7, updated_ms = ?8, updated_by = ?9`)
      .bind(showId, voiceId, name.text, gender, note.text || null, position, enabled, now, by),
    touch(env, showId, now),
  ]);
  return { created: !cur, voice: voiceOut(await voiceRow(env, showId, voiceId)) };
}

/** Store the sample audio of a voice (raw body). → `{ voice }` or `{ res }`. */
async function saveVoiceSample(req, env, showId, voiceId, by) {
  const cur = await voiceRow(env, showId, voiceId);
  if (!cur) return { res: notFound('No such voice.') };
  if (!env.MEDIA) return { res: problem(503, 'storage_busy') };
  const mime = baseMime(req.headers.get('Content-Type'));
  if (!SAMPLE_MIMES.includes(mime)) return { res: problem(415, 'sample_type') };
  let bytes;
  try { bytes = await readBytes(req, ANSWER_LIMITS.sampleMaxBytes); } catch (e) { if (e.status === 413) return { res: problem(413, 'sample_large') }; throw e; }
  if (bytes.byteLength < ANSWER_LIMITS.sampleMinBytes) return { res: problem(422, 'too_short') };
  if (sniffAudio(bytes) !== mime) return { res: problem(422, 'bad_audio') };
  return storeVoiceSample(env, showId, voiceId, cur, bytes, mime, by);
}
/** The checked bytes of a sample into the media store and the voice's row. → `{ voice }` or `{ res }`. */
async function storeVoiceSample(env, showId, voiceId, cur, bytes, mime, by) {
  const sha = await sha256Bytes(bytes);
  if (cur.sample_sha256 === sha) return { voice: voiceOut(cur) };
  const key = `voice/${showId}/${voiceId}/${sha}`;
  const now = nowSecMs();
  try { await env.MEDIA.put(key, bytes); } catch (e) { console.error('media put failed', e); return { res: problem(503, 'storage_busy') }; }
  try { await countPut(env, showId, utcDay(now), now); } catch (e) { console.error('put counter failed', e); }
  await env.DB.batch([
    env.DB.prepare('UPDATE voices SET sample_key = ?, sample_sha256 = ?, sample_bytes = ?, sample_mime = ?, updated_ms = ?, updated_by = ? WHERE show_id = ? AND voice_id = ?')
      .bind(key, sha, bytes.byteLength, mime, now, by, showId, voiceId),
    touch(env, showId, now),
  ]);
  if (cur.sample_key && cur.sample_key !== key) await removeKeys(env, [{ showId, key: cur.sample_key }]);
  return { voice: voiceOut(await voiceRow(env, showId, voiceId)) };
}

// ---- the sample from ElevenLabs itself: the preview clip the service publishes for every voice.
// An organiser presses «اجلب العيّنة من ElevenLabs». The key comes with that one request (the page keeps it in the
// organiser's own browser) or from the secret ELEVEN_API_KEY; it goes into one header of requests to ElevenLabs'
// API and nowhere else — it is not stored, not logged, not echoed. What leaves this site: the key and the voice id.
// The clip is a public file and is fetched without the key. No speech is generated: this spends no credits.
const ELEVEN_ORIGIN = 'https://api.elevenlabs.io';
const ELEVEN_KEY_RE = /^[A-Za-z0-9_-]{20,200}$/;
/** The real service; a LOCAL test server (DEV_LOGIN) may name a mock on the same machine instead. */
const elevenOrigin = (env) => (env.DEV_LOGIN === '1' && /^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/.test(String(env.ELEVEN_ORIGIN || '')) ? String(env.ELEVEN_ORIGIN) : ELEVEN_ORIGIN);
async function elevenGet(base, key, path) {
  try {
    const r = await fetch(base + path, { headers: { 'xi-api-key': key, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(15000) });   // a redirect is never followed with the key
    let body = null;
    try { body = await r.json(); } catch { /* not JSON */ }
    return { status: r.status, body };
  } catch { return { status: 0, body: null }; }
}
/** null when the lookup may go on; otherwise the answer for the organiser. */
const elevenRefusal = (status) => (status === 0 || status >= 500 || (status >= 300 && status < 400) ? problem(502, 'eleven_down') : status === 401 || status === 403 ? problem(422, 'eleven_key') : status === 429 ? problem(429, 'eleven_busy') : null);
/** The Arabic preview when the voice has one, otherwise its general preview. */
function elevenPreview(v) {
  if (!isObj(v)) return null;
  const langs = Array.isArray(v.verified_languages) ? v.verified_languages.filter(isObj) : [];
  const ar = langs.find((l) => typeof l.preview_url === 'string' && l.preview_url && /^ar/i.test(String(l.language || l.locale || '')));
  const url = ar ? ar.preview_url : (typeof v.preview_url === 'string' ? v.preview_url : '');
  return url ? { url, arabic: !!ar } : null;
}
/** Body `{ key? }`. → `{ voice, arabic }` or `{ res }`. */
async function sampleFromEleven(req, env, showId, voiceId, by) {
  const cur = await voiceRow(env, showId, voiceId);
  if (!cur) return { res: notFound('No such voice.') };
  if (!env.MEDIA) return { res: problem(503, 'storage_busy') };
  let body = null;
  try { body = await readJson(req, 4096); } catch { /* no body: the secret, if there is one */ }
  const key = String((isObj(body) && typeof body.key === 'string' && body.key.trim()) || env.ELEVEN_API_KEY || '').trim();
  if (!ELEVEN_KEY_RE.test(key)) return { res: problem(422, 'eleven_no_key') };
  const base = elevenOrigin(env);

  // 1. a voice of the account («My Voices», the default voices); 2. otherwise the public library, searched by the id
  let found = null;
  const own = await elevenGet(base, key, `/v1/voices/${voiceId}`);
  let refusal = elevenRefusal(own.status);
  if (refusal) return { res: refusal };
  if (own.status === 200 && isObj(own.body) && own.body.voice_id === voiceId) found = own.body;
  if (!found || !elevenPreview(found)) {
    const lib = await elevenGet(base, key, `/v1/shared-voices?page_size=30&search=${voiceId}`);
    refusal = elevenRefusal(lib.status);
    if (refusal && !found) return { res: refusal };
    const hit = (isObj(lib.body) && Array.isArray(lib.body.voices) ? lib.body.voices : []).find((v) => isObj(v) && v.voice_id === voiceId);
    if (hit && (!found || elevenPreview(hit))) found = hit;
  }
  if (!found) return { res: problem(404, 'eleven_voice') };
  const pv = elevenPreview(found);
  let u = null;
  try { u = pv ? new URL(pv.url) : null; } catch { /* not an address */ }
  if (!u || !(u.protocol === 'https:' || (base !== ELEVEN_ORIGIN && u.origin === base))) return { res: problem(422, 'eleven_no_preview') };

  let bytes;
  try {
    const r = await fetch(u.href, { headers: { Accept: 'audio/*' }, signal: AbortSignal.timeout(20000) });   // no key here
    if (!r.ok) return { res: problem(r.status === 404 ? 422 : 502, r.status === 404 ? 'eleven_no_preview' : 'eleven_down') };
    if (Number(r.headers.get('Content-Length') || 0) > ANSWER_LIMITS.sampleMaxBytes) return { res: problem(413, 'sample_large') };
    bytes = new Uint8Array(await r.arrayBuffer());
  } catch { return { res: problem(502, 'eleven_down') }; }
  if (bytes.byteLength > ANSWER_LIMITS.sampleMaxBytes) return { res: problem(413, 'sample_large') };
  const mime = sniffAudio(bytes);
  if (bytes.byteLength < ANSWER_LIMITS.sampleMinBytes || !mime || !SAMPLE_MIMES.includes(mime)) return { res: problem(422, 'eleven_bad_audio') };
  const r = await storeVoiceSample(env, showId, voiceId, cur, bytes, mime, by);
  return r.res ? r : { voice: r.voice, arabic: pv.arabic };
}

// ---- «تجربة الصوت»: an organiser hears one sentence in one voice before the show, performances included.
// [ضحكة] · [laughs] · a near miss like [laguth[ all leave as ElevenLabs' own [laughs] (src/shared/audioTags.js), with a
// model that follows audio tags. The sound goes back to the organiser's browser and is kept nowhere. What leaves this
// site: the key (as above: this request only), the voice id, the model id and the sentence the organiser typed.
async function tryVoice(req, env, showId, voiceId) {
  const cur = await voiceRow(env, showId, voiceId);
  if (!cur) return notFound('No such voice.');
  let body = null;
  try { body = await readJson(req, 8192); } catch { /* answered below */ }
  if (!isObj(body)) return problem(422, 'try_empty');
  const key = String((typeof body.key === 'string' && body.key.trim()) || env.ELEVEN_API_KEY || '').trim();
  if (!ELEVEN_KEY_RE.test(key)) return problem(422, 'eleven_no_key');
  const c = checkText(body.text, ANSWER_LIMITS.maxCharsHard);
  if (!c.ok) return json(422, { error: { code: 'invalid_text', message: c.en }, errors: [{ code: c.code, en: c.en, ar: c.ar }] });
  if (!stripTags(c.text)) return problem(422, 'try_empty');
  const sent = toEleven(c.text);
  const model = AUDIO_TAG_MODELS.includes(body.model) ? body.model : AUDIO_TAG_MODELS[0];
  let r;
  try {
    r = await fetch(`${elevenOrigin(env)}/v1/text-to-speech/${voiceId}?output_format=mp3_44100_128`, {
      method: 'POST', headers: { 'xi-api-key': key, 'Content-Type': 'application/json', Accept: 'audio/mpeg' },
      body: JSON.stringify({ text: sent.text, model_id: model }), redirect: 'manual', signal: AbortSignal.timeout(60000),
    });
  } catch { return problem(502, 'eleven_down'); }
  if (r.status !== 200) {
    let detail = null;
    try { detail = (await r.json())?.detail; } catch { /* not JSON */ }
    const code = String(isObj(detail) ? (detail.code || detail.status || '') : '').replace(/[^\w.-]/g, '').slice(0, 60);
    if (/quota/i.test(code)) return problem(402, 'eleven_quota');
    const refusal = elevenRefusal(r.status);
    if (refusal) return refusal;
    // anything else: ElevenLabs' own reason, so the organiser can act on it (the plan, the model, the voice)
    const why = String(isObj(detail) ? (detail.message || '') : typeof detail === 'string' ? detail : '').split(key).join('•••').replace(/\s+/g, ' ').trim().slice(0, 240);
    const tail = `${code ? ` (${code})` : ''}${why ? `: ${why}` : ''}`;
    return json(422, { error: { code: 'eleven_refused', message: `ElevenLabs refused the request${tail}` }, errors: [{ code: 'eleven_refused', en: `ElevenLabs refused the request${tail}`, ar: `رفض ElevenLabs الطلب${tail}` }] });
  }
  let bytes;
  try { bytes = new Uint8Array(await r.arrayBuffer()); } catch { return problem(502, 'eleven_down'); }
  if (bytes.byteLength < 256 || bytes.byteLength > 8 * 1024 * 1024 || sniffAudio(bytes) !== 'audio/mpeg') return problem(502, 'eleven_bad_audio');
  const res = audioResponse(req, bytes, 'audio/mpeg', { cache: 'private, no-store' });
  res.headers.set('X-Audio-Model', model);
  res.headers.set('X-Sent-Text', encodeURIComponent(sent.text));   // exactly what ElevenLabs was given
  return res;
}

async function deleteVoiceSample(env, showId, voiceId, by) {
  const cur = await voiceRow(env, showId, voiceId);
  if (!cur || !cur.sample_key) return;
  const now = nowSecMs();
  await env.DB.batch([
    env.DB.prepare('UPDATE voices SET sample_key = NULL, sample_sha256 = NULL, sample_bytes = NULL, sample_mime = NULL, updated_ms = ?, updated_by = ? WHERE show_id = ? AND voice_id = ?').bind(now, by, showId, voiceId),
    touch(env, showId, now),
  ]);
  await removeKeys(env, [{ showId, key: cur.sample_key }]);
}

async function deleteVoice(env, showId, voiceId) {
  const cur = await voiceRow(env, showId, voiceId);
  if (!cur) return;
  const now = nowSecMs();
  await env.DB.batch([env.DB.prepare('DELETE FROM voices WHERE show_id = ? AND voice_id = ?').bind(showId, voiceId), touch(env, showId, now)]);
  if (cur.sample_key) await removeKeys(env, [{ showId, key: cur.sample_key }]);
}
const noContent = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store', ...SECURITY_HEADERS } });

// ------------------------------------------------------------------------------------------------- the show application's API
const SHOW = '^/api/v1/shows/([^/]+)';
const RE_CATALOG = new RegExp(`${SHOW}/answers/catalog/?$`);
const RE_SHEETS = new RegExp(`${SHOW}/answers(?:/([^/]+))?/?$`);
const RE_RECORDING = new RegExp(`${SHOW}/recordings/([^/]+)/([^/]+)/?$`);
const RE_VOICE = new RegExp(`${SHOW}/voices/([^/]+?)(/sample)?/?$`);

function sheetsEnvelope({ showId, exportedAt, sheetTexts, next, catalogText = null }) {
  // built as text so the sheets inside are byte for byte the stored sheets (API and export file alike)
  return `{"format":${JSON.stringify(ANSWERS_FORMAT)},"schemaVersion":${ANSWERS_SCHEMA_VERSION},"showId":${JSON.stringify(showId)},"exportedAt":${JSON.stringify(exportedAt)},`
    + `"sheets":[${sheetTexts.join(',')}],"next":${next === null ? 'null' : JSON.stringify(next)}${catalogText ? `,"catalog":${catalogText}` : ''}}`;
}
const PAGE_CHARS = 1000000;   // a page of sheets stays under about 1 MB, whatever `limit` says

export async function answersApi(req, env, url, ctx) {
  const path = url.pathname;
  const vary = { Vary: 'Authorization' };
  const readOnly = () => (req.method === 'GET' || req.method === 'HEAD' ? null : apiError(405, 'method', 'Only GET is supported.', { Allow: 'GET, HEAD' }));
  let m;

  // 7.5 voices — the one write exception
  if ((m = RE_VOICE.exec(path))) {
    if (req.method !== 'PUT' && req.method !== 'DELETE') return apiError(405, 'method', 'PUT or DELETE.', { Allow: 'PUT, DELETE' });
    const showId = safeDecode(m[1]);
    const { res, token } = await apiAuth(req, env, ctx, showId, 'voices:write');
    if (res) return res;
    const voiceId = safeDecode(m[2]);
    if (!VOICE_ID_RE.test(voiceId)) return apiError(400, 'bad_request', 'voiceId must be 8 to 64 letters and digits.');
    const by = `token:${token.id}`;
    if (m[3]) {
      if (req.method === 'DELETE') { await deleteVoiceSample(env, showId, voiceId, by); return noContent(); }
      const r = await saveVoiceSample(req, env, showId, voiceId, by);
      return r.res || json(200, { voice: r.voice });
    }
    if (req.method === 'DELETE') { await deleteVoice(env, showId, voiceId); return noContent(); }
    const r = await saveVoice(env, showId, voiceId, await readJson(req), by);
    return r.res || json(r.created ? 201 : 200, { voice: r.voice });
  }

  // 7.2 the catalog
  if ((m = RE_CATALOG.exec(path))) {
    const no = readOnly(); if (no) return no;
    const showId = safeDecode(m[1]);
    const { res } = await apiAuth(req, env, ctx, showId, 'answers');
    if (res) return res;
    const text = JSON.stringify(await buildCatalog(env, showId));
    const headers = { ETag: await etagOf(text), 'Cache-Control': 'private, no-cache', ...vary };
    if (etagMatches(req, headers.ETag)) return new Response(null, { status: 304, headers: { ...headers, ...SECURITY_HEADERS } });
    return json(200, text, headers);
  }

  // 7.4 one recording
  if ((m = RE_RECORDING.exec(path))) {
    const no = readOnly(); if (no) return no;
    const showId = safeDecode(m[1]);
    const { res } = await apiAuth(req, env, ctx, showId, 'answers');
    if (res) return res;
    const uid = safeDecode(m[2]), qid = safeDecode(m[3]);
    const row = TWITCH_USER_ID_RE.test(uid) && QUESTION_ID_RE.test(qid)
      ? await env.DB.prepare(`SELECT r.sha256, r.mime, r.kv_key, s.hidden_json FROM recordings r
                              JOIN answer_sheets s ON s.show_id = r.show_id AND s.twitch_user_id = r.twitch_user_id AND s.state = 'active'
                              WHERE r.show_id = ? AND r.twitch_user_id = ? AND r.question_id = ?`).bind(showId, uid, qid).first()
      : null;
    if (!row || !env.MEDIA || parse(row.hidden_json, []).includes(qid)) return apiError(404, 'not_found', 'No recording there.', vary);
    const etag = `"${row.sha256}"`;
    if (etagMatches(req, etag)) return audio304(etag, 'private, no-cache', 'Authorization');
    const bytes = await env.MEDIA.get(row.kv_key, 'arrayBuffer');
    if (!bytes) return apiError(404, 'not_found', 'No recording there.', vary);
    return audioResponse(req, bytes, row.mime, { etag, cache: 'private, no-cache', vary: 'Authorization' });
  }

  // 7.3 the sheets
  if ((m = RE_SHEETS.exec(path))) {
    const no = readOnly(); if (no) return no;
    const showId = safeDecode(m[1]);
    const { res } = await apiAuth(req, env, ctx, showId, 'answers');
    if (res) return res;
    if (m[2] !== undefined) {
      const uid = safeDecode(m[2]);
      const row = TWITCH_USER_ID_RE.test(uid) ? await env.DB.prepare('SELECT record_json, etag FROM answer_sheets WHERE show_id = ? AND twitch_user_id = ?').bind(showId, uid).first() : null;
      if (!row) return apiError(404, 'not_found', 'This member has no answer sheet for this show.', vary);
      const headers = { ETag: row.etag, 'Cache-Control': 'private, no-cache', ...vary };
      if (etagMatches(req, row.etag)) return new Response(null, { status: 304, headers: { ...headers, ...SECURITY_HEADERS } });
      return json(200, sheetsEnvelope({ showId, exportedAt: iso(nowSecMs()), sheetTexts: [row.record_json], next: null }), headers);
    }
    const paging = parsePaging(url, vary);
    if (paging.error) return paging.error;
    const { limit, sinceMs, afterMs, afterUid } = paging;
    const exportedAt = iso(nowSecMs());
    const rows = (await env.DB.prepare(`SELECT twitch_user_id, updated_ms, record_json FROM answer_sheets
                                         WHERE show_id = ?1 AND updated_ms >= ?2 AND (updated_ms > ?3 OR (updated_ms = ?3 AND twitch_user_id > ?4))
                                         ORDER BY updated_ms, twitch_user_id LIMIT ?5`).bind(showId, sinceMs ?? 0, afterMs, afterUid, limit + 1).all()).results;
    let take = Math.min(rows.length, limit), chars = 0;
    for (let i = 0; i < take; i++) { chars += rows[i].record_json.length; if (chars > PAGE_CHARS && i > 0) { take = i; break; } }
    let next = null;
    if (rows.length > take) { const last = rows[take - 1]; next = nextCursor(last.updated_ms, last.twitch_user_id, sinceMs); }
    return json(200, sheetsEnvelope({ showId, exportedAt, sheetTexts: rows.slice(0, take).map((r) => r.record_json), next }), { 'Cache-Control': 'private, no-store', ...vary });
  }
  return notFound();
}

// ------------------------------------------------------------------------------------------------- organisers
// Suggestions an organiser can load with one press — always as drafts, so no member sees one before a host opens it.
const SUGGESTIONS = [
  { kind: 'interview', text: 'مين تتوقع ياخذ جائزة الليلة؟' },
  { kind: 'interview', text: 'جاي تدعم أحد ولا جاي عشان القهوة؟' },
  { kind: 'interview', text: 'وش أكثر لحظة ضحكتك في البثوث هالسنة؟' },
  { kind: 'interview', text: 'لو تعطي جائزة من عندك، لمين تعطيها؟' },
  { kind: 'interview', text: 'كلمة سريعة للمرشحين قبل ما ندخل القاعة؟' },
  { kind: 'winner', stage: true, text: 'كلمتك لو فزت بالجائزة؟', hint: 'تُشغَّل على المسرح بعد إعلان فوزك، إن فزت.' },
  { kind: 'winner', text: 'لمين تهدي الفوز؟', hint: 'لمقابلة الفائز بعد النزول من المسرح.' },
];

const adminQuestionOut = (r) => ({ ...questionOut(r), stage: !!r.stage, createdAt: iso(r.created_ms) });
const liveCount = async (env, showId) => (await env.DB.prepare("SELECT COUNT(*) AS n FROM questions WHERE show_id = ? AND status <> 'archived'").bind(showId).first()).n;
const endPosition = async (env, showId, kind) => (await env.DB.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS p FROM questions WHERE show_id = ? AND kind = ? AND status <> 'archived'").bind(showId, kind).first()).p;

/** The fields of a question from a request body, on top of the stored row when there is one. → `{ f }` or `{ res }`. */
function questionFields(body, cur) {
  const errors = [];
  const bad = (field, c) => errors.push({ field, code: c?.code || 'invalid', en: c?.en || `${field} is not valid.`, ar: c?.ar || 'قيمة غير صحيحة.' });
  if (!isObj(body)) return { res: problem(422, 'invalid_question') };
  const f = cur
    ? { kind: cur.kind, text: cur.text_ar, hint: cur.hint_ar || '', maxChars: cur.max_chars, allowRecording: !!cur.allow_recording, status: cur.status, stage: !!cur.stage }
    : { kind: 'interview', text: '', hint: '', maxChars: ANSWER_LIMITS.maxCharsDefault, allowRecording: true, status: 'draft', stage: false };
  if (body.kind !== undefined) { if (QUESTION_KINDS.includes(body.kind)) f.kind = body.kind; else bad('kind'); }
  if (body.text !== undefined) { const c = checkText(body.text, ANSWER_LIMITS.questionChars); if (c.ok) f.text = c.text; else bad('text', c); }
  if (body.hint !== undefined) { const c = checkText(body.hint ?? '', ANSWER_LIMITS.hintChars); if (c.ok) f.hint = c.text; else bad('hint', c); }
  if (body.maxChars !== undefined) { if (typeof body.maxChars === 'number' && Number.isFinite(body.maxChars)) f.maxChars = clampMaxChars(body.maxChars); else bad('maxChars'); }
  if (body.allowRecording !== undefined) { if (typeof body.allowRecording === 'boolean') f.allowRecording = body.allowRecording; else bad('allowRecording'); }
  if (body.status !== undefined) { if (QUESTION_STATUSES.includes(body.status)) f.status = body.status; else bad('status'); }
  if (body.stage !== undefined) { if (typeof body.stage === 'boolean') f.stage = body.stage; else bad('stage'); }
  if (!f.text && !errors.some((e) => e.field === 'text')) bad('text', { code: 'empty', en: 'Write the question.', ar: 'اكتب نص السؤال.' });
  if (f.kind !== 'winner' || f.status === 'archived') f.stage = false;
  if (errors.length) return { res: json(422, { error: { code: 'invalid_question', message: MSG.invalid_question[0] }, errors }) };
  return { f };
}
/** Only one question carries `stage`: marking one takes the mark off the others. */
const clearOtherStage = (env, showId, id, now) => env.DB.prepare('UPDATE questions SET stage = 0, updated_ms = ? WHERE show_id = ? AND id <> ? AND stage = 1').bind(now, showId, id);

async function adminOverview(env, url, showId) {
  const day = utcDay(Date.now());
  const [questions, voices, settings, sheets, recs, counts, tokens, puts, orphans] = await Promise.all([
    loadQuestions(env, showId), loadVoices(env, showId), loadSettings(env, showId),
    env.DB.prepare("SELECT voice_id, answers_json, hidden_json FROM answer_sheets WHERE show_id = ? AND state = 'active' LIMIT 5000").bind(showId).all(),
    env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS bytes FROM recordings WHERE show_id = ?').bind(showId).first(),
    env.DB.prepare(`SELECT (SELECT COUNT(*) FROM answer_sheets WHERE show_id = ?1 AND state = 'active') AS sheets,
                           (SELECT COUNT(*) FROM answer_sheets WHERE show_id = ?1 AND state = 'withdrawn') AS withdrawn`).bind(showId).first(),
    env.DB.prepare('SELECT id, label, show_id, scope, created_ms, last_used_ms, revoked_ms FROM read_tokens ORDER BY created_ms DESC').all(),
    putsToday(env, showId, day),
    env.DB.prepare("SELECT COUNT(*) AS n FROM settings WHERE show_id = ? AND key LIKE 'orphan:%'").bind(showId).first(),
  ]);
  const perQuestion = new Map(), perVoice = new Map();
  let answers = 0, noVoice = 0;
  for (const s of sheets.results) {
    const hidden = parse(s.hidden_json, []);
    if (s.voice_id) perVoice.set(s.voice_id, (perVoice.get(s.voice_id) || 0) + 1); else noVoice += 1;
    for (const a of parse(s.answers_json, [])) {
      const n = perQuestion.get(a.questionId) || { answers: 0, recordings: 0, hidden: 0 };
      if (hidden.includes(a.questionId)) n.hidden += 1; else { n.answers += 1; answers += 1; if (a.recording) n.recordings += 1; }
      perQuestion.set(a.questionId, n);
    }
  }
  const c = cfg(env);
  return json(200, {
    showId, apiBase: `${origin(env, url)}/api`, mediaReady: !!env.MEDIA, elevenKeySet: ELEVEN_KEY_RE.test(String(env.ELEVEN_API_KEY || '')),
    settings: { ...publicSettings(settings), lockedNow: isLocked(settings), tagsEnabled: settings.tagsEnabled },
    audioTagModels: AUDIO_TAG_MODELS,
    limits: { questions: ANSWER_LIMITS.questions, voices: ANSWER_LIMITS.voices, maxCharsHard: ANSWER_LIMITS.maxCharsHard, maxCharsMin: ANSWER_LIMITS.maxCharsMin, questionChars: ANSWER_LIMITS.questionChars, sampleMaxBytes: ANSWER_LIMITS.sampleMaxBytes },
    questions: questions.map((r) => ({ ...adminQuestionOut(r), counts: perQuestion.get(r.id) || { answers: 0, recordings: 0, hidden: 0 } })),
    voices: voices.map((r) => ({ ...voiceOut(r), chosen: perVoice.get(r.voice_id) || 0, sampleUrl: r.sample_sha256 && r.enabled ? `/pub/voices/${r.voice_id}/sample?v=${r.sample_sha256.slice(0, 12)}` : null })),
    totals: {
      sheets: counts.sheets, withdrawn: counts.withdrawn, answers, noVoice, recordings: recs.n, recordingBytes: recs.bytes, recordingsTotalBytes: c.recordingsTotalBytes,
      uploadsToday: puts, uploadsPerDayAll: c.uploadsPerDayAll, orphans: orphans.n,
    },
    tokens: tokens.results.map((t) => ({ id: t.id, label: t.label, showId: t.show_id, scopes: parseScopes(t.scope), createdAt: iso(t.created_ms), lastUsedAt: t.last_used_ms ? iso(t.last_used_ms) : null, revokedAt: t.revoked_ms ? iso(t.revoked_ms) : null })),
  });
}

/** The answers, newest first: `?question=<id>` only the sheets that answered it, `?q=` part of a login. */
async function adminList(env, url, showId) {
  const question = url.searchParams.get('question') || '';
  const find = (url.searchParams.get('q') || '').trim().toLowerCase().slice(0, 25);
  const rows = (await env.DB.prepare("SELECT twitch_user_id, twitch_login, revision, updated_ms, voice_id, answers_json, hidden_json FROM answer_sheets WHERE show_id = ? AND state = 'active' ORDER BY updated_ms DESC, twitch_user_id LIMIT 1000").bind(showId).all()).results;
  const sheets = [];
  for (const r of rows) {
    if (find && !r.twitch_login.includes(find)) continue;
    const hidden = parse(r.hidden_json, []);
    let answers = parse(r.answers_json, []).map((a) => ({ ...answerOf(a), hidden: hidden.includes(a.questionId) }));
    if (question) answers = answers.filter((a) => a.questionId === question);
    if (!answers.length) continue;
    sheets.push({ twitchUserId: r.twitch_user_id, twitchLogin: r.twitch_login, revision: r.revision, updatedAt: iso(r.updated_ms), voiceId: r.voice_id || null, answers });
    if (sheets.length >= 300) break;
  }
  return json(200, { sheets, more: rows.length >= 1000 || sheets.length >= 300 });
}

async function adminExport(env, showId) {
  const exportedAt = iso(nowSecMs());
  const [rows, catalog] = await Promise.all([
    env.DB.prepare('SELECT record_json FROM answer_sheets WHERE show_id = ? ORDER BY updated_ms, twitch_user_id LIMIT ?').bind(showId, ANSWER_LIMITS.sheets).all(),
    buildCatalog(env, showId),
  ]);
  return json(200, sheetsEnvelope({ showId, exportedAt, sheetTexts: rows.results.map((r) => r.record_json), next: null, catalogText: JSON.stringify(catalog) }), {
    'Content-Disposition': `attachment; filename="${showId}-answers-${exportedAt.slice(0, 10)}.json"`,
  });
}

/** `/admin/api/{questions,voices,answers,settings,recordings}…` — null when the path is none of them. The caller has
 *  already checked that `user` is an organiser. */
export async function answersAdmin(req, env, url, ctx, user, p) {
  if (!/^\/admin\/api\/(?:questions|voices|answers|settings|recordings)(?:\/|$)/.test(p)) return null;
  const showId = env.SHOW_ID;
  const method = req.method;
  let m;

  if (method === 'GET' || method === 'HEAD') {
    if (p === '/admin/api/answers/overview') return adminOverview(env, url, showId);
    if (p === '/admin/api/answers') return adminList(env, url, showId);
    if (p === '/admin/api/answers/export') return adminExport(env, showId);
    if ((m = /^\/admin\/api\/answers\/([^/]+)\/recording\/([^/]+)$/.exec(p))) {
      // an organiser listens (hidden ones too); nothing here marks a recording as "heard" — that is the application's
      const row = TWITCH_USER_ID_RE.test(m[1]) && QUESTION_ID_RE.test(m[2]) ? await recordingRow(env, showId, m[1], m[2]) : null;
      const bytes = row && env.MEDIA ? await env.MEDIA.get(row.kv_key, 'arrayBuffer') : null;
      if (!bytes) return notFound('No recording there.');
      return audioResponse(req, bytes, row.mime, { etag: `"${row.sha256}"`, cache: 'private, no-store', vary: 'Cookie' });
    }
    return notFound();
  }
  if (!sameOrigin(req, env, url)) return apiError(403, 'origin', 'Cross-site request refused');
  const now = nowSecMs();

  // ---- questions
  if (p === '/admin/api/questions' && method === 'POST') {
    const { f, res } = questionFields(await readJson(req), null);
    if (res) return res;
    if (f.status === 'archived') return problem(422, 'invalid_question');
    if (await liveCount(env, showId) >= ANSWER_LIMITS.questions) return problem(409, 'too_many_questions');
    const id = newQuestionId();
    const batch = [env.DB.prepare(`INSERT INTO questions (id, show_id, kind, stage, text_ar, hint_ar, max_chars, allow_recording, position, status, rev, created_ms, updated_ms, updated_by)
                                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`)
      .bind(id, showId, f.kind, f.stage ? 1 : 0, f.text, f.hint || null, f.maxChars, f.allowRecording ? 1 : 0, await endPosition(env, showId, f.kind), f.status, now, now, user.id)];
    if (f.stage) batch.push(clearOtherStage(env, showId, id, now));
    batch.push(touch(env, showId, now));
    await env.DB.batch(batch);
    return json(201, { question: adminQuestionOut(await env.DB.prepare('SELECT * FROM questions WHERE id = ?').bind(id).first()) });
  }
  if (p === '/admin/api/questions/order' && method === 'PUT') {
    const body = await readJson(req);
    const ids = body?.ids;
    if (!isObj(body) || !QUESTION_KINDS.includes(body.kind) || !Array.isArray(ids) || ids.some((x) => typeof x !== 'string')) return problem(422, 'invalid_question');
    const have = (await env.DB.prepare("SELECT id FROM questions WHERE show_id = ? AND kind = ? AND status <> 'archived'").bind(showId, body.kind).all()).results.map((r) => r.id);
    if (ids.length !== have.length || new Set(ids).size !== ids.length || ids.some((x) => !have.includes(x))) return problem(409, 'order_mismatch');
    await env.DB.batch([
      ...ids.map((id, i) => env.DB.prepare('UPDATE questions SET position = ?, updated_ms = ?, updated_by = ? WHERE id = ? AND show_id = ?').bind(i + 1, now, user.id, id, showId)),
      touch(env, showId, now),
    ]);
    return json(200, { ok: true });
  }
  if (p === '/admin/api/questions/seed' && method === 'POST') {
    const have = await loadQuestions(env, showId);
    const texts = new Set(have.map((q) => q.text_ar));
    const room = ANSWER_LIMITS.questions - have.filter((q) => q.status !== 'archived').length;
    const add = SUGGESTIONS.filter((s) => !texts.has(s.text)).slice(0, Math.max(0, room));
    const stageTaken = have.some((q) => q.stage);
    const pos = { interview: await endPosition(env, showId, 'interview'), winner: await endPosition(env, showId, 'winner') };
    const batch = add.map((s) => env.DB.prepare(`INSERT INTO questions (id, show_id, kind, stage, text_ar, hint_ar, max_chars, allow_recording, position, status, rev, created_ms, updated_ms, updated_by)
                                                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'draft', 1, ?, ?, ?)`)
      .bind(newQuestionId(), showId, s.kind, s.stage && !stageTaken ? 1 : 0, s.text, s.hint || null, ANSWER_LIMITS.maxCharsDefault, pos[s.kind]++, now, now, user.id));
    if (batch.length) await env.DB.batch(batch);   // drafts do not move the catalog: nothing the application sees changed
    return json(200, { added: add.length });
  }
  if ((m = /^\/admin\/api\/questions\/([^/]+)$/.exec(p)) && (method === 'PUT' || method === 'DELETE')) {
    if (!QUESTION_ID_RE.test(m[1])) return notFound('No such question.');
    const cur = await env.DB.prepare('SELECT * FROM questions WHERE id = ? AND show_id = ?').bind(m[1], showId).first();
    if (!cur) return notFound('No such question.');
    const { f, res } = questionFields(method === 'DELETE' ? { status: 'archived' } : await readJson(req), cur);
    if (res) return res;
    const revived = cur.status === 'archived' && f.status !== 'archived';
    if (revived && await liveCount(env, showId) >= ANSWER_LIMITS.questions) return problem(409, 'too_many_questions');
    const position = revived || f.kind !== cur.kind ? await endPosition(env, showId, f.kind) : cur.position;
    const rev = f.text !== cur.text_ar ? cur.rev + 1 : cur.rev;
    const batch = [env.DB.prepare(`UPDATE questions SET kind = ?, stage = ?, text_ar = ?, hint_ar = ?, max_chars = ?, allow_recording = ?, position = ?, status = ?, rev = ?, updated_ms = ?, updated_by = ?
                                  WHERE id = ? AND show_id = ?`)
      .bind(f.kind, f.stage ? 1 : 0, f.text, f.hint || null, f.maxChars, f.allowRecording ? 1 : 0, position, f.status, rev, now, user.id, cur.id, showId)];
    if (f.stage) batch.push(clearOtherStage(env, showId, cur.id, now));
    batch.push(touch(env, showId, now));
    await env.DB.batch(batch);
    return json(200, { question: adminQuestionOut(await env.DB.prepare('SELECT * FROM questions WHERE id = ?').bind(cur.id).first()) });
  }

  // ---- voices (the manual way; the application uses the token route with the same code)
  if (p === '/admin/api/voices/order' && method === 'PUT') {
    const body = await readJson(req);
    const ids = body?.ids;
    const have = (await loadVoices(env, showId)).map((v) => v.voice_id);
    if (!Array.isArray(ids) || ids.length !== have.length || new Set(ids).size !== ids.length || ids.some((x) => !have.includes(x))) return problem(409, 'order_mismatch');
    await env.DB.batch([...ids.map((id, i) => env.DB.prepare('UPDATE voices SET position = ?, updated_ms = ? WHERE show_id = ? AND voice_id = ?').bind(i + 1, now, showId, id)), touch(env, showId, now)]);
    return json(200, { ok: true });
  }
  if ((m = /^\/admin\/api\/voices\/([^/]+)\/try$/.exec(p)) && method === 'POST') {
    const voiceId = safeDecode(m[1]);
    if (!VOICE_ID_RE.test(voiceId)) return problem(422, 'invalid_voice');
    return tryVoice(req, env, showId, voiceId);
  }
  if ((m = /^\/admin\/api\/voices\/([^/]+)\/sample\/eleven$/.exec(p)) && method === 'POST') {
    const voiceId = safeDecode(m[1]);
    if (!VOICE_ID_RE.test(voiceId)) return problem(422, 'invalid_voice');
    const r = await sampleFromEleven(req, env, showId, voiceId, user.id);
    return r.res || json(200, { voice: r.voice, arabic: r.arabic });
  }
  if ((m = /^\/admin\/api\/voices\/([^/]+?)(\/sample)?$/.exec(p)) && (method === 'PUT' || method === 'DELETE')) {
    const voiceId = safeDecode(m[1]);
    if (!VOICE_ID_RE.test(voiceId)) return problem(422, 'invalid_voice');
    if (m[2]) {
      if (method === 'DELETE') { await deleteVoiceSample(env, showId, voiceId, user.id); return noContent(); }
      const r = await saveVoiceSample(req, env, showId, voiceId, user.id);
      return r.res || json(200, { voice: r.voice });
    }
    if (method === 'DELETE') { await deleteVoice(env, showId, voiceId); return noContent(); }
    const r = await saveVoice(env, showId, voiceId, await readJson(req), user.id);
    return r.res || json(r.created ? 201 : 200, { voice: r.voice });
  }

  // ---- answers: hide / show one
  if ((m = /^\/admin\/api\/answers\/([^/]+)\/hide$/.exec(p)) && method === 'POST') {
    const body = await readJson(req);
    const uid = m[1], qid = body?.questionId;
    if (!TWITCH_USER_ID_RE.test(uid) || typeof qid !== 'string' || !QUESTION_ID_RE.test(qid) || typeof body.hidden !== 'boolean') return apiError(400, 'bad_request', 'Expected { questionId, hidden: true | false }.');
    for (let attempt = 0; attempt < 3; attempt++) {
      const cur = await sheetRow(env, showId, uid);
      if (!cur || cur.state !== 'active') return notFound('This member has no answer sheet.');
      const hidden = storedHidden(cur);
      if (hidden.includes(qid) === body.hidden) return json(200, { changed: false });
      const nextHidden = body.hidden ? [...hidden, qid].sort() : hidden.filter((x) => x !== qid);
      const { stmt } = await sheetStatement(env, showId, uid, cur, { login: cur.twitch_login, answers: storedAnswers(cur), hidden: nextHidden, voiceId: cur.voice_id, consentMs: cur.consent_ms, updatedMs: nextUpdatedMs(cur) });
      if ((await stmt.run()).meta.changes) return json(200, { changed: true });
    }
    return problem(409, 'conflict');
  }

  // ---- settings: lock, deadline, recordings on / off
  if (p === '/admin/api/settings' && method === 'PUT') {
    const body = await readJson(req);
    if (!isObj(body)) return problem(422, 'invalid_settings');
    const batch = [];
    if (body.locked !== undefined) { if (typeof body.locked !== 'boolean') return problem(422, 'invalid_settings'); batch.push(setSetting(env, showId, 'locked', body.locked ? '1' : '0', now)); }
    if (body.recordingsEnabled !== undefined) { if (typeof body.recordingsEnabled !== 'boolean') return problem(422, 'invalid_settings'); batch.push(setSetting(env, showId, 'recordings', body.recordingsEnabled ? '1' : '0', now)); }
    if (body.tagsEnabled !== undefined) { if (typeof body.tagsEnabled !== 'boolean') return problem(422, 'invalid_settings'); batch.push(setSetting(env, showId, 'tags', body.tagsEnabled ? '1' : '0', now)); }
    if (body.deadline !== undefined) {
      const t = body.deadline === null || body.deadline === '' ? null : canonicalTime(body.deadline);
      if (body.deadline !== null && body.deadline !== '' && !t) return problem(422, 'invalid_settings');
      batch.push(setSetting(env, showId, 'deadline', t ? String(Math.floor(Date.parse(t) / 1000) * 1000) : '', now));
    }
    if (batch.length) await env.DB.batch([...batch, touch(env, showId, now)]);
    const s = await loadSettings(env, showId);
    return json(200, { settings: { ...publicSettings(s), lockedNow: isLocked(s), tagsEnabled: s.tagsEnabled } });
  }

  // ---- stored bytes whose deletion failed earlier: try again
  if (p === '/admin/api/recordings/purge' && method === 'POST') return json(200, await purgeOrphans(env, showId));

  return notFound();
}
