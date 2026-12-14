import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertDomainRecordCapacity,
  countZoneRecords,
  parseDomainLimits,
  recordLimitForDomain,
} from '../../server/lib/zone-record-limit.js';
import { provisionRequestBundle } from '../../server/lib/request-approval.js';

const DOMAIN = { name: 'example.test', zone_id: 'zone1' };
const ON = { enabled: true, default_limit: 200, domain_limits: '' };
const zoneWith = (total) => async (method, path) => {
  assert.equal(method, 'GET');
  assert.match(path, /^\/zones\/zone1\/dns_records\?/);
  return { success: true, result: [], result_info: { total_count: total } };
};
const noDb = { query: async () => { throw new Error('database should not be used'); } };

test('domain overrides are parsed from lines or commas', () => {
  const limits = parseDomainLimits('Example.test=1000\nother.test: 50, bad entry, third.test=0');
  assert.equal(limits.get('example.test'), 1000);
  assert.equal(limits.get('other.test'), 50);
  assert.equal(limits.get('third.test'), 0);
  assert.equal(limits.size, 3);
});

test('the limit is off while the module is disabled, and overrides win over the default', () => {
  assert.equal(recordLimitForDomain(null, 'example.test'), 0);
  assert.equal(recordLimitForDomain({ ...ON, enabled: false }, 'example.test'), 0);
  assert.equal(recordLimitForDomain(ON, 'example.test'), 200);
  assert.equal(recordLimitForDomain({ ...ON, domain_limits: 'example.test=1000' }, 'example.test.'), 1000);
  assert.equal(recordLimitForDomain({ ...ON, domain_limits: 'example.test=0' }, 'example.test'), 0);
});

test('new records are allowed below the cap and refused at it', async () => {
  const ok = await assertDomainRecordCapacity(DOMAIN, 1, { settings: ON, cfFetch: zoneWith(199), db: noDb });
  assert.deepEqual(ok, { limit: 200, count: 199 });
  await assert.rejects(
    assertDomainRecordCapacity(DOMAIN, 1, { settings: ON, cfFetch: zoneWith(200), db: noDb }),
    (error) => error.status === 409 && error.code === 'record_limit_reached' && /example\.test has reached its limit of 200 DNS records/.test(error.message),
  );
  await assert.rejects(assertDomainRecordCapacity(DOMAIN, 3, { settings: ON, cfFetch: zoneWith(198), db: noDb }), { code: 'record_limit_reached' });
});

test('nothing is counted when no limit applies or nothing is being added', async () => {
  const unused = async () => { throw new Error('provider should not be asked'); };
  assert.equal(await assertDomainRecordCapacity(DOMAIN, 1, { settings: { ...ON, enabled: false }, cfFetch: unused, db: noDb }), null);
  assert.equal(await assertDomainRecordCapacity(DOMAIN, 0, { settings: ON, cfFetch: unused, db: noDb }), null);
  assert.equal(await assertDomainRecordCapacity(DOMAIN, -1, { settings: ON, cfFetch: unused, db: noDb }), null);
});

test('the local record count is used when the provider cannot be asked', async () => {
  const queries = [];
  const db = { query: async (sql, params) => { queries.push({ sql, params }); return { rows: [{ total: 7 }] }; } };
  assert.equal(await countZoneRecords('zone1', { cfFetch: async () => ({ success: false }), db }), 7);
  assert.equal(await countZoneRecords('zone1', { cfFetch: async () => { throw new Error('offline'); }, db }), 7);
  assert.deepEqual(queries.map((query) => query.params), [['zone1'], ['zone1']]);
});

function entityApi(seed = []) {
  const rows = seed.map((row) => ({ ...row }));
  let nextId = 1;
  const matches = (row, filter = {}) => Object.entries(filter).every(([key, value]) =>
    value && typeof value === 'object' && Array.isArray(value.$in) ? value.$in.includes(row[key]) : row[key] === value);
  return {
    rows,
    async list() { return rows.map((row) => ({ ...row })); },
    async filter(filter) { return rows.filter((row) => matches(row, filter)).map((row) => ({ ...row })); },
    async get(id) { const row = rows.find((item) => item.id === id); return row ? { ...row } : null; },
    async create(data) { const row = { id: `new-${nextId++}`, ...data }; rows.push(row); return { ...row }; },
    async update(id, data) { const row = rows.find((item) => item.id === id); Object.assign(row, data); return { ...row }; },
    async delete(id) { const index = rows.findIndex((item) => item.id === id); return index === -1 ? null : rows.splice(index, 1)[0]; },
  };
}

test('approving a request is refused before any record is created once the domain is full', async () => {
  const request = {
    id: 'req1', requester_id: 'u1', requester_email: 'owner@example.test', subdomain: 'site', root_domain: 'example.test',
    full_name: 'site.example.test', status: 'pending', record_type: 'A', record_value: '203.0.113.5',
    records: [{ record_type: 'A', record_value: '203.0.113.5', ttl: 3600 }, { record_type: 'TXT', record_value: 'hello', ttl: 3600 }],
  };
  const entities = Object.fromEntries(['SubdomainRequest', 'DnsRecord', 'SubdomainOwnership', 'Domain', 'AuditLog']
    .map((name) => [name, entityApi({ SubdomainRequest: [request], Domain: [{ id: 'd1', ...DOMAIN }] }[name] || [])]));
  const posts = [];
  const cfFetch = async (method, path, body) => {
    if (method === 'POST') { posts.push(body); return { success: true, result: { id: `cf-${posts.length}`, ...body } }; }
    if (path.includes('?name=')) return { success: true, result: [], result_info: { total_pages: 1 } };
    return { success: true, result: [], result_info: { total_count: 199 } };
  };
  await assert.rejects(
    provisionRequestBundle(entities, request, { email: 'staff@example.test' }, '', cfFetch, { settings: ON, db: noDb }),
    { status: 409, code: 'record_limit_reached' },
  );
  assert.equal(posts.length, 0);
  assert.equal(entities.SubdomainRequest.rows[0].status, 'pending');

  const roomy = { ...ON, domain_limits: 'example.test=201' };
  const result = await provisionRequestBundle(entities, request, { email: 'staff@example.test' }, '', cfFetch, { settings: roomy, db: noDb });
  assert.equal(result.dnsRecords.length, 2);
  assert.equal(posts.length, 2);
});
