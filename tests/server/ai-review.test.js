import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AI_REVIEW_NOTE_PREFIX, aiReviewNotes, applyReviewDecisions, compactReviewItem, isUnreviewed, parseReviewDecisions,
} from '../../server/lib/ai-review.js';
import { callTool } from '../../server/routes/mcp.js';

const ID1 = '11111111-1111-4111-8111-111111111111';
const ID2 = '22222222-2222-4222-8222-222222222222';
const ID3 = '33333333-3333-4333-8333-333333333333';

test('unreviewed means pending with no staff comments', () => {
  assert.equal(isUnreviewed({ status: 'pending', comments: [] }), true);
  assert.equal(isUnreviewed({ status: 'pending', comments: [{ author_role: 'user', message: 'hi' }] }), true);
  assert.equal(isUnreviewed({ status: 'pending', comments: [{ author_role: 'staff', is_internal: true, message: 'looking' }] }), false);
  assert.equal(isUnreviewed({ status: 'pending', comments: [{ author_role: 'admin', message: 'note' }] }), false);
  assert.equal(isUnreviewed({ status: 'needs_info', comments: [] }), false);
  assert.equal(isUnreviewed({ status: 'needs_info', comments: [] }, { includeUserResponded: true }), false);
  assert.equal(isUnreviewed({ status: 'user_responded', comments: [] }), false);
  assert.equal(isUnreviewed({ status: 'user_responded', comments: [] }, { includeUserResponded: true }), true);
  assert.equal(isUnreviewed({ status: 'approved', comments: [] }, { includeUserResponded: true }), false);
});

test('compact review item keeps what a reviewer needs', () => {
  const item = compactReviewItem({
    id: ID1, full_name: 'Blog.Example.dev', status: 'pending', created_date: '2026-12-01T00:00:00Z',
    requester_id: 'u1', requester_email: 'a@example.com', reason: 'My blog', preview_link: 'https://a.github.io',
    _requests: [{ records: [{ record_type: 'CNAME', record_value: 'a.github.io', ttl: 1, proxied: false }] }],
    safety_assessment: { verdict: 'allow', score: 3, signals: [], overridden: false, screened_at: 't', provider_error: 'x' },
    comments: [{ author_role: 'user', message_type: 'reply', is_internal: false, created_date: 't2', message: 'Thanks', author_email: 'a@example.com' }],
  });
  assert.equal(item.request_id, ID1);
  assert.equal(item.hostname, 'blog.example.dev');
  assert.deepEqual(item.records, [{ type: 'CNAME', value: 'a.github.io', ttl: 1, proxied: false }]);
  assert.deepEqual(item.safety_assessment, { verdict: 'allow', score: 3, signals: [], overridden: false, screened_at: 't' });
  assert.deepEqual(item.conversation, [{ from: 'user', type: 'reply', internal: false, at: 't2', message: 'Thanks' }]);
  assert.equal(item.observer, null);
});

test('parseReviewDecisions validates the whole batch up front', () => {
  const parsed = parseReviewDecisions({ decisions: [
    { request_id: ID1, decision: 'APPROVE' },
    { request_id: ID2, decision: 'reject', reason: ' Phishing ' },
    { request_id: ID3, decision: 'request_info', reason: 'What is it for?', admin_notes: 'unclear' },
  ] });
  assert.equal(parsed.dry_run, false);
  assert.deepEqual(parsed.decisions.map(d => [d.decision, d.reason]), [['approve', ''], ['reject', 'Phishing'], ['request_info', 'What is it for?']]);
  assert.throws(() => parseReviewDecisions({ decisions: [] }), /non-empty/);
  assert.throws(() => parseReviewDecisions({ decisions: [{ request_id: 'nope', decision: 'approve' }] }), /valid request_id/);
  assert.throws(() => parseReviewDecisions({ decisions: [{ request_id: ID1, decision: 'approve' }, { request_id: ID1, decision: 'skip' }] }), /repeats/);
  assert.throws(() => parseReviewDecisions({ decisions: [{ request_id: ID1, decision: 'delete' }] }), /must be one of/);
  assert.throws(() => parseReviewDecisions({ decisions: [{ request_id: ID1, decision: 'reject' }] }), /needs a reason/);
  assert.throws(() => parseReviewDecisions({ decisions: [{ request_id: ID1, decision: 'request_info', reason: '  ' }] }), /needs a reason/);
  assert.throws(() => parseReviewDecisions({ decisions: Array.from({ length: 101 }, () => ({})) }), /at most 100/);
  assert.throws(() => parseReviewDecisions({ dry_run: 'yes', decisions: [{ request_id: ID1, decision: 'skip' }] }), /dry_run/);
});

test('applyReviewDecisions runs each decision independently and summarises', async () => {
  const applied = [];
  const result = await applyReviewDecisions(parseReviewDecisions({ decisions: [
    { request_id: ID1, decision: 'approve' },
    { request_id: ID2, decision: 'reject', reason: 'Spam' },
    { request_id: ID3, decision: 'skip' },
  ] }), async item => {
    applied.push(item.request_id);
    if (item.decision === 'approve') throw Object.assign(new Error('Request is already approved'), { status: 409 });
    return { success: true };
  });
  assert.deepEqual(applied, [ID1, ID2]);
  assert.deepEqual(result.summary, { total: 3, approved: 0, rejected: 1, info_requested: 0, skipped: 1, failed: 1 });
  assert.deepEqual(result.results[0], { request_id: ID1, decision: 'approve', ok: false, error: 'Request is already approved', status: 409 });
});

test('dry run applies nothing', async () => {
  const result = await applyReviewDecisions(parseReviewDecisions({ dry_run: true, decisions: [{ request_id: ID1, decision: 'approve' }] }), () => assert.fail('dry run must not apply'));
  assert.equal(result.dry_run, true);
  assert.equal(result.results[0].dry_run, true);
  assert.equal(result.summary.approved, 0);
});

test('AI review notes are marked', () => {
  assert.equal(aiReviewNotes(''), AI_REVIEW_NOTE_PREFIX);
  assert.equal(aiReviewNotes('ok'), `${AI_REVIEW_NOTE_PREFIX}: ok`);
});

test('bulk review tools are staff only', async () => {
  const user = { id: 'u1', email: 'u@example.com', role: 'user' };
  await assert.rejects(callTool('export_unreviewed_requests', {}, user), /staff or admin/);
  await assert.rejects(callTool('submit_review_decisions', { decisions: [{ request_id: ID1, decision: 'skip' }] }, user), /staff or admin/);
});
