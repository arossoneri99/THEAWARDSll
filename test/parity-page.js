// Test-only page (built when AW2_PARITY=1): renders parity/fixtures/kit_fixture_NN.json like the reference studio.
import { AvatarView } from '../web/js/avatar3d.js';
import { validateRecord } from '../src/shared/avatarSchema.js';
import * as THREE from 'three';

const q = new URLSearchParams(location.search);
const n = q.get('n') || '01';
const view = q.get('view') || 'body_front';
const [catalog, kit, rec] = await Promise.all(['/catalog/catalog.json', '/catalog/kit.json', `/parity/fixtures/kit_fixture_${n}.json`].map((u) => fetch(u).then((r) => r.json())));
const record = rec.profiles ? rec.profiles[0] : rec;
const app = validateRecord(record, catalog, { fixture: true }).record.appearance;
const v = new AvatarView(document.querySelector('canvas'), { kit, catalog });
await v.setAppearance(app);
if (q.get('smile')) { v.expr.smile = 1; }
const h = v.height;
const head = view.startsWith('head');
const fov = head ? 20 : 24, y = (head ? 0.925 : 0.52) * h, d = (head ? 1.05 : 4.4) * h / 1.75;
const az = view.endsWith('34') ? THREE.MathUtils.degToRad(35) : 0;
v.controls.enabled = false; v.controls.minDistance = 0; v.controls.maxDistance = Infinity;
v.camera.fov = fov; v.camera.updateProjectionMatrix();
v.controls.target.set(0, y, 0);
v.camera.position.set(Math.sin(az) * d, y, Math.cos(az) * d);
v.camera.lookAt(0, y, 0);
v.dirty = true;
setTimeout(() => { document.body.dataset.ready = '1'; }, 1500);
