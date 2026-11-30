import { build } from 'esbuild';
import { readdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
const entries = (await readdir('server', { recursive: true })).filter(file => file.endsWith('.mjs'));
await build({
  entryPoints: entries.map(file => 'server/' + file), outbase: 'server', outdir: 'dist/server',
  platform: 'node', format: 'esm', target: 'node22', outExtension: { '.js': '.mjs' },
});
