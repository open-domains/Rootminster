import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEO_ROUTES, isKnownAppPath, publicSitemapEntries, resolveSeo } from '../../shared/seo.js';

const PUBLIC_ROUTES = [
  '/', '/how-it-works', '/faq', '/about', '/contact', '/privacy-policy', '/cookie-policy',
  '/terms-of-service', '/report-abuse', '/api-docs', '/guides', '/blog',
];

test('public pages have complete unique social metadata', () => {
  const titles = new Set();
  const descriptions = new Set();
  for (const route of PUBLIC_ROUTES) {
    const seo = resolveSeo(route, 'https://open-domains.com');
    assert.match(seo.title, /Open Domains/);
    assert.ok(seo.description.length >= 80, `${route} has a thin description`);
    assert.match(seo.canonical, /^https:\/\/open-domains\.com\//);
    assert.match(seo.image, /^https:\/\/open-domains\.com\//);
    assert.equal(seo.robots, 'index, follow');
    assert.equal(titles.has(seo.title), false, `${route} repeats title ${seo.title}`);
    assert.equal(descriptions.has(seo.description), false, `${route} repeats description`);
    titles.add(seo.title);
    descriptions.add(seo.description);
  }
});

test('private routes are noindexed but still have social metadata', () => {
  for (const route of ['/login', '/register', '/settings', '/admin-dashboard']) {
    const seo = resolveSeo(route, 'https://open-domains.com');
    assert.equal(seo.robots, 'noindex, nofollow');
    assert.ok(seo.title.includes('Open Domains'));
    assert.ok(seo.description.length >= 40);
    assert.match(seo.canonical, /^https:\/\/open-domains\.com\//);
    assert.match(seo.image, /social-preview\.png$/);
  }
});

test('sitemap excludes private and noindex routes', () => {
  const entries = publicSitemapEntries('https://open-domains.com');
  const urls = entries.map((entry) => entry.loc);
  assert.ok(urls.includes('https://open-domains.com/'));
  assert.ok(urls.includes('https://open-domains.com/guides'));
  assert.equal(urls.some((url) => url.includes('/login')), false);
  assert.equal(urls.some((url) => url.includes('/admin-dashboard')), false);
});

test('metadata registry does not point at preview domains', () => {
  const serialized = JSON.stringify(SEO_ROUTES);
  assert.doesNotMatch(serialized, /vercel\.app|netlify\.app|pages\.dev|localhost|preview|verso/i);
});

test('thin pages stay out of search and the sitemap', () => {
  const urls = publicSitemapEntries('https://open-domains.com').map((entry) => entry.path);
  for (const route of ['/showcase', '/rdap', '/login', '/register']) {
    assert.equal(resolveSeo(route).robots, 'noindex, nofollow', route);
    assert.equal(urls.includes(route), false, route);
  }
});

test('sitemap lastmod is only given for pages with a recorded update or publish date', () => {
  const entries = publicSitemapEntries('https://open-domains.com');
  for (const entry of entries) {
    const recorded = SEO_ROUTES[entry.path].updated || SEO_ROUTES[entry.path].published;
    assert.equal(entry.lastmod, recorded, entry.path);
    if (recorded) assert.match(recorded, /^\d{4}-\d{2}-\d{2}$/);
  }
  assert.ok(entries.some((entry) => !entry.lastmod));
});

test('every client route is a known app path and unknown paths are not', () => {
  const app = readFileSync(new URL('../../src/App.jsx', import.meta.url), 'utf8');
  const content = readFileSync(new URL('../../src/content-routes.js', import.meta.url), 'utf8');
  const paths = [
    ...[...app.matchAll(/<Route path="([^"]+)"/g)].map((match) => match[1]),
    ...[...content.matchAll(/path: '([^']+)'/g)].map((match) => match[1]),
  ].filter((path) => path !== '*');
  assert.ok(paths.length > 50);
  for (const path of paths) assert.equal(isKnownAppPath(path.replace(/:[^/]+/g, 'sample')), true, path);
  for (const path of ['/this-page-does-not-exist-xyz', '/guides/nope', '/report-abuse/status/a/b']) {
    assert.equal(isKnownAppPath(path), false, path);
    assert.equal(resolveSeo(path).title, 'Page not found | Open Domains');
    assert.equal(resolveSeo(path).robots, 'noindex, nofollow');
  }
});
