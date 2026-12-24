import test from 'node:test';
import assert from 'node:assert/strict';

import { formatSrvContent, parseSrvContent, srvContentError, srvContentFromCloudflare, srvNameError } from '../../shared/dns-srv.js';
import { BASE_RECORD_TYPES, validateAddName, validateContent, validateNameForType } from '../../src/components/dns/dnsConfig.js';
import { createDnsBackup, parseDnsBackup } from '../../src/lib/dns-transfer.js';

test('parseSrvContent reads priority, weight, port and target', () => {
  assert.deepEqual(parseSrvContent('10 5 25565 MC.Example.com.'), { priority: 10, weight: 5, port: 25565, target: 'mc.example.com' });
  assert.deepEqual(parseSrvContent('0 0 0 .'), { priority: 0, weight: 0, port: 0, target: '.' });
  for (const bad of ['', '10 5 mc.example.com', '10 5 70000 mc.example.com', '-1 5 80 mc.example.com', '10 5 80 1.2.3.4', '10 5 80 localhost', '10 5 80 a b']) {
    assert.equal(parseSrvContent(bad), null, bad);
    assert.ok(srvContentError(bad), bad);
  }
  assert.equal(srvContentError('10 5 25565 mc.example.com'), null);
  assert.match(srvContentError('10 5 80 2001:db8::1'), /not an IP/);
});

test('SRV names need service and protocol labels', () => {
  assert.equal(srvNameError('_minecraft._tcp'), null);
  assert.equal(srvNameError('_sip._udp.play.example.com'), null);
  assert.ok(srvNameError('play'));
  assert.ok(srvNameError('_minecraft.play'));
  assert.ok(srvNameError(''));
});

test('Cloudflare SRV records are stored in one-line form', () => {
  assert.equal(srvContentFromCloudflare({ content: '5 5223 server.example.com', priority: 10, data: { priority: 10, weight: 5, port: 5223, target: 'server.example.com' } }), '10 5 5223 server.example.com');
  assert.equal(srvContentFromCloudflare({ content: '5 5223 server.example.com', priority: 10 }), '10 5 5223 server.example.com');
  assert.equal(formatSrvContent({ priority: 1, weight: 2, port: 3, target: 'x.example.com.' }), '1 2 3 x.example.com');
});

test('DNS manager offers and validates SRV', () => {
  assert.ok(BASE_RECORD_TYPES.includes('SRV'));
  assert.deepEqual(validateContent('SRV', '10 5 25565 mc.example.com'), { valid: true });
  assert.equal(validateContent('SRV', '25565 mc.example.com').valid, false);
  const base = 'mine.example.test';
  assert.equal(validateNameForType('SRV', validateAddName('_minecraft._tcp.play', base)), null);
  assert.ok(validateNameForType('SRV', validateAddName('@', base)));
  assert.ok(validateNameForType('SRV', validateAddName('play', base)));
  assert.equal(validateNameForType('A', validateAddName('play', base)), null);
});

test('DNS backups carry SRV records', () => {
  const backup = createDnsBackup('mine.example.test', [
    { name: '_minecraft._tcp.mine.example.test', record_type: 'SRV', content: '10 5 25565 mc.example.com', priority: 10, ttl: 3600 },
  ]);
  assert.equal(backup.records.length, 1);
  const parsed = parseDnsBackup(JSON.stringify({ ...backup, records: [{ ...backup.records[0], priority: 20000 }] }), 'mine.example.test');
  assert.equal(parsed.records[0].type, 'SRV');
  assert.equal(parsed.records[0].priority, 20000);
});
