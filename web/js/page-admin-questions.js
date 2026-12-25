// The organisers' page of «أسئلة الحفل»: the hosts write and ORDER the questions, manage the voices, read and hide
// answers, lock the sheets, make the scoped tokens of the show application and download the export file.
import { initChrome, request, toast, dialog, signinUrl } from './site.js';
import { t, onLang, lang, formatTime } from './i18n.js';
import { el, sendRaw, fmtBytes, clock, soloPlayer, iconBtn, ICON } from './ui.js';
import { sniffAudio, cleanText, countChars, SAMPLE_MIMES, VOICE_ID_RE, TOKEN_SCOPES } from '../../src/shared/answersSchema.js';
import { AUDIO_TAG_MODELS, toEleven, stripTags } from '../../src/shared/audioTags.js';
import { performControl } from './perform.js';

const body = document.querySelector('[data-admin-body]');
const sound = soloPlayer();
let data = null, me = null, list = null, newToken = null;
let editing = null;                     // a question id, or 'new'
let editingVoice = null;                // a voice id, or 'new'
const filter = { question: '', q: '' };
let answersHost = null;

// The organiser's ElevenLabs key lives in this browser only (never in the page's data, never on the site).
const EL_KEY = 'aw2.elevenKey';
const elevenKey = () => { try { return (localStorage.getItem(EL_KEY) || '').trim(); } catch { return ''; } };
const setElevenKey = (v) => { try { if (v) localStorage.setItem(EL_KEY, v); else localStorage.removeItem(EL_KEY); } catch { /* private mode: the key lasts as long as the field */ } };
let elevenTyped = '';                   // what is in the field when the browser cannot keep it
const elevenReady = () => !!(data?.elevenKeySet || elevenKey() || elevenTyped);
const elevenBody = () => { const k = elevenKey() || elevenTyped; return k ? { key: k } : {}; };
// «تجربة الصوت»: what is in the box survives the page drawing itself again; the last sound stays to be heard again
const tryState = { text: null, voiceId: '', model: AUDIO_TAG_MODELS[0], url: null, sent: '', busy: false };
const MODEL_NAMES = { eleven_v4: 'Eleven v4', eleven_v3: 'Eleven v3' };

const copyBtn = (text) => el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('admin.copy'), onclick: async () => {
  try { await navigator.clipboard.writeText(text); toast(t('admin.copied')); } catch { prompt('', text); }
} });
const firstError = (e) => { const x = e.data?.errors?.[0]; return x ? (lang() === 'ar' ? x.ar : x.en) : e.message; };
/** Run one change, then show the page as the server has it. */
async function act(fn, done) {
  try { await fn(); if (done) toast(done); }
  catch (e) { toast(firstError(e), 'bad', 5000); }
  await load();
}

async function load() {
  try { data = await request('GET', '/admin/api/answers/overview'); }
  catch (e) { data = null; renderDenied(e.status); return; }
  render();
  loadList();
}
async function loadList() {
  if (!data) return;
  const q = new URLSearchParams();
  if (filter.question) q.set('question', filter.question);
  if (filter.q) q.set('q', filter.q);
  try { list = await request('GET', `/admin/api/answers${q.toString() ? `?${q}` : ''}`); } catch { list = null; }
  renderAnswers();
}

function renderDenied(status) {
  body.textContent = '';
  const card = el('div', { class: 'panel-card', style: 'margin-top:26px' });
  if (status === 401 || !me?.user) card.append(el('p', { text: t('admin.signin') }), el('a', { class: 'btn btn-twitch', href: signinUrl('/admin-questions'), text: t('auth.signin') }));
  else if (status === 403) card.append(el('h2', { text: t('admin.denied') }), el('p', {}, t('admin.deniedId', { id: me.user.id })));
  else card.append(el('p', { text: t('conn.fail') }), el('button', { class: 'btn btn-dark', type: 'button', text: t('ans.retry'), onclick: load }));
  body.append(card);
}

function render() {
  if (!data) return;
  sound.stop();
  body.textContent = '';
  const T = data.totals;
  body.append(el('div', { class: 'cards' },
    stat(t('adq.sheets'), T.sheets),
    stat(t('adq.answers'), T.answers),
    stat(t('adq.recordings'), T.recordings, `${fmtBytes(T.recordingBytes)} / ${fmtBytes(T.recordingsTotalBytes)}`),
    stat(t('adq.noVoice'), T.noVoice)));
  body.append(settingsPanel(), questionsPanel(), voicesPanel());
  answersHost = el('section', { class: 'panel-card', id: 'answers-list' });
  body.append(answersHost, tokensPanel(),
    el('section', { class: 'panel-card' }, el('h2', { text: t('adq.export') }), el('p', { text: t('adq.exportP') }),
      el('a', { class: 'btn btn-dark', href: '/admin/api/answers/export', download: '', text: t('admin.download') })));
  renderAnswers();
}
const stat = (k, v, sub) => el('div', { class: 'card' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: String(v) }), sub && el('div', { class: 'k', dir: 'ltr', text: sub }));

// ------------------------------------------------------------------------------------------------- lock, deadline
const pad = (n) => String(n).padStart(2, '0');
const toLocalInput = (isoText) => { const d = new Date(isoText); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const saveSettings = (patch, done) => act(() => request('PUT', '/admin/api/settings', patch), done);

function settingsPanel() {
  const s = data.settings;
  const when = el('input', { class: 'input', type: 'datetime-local', 'aria-label': t('adq.deadline'), value: s.deadline ? toLocalInput(s.deadline) : null });
  const sec = el('section', { class: 'panel-card' },
    el('h2', {}, t('adq.lockTitle'), ' ', el('span', { class: `pill${s.lockedNow ? ' off' : ''}`, text: s.lockedNow ? t('adq.lockedNow') : t('adq.openNow') })),
    el('p', { text: t('adq.lockP') }),
    el('div', { class: 'form-row' },
      s.locked
        ? el('button', { class: 'btn btn-gold', type: 'button', text: t('adq.unlock'), onclick: () => saveSettings({ locked: false }, t('adq.unlocked')) })
        : el('button', { class: 'btn btn-dark', type: 'button', text: t('adq.lock'), onclick: async () => {
          const ok = await dialog({ title: t('adq.lock'), text: t('adq.lockAsk'), buttons: [{ text: t('del.cancel'), class: 'btn-ghost', value: null }, { text: t('adq.lock'), class: 'btn-dark', value: 'yes' }] });
          if (ok === 'yes') saveSettings({ locked: true }, t('adq.locked'));
        } })),
    el('h3', { text: t('adq.deadline') }),
    el('p', { class: 'sub', text: s.deadline ? t('adq.deadlineIs', { time: formatTime(s.deadline) }) : t('adq.deadlineNone') }),
    el('form', { class: 'form-row', onsubmit: (ev) => {
      ev.preventDefault();
      const d = when.value ? new Date(when.value) : null;
      if (!d || Number.isNaN(d.getTime())) { toast(t('adq.deadlineBad'), 'bad'); return; }
      saveSettings({ deadline: d.toISOString().replace(/\.\d{3}Z$/, 'Z') }, t('adq.saved'));
    } }, when, el('button', { class: 'btn btn-dark', type: 'submit', text: t('adq.deadlineSave') }),
    s.deadline && el('button', { class: 'btn btn-ghost', type: 'button', text: t('adq.deadlineClear'), onclick: () => saveSettings({ deadline: null }, t('adq.saved')) })),
    el('h3', { text: t('adq.recTitle') }));
  if (!data.mediaReady) sec.append(el('p', { class: 'info warn', text: t('adq.noMedia') }));
  else {
    const box = el('input', { type: 'checkbox', id: 'adq-rec', checked: s.recordingsEnabled, onchange: () => saveSettings({ recordingsEnabled: box.checked }, t('adq.saved')) });
    sec.append(el('label', { class: 'check', for: 'adq-rec' }, box, el('span', { text: t('adq.recAllow') })),
      el('p', { class: 'sub', text: t('adq.recUse', { today: data.totals.uploadsToday, max: data.totals.uploadsPerDayAll }) }));
    if (data.totals.orphans) sec.append(el('button', { class: 'btn-link', type: 'button', text: t('adq.purge', { n: data.totals.orphans }), onclick: () => act(() => request('POST', '/admin/api/recordings/purge', {})) }));
  }
  const tags = el('input', { type: 'checkbox', id: 'adq-tags', checked: s.tagsEnabled, onchange: () => saveSettings({ tagsEnabled: tags.checked }, t('adq.saved')) });
  sec.append(el('h3', { text: t('adq.tagsTitle') }), el('label', { class: 'check', for: 'adq-tags' }, tags, el('span', { text: t('adq.tagsAllow') })), el('p', { class: 'sub', text: t('adq.tagsP') }));
  return sec;
}

// ------------------------------------------------------------------------------------------------------ questions
const STATUS_PILL = { draft: 'draft', open: '', closed: 'off', archived: 'draft' };
const live = (kind) => data.questions.filter((q) => q.kind === kind && q.status !== 'archived');

/** Up / down: the new order of the whole kind goes to the server in one request. */
async function move(kind, id, step) {
  const ids = live(kind).map((q) => q.id);
  const i = ids.indexOf(id), j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  // show it at once, then confirm with the server
  const pos = new Map(ids.map((x, n) => [x, n + 1]));
  for (const q of data.questions) if (pos.has(q.id)) q.position = pos.get(q.id);
  data.questions.sort((a, b) => (a.kind === b.kind ? a.position - b.position : a.kind === 'interview' ? -1 : 1));
  render();
  document.querySelector(`[data-q="${id}"] [data-move="${step}"]`)?.focus();
  try { await request('PUT', '/admin/api/questions/order', { kind, ids }); }
  catch (e) { toast(firstError(e), 'bad', 5000); await load(); }
}

function questionsPanel() {
  const sec = el('section', { class: 'panel-card', id: 'questions' },
    el('h2', { text: t('adq.questions') }), el('p', { text: t('adq.questionsP') }),
    el('div', { class: 'form-row' },
      el('button', { class: 'btn btn-gold', type: 'button', text: t('adq.newQuestion'), onclick: () => { editing = 'new'; render(); document.querySelector('.q-form textarea')?.focus(); } }),
      el('button', { class: 'btn btn-ghost', type: 'button', text: t('adq.seed'), title: t('adq.seedP'), onclick: async () => {
        try { const r = await request('POST', '/admin/api/questions/seed', {}); toast(r.added ? t('adq.seeded', { n: r.added }) : t('adq.seededNone')); } catch (e) { toast(firstError(e), 'bad'); }
        await load();
      } })));
  if (editing === 'new') sec.append(questionForm(null));
  for (const kind of ['interview', 'winner']) {
    const rows = live(kind);
    sec.append(el('h3', {}, t(kind === 'interview' ? 'adq.interview' : 'adq.winner'), ' ', el('span', { class: 'count', text: String(rows.length) })),
      el('p', { class: 'sub', text: t(kind === 'interview' ? 'adq.interviewP' : 'adq.winnerP') }));
    if (!rows.length) { sec.append(el('p', { class: 'info', text: t('adq.none') })); continue; }
    const ol = el('ol', { class: 'q-list' });
    rows.forEach((q, i) => ol.append(questionRow(q, i, rows.length)));
    sec.append(ol);
  }
  const archived = data.questions.filter((q) => q.status === 'archived');
  if (archived.length) {
    const d = el('details', { class: 'archived' }, el('summary', { text: t('adq.archived', { n: archived.length }) }));
    for (const q of archived) {
      d.append(el('div', { class: 'q-row archived' }, el('div', { class: 'q-main' }, el('b', { dir: 'auto', text: q.text }), el('small', { text: countsText(q) })),
        el('div', { class: 'q-actions' }, el('button', { class: 'btn-link', type: 'button', text: t('adq.restore'), onclick: () => act(() => request('PUT', `/admin/api/questions/${q.id}`, { status: 'draft' }), t('adq.restored')) }))));
    }
    sec.append(d);
  }
  return sec;
}
const countsText = (q) => t('adq.counts', { a: q.counts.answers, r: q.counts.recordings }) + (q.counts.hidden ? ` · ${t('adq.countHidden', { n: q.counts.hidden })}` : '');

function questionRow(q, i, n) {
  const li = el('li', { class: `q-row${q.status === 'draft' ? ' is-draft' : ''}`, 'data-q': q.id });
  if (editing === q.id) { li.append(questionForm(q)); return li; }
  const setStatus = (status, done) => act(() => request('PUT', `/admin/api/questions/${q.id}`, { status }), done);
  li.append(
    el('div', { class: 'q-order' },
      iconBtn('up', { class: 'ord', 'data-move': '-1', disabled: i === 0, 'aria-label': t('adq.up'), title: t('adq.up'), onclick: () => move(q.kind, q.id, -1) }),
      el('span', { class: 'n', text: String(i + 1) }),
      iconBtn('down', { class: 'ord', 'data-move': '1', disabled: i === n - 1, 'aria-label': t('adq.down'), title: t('adq.down'), onclick: () => move(q.kind, q.id, 1) })),
    el('div', { class: 'q-main' },
      el('b', { dir: 'auto', text: q.text }),
      q.hint && el('small', { dir: 'auto', text: q.hint }),
      el('div', { class: 'q-meta' },
        el('span', { class: `pill ${STATUS_PILL[q.status]}`, text: t(`adq.st.${q.status}`) }),
        q.stage && el('span', { class: 'pill gold', text: t('adq.stage') }),
        el('span', { text: t('adq.limit', { n: q.maxChars }) }),
        !q.allowRecording && el('span', { text: t('adq.noRec') }),
        el('span', { text: countsText(q) }))),
    el('div', { class: 'q-actions' },
      q.status === 'open'
        ? el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('adq.close'), onclick: () => setStatus('closed', t('adq.closed')) })
        : el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('adq.open'), onclick: () => setStatus('open', t('adq.opened')) }),
      el('button', { class: 'btn-link', type: 'button', text: t('adq.edit'), onclick: () => { editing = q.id; render(); } }),
      (q.counts.answers + q.counts.hidden > 0) && el('button', { class: 'btn-link', type: 'button', text: t('adq.seeAnswers'), onclick: () => { filter.question = q.id; filter.q = ''; loadList().then(() => answersHost?.scrollIntoView({ behavior: 'smooth' })); } }),
      el('button', { class: 'btn-link danger', type: 'button', text: t('adq.archive'), onclick: async () => {
        const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('adq.archive'), text: t('adq.archiveAsk'), buttons: [{ text: t('del.cancel'), class: 'btn-ghost', value: null }, { text: t('adq.archive'), class: 'btn-dark', value: 'yes' }] });
        if (ok === 'yes') act(() => request('DELETE', `/admin/api/questions/${q.id}`), t('adq.archivedOne'));
      } })));
  return li;
}

function questionForm(q) {
  const L = data.limits;
  const f = { kind: q?.kind || 'interview', stage: !!q?.stage };
  const text = el('textarea', { class: 'input', rows: '2', dir: 'auto', maxlength: String(L.questionChars * 2), placeholder: t('adq.fText') });
  text.value = q?.text || '';
  const count = el('span', { class: 'q-count', dir: 'ltr' });
  const paint = () => { const n = countChars(cleanText(text.value)); count.textContent = `${n} / ${L.questionChars}`; count.classList.toggle('over', n > L.questionChars); };
  text.addEventListener('input', paint);
  const hint = el('input', { class: 'input', type: 'text', dir: 'auto', placeholder: t('adq.fHint'), value: q?.hint || null });
  const max = el('input', { class: 'input num', type: 'number', min: String(L.maxCharsMin), max: String(L.maxCharsHard), step: '10', value: String(q?.maxChars || 220), 'aria-label': t('adq.fMax') });
  const status = el('select', { class: 'input', 'aria-label': t('adq.fStatus') }, ...['open', 'draft', 'closed'].map((s) => el('option', { value: s, selected: (q?.status || 'open') === s, text: t(`adq.st.${s}`) })));
  const rec = el('input', { type: 'checkbox', id: 'f-rec', checked: q ? q.allowRecording : true });
  const stage = el('input', { type: 'checkbox', id: 'f-stage', checked: f.stage });
  const stageRow = el('label', { class: 'check', for: 'f-stage' }, stage, el('span', { text: t('adq.fStage') }));
  const seg = el('div', { class: 'seg seg-sm', role: 'group', 'aria-label': t('adq.fKind') });
  const paintKind = () => { for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.kind === f.kind)); stageRow.hidden = f.kind !== 'winner'; };
  for (const k of ['interview', 'winner']) seg.append(el('button', { type: 'button', 'data-kind': k, text: t(k === 'interview' ? 'adq.kInterview' : 'adq.kWinner'), onclick: () => { f.kind = k; paintKind(); } }));
  paintKind(); paint();
  return el('form', { class: 'q-form', onsubmit: async (ev) => {
    ev.preventDefault();
    const payload = { kind: f.kind, text: text.value, hint: hint.value, maxChars: Number(max.value) || 220, allowRecording: rec.checked, status: status.value, stage: f.kind === 'winner' && stage.checked };
    try {
      if (q) await request('PUT', `/admin/api/questions/${q.id}`, payload); else await request('POST', '/admin/api/questions', payload);
      editing = null;
      toast(t('adq.saved'));
      await load();
    } catch (e) { toast(firstError(e), 'bad', 5000); }
  } },
  el('div', { class: 'f-line' }, seg, status),
  el('div', { class: 'q-field' }, text, el('div', { class: 'q-under' }, el('span', {}), count)),
  hint,
  el('div', { class: 'f-line' }, el('label', { class: 'inline' }, el('span', { text: t('adq.fMax') }), max), el('label', { class: 'check', for: 'f-rec' }, rec, el('span', { text: t('adq.fRec') }))),
  stageRow,
  el('div', { class: 'form-row' }, el('button', { class: 'btn btn-gold', type: 'submit', text: t('adq.save') }), el('button', { class: 'btn btn-ghost', type: 'button', text: t('del.cancel'), onclick: () => { editing = null; render(); } })));
}

// --------------------------------------------------------------------------------------------------------- voices
function voicesPanel() {
  const sec = el('section', { class: 'panel-card', id: 'voices' },
    el('h2', {}, t('adq.voices'), ' ', el('span', { class: 'count', text: `${data.voices.length} / ${data.limits.voices}` })), el('p', { text: t('adq.voicesP') }));
  sec.append(elevenBox());
  if (!data.voices.length) sec.append(el('p', { class: 'info', text: t('adq.voicesNone') }));
  else {
    const ol = el('ol', { class: 'q-list' });
    data.voices.forEach((v, i) => ol.append(voiceRow(v, i, data.voices.length)));
    sec.append(ol);
  }
  sec.append(editingVoice === 'new' ? voiceForm(null)
    : el('div', { class: 'form-row' }, el('button', { class: 'btn btn-dark', type: 'button', text: t('adq.newVoice'), onclick: () => { editingVoice = 'new'; render(); document.querySelector('.v-form input')?.focus(); } })));
  sec.append(tryBox());
  return sec;
}
async function moveVoice(id, step) {
  const ids = data.voices.map((v) => v.voiceId);
  const i = ids.indexOf(id), j = i + step;
  if (i < 0 || j < 0 || j >= ids.length) return;
  [ids[i], ids[j]] = [ids[j], ids[i]];
  data.voices.sort((a, b) => ids.indexOf(a.voiceId) - ids.indexOf(b.voiceId));
  render();
  document.querySelector(`[data-voice="${id}"] [data-move="${step}"]`)?.focus();
  try { await request('PUT', '/admin/api/voices/order', { ids }); } catch (e) { toast(firstError(e), 'bad', 5000); await load(); }
}
function elevenBox() {
  const box = el('div', { class: 'el-box' }, el('b', { text: t('adq.elTitle') }));
  if (data.elevenKeySet) box.append(el('p', { class: 'sub', text: t('adq.elServer') }));
  else {
    const input = el('input', { class: 'input', type: 'password', dir: 'ltr', placeholder: t('adq.elKey'), 'aria-label': t('adq.elKey'), autocomplete: 'off', spellcheck: 'false',
      oninput: () => { elevenTyped = input.value.trim(); setElevenKey(elevenTyped); } });
    input.value = elevenKey() || elevenTyped;   // as a property: the key is never written into the page's markup
    box.append(el('p', { class: 'sub', text: t('adq.elP') }),
      el('div', { class: 'f-line' }, input, el('button', { class: 'btn-link', type: 'button', text: t('adq.elClear'), onclick: () => { elevenTyped = ''; setElevenKey(''); input.value = ''; toast(t('adq.elCleared')); } })),
      el('p', { class: 'sub', text: t('adq.elKeep') }));
  }
  const missing = data.voices.filter((v) => !v.sample);
  if (missing.length) box.append(el('div', { class: 'form-row' }, el('button', { class: 'btn btn-dark', type: 'button', text: t('adq.elAll', { n: missing.length }), onclick: () => fetchAllFromEleven(missing) })));
  return box;
}
/** «تجربة الصوت»: a sentence with its performances, said by one voice through ElevenLabs. */
function tryBox() {
  if (tryState.text === null) tryState.text = t('perf.ex');
  if (!data.voices.some((v) => v.voiceId === tryState.voiceId)) tryState.voiceId = (data.voices.find((v) => v.enabled) || data.voices[0])?.voiceId || '';
  const sent = el('p', { class: 'try-sent' });
  const out = el('div', { class: 'try-out' });
  const paint = () => { sent.textContent = ''; const s = toEleven(ta.value).text; if (s) sent.append(t('adq.trySent'), ' ', el('bdi', { dir: 'auto', text: s })); };
  const ta = el('textarea', { class: 'input q-text', rows: '2', dir: 'auto', maxlength: String(data.limits.maxCharsHard), 'aria-label': t('adq.tryText'), placeholder: t('perf.ex'),
    oninput: () => { tryState.text = ta.value; paint(); } });
  ta.value = tryState.text;
  const perf = performControl(ta);
  const voice = el('select', { class: 'input', 'aria-label': t('adq.tryVoice'), onchange: () => { tryState.voiceId = voice.value; } },
    ...data.voices.map((v) => el('option', { value: v.voiceId, selected: v.voiceId === tryState.voiceId, text: v.name })));
  const model = el('select', { class: 'input', 'aria-label': t('adq.tryModel'), onchange: () => { tryState.model = model.value; } },
    ...(data.audioTagModels || AUDIO_TAG_MODELS).map((m) => el('option', { value: m, selected: m === tryState.model, text: MODEL_NAMES[m] || m })));
  const go = el('button', { class: 'btn btn-gold', type: 'button', text: t(tryState.busy ? 'adq.tryBusy' : 'adq.tryGo'), disabled: tryState.busy });
  const showSound = (autoplay) => {
    out.textContent = '';
    if (!tryState.url) return;
    out.append(el('audio', { controls: true, autoplay, src: tryState.url }), el('p', { class: 'try-sent' }, t('adq.tryWasSent'), ' ', el('bdi', { dir: 'auto', text: tryState.sent })));
  };
  go.addEventListener('click', async () => {
    perf.tidy();
    if (!stripTags(ta.value).trim()) { toast(t('adq.tryEmpty'), 'bad'); ta.focus(); return; }
    if (!tryState.voiceId) { toast(t('adq.tryNoVoice'), 'bad'); return; }
    if (needElevenKey()) return;
    sound.stop();
    tryState.busy = true; go.disabled = true; go.textContent = t('adq.tryBusy');
    try {
      const res = await fetch(`/admin/api/voices/${tryState.voiceId}/try`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'audio/mpeg, application/json' },
        body: JSON.stringify({ text: ta.value, model: tryState.model, ...elevenBody() }) });
      if (!res.ok) {
        let j = null;
        try { j = await res.json(); } catch { /* not JSON */ }
        throw Object.assign(new Error(j?.error?.message || t('conn.fail')), { data: j, status: res.status });
      }
      const blob = await res.blob();
      if (tryState.url) URL.revokeObjectURL(tryState.url);
      tryState.url = URL.createObjectURL(blob);
      try { tryState.sent = decodeURIComponent(res.headers.get('X-Sent-Text') || ''); } catch { tryState.sent = ''; }
      if (!tryState.sent) tryState.sent = toEleven(ta.value).text;
      showSound(true);
    } catch (e) { toast(firstError(e), 'bad', 9000); }
    tryState.busy = false; go.disabled = false; go.textContent = t('adq.tryGo');
  });
  paint();
  showSound(false);
  return el('div', { class: 'try-box', id: 'try' },
    el('h3', { text: t('adq.tryTitle') }), el('p', { class: 'sub', text: t('adq.tryP') }),
    el('div', { class: 'q-write' }, ta, perf.wrap), perf.hint, sent,
    el('div', { class: 'f-line' }, voice, model, go), out);
}
function needElevenKey() {
  if (elevenReady()) return false;
  toast(t('adq.elNeedKey'), 'bad', 5000);
  document.querySelector('.el-box input')?.focus();
  return true;
}
/** One voice: ElevenLabs' own preview clip becomes its sample. */
async function fetchFromEleven(v) {
  if (needElevenKey()) return;
  toast(t('adq.elBusy'));
  try {
    const r = await request('POST', `/admin/api/voices/${v.voiceId}/sample/eleven`, elevenBody());
    toast(t(r.arabic ? 'adq.elDone' : 'adq.elDoneOther'), r.arabic ? undefined : 'bad', 7000);
  } catch (e) { toast(t('adq.elFail', { name: v.name, msg: firstError(e) }), 'bad', 8000); }
  await load();
}
async function fetchAllFromEleven(voices) {
  if (needElevenKey()) return;
  toast(t('adq.elBusy'));
  let ok = 0; const failed = [];
  for (const v of voices) {
    try { await request('POST', `/admin/api/voices/${v.voiceId}/sample/eleven`, elevenBody()); ok++; }
    catch (e) { failed.push(t('adq.elFail', { name: v.name, msg: firstError(e) })); if (e.data?.error?.code === 'eleven_key' || e.data?.error?.code === 'eleven_no_key') break; }
  }
  toast([t('adq.elAllDone', { ok, fail: failed.length }), ...failed.slice(0, 3)].join(' — '), failed.length ? 'bad' : undefined, failed.length ? 9000 : 5000);
  await load();
}
async function uploadSample(v, file) {
  if (!file) return;
  if (file.size > data.limits.sampleMaxBytes) { toast(t('adq.sampleBig'), 'bad', 5000); return; }
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffAudio(bytes);     // what the bytes are, not what the file name says
  if (!type || !SAMPLE_MIMES.includes(type)) { toast(t('adq.sampleType'), 'bad', 5000); return; }
  await act(() => sendRaw('PUT', `/admin/api/voices/${v.voiceId}/sample`, bytes, type), t('adq.sampleSaved'));
}
function voiceRow(v, i, n) {
  const li = el('li', { class: `q-row${v.enabled ? '' : ' is-draft'}`, 'data-voice': v.voiceId });
  if (editingVoice === v.voiceId) { li.append(voiceForm(v)); return li; }
  const file = el('input', { type: 'file', accept: 'audio/*,.mp3,.m4a,.ogg,.webm,.wav', hidden: true, onchange: () => uploadSample(v, file.files[0]) });
  const play = v.sampleUrl && iconBtn('play', { class: 'v-play', 'aria-label': t('ans.listen', { name: v.name }), title: t('ans.listenShort') });
  if (play) play.addEventListener('click', () => sound.toggle(`voice:${v.voiceId}`, v.sampleUrl, (on, failed) => { play.innerHTML = ICON[on ? 'stop' : 'play']; play.classList.toggle('on', on); if (failed) toast(t('ans.sampleFail'), 'bad'); }));
  const gender = v.gender === 'm' ? t('ans.voiceM') : v.gender === 'f' ? t('ans.voiceF') : '';
  li.append(
    el('div', { class: 'q-order' },
      iconBtn('up', { class: 'ord', 'data-move': '-1', disabled: i === 0, 'aria-label': t('adq.up'), title: t('adq.up'), onclick: () => moveVoice(v.voiceId, -1) }),
      el('span', { class: 'n', text: String(i + 1) }),
      iconBtn('down', { class: 'ord', 'data-move': '1', disabled: i === n - 1, 'aria-label': t('adq.down'), title: t('adq.down'), onclick: () => moveVoice(v.voiceId, 1) })),
    el('div', { class: 'q-main' },
      el('b', { dir: 'auto', text: v.name }),
      (gender || v.note) && el('small', { dir: 'auto', text: [gender, v.note].filter(Boolean).join(' · ') }),
      el('div', { class: 'q-meta' },
        el('span', { class: `pill${v.enabled ? '' : ' draft'}`, text: v.enabled ? t('adq.vOn') : t('adq.vOff') }),
        el('code', { text: v.voiceId }),
        el('span', { class: v.sample ? null : 'warn', text: v.sample ? t('adq.sampleHas', { size: fmtBytes(v.sample.bytes) }) : t('adq.sampleNone') }),
        el('span', { text: t('adq.chosen', { n: v.chosen }) }))),
    el('div', { class: 'q-actions' },
      play, file,
      el('button', { class: v.sample ? 'btn-link' : 'btn btn-gold btn-sm', type: 'button', text: t(v.sample ? 'adq.elRefetch' : 'adq.elFetch'), onclick: () => fetchFromEleven(v) }),
      el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: v.sample ? t('adq.sampleReplace') : t('adq.sampleUpload'), onclick: () => file.click() }),
      v.sample && el('button', { class: 'btn-link', type: 'button', text: t('adq.sampleRemove'), onclick: () => act(() => request('DELETE', `/admin/api/voices/${v.voiceId}/sample`)) }),
      el('button', { class: 'btn-link', type: 'button', text: v.enabled ? t('adq.vDisable') : t('adq.vEnable'), onclick: () => act(() => request('PUT', `/admin/api/voices/${v.voiceId}`, { name: v.name, gender: v.gender, note: v.note, enabled: !v.enabled })) }),
      el('button', { class: 'btn-link', type: 'button', text: t('adq.edit'), onclick: () => { editingVoice = v.voiceId; render(); } }),
      el('button', { class: 'btn-link danger', type: 'button', text: t('adq.vDelete'), onclick: async () => {
        const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('adq.vDelete'), text: t('adq.vDeleteAsk', { n: v.chosen }), buttons: [{ text: t('del.cancel'), class: 'btn-ghost', value: null }, { text: t('adq.vDelete'), class: 'btn-dark', value: 'yes' }] });
        if (ok === 'yes') act(() => request('DELETE', `/admin/api/voices/${v.voiceId}`));
      } })));
  return li;
}
function voiceForm(v) {
  const id = el('input', { class: 'input', type: 'text', dir: 'ltr', placeholder: t('adq.vId'), value: v?.voiceId || null, disabled: !!v, autocomplete: 'off', spellcheck: 'false' });
  const name = el('input', { class: 'input', type: 'text', dir: 'auto', maxlength: '80', placeholder: t('adq.vName'), value: v?.name || null });
  const gender = el('select', { class: 'input', 'aria-label': t('adq.vGender') }, ...[['', 'adq.gNone'], ['m', 'ans.voiceM'], ['f', 'ans.voiceF'], ['n', 'adq.gN']].map(([val, key]) => el('option', { value: val, selected: (v?.gender || '') === val, text: t(key) })));
  const note = el('input', { class: 'input', type: 'text', dir: 'auto', maxlength: '240', placeholder: t('adq.vNote'), value: v?.note || null });
  return el('form', { class: 'q-form v-form', onsubmit: async (ev) => {
    ev.preventDefault();
    const voiceId = id.value.trim();
    if (!VOICE_ID_RE.test(voiceId)) { toast(t('adq.vIdBad'), 'bad', 5000); id.focus(); return; }
    try {
      await request('PUT', `/admin/api/voices/${voiceId}`, { name: name.value, gender: gender.value || null, note: note.value, enabled: v ? v.enabled : true });
      editingVoice = null;
      toast(t('adq.saved'));
      // a new voice gets its sample at once when the key is at hand
      if (!v && elevenReady()) { await fetchFromEleven({ voiceId, name: name.value.trim() || voiceId }); return; }
      await load();
    } catch (e) { toast(firstError(e), 'bad', 5000); }
  } },
  !v && el('p', { class: 'sub', text: t('adq.vIdP') }),
  el('div', { class: 'f-line' }, id, name),
  el('div', { class: 'f-line' }, gender, note),
  el('div', { class: 'form-row' }, el('button', { class: 'btn btn-gold', type: 'submit', text: t('adq.save') }), el('button', { class: 'btn btn-ghost', type: 'button', text: t('del.cancel'), onclick: () => { editingVoice = null; render(); } })));
}

// -------------------------------------------------------------------------------------------------------- answers
function renderAnswers() {
  const host = answersHost;
  if (!host || !data) return;
  host.textContent = '';
  const byId = new Map(data.questions.map((q) => [q.id, q]));
  const voiceName = new Map(data.voices.map((v) => [v.voiceId, v.name]));
  const pick = el('select', { class: 'input', 'aria-label': t('adq.fQuestion'), onchange: () => { filter.question = pick.value; loadList(); } },
    el('option', { value: '', text: t('adq.allQuestions') }),
    ...data.questions.filter((q) => q.counts.answers + q.counts.hidden > 0 || q.id === filter.question).map((q) => el('option', { value: q.id, selected: q.id === filter.question, text: `${q.text.slice(0, 60)} (${q.counts.answers})` })));
  const find = el('input', { class: 'input', type: 'search', dir: 'ltr', placeholder: t('adq.find'), value: filter.q || null });
  host.append(el('h2', { text: t('adq.answersTitle') }), el('p', { text: t('adq.answersP') }),
    el('form', { class: 'form-row', onsubmit: (ev) => { ev.preventDefault(); filter.q = find.value.trim(); loadList(); } }, pick, find, el('button', { class: 'btn btn-dark', type: 'submit', text: t('adq.search') })));
  if (!list) { host.append(el('p', { class: 'info', text: t('ans.loading') })); return; }
  if (!list.sheets.length) { host.append(el('p', { class: 'info', text: t('adq.noAnswers') })); return; }
  const wrap = el('div', { class: 'a-list' });
  for (const s of list.sheets) {
    for (const a of s.answers) {
      const q = byId.get(a.questionId);
      const hide = (hidden) => act(() => request('POST', `/admin/api/answers/${s.twitchUserId}/hide`, { questionId: a.questionId, hidden }), hidden ? t('adq.hiddenDone') : t('adq.shownDone'));
      const listen = a.recording && iconBtn('play', { class: 'btn btn-ghost btn-sm' }, `${t('adq.listen')}${a.recording.durationMs ? ` ${clock(a.recording.durationMs)}` : ''}`);
      if (listen) {
        const label = listen.querySelector('span').textContent;
        listen.addEventListener('click', () => sound.toggle(`rec:${s.twitchUserId}:${a.questionId}`, `/admin/api/answers/${s.twitchUserId}/recording/${a.questionId}?v=${a.recording.sha256.slice(0, 12)}`, (on, failed) => {
          listen.innerHTML = ICON[on ? 'stop' : 'play'];
          listen.append(el('span', { text: label }));
          if (failed) toast(t('ans.sampleFail'), 'bad');
        }));
      }
      wrap.append(el('article', { class: `a-row${a.hidden ? ' is-hidden' : ''}` },
        el('div', { class: 'a-who' }, el('bdi', { text: s.twitchLogin || s.twitchUserId }),
          el('small', { text: s.voiceId ? (voiceName.get(s.voiceId) || t('adq.voiceGone')) : t('adq.voiceAuto') }),
          el('small', { class: 'num', text: formatTime(a.updatedAt) })),
        el('div', { class: 'a-body' },
          el('small', { class: 'a-q', dir: 'auto', text: q ? q.text : a.questionId }),
          a.text ? el('p', { dir: 'auto', text: a.text }) : el('p', { class: 'muted', text: t('adq.recOnly') }),
          el('div', { class: 'q-meta' },
            a.hidden && el('span', { class: 'pill off', text: t('adq.isHidden') }),
            q && a.questionRev < q.rev && el('span', { class: 'pill draft', text: t('adq.oldWording') }),
            q && q.status === 'archived' && el('span', { class: 'pill draft', text: t('adq.st.archived') }))),
        el('div', { class: 'q-actions' }, listen,
          a.hidden ? el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('adq.show'), onclick: () => hide(false) })
            : el('button', { class: 'btn btn-ghost btn-sm', type: 'button', text: t('adq.hide'), onclick: () => hide(true) }))));
    }
  }
  host.append(wrap);
  if (list.more) host.append(el('p', { class: 'sub', text: t('adq.more') }));
}

// --------------------------------------------------------------------------------------------------------- tokens
function tokensPanel() {
  const label = el('input', { class: 'input', type: 'text', maxlength: '60', placeholder: t('admin.label') });
  const want = new Set(['answers', 'voices:write']);
  const boxes = TOKEN_SCOPES.map((s) => {
    const box = el('input', { type: 'checkbox', id: `sc-${s}`, checked: want.has(s), onchange: () => (box.checked ? want.add(s) : want.delete(s)) });
    return el('label', { class: 'check', for: `sc-${s}` }, box, el('span', {}, el('code', { text: s }), ' — ', t(`adq.scope.${s}`)));
  });
  const sec = el('section', { class: 'panel-card', id: 'tokens' }, el('h2', { text: t('adq.tokens') }), el('p', { text: t('adq.tokensP') }),
    el('div', { class: 'copy-row' }, el('code', { text: data.apiBase }), copyBtn(data.apiBase)),
    el('p', { class: 'sub' }, 'showId: ', el('code', { text: data.showId })),
    el('form', { class: 'q-form', onsubmit: async (ev) => {
      ev.preventDefault();
      if (!want.size) { toast(t('adq.scopeNone'), 'bad'); return; }
      try { newToken = await request('POST', '/admin/api/tokens', { label: label.value, scopes: [...want] }); await load(); }
      catch (e) { toast(firstError(e), 'bad', 5000); }
    } }, ...boxes, el('div', { class: 'form-row' }, label, el('button', { class: 'btn btn-gold', type: 'submit', text: t('admin.newToken') }))));
  if (newToken) sec.append(el('div', { class: 'token-box' }, el('p', { text: t('admin.tokenOnce') }), el('div', { class: 'copy-row' }, el('code', { text: newToken.token }), copyBtn(newToken.token))));
  if (data.tokens.length) {
    const tb = el('tbody');
    for (const tk of data.tokens) {
      tb.append(el('tr', {},
        el('td', { text: tk.label }),
        el('td', {}, el('code', { text: tk.scopes.join(' ') })),
        el('td', {}, el('span', { class: `pill${tk.revokedAt ? ' off' : ''}`, text: tk.revokedAt ? t('admin.revoked') : t('admin.active') })),
        el('td', { class: 'num', text: formatTime(tk.createdAt) }),
        el('td', { class: 'num', text: tk.lastUsedAt ? formatTime(tk.lastUsedAt) : t('admin.never') }),
        el('td', {}, tk.revokedAt ? '' : el('button', { class: 'btn-link danger', type: 'button', text: t('admin.revoke'), onclick: async () => {
          const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('admin.revoke'), text: `${tk.label} — ${tk.scopes.join(' ')}`, buttons: [{ text: t('del.cancel'), class: 'btn-ghost', value: null }, { text: t('admin.revoke'), class: 'btn-dark', value: 'yes' }] });
          if (ok === 'yes') { newToken = null; act(() => request('POST', `/admin/api/tokens/${tk.id}/revoke`, {})); }
        } }))));
    }
    sec.append(el('div', { style: 'overflow-x:auto;margin-top:18px' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, ...[t('adq.tLabel'), t('adq.tScopes'), '', t('admin.created'), t('admin.lastUsed'), ''].map((x) => el('th', { text: x })))), tb)));
  }
  return sec;
}

initChrome().then((m) => { me = m; load(); });
onLang(() => (data ? render() : renderDenied(me?.user ? 403 : 401)));
