import test from 'node:test';
import assert from 'node:assert/strict';
import { articleAuthors, articleStructuredData, formatAuthorNames, isArticlePath, structuredDataScript } from '../shared/authors.js';
import { resolveSeo } from '../shared/seo.js';

const ORIGIN = 'https://open-domains.com';

test('articles are credited to Andrew and James by default', () => {
  assert.equal(formatAuthorNames(articleAuthors({})), 'Andrew and James');
  assert.equal(formatAuthorNames(articleAuthors({ authors: ['james'] })), 'James');
});

test('only guide and blog article paths are articles', () => {
  assert.ok(isArticlePath('/guides/dns-basics/what-is-dns'));
  assert.ok(isArticlePath('/blog/common-dns-mistakes-beginners-make'));
  assert.ok(!isArticlePath('/guides'));
  assert.ok(!isArticlePath('/blog'));
  assert.ok(!isArticlePath('/about'));
});

test('guides get Article structured data with named authors', () => {
  const data = articleStructuredData(resolveSeo('/guides/dns-basics/what-is-dns', ORIGIN), ORIGIN);
  assert.equal(data['@type'], 'Article');
  assert.deepEqual(data.author.map((a) => a.name), ['Andrew', 'James']);
  assert.equal(data.author[0].url, `${ORIGIN}/about#authors`);
  assert.equal(articleStructuredData(resolveSeo('/faq', ORIGIN), ORIGIN), null);
});

test('blog posts credit their actual writer and give their publish date', () => {
  const data = articleStructuredData(resolveSeo('/blog/why-subdomain-requests-get-rejected', ORIGIN), ORIGIN);
  assert.equal(data['@type'], 'BlogPosting');
  assert.deepEqual(data.author.map((a) => a.name), ['Andrew']);
  assert.equal(data.datePublished, '2026-12-15');
  assert.equal('datePublished' in articleStructuredData(resolveSeo('/blog/free-vs-paid-hosting', ORIGIN), ORIGIN), false);
});

test('structured data script cannot break out of its tag', () => {
  const html = structuredDataScript({ headline: '</script><script>alert(1)</script>' });
  assert.ok(!html.slice(0, -'</script>'.length).includes('</script>'));
  assert.equal(structuredDataScript(null), '');
});
