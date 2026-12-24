import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { cloudflareFetch as cfFetch } from '../lib/cloudflare.js';
import { getModuleConfig } from '../core/module-settings.js';
import { pool } from '../core/database.js';
import { blockedFeedTarget, blockedTargetMessage } from '../lib/threat-intel.js';
import { assertDomainRecordCapacity, refreshDomainCapacityByName } from '../lib/zone-record-limit.js';
import { heldChangeMessage, screenRecordChange, shouldRescreen } from '../lib/record-rescreen.js';
import {
  findNamespaceConflict,
  hostnameWithin,
  isLiveManagedRecord,
  listAllEntities,
  normalizeName,
  resolveOwnershipBase,
  syncOwnershipForNamespace,
} from '../lib/subdomain-ownership.js';
import { currentHostingAddresses, isHostingRecord } from '../lib/hosting-dns.js';
import { formatSrvContent, parseSrvContent, srvContentError, srvNameError } from '../../shared/dns-srv.js';

const HOSTING_RECORD_MESSAGE = 'This record is managed by Hosting by Open Domains. Delete the site in the hosting dashboard to remove it.';

// Owners can't change or delete the records that serve their hosted site; staff can.
async function managedByHosting(record, user) {
  if (['staff', 'admin'].includes(user?.role)) return false;
  return isHostingRecord(record, await currentHostingAddresses());
}

const PROXYABLE = new Set(['A', 'AAAA', 'CNAME']);
const TYPES = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA', 'PTR']);

function normalizeEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function validateHostname(name) {
  if (!name || name.length > 253) return 'Invalid hostname';
  const labels = name.split('.');
  if (labels.some(label => !label || label.length > 63)) return 'Hostname contains an invalid label';
  for (const label of labels) {
    if (label === '*') continue;
    if (!/^[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?$/i.test(label)) return `Invalid hostname label: ${label}`;
  }
  return null;
}

function isPrivateIpv4(ip) {
  return /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(ip) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(ip);
}

function isPrivateIpv6(ip) {
  const value = ip.toLowerCase();
  return value === '::1' || value.startsWith('fe80:') || value.startsWith('fc') || value.startsWith('fd');
}

function validateValue(type, raw) {
  const value = String(raw || '').trim();
  if (!value) return 'Record content is required';
  if (type === 'A') {
    if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(value) || value.split('.').map(Number).some(n => n > 255)) return 'Invalid IPv4 address';
    if (isPrivateIpv4(value)) return 'Private, loopback, carrier-grade NAT, and link-local IPv4 addresses are not permitted';
  }
  if (type === 'AAAA') {
    if (!/^[0-9a-fA-F:]+$/.test(value) || !value.includes(':')) return 'Invalid IPv6 address';
    if (isPrivateIpv6(value)) return 'Private, loopback, and link-local IPv6 addresses are not permitted';
  }
  if (type === 'CNAME') {
    const target = value.replace(/\.$/, '');
    if (target === '@') return null;
    if (target.includes(' ') || !/^(\*\.)?[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(target)) return 'Invalid CNAME target';
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(target)) return 'CNAME target must be a hostname, not an IP address';
  }
  if (type === 'MX') {
    const match = value.match(/^(?:(\d{1,3})\s+)?(.+)$/);
    if (!match || !match[2] || !match[2].includes('.')) return 'MX requires a mail hostname, optionally prefixed by priority';
  }
  if (type === 'NS' && (!/^[a-zA-Z0-9._-]+\.?$/.test(value) || !value.includes('.'))) return 'Invalid NS hostname';
  if (type === 'TXT' && value.length > 2048) return 'TXT value is too long';
  if (type === 'SRV') return srvContentError(value);
  return null;
}

// Checks the parts of a record that depend on both its name and its value.
function validateRecord(record) {
  if (record.record_type === 'SRV') return srvNameError(record.name);
  return null;
}

// SRV content is kept as "priority weight port target", with priority mirrored in its own field.
function normalizeRecordValue(record) {
  if (record.record_type !== 'SRV') return record;
  const srv = parseSrvContent(record.content);
  return srv ? { ...record, content: formatSrvContent(srv), priority: srv.priority } : record;
}

function zoneRelativeName(hostname, zoneName) {
  if (hostname === zoneName) return '@';
  const suffix = `.${zoneName}`;
  if (!hostname.endsWith(suffix)) throw new Error(`Hostname ${hostname} is outside Cloudflare zone ${zoneName}`);
  return hostname.slice(0, -suffix.length);
}

async function findZone(platform, hostname) {
  const domains = await listAllEntities(platform.asServiceRole.entities.Domain);
  const matches = domains
    .filter(domain => domain.zone_id && hostnameWithin(hostname, domain.name))
    .sort((a, b) => normalizeName(b.name).length - normalizeName(a.name).length);
  if (!matches.length) throw new Error('Could not determine the Cloudflare zone for this hostname');
  return matches[0];
}

async function getOwnedNamespaces(platform, user) {
  const [ownerships, ownedRecords] = await Promise.all([
    listAllEntities(platform.asServiceRole.entities.SubdomainOwnership, { owner_id: user.id }),
    listAllEntities(platform.asServiceRole.entities.DnsRecord, { owner_id: user.id, managed: true }),
  ]);
  const names = new Set(ownerships.map(row => normalizeName(row.full_name)).filter(Boolean));
  const recordNames = Array.from(new Set(
    ownedRecords.filter(isLiveManagedRecord).map(record => normalizeName(record.name)).filter(Boolean),
  ));
  for (const name of recordNames) {
    const hasOwnedParent = recordNames.some(other => other !== name && hostnameWithin(name, other));
    if (!hasOwnedParent) names.add(name);
  }
  return Array.from(names);
}

async function assertUserCanManageName(platform, user, hostname, baseName) {
  const host = normalizeName(hostname);
  const requestedBase = baseName ? normalizeName(baseName) : null;
  if (requestedBase && !hostnameWithin(host, requestedBase)) throw new Error('The DNS name must stay inside the domain you are managing');
  if (user.role === 'admin' || user.role === 'staff') return requestedBase;

  const namespaces = await getOwnedNamespaces(platform, user);
  const ownsHost = namespaces.some(namespace => hostnameWithin(host, namespace));
  if (!ownsHost) throw new Error('You do not own this domain namespace');
  if (requestedBase) {
    const ownsBase = namespaces.some(namespace => requestedBase === namespace || hostnameWithin(requestedBase, namespace));
    if (!ownsBase) throw new Error('You do not own this domain namespace');
    return requestedBase;
  }
  return resolveOwnershipBase(platform, user, host);
}

// A user's namespace check above only proves the host sits inside something they own. It
// must also stay out of names another account owns: the same name or a parent, and for NS
// delegation any child, since delegating a name hands over everything beneath it.
async function assertNoForeignNamespace(platform, user, hostname, zone, recordType) {
  if (user.role === 'admin' || user.role === 'staff') return;
  const conflict = await findNamespaceConflict(platform.asServiceRole.entities, user, hostname, {
    zoneName: zone.name,
    includeDescendants: recordType === 'NS',
  });
  if (conflict) throw new Error('You do not own this domain namespace: part of it belongs to another account');
}

function recordOwnedBy(record, user) {
  if (user.role === 'admin' || user.role === 'staff') return true;
  return record.owner_id === user.id || normalizeEmail(record.owner_email) === normalizeEmail(user.email);
}

async function assertNotBlocked(platform, type, content) {
  const value = String(content || '').trim().toLowerCase();
  const blocklist = await listAllEntities(platform.asServiceRole.entities.BlocklistEntry);
  const blocked = blocklist.find(entry => {
    const typeMatch = !entry.record_type || entry.record_type === 'ANY' || entry.record_type === type;
    if (!typeMatch) return false;
    if (entry.is_regex) {
      try { return new RegExp(entry.value, 'i').test(value); } catch { return false; }
    }
    return String(entry.value || '').toLowerCase() === value;
  });
  if (blocked) throw new Error(`This record value is not permitted${blocked.reason ? `: ${blocked.reason}` : ''}`);
  const threatSettings = await getModuleConfig('threat_intel').catch(() => null);
  const feedBlock = await blockedFeedTarget({ db: pool, settings: threatSettings, type, content: value }).catch(() => null);
  if (feedBlock) throw new Error(blockedTargetMessage(feedBlock));
}

async function assertNoConflict(platform, candidate, excludeId) {
  const existing = await listAllEntities(platform.asServiceRole.entities.DnsRecord, { name: candidate.name });
  const others = existing.filter(record => record.id !== excludeId && record.status !== 'suspended');
  if (candidate.record_type === 'CNAME') {
    if (others.some(record => record.record_type === 'CNAME')) throw new Error('Only one CNAME is allowed at the same hostname');
    if (!candidate.cname_flatten && others.length) throw new Error('CNAME cannot coexist with another record at the same hostname unless CNAME flattening is enabled');
  } else if (others.some(record => record.record_type === 'CNAME' && !record.cname_flatten)) {
    throw new Error('A non-flattened CNAME already exists at this hostname');
  }
  const duplicate = others.find(record =>
    record.record_type === candidate.record_type &&
    String(record.content || '').trim().toLowerCase() === String(candidate.content || '').trim().toLowerCase());
  if (duplicate) throw new Error(`An identical ${candidate.record_type} record already exists`);
}

function cloudflarePayload(record, zone) {
  let content = String(record.content || '').trim();
  let priority = record.priority;
  if (record.record_type === 'MX') {
    const match = content.match(/^(\d{1,3})\s+(.+)$/);
    if (match) {
      priority = Number(match[1]);
      content = match[2].trim();
    } else if (priority === undefined || priority === null) {
      priority = 10;
    }
  }
  if (['CNAME', 'NS', 'MX'].includes(record.record_type)) content = content.replace(/\.$/, '');
  if (record.record_type === 'CNAME' && content === '@') content = zone.name;
  const payload = {
    type: record.record_type,
    name: record.name,
    content,
    ttl: Number(record.ttl || 3600),
    proxied: PROXYABLE.has(record.record_type) ? !!record.proxied : false,
  };
  if (record.record_type === 'MX') payload.priority = priority;
  if (record.record_type === 'SRV') {
    const srv = parseSrvContent(content);
    if (!srv) throw new Error('Invalid SRV record content');
    delete payload.content;
    payload.data = srv;
  }
  const canSetFlattenPerRecord = record.record_type === 'CNAME' && !record.proxied && record.name !== zone.name;
  if (canSetFlattenPerRecord && (record.cname_flatten === true || record._includeFlattenSetting)) {
    payload.settings = { flatten_cname: !!record.cname_flatten };
  }
  return payload;
}

function validateFlatten(record) {
  return record.cname_flatten && record.record_type !== 'CNAME'
    ? 'CNAME flattening can only be enabled on CNAME records'
    : null;
}

function cnameFlattenMode(record, zone) {
  if (!record.cname_flatten) return 'disabled';
  if (record.name === zone.name) return 'automatic_at_apex';
  if (record.proxied) return 'automatic_when_proxied';
  return 'per_record';
}

// Holds a risky change as an EditRequest for staff instead of applying it.
async function holdIfRisky(platform, { user, action, old, candidate, siteHost, body }) {
  if (!shouldRescreen({ user, action, old, candidate })) return null;
  const settings = await getModuleConfig('threat_intel').catch(() => null);
  const assessment = await screenRecordChange({ db: pool, settings, user, candidate, siteHost });
  if (!assessment.hold) return null;
  const proposed = {
    name: candidate.name,
    record_type: candidate.record_type,
    content: candidate.content,
    ttl: candidate.ttl,
    proxied: candidate.proxied,
    priority: candidate.priority,
    cname_flatten: candidate.cname_flatten,
    ...(body.base_name ? { base_name: normalizeName(body.base_name) } : {}),
  };
  const held = await platform.asServiceRole.entities.EditRequest.create({
    requester_id: user.id,
    requester_email: user.email,
    status: 'pending',
    kind: 'dns_change',
    action,
    record_id: old?.id || null,
    hostname: candidate.name,
    site_hostname: siteHost || candidate.name,
    proposed,
    previous: old ? { name: old.name, record_type: old.record_type, content: old.content, ttl: old.ttl, proxied: old.proxied } : null,
    source: user.trusted_source || 'web',
    safety_score: assessment.score,
    safety_signals: assessment.signals,
  });
  await platform.asServiceRole.entities.AuditLog.create({
    actor_email: user.email,
    actor_role: user.role || 'user',
    action: 'dns_change_held',
    entity_type: 'EditRequest',
    entity_id: held.id,
    description: `Held ${action} of ${candidate.name} (${candidate.record_type} ${candidate.content}) for staff review`,
  }).catch(() => null);
  return Response.json({ error: heldChangeMessage(assessment), code: 'held_for_review', held_for_review: true, edit_request_id: held.id }, { status: 409 });
}

export default async function (req) {
  const donations = await getModuleConfig('donations');
  try {
    if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });
    const platform = createPlatformClientFromRequest(req);
    const body = await req.json().catch(() => ({}));
    const user = await platform.auth.me().catch(() => null);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const action = String(body.action || '').toLowerCase();
    if (!['create', 'update', 'delete'].includes(action)) return Response.json({ error: 'action must be create, update, or delete' }, { status: 400 });

    if (action === 'delete') {
      if (!body.record_id) return Response.json({ error: 'record_id is required' }, { status: 400 });
      const rows = await platform.asServiceRole.entities.DnsRecord.filter({ id: body.record_id });
      if (!rows.length) return Response.json({ error: 'DNS record not found' }, { status: 404 });
      const record = rows[0];
      if (!recordOwnedBy(record, user)) return Response.json({ error: 'Forbidden: you do not own this DNS record' }, { status: 403 });
      if (await managedByHosting(record, user)) return Response.json({ error: HOSTING_RECORD_MESSAGE }, { status: 409 });
      if (!record.cloudflare_record_id || !record.zone_id) return Response.json({ error: 'Record is missing Cloudflare linkage' }, { status: 422 });

      const zone = { name: record.zone_name, zone_id: record.zone_id };
      const recordOwner = { id: record.owner_id, email: record.owner_email };
      // Deleting a record must never mint a broader grant from a client-supplied
      // base_name. Preserve the boundary established by server-side ownership.
      const managedBase = await resolveOwnershipBase(platform, recordOwner, record.name, null, record.zone_name, record);

      const cf = await cfFetch('DELETE', `/zones/${record.zone_id}/dns_records/${record.cloudflare_record_id}`);
      if (!cf.success && cf._httpStatus !== 404) return Response.json({ error: `Cloudflare delete failed: ${cf.errors?.[0]?.message || 'unknown error'}` }, { status: 502 });
      await platform.asServiceRole.entities.DnsRecord.delete(record.id);

      const ownershipState = await syncOwnershipForNamespace(platform, { owner: recordOwner, fullName: managedBase, zone });
      const subdomainSuspended = ownershipState.status === 'suspended';
      if (subdomainSuspended) {
        await platform.asServiceRole.entities.AuditLog.create({
          actor_email: user.email,
          actor_role: user.role || 'user',
          action: 'subdomain_suspended_empty',
          entity_type: 'SubdomainOwnership',
          description: `Suspended ${managedBase} because its final DNS record was deleted`,
        });
      }
      await platform.asServiceRole.entities.AuditLog.create({
        actor_email: user.email,
        actor_role: user.role || 'user',
        action: 'dns_record_deleted',
        entity_type: 'DnsRecord',
        entity_id: record.id,
        description: `Deleted ${record.name} (${record.record_type}) from Cloudflare and database`,
        old_value: JSON.stringify(record),
      });
      void refreshDomainCapacityByName(platform.asServiceRole.entities, record.zone_name);
      return Response.json({
        success: true,
        action: 'delete',
        subdomain_suspended: subdomainSuspended,
        deleted: { id: record.id, name: record.name, record_type: record.record_type, content: record.content },
      });
    }

    if (action === 'update') {
      if (!body.record_id) return Response.json({ error: 'record_id is required' }, { status: 400 });
      const rows = await platform.asServiceRole.entities.DnsRecord.filter({ id: body.record_id });
      if (!rows.length) return Response.json({ error: 'DNS record not found' }, { status: 404 });
      const old = rows[0];
      if (!recordOwnedBy(old, user)) return Response.json({ error: 'Forbidden: you do not own this DNS record' }, { status: 403 });
      if (await managedByHosting(old, user)) return Response.json({ error: HOSTING_RECORD_MESSAGE }, { status: 409 });

      const candidate = {
        ...old,
        name: body.name !== undefined ? normalizeName(body.name) : normalizeName(old.name),
        record_type: body.record_type !== undefined ? String(body.record_type).toUpperCase() : old.record_type,
        content: body.content !== undefined ? String(body.content).trim() : old.content,
        ttl: body.ttl !== undefined ? Number(body.ttl) : old.ttl,
        proxied: body.proxied !== undefined ? !!body.proxied : old.proxied,
        priority: body.priority !== undefined ? Number(body.priority) : old.priority,
        cname_flatten: body.cname_flatten !== undefined ? !!body.cname_flatten : !!old.cname_flatten,
        _includeFlattenSetting: body.cname_flatten !== undefined,
      };
      const nameError = validateHostname(candidate.name);
      if (nameError) return Response.json({ error: nameError }, { status: 400 });
      if (!TYPES.has(candidate.record_type)) return Response.json({ error: 'Unsupported record type' }, { status: 400 });
      const valueError = validateValue(candidate.record_type, candidate.content) || validateRecord(candidate);
      if (valueError) return Response.json({ error: valueError }, { status: 400 });
      Object.assign(candidate, normalizeRecordValue(candidate));
      if (!PROXYABLE.has(candidate.record_type)) candidate.proxied = false;
      if (candidate.record_type !== 'CNAME') candidate.cname_flatten = false;
      const flattenError = validateFlatten(candidate);
      if (flattenError) return Response.json({ error: flattenError }, { status: 400 });

      await assertNotBlocked(platform, candidate.record_type, candidate.content);
      const recordOwner = { id: old.owner_id, email: old.owner_email };
      const nameChanged = normalizeName(candidate.name) !== normalizeName(old.name);
      const oldBase = await resolveOwnershipBase(platform, recordOwner, old.name, null, old.zone_name, old);
      const permissionBase = nameChanged
        ? await assertUserCanManageName(platform, user, candidate.name, body.base_name)
        : oldBase;
      await assertNoConflict(platform, candidate, old.id);
      const zone = await findZone(platform, candidate.name);
      if (normalizeName(zone.name) !== normalizeName(old.zone_name) || zone.zone_id !== old.zone_id) {
        return Response.json({ error: 'Moving a DNS record between Cloudflare zones is not supported' }, { status: 400 });
      }
      if (nameChanged || (candidate.record_type === 'NS' && old.record_type !== 'NS')) {
        await assertNoForeignNamespace(platform, user, candidate.name, zone, candidate.record_type);
      }
      if (donations.enabled && candidate.record_type === 'NS' && !user.ns_unlocked && user.role !== 'admin' && user.role !== 'staff') {
        return Response.json({ error: 'NS records are not unlocked for this account' }, { status: 403 });
      }
      if (!old.cloudflare_record_id || !old.zone_id) return Response.json({ error: 'Record is missing Cloudflare linkage' }, { status: 422 });

      const newBase = nameChanged
        ? await resolveOwnershipBase(platform, recordOwner, candidate.name, permissionBase, zone.name)
        : oldBase;
      const heldUpdate = await holdIfRisky(platform, { user, action: 'update', old, candidate, siteHost: newBase, body });
      if (heldUpdate) return heldUpdate;

      const cf = await cfFetch('PUT', `/zones/${old.zone_id}/dns_records/${old.cloudflare_record_id}`, cloudflarePayload(candidate, zone));
      if (!cf.success) return Response.json({ error: `Cloudflare update failed: ${cf.errors?.[0]?.message || 'unknown error'}` }, { status: 502 });
      const cfRecord = cf.result || {};
      const updates = {
        name: normalizeName(cfRecord.name || candidate.name),
        subdomain: zoneRelativeName(normalizeName(cfRecord.name || candidate.name), normalizeName(zone.name)),
        record_type: candidate.record_type,
        content: candidate.content,
        ttl: candidate.ttl,
        proxied: candidate.proxied,
        cname_flatten: candidate.cname_flatten,
        priority: candidate.record_type === 'MX' ? (cfRecord.priority ?? candidate.priority ?? 10) : candidate.priority,
        zone_id: zone.zone_id,
        zone_name: normalizeName(zone.name),
        cloudflare_record_id: cfRecord.id || old.cloudflare_record_id,
        status: 'active',
        last_synced: new Date().toISOString(),
        dns_verified: null,
        dns_mismatch_reason: null,
      };
      await platform.asServiceRole.entities.DnsRecord.update(old.id, updates);
      await syncOwnershipForNamespace(platform, { owner: recordOwner, fullName: newBase, zone });
      if (oldBase !== newBase) await syncOwnershipForNamespace(platform, { owner: recordOwner, fullName: oldBase, zone });

      await platform.asServiceRole.entities.AuditLog.create({
        actor_email: user.email,
        actor_role: user.role || 'user',
        action: 'dns_record_updated',
        entity_type: 'DnsRecord',
        entity_id: old.id,
        description: `Updated ${old.name} (${old.record_type})`,
        old_value: JSON.stringify({ name: old.name, record_type: old.record_type, content: old.content, ttl: old.ttl, proxied: old.proxied }),
        new_value: JSON.stringify(updates),
      });
      return Response.json({ success: true, action: 'update', cname_flatten_mode: cnameFlattenMode(candidate, zone), record: { id: old.id, ...updates } });
    }

    const name = normalizeName(body.name);
    const recordType = String(body.record_type || '').toUpperCase();
    const nameError = validateHostname(name);
    if (nameError) return Response.json({ error: nameError }, { status: 400 });
    if (!TYPES.has(recordType)) return Response.json({ error: 'Unsupported record type' }, { status: 400 });
    const rawContent = String(body.content || '').trim();
    const valueError = validateValue(recordType, rawContent) || validateRecord({ name, record_type: recordType });
    if (valueError) return Response.json({ error: valueError }, { status: 400 });
    const srvValue = normalizeRecordValue({ record_type: recordType, content: rawContent });
    const content = srvValue.content;
    await assertNotBlocked(platform, recordType, content);

    const permissionBase = await assertUserCanManageName(platform, user, name, body.base_name);
    let owner = user;
    if ((user.role === 'admin' || user.role === 'staff') && body.owner_email) {
      const ownerRows = await platform.asServiceRole.entities.User.filter({ email: body.owner_email });
      if (!ownerRows.length) return Response.json({ error: `No user found for ${body.owner_email}` }, { status: 404 });
      owner = ownerRows[0];
    }
    if (donations.enabled && recordType === 'NS' && !owner.ns_unlocked && user.role !== 'admin' && user.role !== 'staff') {
      return Response.json({ error: 'NS records are not unlocked for this account' }, { status: 403 });
    }

    const zone = await findZone(platform, name);
    await assertNoForeignNamespace(platform, user, name, zone, recordType);
    const candidate = {
      name,
      record_type: recordType,
      content,
      ttl: Number(body.ttl || 3600),
      proxied: PROXYABLE.has(recordType) ? !!body.proxied : false,
      cname_flatten: !!body.cname_flatten,
      _includeFlattenSetting: body.cname_flatten !== undefined,
      priority: recordType === 'SRV' ? srvValue.priority : (body.priority !== undefined ? Number(body.priority) : undefined),
    };
    const flattenError = validateFlatten(candidate);
    if (flattenError) return Response.json({ error: flattenError }, { status: 400 });
    await assertNoConflict(platform, candidate);
    await assertDomainRecordCapacity(zone, 1);
    const heldCreate = await holdIfRisky(platform, { user, action: 'create', candidate, siteHost: permissionBase, body });
    if (heldCreate) return heldCreate;

    const cf = await cfFetch('POST', `/zones/${zone.zone_id}/dns_records`, cloudflarePayload(candidate, zone));
    if (!cf.success) return Response.json({ error: `Cloudflare create failed: ${cf.errors?.[0]?.message || 'unknown error'}` }, { status: 502 });
    const cfRecord = cf.result || {};
    const finalName = normalizeName(cfRecord.name || name);
    const created = await platform.asServiceRole.entities.DnsRecord.create({
      zone_id: zone.zone_id,
      zone_name: normalizeName(zone.name),
      cloudflare_record_id: cfRecord.id,
      record_type: recordType,
      name: finalName,
      subdomain: zoneRelativeName(finalName, normalizeName(zone.name)),
      content,
      proxied: candidate.proxied,
      cname_flatten: candidate.cname_flatten,
      ttl: candidate.ttl,
      priority: recordType === 'MX' ? (cfRecord.priority ?? candidate.priority ?? 10) : candidate.priority,
      managed: true,
      owner_email: owner.email,
      owner_id: owner.id,
      status: 'active',
      last_synced: new Date().toISOString(),
      dns_verified: null,
    });

    const ownershipBase = await resolveOwnershipBase(platform, owner, finalName, body.base_name || permissionBase, zone.name, created);
    await syncOwnershipForNamespace(platform, { owner, fullName: ownershipBase, zone });
    await platform.asServiceRole.entities.AuditLog.create({
      actor_email: user.email,
      actor_role: user.role || 'user',
      action: 'dns_record_created',
      entity_type: 'DnsRecord',
      entity_id: created.id,
      description: `Created ${finalName} (${recordType})`,
      new_value: JSON.stringify(created),
    });
    void refreshDomainCapacityByName(platform.asServiceRole.entities, zone.name);
    return Response.json({ success: true, action: 'create', cname_flatten_mode: cnameFlattenMode(candidate, zone), record: created });
  } catch (error) {
    const message = error?.message || 'Unknown error';
    if (error?.code === 'record_limit_reached') return Response.json({ error: message, code: error.code }, { status: 409 });
    const forbidden = /do not own|not unlocked|not permitted/i.test(message);
    return Response.json({ error: message }, { status: forbidden ? 403 : 400 });
  }
}
