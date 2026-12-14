import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ROOT_ELEMENT, loadPrerenderedPages } from '../../server/core/prerendered-pages.js';
import { SEO_ROUTES } from '../../shared/seo.js';
import { CONTENT_ROUTES } from '../../src/content-routes.js';

test('pre-rendered files map to their URL paths', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'prerender-'));
  await mkdir(join(directory, 'guides', 'dns-basics'), { recursive: true });
  await writeFile(join(directory, 'index.html'), '<main>Home</main>');
  await writeFile(join(directory, 'guides.html'), '<main>Guides</main>');
  await writeFile(join(directory, 'guides', 'dns-basics', 'what-is-dns.html'), '<main>DNS</main>');
  const pages = await loadPrerenderedPages(directory);
  assert.deepEqual([...pages.keys()].sort(), ['/', '/guides', '/guides/dns-basics/what-is-dns']);
  assert.equal(pages.get('/guides/dns-basics/what-is-dns'), '<main>DNS</main>');
});

test('a missing pre-render folder means nothing is pre-rendered', async () => {
  assert.equal((await loadPrerenderedPages(join(tmpdir(), 'does-not-exist-rootminster'))).size, 0);
});

test('the root element pattern matches the built index.html root', () => {
  assert.match('<div id="root" class="notranslate" translate="no"></div>', ROOT_ELEMENT);
});

test('every pre-rendered route is an indexable public page', () => {
  assert.ok(CONTENT_ROUTES.length >= 40);
  for (const { path } of CONTENT_ROUTES) {
    assert.ok(SEO_ROUTES[path], path);
    assert.notEqual(SEO_ROUTES[path].noindex, true, path);
  }
});
