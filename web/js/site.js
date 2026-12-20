// Shared page chrome: language toggle, signed-in user menu, toasts, dialogs, JSON requests.
/** The build this page belongs to (set by scripts/build.mjs). Every catalog / picture URL carries it, so a browser
 * never mixes files of two releases from its cache. */
// eslint-disable-next-line no-undef
export const BUILD = typeof __AW2_BUILD__ !== 'undefined' ? __AW2_BUILD__ : 'dev';
export const v = (url) => `${url}${url.includes('?') ? '&' : '?'}v=${BUILD}`;
import { t, applyI18n, setLang, lang, onLang } from './i18n.js';

export async function request(method, path, body) {
  const init = { method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
  if (body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(path, init); } catch { throw Object.assign(new Error(t('conn.fail')), { status: 0 }); }
  if (res.status === 204) return null;
  let data = null;
  try { data = await res.json(); } catch {}
  if (!res.ok) {
    const first = data?.errors?.[0];
    const msg = first ? (lang() === 'ar' ? first.ar : first.en) : data?.error?.message || `HTTP ${res.status}`;
    throw Object.assign(new Error(msg), { status: res.status, data });
  }
  return data;
}

export function toast(text, kind = 'ok', ms = 3200, action = null) {
  let box = document.querySelector('.toasts');
  if (!box) { box = document.createElement('div'); box.className = 'toasts'; box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.append(document.createTextNode(text));
  if (action) {
    // a toast that can take its change back (e.g. «تراجع» after a garment swap)
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'toast-action'; b.textContent = action.label;
    b.addEventListener('click', () => { el.remove(); action.onClick(); });
    el.append(b);
  }
  box.append(el);
  setTimeout(() => el.remove(), ms);
}

/** A small modal. → Promise<string|null> (the value of the button pressed). */
export function dialog({ seal = 'II', sealKind = '', title, text, buttons }) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal';
    d.innerHTML = `<div class="m-body"><div class="seal ${sealKind}"></div><h2></h2><p></p></div><div class="m-actions"></div>`;
    d.querySelector('.seal').textContent = seal;
    d.querySelector('h2').textContent = title;
    d.querySelector('p').textContent = text;
    const row = d.querySelector('.m-actions');
    for (const b of buttons) {
      const el = document.createElement('button');
      el.className = `btn ${b.class || 'btn-dark'}`;
      el.textContent = b.text;
      el.addEventListener('click', () => { d.close(); resolve(b.value); });
      row.append(el);
    }
    d.addEventListener('cancel', () => resolve(null));
    d.addEventListener('close', () => setTimeout(() => d.remove(), 50));
    document.body.append(d);
    d.showModal();
  });
}

export const signinUrl = (next = location.pathname) => `/auth/login?next=${encodeURIComponent(next)}`;

const TWITCH_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M4.3 2 3 5.4v13.8h4.7V22h2.6l2.8-2.8h3.8L22 14V2H4.3Zm15.9 11.1-2.9 2.9h-4.7l-2.5 2.5V16H6.2V3.8h14v9.3Zm-3-6v5.1h-1.8V7.1h1.8Zm-4.8 0v5.1H10.6V7.1h1.8Z"/></svg>';
export const twitchIcon = () => TWITCH_SVG;

/** Fill the header's account area. → the /me answer (or a signed-out stand-in when the server cannot be reached). */
export async function initChrome({ onDelete } = {}) {
  applyI18n();
  // which release this page is (also in /version.json): visible, so preview and production can be told apart
  const stampHost = document.querySelector('.site-footer .wrap, .site-footer') || document.querySelector('.stage');
  if (stampHost && !document.querySelector('.build-stamp')) {
    const st = document.createElement('div');
    st.className = 'build-stamp'; st.dir = 'ltr'; st.textContent = `build ${BUILD}`;
    stampHost.append(st);
  }
  for (const b of document.querySelectorAll('[data-lang-toggle]')) {
    b.addEventListener('click', () => setLang(lang() === 'ar' ? 'en' : 'ar'));
  }
  const q = new URLSearchParams(location.search);
  const login = q.get('login');
  if (login) {
    toast(t(login === 'cancelled' ? 'auth.cancelled' : login === 'unavailable' ? 'auth.unavailable' : 'auth.failed'), 'bad', 4500);
    q.delete('login');
    history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
  }

  if (q.get('deleted')) {
    toast(t('del.done'), 'ok', 4500);
    q.delete('deleted');
    history.replaceState(null, '', location.pathname + (q.toString() ? `?${q}` : '') + location.hash);
  }

  let me = { user: null };
  try { me = await request('GET', '/me'); } catch {}
  const slot = document.querySelector('[data-account]');
  if (!slot) return me;
  const render = () => {
    slot.textContent = '';
    if (!me.user) {
      const a = document.createElement('a');
      a.className = 'btn btn-twitch btn-sm';
      a.href = signinUrl(location.pathname === '/' ? '/studio' : location.pathname);
      a.innerHTML = `${TWITCH_SVG}<span></span>`;
      a.querySelector('span').textContent = t('auth.signin');
      slot.append(a);
      return;
    }
    const wrap = document.createElement('div');
    wrap.className = 'menu';
    const chip = document.createElement('button');
    chip.className = 'user-chip';
    chip.setAttribute('aria-haspopup', 'menu');
    chip.setAttribute('aria-expanded', 'false');
    const name = document.createElement('span');
    name.className = 'hide-sm';
    name.textContent = me.user.displayName;
    let pic;
    if (me.user.image) { pic = document.createElement('img'); pic.src = me.user.image; pic.alt = ''; pic.referrerPolicy = 'no-referrer'; }
    else { pic = document.createElement('span'); pic.className = 'ph'; pic.textContent = me.user.login.slice(0, 1).toUpperCase(); }
    chip.append(name, pic);
    const pop = document.createElement('div');
    pop.className = 'menu-pop';
    pop.hidden = true;
    pop.setAttribute('role', 'menu');
    const item = (text, onClick, cls = '', href = null) => {
      const el = document.createElement(href ? 'a' : 'button');
      if (href) el.href = href;
      el.textContent = text;
      if (cls) el.className = cls;
      el.setAttribute('role', 'menuitem');
      if (onClick) el.addEventListener('click', onClick);
      pop.append(el);
    };
    if (location.pathname !== '/studio') item(t('auth.studio'), null, '', '/studio');
    if (location.pathname !== '/seats') item(t('auth.seats'), null, '', '/seats');
    if (location.pathname !== '/answers') item(t('auth.answers'), null, '', '/answers');
    if (me.user.isAdmin && location.pathname !== '/admin') item(t('auth.admin'), null, '', '/admin');
    if (me.user.isAdmin && location.pathname !== '/admin-questions') item(t('auth.adminQuestions'), null, '', '/admin-questions');
    if (me.user.isAdmin && location.pathname !== '/admin-seats') item(t('auth.adminSeats'), null, '', '/admin-seats');
    item(t('auth.signout'), async () => {
      try { await request('POST', '/auth/logout'); } catch {}
      location.href = '/';
    });
    if (onDelete) { pop.append(document.createElement('hr')); item(t('auth.delete'), onDelete, 'danger'); }
    chip.addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; chip.setAttribute('aria-expanded', String(!pop.hidden)); });
    document.addEventListener('click', () => { pop.hidden = true; chip.setAttribute('aria-expanded', 'false'); });
    wrap.append(chip, pop);
    slot.append(wrap);
  };
  render();
  onLang(render);
  return me;
}
