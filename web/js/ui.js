// Small helpers shared by the «أسئلة الحفل» page and its organisers' page.
import { t, lang } from './i18n.js';

/** Build an element: `class`, `text`, `on<event>` handlers, anything else is an attribute; false / null are skipped. */
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
}

/** A request whose body is raw bytes (a recording, a voice sample). Errors carry the server's message in the page's language. */
export async function sendRaw(method, path, bytes, type, headers = {}) {
  let res;
  try { res = await fetch(path, { method, headers: { Accept: 'application/json', 'Content-Type': type, ...headers }, body: bytes, credentials: 'same-origin' }); }
  catch { throw Object.assign(new Error(t('conn.fail')), { status: 0 }); }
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

/** 0:07 */
export const clock = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
export const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(n % 1048576 ? 1 : 0)} MB` : `${n ? Math.max(1, Math.round(n / 1024)) : 0} KB`);

/** One sound at a time on a page: `toggle(key, url, onChange)` starts it, or stops it when it is the one playing. */
export function soloPlayer() {
  let audio = null, key = null, notify = null;
  const stop = () => {
    if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
    const n = notify; audio = null; key = null; notify = null;
    if (n) n(false);
  };
  return {
    stop,
    playing: () => key,
    toggle(k, url, onChange) {
      const same = key === k;
      stop();
      if (same) return;
      audio = new Audio(url); key = k; notify = onChange;
      audio.preload = 'auto';
      audio.addEventListener('ended', stop);
      audio.addEventListener('error', () => { stop(); onChange?.(false, true); });
      onChange?.(true);
      audio.play().catch(() => { if (key === k) { stop(); onChange?.(false, true); } });
    },
  };
}

export const ICON = {
  mic: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 15a3.5 3.5 0 0 0 3.5-3.5v-6a3.5 3.5 0 0 0-7 0v6A3.5 3.5 0 0 0 12 15Zm6-3.5a1 1 0 1 0-2 0 4 4 0 0 1-8 0 1 1 0 1 0-2 0 6 6 0 0 0 5 5.9V20H8.5a1 1 0 1 0 0 2h7a1 1 0 1 0 0-2H13v-2.6a6 6 0 0 0 5-5.9Z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.6v12.8a1 1 0 0 0 1.5.9l10.6-6.4a1 1 0 0 0 0-1.8L9.5 4.7A1 1 0 0 0 8 5.6Z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/></svg>',
  up: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6 14 6-6 6 6"/></svg>',
  down: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" d="m6 10 6 6 6-6"/></svg>',
};
/** A button with one of the icons above (trusted markup only) and, optionally, a label. */
export function iconBtn(icon, props = {}, label = '') {
  const b = el('button', { type: 'button', ...props });
  b.innerHTML = ICON[icon];
  if (label) b.append(el('span', { text: label }));
  return b;
}
