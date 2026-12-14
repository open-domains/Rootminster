import assert from 'node:assert/strict';
import test from 'node:test';
import { adsAllowedForUser, adsAllowedOnPath, adsenseScriptUrl, publicAdsConfig } from '../../shared/ads.js';
import { MODULE_DEFINITIONS } from '../../server/core/module-settings.js';

test('ads only run on guides, blog posts and their index pages', () => {
  for (const path of ['/guides', '/guides/', '/guides/dns-record-types/a-record', '/blog', '/blog/free-vs-paid-hosting?x=1']) {
    assert.equal(adsAllowedOnPath(path), true, path);
  }
  for (const path of ['/', '/login', '/register', '/showcase', '/rdap', '/privacy-policy', '/user-dashboard', '/admin-settings', '/guidesx', '/this-page-does-not-exist']) {
    assert.equal(adsAllowedOnPath(path), false, path);
  }
});

test('signed-in admins and staff never get ads', () => {
  assert.equal(adsAllowedForUser(null), true);
  assert.equal(adsAllowedForUser({ role: 'user' }), true);
  assert.equal(adsAllowedForUser({ role: 'staff' }), false);
  assert.equal(adsAllowedForUser({ role: 'admin' }), false);
});

test('public ads config drops placeholder and malformed slot IDs', () => {
  assert.deepEqual(publicAdsConfig({ enabled: false, publisher_id: 'ca-pub-3119327652471615', in_article_slot: '1234567890' }), { enabled: false });
  assert.deepEqual(publicAdsConfig({ enabled: true, publisher_id: 'pub-123' }), { enabled: false });
  assert.deepEqual(publicAdsConfig({
    enabled: true,
    publisher_id: 'ca-pub-3119327652471615',
    in_article_slot: '1111111111',
    article_end_slot: ' 4829105736 ',
    index_slot: 'abc',
  }), { enabled: true, client: 'ca-pub-3119327652471615', slots: { article_end: '4829105736' } });
});

test('the AdSense loader URL carries the publisher ID', () => {
  assert.equal(adsenseScriptUrl('ca-pub-3119327652471615'), 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3119327652471615');
});

test('the AdSense module starts disabled and holds no fake slot IDs', () => {
  const definition = MODULE_DEFINITIONS.adsense;
  assert.equal(definition.defaultEnabled, false);
  const env = definition.env();
  assert.equal(env.enabled, false);
  assert.deepEqual(definition.fields.map((field) => field.key), ['publisher_id', 'in_article_slot', 'article_end_slot', 'index_slot']);
  assert.deepEqual(publicAdsConfig({ ...env, enabled: true }).slots, {});
});
