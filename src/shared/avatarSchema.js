// Copied verbatim from the show application (the awards ll/src/shared/avatarSchema.js) so that the website
// validates and normalises records with exactly the code the Program uses. Do not edit here: re-copy instead.

// v4.1 (stream D): the published avatar record and its envelope (docs/v41/PROTOCOL_V41.md §4.1), validated and
// normalised against the avatar catalog (§4.2, written by stream C as program/assets/kit/catalog.json).
// The same contract is used by the app, by a portable export file and by the community website's read API
// (handoff/website/AVATAR_CONTRACT.md is the document for the website developer).
//
// Pure module: no Node / Electron imports, usable from main, renderer and tools. Its one import is the motion catalog
// (./motionCatalog.js, pure as well): `validateMovement` there is the only place that knows the movement ids.
//
// Rules enforced here
//   * `twitchUserId` is a STRING and the only identity; `twitchLogin` is display / lookup only.
//   * Every id must be an id of the catalog passed in, and compatible with the chosen body. An id is looked up by
//     exact string equality and the normalised record carries the CATALOG's copy of the id — nothing in a record
//     is ever treated as a path, a URL or a file name.
//   * Numbers are clamped to the catalog range (reported as a warning). Colours are `#rrggbb`; a colour slot with
//     `free: false` takes its palette only (the nearest palette colour is used, warning).
//   * Unknown fields and unknown morph names are dropped (warning). An asset id outside the catalog, or one that
//     does not fit the body, rejects the record (error). Headwear the outfit does not allow is left out (warning),
//     exactly as the Program would do.
//   * The result is canonical: all face morphs and all colour slots present, lower-case hex, fixed key order —
//     normalising a normalised record returns the same record.
//   * v4.8: the optional `movement` profile (how the character moves and speaks) is NEVER a reason to refuse a
//     record. What the motion catalog does not know is dropped with a warning; a record with nothing usable left
//     simply has no `movement` (the show then picks, as for every older record).
//
//   validateRecord(input, catalog, opts) → { ok, record, errors[], warnings[], ident }
//   parseAvatarInput(json)               → { ok, kind:'record'|'envelope'|'array', envelope, profiles[], errors[], warnings[] }
//   validateAppearance(appearance, catalog) → { ok, appearance, errors[], warnings[] }
//   normMovement(movement)               → { movement|null, warnings[] }   (never an error)
//   makeEnvelope({ catalogVersion, showId, profiles, next, exportedAt }) → the portable envelope
//   Every message is { code, path, en, ar } and can be shown as is in a validation summary.

import { validateMovement } from './motionCatalog.js';

export const AVATAR_FORMAT = 'awards-avatars';
export const AVATAR_SCHEMA_VERSION = 1;
export const LIMITS = Object.freeze({
  recordChars: 16 * 1024,        // one record, as JSON text
  fileBytes: 16 * 1024 * 1024,   // one import file / one sync response is far below this
  profiles: 5000,                // profiles in one envelope
  idChars: 64,
  accessories: 4,                // used when the catalog has no `limits.maxAccessories`
  faceKeys: 96,
  colorKeys: 16,
  cursorChars: 512,
});

export const SHOW_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
export const TWITCH_USER_ID_RE = /^[1-9][0-9]{0,19}$/;          // published identities: Twitch's numeric id, as a string
export const FIXTURE_USER_ID_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/; // local test fixtures only (e.g. demo_host, sim-sim_001)
export const TWITCH_LOGIN_RE = /^[a-z0-9_]{1,25}$/;
export const CATALOG_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,31}$/;
export const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const WIN_RESERVED_RE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_REVISION = 2147483647;

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** An id that can be looked up in a catalog: short, no separators, no dots in a row. */
export const isSafeId = (s) => typeof s === 'string' && SAFE_ID_RE.test(s) && !s.includes('..');
/** A name from the input, made harmless for a message (never used for anything else). */
const safeName = (k) => { const s = String(k).slice(0, 32); return /^[A-Za-z0-9_.-]+$/.test(s) ? s : '?'; };
export const isShowId = (s) => typeof s === 'string' && SHOW_ID_RE.test(s) && !WIN_RESERVED_RE.test(s);
export const isUserId = (s, { fixture = false } = {}) => typeof s === 'string' && (TWITCH_USER_ID_RE.test(s) || (fixture && FIXTURE_USER_ID_RE.test(s) && !WIN_RESERVED_RE.test(s)));

/** ISO-8601 with a time zone → canonical UTC string (`…Z`, milliseconds only when not zero), or null. */
export function canonicalTime(v) {
  if (typeof v !== 'string' || v.length > 40 || !ISO_RE.test(v)) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().replace('.000Z', 'Z');
}

/** JSON text with sorted keys: the same content always gives the same string (used for content hashes). */
export function stableStringify(v) {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (isObj(v)) return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

// ---------------------------------------------------------------------------------------------------------
// messages (English + Arabic)
// ---------------------------------------------------------------------------------------------------------
const PARTS = [
  ['appearance.clothing.outfit', 'Outfit', 'الزي'],
  ['appearance.clothing.headwear', 'Headwear', 'غطاء الرأس'],
  ['appearance.clothing', 'Clothing', 'الملابس'],
  ['appearance.accessories', 'Accessories', 'الإكسسوارات'],
  ['appearance.facialHair.color', 'Facial hair colour', 'لون اللحية'],
  ['appearance.facialHair', 'Facial hair', 'اللحية'],
  ['appearance.hair.color', 'Hair colour', 'لون الشعر'],
  ['appearance.hair', 'Hair', 'الشعر'],
  ['appearance.brows.color', 'Eyebrow colour', 'لون الحاجبين'],
  ['appearance.brows', 'Eyebrows', 'الحاجبان'],
  ['appearance.eyes', 'Eyes', 'العينان'],
  ['appearance.skin', 'Skin tone', 'لون البشرة'],
  ['appearance.face', 'Face shape', 'ملامح الوجه'],
  ['appearance.bodyMorphs', 'Body shape', 'شكل الجسم'],
  ['appearance.body', 'Body', 'الجسم'],
  ['appearance', 'Appearance', 'المظهر'],
  ['movement', 'Movement', 'الحركة والتعبير'],
  ['twitchUserId', 'Twitch user id', 'معرّف مستخدم Twitch'],
  ['twitchLogin', 'Twitch login', 'اسم الدخول في Twitch'],
  ['revision', 'Revision', 'رقم الإصدار'],
  ['updatedAt', 'Update time', 'وقت التحديث'],
  ['showId', 'Show id', 'معرّف الحفل'],
  ['catalogVersion', 'Catalog version', 'إصدار الكتالوج'],
  ['schemaVersion', 'Schema version', 'إصدار الصيغة'],
  ['profiles', 'Profiles', 'الملفات الشخصية'],
];
function part(path) {
  const p = String(path || '');
  for (const [prefix, en, ar] of PARTS) if (p === prefix || p.startsWith(`${prefix}.`) || p.startsWith(`${prefix}[`)) return { en, ar, rest: p.slice(prefix.length).replace(/^\./, '') };
  return { en: p || 'Record', ar: p || 'السجل', rest: '' };
}
const q = (s) => (s === null || s === undefined || s === '' ? '' : ` "${s}"`);
const qa = (s) => (s === null || s === undefined || s === '' ? '' : ` «${s}»`);
const T = {
  // ---- record / identity
  'not-object': ['This is not an avatar record (a JSON object is expected).', 'هذا ليس سجل شخصية (المتوقع كائن JSON).'],
  'too-large': ['The record is larger than the allowed size.', 'السجل أكبر من الحجم المسموح.'],
  'schema-version': (p) => [`Unsupported schemaVersion${q(p.value)} — this app reads schemaVersion ${AVATAR_SCHEMA_VERSION}.`, `إصدار الصيغة${qa(p.value)} غير مدعوم — التطبيق يقرأ الإصدار ${AVATAR_SCHEMA_VERSION}.`],
  'catalog-version': ['catalogVersion is missing or not a version string.', 'إصدار الكتالوج مفقود أو غير صالح.'],
  'show-id': ['showId is missing or not valid (lower-case letters, digits, "-" and "_").', 'معرّف الحفل مفقود أو غير صالح (أحرف إنجليزية صغيرة وأرقام و"-" و"_").'],
  'show-mismatch': (p) => [`This profile belongs to another show${q(p.got)} — expected${q(p.want)}.`, `هذا الملف يخص حفلاً آخر${qa(p.got)} — المتوقع${qa(p.want)}.`],
  'user-id-type': ['twitchUserId must be a JSON string (not a number): it is the identity and must not lose digits.', 'معرّف مستخدم Twitch يجب أن يكون نصاً في JSON (وليس رقماً) لأنه الهوية ولا يجوز أن يفقد أي خانة.'],
  'user-id': ['twitchUserId is missing or not a Twitch user id (digits only, as a string).', 'معرّف مستخدم Twitch مفقود أو غير صالح (أرقام فقط، كنص).'],
  'wrong-profile': ['The service answered with a different profile than the one requested.', 'أعادت الخدمة ملفاً شخصياً غير المطلوب.'],
  revision: ['revision must be a whole number from 1 upward.', 'رقم الإصدار يجب أن يكون عدداً صحيحاً يبدأ من 1.'],
  'catalog-unavailable': ['The avatar catalog of this app could not be read, so nothing can be validated.', 'تعذرت قراءة كتالوج الشخصيات في التطبيق، لذلك لا يمكن التحقق من أي ملف.'],
  // ---- appearance
  missing: (p) => [`${p.part.en}: required and missing.`, `${p.part.ar}: مطلوب وغير موجود.`],
  type: (p) => [`${p.part.en}${p.part.rest ? ` (${p.part.rest})` : ''}: wrong type — ${p.want} expected.`, `${p.part.ar}${p.part.rest ? ` (${p.part.rest})` : ''}: نوع غير صحيح — المتوقع ${p.wantAr || p.want}.`],
  'unsafe-id': (p) => [`${p.part.en}: the value is not a catalog id (paths, URLs and free text are never accepted).`, `${p.part.ar}: القيمة ليست معرّفاً من الكتالوج (لا تُقبل المسارات أو الروابط أو النص الحر).`],
  'unknown-id': (p) => [`${p.part.en}:${q(p.id)} is not in the avatar catalog.`, `${p.part.ar}:${qa(p.id)} غير موجود في كتالوج الشخصيات.`],
  incompatible: (p) => [`${p.part.en}:${q(p.id)} is not available for the body${q(p.body)}.`, `${p.part.ar}:${qa(p.id)} غير متاح للجسم${qa(p.body)}.`],
  'headwear-not-allowed': (p) => [`Headwear${q(p.id)} cannot be worn with the outfit${q(p.outfit)}; it was left out.`, `غطاء الرأس${qa(p.id)} لا يُلبس مع الزي${qa(p.outfit)}؛ تم حذفه.`],
  'unknown-morph': (p) => [`${p.part.en}: ${p.names.join(', ')} ${p.names.length > 1 ? 'are' : 'is'} not in the avatar catalog and ${p.names.length > 1 ? 'were' : 'was'} ignored.`, `${p.part.ar}: ${p.names.join('، ')} غير موجود في كتالوج الشخصيات وتم تجاهله.`],
  color: (p) => [`${p.part.en}${p.part.rest ? ` (${p.part.rest})` : ''}: a colour must be written as #rrggbb.`, `${p.part.ar}${p.part.rest ? ` (${p.part.rest})` : ''}: اللون يجب أن يُكتب بصيغة #rrggbb.`],
  number: (p) => [`${p.part.en}${p.part.rest ? ` (${p.part.rest})` : ''}: a finite number is expected.`, `${p.part.ar}${p.part.rest ? ` (${p.part.rest})` : ''}: المتوقع رقم محدود.`],
  'too-many': (p) => [`${p.part.en}: too many entries (maximum ${p.max}).`, `${p.part.ar}: عدد العناصر أكثر من المسموح (الحد ${p.max}).`],
  'accessory-conflict': (p) => [`Accessories${q(p.id)} and${q(p.other)} use the same place and cannot be worn together.`, `الإكسسواران${qa(p.id)} و${qa(p.other)} في الموضع نفسه ولا يُلبسان معاً.`],
  // ---- warnings
  clamped: (p) => [`${p.part.en} (${p.part.rest}): ${p.from} is outside ${p.min} … ${p.max}; ${p.to} is used.`, `${p.part.ar} (${p.part.rest}): القيمة ${p.from} خارج المدى ${p.min} … ${p.max}؛ استُخدمت ${p.to}.`],
  'unknown-field': (p) => [`Unknown field${p.names.length > 1 ? 's' : ''} ignored: ${p.names.join(', ')}${p.where ? ` (in ${p.where})` : ''}.`, `تم تجاهل ${p.names.length > 1 ? 'حقول غير معروفة' : 'حقل غير معروف'}: ${p.names.join('، ')}${p.where ? ` (في ${p.where})` : ''}.`],
  'unknown-color-slot': (p) => [`${p.part.en}: colour slot${q(p.slot)} does not exist for this item and was ignored.`, `${p.part.ar}: خانة اللون${qa(p.slot)} غير موجودة لهذا العنصر وتم تجاهلها.`],
  'color-snapped': (p) => [`${p.part.en} (${p.part.rest}): ${p.from} is not in the palette; the nearest colour ${p.to} is used.`, `${p.part.ar} (${p.part.rest}): اللون ${p.from} ليس ضمن الألوان المتاحة؛ استُخدم الأقرب ${p.to}.`],
  duplicate: (p) => [`Accessory${q(p.id)} is listed twice; the second one was ignored.`, `الإكسسوار${qa(p.id)} مكرر؛ تم تجاهل التكرار.`],
  login: ['twitchLogin is missing or not a Twitch login; the profile is kept without it (lookup by name will not find it).', 'اسم الدخول في Twitch مفقود أو غير صالح؛ حُفظ الملف بدونه (لن يظهر في البحث بالاسم).'],
  'updated-at': ['updatedAt is missing or not an ISO-8601 time with a zone; it was left out.', 'وقت التحديث مفقود أو ليس بصيغة ISO-8601 مع المنطقة الزمنية؛ تم حذفه.'],
  'catalog-version-mismatch': (p) => [`Made with catalog${q(p.got)}; this app has${q(p.want)}. The profile was checked against this app's catalog.`, `أُنشئ بكتالوج${qa(p.got)} والتطبيق يستخدم${qa(p.want)}. تم التحقق من الملف مقابل كتالوج التطبيق.`],
  // ---- movement (always warnings: a bad movement never costs somebody their avatar)
  'movement-type': ['Movement: an object is expected; it was left out and the show picks the movement.', 'الحركة والتعبير: المتوقع كائن؛ تم تجاهله وسيختار الحفل الحركة.'],
  'movement-version': (p) => [`Movement: unsupported version${q(p.value)}; it was left out and the show picks the movement.`, `الحركة والتعبير: الإصدار${qa(p.value)} غير مدعوم؛ تم تجاهله وسيختار الحفل الحركة.`],
  'movement-unknown-preset': ['Movement: the personality is not in the motion catalog and was ignored (the chosen movements are kept).', 'الحركة والتعبير: الشخصية غير موجودة في كتالوج الحركة وتم تجاهلها (الحركات المختارة باقية).'],
  'movement-unknown-id': (p) => [`Movement (${p.part.rest}): the id is not in the motion catalog and was ignored; the show picks for this moment.`, `الحركة والتعبير (${p.part.rest}): المعرّف غير موجود في كتالوج الحركة وتم تجاهله؛ سيختار الحفل لهذه اللحظة.`],
  'movement-unknown-field': (p) => [`Movement: ${p.count} unknown field${p.count > 1 ? 's' : ''} ignored.`, `الحركة والتعبير: تم تجاهل ${p.count > 1 ? `${p.count} حقول غير معروفة` : 'حقل غير معروف'}.`],
  inherited: (p) => [`${p.part.en} is missing in the record and was taken from the envelope.`, `${p.part.ar} غير موجود في السجل وأُخذ من الغلاف.`],
  // ---- envelope / file
  'not-avatar-data': ['This JSON is neither an avatar record nor an "awards-avatars" envelope.', 'هذا الملف ليس سجل شخصية ولا غلاف "awards-avatars".'],
  format: [`The envelope "format" must be "${AVATAR_FORMAT}".`, `قيمة "format" في الغلاف يجب أن تكون "${AVATAR_FORMAT}".`],
  'profiles-type': ['"profiles" must be a list of avatar records.', '"profiles" يجب أن تكون قائمة بسجلات الشخصيات.'],
  'too-many-profiles': (p) => [`Too many profiles in one file (maximum ${p.max}).`, `عدد الملفات الشخصية في ملف واحد أكثر من المسموح (الحد ${p.max}).`],
  'bare-array': ['A bare list of records was read; an "awards-avatars" envelope is the documented form.', 'تمت قراءة قائمة سجلات بدون غلاف؛ الصيغة الموثقة هي غلاف "awards-avatars".'],
  'bad-cursor': ['"next" is not a cursor string; it was ignored.', '"next" ليس مؤشر صفحة صالحاً؛ تم تجاهله.'],
  json: ['The file is not valid JSON.', 'الملف ليس JSON صالحاً.'],
  'file-missing': ['The file could not be read.', 'تعذرت قراءة الملف.'],
  'file-too-large': ['The file is larger than the allowed size.', 'الملف أكبر من الحجم المسموح.'],
  // ---- cache decisions
  'older-revision': (p) => [`Revision ${p.got} is older than the saved revision ${p.have}; the saved profile was kept.`, `الإصدار ${p.got} أقدم من الإصدار المحفوظ ${p.have}؛ تم الإبقاء على المحفوظ.`],
  'same-revision-different-content': (p) => [`Revision ${p.got} is already saved with a different appearance; the saved profile was kept. A changed profile must carry a higher revision.`, `الإصدار ${p.got} محفوظ مسبقاً بمظهر مختلف؛ تم الإبقاء على المحفوظ. أي تغيير يجب أن يحمل رقم إصدار أعلى.`],
  'published-profile-kept': ['A published profile is saved for this viewer; a test fixture does not replace it (remove the saved profile first).', 'يوجد ملف منشور محفوظ لهذا المشاهد؛ ملف الاختبار لا يستبدله (احذف المحفوظ أولاً).'],
  // ---- sync
  'no-endpoint': ['No avatar service address is set.', 'لم يُحدَّد عنوان خدمة الشخصيات.'],
  endpoint: ['The address must be an https:// URL without a user name, query or fragment (http:// only for this computer).', 'العنوان يجب أن يكون رابط https:// بدون اسم مستخدم أو استعلام (و http:// لهذا الجهاز فقط).'],
  'no-token': ['No read token is saved for this avatar service.', 'لا يوجد رمز قراءة محفوظ لخدمة الشخصيات هذه.'],
  token: ['This does not look like a read token.', 'هذا لا يبدو رمز قراءة صالحاً.'],
  'storage-unavailable': ['Windows protected storage is not available, so the read token was not saved. Import a file instead.', 'التخزين المحمي في ويندوز غير متاح، لذلك لم يُحفظ رمز القراءة. استخدم استيراد ملف بدلاً من ذلك.'],
  unauthorized: ['The avatar service refused the read token.', 'رفضت خدمة الشخصيات رمز القراءة.'],
  network: ['The avatar service cannot be reached. Saved profiles stay in use.', 'تعذر الوصول إلى خدمة الشخصيات. تبقى الملفات المحفوظة مستخدمة.'],
  timeout: ['The avatar service did not answer in time. Saved profiles stay in use.', 'لم تُجب خدمة الشخصيات في الوقت المحدد. تبقى الملفات المحفوظة مستخدمة.'],
  'bad-response': ['The avatar service sent an answer that is not valid avatar data.', 'أرسلت خدمة الشخصيات رداً ليس بيانات شخصيات صالحة.'],
  http: (p) => [`The avatar service answered with HTTP ${p.status}.`, `ردّت خدمة الشخصيات بالرمز HTTP ${p.status}.`],
  'not-found': ['No published profile for this viewer.', 'لا يوجد ملف منشور لهذا المشاهد.'],
  busy: ['A sync is already running.', 'توجد مزامنة قيد التنفيذ.'],
  aborted: ['The sync was stopped.', 'تم إيقاف المزامنة.'],
  'page-loop': ['The avatar service repeated a page cursor; the sync was stopped.', 'كررت خدمة الشخصيات مؤشر الصفحة؛ تم إيقاف المزامنة.'],
};
/** → { code, path, en, ar } */
export function message(code, path = '', params = {}) {
  const t = T[code];
  const p = { ...params, part: part(path) };
  const pair = typeof t === 'function' ? t(p) : t || [code, code];
  return { code, path: String(path || ''), en: pair[0], ar: pair[1] };
}
const m = message;

// ---------------------------------------------------------------------------------------------------------
// catalog index
// ---------------------------------------------------------------------------------------------------------
const INDEX = new WeakMap();
const SECTIONS = ['bodies', 'faceMorphs', 'skinTones', 'eyeColors', 'hairColors', 'brows', 'hair', 'facialHair', 'outfits', 'headwear', 'accessories'];

function indexSlots(list) {
  const out = [];
  for (const s of Array.isArray(list) ? list : []) {
    if (!isObj(s) || !isSafeId(s.id) || typeof s.default !== 'string' || !HEX_RE.test(s.default)) continue;
    if (out.some((x) => x.id === s.id)) continue;
    const palette = Array.isArray(s.palette) ? s.palette.filter((c) => typeof c === 'string' && HEX_RE.test(c)).map((c) => c.toLowerCase()) : null;
    const pal = palette && palette.length ? palette : null;
    out.push({ id: s.id, default: s.default.toLowerCase(), palette: pal, free: !pal || s.free === true });   // free:false (or no flag) + palette = palette only
  }
  return out;
}

/**
 * Lookup tables for a catalog object (memoised per object). `problems` lists what is wrong with the CATALOG
 * itself (missing sections, unusable entries): the app shows them, nothing is thrown.
 */
export function indexCatalog(catalog) {
  if (!isObj(catalog)) return { ok: false, version: null, problems: ['no catalog'], bodies: new Map(), bodyMorphs: new Map(), faceMorphs: new Map(), skinTones: new Map(), eyeColors: new Map(), hairColors: new Map(), brows: new Map(), hair: new Map(), facialHair: new Map(), outfits: new Map(), headwear: new Map(), accessories: new Map(), maxAccessories: LIMITS.accessories, raw: null };
  const hit = INDEX.get(catalog);
  if (hit) return hit;
  const problems = [];
  const ix = { ok: true, version: typeof catalog.catalogVersion === 'string' && CATALOG_VERSION_RE.test(catalog.catalogVersion) ? catalog.catalogVersion : null, problems, raw: catalog };
  if (!ix.version) problems.push('catalogVersion is missing or not valid');
  for (const sec of SECTIONS) {
    const map = new Map();
    const list = catalog[sec];
    if (!Array.isArray(list)) problems.push(`section "${sec}" is missing`);
    for (const it of Array.isArray(list) ? list : []) {
      if (!isObj(it) || !isSafeId(it.id)) { problems.push(`${sec}: an entry without a usable id was skipped`); continue; }
      if (map.has(it.id)) { problems.push(`${sec}: duplicate id ${it.id}`); continue; }
      const e = { id: it.id, label: isObj(it.label) ? { ar: String(it.label.ar ?? ''), en: String(it.label.en ?? '') } : null, bodies: Array.isArray(it.bodies) ? it.bodies.filter((b) => typeof b === 'string') : null };
      if (sec === 'bodies') { e.base = it.base === 'F' ? 'F' : it.base === 'M' ? 'M' : null; e.height = Number.isFinite(it.height) ? it.height : null; if (!e.base) problems.push(`bodies: ${it.id} has no base "M" | "F"`); }
      if (sec === 'faceMorphs') {
        if (![it.min, it.max, it.default].every(Number.isFinite) || !(it.min < it.max) || it.default < it.min || it.default > it.max) { problems.push(`faceMorphs: ${it.id} has no usable min / max / default and was skipped`); continue; }
        e.min = it.min; e.max = it.max; e.default = it.default;
      }
      if (sec === 'skinTones' || sec === 'eyeColors' || sec === 'hairColors') e.hex = typeof it.hex === 'string' && HEX_RE.test(it.hex) ? it.hex.toLowerCase() : null;
      if (sec === 'outfits' || sec === 'headwear' || sec === 'accessories') e.colorSlots = indexSlots(it.colorSlots);
      if (sec === 'outfits') e.allowsHeadwear = it.allowsHeadwear === false ? [] : Array.isArray(it.allowsHeadwear) ? it.allowsHeadwear.filter((x) => typeof x === 'string') : null; // null = any
      if (sec === 'accessories') e.slot = typeof it.slot === 'string' && it.slot ? it.slot.slice(0, 32) : null;
      map.set(it.id, e);
    }
    ix[sec] = map;
  }
  ix.bodyMorphs = new Map();   // optional section (stream C): continuous body controls on top of the body preset
  for (const it of Array.isArray(catalog.bodyMorphs) ? catalog.bodyMorphs : []) {
    if (!isObj(it) || !isSafeId(it.id) || ix.bodyMorphs.has(it.id)) { problems.push('bodyMorphs: an entry without a usable id was skipped'); continue; }
    if (![it.min, it.max].every(Number.isFinite) || !(it.min < it.max)) { problems.push(`bodyMorphs: ${it.id} has no usable min / max and was skipped`); continue; }
    ix.bodyMorphs.set(it.id, { id: it.id, label: isObj(it.label) ? { ar: String(it.label.ar ?? ''), en: String(it.label.en ?? '') } : null, min: it.min, max: it.max, unit: typeof it.unit === 'string' ? it.unit.slice(0, 8) : null });
  }
  const required = ['bodies', 'skinTones', 'eyeColors', 'hairColors', 'brows', 'hair', 'outfits'];
  for (const sec of required) if (!ix[sec].size) { ix.ok = false; if (Array.isArray(catalog[sec])) problems.push(`section "${sec}" is empty`); }
  if (!ix.version) ix.ok = false;
  const max = Number(catalog.limits?.maxAccessories);
  ix.maxAccessories = Number.isInteger(max) && max >= 0 && max <= 16 ? max : LIMITS.accessories;
  INDEX.set(catalog, ix);
  return ix;
}

const fits = (item, body) => !item.bodies || item.bodies.includes('*') || item.bodies.includes(body.id) || (!!body.base && item.bodies.includes(body.base));

// ---------------------------------------------------------------------------------------------------------
// appearance
// ---------------------------------------------------------------------------------------------------------
function unknownFields(obj, known, where, warnings) {
  const extra = Object.keys(obj).filter((k) => !known.includes(k));
  if (extra.length) warnings.push(m('unknown-field', where, { names: extra.slice(0, 8).map(safeName).concat(extra.length > 8 ? ['…'] : []), where }));
}
function pickId(map, value, path, errors, { body = null, required = true } = {}) {
  if (value === undefined || value === null) { if (required) errors.push(m('missing', path)); return null; }
  if (typeof value !== 'string') { errors.push(m('type', path, { want: 'a catalog id (string)', wantAr: 'معرّف من الكتالوج (نص)' })); return null; }
  if (!isSafeId(value)) { errors.push(m('unsafe-id', path)); return null; }
  const item = map.get(value);
  if (!item) { errors.push(m('unknown-id', path, { id: value })); return null; }
  if (body && !fits(item, body)) { errors.push(m('incompatible', path, { id: item.id, body: body.id })); return null; }
  return item;
}
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16), parseInt(hex.slice(3, 5), 16), parseInt(hex.slice(5, 7), 16)];
function nearest(hex, palette) {
  const [r, g, b] = rgb(hex);
  let best = palette[0], bd = Infinity;
  for (const c of palette) { const [x, y, z] = rgb(c); const d = (r - x) ** 2 + (g - y) ** 2 + (b - z) ** 2; if (d < bd) { bd = d; best = c; } }
  return best;
}
function normColors(input, slots, path, errors, warnings) {
  const out = {};
  for (const s of slots) out[s.id] = s.default;
  if (input === undefined || input === null) return out;
  if (!isObj(input)) { errors.push(m('type', path, { want: 'an object of colours', wantAr: 'كائن ألوان' })); return out; }
  const keys = Object.keys(input);
  if (keys.length > LIMITS.colorKeys) { errors.push(m('too-many', path, { max: LIMITS.colorKeys })); return out; }
  for (const k of keys) if (!slots.some((s) => s.id === k)) warnings.push(m('unknown-color-slot', path, { slot: safeName(k) }));
  for (const s of slots) {
    if (!own(input, s.id) || input[s.id] === null || input[s.id] === undefined) continue;
    const v = input[s.id];
    if (typeof v !== 'string' || !HEX_RE.test(v)) { errors.push(m('color', `${path}.${s.id}`)); continue; }
    let hex = v.toLowerCase();
    if (!s.free && !s.palette.includes(hex)) { const to = nearest(hex, s.palette); warnings.push(m('color-snapped', `${path}.${s.id}`, { from: hex, to })); hex = to; }
    out[s.id] = hex;
  }
  return out;
}
/** `{ id, colors }` of an outfit / headwear / accessory → canonical, or null (the error is already recorded). */
function normItem(map, value, path, errors, warnings, body, required) {
  if (value === undefined || value === null) { if (required) errors.push(m('missing', path)); return null; }
  if (!isObj(value)) { errors.push(m('type', path, { want: 'an object { id, colors }', wantAr: 'كائن { id, colors }' })); return null; }
  unknownFields(value, ['id', 'colors'], path, warnings);
  const item = pickId(map, value.id, `${path}.id`, errors, { body });
  if (!item) return null;
  return { item, out: { id: item.id, colors: normColors(value.colors, item.colorSlots || [], `${path}.colors`, errors, warnings) } };
}
function styleColor(value, styles, colors, path, errors, warnings, body, required) {
  if (value === undefined || value === null) { if (required) errors.push(m('missing', path)); return null; }
  if (!isObj(value)) { errors.push(m('type', path, { want: 'an object { style, color }', wantAr: 'كائن { style, color }' })); return null; }
  unknownFields(value, ['style', 'color'], path, warnings);
  const style = pickId(styles, value.style, `${path}.style`, errors, { body });
  const color = pickId(colors, value.color, `${path}.color`, errors);
  return style && color ? { style: style.id, color: color.id } : null;
}

/** One bounded number: finite or an error; clamped (warning) and rounded to three decimals. */
function bounded(v, def, path, errors, warnings) {
  if (typeof v !== 'number' || !Number.isFinite(v)) { errors.push(m('number', path)); return undefined; }
  const c = Math.min(def.max, Math.max(def.min, v));
  if (c !== v) warnings.push(m('clamped', path, { from: Number(v.toPrecision(6)), to: c, min: def.min, max: def.max }));
  const r = Math.round(c * 1000) / 1000;
  return Object.is(r, -0) ? 0 : r;
}
/** Names in a morph object that the catalog does not have: dropped, reported once. → false when the object is unusable. */
function morphKeys(obj, known, path, errors, warnings) {
  const keys = Object.keys(obj);
  if (keys.length > LIMITS.faceKeys) { errors.push(m('too-many', path, { max: LIMITS.faceKeys })); return false; }
  const extra = keys.filter((k) => !known.has(k));
  if (extra.length) warnings.push(m('unknown-morph', path, { names: extra.slice(0, 8).map(safeName).concat(extra.length > 8 ? ['…'] : []) }));
  return true;
}

function normAppearance(a, cat, errors, warnings) {
  const P = 'appearance';
  if (a === undefined || a === null) { errors.push(m('missing', P)); return null; }
  if (!isObj(a)) { errors.push(m('type', P, { want: 'an object', wantAr: 'كائن' })); return null; }
  const before = errors.length;
  unknownFields(a, ['body', 'bodyMorphs', 'face', 'skin', 'eyes', 'brows', 'hair', 'facialHair', 'clothing', 'accessories'], P, warnings);
  const body = pickId(cat.bodies, a.body, `${P}.body`, errors);
  // Without a known body nothing else can be checked for compatibility: report the body and stop there.
  if (!body) return null;
  const out = { body: body.id };

  // body shape on top of the preset: optional, only the values that were given (absent = the body preset)
  if (a.bodyMorphs !== undefined && a.bodyMorphs !== null) {
    if (!isObj(a.bodyMorphs)) errors.push(m('type', `${P}.bodyMorphs`, { want: 'an object of numbers', wantAr: 'كائن أرقام' }));
    else if (morphKeys(a.bodyMorphs, cat.bodyMorphs, `${P}.bodyMorphs`, errors, warnings)) {
      const bm = {};
      for (const def of cat.bodyMorphs.values()) {
        const v = own(a.bodyMorphs, def.id) ? a.bodyMorphs[def.id] : undefined;
        if (v === undefined || v === null) continue;
        const n = bounded(v, def, `${P}.bodyMorphs.${def.id}`, errors, warnings);
        if (n !== undefined) bm[def.id] = n;
      }
      if (Object.keys(bm).length) out.bodyMorphs = bm;
    }
  }

  // face: bounded morphs, every catalog morph present in the result
  out.face = {};
  const face = a.face === undefined || a.face === null ? {} : a.face;
  if (!isObj(face)) errors.push(m('type', `${P}.face`, { want: 'an object of numbers', wantAr: 'كائن أرقام' }));
  else if (morphKeys(face, cat.faceMorphs, `${P}.face`, errors, warnings)) {
    for (const fm of cat.faceMorphs.values()) {
      const v = own(face, fm.id) ? face[fm.id] : undefined;
      if (v === undefined || v === null) { out.face[fm.id] = fm.default; continue; }
      const n = bounded(v, fm, `${P}.face.${fm.id}`, errors, warnings);
      if (n !== undefined) out.face[fm.id] = n;
    }
  }

  const skin = pickId(cat.skinTones, a.skin, `${P}.skin`, errors);
  if (skin) out.skin = skin.id;

  if (a.eyes === undefined || a.eyes === null) errors.push(m('missing', `${P}.eyes`));
  else if (!isObj(a.eyes)) errors.push(m('type', `${P}.eyes`, { want: 'an object { color }', wantAr: 'كائن { color }' }));
  else {
    unknownFields(a.eyes, ['color'], `${P}.eyes`, warnings);
    const eye = pickId(cat.eyeColors, a.eyes.color, `${P}.eyes.color`, errors);
    if (eye) out.eyes = { color: eye.id };
  }

  const brows = styleColor(a.brows, cat.brows, cat.hairColors, `${P}.brows`, errors, warnings, body, true);
  if (brows) out.brows = brows;
  const hair = styleColor(a.hair, cat.hair, cat.hairColors, `${P}.hair`, errors, warnings, body, true);
  if (hair) out.hair = hair;
  const fh = styleColor(a.facialHair, cat.facialHair, cat.hairColors, `${P}.facialHair`, errors, warnings, body, false);
  if (fh) out.facialHair = fh;

  // clothing
  if (a.clothing === undefined || a.clothing === null) errors.push(m('missing', `${P}.clothing`));
  else if (!isObj(a.clothing)) errors.push(m('type', `${P}.clothing`, { want: 'an object { outfit, headwear? }', wantAr: 'كائن { outfit, headwear? }' }));
  else {
    unknownFields(a.clothing, ['outfit', 'headwear'], `${P}.clothing`, warnings);
    out.clothing = {};
    const outfit = normItem(cat.outfits, a.clothing.outfit, `${P}.clothing.outfit`, errors, warnings, body, true);
    if (outfit) out.clothing.outfit = outfit.out;
    const hw = normItem(cat.headwear, a.clothing.headwear, `${P}.clothing.headwear`, errors, warnings, body, false);
    if (hw) {
      const allowed = outfit?.item.allowsHeadwear;
      if (outfit && allowed && !allowed.includes('*') && !allowed.includes(hw.item.id)) warnings.push(m('headwear-not-allowed', `${P}.clothing.headwear.id`, { id: hw.item.id, outfit: outfit.item.id }));
      else out.clothing.headwear = hw.out;
    }
  }

  // accessories
  out.accessories = [];
  if (a.accessories !== undefined && a.accessories !== null) {
    if (!Array.isArray(a.accessories)) errors.push(m('type', `${P}.accessories`, { want: 'a list', wantAr: 'قائمة' }));
    else if (a.accessories.length > Math.max(cat.maxAccessories, 0) + 8) errors.push(m('too-many', `${P}.accessories`, { max: cat.maxAccessories }));
    else {
      const seen = new Map(), slots = new Map();
      a.accessories.forEach((raw, i) => {
        const r = normItem(cat.accessories, raw, `${P}.accessories[${i}]`, errors, warnings, body, true);
        if (!r) return;
        if (seen.has(r.item.id)) { warnings.push(m('duplicate', `${P}.accessories[${i}]`, { id: r.item.id })); return; }
        if (r.item.slot && slots.has(r.item.slot)) { errors.push(m('accessory-conflict', `${P}.accessories[${i}]`, { id: r.item.id, other: slots.get(r.item.slot) })); return; }
        seen.set(r.item.id, true);
        if (r.item.slot) slots.set(r.item.slot, r.item.id);
        out.accessories.push(r.out);
      });
      if (out.accessories.length > cat.maxAccessories) errors.push(m('too-many', `${P}.accessories`, { max: cat.maxAccessories }));
    }
  }
  return errors.length > before ? null : out;
}

/** Validate an appearance on its own (catalog defaults, the lead's `guest.character.avatar`). */
export function validateAppearance(appearance, catalog) {
  const errors = [], warnings = [];
  const cat = indexCatalog(catalog);
  if (!cat.ok) return { ok: false, appearance: null, errors: [m('catalog-unavailable')], warnings };
  const out = normAppearance(appearance, cat, errors, warnings);
  return { ok: !!out && !errors.length, appearance: errors.length ? null : out, errors, warnings };
}

/** The catalog's default appearance for a base ('M' | 'F'), normalised. Null when the catalog has none that validates. */
export function defaultAppearance(catalog, base = 'M') {
  const d = isObj(catalog?.defaults) ? catalog.defaults[base === 'F' ? 'F' : 'M'] : null;
  const r = validateAppearance(isObj(d) && isObj(d.appearance) ? d.appearance : d, catalog);
  return r.ok ? r.appearance : null;
}

// ---------------------------------------------------------------------------------------------------------
// movement (v4.8)
// ---------------------------------------------------------------------------------------------------------
/**
 * The optional movement profile of a record (any JSON) → `{ movement, warnings }`. Never an error.
 * `movement` is canonical (`{ version, preset?, <slot>: id … }` in the catalog's slot order, known ids only) or null
 * when nothing usable is left. The ids live in ./motionCatalog.js; here its findings only become { code, path, en, ar }.
 */
export function normMovement(input) {
  const r = validateMovement(input);
  const warnings = r.warnings.map((w) => {
    const path = w.slot ? `movement.${w.slot}` : w.code === 'movement-version' ? 'movement.version' : w.code === 'movement-unknown-preset' ? 'movement.preset' : 'movement';
    return m(w.code, path, { value: w.code === 'movement-version' ? (w.value ?? '') : '', count: w.code === 'movement-unknown-field' ? w.value : 0 });
  });
  return { movement: r.movement, warnings };
}

// ---------------------------------------------------------------------------------------------------------
// record
// ---------------------------------------------------------------------------------------------------------
const RECORD_KEYS = ['schemaVersion', 'catalogVersion', 'showId', 'twitchUserId', 'twitchLogin', 'revision', 'updatedAt', 'appearance', 'movement'];

/**
 * @param {*} input        one published avatar record (parsed JSON)
 * @param {object} catalog the avatar catalog object (§4.2)
 * @param {object} [opts]
 * @param {object} [opts.envelope]      header of the envelope the record came in: schemaVersion / catalogVersion / showId
 *                                      are taken from it when the record does not carry them (warning)
 * @param {string} [opts.expectShowId]  reject a record of any other show
 * @param {boolean} [opts.fixture]      also allow a non-numeric test id (FIXTURE_USER_ID_RE): local fixtures only
 * @returns {{ ok:boolean, record:object|null, errors:object[], warnings:object[], ident:{showId,twitchUserId,twitchLogin,revision} }}
 *          `ident` is what could be read safely for the summary, also when the record is rejected.
 */
export function validateRecord(input, catalog, opts = {}) {
  const errors = [], warnings = [];
  const ident = { showId: null, twitchUserId: null, twitchLogin: null, revision: null };
  const done = (record = null) => ({ ok: !!record && !errors.length, record: errors.length ? null : record, errors, warnings, ident });
  if (!isObj(input)) { errors.push(m('not-object')); return done(); }
  let size = Infinity;
  try { size = JSON.stringify(input).length; } catch {}
  const env = isObj(opts.envelope) ? opts.envelope : {};
  const take = (key) => {
    if (input[key] !== undefined && input[key] !== null) return input[key];
    if (env[key] !== undefined && env[key] !== null) { warnings.push(m('inherited', key)); return env[key]; }
    return undefined;
  };

  // identity first: it is reported even when the rest is refused
  const showId = take('showId');
  if (!isShowId(showId)) errors.push(m('show-id', 'showId'));
  else {
    ident.showId = showId;
    if (isShowId(env.showId) && env.showId !== showId) errors.push(m('show-mismatch', 'showId', { got: showId, want: env.showId }));
    else if (opts.expectShowId && showId !== opts.expectShowId) errors.push(m('show-mismatch', 'showId', { got: showId, want: isShowId(opts.expectShowId) ? opts.expectShowId : '' }));
  }
  const uidRaw = input.twitchUserId;
  if (uidRaw !== undefined && uidRaw !== null && typeof uidRaw !== 'string') errors.push(m('user-id-type', 'twitchUserId'));
  else if (!isUserId(uidRaw, { fixture: !!opts.fixture })) errors.push(m('user-id', 'twitchUserId'));
  else ident.twitchUserId = uidRaw;
  let login = '';
  if (typeof input.twitchLogin === 'string' && TWITCH_LOGIN_RE.test(input.twitchLogin.trim().toLowerCase())) login = input.twitchLogin.trim().toLowerCase();
  else warnings.push(m('login', 'twitchLogin'));
  ident.twitchLogin = login || null;
  const revision = input.revision;
  if (!Number.isInteger(revision) || revision < 1 || revision > MAX_REVISION) errors.push(m('revision', 'revision'));
  else ident.revision = revision;

  if (size > LIMITS.recordChars) { errors.push(m('too-large')); return done(); }
  unknownFields(input, RECORD_KEYS, '', warnings);

  const sv = take('schemaVersion');
  if (sv !== AVATAR_SCHEMA_VERSION) errors.push(m('schema-version', 'schemaVersion', { value: typeof sv === 'number' && Number.isFinite(sv) ? sv : '' }));
  const cv = take('catalogVersion');
  const cvOk = typeof cv === 'string' && CATALOG_VERSION_RE.test(cv);
  if (!cvOk) errors.push(m('catalog-version', 'catalogVersion'));

  const cat = indexCatalog(catalog);
  if (!cat.ok) { errors.push(m('catalog-unavailable')); return done(); }
  if (cvOk && cv !== cat.version) warnings.push(m('catalog-version-mismatch', 'catalogVersion', { got: cv, want: cat.version }));

  let updatedAt = null;
  if (input.updatedAt !== undefined && input.updatedAt !== null) updatedAt = canonicalTime(input.updatedAt);
  if (!updatedAt) warnings.push(m('updated-at', 'updatedAt'));

  const appearance = normAppearance(input.appearance, cat, errors, warnings);
  // the movement profile: optional, never an error; the key exists in the result only when something valid is left
  const mv = normMovement(input.movement);
  warnings.push(...mv.warnings);
  if (errors.length || !appearance) return done();
  const record = { schemaVersion: AVATAR_SCHEMA_VERSION, catalogVersion: cv, showId, twitchUserId: uidRaw, twitchLogin: login, revision };
  if (updatedAt) record.updatedAt = updatedAt;
  record.appearance = appearance;
  if (mv.movement) record.movement = mv.movement;
  return done(record);
}

// ---------------------------------------------------------------------------------------------------------
// envelope
// ---------------------------------------------------------------------------------------------------------
const ENVELOPE_KEYS = ['format', 'schemaVersion', 'catalogVersion', 'showId', 'exportedAt', 'profiles', 'next', 'fixture'];

/**
 * Accepts a bare record, an `awards-avatars` envelope (one profile or a batch) or — leniently — a bare list.
 * → `{ ok, kind, envelope:{ schemaVersion, catalogVersion, showId, exportedAt, next, fixture }, profiles:[raw…], errors, warnings }`.
 * The records are NOT validated here: pass each one to validateRecord with `{ envelope }`.
 */
export function parseAvatarInput(json) {
  const errors = [], warnings = [];
  const envelope = { schemaVersion: null, catalogVersion: null, showId: null, exportedAt: null, next: null, fixture: false };
  const out = (kind, profiles = []) => ({ ok: !errors.length, kind, envelope, profiles: errors.length ? [] : profiles, errors, warnings });
  if (Array.isArray(json)) {
    if (json.length > LIMITS.profiles) { errors.push(m('too-many-profiles', 'profiles', { max: LIMITS.profiles })); return out('array'); }
    warnings.push(m('bare-array'));
    return out('array', json);
  }
  if (!isObj(json)) { errors.push(m('not-avatar-data')); return out(null); }
  if (own(json, 'format') || own(json, 'profiles')) {
    if (json.format !== AVATAR_FORMAT) { errors.push(m('format', 'format')); return out('envelope'); }
    if (json.schemaVersion !== AVATAR_SCHEMA_VERSION) { errors.push(m('schema-version', 'schemaVersion', { value: typeof json.schemaVersion === 'number' && Number.isFinite(json.schemaVersion) ? json.schemaVersion : '' })); return out('envelope'); }
    if (!Array.isArray(json.profiles)) { errors.push(m('profiles-type', 'profiles')); return out('envelope'); }
    if (json.profiles.length > LIMITS.profiles) { errors.push(m('too-many-profiles', 'profiles', { max: LIMITS.profiles })); return out('envelope'); }
    envelope.schemaVersion = AVATAR_SCHEMA_VERSION;
    if (json.showId !== undefined && json.showId !== null) { if (isShowId(json.showId)) envelope.showId = json.showId; else { errors.push(m('show-id', 'showId')); return out('envelope'); } }
    if (typeof json.catalogVersion === 'string' && CATALOG_VERSION_RE.test(json.catalogVersion)) envelope.catalogVersion = json.catalogVersion;
    envelope.exportedAt = canonicalTime(json.exportedAt);
    if (json.next !== undefined && json.next !== null) { if (typeof json.next === 'string' && json.next.length > 0 && json.next.length <= LIMITS.cursorChars) envelope.next = json.next; else warnings.push(m('bad-cursor', 'next')); }
    envelope.fixture = json.fixture === true;
    unknownFields(json, ENVELOPE_KEYS, 'envelope', warnings);
    return out('envelope', json.profiles);
  }
  if (own(json, 'appearance') || own(json, 'twitchUserId')) return out('record', [json]);
  errors.push(m('not-avatar-data'));
  return out(null);
}

/** The portable envelope: exactly what a file export and the service's batch endpoint carry. */
export function makeEnvelope({ catalogVersion, showId, profiles = [], next = null, exportedAt = null } = {}) {
  return {
    format: AVATAR_FORMAT, schemaVersion: AVATAR_SCHEMA_VERSION, catalogVersion: catalogVersion ?? null, showId: showId ?? null,
    exportedAt: canonicalTime(exportedAt) || new Date().toISOString().replace('.000Z', 'Z'),
    profiles, next: next ?? null,
  };
}

// ---------------------------------------------------------------------------------------------------------
// for the visual summary
// ---------------------------------------------------------------------------------------------------------
/**
 * A normalised record → rows for a visual summary: `[{ part, en, ar, id, label:{ar,en}|null, hex?, colors? }]`
 * (labels and swatch colours come from the catalog; `colors` are the record's own slot colours).
 */
export function summarizeAppearance(record, catalog) {
  const cat = indexCatalog(catalog);
  const a = record?.appearance;
  if (!cat.ok || !isObj(a)) return [];
  const rows = [];
  const row = (path, map, id, extra = {}) => { const it = map.get(id); const p = part(path); rows.push({ part: path, en: p.en, ar: p.ar, id: it?.id ?? null, label: it?.label ?? null, ...(it?.hex ? { hex: it.hex } : {}), ...extra }); };
  row('appearance.body', cat.bodies, a.body);
  if (a.bodyMorphs) rows.push({ part: 'appearance.bodyMorphs', en: 'Body shape', ar: 'شكل الجسم', id: null, label: null, values: { ...a.bodyMorphs } });
  row('appearance.skin', cat.skinTones, a.skin);
  row('appearance.eyes', cat.eyeColors, a.eyes?.color);
  row('appearance.brows', cat.brows, a.brows?.style, { colorId: a.brows?.color, colorHex: cat.hairColors.get(a.brows?.color)?.hex ?? null });
  row('appearance.hair', cat.hair, a.hair?.style, { colorId: a.hair?.color, colorHex: cat.hairColors.get(a.hair?.color)?.hex ?? null });
  if (a.facialHair) row('appearance.facialHair', cat.facialHair, a.facialHair.style, { colorId: a.facialHair.color, colorHex: cat.hairColors.get(a.facialHair.color)?.hex ?? null });
  if (a.clothing?.outfit) row('appearance.clothing.outfit', cat.outfits, a.clothing.outfit.id, { colors: { ...a.clothing.outfit.colors } });
  if (a.clothing?.headwear) row('appearance.clothing.headwear', cat.headwear, a.clothing.headwear.id, { colors: { ...a.clothing.headwear.colors } });
  for (const acc of a.accessories || []) row('appearance.accessories', cat.accessories, acc.id, { colors: { ...acc.colors } });
  const face = Object.entries(a.face || {}).filter(([k, v]) => cat.faceMorphs.has(k) && v !== cat.faceMorphs.get(k).default).length;
  rows.push({ part: 'appearance.face', en: 'Face shape', ar: 'ملامح الوجه', id: null, label: { en: `${face} adjusted`, ar: `${face} تعديل` }, adjusted: face });
  return rows;
}
