import assert from 'node:assert/strict';
import test from 'node:test';
import { timeUntilExpiry } from '../../shared/domain-expiry.js';
import {
  IANA_RDAP_BOOTSTRAP,
  lookupDomainExpiry,
  parseRdapExpiry,
  rdapBaseForTld,
  refreshAllDomainExpiry,
  resetRdapBootstrapCache,
} from '../../server/lib/domain-expiry.js';

const NOW = new Date('2026-12-31T20:00:00Z');
const BOOTSTRAP = {
  services: [
    [['app', 'dev'], ['https://pubapi.registry.google/rdap/']],
    [['org'], ['http://insecure.example/', 'https://rdap.publicinterestregistry.org/rdap']],
  ],
};
const EXPIRY = {
  'is-cool.dev': '2029-01-16T12:00:00Z',
  'is-a-fullstack.dev': '2029-03-03T08:30:00Z',
  'is-local.org': '2027-12-03T23:59:59Z',
};

function fakeRegistry(calls = []) {
  return async (url) => {
    calls.push(String(url));
    if (url === IANA_RDAP_BOOTSTRAP) return Response.json(BOOTSTRAP);
    const name = decodeURIComponent(String(url).split('/domain/')[1] || '');
    if (!EXPIRY[name]) return new Response('not found', { status: 404 });
    return Response.json({ ldhName: name, events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }, { eventAction: 'expiration', eventDate: EXPIRY[name] }] });
  };
}

test('time left reads naturally and gets more urgent near the date', () => {
  assert.deepEqual(timeUntilExpiry('2027-12-03T00:00:00Z', NOW), { days: 337, tone: 'ok', label: '11 months, 3 days' });
  assert.deepEqual(timeUntilExpiry('2029-03-03T00:00:00Z', NOW), { days: 793, tone: 'ok', label: '2 years, 2 months' });
  assert.deepEqual(timeUntilExpiry('2027-12-31T00:00:00Z', NOW), { days: 365, tone: 'ok', label: '1 year' });
  assert.deepEqual(timeUntilExpiry('2027-03-15T00:00:00Z', NOW), { days: 74, tone: 'warning', label: '2 months, 15 days' });
  assert.deepEqual(timeUntilExpiry('2027-01-10T00:00:00Z', NOW), { days: 10, tone: 'danger', label: '10 days' });
  assert.deepEqual(timeUntilExpiry('2027-01-01T00:00:00Z', NOW), { days: 1, tone: 'danger', label: '1 day' });
  assert.deepEqual(timeUntilExpiry('2026-12-31T23:00:00Z', NOW), { days: 0, tone: 'danger', label: 'Expires today' });
  assert.deepEqual(timeUntilExpiry('2026-12-25T00:00:00Z', NOW), { days: -6, tone: 'expired', label: 'Expired 6 days ago' });
  assert.equal(timeUntilExpiry(null, NOW), null);
  assert.equal(timeUntilExpiry('not a date', NOW), null);
});

test('the RDAP base comes from the IANA bootstrap, https only', () => {
  assert.equal(rdapBaseForTld(BOOTSTRAP, 'dev'), 'https://pubapi.registry.google/rdap/');
  assert.equal(rdapBaseForTld(BOOTSTRAP, 'ORG'), 'https://rdap.publicinterestregistry.org/rdap/');
  assert.equal(rdapBaseForTld(BOOTSTRAP, 'xyz'), null);
});

test('the expiry is the expiration event of the RDAP record', () => {
  assert.equal(parseRdapExpiry({ events: [{ eventAction: 'expiration', eventDate: '2031-08-17T10:00:00Z' }] }), '2031-08-17T10:00:00.000Z');
  assert.equal(parseRdapExpiry({ events: [{ eventAction: 'registration', eventDate: '2020-01-01T00:00:00Z' }] }), null);
  assert.equal(parseRdapExpiry({}), null);
});

test('lookups ask the right registry and cache the bootstrap', async () => {
  resetRdapBootstrapCache();
  const calls = [];
  const fetchImpl = fakeRegistry(calls);
  assert.equal(await lookupDomainExpiry('is-cool.dev', { fetchImpl, now: 1 }), '2029-01-16T12:00:00.000Z');
  assert.equal(await lookupDomainExpiry('is-local.org', { fetchImpl, now: 2 }), '2027-12-03T23:59:59.000Z');
  assert.deepEqual(calls, [
    IANA_RDAP_BOOTSTRAP,
    'https://pubapi.registry.google/rdap/domain/is-cool.dev',
    'https://rdap.publicinterestregistry.org/rdap/domain/is-local.org',
  ]);
  await assert.rejects(lookupDomainExpiry('nope.xyz', { fetchImpl, now: 3 }), /has no RDAP service/);
  await assert.rejects(lookupDomainExpiry('missing.dev', { fetchImpl, now: 3 }), /no record of missing\.dev/);
  await assert.rejects(lookupDomainExpiry('../etc', { fetchImpl, now: 3 }), /Not a valid domain/);
});

test('refreshing saves dates and keeps the last known date when a check fails', async () => {
  resetRdapBootstrapCache();
  const rows = [
    { id: 'a', name: 'is-cool.dev' },
    { id: 'b', name: 'is-a-fullstack.dev', registrar_expires_at: '2029-03-03T08:30:00.000Z' },
    { id: 'c', name: 'gone.dev', registrar_expires_at: '2027-05-01T00:00:00.000Z' },
  ];
  const updates = {};
  const Domain = { list: async () => rows, update: async (id, data) => { updates[id] = data; return data; } };
  const results = await refreshAllDomainExpiry({ entities: { Domain }, fetchImpl: fakeRegistry(), now: NOW.getTime() });

  assert.deepEqual(results.map((r) => [r.domain, r.expires_at, r.changed, Boolean(r.error)]), [
    ['is-cool.dev', '2029-01-16T12:00:00.000Z', true, false],
    ['is-a-fullstack.dev', '2029-03-03T08:30:00.000Z', false, false],
    ['gone.dev', '2027-05-01T00:00:00.000Z', false, true],
  ]);
  assert.deepEqual(updates.a, { registrar_expires_at: '2029-01-16T12:00:00.000Z', expiry_checked_at: NOW.toISOString(), expiry_error: null });
  assert.equal(updates.c.registrar_expires_at, undefined, 'a failed check must not clear the saved date');
  assert.match(updates.c.expiry_error, /no record of gone\.dev/);
});
