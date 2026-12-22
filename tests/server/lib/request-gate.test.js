import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_REQUESTS_LOCKED_MESSAGE, closureStatus, parseClosureSchedule, resolveRequestGate } from '../../../shared/request-gate.js';
import { getRequestPolicy } from '../../../server/lib/request-policy.js';

const NOW = Date.parse('2026-12-24T12:00:00Z');
const closure = (overrides = {}) => ({
  id: 'c1', title: 'Database upgrade', kind: 'maintenance', reason: 'Upgrading servers.',
  starts_at: '2026-12-24T10:00:00Z', ends_at: '2026-12-24T14:00:00Z', ...overrides,
});

test('requests are open with no lock and no schedule', () => {
  const gate = resolveRequestGate({}, NOW);
  assert.equal(gate.locked, false);
  assert.equal(gate.message, DEFAULT_REQUESTS_LOCKED_MESSAGE);
});

test('the manual lock closes requests with its own message', () => {
  const gate = resolveRequestGate({ requests_locked: 'true', requests_locked_message: 'Back soon.' }, NOW);
  assert.deepEqual([gate.locked, gate.source, gate.message, gate.reopens_at], [true, 'manual', 'Back soon.', null]);
});

test('an active scheduled closure closes requests with its reason and end time', () => {
  const gate = resolveRequestGate({ requests_lock_schedule: JSON.stringify([closure()]) }, NOW);
  assert.equal(gate.locked, true);
  assert.equal(gate.source, 'schedule');
  assert.equal(gate.message, 'Upgrading servers.');
  assert.equal(gate.reopens_at, '2026-12-24T14:00:00.000Z');
});

test('a closure without a reason falls back to the locked message', () => {
  const gate = resolveRequestGate({ requests_locked_message: 'Closed for now.', requests_lock_schedule: JSON.stringify([closure({ reason: '' })]) }, NOW);
  assert.equal(gate.message, 'Closed for now.');
});

test('upcoming and ended closures leave requests open', () => {
  const schedule = JSON.stringify([
    closure({ id: 'past', starts_at: '2026-12-20T10:00:00Z', ends_at: '2026-12-20T12:00:00Z' }),
    closure({ id: 'soon', starts_at: '2026-12-25T10:00:00Z', ends_at: '2026-12-25T12:00:00Z' }),
  ]);
  const gate = resolveRequestGate({ requests_lock_schedule: schedule }, NOW);
  assert.equal(gate.locked, false);
  assert.deepEqual(gate.upcoming.map((item) => item.id), ['soon']);
});

test('the end time is exclusive and the start time inclusive', () => {
  const item = closure();
  assert.equal(closureStatus(item, Date.parse(item.starts_at)), 'active');
  assert.equal(closureStatus(item, Date.parse(item.ends_at)), 'ended');
});

test('overlapping closures report the latest reopening time', () => {
  const schedule = [closure(), closure({ id: 'c2', reason: 'Event.', kind: 'event', ends_at: '2026-12-24T18:00:00Z' })];
  const gate = resolveRequestGate({ requests_lock_schedule: schedule }, NOW);
  assert.equal(gate.closure.id, 'c2');
  assert.equal(gate.reopens_at, '2026-12-24T18:00:00.000Z');
});

test('malformed schedules never lock requests', () => {
  for (const raw of ['not json', '{"a":1}', JSON.stringify([{ starts_at: 'x', ends_at: 'y' }]), JSON.stringify([closure({ ends_at: '2026-12-24T09:00:00Z' })])]) {
    assert.equal(resolveRequestGate({ requests_lock_schedule: raw }, NOW).locked, false, raw);
  }
  assert.deepEqual(parseClosureSchedule(null), []);
  assert.equal(parseClosureSchedule([closure({ kind: 'party' })])[0].kind, 'other');
});

test('server request policy applies scheduled closures', async () => {
  const rows = [{ key: 'requests_lock_schedule', value: JSON.stringify([closure()]) }];
  let query;
  const platform = { asServiceRole: { entities: { PlatformSettings: { filter: async (filter) => { query = filter; return rows; } } } } };
  const policy = await getRequestPolicy(platform, NOW);
  assert.equal(policy.locked, true);
  assert.equal(policy.message, 'Upgrading servers.');
  assert.ok(query.key.$in.includes('requests_lock_schedule'));
  assert.equal((await getRequestPolicy(platform, Date.parse('2026-12-25T00:00:00Z'))).locked, false);
});
