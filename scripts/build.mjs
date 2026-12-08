// Builds ./dist (the static half of the site): web/ + the avatar catalog + bundled client scripts.
import { build } from 'esbuild';
import { cp, mkdir, rm, readdir, readFile, writeFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
await mkdir(dist, { recursive: true });
for (const f of await readdir(dist)) await rm(path.join(dist, f), { recursive: true, force: true });

// static files (the page scripts are bundled below)
await cp(path.join(root, 'web'), dist, { recursive: true, filter: (src) => !src.includes(`${path.sep}js${path.sep}`) && !src.endsWith(`${path.sep}js`) });
// the catalog the editor and the 3D view read (same files as the show application's kit)
await cp(path.join(root, 'catalog'), path.join(dist, 'catalog'), { recursive: true });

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
  counts: Object.fromEntries(['outfits', 'headwear', 'facialHair', 'accessories', 'hair'].map((k) => [k, catalog[k].length])), builtAt: new Date().toISOString() }, null, 1));

const entries = Object.fromEntries((await readdir(path.join(root, 'web', 'js'))).filter((f) => /^page-.*\.js$/.test(f)).map((f) => [f.replace(/\.js$/, ''), path.join(root, 'web', 'js', f)]));
if (process.env.AW2_PARITY === '1') {
  // test only: the parity page and its fixtures (never part of a deploy)
  entries['parity-page'] = path.join(root, 'test', 'parity-page.js');
  entries['preset-page'] = path.join(root, 'test', 'preset-page.js');
  await cp(path.join(root, 'test', 'render-preset.html'), path.join(dist, 'render-preset.html'));
  await cp(path.join(root, 'test', 'render-parity.html'), path.join(dist, 'render-parity.html'));
  await cp(path.join(root, 'parity'), path.join(dist, 'parity'), { recursive: true });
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
});
console.log('built', path.relative(process.cwd(), dist), BUILD, catalog.catalogVersion);
