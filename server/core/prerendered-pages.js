import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';

// The empty app root in the built index.html; pre-rendered HTML goes inside it.
export const ROOT_ELEMENT = /<div id="root"[^>]*><\/div>/;

// Reads dist/prerender (written by scripts/prerender.mjs at build time) into a
// map of URL path to HTML. A missing folder just means nothing is pre-rendered.
export async function loadPrerenderedPages(directory) {
  const pages = new Map();
  let entries;
  try {
    entries = await readdir(directory, { recursive: true, withFileTypes: true });
  } catch {
    return pages;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    const file = join(entry.parentPath ?? entry.path, entry.name);
    const path = `/${relative(directory, file).split(sep).join('/').replace(/\.html$/, '')}`;
    pages.set(path === '/index' ? '/' : path, await readFile(file, 'utf8'));
  }
  return pages;
}
