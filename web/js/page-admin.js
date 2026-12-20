import { initChrome, request, toast, signinUrl } from './site.js';
import { t, onLang, formatTime } from './i18n.js';

const body = document.querySelector('[data-admin-body]');
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
};
const copyBtn = (text) => el('button', { class: 'btn btn-dark btn-sm', type: 'button', text: t('admin.copy'), onclick: async () => {
  try { await navigator.clipboard.writeText(text); toast(t('admin.copied')); } catch { prompt('', text); }
} });

let data = null, me = null, newToken = null;

async function load() {
  try { data = await request('GET', '/admin/api/overview'); }
  catch (e) { data = null; renderDenied(e.status); return; }
  render();
}

function renderDenied(status) {
  body.textContent = '';
  const card = el('div', { class: 'panel-card', style: 'margin-top:26px' });
  if (status === 401 || !me?.user) {
    card.append(el('p', { text: t('admin.signin') }), el('a', { class: 'btn btn-twitch', href: signinUrl('/admin'), text: t('auth.signin') }));
  } else {
    card.append(el('h2', { text: t('admin.denied') }), el('p', {}, t('admin.deniedId', { id: me.user.id })));
  }
  body.append(card);
}

function render() {
  if (!data) return;
  body.textContent = '';
  body.append(el('div', { class: 'cards' },
    el('div', { class: 'card' }, el('div', { class: 'k', text: t('admin.published') }), el('div', { class: 'v', text: String(data.counts.published) })),
    el('div', { class: 'card' }, el('div', { class: 'k', text: t('admin.drafts') }), el('div', { class: 'v', text: String(data.counts.drafts) })),
    el('div', { class: 'card' }, el('div', { class: 'k', text: t('admin.users') }), el('div', { class: 'v', text: String(data.counts.users) })),
  ));

  body.append(el('section', { class: 'panel-card' },
    el('h2', { text: t('admin.api') }), el('p', { text: t('admin.apiP') }),
    el('div', { class: 'copy-row' }, el('code', { text: data.apiBase }), copyBtn(data.apiBase)),
    el('p', { style: 'margin:10px 0 0;font-size:13px;color:var(--muted)' }, 'showId: ', el('code', { text: data.showId }), ' · catalogVersion: ', el('code', { text: data.catalogVersion })),
  ));

  body.append(el('section', { class: 'panel-card' }, el('h2', { text: t('admin.toQuestions') }), el('p', { text: t('admin.toQuestionsP') }),
    el('a', { class: 'btn btn-dark', href: '/admin-questions', text: t('admin.toQuestionsGo') })));

  body.append(el('section', { class: 'panel-card' }, el('h2', { text: t('admin.toSeats') }), el('p', { text: t('admin.toSeatsP') }),
    el('a', { class: 'btn btn-dark', href: '/admin-seats', text: t('admin.toSeatsGo') })));

  const label = el('input', { class: 'input', type: 'text', maxlength: '60', placeholder: t('admin.label') });
  const tokens = el('section', { class: 'panel-card' }, el('h2', { text: t('admin.tokens') }), el('p', { text: t('admin.tokensP') }),
    el('form', { class: 'form-row', onsubmit: async (ev) => {
      ev.preventDefault();
      try { newToken = await request('POST', '/admin/api/tokens', { label: label.value }); await load(); }
      catch (e) { toast(e.message, 'bad'); }
    } }, label, el('button', { class: 'btn btn-gold', type: 'submit', text: t('admin.newToken') })));
  if (newToken) {
    tokens.append(el('div', { class: 'token-box' }, el('p', { text: t('admin.tokenOnce') }),
      el('div', { class: 'copy-row' }, el('code', { text: newToken.token }), copyBtn(newToken.token))));
  }
  if (data.tokens.length) {
    const tb = el('tbody');
    for (const tk of data.tokens) {
      tb.append(el('tr', {},
        el('td', { text: tk.label }),
        el('td', {}, el('span', { class: `pill${tk.revokedAt ? ' off' : ''}`, text: tk.revokedAt ? t('admin.revoked') : t('admin.active') })),
        el('td', { class: 'num', text: formatTime(tk.createdAt) }),
        el('td', { class: 'num', text: tk.lastUsedAt ? formatTime(tk.lastUsedAt) : t('admin.never') }),
        el('td', {}, tk.revokedAt ? '' : el('button', { class: 'btn-link danger', type: 'button', text: t('admin.revoke'), onclick: async () => {
          if (!confirm(`${t('admin.revoke')} — ${tk.label}?`)) return;
          try { await request('POST', `/admin/api/tokens/${tk.id}/revoke`, {}); newToken = null; await load(); } catch (e) { toast(e.message, 'bad'); }
        } })),
      ));
    }
    tokens.append(el('div', { style: 'overflow-x:auto;margin-top:18px' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, ...['admin.label', '', 'admin.created', 'admin.lastUsed', ''].map((k) => el('th', { text: k ? t(k).split('(')[0].trim() : '' })))), tb)));
  }
  body.append(tokens);

  body.append(el('section', { class: 'panel-card' }, el('h2', { text: t('admin.export') }), el('p', { text: t('admin.exportP') }),
    el('a', { class: 'btn btn-dark', href: '/admin/api/export', download: '', text: t('admin.download') })));

  const rt = el('tbody');
  for (const r of data.recent) {
    rt.append(el('tr', {}, el('td', {}, el('bdi', { text: r.twitchLogin || r.twitchUserId })), el('td', { class: 'num', text: String(r.revision) }), el('td', { class: 'num', text: formatTime(r.updatedAt) })));
  }
  body.append(el('section', { class: 'panel-card' }, el('h2', { text: t('admin.recent') }),
    data.recent.length ? el('div', { style: 'overflow-x:auto' }, el('table', { class: 'tbl' },
      el('thead', {}, el('tr', {}, el('th', { text: t('admin.login') }), el('th', { text: t('admin.rev') }), el('th', { text: t('admin.time') }))), rt)) : el('p', { text: '—' })));
}

initChrome().then((m) => { me = m; load(); });
onLang(() => (data ? render() : renderDenied(me?.user ? 403 : 401)));
