import { pool } from '../core/database.js';
import { store } from '../core/store.js';
import { cloudflareFetch } from './cloudflare.js';
import { OPEN_REQUEST_STATUSES, requestRecords } from '../../shared/subdomain-requests.js';
import { listAllEntities } from './subdomain-ownership.js';

// Optional cap on how many DNS records a main domain (one provider zone) may hold, set per
// domain in Admin Settings. Providers such as Cloudflare refuse records past a per-zone quota,
// so staff set a cap at or below it and Rootminster refuses new records with a clear error
// instead of a provider failure halfway through an approval.
//
// New subdomain requests close automatically before the domain is full: once only
// REQUEST_HEADROOM records are left (kept for existing users), or once open requests would
// already use up the records left. They reopen on their own when room frees up, unless staff
// closed them by hand.

export const REQUEST_HEADROOM = 5;

export function domainRecordLimit(domain) {
  const limit = Math.floor(Number(domain?.max_dns_records));
  return Number.isFinite(limit) && limit > 0 ? limit : 0;
}

// The provider's own count is authoritative: its quota covers every record in the zone,
// including ones Rootminster does not manage. Fall back to Rootminster's own copy if the
// provider cannot be asked.
export async function countZoneRecords(zoneId, { cfFetch = cloudflareFetch, db = pool } = {}) {
  try {
    const listed = await cfFetch('GET', `/zones/${encodeURIComponent(zoneId)}/dns_records?per_page=5&page=1`);
    const total = Number(listed?.result_info?.total_count);
    if (listed?.success && Number.isFinite(total)) return total;
  } catch {
    // fall through to the local count
  }
  const { rows } = await db.query(
    "SELECT count(*)::int AS total FROM entity_records WHERE entity_type = 'DnsRecord' AND data->>'zone_id' = $1",
    [String(zoneId)],
  );
  return Number(rows[0]?.total || 0);
}

// DNS records that open (not yet approved) requests for this domain would create.
export async function openRequestRecordCount(entities, domainName) {
  const groups = await Promise.all(OPEN_REQUEST_STATUSES.map((status) =>
    listAllEntities(entities.SubdomainRequest, { root_domain: domainName, status })));
  return groups.flat().reduce((sum, row) => sum + requestRecords(row).length, 0);
}

export function requestCapacity({ limit, count, pending }) {
  const remaining = Math.max(0, limit - count);
  if (remaining <= REQUEST_HEADROOM) return { remaining, closed: true, reason: 'near_limit' };
  if (pending >= remaining) return { remaining, closed: true, reason: 'open_requests' };
  return { remaining, closed: false, reason: null };
}

export function recordLimitMessage(domainName, limit) {
  return `${domainName} has reached its limit of ${limit} DNS records, so no new records can be added to it right now. Remove a record you no longer need, or contact support.`;
}

export function requestsClosedMessage(domainName) {
  return `${domainName} is not accepting new requests right now because it is almost out of DNS record space. Please choose another domain or try again later.`;
}

// Throws a 409 when adding `adding` records to the domain would pass its cap.
export async function assertDomainRecordCapacity(domain, adding = 1, deps = {}) {
  const limit = domainRecordLimit(domain);
  if (!limit || !domain?.zone_id || adding <= 0) return null;
  const count = await countZoneRecords(domain.zone_id, deps);
  if (count + adding > limit) {
    throw Object.assign(new Error(recordLimitMessage(domain.name, limit)), { status: 409, code: 'record_limit_reached', limit, count });
  }
  return { limit, count };
}

// Closes or reopens a domain to new requests to match its record space. Only reopens a
// domain this closed, never one staff closed by hand.
export async function refreshDomainRequestCapacity(entities, domain, deps = {}) {
  if (!domain?.id) return null;
  const limit = domainRecordLimit(domain);
  const autoClosed = domain.requests_closed_for_capacity === true;
  if (!limit) {
    if (autoClosed) await entities.Domain.update(domain.id, { allow_new_requests: true, requests_closed_for_capacity: false });
    return { limit: 0, closed: false, reopened: autoClosed };
  }
  const [count, pending] = await Promise.all([
    countZoneRecords(domain.zone_id, deps),
    openRequestRecordCount(entities, domain.name),
  ]);
  const state = { limit, count, pending, ...requestCapacity({ limit, count, pending }) };
  const updates = { record_count: count };
  let changed = null;
  if (state.closed && domain.allow_new_requests) {
    Object.assign(updates, { allow_new_requests: false, requests_closed_for_capacity: true });
    changed = 'closed';
  } else if (!state.closed && autoClosed) {
    Object.assign(updates, { allow_new_requests: true, requests_closed_for_capacity: false });
    changed = 'reopened';
  }
  await entities.Domain.update(domain.id, updates);
  if (changed) {
    const description = changed === 'closed'
      ? `Closed ${domain.name} to new requests: ${count} of ${limit} DNS records used, ${pending} more in open requests`
      : `Reopened ${domain.name} to new requests: ${count} of ${limit} DNS records used, ${pending} more in open requests`;
    await entities.AuditLog?.create({
      actor_email: 'system@rootminster.local', actor_role: 'system', action: `domain_requests_${changed}_for_capacity`,
      entity_type: 'Domain', entity_id: domain.id, description,
    }).catch(() => null);
  }
  return { ...state, changed };
}

// Store-backed entity access, for callers that have no platform client.
const storeEntity = (name) => ({
  filter: (query, sort, limit, skip) => store.filter(name, query, sort, limit, skip),
  update: (id, data) => store.update(name, id, data),
  create: (data) => store.create(name, data),
});
export const storeEntities = { Domain: storeEntity('Domain'), SubdomainRequest: storeEntity('SubdomainRequest'), AuditLog: storeEntity('AuditLog') };

// Best-effort refresh after a change that moved the record or request count. Never throws.
export async function refreshDomainCapacityByName(entities, domainName, deps = {}) {
  try {
    const [domain] = await entities.Domain.filter({ name: String(domainName || '').toLowerCase() });
    if (domain && (domainRecordLimit(domain) || domain.requests_closed_for_capacity)) return await refreshDomainRequestCapacity(entities, domain, deps);
  } catch (error) {
    console.error('[record-limit] capacity refresh failed', error?.message || error);
  }
  return null;
}

export async function refreshAllDomainCapacity(entities = storeEntities, deps = {}) {
  const domains = await listAllEntities(entities.Domain, {});
  const results = [];
  for (const domain of domains) {
    if (!domainRecordLimit(domain) && !domain.requests_closed_for_capacity) continue;
    try {
      results.push({ name: domain.name, ...(await refreshDomainRequestCapacity(entities, domain, deps)) });
    } catch (error) {
      results.push({ name: domain.name, error: error?.message || String(error) });
    }
  }
  return results;
}
