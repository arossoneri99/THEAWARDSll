import { initChrome, v } from './site.js';
import { label, onLang } from './i18n.js';

initChrome();

const box = document.querySelector('[data-wardrobe]');
if (box) {
  fetch(v('/catalog/catalog.json')).then((r) => r.json()).then((catalog) => {
    const items = [
      ...catalog.outfits.map((it) => ({ it, src: v(`/catalog/thumbs/outfits/${it.id}.png`) })),
      ...catalog.headwear.map((it) => ({ it, src: v(`/catalog/thumbs/headwear/${it.id}.png`) })),
    ];
    const render = () => {
      box.textContent = '';
      for (const { it, src } of items) {
        const fig = document.createElement('figure');
        const img = document.createElement('img');
        img.src = src; img.alt = ''; img.width = 256; img.height = 384;
        const cap = document.createElement('figcaption');
        cap.textContent = label(it);
        fig.append(img, cap);
        box.append(fig);
      }
    };
    render();
    onLang(render);
  }).catch(() => {});
}
