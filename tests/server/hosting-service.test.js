import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOSTING_COMMENT, HOSTING_LABEL, hostingAddresses, hostingSafeRecord, hostingSafeRecords, inspectHostingDns, isHostingRecord, originRecords, planDns, planWildcard,
} from '../../server/lib/hosting-dns.js';
import { normalHostname, splitHostname } from '../../server/routes/hosting-service.js';

const settings = { origin_ipv4: '203.0.113.10', origin_ipv6: '2001:DB8::10' };
const desired = originRecords(settings);

test('origin records use both addresses, IPv6 lowercased', () => {
  assert.deepEqual(desired, [{ type: 'A', content: '203.0.113.10' }, { type: 'AAAA', content: '2001:db8::10' }]);
  assert.deepEqual(originRecords({ origin_ipv4: ' ' }), []);
});

test('a name with no records is left to the wildcard', () => {
  const plan = planDns([], desired);
  assert.equal(plan.wildcard, true);
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.conflicts, []);
});

test('a name with only MX and TXT gets proxied hosting records and keeps the rest', () => {
  const records = [{ id: '1', type: 'MX', content: 'mx.example.net' }, { id: '2', type: 'TXT', content: 'v=spf1 -all' }];
  const plan = planDns(records, desired);
  assert.equal(plan.wildcard, false);
  assert.deepEqual(plan.missing, desired);
  assert.equal(plan.preserved.length, 2);
  assert.equal(plan.conflicts.length, 0);
});

test('existing web records are conflicts and NS records block', () => {
  const plan = planDns([
    { id: '1', type: 'CNAME', content: 'someone.github.io' },
    { id: '2', type: 'A', content: '203.0.113.10', proxied: false },
    { id: '3', type: 'NS', content: 'ns1.example.net' },
  ], desired);
  assert.equal(plan.conflicts.length, 2);
  assert.equal(plan.blocking.length, 1);
});

test('records already pointing at hosting through the proxy are kept', () => {
  const plan = planDns([
    { id: '1', type: 'A', content: '203.0.113.10', proxied: true },
    { id: '2', type: 'AAAA', content: '2001:db8::10', proxied: true },
  ], desired);
  assert.deepEqual(plan.missing, []);
  assert.deepEqual(plan.conflicts, []);
});

test('the revision changes when the records change', () => {
  const a = planDns([{ id: '1', type: 'A', content: '192.0.2.1' }], desired).revision;
  const b = planDns([{ id: '1', type: 'A', content: '192.0.2.2' }], desired).revision;
  assert.notEqual(a, b);
});

test('wildcard plan creates missing records', () => {
  const plan = planWildcard([], desired);
  assert.deepEqual(plan.create, desired);
  assert.deepEqual(plan.update, []);
});

test('wildcard plan leaves a * record hosting did not make alone', () => {
  const plan = planWildcard([{ id: 'x', type: 'CNAME', content: 'elsewhere.example', comment: 'manual' }], desired);
  assert.equal(plan.foreign.length, 1);
  assert.deepEqual(plan.create, []);
  assert.deepEqual(plan.update, []);
  assert.deepEqual(plan.remove, []);
});

test('wildcard plan moves hosting records to a new address and drops extras', () => {
  const plan = planWildcard([
    { id: 'a', type: 'A', content: '198.51.100.1', proxied: true, comment: HOSTING_COMMENT },
    { id: 'b', type: 'AAAA', content: '2001:db8::10', proxied: true, comment: HOSTING_COMMENT },
  ], [desired[0]]);
  assert.equal(plan.update.length, 1);
  assert.equal(plan.update[0].target.content, '203.0.113.10');
  assert.deepEqual(plan.remove.map((record) => record.id), ['b']);
});

test('removing wildcards deletes only hosting records', () => {
  const plan = planWildcard([{ id: 'a', type: 'A', content: '203.0.113.10', proxied: true, comment: HOSTING_COMMENT }], []);
  assert.deepEqual(plan.remove.map((record) => record.id), ['a']);
});

test('hostnames split into the first-level name under the longest main domain', () => {
  const domains = [{ name: 'example.org' }, { name: 'is.example.org' }, { name: 'example.net' }];
  assert.deepEqual(splitHostname('cat.example.net', domains), { label: 'cat', root: 'example.net', nested: false });
  assert.deepEqual(splitHostname('cat.is.example.org', domains), { label: 'cat', root: 'is.example.org', nested: false });
  assert.deepEqual(splitHostname('blog.cat.example.net', domains), { label: 'cat', root: 'example.net', nested: true });
  assert.equal(splitHostname('cat.other.com', domains), null);
});

test('hostnames are normalised and checked', () => {
  assert.equal(normalHostname(' Cat.Example.NET. '), 'cat.example.net');
  assert.equal(normalHostname('bad_name.example.net'), '');
  assert.equal(normalHostname('../etc'), '');
});

test('users never see the hosting server address', () => {
  const addresses = hostingAddresses(settings);
  const records = [
    { id: '1', name: 'cat.example.org', record_type: 'A', content: '203.0.113.10', proxied: true, hosting: true },
    { id: '2', name: 'cat.example.org', record_type: 'MX', content: 'mx.example.net' },
    { id: '3', name: '*.example.org', record_type: 'A', content: '203.0.113.10', proxied: true },
    { id: '4', name: 'dog.example.org', record_type: 'AAAA', content: '2001:DB8::10', proxied: true },
    { id: '5', name: 'owl.example.org', record_type: 'A', content: '192.0.2.44' },
  ];
  const safe = hostingSafeRecords(records, addresses);
  assert.deepEqual(safe.map((record) => record.id), ['1', '2', '4', '5']);
  assert.equal(safe[0].content, HOSTING_LABEL);
  assert.equal(safe[2].content, HOSTING_LABEL);
  assert.equal(safe[2].hosting, true);
  assert.equal(safe[3].content, '192.0.2.44');
  assert.ok(!JSON.stringify(safe).includes('203.0.113.10'));
  assert.ok(!JSON.stringify(safe).toLowerCase().includes('2001:db8::10'));
  assert.equal(records[0].content, '203.0.113.10', 'the stored record is not changed');
  assert.equal(isHostingRecord({ type: 'A', content: '198.51.100.1', comment: HOSTING_COMMENT }), true);
  assert.equal(hostingSafeRecord(null, addresses), null);
});

test('the DNS preview sent to the hosting dashboard has no addresses', async () => {
  const cfFetch = async () => ({ success: true, result: [
    { id: '1', type: 'MX', content: 'mx.example.net' },
    { id: '2', type: 'A', content: '203.0.113.10', proxied: false, comment: HOSTING_COMMENT },
  ] });
  const { preview } = await inspectHostingDns({ zone_id: 'z', full_name: 'cat.example.org' }, settings, { cfFetch });
  assert.equal(preview.proposed.length, 2);
  assert.ok(preview.proposed.every((record) => record.content === HOSTING_LABEL));
  assert.equal(preview.conflicts[0].content, HOSTING_LABEL);
  assert.ok(!JSON.stringify(preview).includes('203.0.113.10'));
});
