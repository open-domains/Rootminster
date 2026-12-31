import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { refreshAllDomainExpiry, refreshDomainExpiry } from '../lib/domain-expiry.js';

/**
 * Looks up when main domains' registrations expire (registry RDAP) and saves the dates.
 * Staff and admins. Body: { domain_id?: string }  (omit domain_id to refresh every domain)
 */
export default async function (req) {
  if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
  const platform = createPlatformClientFromRequest(req);
  const actor = await platform.auth.me().catch(() => null);
  if (!actor) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  if (!['admin', 'staff'].includes(actor.role)) return Response.json({ error: 'Forbidden' }, { status: 403 });

  const body = await req.json().catch(() => ({}));
  const entities = platform.asServiceRole.entities;
  if (body.domain_id) {
    const domain = await entities.Domain.get(body.domain_id);
    if (!domain) return Response.json({ error: 'Domain not found' }, { status: 404 });
    const result = await refreshDomainExpiry(entities, domain);
    return Response.json({ success: !result.error, results: [result] });
  }
  const results = await refreshAllDomainExpiry({ entities });
  return Response.json({ success: results.every((result) => !result.error), results });
}
