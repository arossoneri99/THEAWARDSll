// Builds ./dist (the static half of the site): web/ + the avatar catalog + bundled client scripts.
import { build } from 'esbuild';
import { cp, mkdir, rm, readdir } from 'node:fs/promises';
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
});
console.log('built', path.relative(process.cwd(), dist));
