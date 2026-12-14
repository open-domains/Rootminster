// Pre-renders the public content pages into dist/prerender/*.html after
// `vite build`. The server places each file inside <div id="root"> for its
// path, so crawlers see the article text without running JavaScript.
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ssrOut = join(root, 'node_modules', '.cache', 'rootminster-prerender');
const output = join(root, 'dist', 'prerender');

await build({
  root,
  logLevel: 'error',
  build: { ssr: 'src/prerender-entry.jsx', outDir: ssrOut, emptyOutDir: true, rollupOptions: { output: { format: 'es', entryFileNames: 'entry.mjs' } } },
  ssr: { noExternal: true },
});

const { PRERENDER_PATHS, renderPage } = await import(pathToFileURL(join(ssrOut, 'entry.mjs')).href);
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
for (const path of PRERENDER_PATHS) {
  const html = await renderPage(path);
  const file = join(output, path === '/' ? 'index.html' : `${path.slice(1)}.html`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, html);
}
await rm(ssrOut, { recursive: true, force: true });
console.log(`Pre-rendered ${PRERENDER_PATHS.length} pages into dist/prerender`);
