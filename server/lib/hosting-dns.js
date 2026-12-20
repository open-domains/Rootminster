import { cloudflareFetch } from './cloudflare.js';
import { getModuleConfig } from '../core/module-settings.js';
import { sha256 } from '../core/security.js';
import { store } from '../core/store.js';
import { assertDomainRecordCapacity } from './zone-record-limit.js';

// DNS for Hosting by Open Domains (the separate service in open-domains/hosting).
//
// Every main domain carries a proxied `*` A/AAAA record pointing at the hosting server, so
// any name without records of its own reaches the hosting server and gets either the hosted
// site or an "available to register" page. A wildcard only answers for names that have no
// records at all, so a subdomain that already has records (even just MX or TXT) needs its
// own proxied A/AAAA records to be hosted. Those are what `applyHostingDns` adds.
// A and AAAA are used rather than a CNAME so the name keeps its MX and TXT records.

export const HOSTING_COMMENT = 'Hosting by Open Domains';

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
// With no records at all the wildcard already covers the name and nothing is added.
export function planDns(records, desired) {
  const wanted = new Set(desired.map(key));
  const conflicts = records.filter((record) => record.type === 'CNAME'
    || (['A', 'AAAA'].includes(record.type) && (!wanted.has(key(record)) || !record.proxied)));
  const satisfied = records.filter((record) => wanted.has(key(record)) && record.proxied);
  const have = new Set(satisfied.map(key));
  const wildcard = records.length === 0;
  return {
    wildcard,
    conflicts,
    blocking: records.filter((record) => record.type === 'NS'),
    preserved: records.filter((record) => !['A', 'AAAA', 'CNAME', 'NS'].includes(record.type)),
    satisfied,
    missing: wildcard ? [] : desired.filter((record) => !have.has(key(record))),
    revision: sha256(JSON.stringify(records.map((record) => [record.id, record.type, record.content, Boolean(record.proxied)]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))))),
  };
}

export function cfResult(response, fallback) {
  if (!response.success) {
    const message = response.errors?.map((error) => error.message).filter(Boolean).join('; ') || fallback;
    throw Object.assign(new Error(message), { status: response._httpStatus >= 400 ? response._httpStatus : 502 });
  }
  return response.result;
}

async function listName(zoneId, name, cfFetch) {
  const listed = cfResult(await cfFetch('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}&per_page=100`), 'DNS inspection failed');
  return Array.isArray(listed) ? listed : [];
}

export async function inspectHostingDns(ownership, settings, { cfFetch = cloudflareFetch } = {}) {
  const desired = originRecords(settings);
  if (!desired.length) throw Object.assign(new Error('Hosting has no server address set yet'), { status: 503 });
  const plan = planDns(await listName(ownership.zone_id, ownership.full_name, cfFetch), desired);
  return {
    plan,
    preview: {
      hostname: ownership.full_name,
      wildcard: plan.wildcard,
      conflicts: plan.conflicts.map((record) => (isHostingRecord(record, hostingAddresses(settings)) ? { type: record.type, content: HOSTING_LABEL, proxied: true } : summary(record))),
      blocking: plan.blocking.map(summary),
      preserved: plan.preserved.map(summary),
      // The hosting records themselves are described, never their addresses.
      satisfied: plan.satisfied.map((record) => ({ type: record.type, content: HOSTING_LABEL, proxied: true })),
      proposed: plan.missing.map((record) => ({ type: record.type, content: HOSTING_LABEL, proxied: true })),
      revision: plan.revision,
      ready: !plan.missing.length && !plan.conflicts.length && !plan.blocking.length,
    },
  };
}

// Replaces the name's web records with the hosting records. Callers check the
// revision first, so a user only loses records they were shown.
export async function applyHostingDns(ownership, plan, actor, { cfFetch = cloudflareFetch } = {}) {
  if (plan.wildcard) return [];
  const [zoneDomain] = await store.filter('Domain', { zone_id: ownership.zone_id }, '-created_date', 1);
  if (zoneDomain) await assertDomainRecordCapacity(zoneDomain, plan.missing.length - plan.conflicts.length);
  for (const record of plan.conflicts) {
    cfResult(await cfFetch('DELETE', `/zones/${ownership.zone_id}/dns_records/${record.id}`), `Could not remove the existing ${record.type} record`);
    const stored = await store.filter('DnsRecord', { cloudflare_record_id: record.id }, '-created_date', 20);
    await Promise.all(stored.map((item) => store.delete('DnsRecord', item.id)));
  }
  const created = [];
  for (const record of plan.missing) {
    const result = cfResult(await cfFetch('POST', `/zones/${ownership.zone_id}/dns_records`, { type: record.type, name: ownership.full_name, content: record.content, ttl: 1, proxied: true, comment: HOSTING_COMMENT }), `Could not create the hosting ${record.type} record`);
    created.push(await store.create('DnsRecord', {
      zone_id: ownership.zone_id, zone_name: ownership.root_domain, cloudflare_record_id: result.id,
      record_type: record.type, name: ownership.full_name, subdomain: ownership.subdomain, content: record.content,
      proxied: true, ttl: 1, managed: true, owner_email: actor.email, owner_id: actor.id, status: 'active',
      hosting: true, last_synced: new Date().toISOString(), dns_verified: null,
    }, { id: actor.id, email: actor.email, role: 'user' }));
  }
  return created;
}

// Removes the hosting records from a name when the owner deletes their site, leaving
// anything else they added. If the hosting records are all the name has, they stay:
// removing them would leave the subdomain with no records, which suspends it, and the
// hosting server already shows "no site here yet" for a name with nothing published.
export async function removeHostingDns(ownership, settings, { cfFetch = cloudflareFetch } = {}) {
  if (!ownership?.zone_id) return { removed: 0, kept: 0 };
  const desired = new Set(originRecords(settings).map(key));
  const records = await listName(ownership.zone_id, ownership.full_name, cfFetch);
  const hosting = records.filter((record) => ['A', 'AAAA'].includes(record.type) && desired.has(key(record)));
  if (!hosting.length || hosting.length === records.length) return { removed: 0, kept: hosting.length };
  for (const record of hosting) {
    cfResult(await cfFetch('DELETE', `/zones/${ownership.zone_id}/dns_records/${record.id}`), `Could not remove the ${record.type} record`);
    const stored = await store.filter('DnsRecord', { cloudflare_record_id: record.id }, '-created_date', 20);
    await Promise.all(stored.map((item) => store.delete('DnsRecord', item.id)));
  }
  return { removed: hosting.length, kept: 0 };
}

// What the `*` record on one zone should change. A `*` record that hosting did not make
// (no hosting comment) is someone's deliberate choice, so it is reported and left alone.
export function planWildcard(records, desired) {
  const web = records.filter((record) => ['A', 'AAAA', 'CNAME'].includes(record.type));
  const ours = web.filter((record) => record.comment === HOSTING_COMMENT);
  const foreign = web.filter((record) => record.comment !== HOSTING_COMMENT);
  if (foreign.length) return { foreign: foreign.map(summary), create: [], update: [], remove: [] };
  const wanted = new Map(desired.map((record) => [record.type, record]));
  const create = [];
  const update = [];
  const remove = [];
  const seen = new Set();
  for (const record of ours) {
    const target = wanted.get(record.type);
    if (!target || seen.has(record.type)) { remove.push(record); continue; }
    seen.add(record.type);
    if (key(record) !== key(target) || !record.proxied) update.push({ record, target });
  }
  for (const [type, target] of wanted) if (!seen.has(type)) create.push(target);
  return { foreign: [], create, update, remove };
}

// Keeps a proxied `*` record pointing at the hosting server on every active main domain,
// and moves hosting's own per-name records along if the server address changes.
// With `remove: true` it takes hosting's wildcard records away instead.
export async function syncWildcards(settings, { cfFetch = cloudflareFetch, remove = false } = {}) {
  const desired = remove ? [] : originRecords(settings);
  if (!remove && !desired.length) throw Object.assign(new Error('Hosting has no server address set yet'), { status: 503 });
  const domains = (await store.filter('Domain', { status: 'active' }, 'name', 500)).filter((domain) => domain.zone_id && domain.name);
  const report = [];
  for (const domain of domains) {
    const name = `*.${domain.name}`;
    try {
      const plan = planWildcard(await listName(domain.zone_id, name, cfFetch), desired);
      for (const target of plan.create) {
        cfResult(await cfFetch('POST', `/zones/${domain.zone_id}/dns_records`, { type: target.type, name, content: target.content, ttl: 1, proxied: true, comment: HOSTING_COMMENT }), `Could not create the ${target.type} wildcard`);
      }
      for (const { record, target } of plan.update) {
        cfResult(await cfFetch('PATCH', `/zones/${domain.zone_id}/dns_records/${record.id}`, { content: target.content, proxied: true, comment: HOSTING_COMMENT }), `Could not update the ${record.type} wildcard`);
      }
      for (const record of plan.remove) {
        cfResult(await cfFetch('DELETE', `/zones/${domain.zone_id}/dns_records/${record.id}`), `Could not remove the ${record.type} wildcard`);
      }
      let moved = 0;
      if (!remove) moved = await moveHostingRecords(domain, desired, cfFetch);
      report.push({ domain: domain.name, created: plan.create.length, updated: plan.update.length, removed: plan.remove.length, moved, skipped: plan.foreign.length ? 'This domain already has its own * record, so it was left alone.' : null });
    } catch (error) {
      report.push({ domain: domain.name, error: error.message });
    }
  }
  return report;
}

// Per-name hosting records carry the hosting comment. When the server address changes,
// point them at the new one so hosted sites keep working.
async function moveHostingRecords(domain, desired, cfFetch) {
  const stored = await store.filter('DnsRecord', { zone_id: domain.zone_id, hosting: true, status: 'active' }, '-created_date', 1000);
  const wanted = new Map(desired.map((record) => [record.type, record]));
  let moved = 0;
  for (const record of stored) {
    const target = wanted.get(record.record_type);
    if (!target || String(record.content).toLowerCase() === target.content.toLowerCase()) continue;
    const result = await cfFetch('PATCH', `/zones/${domain.zone_id}/dns_records/${record.cloudflare_record_id}`, { content: target.content, proxied: true, comment: HOSTING_COMMENT });
    if (!result.success) continue;
    await store.update('DnsRecord', record.id, { content: target.content, last_synced: new Date().toISOString() });
    moved += 1;
  }
  return moved;
}

// ── Keeping the hosting server's address out of sight ──
// Users never see where hosted sites are served from. A hosted name's records show as
// "Managed by Hosting" and the `*` records don't show at all. Staff and admins still see
// the real records.

export const HOSTING_LABEL = 'Managed by Hosting';

export function hostingAddresses(settings = {}) {
  return new Set(originRecords(settings).map((record) => record.content.toLowerCase()));
}

export function isHostingRecord(record, addresses = new Set()) {
  if (!record) return false;
  if (record.hosting === true || record.comment === HOSTING_COMMENT) return true;
  const type = String(record.record_type || record.type || '').toUpperCase();
  return ['A', 'AAAA'].includes(type) && addresses.has(String(record.content || '').trim().toLowerCase());
}

export function isWildcardName(name) {
  return String(name || '').startsWith('*.');
}

// What a user may see of one record: null to leave it out, or a copy without the address.
export function hostingSafeRecord(record, addresses) {
  if (!isHostingRecord(record, addresses)) return record;
  if (isWildcardName(record.name)) return null;
  return { ...record, content: HOSTING_LABEL, hosting: true };
}

export function hostingSafeRecords(records, addresses) {
  return records.map((record) => hostingSafeRecord(record, addresses)).filter(Boolean);
}

// The addresses to hide, from the module settings (cached by getModuleConfig).
export async function currentHostingAddresses() {
  const settings = await getModuleConfig('hosting_service').catch(() => ({}));
  return hostingAddresses(settings);
}
