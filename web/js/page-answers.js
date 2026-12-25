// «أسئلة الحفل»: anyone can hear the voice samples; a signed-in member picks a voice, answers some of the hosts' questions in text and / or records their
// own voice. Saving is publishing; the member can change everything until the hosts lock the sheets.
// The text rules are the shared ones (src/shared/answersSchema.js) — the server applies the same file again.
import { initChrome, request, toast, dialog, signinUrl, twitchIcon } from './site.js';
import { t, onLang, lang, formatTime } from './i18n.js';
import { el, sendRaw, clock, soloPlayer, iconBtn, ICON } from './ui.js';
import { checkText, cleanText, countChars, sniffAudio } from '../../src/shared/answersSchema.js';
import { toDisplay } from '../../src/shared/audioTags.js';
import { performControl } from './perform.js';

const body = document.querySelector('[data-answers-body]');
const STUDIO_LOCAL_KEY = 'aw2.studio.v1';

let D = null;                 // the answer of GET /me/answers
let saving = false, leaving = false;
const draft = { consent: false, voiceId: null, texts: new Map(), confirmed: new Set() };
const errors = new Map();     // questionId → message under the field
const recs = new Map();       // questionId → { state, blob, url, ms, error, … } of the recorder
const ui = new Map();         // questionId → the elements of its card that change
const sound = soloPlayer();
let statusEl = null, saveBtn = null, consentBox = null;

const answerOf = (qid) => D?.sheet?.answers.find((a) => a.questionId === qid) || null;
const canEdit = (q) => !!D.user && !D.locked && q.status === 'open';
const canRecord = (q) => canEdit(q) && D.recordingsEnabled && q.allowRecording;
/** «الأداء الصوتي» beside the answer fields: when the organisers switched it on — and always for an organiser. */
const perfOn = () => !!D?.user && (D.tagsEnabled || D.user.isAdmin);

function resetDraft() {
  draft.consent = !!D.sheet?.consentAt;
  draft.voiceId = D.sheet?.voiceId || null;
  draft.texts = new Map(D.questions.map((q) => [q.id, answerOf(q.id)?.text || '']));
  draft.confirmed.clear();
  errors.clear();
}
function isDirty() {
  if (!D?.user || D.locked) return false;
  if ((D.sheet?.voiceId || null) !== draft.voiceId || draft.confirmed.size) return true;
  if (!D.sheet?.consentAt && draft.consent) return true;
  return D.questions.some((q) => q.status === 'open' && cleanText(draft.texts.get(q.id) || '') !== (answerOf(q.id)?.text || ''));
}

async function load() {
  try { D = await request('GET', '/me/answers'); resetDraft(); } catch { D = null; }
  render();
}

// --------------------------------------------------------------------------------------------------------- page
function render() {
  sound.stop();
  ui.clear();
  statusEl = saveBtn = consentBox = null;
  body.textContent = '';
  if (!D) {
    body.append(el('section', { class: 'panel-card' }, el('p', { text: t('conn.fail') }), el('button', { class: 'btn btn-dark', type: 'button', text: t('ans.retry'), onclick: load })));
    return;
  }
  if (!D.user) body.append(signinCard());
  else if (D.locked) body.append(el('p', { class: 'ans-note lock', role: 'status', text: t('ans.locked') }));
  else if (D.deadline) body.append(el('p', { class: 'ans-note', text: t('ans.deadline', { time: formatTime(D.deadline) }) }));

  if (!D.questions.length) body.append(el('section', { class: 'panel-card ans-empty' }, el('h2', { text: t('ans.noQuestions') }), el('p', { text: t('ans.noQuestionsP') })));
  if (D.user && !D.sheet?.consentAt && !D.locked) body.append(consentCard());
  if (D.user || D.voices.length) body.append(voiceSection());   // signed out: the samples can be heard, choosing needs the account

  const groups = [['interview', 'ans.interview', 'ans.interviewP'], ['winner', 'ans.winner', 'ans.winnerP']];
  for (const [kind, title, sub] of groups) {
    const list = D.questions.filter((q) => q.kind === kind);
    if (!list.length) continue;
    const sec = el('section', { class: `ans-section ${kind}` },
      el('div', { class: 'ans-section-head' },
        el('h2', {}, t(title), kind === 'winner' && el('span', { class: 'pill gold', text: t('ans.nomineesOnly') })),
        el('p', { text: t(sub) })));
    list.forEach((q, i) => sec.append(questionCard(q, i + 1)));
    body.append(sec);
  }
  if (D.user) {
    if (!D.locked) body.append(saveBar());
    body.append(el('p', { class: 'ans-foot' },
      t('ans.footPrivacy'), ' ', el('a', { href: '/privacy', text: t('footer.privacy') }), ' · ',
      el('button', { class: 'btn-link danger', type: 'button', text: t('auth.delete'), onclick: deleteMyData })));
  }
  refreshStatus();
}

function signinCard() {
  const a = el('a', { class: 'btn btn-twitch', href: signinUrl('/answers') });
  a.innerHTML = twitchIcon();
  a.append(el('span', { text: t('auth.signin') }));
  return el('section', { class: 'panel-card ans-signin' }, el('h2', { text: t('ans.signinTitle') }), el('p', { text: t('ans.signinP') }), a);
}

function consentCard() {
  consentBox = el('input', { type: 'checkbox', id: 'ans-consent', checked: draft.consent, onchange: () => { draft.consent = consentBox.checked; consentBox.closest('.ans-consent').classList.remove('need'); refreshStatus(); } });
  return el('section', { class: 'panel-card ans-consent' },
    el('h2', { text: t('ans.consentTitle') }),
    el('label', { class: 'check', for: 'ans-consent' }, consentBox, el('span', {}, t('ans.consent'), ' ', el('a', { href: '/privacy', target: '_blank', rel: 'noopener', text: t('ans.consentMore') }))));
}
function needConsent() {
  if (D.sheet?.consentAt || draft.consent) return false;
  toast(t('ans.consentFirst'), 'bad', 4500);
  const card = consentBox?.closest('.ans-consent');
  if (card) { card.classList.add('need'); card.scrollIntoView({ behavior: 'smooth', block: 'center' }); consentBox.focus({ preventScroll: true }); }
  return true;
}

// -------------------------------------------------------------------------------------------------------- voices
function voiceSection() {
  const guest = !D.user;   // signed out: listen only
  const sec = el('section', { class: 'panel-card ans-voices' }, el('h2', { text: t(guest ? 'ans.voiceTry' : 'ans.voiceTitle') }));
  if (!D.voices.length) {
    // the page works before any voice is published: the answers are still saved, the show uses its own voice
    sec.append(el('p', { class: 'info', text: t('ans.noVoices') }));
    return sec;
  }
  sec.append(el('p', { text: t(guest ? 'ans.voiceTryP' : 'ans.voiceP') }));
  const grid = el('div', { class: 'voice-grid', role: guest ? 'list' : 'radiogroup', 'aria-label': t(guest ? 'ans.voiceTry' : 'ans.voiceTitle') });
  const options = guest ? [...D.voices] : [{ voiceId: null, name: t('ans.voiceAuto'), note: t('ans.voiceAutoP') }, ...D.voices];
  if (!guest && draft.voiceId && !D.voices.some((v) => v.voiceId === draft.voiceId)) options.push({ voiceId: draft.voiceId, name: t('ans.voiceGone'), note: t('ans.voiceGoneP'), gone: true });
  const cards = [];
  const mark = () => { for (const c of cards) { const on = c.dataset.voice === (draft.voiceId || ''); c.setAttribute('aria-checked', String(on)); c.tabIndex = on ? 0 : -1; } };
  for (const v of options) {
    const card = guest ? el('div', { class: 'voice listen', role: 'listitem' })
      : el('div', { class: `voice${v.gone ? ' gone' : ''}`, role: 'radio', 'data-voice': v.voiceId || '', 'aria-disabled': D.locked ? 'true' : null });
    // a voice nobody can hear yet is not offered as a choice (a member who already has it keeps it)
    const silent = !!v.voiceId && !v.gone && !v.sampleUrl;
    const blocked = () => silent && draft.voiceId !== v.voiceId;
    const pick = () => { if (D.locked) return; if (blocked()) { toast(t('ans.noSamplePick'), 'bad', 4000); return; } draft.voiceId = v.voiceId; mark(); refreshStatus(); };
    if (silent) card.classList.add('nosample');
    if (!guest && blocked()) card.setAttribute('aria-disabled', 'true');
    if (!guest) {
      card.addEventListener('click', pick);
      card.addEventListener('keydown', (e) => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); pick(); }
        const step = e.key === 'ArrowDown' || e.key === 'ArrowLeft' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowRight' ? -1 : 0;
        if (step) { e.preventDefault(); cards[(cards.indexOf(card) + step + cards.length) % cards.length].focus(); }
      });
    }
    const gender = v.gender === 'm' ? t('ans.voiceM') : v.gender === 'f' ? t('ans.voiceF') : '';
    if (!guest) card.append(el('span', { class: 'dot', 'aria-hidden': 'true' }));
    card.append(
      el('span', { class: 'v-text' }, el('b', { dir: 'auto', text: v.name }), (v.note || gender) && el('small', { dir: 'auto', text: [gender, v.note].filter(Boolean).join(' · ') }),
        silent && el('small', { class: 'v-nosample', text: t('ans.noSample') })));
    if (v.sampleUrl) {
      const btn = iconBtn('play', { class: 'v-play', 'aria-label': t('ans.listen', { name: v.name }), title: t('ans.listenShort') });
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        sound.toggle(`voice:${v.voiceId}`, v.sampleUrl, (on, failed) => {
          btn.innerHTML = ICON[on ? 'stop' : 'play'];
          btn.classList.toggle('on', on);
          if (failed) toast(t('ans.sampleFail'), 'bad');
        });
      });
      card.append(btn);
    }
    cards.push(card);
    grid.append(card);
  }
  if (!guest) mark();
  sec.append(grid);
  return sec;
}

// ----------------------------------------------------------------------------------------------------- questions
function questionCard(q, n) {
  const a = answerOf(q.id);
  const card = el('article', { class: `q-card${q.status === 'closed' ? ' closed' : ''}`, 'data-q': q.id });
  card.append(el('div', { class: 'q-top' }, el('span', { class: 'q-n', 'aria-hidden': 'true', text: String(n) }), el('h3', { dir: 'auto', text: q.text })));
  if (q.hint) card.append(el('p', { class: 'q-hint', dir: 'auto', text: q.hint }));
  if (!D.user) return card;

  const can = canEdit(q);
  if (a?.hidden) card.append(el('p', { class: 'q-flag bad', text: t('ans.hidden') }));
  if (q.status === 'closed') card.append(el('p', { class: 'q-flag', text: t('ans.closed') }));
  if (can && a && a.questionRev < q.rev) {
    const flag = el('p', { class: 'q-flag warn' }, el('span', { text: t('ans.changed') }), ' ',
      el('button', { class: 'btn-link', type: 'button', text: t('ans.stillFits'), onclick: () => { draft.confirmed.add(q.id); flag.remove(); refreshStatus(); } }));
    if (!draft.confirmed.has(q.id)) card.append(flag);
  }

  const count = el('span', { class: 'q-count', dir: 'ltr' });
  const err = el('p', { class: 'q-err', role: 'alert' });
  const ta = el('textarea', {
    class: 'input q-text', rows: '3', dir: 'auto', 'aria-label': q.text, placeholder: can ? t('ans.placeholder') : '', disabled: !can,
    oninput: () => { draft.texts.set(q.id, ta.value); errors.delete(q.id); paintField(q); refreshStatus(); },
  });
  ta.value = draft.texts.get(q.id) || '';
  const recBox = el('div', { class: 'rec' });
  const perf = can && perfOn() ? performControl(ta) : null;
  card.append(el('div', { class: 'q-field' }, el('div', { class: 'q-write' }, ta, perf && perf.wrap), el('div', { class: 'q-under' }, err, count), perf && perf.hint), recBox);
  ui.set(q.id, { q, ta, count, err, recBox, card });
  paintField(q);
  renderRec(q);
  return card;
}

/** The counter and the message under one field. Counted the way the server counts: after cleaning, in characters. */
function paintField(q) {
  const u = ui.get(q.id);
  if (!u) return;
  const n = countChars(cleanText(u.ta.value));
  u.count.textContent = `${n} / ${q.maxChars}`;
  u.count.classList.toggle('over', n > q.maxChars);
  const msg = errors.get(q.id) || '';
  u.err.textContent = msg;
  u.card.classList.toggle('has-error', !!msg);
}

function saveBar() {
  statusEl = el('span', { class: 'save-status', role: 'status' });
  saveBtn = el('button', { class: 'btn btn-gold', type: 'button', text: t('ans.save'), onclick: () => save() });
  return el('div', { class: 'ans-savebar' }, statusEl, saveBtn);
}
function refreshStatus() {
  if (!statusEl) return;
  const dirty = isDirty();
  statusEl.textContent = saving ? t('ans.saving') : dirty ? t('ans.unsaved') : D.sheet ? t('ans.savedAt', { time: formatTime(D.sheet.updatedAt) }) : t('ans.notSaved');
  statusEl.classList.toggle('dirty', dirty && !saving);
  saveBtn.disabled = saving;
}

/** Whole-sheet save. → true when the server has the sheet as the page shows it. */
async function save({ quiet = false } = {}) {
  if (saving || !D?.user || D.locked) return false;
  if (needConsent()) return false;
  errors.clear();
  const answers = [];
  let firstBad = null;
  for (const q of D.questions) {
    if (q.status !== 'open') continue;
    // a performance typed by hand ([laughs], [laguth[ …) is saved the one right way
    const c = checkText(perfOn() ? toDisplay(draft.texts.get(q.id) || '', lang()) : draft.texts.get(q.id) || '', q.maxChars);
    if (!c.ok) { errors.set(q.id, lang() === 'en' ? c.en : c.ar); firstBad ||= q.id; }
    else if (c.text || draft.confirmed.has(q.id)) answers.push({ questionId: q.id, text: c.text, ...(draft.confirmed.has(q.id) ? { questionRev: q.rev } : {}) });
    paintField(q);
  }
  if (firstBad) { showFirstError(firstBad); return false; }
  saving = true; refreshStatus();
  try {
    const res = await request('PUT', '/me/answers', { consent: draft.consent, voiceId: draft.voiceId, answers });
    D.sheet = res.sheet;
    saving = false;
    resetDraft();
    render();
    if (!quiet) toast(res.changed ? t('ans.saved') : t('ans.same'));
    return true;
  } catch (e) {
    saving = false;
    const list = e.data?.error?.code === 'invalid_answers' ? e.data.errors : [];
    for (const x of list) if (x.questionId) errors.set(x.questionId, lang() === 'en' ? x.en : x.ar);
    for (const q of D.questions) paintField(q);
    if (list.length) showFirstError(list[0].questionId);
    else toast(e.message, 'bad', 5000);
    if (e.status === 423 || e.status === 401) await load();   // locked meanwhile, or signed out: show the page as it is now
    else refreshStatus();
    return false;
  }
}
function showFirstError(qid) {
  toast(t('ans.fixFirst'), 'bad', 4500);
  const u = ui.get(qid);
  if (u) { u.card.scrollIntoView({ behavior: 'smooth', block: 'center' }); u.ta.focus({ preventScroll: true }); }
}

// ------------------------------------------------------------------------------------------------------ recorder
// The microphone is asked for only when the member presses «سجّل بصوتك». The recording stays in this browser (a blob)
// until «حفظ التسجيل»; nothing is uploaded before that.
const REC_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
const recState = (qid) => recs.get(qid) || { state: 'idle' };
function setRec(q, next) {
  const old = recs.get(q.id);
  if (old?.url && old.url !== next.url) URL.revokeObjectURL(old.url);
  if (next.state === 'idle' && !next.error) recs.delete(q.id); else recs.set(q.id, next);
  renderRec(q);
}
function releaseMic(r) {
  clearInterval(r.timer);
  for (const tr of r.stream?.getTracks?.() || []) tr.stop();
}

function renderRec(q) {
  const u = ui.get(q.id);
  if (!u) return;
  const box = u.recBox;
  const r = recState(q.id);
  const a = answerOf(q.id);
  const may = canRecord(q);
  box.textContent = '';
  box.className = `rec ${r.state}`;
  if (r.state === 'asking') { box.append(el('p', { class: 'rec-line', role: 'status', text: t('rec.asking') })); return; }
  if (r.state === 'recording') {
    r.label = el('b', { class: 'rec-time', dir: 'ltr', text: `${clock(0)} / ${clock(D.limits.recordingMaxMs)}` });
    r.bar = el('i');
    box.append(el('div', { class: 'rec-row' }, el('span', { class: 'rec-dot', 'aria-hidden': 'true' }), el('span', { text: t('rec.recording') }), r.label,
      el('span', { class: 'rec-bar', 'aria-hidden': 'true' }, r.bar), iconBtn('stop', { class: 'btn btn-dark btn-sm', onclick: () => stopRec(q) }, t('rec.stop'))));
    return;
  }
  if (r.state === 'preview' || r.state === 'uploading') {
    const busy = r.state === 'uploading';
    box.append(el('p', { class: 'rec-line', text: t('rec.preview', { time: clock(r.ms) }) }),
      el('audio', { controls: true, preload: 'metadata', src: r.url }),
      el('div', { class: 'rec-actions' },
        el('button', { class: 'btn btn-gold btn-sm', type: 'button', disabled: busy, text: busy ? t('rec.uploading') : t('rec.save'), onclick: () => uploadRec(q) }),
        el('button', { class: 'btn btn-ghost btn-sm', type: 'button', disabled: busy, text: t('rec.again'), onclick: () => startRec(q) }),
        el('button', { class: 'btn-link', type: 'button', disabled: busy, text: t('rec.discard'), onclick: () => setRec(q, { state: 'idle' }) })));
    if (r.error) box.append(el('p', { class: 'q-err', role: 'alert', text: r.error }));
    return;
  }
  // idle
  if (a?.recording) {
    box.classList.add('has');
    box.append(el('p', { class: 'rec-line' }, el('b', { text: t('rec.yours') }), a.recording.durationMs ? ` · ${clock(a.recording.durationMs)}` : '', ' — ', t('rec.yoursP')),
      el('audio', { controls: true, preload: 'none', src: `/me/answers/${q.id}/recording?v=${a.recording.sha256.slice(0, 12)}` }));
    if (canEdit(q)) {
      box.append(el('div', { class: 'rec-actions' },
        may && iconBtn('mic', { class: 'btn btn-ghost btn-sm', onclick: () => startRec(q) }, t('rec.replace')),
        el('button', { class: 'btn-link danger', type: 'button', text: t('rec.remove'), onclick: () => removeRec(q) })));
    }
  } else if (may) {
    box.append(el('div', { class: 'rec-actions' }, iconBtn('mic', { class: 'btn btn-ghost btn-sm', onclick: () => startRec(q) }, t('rec.start')),
      el('small', { class: 'rec-hint', text: t('rec.hint', { s: Math.round(D.limits.recordingMaxMs / 1000) }) })));
  }
  if (r.error) box.append(el('p', { class: 'q-err', role: 'alert', text: r.error }));
}

async function startRec(q) {
  if (!canRecord(q)) return;
  // one microphone session at a time
  for (const [qid, r] of recs) if (r.state === 'recording' && qid !== q.id) stopRec(ui.get(qid)?.q);
  sound.stop();
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { setRec(q, { state: 'idle', error: t('rec.unsupported') }); return; }
  const type = REC_TYPES.find((x) => { try { return MediaRecorder.isTypeSupported(x); } catch { return false; } });
  if (!type) { setRec(q, { state: 'idle', error: t('rec.unsupported') }); return; }
  setRec(q, { state: 'asking' });
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
  catch (e) { setRec(q, { state: 'idle', error: t(e?.name === 'NotFoundError' ? 'rec.noMic' : 'rec.denied') }); return; }
  const max = D.limits.recordingMaxMs;
  const r = { state: 'recording', stream, chunks: [], startedAt: performance.now() };
  // 32 kbit/s, as VOICE_CONTRACT.md section 6 says: speech stays clear and 30 seconds stay far under the 400 KB limit
  try { r.recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 }); }
  catch { releaseMic(r); setRec(q, { state: 'idle', error: t('rec.unsupported') }); return; }
  r.recorder.addEventListener('dataavailable', (e) => { if (e.data?.size) r.chunks.push(e.data); });
  r.recorder.addEventListener('stop', () => {
    const ms = Math.min(max, Math.round((r.stoppedAt || performance.now()) - r.startedAt));
    releaseMic(r);
    if (recs.get(q.id) !== r) return;   // thrown away meanwhile
    const blob = new Blob(r.chunks, { type: r.recorder.mimeType || type });
    if (!blob.size) { setRec(q, { state: 'idle', error: t('rec.empty') }); return; }
    setRec(q, { state: 'preview', blob, url: URL.createObjectURL(blob), ms });
  });
  r.recorder.addEventListener('error', () => { releaseMic(r); if (recs.get(q.id) === r) setRec(q, { state: 'idle', error: t('rec.failed') }); });
  r.timer = setInterval(() => {
    const ms = performance.now() - r.startedAt;
    if (r.label) r.label.textContent = `${clock(Math.min(ms, max))} / ${clock(max)}`;
    if (r.bar) r.bar.style.width = `${Math.min(100, (ms / max) * 100)}%`;
    if (ms >= max) stopRec(q);    // 30 seconds: it stops by itself
  }, 100);
  setRec(q, r);
  r.recorder.start(250);
}
function stopRec(q) {
  const r = q && recs.get(q.id);
  if (!r || r.state !== 'recording' || r.stoppedAt) return;
  r.stoppedAt = performance.now();
  clearInterval(r.timer);
  try { r.recorder.stop(); } catch { releaseMic(r); setRec(q, { state: 'idle', error: t('rec.failed') }); }
}

async function uploadRec(q) {
  const r = recs.get(q.id);
  if (!r || r.state !== 'preview') return;
  if (needConsent()) return;
  const fail = (msg) => setRec(q, { state: 'preview', blob: r.blob, url: r.url, ms: r.ms, error: msg });
  const bytes = new Uint8Array(await r.blob.arrayBuffer());
  const type = sniffAudio(bytes);
  if (!type || !D.limits.recordingMimes.includes(type)) return fail(t('rec.unsupported'));
  if (bytes.length > D.limits.recordingMaxBytes) return fail(t('rec.tooLarge'));
  if (bytes.length < D.limits.recordingMinBytes) return fail(t('rec.tooShort'));
  setRec(q, { ...r, state: 'uploading', error: null });
  // the consent travels with the sheet: the first recording of a new member saves the sheet first
  if (!D.sheet?.consentAt && !(await save({ quiet: true }))) { if (ui.has(q.id)) fail(''); return; }
  try {
    const res = await sendRaw('PUT', `/me/answers/${q.id}/recording`, bytes, type, { 'X-Duration-Ms': String(r.ms) });
    D.sheet = res.sheet;
    setRec(q, { state: 'idle' });
    refreshStatus();
    toast(t('rec.saved'));
  } catch (e) {
    if (e.status === 423 || e.status === 401) { toast(e.message, 'bad', 5000); recs.delete(q.id); await load(); return; }
    fail(e.message);
  }
}

async function removeRec(q) {
  const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('rec.removeTitle'), text: t('rec.removeP'), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null }, { text: t('rec.remove'), class: 'btn-dark', value: 'yes' }] });
  if (ok !== 'yes') return;
  try {
    const res = await request('DELETE', `/me/answers/${q.id}/recording`);
    D.sheet = res.sheet;
    renderRec(q);
    refreshStatus();
    toast(t('rec.removed'));
  } catch (e) { toast(e.message, 'bad', 5000); if (e.status === 423) await load(); }
}

// --------------------------------------------------------------------------------------------------------- delete
async function deleteMyData() {
  const ok = await dialog({ seal: '!', sealKind: 'bad', title: t('del.title'), text: t('del.p'), buttons: [
    { text: t('del.cancel'), class: 'btn-ghost', value: null },
    { text: t('del.confirm'), class: 'btn-dark', value: 'yes' },
  ] });
  if (ok !== 'yes') return;
  try {
    await request('DELETE', '/me');
    try { localStorage.removeItem(STUDIO_LOCAL_KEY); } catch {}
    leaving = true;   // nothing left to warn about on the way out
    location.href = '/?deleted=1';
  } catch (e) { toast(e.message, 'bad'); }
}

window.addEventListener('beforeunload', (e) => { if (!leaving && (isDirty() || [...recs.values()].some((r) => r.state === 'preview'))) { e.preventDefault(); e.returnValue = ''; } });
window.addEventListener('pagehide', () => { for (const r of recs.values()) releaseMic(r); });

initChrome({ onDelete: deleteMyData }).then(load);
onLang(() => { if (![...recs.values()].some((r) => r.state === 'recording' || r.state === 'uploading')) render(); });
