// «الأداء الصوتي» — ElevenLabs audio tags in an answer, written the easy way in Arabic.
//
// A member (or a host) writes «يا معاذ، [ضحكة] للحين ما فتحت الظرف؟». What goes to ElevenLabs is
// "يا معاذ، [laughs] للحين ما فتحت الظرف؟" — with a model that follows audio tags (AUDIO_TAG_MODELS).
// The same file is meant to run in the website (the editor, «تجربة الصوت») and in the show application (the
// real generation, captions, the Windows voice): pure functions, no imports, nothing here talks to anybody.
//
//   AUDIO_TAGS                         the performances that exist: { id, eleven, ar, en, names[] }
//   AUDIO_TAG_MODELS                   ElevenLabs model ids that follow audio tags (first = the default)
//   scanTags(text)                     → [{ start, end, raw, inner, tag | null }] every bracketed piece, in order
//   toDisplay(text, lang = 'ar')       → the text with every KNOWN tag written the one right way: [ضحكة] / [laughs]
//   toEleven(text)                     → { text, used: [id…], unknown: [raw…] } what is sent to a tag-following model
//   stripTags(text)                    → the words only (captions, lip sync, the Windows voice, models without tags)
//   tagLabel(id, lang)
//
// Recognising a tag. Inside the brackets, a name of the list (Arabic or English) — or a near miss of one: one typing
// slip in a short word, two in a word of six letters or more, a swap of two neighbours counting as one slip. So
// `[laguth[` (letters swapped, the wrong closing bracket) is «ضحكة». A properly bracketed piece that is no known
// tag is "unknown": it is reported, never sent, never spoken. A piece with a wrong bracket is touched only when it
// is a known tag; otherwise it is ordinary text.

export const AUDIO_TAGS = Object.freeze([
  Object.freeze({ id: 'laughs', eleven: 'laughs', ar: 'ضحكة', en: 'laughs',
    names: Object.freeze(['laughs', 'laugh', 'laughing', 'laughter', 'ضحكة', 'ضحك', 'يضحك', 'بضحكة', 'ضاحكا', 'ضحكات']) }),
  Object.freeze({ id: 'whispers', eleven: 'whispers', ar: 'بهمس', en: 'whispers',
    names: Object.freeze(['whispers', 'whisper', 'whispering', 'بهمس', 'همس', 'يهمس', 'همسا', 'هامسا']) }),
  Object.freeze({ id: 'calm', eleven: 'calm', ar: 'بهدوء', en: 'calm',
    names: Object.freeze(['calm', 'calmly', 'بهدوء', 'هدوء', 'هادئ', 'هادئا', 'بنبرة هادئة']) }),
]);

/** Model ids that follow audio tags, as ElevenLabs' documentation names them (read 2026-12-25). */
export const AUDIO_TAG_MODELS = Object.freeze(['eleven_v4', 'eleven_v3']);
export const followsAudioTags = (modelId) => AUDIO_TAG_MODELS.includes(modelId);

const LANGS = ['ar', 'en'];
export const tagLabel = (id, lang = 'ar') => { const t = AUDIO_TAGS.find((x) => x.id === id); return t ? t[LANGS.includes(lang) ? lang : 'ar'] : ''; };

/** Letters only, the way a hurried hand writes them: no marks, no tatweel, ة = ه, أ إ آ = ا, ى = ي, ؤ = و, ئ = ي, no ء, lower case. */
function fold(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي').replace(/ء/g, '')
    .replace(/[\s_\-.،,:;!?'"«»]+/g, ' ').trim();
}

/** Slips between two words: a missing, extra or wrong letter is one; two neighbours swapped is one. */
function slips(a, b) {
  const x = [...a], y = [...b], n = x.length, m = y.length;
  if (Math.abs(n - m) > 2) return 9;
  let prev2 = null, prev = Array.from({ length: m + 1 }, (_, j) => j);
  for (let i = 1; i <= n; i++) {
    const cur = [i];
    for (let j = 1; j <= m; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
    }
    prev2 = prev; prev = cur;
  }
  return prev[m];
}

const FOLDED = AUDIO_TAGS.flatMap((t) => t.names.map((name) => ({ tag: t, name: fold(name) })));
const allowed = (len) => (len <= 3 ? 0 : len <= 5 ? 1 : 2);

/** The tag a bracket's inside means, or null. */
export function matchTag(inner) {
  const w = fold(inner);
  if (!w || [...w].length > 24) return null;
  let best = null, bestD = 9;
  for (const { tag, name } of FOLDED) {
    if (w === name) return tag;
    const d = slips(w, name);
    if (d <= allowed(Math.max([...w].length, [...name].length)) && d < bestD) { best = tag; bestD = d; }
  }
  return best;
}

const PROPER = /\[([^\[\]\n]{1,40})\]/gu;
// a wrong bracket on one side or both: `[laughs[`, `]laughs]`, `]laughs[` — one word, no spaces
const CROOKED = /(?:\[([^\[\]\s]{2,24})\[|\]([^\[\]\s]{2,24})\]|\]([^\[\]\s]{2,24})\[)/gu;

/** Every bracketed piece of the text, in order. `tag` is null for a properly bracketed piece that is no known tag. */
export function scanTags(text) {
  const s = String(text ?? '');
  const out = [];
  const taken = (a, b) => out.some((p) => a < p.end && b > p.start);
  for (const m of s.matchAll(PROPER)) out.push({ start: m.index, end: m.index + m[0].length, raw: m[0], inner: m[1].trim(), tag: matchTag(m[1]) });
  for (const m of s.matchAll(CROOKED)) {
    const inner = m[1] ?? m[2] ?? m[3];
    const start = m.index, end = m.index + m[0].length;
    if (taken(start, end)) continue;
    const tag = matchTag(inner);
    if (tag) out.push({ start, end, raw: m[0], inner, tag });      // not a tag: ordinary text, left alone
  }
  return out.sort((a, b) => a.start - b.start);
}

const tidy = (s) => s.replace(/[ \t]{2,}/g, ' ').replace(/ +([،,.!?؟:;])/g, '$1').replace(/^ +| +$/gm, '');

function rewrite(text, fn) {
  const s = String(text ?? '');
  let out = '', at = 0;
  for (const p of scanTags(s)) { out += s.slice(at, p.start) + fn(p, s); at = p.end; }
  return out + s.slice(at);
}
/** A tag never sticks to the word before or after it. */
const spaced = (piece, p, s) => `${p.start > 0 && !/\s/.test(s[p.start - 1]) ? ' ' : ''}${piece}${p.end < s.length && !/\s/.test(s[p.end]) ? ' ' : ''}`;

/** What the editor shows: every known tag written the one right way in the page's language; the rest untouched. */
export function toDisplay(text, lang = 'ar') {
  const k = LANGS.includes(lang) ? lang : 'ar';
  return rewrite(text, (p, s) => (p.tag ? spaced(`[${p.tag[k]}]`, p, s) : p.raw));
}

/** What is sent to a model that follows audio tags: known tags in ElevenLabs' own words, unknown ones taken out. */
export function toEleven(text) {
  const used = [], unknown = [];
  const sent = rewrite(text, (p, s) => {
    if (!p.tag) { unknown.push(p.raw); return ' '; }
    if (!used.includes(p.tag.id)) used.push(p.tag.id);
    return spaced(`[${p.tag.eleven}]`, p, s);
  });
  return { text: tidy(sent), used, unknown };
}

/** The words only. */
export function stripTags(text) {
  return tidy(rewrite(text, () => ' '));
}

/** The properly bracketed pieces that are no known tag (the editor warns about them). */
export const unknownTags = (text) => scanTags(text).filter((p) => !p.tag).map((p) => p.raw);
