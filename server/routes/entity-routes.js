import { authenticateRequest, publicUser } from './auth.js';
import { store } from '../core/store.js';
import { getModuleConfig } from '../core/module-settings.js';
import { currentHostingAddresses, hostingSafeRecord } from '../lib/hosting-dns.js';

const PUBLIC_SETTINGS = new Set([
  'maintenance_mode', 'maintenance_message', 'notification_banner_enabled',
  'notification_banner_text', 'external_link_warning_enabled',
  'requests_locked', 'requests_locked_message', 'requests_lock_schedule',
]);

// Staff can create, edit and delete these, just like admins.
const STAFF_WRITABLE = new Set([
  'AbuseReport',
  'BlocklistEntry',
]);

// Entities staff may create but not edit or delete. Currently none.
const STAFF_CREATABLE = new Set([]);

function isElevated(user) {
  return user?.role === 'admin' || user?.role === 'staff';
}

// Review notes and automated screening results on requests are for staff only, even though
// the requester can read the rest of their own request.
const REQUEST_ENTITIES = new Set(['SubdomainRequest', 'EditRequest']);
const isStaffOnlyRequestField = (key) => key === 'admin_notes' || key.startsWith('safety_') || key.startsWith('observer_');

function hidesStaffFields(user, entity) {
  return REQUEST_ENTITIES.has(entity) && !isElevated(user);
}

async function entityEnabled(entity) {
  return entity !== 'Donation' || (await getModuleConfig('donations')).enabled;
}

async function userCanRead(user, entity, record) {
  if (entity === 'Domain') return true;
  if (user?.role === 'admin') return true;
  if (entity === 'PlatformSettings') return PUBLIC_SETTINGS.has(record.key);
  if (!user) return false;
  if (isElevated(user)) return true;
  if (entity === 'User') return record.id === user.id;
  if (['DnsRecord', 'SubdomainOwnership'].includes(entity)) return record.owner_id === user.id || record.owner_email === user.email;
  if (['SubdomainRequest', 'EditRequest'].includes(entity)) return record.requester_id === user.id || record.requester_email === user.email;
  if (entity === 'Donation') return record.user_id === user.id || record.user_email === user.email || record.email === user.email;
  if (['ApiToken', 'TrustedDevice', 'DeviceCode'].includes(entity)) return record.user_id === user.id || record.user_email === user.email;
  if (entity === 'RequestComment') {
    if (record.is_internal) return false;
    const linked = await store.get(record.request_type === 'edit' ? 'EditRequest' : 'SubdomainRequest', record.request_id);
    return !!linked && (linked.requester_id === user.id || linked.requester_email === user.email);
  }
  return false;
}

// Hosting by Open Domains records are shown to their owners as "Managed by Hosting", so the
// hosting server's address stays private. Returns the addresses to hide, or null.
async function hostingMask(user, entity) {
  if (entity !== 'DnsRecord' || isElevated(user)) return null;
  return currentHostingAddresses();
}

function redact(user, entity, record, hostingAddresses = null) {
  if (!record) return record;
  if (entity === 'User') return publicUser(record);
  const copy = { ...record };
  if (entity === 'Domain' && !isElevated(user)) {
    // Domain providers can see stats for their own assigned domain; strip sensitive infra fields only
    const isDomainProvider = user?.role === 'domain_provider' && (record.provider_user_id === user?.id || record.provider_user_email === user?.email);
    const sensitiveFields = isDomainProvider
      ? ['zone_id', 'nameservers', 'reserved_names', 'notes', 'created_by', 'expiry_error']
      : ['zone_id', 'nameservers', 'reserved_names', 'notes', 'last_synced', 'record_count', 'max_dns_records', 'created_by', 'registrar_expires_at', 'expiry_checked_at', 'expiry_error'];
    for (const key of sensitiveFields) delete copy[key];
  }
  if (hidesStaffFields(user, entity)) {
    for (const key of Object.keys(copy)) if (isStaffOnlyRequestField(key)) delete copy[key];
  }
  if (entity === 'ApiToken') delete copy.token_hash;
  if (entity === 'TrustedDevice') delete copy.token_hash;
  if (entity === 'PlatformSettings' && user?.role !== 'admin' && !PUBLIC_SETTINGS.has(copy.key)) return null;
  if (hostingAddresses) return hostingSafeRecord(copy, hostingAddresses);
  return copy;
}

function canWrite(user, entity, action, record) {
  if (!user) return false;
  if (user.role === 'admin') return entity !== 'User' || action === 'update';
  if (user.role === 'staff') return STAFF_WRITABLE.has(entity) || (action === 'create' && STAFF_CREATABLE.has(entity));
  if (entity === 'ApiToken' && action === 'update') return record?.user_id === user.id;
  return false;
}

// Record who added a blocklist entry from the session rather than trusting the client.
function stampCreate(user, entity, body) {
  if (entity !== 'BlocklistEntry') return body;
  return { ...(body || {}), added_by: user.email || '' };
}

function safeFilter(raw) {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch {
    throw Object.assign(new Error('Invalid filter JSON'), { status: 400 });
  }
}

export async function registerEntityRoutes(app) {
  app.get('/api/entities/:entity', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    const filter = safeFilter(request.query?.filter);
    let sort = request.query?.sort;
    // Filtering or sorting on a hidden field would still reveal its value one bit at a time.
    if (hidesStaffFields(user, request.params.entity)) {
      for (const key of Object.keys(filter)) if (isStaffOnlyRequestField(key)) delete filter[key];
      if (isStaffOnlyRequestField(String(sort || '').replace(/^-/, ''))) sort = undefined;
    }
    const requestedLimit = Math.min(Number(request.query?.limit) || 1000, 10_000);
    const rows = await store.filter(request.params.entity, filter, sort, isElevated(user) ? requestedLimit : 10_000, Number(request.query?.skip) || 0);
    const allowed = [];
    const mask = await hostingMask(user, request.params.entity);
    for (const row of rows) {
      if (await userCanRead(user, request.params.entity, row)) {
        const clean = redact(user, request.params.entity, row, mask);
        if (clean) allowed.push(clean);
      }
      if (allowed.length >= requestedLimit) break;
    }
    if (!user && !['Domain', 'PlatformSettings'].includes(request.params.entity)) return reply.code(401).send({ error: 'Unauthorized' });
    return { data: allowed };
  });

  app.get('/api/entities/:entity/:id', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    const record = await store.get(request.params.entity, request.params.id);
    if (!record) return reply.code(404).send({ error: 'Not found' });
    if (!(await userCanRead(user, request.params.entity, record))) return reply.code(user ? 403 : 401).send({ error: user ? 'Forbidden' : 'Unauthorized' });
    return { data: redact(user, request.params.entity, record, await hostingMask(user, request.params.entity)) };
  });

  app.post('/api/entities/:entity', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    if (!canWrite(user, request.params.entity, 'create')) return reply.code(user ? 403 : 401).send({ error: user ? 'Forbidden' : 'Unauthorized' });
    const created = await store.create(request.params.entity, stampCreate(user, request.params.entity, request.body), user);
    return reply.code(201).send({ data: redact(user, request.params.entity, created) });
  });

  app.post('/api/entities/:entity/bulk', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    if (!canWrite(user, request.params.entity, 'create')) return reply.code(user ? 403 : 401).send({ error: user ? 'Forbidden' : 'Unauthorized' });
    const rows = await store.bulkCreate(request.params.entity, Array.isArray(request.body?.rows) ? request.body.rows.map((row) => stampCreate(user, request.params.entity, row)) : request.body?.rows, user);
    return reply.code(201).send({ data: rows.map((row) => redact(user, request.params.entity, row)) });
  });

  app.patch('/api/entities/:entity/:id', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    const existing = await store.get(request.params.entity, request.params.id);
    if (!existing) return reply.code(404).send({ error: 'Not found' });
    if (!canWrite(user, request.params.entity, 'update', existing)) return reply.code(user ? 403 : 401).send({ error: user ? 'Forbidden' : 'Unauthorized' });
    const body = { ...(request.body || {}) };
    if (user.role === 'user' && request.params.entity === 'ApiToken') {
      for (const key of Object.keys(body)) if (!['revoked', 'revoked_by'].includes(key)) delete body[key];
    }
    // Editing an entry doesn't change who originally added it.
    if (request.params.entity === 'BlocklistEntry') delete body.added_by;
    const updated = await store.update(request.params.entity, request.params.id, body);
    return { data: redact(user, request.params.entity, updated, await hostingMask(user, request.params.entity)) };
  });

  app.delete('/api/entities/:entity/:id', async (request, reply) => {
    if (!(await entityEnabled(request.params.entity))) return reply.code(404).send({ error: 'Not found' });
    const user = await authenticateRequest(request);
    const existing = await store.get(request.params.entity, request.params.id);
    if (!existing) return reply.code(404).send({ error: 'Not found' });
    if (!canWrite(user, request.params.entity, 'delete', existing)) return reply.code(user ? 403 : 401).send({ error: user ? 'Forbidden' : 'Unauthorized' });
    const deleted = await store.delete(request.params.entity, request.params.id);
    return { data: redact(user, request.params.entity, deleted, await hostingMask(user, request.params.entity)) };
  });
}
