import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { refreshDomainRequestCapacity } from '../lib/zone-record-limit.js';

/**
 * Sets a main domain's DNS record limit and applies it to new requests straight away.
 * Admin-only. Body shape:
 *   { domain_id: string, max_dns_records: number | null }   (null or 0 removes the limit)
 *   { domain_id: string, refresh: true }                    (recount without changing it)
 */
export default async function (req) {
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  const platform = createPlatformClientFromRequest(req);
  const actor = await platform.auth.me().catch(() => null);
  if (!actor) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (actor.role !== 'admin') return Response.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  if (!body.domain_id) return Response.json({ error: 'domain_id is required' }, { status: 400 });
  const entities = platform.asServiceRole.entities;
  let domain = await entities.Domain.get(body.domain_id);
  if (!domain) return Response.json({ error: 'Domain not found' }, { status: 404 });

  if (!body.refresh) {
    const raw = body.max_dns_records;
    const limit = raw === null || raw === undefined || raw === '' ? null : Number(raw);
    if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 1_000_000)) {
      return Response.json({ error: 'The DNS record limit must be a whole number between 0 and 1,000,000' }, { status: 400 });
    }
    domain = await entities.Domain.update(domain.id, { max_dns_records: limit || null });
    await entities.AuditLog.create({
      actor_email: actor.email, actor_role: actor.role, action: 'domain_record_limit_updated',
      entity_type: 'Domain', entity_id: domain.id,
      description: limit ? `Set the DNS record limit for ${domain.name} to ${limit}` : `Removed the DNS record limit for ${domain.name}`,
    }).catch(() => null);
  }

  const capacity = await refreshDomainRequestCapacity(entities, domain);
  const updated = await entities.Domain.get(domain.id);
  return Response.json({ success: true, domain: updated, capacity });
}
