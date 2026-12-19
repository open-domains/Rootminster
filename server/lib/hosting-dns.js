import { cloudflareFetch } from './cloudflare.js';
import { sha256 } from '../core/security.js';
import { store } from '../core/store.js';
import { assertDomainRecordCapacity } from './zone-record-limit.js';

// Points a hosted subdomain at the hosting server with proxied A/AAAA records, so the
// Cloudflare proxy (and its CSAM Scanning Tool) sits in front of every hosted site.
// A and AAAA are used instead of a CNAME so the name can keep its MX and TXT records.

export function originRecords(settings) {
  const records = [];
  const v4 = String(settings.origin_ipv4 || '').trim();
  const v6 = String(settings.origin_ipv6 || '').trim();
  if (v4) records.push({ type: 'A', content: v4 });
  if (v6) records.push({ type: 'AAAA', content: v6.toLowerCase() });
  return records;
}

const key = (record) => `${record.type}:${String(record.content).toLowerCase()}`;
const summary = (record) => ({ type: record.type, content: record.content, proxied: Boolean(record.proxied) });

// Sorts what is on the name now into what hosting replaces, keeps, or can't work with.
export function planDns(records, desired) {
  const wanted = new Set(desired.map(key));
  const conflicts = records.filter((record) => record.type === 'CNAME'
    || (['A', 'AAAA'].includes(record.type) && (!wanted.has(key(record)) || !record.proxied)));
  const satisfied = records.filter((record) => wanted.has(key(record)) && record.proxied);
  const have = new Set(satisfied.map(key));
  return {
    conflicts,
    blocking: records.filter((record) => record.type === 'NS'),
    preserved: records.filter((record) => !['A', 'AAAA', 'CNAME', 'NS'].includes(record.type)),
    satisfied,
    missing: desired.filter((record) => !have.has(key(record))),
    revision: sha256(JSON.stringify(records.map((record) => [record.id, record.type, record.content, Boolean(record.proxied)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))),
  };
}

function cfResult(response, fallback) {
  if (!response.success) {
    const message = response.errors?.map((error) => error.message).filter(Boolean).join('; ') || fallback;
    throw Object.assign(new Error(message), { status: response._httpStatus >= 400 ? response._httpStatus : 502 });
  }
  return response.result;
}

export async function inspectHostingDns(ownership, settings, { cfFetch = cloudflareFetch } = {}) {
  const desired = originRecords(settings);
  if (!desired.length) throw Object.assign(new Error('Hosting has no server address set yet'), { status: 503 });
  const listed = cfResult(await cfFetch('GET', `/zones/${ownership.zone_id}/dns_records?name=${encodeURIComponent(ownership.full_name)}&per_page=100`), 'DNS inspection failed');
  const records = Array.isArray(listed) ? listed : [];
  const plan = planDns(records, desired);
  return {
    plan,
    preview: {
      hostname: ownership.full_name,
      conflicts: plan.conflicts.map(summary),
      blocking: plan.blocking.map(summary),
      preserved: plan.preserved.map(summary),
      satisfied: plan.satisfied.map(summary),
      proposed: desired.map((record) => ({ ...record, proxied: true })),
      revision: plan.revision,
      ready: !plan.missing.length && !plan.conflicts.length,
    },
  };
}

// Replaces the name's web records with the hosting records. Callers check the
// revision first, so a user only loses records they were shown.
export async function applyHostingDns(ownership, plan, actor, { cfFetch = cloudflareFetch } = {}) {
  const [zoneDomain] = await store.filter('Domain', { zone_id: ownership.zone_id }, '-created_date', 1);
  if (zoneDomain) await assertDomainRecordCapacity(zoneDomain, plan.missing.length - plan.conflicts.length);
  for (const record of plan.conflicts) {
    cfResult(await cfFetch('DELETE', `/zones/${ownership.zone_id}/dns_records/${record.id}`), `Could not remove the existing ${record.type} record`);
    const stored = await store.filter('DnsRecord', { cloudflare_record_id: record.id }, '-created_date', 20);
    await Promise.all(stored.map((item) => store.delete('DnsRecord', item.id)));
  }
  const created = [];
  for (const record of plan.missing) {
    const result = cfResult(await cfFetch('POST', `/zones/${ownership.zone_id}/dns_records`, { type: record.type, name: ownership.full_name, content: record.content, ttl: 1, proxied: true, comment: 'Hosting by Open Domains' }), `Could not create the hosting ${record.type} record`);
    created.push(await store.create('DnsRecord', {
      zone_id: ownership.zone_id, zone_name: ownership.root_domain, cloudflare_record_id: result.id,
      record_type: record.type, name: ownership.full_name, subdomain: ownership.subdomain, content: record.content,
      proxied: true, ttl: 1, managed: true, owner_email: actor.email, owner_id: actor.id, status: 'active',
      hosting: true, last_synced: new Date().toISOString(), dns_verified: null,
    }, { id: actor.id, email: actor.email, role: 'user' }));
  }
  return created;
}

// Removes the hosting records from a name, leaving anything else the owner added.
export async function removeHostingDns(ownership, settings, { cfFetch = cloudflareFetch } = {}) {
  if (!ownership?.zone_id) return 0;
  const desired = new Set(originRecords(settings).map(key));
  const listed = cfResult(await cfFetch('GET', `/zones/${ownership.zone_id}/dns_records?name=${encodeURIComponent(ownership.full_name)}&per_page=100`), 'DNS inspection failed');
  let removed = 0;
  for (const record of Array.isArray(listed) ? listed : []) {
    if (!['A', 'AAAA'].includes(record.type) || !desired.has(key(record))) continue;
    cfResult(await cfFetch('DELETE', `/zones/${ownership.zone_id}/dns_records/${record.id}`), `Could not remove the ${record.type} record`);
    const stored = await store.filter('DnsRecord', { cloudflare_record_id: record.id }, '-created_date', 20);
    await Promise.all(stored.map((item) => store.delete('DnsRecord', item.id)));
    removed += 1;
  }
  return removed;
}
