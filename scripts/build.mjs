import { build } from 'esbuild';
import { cp, readdir, rm } from 'node:fs/promises';

await rm('dist', { recursive: true, force: true });
const entries = (await readdir('server', { recursive: true }))
  .filter(file => file.endsWith('.mjs'))
  .map(file => `server/${file}`);
await build({
  entryPoints: entries,
  outbase: 'server',
  outdir: 'dist/server',
  platform: 'node',
  format: 'esm',
  target: 'node22',
  outExtension: { '.js': '.mjs' },
});
await cp('server/data/HsqlConnection.java', 'dist/server/data/HsqlConnection.java');
await cp('data/genai/vectorstore.json', 'dist/data/genai/vectorstore.json');
await cp('web/public', 'dist/public', { recursive: true });
await build({
  entryPoints: ['web/main.jsx'],
  outfile: 'dist/public/app.js',
  bundle: true,
  minify: true,
  jsx: 'automatic',
  platform: 'browser',
  define: { 'process.env.NODE_ENV': '"production"' },
});
