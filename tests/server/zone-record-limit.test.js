import assert from 'node:assert/strict';
import test from 'node:test';
import {
  REQUEST_HEADROOM,
  assertDomainRecordCapacity,
  countZoneRecords,
  domainRecordLimit,
  refreshDomainRequestCapacity,
  requestCapacity,
} from '../../server/lib/zone-record-limit.js';
import { provisionRequestBundle } from '../../server/lib/request-approval.js';

const DOMAIN = { id: 'd1', name: 'example.test', zone_id: 'zone1', max_dns_records: 200, allow_new_requests: true };
const zoneWith = (total) => async (method, path) => {
  assert.equal(method, 'GET');
  assert.match(path, /^\/zones\/zone1\/dns_records\?/);
  return { success: true, result: [], result_info: { total_count: total } };
};
const noDb = { query: async () => { throw new Error('database should not be used'); } };

test('a domain has no limit unless a positive whole number is set', () => {
  assert.equal(domainRecordLimit({}), 0);
  assert.equal(domainRecordLimit({ max_dns_records: null }), 0);
  assert.equal(domainRecordLimit({ max_dns_records: 0 }), 0);
  assert.equal(domainRecordLimit({ max_dns_records: -4 }), 0);
  assert.equal(domainRecordLimit({ max_dns_records: '250' }), 250);
});

test('requests close with 5 records left, or when open requests would use up the rest', () => {
  assert.equal(REQUEST_HEADROOM, 5);
  assert.deepEqual(requestCapacity({ limit: 200, count: 194, pending: 0 }), { remaining: 6, closed: false, reason: null });
  assert.deepEqual(requestCapacity({ limit: 200, count: 195, pending: 0 }), { remaining: 5, closed: true, reason: 'near_limit' });
  assert.deepEqual(requestCapacity({ limit: 200, count: 230, pending: 0 }), { remaining: 0, closed: true, reason: 'near_limit' });
  assert.deepEqual(requestCapacity({ limit: 200, count: 150, pending: 49 }), { remaining: 50, closed: false, reason: null });
  assert.deepEqual(requestCapacity({ limit: 200, count: 150, pending: 50 }), { remaining: 50, closed: true, reason: 'open_requests' });
});

test('new records are allowed below the cap and refused at it', async () => {
  const ok = await assertDomainRecordCapacity(DOMAIN, 1, { cfFetch: zoneWith(199), db: noDb });
  assert.deepEqual(ok, { limit: 200, count: 199 });
  await assert.rejects(
    assertDomainRecordCapacity(DOMAIN, 1, { cfFetch: zoneWith(200), db: noDb }),
    (error) => error.status === 409 && error.code === 'record_limit_reached' && /example\.test has reached its limit of 200 DNS records/.test(error.message),
  );
  await assert.rejects(assertDomainRecordCapacity(DOMAIN, 3, { cfFetch: zoneWith(198), db: noDb }), { code: 'record_limit_reached' });
});

test('nothing is counted when no limit applies or nothing is being added', async () => {
  const unused = async () => { throw new Error('provider should not be asked'); };
  assert.equal(await assertDomainRecordCapacity({ ...DOMAIN, max_dns_records: null }, 1, { cfFetch: unused, db: noDb }), null);
  assert.equal(await assertDomainRecordCapacity(DOMAIN, 0, { cfFetch: unused, db: noDb }), null);
  assert.equal(await assertDomainRecordCapacity(DOMAIN, -1, { cfFetch: unused, db: noDb }), null);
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
    .map((name) => [name, entityApi({ SubdomainRequest: [request], Domain: [{ ...DOMAIN }] }[name] || [])]));
  const posts = [];
  const cfFetch = async (method, path, body) => {
    if (method === 'POST') { posts.push(body); return { success: true, result: { id: `cf-${posts.length}`, ...body } }; }
    if (path.includes('?name=')) return { success: true, result: [], result_info: { total_pages: 1 } };
    return { success: true, result: [], result_info: { total_count: 199 } };
  };
  await assert.rejects(
    provisionRequestBundle(entities, request, { email: 'staff@example.test' }, '', cfFetch, { db: noDb }),
    { status: 409, code: 'record_limit_reached' },
  );
  assert.equal(posts.length, 0);
  assert.equal(entities.SubdomainRequest.rows[0].status, 'pending');

  entities.Domain.rows[0].max_dns_records = 201;
  const result = await provisionRequestBundle(entities, request, { email: 'staff@example.test' }, '', cfFetch, { db: noDb });
  assert.equal(result.dnsRecords.length, 2);
  assert.equal(posts.length, 2);
});

const openRequest = (id, records) => ({ id, root_domain: 'example.test', status: 'pending', records: Array.from({ length: records }, () => ({ record_type: 'TXT', record_value: 'x' })) });
const capacityEntities = (domain, requests = []) => Object.fromEntries(['Domain', 'SubdomainRequest', 'AuditLog']
  .map((name) => [name, entityApi({ Domain: [domain], SubdomainRequest: requests }[name] || [])]));

test('a nearly full domain is closed to requests and reopened once room frees up', async () => {
  const entities = capacityEntities(DOMAIN);
  const closed = await refreshDomainRequestCapacity(entities, DOMAIN, { cfFetch: zoneWith(196), db: noDb });
  assert.equal(closed.changed, 'closed');
  assert.equal(entities.Domain.rows[0].allow_new_requests, false);
  assert.equal(entities.Domain.rows[0].requests_closed_for_capacity, true);
  assert.equal(entities.Domain.rows[0].record_count, 196);
  assert.ok(entities.AuditLog.rows.some((row) => row.action === 'domain_requests_closed_for_capacity'));

  const reopened = await refreshDomainRequestCapacity(entities, { ...entities.Domain.rows[0] }, { cfFetch: zoneWith(150), db: noDb });
  assert.equal(reopened.changed, 'reopened');
  assert.equal(entities.Domain.rows[0].allow_new_requests, true);
  assert.equal(entities.Domain.rows[0].requests_closed_for_capacity, false);
});

test('open requests that would use up the records left close the domain', async () => {
  const entities = capacityEntities(DOMAIN, [openRequest('r1', 30), openRequest('r2', 20), { ...openRequest('r3', 99), status: 'approved' }]);
  const result = await refreshDomainRequestCapacity(entities, DOMAIN, { cfFetch: zoneWith(150), db: noDb });
  assert.equal(result.pending, 50);
  assert.equal(result.reason, 'open_requests');
  assert.equal(entities.Domain.rows[0].allow_new_requests, false);
});

test('a domain staff closed by hand is never reopened automatically', async () => {
  const manual = { ...DOMAIN, allow_new_requests: false, requests_closed_for_capacity: false };
  const entities = capacityEntities(manual);
  const result = await refreshDomainRequestCapacity(entities, manual, { cfFetch: zoneWith(10), db: noDb });
  assert.equal(result.changed, null);
  assert.equal(entities.Domain.rows[0].allow_new_requests, false);
});

test('removing the limit reopens a domain it had closed', async () => {
  const autoClosed = { ...DOMAIN, max_dns_records: null, allow_new_requests: false, requests_closed_for_capacity: true };
  const entities = capacityEntities(autoClosed);
  const result = await refreshDomainRequestCapacity(entities, autoClosed, { cfFetch: async () => { throw new Error('not needed'); }, db: noDb });
  assert.equal(result.reopened, true);
  assert.equal(entities.Domain.rows[0].allow_new_requests, true);
});
