import assert from 'node:assert/strict';
import test from 'node:test';
import { CONSENT_REQUIRED_REGIONS, consentModeDefaults } from '../src/lib/consent-mode.js';

test('ad signals default to denied only where a consent message is required', () => {
  const [regional, global] = consentModeDefaults(false);
  assert.deepEqual(regional.region, [...CONSENT_REQUIRED_REGIONS]);
  for (const key of ['ad_storage', 'ad_user_data', 'ad_personalization']) {
    assert.equal(regional[key], 'denied');
    assert.equal(global[key], 'granted');
  }
  assert.equal(global.region, undefined);
  for (const code of ['DE', 'FR', 'IE', 'NO', 'IS', 'LI', 'GB', 'CH']) assert.ok(CONSENT_REQUIRED_REGIONS.includes(code), code);
  assert.equal(CONSENT_REQUIRED_REGIONS.length, 32);
});

test('analytics storage follows the site cookie choice everywhere', () => {
  for (const allowed of [true, false]) {
    for (const defaults of consentModeDefaults(allowed)) assert.equal(defaults.analytics_storage, allowed ? 'granted' : 'denied');
  }
});
