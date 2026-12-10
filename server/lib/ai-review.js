// Bulk AI-assisted review for staff MCP clients (Claude, ChatGPT and so on).
// export_unreviewed_requests hands the client every request staff have not
// looked at in one JSON document; submit_review_decisions takes the client's
// verdicts back in one call and applies each through the normal review tools.

import { requestRecords } from '../../shared/subdomain-requests.js';

export const AI_REVIEW_DECISIONS = ['approve', 'reject', 'request_info', 'skip'];
export const AI_REVIEW_MAX_EXPORT = 200;
export const AI_REVIEW_DEFAULT_EXPORT = 100;
export const AI_REVIEW_MAX_DECISIONS = 100;
export const AI_REVIEW_NOTE_PREFIX = 'AI-assisted bulk review via MCP';
const STAFF_ROLES = new Set(['staff', 'admin']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const AI_REVIEW_INSTRUCTIONS = Object.freeze({
  task: 'Review every request below. For each one decide approve, reject, request_info or skip, then send all decisions back in a single submit_review_decisions call.',
  response_format: {
    tool: 'submit_review_decisions',
    arguments: {
      dry_run: 'optional boolean; true validates the decisions without changing anything',
      decisions: [{
        request_id: 'the request_id from this export',
        decision: 'approve | reject | request_info | skip',
        reason: 'required for reject (sent to the requester) and request_info (the question emailed to the requester)',
        admin_notes: 'optional internal note for staff',
      }],
    },
  },
  guidance: [
    'Approve only when the purpose is clear and legitimate and the records point at a real project the requester controls.',
    'Reject phishing, impersonation of brands or people, malware, spam, adult content, open redirects or anything the safety assessment flags as high risk.',
    'Use request_info when the purpose or target is unclear rather than guessing.',
    'Use skip when a human should decide; skipped requests stay in the queue.',
    'approve changes public DNS, so prefer request_info or skip when unsure.',
  ],
});

export function isStaffComment(comment) {
  return STAFF_ROLES.has(comment?.author_role);
}

// A pending request is unreviewed while no staff member has commented on it,
// internal notes included. A user_responded request has been seen before but
// is waiting on staff again, so it is only exported when asked for.
export function isUnreviewed(bundle, { includeUserResponded = false } = {}) {
  if (bundle.status === 'pending') return !(bundle.comments || []).some(isStaffComment);
  return includeUserResponded && bundle.status === 'user_responded';
}

function compactRecord(record) {
  return Object.fromEntries(Object.entries({
    type: record.record_type,
    value: record.record_value,
    ttl: record.ttl,
    priority: record.priority,
    proxied: record.proxied,
  }).filter(([, value]) => value !== undefined && value !== null && value !== ''));
}

function compactAssessment(assessment) {
  if (!assessment) return null;
  return {
    verdict: assessment.verdict,
    score: assessment.score,
    signals: assessment.signals,
    overridden: assessment.overridden,
    screened_at: assessment.screened_at,
  };
}

// Keep each item small so a whole queue fits in one model context.
export function compactReviewItem(bundle) {
  const rows = bundle._requests?.length ? bundle._requests : [bundle];
  const records = rows.flatMap(row => requestRecords(row)).map(compactRecord);
  const observer = bundle.observer_status ? {
    status: bundle.observer_status,
    severity: bundle.observer_severity,
    score: bundle.observer_score,
    finding_count: bundle.observer_finding_count,
  } : null;
  return {
    request_id: bundle.id,
    hostname: String(bundle.full_name || `${bundle.subdomain}.${bundle.root_domain}`).toLowerCase(),
    status: bundle.status,
    submitted_at: bundle.created_date,
    requester: { id: bundle.requester_id || null, email: bundle.requester_email || null },
    reason: bundle.reason || '',
    preview_link: bundle.preview_link || '',
    records,
    observer,
    safety_assessment: compactAssessment(bundle.safety_assessment),
    conversation: (bundle.comments || []).map(comment => ({
      from: comment.author_role || 'user',
      type: comment.message_type || 'comment',
      internal: Boolean(comment.is_internal),
      at: comment.created_date,
      message: comment.message,
    })),
  };
}

function fail(message) {
  return Object.assign(new Error(message), { status: 400 });
}

export function parseReviewDecisions(args = {}) {
  const decisions = args.decisions;
  if (!Array.isArray(decisions) || !decisions.length) throw fail('decisions must be a non-empty array');
  if (decisions.length > AI_REVIEW_MAX_DECISIONS) throw fail(`Send at most ${AI_REVIEW_MAX_DECISIONS} decisions per call`);
  if (args.dry_run !== undefined && typeof args.dry_run !== 'boolean') throw fail('dry_run must be a boolean');
  const seen = new Set();
  return {
    dry_run: args.dry_run === true,
    decisions: decisions.map((raw, index) => {
      const at = `decision ${index + 1}`;
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw fail(`${at} must be an object`);
      const requestId = String(raw.request_id || '').trim();
      if (!UUID.test(requestId)) throw fail(`${at} needs a valid request_id`);
      if (seen.has(requestId)) throw fail(`${at} repeats request ${requestId}`);
      seen.add(requestId);
      const decision = String(raw.decision || '').trim().toLowerCase();
      if (!AI_REVIEW_DECISIONS.includes(decision)) throw fail(`${at} decision must be one of ${AI_REVIEW_DECISIONS.join(', ')}`);
      const reason = String(raw.reason ?? '').trim();
      if ((decision === 'reject' || decision === 'request_info') && !reason) throw fail(`${at} needs a reason for ${decision}`);
      if (reason.length > 2000) throw fail(`${at} reason must be 2000 characters or fewer`);
      const adminNotes = String(raw.admin_notes ?? '').trim();
      if (adminNotes.length > 1900) throw fail(`${at} admin_notes must be 1900 characters or fewer`);
      return { request_id: requestId, decision, reason, admin_notes: adminNotes };
    }),
  };
}

export function aiReviewNotes(adminNotes) {
  return adminNotes ? `${AI_REVIEW_NOTE_PREFIX}: ${adminNotes}` : AI_REVIEW_NOTE_PREFIX;
}

// Applies each decision in order. One failure never stops the rest; every
// decision gets its own result so the client can retry only what failed.
export async function applyReviewDecisions(parsed, apply) {
  const results = [];
  for (const item of parsed.decisions) {
    if (item.decision === 'skip' || parsed.dry_run) {
      results.push({ request_id: item.request_id, decision: item.decision, ok: true, ...(item.decision === 'skip' ? { skipped: true } : { dry_run: true }) });
      continue;
    }
    try {
      const result = await apply(item);
      results.push({ request_id: item.request_id, decision: item.decision, ok: true, result });
    } catch (error) {
      results.push({ request_id: item.request_id, decision: item.decision, ok: false, error: error.message || 'Decision failed', status: error.status || 500 });
    }
  }
  const count = decision => results.filter(result => result.ok && result.decision === decision && !result.dry_run).length;
  return {
    dry_run: parsed.dry_run,
    summary: {
      total: results.length,
      approved: count('approve'),
      rejected: count('reject'),
      info_requested: count('request_info'),
      skipped: count('skip'),
      failed: results.filter(result => !result.ok).length,
    },
    results,
  };
}
