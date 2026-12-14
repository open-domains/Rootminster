import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { AD_SOURCES, CSP_NONCE_PLACEHOLDER, contentSecurityPolicy } from '../../server/core/csp.js';

test('script policy is strict and nonce-based, as AdSense requires', () => {
  const [nonce, ...rest] = contentSecurityPolicy.scriptSrc;
  assert.equal(typeof nonce, 'function');
  assert.equal(nonce({}, { cspNonce: 'abc123' }), "'nonce-abc123'");
  assert.ok(rest.includes("'strict-dynamic'"));
  // 'unsafe-inline' and https: are ignored by browsers that support nonces and
  // 'strict-dynamic'; they only keep very old browsers working.
  assert.ok(rest.includes("'unsafe-inline'"));
  assert.deepEqual(contentSecurityPolicy.scriptSrcAttr, ["'none'"]);
  assert.deepEqual(contentSecurityPolicy.objectSrc, ["'none'"]);
});

test('ad, consent and Turnstile frames and requests are allowed', () => {
  for (const source of ['https://*.googlesyndication.com', 'https://*.doubleclick.net', 'https://*.google.com', 'https://*.adtrafficquality.google']) {
    assert.ok(AD_SOURCES.includes(source), source);
    assert.ok(contentSecurityPolicy.frameSrc.includes(source), `frame-src ${source}`);
    assert.ok(contentSecurityPolicy.imgSrc.includes(source), `img-src ${source}`);
    assert.ok(contentSecurityPolicy.connectSrc.includes(source), `connect-src ${source}`);
  }
  assert.ok(contentSecurityPolicy.frameSrc.includes('https://challenges.cloudflare.com'));
  assert.ok(contentSecurityPolicy.connectSrc.includes('https://www.google-analytics.com'));
  assert.deepEqual(contentSecurityPolicy.frameAncestors, ["'none'"]);
});

test('the Vite build tags scripts with the placeholder the server replaces', () => {
  const viteConfig = readFileSync(new URL('../../vite.config.js', import.meta.url), 'utf8');
  assert.ok(viteConfig.includes(`cspNonce: '${CSP_NONCE_PLACEHOLDER}'`));
});
