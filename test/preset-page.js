// Test-only page (built when AW2_PARITY=1): renders appearances for the studio's preset pictures.
// window.show(app, view) → resolves when drawn. view: 'head' (front head shot) or 'body' (front, full figure).
import { AvatarView } from '../web/js/avatar3d.js';
import { validateAppearance } from '../src/shared/avatarSchema.js';

const [catalog, kit] = await Promise.all(['/catalog/catalog.json', '/catalog/kit.json'].map((u) => fetch(u).then((r) => r.json())));
const v = new AvatarView(document.querySelector('canvas'), { kit, catalog });
v.noBlink = true;
window.show = async (app, view) => {
  const res = validateAppearance(app, catalog);
  if (!res.ok) throw new Error(JSON.stringify(res.errors));
  await v.setAppearance(res.appearance);
  v.expr.blink = 0;
  const h = v.height;
  const head = view === 'head';
  const fov = head ? 20 : 24, y = (head ? 0.925 : 0.52) * h, d = (head ? 1.05 : 4.4) * h / 1.75;
  v.controls.enabled = false; v.controls.minDistance = 0; v.controls.maxDistance = Infinity;
  v.camera.fov = fov; v.camera.updateProjectionMatrix();
  v.controls.target.set(0, y, 0);
  v.camera.position.set(0, y, d);
  v.camera.lookAt(0, y, 0);
  v.dirty = true;
  await new Promise((r) => setTimeout(r, 400));
  return true;
};
window.catalog = catalog;
document.body.dataset.ready = '1';
