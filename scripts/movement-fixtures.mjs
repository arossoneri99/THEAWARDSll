// Writes the two movement fixtures of AVATAR_CONTRACT.md section 3b from the current catalogs and proves them with the
// validator before writing (a fixture that does not behave as described stops the script):
//   fixtures-movement/valid_movement.json          two profiles with a complete movement profile (calm in a bisht, energetic in a suit)
//   fixtures-movement/warn_movement_unknown.json   a movement with an unknown preset, an unknown id and an unknown field:
//                                                  accepted, the unknown parts dropped with warnings
//   node scripts/movement-fixtures.mjs            write          --check   write nothing, exit 1 when a file is stale
// They live in their own folder: the show application's contract generator owns fixtures/ (it removes every file
// there that it did not write, and its tests read every entry of that folder).
// Run it again after the avatar catalog or the motion catalog changes (the records carry `catalogVersion`).
// All identities are fictional and both envelopes carry "fixture": true.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { validateRecord, validateAppearance, defaultAppearance, parseAvatarInput } from '../src/shared/avatarSchema.js';
import { fromPreset, resolveMovement } from '../src/shared/motionCatalog.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const catalog = JSON.parse(await readFile(path.join(root, 'catalog', 'catalog.json'), 'utf8'));
const check = process.argv.includes('--check');
const SHOW = 'awards2';

function appearance(base, outfit) {
  const a = defaultAppearance(catalog, base);
  a.clothing = { outfit: { id: outfit } };          // catalog defaults fill the colours; no headwear
  const v = validateAppearance(a, catalog);
  if (!v.ok) throw new Error(`appearance ${outfit}: ${v.errors.map((e) => e.en).join(' ')}`);
  return v.appearance;
}
const record = (n, app, movement, updatedAt) => ({
  schemaVersion: 1, catalogVersion: catalog.catalogVersion, showId: SHOW, twitchUserId: `9000000${n}`, twitchLogin: `fixture_viewer_${n}`,
  revision: 1, updatedAt, appearance: app, ...(movement ? { movement } : {}),
});
const envelope = (profiles) => ({ format: 'awards-avatars', schemaVersion: 1, catalogVersion: catalog.catalogVersion, showId: SHOW, exportedAt: '2026-12-09T00:00:00Z', profiles, next: null, fixture: true });

const files = {
  'valid_movement.json': envelope([
    record(48, appearance('M', 'thobe_bisht'), fromPreset('calm'), '2026-12-09T09:00:00Z'),
    record(49, appearance('M', 'suit_notch'), fromPreset('energetic'), '2026-12-09T09:05:00Z'),
  ]),
  'warn_movement_unknown.json': envelope([
    record(50, appearance('F', 'abaya'), { version: 1, preset: 'moonwalker', walk: 'walk_confident', sit: 'sit_on_the_floor', speech: 'speech_expressive', dance: 'robot' }, '2026-12-09T09:10:00Z'),
  ]),
};

// ---- proof
const judge = (env) => { const p = parseAvatarInput(env); if (!p.ok) throw new Error('envelope'); return p.profiles.map((r) => validateRecord(r, catalog, { envelope: p.envelope, expectShowId: SHOW })); };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
for (const [i, v] of judge(files['valid_movement.json']).entries()) {
  const src = files['valid_movement.json'].profiles[i];
  if (!v.ok || v.warnings.length) throw new Error(`valid_movement[${i}]: ${JSON.stringify([...v.errors, ...v.warnings])}`);
  if (!same(v.record, src)) throw new Error(`valid_movement[${i}] is not canonical`);
  // every choice of both fixtures really plays with its outfit (nothing falls back)
  const id = src.appearance.clothing.outfit.id;
  const traits = { long: /^(thobe|abaya|gown|wizard)/.test(id), cloak: /bisht/.test(id), jacket: /^(suit|tux|blazer)/.test(id) };
  const swapped = Object.entries(resolveMovement(src.movement, traits)).filter(([, r]) => r.why !== 'chosen').map(([s]) => s);
  if (swapped.length) throw new Error(`valid_movement[${i}]: ${id} cannot do ${swapped.join(', ')}`);
}
{
  const [v] = judge(files['warn_movement_unknown.json']);
  const codes = v.warnings.map((w) => w.code).sort().join(' ');
  if (!v.ok || codes !== 'movement-unknown-field movement-unknown-id movement-unknown-preset') throw new Error(`warn_movement_unknown: ${codes} ${JSON.stringify(v.errors)}`);
  if (!same(v.record.movement, { version: 1, walk: 'walk_confident', speech: 'speech_expressive' })) throw new Error('warn_movement_unknown: stored movement');
}

await mkdir(path.join(root, 'fixtures-movement'), { recursive: true });
let stale = 0;
for (const [name, env] of Object.entries(files)) {
  const file = path.join(root, 'fixtures-movement', name);
  const text = `${JSON.stringify(env, null, 2)}\n`;
  let cur = null;
  try { cur = (await readFile(file, 'utf8')).replace(/\r\n/g, '\n'); } catch {}
  if (cur === text) continue;
  stale++;
  if (check) console.log('stale:', `fixtures-movement/${name}`);
  else { await writeFile(file, text); console.log('wrote', `fixtures-movement/${name}`); }
}
if (check && stale) process.exit(1);
console.log(check ? 'movement fixtures: up to date' : `movement fixtures: ${stale} file(s) written, both proven with the validator (catalog ${catalog.catalogVersion})`);
