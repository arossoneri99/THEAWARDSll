// Builds ./dist (the static half of the site): web/ + the avatar catalog + bundled client scripts.
import { build } from 'esbuild';
import { cp, mkdir, rm, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// AW2_DIST: another output folder (a second local server can then build without wiping the first one's files)
const dist = path.resolve(root, process.env.AW2_DIST || 'dist');
await mkdir(dist, { recursive: true });
for (const f of await readdir(dist)) await rm(path.join(dist, f), { recursive: true, force: true });

// static files (the page scripts are bundled below)
await cp(path.join(root, 'web'), dist, { recursive: true, filter: (src) => !src.includes(`${path.sep}js${path.sep}`) && !src.endsWith(`${path.sep}js`) });
// the catalog the editor and the 3D view read (same files as the show application's kit)
await cp(path.join(root, 'catalog'), path.join(dist, 'catalog'), { recursive: true });

// ---- the motion player of «الحركة والتعبير». The studio imports it as 'aw2:motion' (lazily, when the tab opens):
// web/js/motion/<entry> when the player is there, otherwise the stand-in web/js/motion-stub.js, which has the same
// interface and animates nothing. AW2_MOTION=stub forces the stand-in; AW2_MOTION=<file> names another entry file.
const motionDir = path.join(root, 'web', 'js', 'motion');
const motionStub = path.join(root, 'web', 'js', 'motion-stub.js');
const motionWant = process.env.AW2_MOTION || '';
const motionReal = motionWant === 'stub' ? null
  : [motionWant, 'index.js', 'stage.js', 'motionStage.js', 'MotionStage.js', 'motion.js'].filter(Boolean).map((f) => path.join(motionDir, f)).find((f) => existsSync(f)) || null;
const motionPlugin = { name: 'aw2-motion', setup(b) { b.onResolve({ filter: /^aw2:motion$/ }, () => ({ path: motionReal || motionStub })); } };

// ---- build id: git revision + a hash of everything that is served, so every release has its own asset URLs
async function hashDir(dir, h) {
  for (const f of (await readdir(dir)).sort()) {
    const p = path.join(dir, f);
    if ((await stat(p)).isDirectory()) await hashDir(p, h);
    else { h.update(path.relative(root, p)); h.update(await readFile(p)); }
  }
}
const h = createHash('sha256');
for (const d of ['web', 'catalog', 'src']) await hashDir(path.join(root, d), h);
let rev = 'nogit';
try { rev = execSync('git rev-parse --short HEAD', { cwd: root }).toString().trim(); } catch {}
const BUILD = `${rev}-${h.digest('hex').slice(0, 8)}`;
const catalog = JSON.parse(await readFile(path.join(root, 'catalog', 'catalog.json'), 'utf8'));
const kitHash = createHash('sha256').update(await readFile(path.join(root, 'catalog', 'kit.json'))).digest('hex').slice(0, 12);
await writeFile(path.join(dist, 'version.json'), JSON.stringify({ build: BUILD, gitCommit: rev, catalogVersion: catalog.catalogVersion, kitHash,
  motionPlayer: motionReal ? path.relative(root, motionReal).split(path.sep).join('/') : 'stand-in',
  counts: Object.fromEntries(['outfits', 'headwear', 'facialHair', 'accessories', 'hair'].map((k) => [k, catalog[k].length])), builtAt: new Date().toISOString() }, null, 1));

const entries = Object.fromEntries((await readdir(path.join(root, 'web', 'js'))).filter((f) => /^page-.*\.js$/.test(f)).map((f) => [f.replace(/\.js$/, ''), path.join(root, 'web', 'js', f)]));
if (process.env.AW2_PARITY === '1') {
  // test only: the parity page and its fixtures (never part of a deploy)
  entries['parity-page'] = path.join(root, 'test', 'parity-page.js');
  entries['preset-page'] = path.join(root, 'test', 'preset-page.js');
  await cp(path.join(root, 'test', 'render-preset.html'), path.join(dist, 'render-preset.html'));
  await cp(path.join(root, 'test', 'render-parity.html'), path.join(dist, 'render-parity.html'));
  await cp(path.join(root, 'parity'), path.join(dist, 'parity'), { recursive: true });
  // the motion lab (stream webrt): any fixture appearance with any movement, two profiles side by side
  if (existsSync(path.join(root, 'test', 'motion-lab.js'))) {
    entries['motion-lab'] = path.join(root, 'test', 'motion-lab.js');
    await cp(path.join(root, 'test', 'motion-lab.html'), path.join(dist, 'motion-lab.html'));
  }
}
await build({
  entryPoints: entries,
  outdir: path.join(dist, 'js'),
  bundle: true,
  format: 'esm',
  splitting: true,
  minify: true,
  sourcemap: false,
  target: ['es2022'],
  chunkNames: 'chunks/[name]-[hash]',
  logLevel: 'warning',
  loader: { '.json': 'json' },
  define: { __AW2_BUILD__: JSON.stringify(BUILD) },
  plugins: [motionPlugin],
});
// AW2_OVERLAY: a folder copied over the output last — local experiments only (e.g. trial thumbnails); never set for a deploy
if (process.env.AW2_OVERLAY) await cp(path.resolve(root, process.env.AW2_OVERLAY), dist, { recursive: true });
console.log('built', path.relative(process.cwd(), dist), BUILD, catalog.catalogVersion, `motion: ${motionReal ? path.relative(root, motionReal) : 'stand-in (web/js/motion-stub.js)'}`);
