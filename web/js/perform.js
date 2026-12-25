// «الأداء الصوتي»: the button beside a text field, its menu (ضحكة · بهمس · بهدوء, with an example of what is heard),
// and what the field does with a tag typed by hand. The rules are the shared ones (src/shared/audioTags.js): the
// same file turns [ضحكة] into ElevenLabs' [laughs] when the sound is made.
import { t, lang } from './i18n.js';
import { el } from './ui.js';
import { AUDIO_TAGS, toDisplay, unknownTags, tagLabel } from '../../src/shared/audioTags.js';

let open = null;   // the one menu that is open
document.addEventListener('pointerdown', (e) => { if (open && !open.wrap.contains(e.target)) open.close(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { const m = open; m.close(); m.btn.focus(); } });

/**
 * @param {HTMLTextAreaElement} ta   the field the performances are written into
 * @returns {{ wrap: HTMLElement, hint: HTMLElement, tidy: () => void }}  the button with its menu · the line that
 *   names a bracket that is no performance · "write every known tag the one right way now"
 */
export function performControl(ta) {
  const hint = el('p', { class: 'perf-hint', role: 'status' });
  const menu = el('div', { class: 'perf-menu', role: 'menu', hidden: true, 'aria-label': t('perf.btn') });
  const btn = el('button', { class: 'btn btn-ghost btn-sm perf-btn', type: 'button', 'aria-haspopup': 'menu', 'aria-expanded': 'false', text: t('perf.btn') });
  const wrap = el('div', { class: 'perf' }, btn, menu);
  let caret = null;   // where the cursor was when the field was last used (a click on the button may take the focus away)

  const fire = () => ta.dispatchEvent(new Event('input', { bubbles: true }));
  const paintHint = () => { const u = unknownTags(ta.value); hint.textContent = u.length ? t('perf.unknown', { tag: u.join(' ') }) : ''; };
  const keep = () => { if (document.activeElement === ta) caret = [ta.selectionStart, ta.selectionEnd]; };
  for (const ev of ['keyup', 'click', 'select', 'input', 'focus']) ta.addEventListener(ev, keep);
  ta.addEventListener('input', paintHint);

  /** [laughs], [laguth[ … → the tag as this page writes it. The cursor stays where it was in the sentence. */
  function tidy() {
    const fixed = toDisplay(ta.value, lang());
    if (fixed === ta.value) return;
    if (caret) caret = caret.map((p) => toDisplay(ta.value.slice(0, p), lang()).length);
    ta.value = fixed;
    fire();
  }
  ta.addEventListener('blur', tidy);

  const api = {
    wrap, btn,
    close() { menu.hidden = true; btn.setAttribute('aria-expanded', 'false'); if (open === api) open = null; },
    show() { if (open && open !== api) open.close(); menu.hidden = false; btn.setAttribute('aria-expanded', 'true'); open = api; menu.querySelector('.perf-item')?.focus(); },
  };
  btn.addEventListener('click', () => (menu.hidden ? api.show() : api.close()));

  function insert(tag) {
    const label = `[${tagLabel(tag.id, lang())}]`;
    const v = ta.value;
    const [a, b] = caret && caret[0] <= v.length && caret[1] <= v.length ? caret : [v.length, v.length];
    const before = v.slice(0, a), after = v.slice(b);
    const piece = `${before && !/\s$/.test(before) ? ' ' : ''}${label}${/^\s/.test(after) ? '' : ' '}`;
    ta.value = before + piece + after;
    const pos = (before + piece).length + (/^\s/.test(after) ? 1 : 0);
    api.close();
    ta.focus();
    ta.setSelectionRange(pos, pos);
    caret = [pos, pos];
    fire();
  }

  const items = AUDIO_TAGS.map((tag) => el('button', { class: 'perf-item', type: 'button', role: 'menuitem', onclick: () => insert(tag) },
    el('b', { text: tagLabel(tag.id, lang()) }), el('small', { text: t(`perf.${tag.id}P`) })));
  menu.append(...items,
    el('div', { class: 'perf-ex' },
      el('span', { class: 'h', text: t('perf.exTitle') }),
      el('p', { class: 'line', dir: 'auto', text: t('perf.ex') }),
      el('p', { text: t('perf.exHear') }),
      el('p', { class: 'how', text: t('perf.howto') })));
  menu.addEventListener('keydown', (e) => {
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus();
  });

  paintHint();
  return { wrap, hint, tidy };
}
