// The Awards II — «أسئلة الحفل»: the one rules file of the answer sheets (VOICE_CONTRACT.md).
//
// The website (Worker and the /answers page) and the show application use THIS file. The application keeps a verbatim
// copy at `src/shared/answersSchema.js`; the website's copy is the source. Do not edit a copy: change it here, then
// re-copy.
//
// Pure module: no imports, no I/O, no Node / browser / Worker API beyond the language itself. Every regular
// expression uses explicit code-point ranges (no `\p{…}` classes), so the three engines that run it — workerd, the
// browser and Electron — always agree on what a text becomes.
//
// Text rules (answers; the questions the hosts write go through the same cleaning)
//   1. Unicode NFC.
//   2. Control characters, bidirectional overrides / isolates / marks and other invisible format characters are
//      removed (ZWNJ and ZWJ stay: Persian spelling and emoji need them).
//   3. Every run of white space (also line breaks and tabs) becomes one space; no leading or trailing space.
//      An answer is one line.
//   4. A text that carries a link is refused (never "repaired"): `scheme://`, `www.`, a name ending in a common
//      domain ending, a dotted IPv4 address.
//   5. Length is counted in code points AFTER 1–3, against the question's `maxChars`, which is never above 400.
//
//   cleanText(input)                        → string (rules 1–3; '' for anything that is not a string)
//   countChars(text)                        → code points
//   hasLink(text)                           → boolean (rule 4)
//   checkText(input, maxChars)              → { ok:true, text, count } | { ok:false, code, text, count, max, en, ar }
//   clampMaxChars(n)                        → a whole number 20 … 400 (220 when n is not a number)
//   baseMime(contentType)                   → 'audio/webm' from 'audio/webm;codecs=opus'
//   sniffAudio(bytes)                       → the audio family the first bytes say, or null
//   validateSheet(input, opts)              → { ok, sheet, errors[], warnings[], ident }   (canonical: fixed key order)
//   parseAnswersInput(json)                 → { ok, envelope, sheets[], catalog, errors[], warnings[] }
//   validateCatalog(input, opts)            → { ok, catalog, errors[], warnings[] }
//   orderedAnswers(catalog, sheet, opts)    → [{ question, answer, changed }] in the hosts' order
//   parseScopes(text), hasScope(text, scope)
//   Every message is { code, path, en, ar }.

export const ANSWERS_FORMAT = 'awards-answers';
export const ANSWERS_CATALOG_FORMAT = 'awards-answers-catalog';
export const ANSWERS_SCHEMA_VERSION = 1;

export const QUESTION_KINDS = Object.freeze(['interview', 'winner']);
/** `draft`: only the hosts see it · `open`: members answer · `closed`: answers stay, no more edits · `archived`: gone. */
export const QUESTION_STATUSES = Object.freeze(['draft', 'open', 'closed', 'archived']);
/** What the application's catalog carries (a draft or an archived question never leaves the website). */
export const LIVE_STATUSES = Object.freeze(['open', 'closed']);
export const VOICE_GENDERS = Object.freeze(['m', 'f', 'n']);
/** Read-token scopes. One token may hold several, stored as one space-separated string. */
export const TOKEN_SCOPES = Object.freeze(['avatars', 'answers', 'voices:write', 'seats']);
/** What a member's own recording may be (the browser's MediaRecorder: Chrome / Firefox / Safari). */
export const RECORDING_MIMES = Object.freeze(['audio/webm', 'audio/ogg', 'audio/mp4']);
/** What a voice sample may be (the application pushes MP3; an organiser may upload any of these by hand). */
export const SAMPLE_MIMES = Object.freeze(['audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav']);

export const ANSWER_LIMITS = Object.freeze({
  maxCharsHard: 400,             // no question may allow more
  maxCharsDefault: 220,
  maxCharsMin: 20,
  questionChars: 200,            // the question itself
  hintChars: 200,
  questions: 40,                 // draft + open + closed questions of one show
  answers: 200,                  // answers in one sheet (a sheet may still hold answers to archived questions)
  voices: 24,
  voiceNameChars: 40,
  voiceNoteChars: 120,
  recordingMinBytes: 2 * 1024,
  recordingMaxBytes: 400 * 1024,
  recordingMaxMs: 30000,         // what the page records; the stored `durationMs` is the page's own measurement
  recordingSlackMs: 1500,        // a claim above 31.5 s is refused
  recordingsTotalBytes: 400 * 1024 * 1024,   // all recordings of one show
  sampleMinBytes: 1024,
  sampleMaxBytes: 1024 * 1024,
  sheetChars: 64 * 1024,         // one sheet, as JSON text
  sheets: 5000,                  // sheets in one envelope
  cursorChars: 512,
});

export const QUESTION_ID_RE = /^q_[a-z0-9]{4,24}$/;
/** An ElevenLabs voice id (20 letters and digits today); letters and digits only, so it is safe in a URL and a key. */
export const VOICE_ID_RE = /^[A-Za-z0-9]{8,64}$/;
export const SHA256_RE = /^[0-9a-f]{64}$/;
const SHOW_ID_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const TWITCH_USER_ID_RE = /^[1-9][0-9]{0,19}$/;
const FIXTURE_USER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;   // local test data only (as in avatarSchema.js)
const TWITCH_LOGIN_RE = /^[a-z0-9_]{1,25}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_REVISION = 2147483647;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const safeName = (k) => { const s = String(k).slice(0, 32); return /^[A-Za-z0-9_.-]+$/.test(s) ? s : '?'; };

/** ISO-8601 with a time zone → canonical UTC string (`…Z`, milliseconds only when not zero), or null. */
export function canonicalTime(v) {
  if (typeof v !== 'string' || v.length > 40 || !ISO_RE.test(v)) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().replace('.000Z', 'Z');
}

// ---------------------------------------------------------------------------------------------------------
// text
// ---------------------------------------------------------------------------------------------------------
// Removed outright. C0 controls except TAB / LF / CR (those are white space and fold to a space), DEL and C1, soft
// hyphen, Arabic letter mark, Mongolian vowel separator, zero-width space, LRM / RLM, the embedding and override
// controls U+202A–202E, word joiner … deprecated format characters U+2060–206F (this holds the isolates
// U+2066–2069), BOM, interlinear annotation, the two BMP non-characters, the private-use area, tag characters,
// and any surrogate that is not half of a pair.
// The lists are built from code-point NUMBERS — not typed as escapes or as the characters themselves — so no editor,
// copy tool or encoding step can ever change an invisible character in this file.
const U = (n) => `\\u${n.toString(16).toUpperCase().padStart(4, '0')}`;
const cls = (...items) => items.map((it) => (Array.isArray(it) ? `${U(it[0])}-${U(it[1])}` : U(it))).join('');
const STRIP_RE = new RegExp(
  `[${cls([0x0000, 0x0008], 0x000b, 0x000c, [0x000e, 0x001f], [0x007f, 0x009f], 0x00ad, 0x061c, 0x180e, 0x200b, 0x200e, 0x200f, [0x202a, 0x202e], [0x2060, 0x206f], 0xfeff, [0xfff9, 0xfffb], 0xfffe, 0xffff, [0xe000, 0xf8ff])}]`
  + `|${U(0xdb40)}[${cls([0xdc00, 0xdc7f])}]`
  + `|[${cls([0xd800, 0xdbff])}](?![${cls([0xdc00, 0xdfff])}])`
  + `|(?<![${cls([0xd800, 0xdbff])}])[${cls([0xdc00, 0xdfff])}]`, 'g');
// Every white-space character there is (the ECMAScript list, written out) — a run becomes one space.
const SPACE_RE = new RegExp(`[${cls(0x0009, 0x000a, 0x000d, 0x0020, 0x0085, 0x00a0, 0x1680, [0x2000, 0x200a], 0x2028, 0x2029, 0x202f, 0x205f, 0x3000)}]+`, 'g');
// ZWNJ / ZWJ, the dots and the slash that look like the ASCII ones (ideographic, full-width, half-width, one-dot leader).
const ZW_RE = new RegExp(`[${cls(0x200c, 0x200d)}]`, 'g');
const DOT_RE = new RegExp(`[${cls(0x3002, 0xff0e, 0xff61, 0x2024)}]`, 'g');
const SLASH_RE = new RegExp(U(0xff0f), 'g');

/** Rules 1–3. Anything that is not a string gives ''. Cleaning a cleaned text returns it unchanged. */
export function cleanText(input) {
  if (typeof input !== 'string') return '';
  let s = input.length > 8192 ? input.slice(0, 8192) : input;   // far above any limit: keeps the work bounded
  try { s = s.normalize('NFC'); } catch { /* an engine without normalize: keep the text as it is */ }
  return s.replace(STRIP_RE, '').replace(SPACE_RE, ' ').trim();
}

/** Length as the limits count it: Unicode code points. */
export function countChars(text) {
  let n = 0;
  // eslint-disable-next-line no-unused-vars
  for (const _ of String(text ?? '')) n += 1;
  return n;
}

// Rule 4. Deliberately narrow: a name is only called a link when it ends in one of these endings, so «Mr.Beast»,
// «node.js» or «3.5» stay ordinary words.
const DOMAIN_ENDINGS = 'com|net|org|info|biz|gg|tv|io|me|ly|co|app|dev|xyz|link|site|online|store|shop|fm|cc|ai|gl|sa|ae|eg|kw|qa|bh|om|jo|iq|ru|uk|de|fr|tk|ml';
const LINK_RES = [
  /[a-z][a-z0-9+.-]{1,15}:\/\//i,                                           // scheme://
  /(?:^|[^a-z0-9])www\d{0,2}\.[^\s.]/i,                                     // www.
  new RegExp(`[^\\s./\\\\@]\\.(?:${DOMAIN_ENDINGS})(?![a-z0-9-])`, 'i'),    // name.com (also موقع.com)
  /(?:^|[^0-9.])(?:\d{1,3}\.){3}\d{1,3}(?![0-9.])/,                         // 192.168.1.1
];
/** True when the text carries a link. Looks through ZWNJ / ZWJ and full-width dots so they cannot hide one. */
export function hasLink(text) {
  const probe = String(text ?? '').replace(ZW_RE, '').replace(DOT_RE, '.').replace(SLASH_RE, '/');
  return LINK_RES.some((re) => re.test(probe));
}

/** A whole number from 20 to 400 (the default when `n` is not a number). */
export function clampMaxChars(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return ANSWER_LIMITS.maxCharsDefault;
  return Math.max(ANSWER_LIMITS.maxCharsMin, Math.min(ANSWER_LIMITS.maxCharsHard, Math.round(v)));
}

/**
 * One answer text against the rules. → `{ ok:true, text, count }` with the cleaned text ('' = no answer), or
 * `{ ok:false, code: 'not-text' | 'link' | 'too-long', text, count, max, en, ar }`. Nothing is ever cut to fit.
 */
export function checkText(input, maxChars = ANSWER_LIMITS.maxCharsDefault) {
  const max = clampMaxChars(maxChars);
  if (input !== undefined && input !== null && typeof input !== 'string') return { ok: false, text: '', count: 0, max, ...m('not-text') };
  const text = cleanText(input ?? '');
  const count = countChars(text);
  if (hasLink(text)) return { ok: false, text, count, max, ...m('link') };
  if (count > max) return { ok: false, text, count, max, ...m('too-long', '', { max, count }) };
  return { ok: true, text, count };
}

// ---------------------------------------------------------------------------------------------------------
// audio
// ---------------------------------------------------------------------------------------------------------
/** `audio/webm;codecs=opus` → `audio/webm` (lower case, parameters dropped); '' when there is none. */
export function baseMime(contentType) {
  return String(contentType ?? '').split(';')[0].trim().toLowerCase();
}

/**
 * What the first bytes say the file is: 'audio/webm' (EBML: WebM / Matroska), 'audio/ogg' (OggS), 'audio/mp4'
 * (`ftyp` box), 'audio/mpeg' (ID3 tag or an MPEG audio frame), 'audio/wav' (RIFF…WAVE) — or null.
 * `bytes`: a Uint8Array (or anything indexable) of at least the first 12 bytes.
 */
export function sniffAudio(bytes) {
  if (!bytes || bytes.length < 12) return null;
  const b = bytes;
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg';
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'audio/mp4';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x41 && b[10] === 0x56 && b[11] === 0x45) return 'audio/wav';
  if (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg';
  if (b[0] === 0xff && (b[1] & 0xe0) === 0xe0 && (b[1] & 0x06) !== 0 && (b[2] & 0xf0) !== 0xf0) return 'audio/mpeg';
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// token scopes
// ---------------------------------------------------------------------------------------------------------
/** 'answers  voices:write junk' → ['answers', 'voices:write'] (known scopes only, in the fixed order, no repeats). */
export function parseScopes(text) {
  const have = new Set((Array.isArray(text) ? text : String(text ?? '').split(/[\s,]+/)).map((s) => String(s).trim()));
  return TOKEN_SCOPES.filter((s) => have.has(s));
}
export const hasScope = (text, scope) => parseScopes(text).includes(scope);

// ---------------------------------------------------------------------------------------------------------
// messages (English + Arabic)
// ---------------------------------------------------------------------------------------------------------
const T = {
  // ---- text
  'not-text': ['The answer must be text.', 'الإجابة يجب أن تكون نصاً.'],
  link: ['Links are not accepted in an answer. Write names and words only.', 'لا تُقبل الروابط في الإجابة. اكتب أسماء وكلمات فقط.'],
  'too-long': (p) => [`The answer is too long: ${p.count} characters, the limit is ${p.max}.`, `الإجابة أطول من المسموح: ${p.count} حرفاً والحد ${p.max}.`],
  // ---- sheet
  'not-object': ['This is not an answer sheet (a JSON object is expected).', 'هذه ليست ورقة إجابات (المتوقع كائن JSON).'],
  'too-large': ['The answer sheet is larger than the allowed size.', 'ورقة الإجابات أكبر من الحجم المسموح.'],
  'schema-version': ['Unsupported schemaVersion — this reads schemaVersion 1.', 'إصدار الصيغة غير مدعوم — المقروء هو الإصدار 1.'],
  'show-id': ['showId is missing or not valid.', 'معرّف الحفل مفقود أو غير صالح.'],
  'show-mismatch': ['This sheet belongs to another show.', 'هذه الورقة تخص حفلاً آخر.'],
  'user-id-type': ['twitchUserId must be a JSON string (not a number).', 'معرّف مستخدم Twitch يجب أن يكون نصاً في JSON (وليس رقماً).'],
  'user-id': ['twitchUserId is missing or not a Twitch user id (digits only, as a string).', 'معرّف مستخدم Twitch مفقود أو غير صالح (أرقام فقط، كنص).'],
  login: ['twitchLogin is missing or not a Twitch login; the sheet is kept without one.', 'اسم الدخول في Twitch مفقود أو غير صالح؛ حُفظت الورقة بدونه.'],
  revision: ['revision must be a whole number from 1 upward.', 'رقم الإصدار يجب أن يكون عدداً صحيحاً يبدأ من 1.'],
  'updated-at': ['updatedAt is missing or not an ISO-8601 time with a zone.', 'وقت التحديث مفقود أو ليس بصيغة ISO-8601 مع منطقة زمنية.'],
  'voice-id': ['voiceId is not a voice id; the sheet is kept without a chosen voice.', 'معرّف الصوت غير صالح؛ حُفظت الورقة بدون صوت مختار.'],
  'answers-type': ['"answers" must be a list.', '"answers" يجب أن تكون قائمة.'],
  'too-many-answers': ['The sheet holds more answers than allowed.', 'في الورقة إجابات أكثر من المسموح.'],
  'withdrawn-content': ['A withdrawn sheet carries no login, voice or answers; what it carried was dropped.', 'الورقة المسحوبة لا تحمل اسماً ولا صوتاً ولا إجابات؛ أُسقط ما فيها.'],
  'answer-type': ['An answer is not an object; it was dropped.', 'إجابة ليست كائناً؛ أُسقطت.'],
  'answer-question': ['An answer has no valid questionId; it was dropped.', 'إجابة بلا معرّف سؤال صالح؛ أُسقطت.'],
  'answer-duplicate': ['Two answers to the same question; the later one was dropped.', 'إجابتان للسؤال نفسه؛ أُسقطت الثانية.'],
  'answer-text': ['An answer text breaks the text rules (not cleaned, a link, or over 400 characters); it was dropped.', 'نص إجابة يخالف قواعد النص (غير منظَّف أو فيه رابط أو أطول من 400 حرف)؛ أُسقط.'],
  'answer-empty': ['An answer with no text and no recording was dropped.', 'إجابة بلا نص ولا تسجيل أُسقطت.'],
  'answer-rev': ['questionRev is missing or not a whole number from 1 upward; 1 is used.', 'رقم نسخة السؤال مفقود أو غير صالح؛ استُخدم 1.'],
  recording: ['A recording reference is not valid (sha256, bytes, mime, durationMs); it was dropped.', 'مرجع تسجيل غير صالح؛ أُسقط.'],
  'unknown-field': (p) => [`Unknown field "${p.name}" was ignored.`, `الحقل غير المعروف «${p.name}» تم تجاهله.`],
  // ---- envelope
  'not-answers-data': ['This is not an awards-answers file.', 'هذا ليس ملف awards-answers.'],
  format: ['"format" must be "awards-answers".', '"format" يجب أن يكون "awards-answers".'],
  'sheets-type': ['"sheets" must be a list.', '"sheets" يجب أن تكون قائمة.'],
  'too-many-sheets': ['The file holds more sheets than allowed.', 'في الملف أوراق أكثر من المسموح.'],
  'bad-cursor': ['"next" is not a cursor; it was ignored.', '"next" ليس مؤشراً صالحاً؛ تم تجاهله.'],
  // ---- catalog
  'not-catalog': ['This is not an awards-answers-catalog.', 'هذا ليس كتالوج awards-answers-catalog.'],
  'questions-type': ['"questions" must be a list.', '"questions" يجب أن تكون قائمة.'],
  'voices-type': ['"voices" must be a list.', '"voices" يجب أن تكون قائمة.'],
  question: ['A question is not valid (id, kind, text, maxChars, status, rev); it was dropped.', 'سؤال غير صالح؛ أُسقط.'],
  'question-duplicate': ['Two questions with the same id; the later one was dropped.', 'سؤالان بالمعرّف نفسه؛ أُسقط الثاني.'],
  'stage-many': ['More than one question is marked "stage"; only the first keeps the mark.', 'أكثر من سؤال معلَّم «كلمة المسرح»؛ بقيت العلامة على الأول فقط.'],
  voice: ['A voice is not valid (voiceId, name); it was dropped.', 'صوت غير صالح؛ أُسقط.'],
  'voice-duplicate': ['Two voices with the same id; the later one was dropped.', 'صوتان بالمعرّف نفسه؛ أُسقط الثاني.'],
};
function m(code, path = '', params = {}) {
  const e = T[code];
  const pair = typeof e === 'function' ? e(params) : e || [code, code];
  return { code, path, en: pair[0], ar: pair[1] };
}
/** The message of a code, for the page and the Worker (`{ code, path, en, ar }`). */
export const answersMessage = (code, path = '', params = {}) => m(code, path, params);

function unknownFields(obj, known, path, warnings) {
  for (const k of Object.keys(obj)) if (!known.includes(k)) warnings.push(m('unknown-field', path, { name: safeName(k) }));
}

// ---------------------------------------------------------------------------------------------------------
// the sheet (one member's answers)
// ---------------------------------------------------------------------------------------------------------
const SHEET_KEYS = ['schemaVersion', 'showId', 'twitchUserId', 'twitchLogin', 'revision', 'updatedAt', 'withdrawn', 'voiceId', 'answers'];
const ANSWER_KEYS = ['questionId', 'questionRev', 'text', 'updatedAt', 'recording'];
const RECORDING_KEYS = ['sha256', 'bytes', 'mime', 'durationMs'];

/** A recording reference → its canonical copy, or null when it is not one. */
export function normRecording(r) {
  if (!isObj(r)) return null;
  if (typeof r.sha256 !== 'string' || !SHA256_RE.test(r.sha256)) return null;
  if (!Number.isInteger(r.bytes) || r.bytes < 1 || r.bytes > ANSWER_LIMITS.recordingMaxBytes) return null;
  if (!RECORDING_MIMES.includes(r.mime)) return null;
  const d = r.durationMs;
  if (!(d === null || d === undefined || (Number.isInteger(d) && d >= 0 && d <= ANSWER_LIMITS.recordingMaxMs + ANSWER_LIMITS.recordingSlackMs))) return null;
  return { sha256: r.sha256, bytes: r.bytes, mime: r.mime, durationMs: d ?? null };
}

/**
 * One sheet → `{ ok, sheet, errors, warnings, ident }`.
 *
 * The sheet that comes back is canonical — fixed key order, answers sorted by `questionId`, texts proven clean — so
 * `JSON.stringify(result.sheet)` of a sheet the website served is byte for byte the text it served.
 * Identity, revision and time problems refuse the sheet (errors). A single bad answer never does: it is dropped with a
 * warning and the rest stays. `opts`: `{ expectShowId, envelope, fixture }` (`fixture: true` also accepts the
 * non-numeric ids of local test data).
 */
export function validateSheet(input, opts = {}) {
  const errors = [], warnings = [];
  const ident = { showId: null, twitchUserId: null, twitchLogin: null, revision: null, withdrawn: false };
  const done = (sheet = null) => ({ ok: !errors.length && !!sheet, sheet: errors.length ? null : sheet, errors, warnings, ident });
  if (!isObj(input)) { errors.push(m('not-object')); return done(); }
  const env = isObj(opts.envelope) ? opts.envelope : {};

  const showId = input.showId;
  if (typeof showId !== 'string' || !SHOW_ID_RE.test(showId)) errors.push(m('show-id', 'showId'));
  else {
    ident.showId = showId;
    const want = (typeof env.showId === 'string' && env.showId) || opts.expectShowId || null;
    if (want && want !== showId) errors.push(m('show-mismatch', 'showId'));
  }
  const uid = input.twitchUserId;
  if (uid !== undefined && uid !== null && typeof uid !== 'string') errors.push(m('user-id-type', 'twitchUserId'));
  else if (typeof uid !== 'string' || !(TWITCH_USER_ID_RE.test(uid) || (opts.fixture && FIXTURE_USER_ID_RE.test(uid)))) errors.push(m('user-id', 'twitchUserId'));
  else ident.twitchUserId = uid;
  const revision = input.revision;
  if (!Number.isInteger(revision) || revision < 1 || revision > MAX_REVISION) errors.push(m('revision', 'revision'));
  else ident.revision = revision;
  if (input.schemaVersion !== ANSWERS_SCHEMA_VERSION) errors.push(m('schema-version', 'schemaVersion'));
  const updatedAt = canonicalTime(input.updatedAt);
  if (!updatedAt) errors.push(m('updated-at', 'updatedAt'));
  const withdrawn = input.withdrawn === true;
  ident.withdrawn = withdrawn;
  unknownFields(input, SHEET_KEYS, '', warnings);

  if (withdrawn) {
    // a tombstone: the identity and the revision, nothing else
    if ((typeof input.twitchLogin === 'string' && input.twitchLogin !== '') || (input.voiceId !== null && input.voiceId !== undefined) || (Array.isArray(input.answers) && input.answers.length)) warnings.push(m('withdrawn-content'));
    if (errors.length) return done();
    return done({ schemaVersion: ANSWERS_SCHEMA_VERSION, showId, twitchUserId: uid, twitchLogin: '', revision, updatedAt, withdrawn: true, voiceId: null, answers: [] });
  }

  let login = '';
  if (typeof input.twitchLogin === 'string' && TWITCH_LOGIN_RE.test(input.twitchLogin.trim().toLowerCase())) login = input.twitchLogin.trim().toLowerCase();
  else warnings.push(m('login', 'twitchLogin'));
  ident.twitchLogin = login || null;
  let voiceId = null;
  if (input.voiceId !== null && input.voiceId !== undefined) {
    if (typeof input.voiceId === 'string' && VOICE_ID_RE.test(input.voiceId)) voiceId = input.voiceId;
    else warnings.push(m('voice-id', 'voiceId'));
  }
  if (!Array.isArray(input.answers)) { errors.push(m('answers-type', 'answers')); return done(); }
  if (input.answers.length > ANSWER_LIMITS.answers) { errors.push(m('too-many-answers', 'answers')); return done(); }

  const seen = new Set();
  const answers = [];
  input.answers.forEach((a, i) => {
    const path = `answers[${i}]`;
    if (!isObj(a)) { warnings.push(m('answer-type', path)); return; }
    if (typeof a.questionId !== 'string' || !QUESTION_ID_RE.test(a.questionId)) { warnings.push(m('answer-question', path)); return; }
    if (seen.has(a.questionId)) { warnings.push(m('answer-duplicate', path)); return; }
    unknownFields(a, ANSWER_KEYS, path, warnings);
    let text = '';
    if (a.text !== undefined && a.text !== null) {
      if (typeof a.text !== 'string' || cleanText(a.text) !== a.text || hasLink(a.text) || countChars(a.text) > ANSWER_LIMITS.maxCharsHard) { warnings.push(m('answer-text', `${path}.text`)); return; }
      text = a.text;
    }
    let recording = null;
    if (a.recording !== undefined && a.recording !== null) {
      recording = normRecording(a.recording);
      if (!recording) warnings.push(m('recording', `${path}.recording`));
      else if (isObj(a.recording)) unknownFields(a.recording, RECORDING_KEYS, `${path}.recording`, warnings);
    }
    if (!text && !recording) { warnings.push(m('answer-empty', path)); return; }
    let questionRev = a.questionRev;
    if (!Number.isInteger(questionRev) || questionRev < 1 || questionRev > MAX_REVISION) { questionRev = 1; warnings.push(m('answer-rev', `${path}.questionRev`)); }
    seen.add(a.questionId);
    const out = { questionId: a.questionId, questionRev, text, updatedAt: canonicalTime(a.updatedAt) || updatedAt };
    if (recording) out.recording = recording;
    answers.push(out);
  });
  if (errors.length) return done();
  answers.sort((x, y) => (x.questionId < y.questionId ? -1 : x.questionId > y.questionId ? 1 : 0));
  const sheet = { schemaVersion: ANSWERS_SCHEMA_VERSION, showId, twitchUserId: uid, twitchLogin: login, revision, updatedAt, voiceId, answers };
  if (JSON.stringify(sheet).length > ANSWER_LIMITS.sheetChars) { errors.push(m('too-large')); return done(); }
  return done(sheet);
}

// ---------------------------------------------------------------------------------------------------------
// the catalog (what the hosts set up: ordered questions, voices, settings)
// ---------------------------------------------------------------------------------------------------------
const QUESTION_KEYS = ['id', 'kind', 'stage', 'text', 'hint', 'maxChars', 'allowRecording', 'position', 'status', 'rev', 'updatedAt'];
const VOICE_KEYS = ['voiceId', 'name', 'gender', 'note', 'position', 'enabled', 'sample', 'updatedAt'];
const SAMPLE_KEYS = ['sha256', 'bytes', 'mime'];
const CATALOG_KEYS = ['format', 'schemaVersion', 'showId', 'updatedAt', 'questions', 'voices', 'settings'];
const KIND_ORDER = { interview: 0, winner: 1 };

/** The fixed order of questions everywhere: interview questions first, then winner questions, each by `position`. */
export function compareQuestions(a, b) {
  return (KIND_ORDER[a.kind] - KIND_ORDER[b.kind]) || (a.position - b.position) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The catalog document → `{ ok, catalog, errors, warnings }`, canonical (fixed key order, questions and voices in
 * order). A bad question or voice is dropped with a warning; only a document that is not a catalog at all is an error.
 */
export function validateCatalog(input, opts = {}) {
  const errors = [], warnings = [];
  const done = (catalog = null) => ({ ok: !errors.length && !!catalog, catalog: errors.length ? null : catalog, errors, warnings });
  if (!isObj(input) || input.format !== ANSWERS_CATALOG_FORMAT) { errors.push(m('not-catalog')); return done(); }
  if (input.schemaVersion !== ANSWERS_SCHEMA_VERSION) { errors.push(m('schema-version', 'schemaVersion')); return done(); }
  if (typeof input.showId !== 'string' || !SHOW_ID_RE.test(input.showId)) { errors.push(m('show-id', 'showId')); return done(); }
  if (opts.expectShowId && opts.expectShowId !== input.showId) { errors.push(m('show-mismatch', 'showId')); return done(); }
  if (!Array.isArray(input.questions)) { errors.push(m('questions-type', 'questions')); return done(); }
  if (!Array.isArray(input.voices)) { errors.push(m('voices-type', 'voices')); return done(); }
  unknownFields(input, CATALOG_KEYS, 'catalog', warnings);

  const questions = [];
  const qSeen = new Set();
  let stageTaken = false;
  input.questions.forEach((q, i) => {
    const path = `questions[${i}]`;
    const text = isObj(q) && typeof q.text === 'string' ? q.text : '';
    if (!isObj(q) || typeof q.id !== 'string' || !QUESTION_ID_RE.test(q.id) || !QUESTION_KINDS.includes(q.kind) || !text || cleanText(text) !== text
      || countChars(text) > ANSWER_LIMITS.questionChars || !Number.isInteger(q.maxChars) || clampMaxChars(q.maxChars) !== q.maxChars
      || !QUESTION_STATUSES.includes(q.status) || !Number.isInteger(q.rev) || q.rev < 1) { warnings.push(m('question', path)); return; }
    if (qSeen.has(q.id)) { warnings.push(m('question-duplicate', path)); return; }
    qSeen.add(q.id);
    unknownFields(q, QUESTION_KEYS, path, warnings);
    let stage = q.kind === 'winner' && q.stage === true;
    if (stage && stageTaken) { stage = false; warnings.push(m('stage-many', path)); }
    if (stage) stageTaken = true;
    const hint = typeof q.hint === 'string' && cleanText(q.hint) === q.hint && countChars(q.hint) <= ANSWER_LIMITS.hintChars ? q.hint : '';
    questions.push({
      id: q.id, kind: q.kind, stage, text, hint, maxChars: q.maxChars, allowRecording: q.allowRecording !== false,
      position: Number.isInteger(q.position) ? q.position : i + 1, status: q.status, rev: q.rev, updatedAt: canonicalTime(q.updatedAt),
    });
  });
  questions.sort(compareQuestions);

  const voices = [];
  const vSeen = new Set();
  input.voices.forEach((v, i) => {
    const path = `voices[${i}]`;
    const name = isObj(v) && typeof v.name === 'string' ? v.name : '';
    if (!isObj(v) || typeof v.voiceId !== 'string' || !VOICE_ID_RE.test(v.voiceId) || !name || cleanText(name) !== name || countChars(name) > ANSWER_LIMITS.voiceNameChars) { warnings.push(m('voice', path)); return; }
    if (vSeen.has(v.voiceId)) { warnings.push(m('voice-duplicate', path)); return; }
    vSeen.add(v.voiceId);
    unknownFields(v, VOICE_KEYS, path, warnings);
    let sample = null;
    if (isObj(v.sample) && typeof v.sample.sha256 === 'string' && SHA256_RE.test(v.sample.sha256) && Number.isInteger(v.sample.bytes) && v.sample.bytes > 0
      && v.sample.bytes <= ANSWER_LIMITS.sampleMaxBytes && SAMPLE_MIMES.includes(v.sample.mime)) {
      sample = { sha256: v.sample.sha256, bytes: v.sample.bytes, mime: v.sample.mime };
      unknownFields(v.sample, SAMPLE_KEYS, `${path}.sample`, warnings);
    }
    voices.push({
      voiceId: v.voiceId, name, gender: VOICE_GENDERS.includes(v.gender) ? v.gender : null,
      note: typeof v.note === 'string' && cleanText(v.note) === v.note && countChars(v.note) <= ANSWER_LIMITS.voiceNoteChars ? v.note : '',
      position: Number.isInteger(v.position) ? v.position : i + 1, enabled: v.enabled !== false, sample, updatedAt: canonicalTime(v.updatedAt),
    });
  });
  voices.sort((a, b) => (a.position - b.position) || (a.voiceId < b.voiceId ? -1 : a.voiceId > b.voiceId ? 1 : 0));

  const s = isObj(input.settings) ? input.settings : {};
  const settings = { locked: s.locked === true, deadline: canonicalTime(s.deadline), recordingsEnabled: s.recordingsEnabled !== false };
  return done({ format: ANSWERS_CATALOG_FORMAT, schemaVersion: ANSWERS_SCHEMA_VERSION, showId: input.showId, updatedAt: canonicalTime(input.updatedAt), questions, voices, settings });
}

/** True when members can no longer change their sheets: the hosts locked them, or the deadline has passed. */
export function isLocked(settings, nowMs = Date.now()) {
  if (!isObj(settings)) return false;
  if (settings.locked === true) return true;
  const t = canonicalTime(settings.deadline);
  return !!t && nowMs >= Date.parse(t);
}

/**
 * "The system matches each question to its answers by itself": the answers of one sheet in the hosts' order.
 * → `[{ question, answer, changed }]` for every `open` / `closed` question of the catalog this member answered
 * (text and / or recording), interview questions first, then winner questions, each by position.
 * `changed` is true when the hosts reworded the question after the answer was saved (`answer.questionRev` is older
 * than `question.rev`). `opts.kinds`: e.g. `['interview']`; default both.
 */
export function orderedAnswers(catalog, sheet, opts = {}) {
  if (!isObj(catalog) || !Array.isArray(catalog.questions) || !isObj(sheet) || sheet.withdrawn === true || !Array.isArray(sheet.answers)) return [];
  const kinds = Array.isArray(opts.kinds) && opts.kinds.length ? opts.kinds : QUESTION_KINDS;
  const byId = new Map(sheet.answers.filter(isObj).map((a) => [a.questionId, a]));
  const out = [];
  for (const question of [...catalog.questions].filter(isObj).sort(compareQuestions)) {
    if (!LIVE_STATUSES.includes(question.status) || !kinds.includes(question.kind)) continue;
    const answer = byId.get(question.id);
    if (!answer || (!answer.text && !answer.recording)) continue;
    out.push({ question, answer, changed: Number.isInteger(answer.questionRev) && Number.isInteger(question.rev) && answer.questionRev < question.rev });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// envelope
// ---------------------------------------------------------------------------------------------------------
const ENVELOPE_KEYS = ['format', 'schemaVersion', 'showId', 'exportedAt', 'sheets', 'next', 'catalog', 'fixture'];

/**
 * An `awards-answers` envelope (one sheet, an API page, or the export file) or a bare sheet.
 * → `{ ok, kind:'envelope'|'sheet', envelope:{ schemaVersion, showId, exportedAt, next, fixture }, sheets:[raw…],
 *      catalog: raw | null, errors, warnings }`.
 * Nothing inside is validated here: pass each sheet to validateSheet with `{ envelope }`, the catalog (the export
 * file carries one) to validateCatalog.
 */
export function parseAnswersInput(json) {
  const errors = [], warnings = [];
  const envelope = { schemaVersion: null, showId: null, exportedAt: null, next: null, fixture: false };
  const out = (kind, sheets = [], catalog = null) => ({ ok: !errors.length, kind, envelope, sheets: errors.length ? [] : sheets, catalog: errors.length ? null : catalog, errors, warnings });
  if (!isObj(json)) { errors.push(m('not-answers-data')); return out(null); }
  if (own(json, 'format') || own(json, 'sheets')) {
    if (json.format !== ANSWERS_FORMAT) { errors.push(m('format', 'format')); return out('envelope'); }
    if (json.schemaVersion !== ANSWERS_SCHEMA_VERSION) { errors.push(m('schema-version', 'schemaVersion')); return out('envelope'); }
    if (!Array.isArray(json.sheets)) { errors.push(m('sheets-type', 'sheets')); return out('envelope'); }
    if (json.sheets.length > ANSWER_LIMITS.sheets) { errors.push(m('too-many-sheets', 'sheets')); return out('envelope'); }
    envelope.schemaVersion = ANSWERS_SCHEMA_VERSION;
    if (json.showId !== undefined && json.showId !== null) {
      if (typeof json.showId === 'string' && SHOW_ID_RE.test(json.showId)) envelope.showId = json.showId;
      else { errors.push(m('show-id', 'showId')); return out('envelope'); }
    }
    envelope.exportedAt = canonicalTime(json.exportedAt);
    if (json.next !== undefined && json.next !== null) {
      if (typeof json.next === 'string' && json.next.length > 0 && json.next.length <= ANSWER_LIMITS.cursorChars) envelope.next = json.next;
      else warnings.push(m('bad-cursor', 'next'));
    }
    envelope.fixture = json.fixture === true;
    unknownFields(json, ENVELOPE_KEYS, 'envelope', warnings);
    return out('envelope', json.sheets, isObj(json.catalog) ? json.catalog : null);
  }
  if (own(json, 'answers') || own(json, 'twitchUserId')) return out('sheet', [json]);
  errors.push(m('not-answers-data'));
  return out(null);
}
