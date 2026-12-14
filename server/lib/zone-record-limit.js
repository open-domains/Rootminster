import { getModuleConfig } from '../core/module-settings.js';
import { pool } from '../core/database.js';
import { cloudflareFetch } from './cloudflare.js';

// Optional cap on how many DNS records a main domain (one provider zone) may hold.
// Providers such as Cloudflare refuse records past a per-zone quota, so staff can
// set a cap at or below it and Rootminster refuses new records with a clear error
// instead of a provider failure halfway through an approval.

const normalizeDomain = (value) => String(value || '').trim().toLowerCase().replace(/\.$/, '');

export function parseDomainLimits(text) {
  const limits = new Map();
  for (const entry of String(text || '').split(/[\n,]+/)) {
    const match = entry.trim().match(/^([^\s=:]+)\s*[=:]\s*(\d+)$/);
    if (match) limits.set(normalizeDomain(match[1]), Number(match[2]));
  }
  return limits;
}

// Returns the cap for a domain, or 0 when there is none.
export function recordLimitForDomain(settings, domainName) {
  if (!settings?.enabled) return 0;
  const override = parseDomainLimits(settings.domain_limits).get(normalizeDomain(domainName));
  if (override !== undefined) return override;
  return Math.max(0, Math.floor(Number(settings.default_limit) || 0));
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

export function recordLimitMessage(domainName, limit) {
  return `${domainName} has reached its limit of ${limit} DNS records, so no new records can be added to it right now. Remove a record you no longer need, or contact support.`;
}

// Throws a 409 when adding `adding` records to the domain would pass its cap.
export async function assertDomainRecordCapacity(domain, adding = 1, deps = {}) {
  if (!domain?.zone_id || adding <= 0) return null;
  const settings = deps.settings !== undefined ? deps.settings : await getModuleConfig('dns_record_limit').catch(() => null);
  const name = normalizeDomain(domain.name || domain.zone_name);
  const limit = recordLimitForDomain(settings, name);
  if (!limit) return null;
  const count = await countZoneRecords(domain.zone_id, deps);
  if (count + adding > limit) {
    throw Object.assign(new Error(recordLimitMessage(name, limit)), { status: 409, code: 'record_limit_reached', limit, count });
  }
  return { limit, count };
}
