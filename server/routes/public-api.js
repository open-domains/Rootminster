import { authenticateRequest } from './auth.js';
import { config } from '../core/config.js';
import { pool } from '../core/database.js';
import { invokeInternal } from '../core/function-runner.js';
import { recordUserActivity } from '../lib/inactive-accounts.js';
import { randomToken, sha256 } from '../core/security.js';
import { store } from '../core/store.js';
import { ACME_CHALLENGE_LIFETIME_MS, ACME_TTL_SECONDS, acmeCredential, challengeBaseHostname, challengeName, validChallengeValue } from '../lib/acme-challenges.js';
import { currentHostingAddresses, hostingSafeRecords } from '../lib/hosting-dns.js';
import { isIP } from 'node:net';

const API_VERSION = '1.3.0';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIVE_REQUEST_STATUSES = ['pending', 'needs_info', 'user_responded'];
const USER_TOKEN_SCOPES = new Set(['account:read', 'requests:read', 'requests:write', 'dns:read', 'dns:write', 'dns:dynamic', 'dns:acme', 'analytics:read', 'analytics:write']);
const DNS_RECORD_TYPES = new Set(['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA', 'PTR']);
const DEFAULT_TOKEN_SCOPES = ['account:read', 'requests:read', 'requests:write', 'dns:read', 'dns:write', 'analytics:read', 'analytics:write'];

const readLimit = { max: 120, timeWindow: '1 minute', keyGenerator: apiRateKey };
const publicLimit = { max: 60, timeWindow: '1 minute' };
const writeLimit = { max: 30, timeWindow: '1 minute', keyGenerator: apiRateKey };

export function bearerToken(authorization = '') {
  const match = String(authorization).match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

export function apiRateKey(request) {
  const token = bearerToken(request.headers?.authorization);
  return token ? `token:${sha256(token)}` : `ip:${request.ip}`;
}

export function parsePagination(query = {}) {
  const page = Math.min(Math.max(Number.parseInt(query.page, 10) || 1, 1), 10_000);
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 25, 1), 100);
  return { page, limit, skip: (page - 1) * limit };
}

function data(reply, value, status = 200, meta) {
  return reply.code(status).send(meta ? { data: value, meta } : { data: value });
}

function error(reply, status, code, message, details) {
  return reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });
}

function publicRecord(record) {
  return {
    id: record.id,
    name: record.name,
    type: record.record_type,
    content: record.content,
    ttl: record.ttl,
    proxied: Boolean(record.proxied),
    status: record.status,
  };
}

function publicRequest(record) {
  return {
    id: record.id,
    hostname: `${record.subdomain}.${record.root_domain}`,
    subdomain: record.subdomain,
    root_domain: record.root_domain,
    record: {
      type: record.record_type,
      value: record.record_value,
      ttl: record.ttl,
      proxied: Boolean(record.proxied),
    },
    reason: record.reason || '',
    preview_url: record.preview_link || null,
    status: record.status,
    rejection_reason: record.rejection_reason || null,
    reviewed_by: record.reviewed_by || null,
    reviewed_at: record.reviewed_at || null,
    created_at: record.created_date,
    updated_at: record.updated_date,
  };
}

export async function apiIdentity(request, raw = bearerToken(request.headers.authorization)) {
  if (!raw) return null;
  const tokens = await store.filter('ApiToken', { token_hash: sha256(raw) }, '-created_date', 10);
  const token = tokens.find((item) => item.revoked !== true && (!item.expires_at || new Date(item.expires_at) > new Date()));
  if (!token) return null;
  const user = token.user_id ? await store.get('User', token.user_id) : (await store.filter('User', { email: token.user_email }, '-created_date', 1))[0];
  if (!user || user.status !== 'active') return null;
  recordUserActivity(pool, user.id).catch(() => {});
  if (!token.last_used || Date.now() - new Date(token.last_used).getTime() > 300_000) {
    store.update('ApiToken', token.id, { last_used: new Date().toISOString() }).catch(() => {});
  }
  return { user, token };
}

export function tokenHasScope(identity, scope) {
  if (!scope) return true;
  const scopes = Array.isArray(identity.token.scopes) ? identity.token.scopes : [];
  if (scopes.includes(scope)) return true;
  if (scopes.length) return false;
  // Legacy tokens retain normal user API access, but never inherit staff/admin powers.
  return scope !== 'dns:dynamic' && scope !== 'dns:acme' && !scope.startsWith('staff:');
}

// ACME challenges may be published by a narrow `dns:acme` token (hostname restriction only)
// or by a general `dns:write` token that is allowed to manage TXT at that hostname.
export function tokenAllowsAcme(identity, baseHostname) {
  if (tokenHasScope(identity, 'dns:acme')) return tokenAllowsHostname(identity.token, baseHostname);
  return tokenHasScope(identity, 'dns:write') && tokenAllowsRecord(identity.token, { name: baseHostname, record_type: 'TXT' });
}

function normalHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/\.+$/, '');
}

export function analyticsHostname(value) {
  const hostname = normalHostname(value);
  if (!hostname || hostname.length > 253 || !/^[a-z0-9_-]+(?:\.[a-z0-9_-]+)+$/.test(hostname)) return null;
  return hostname;
}

export function tokenAllowsHostname(token, hostname) {
  const hostnames = Array.isArray(token.allowed_hostnames) ? token.allowed_hostnames.map(normalHostname).filter(Boolean) : [];
  return !hostnames.length || hostnames.includes(normalHostname(hostname));
}

function analyticsError(reply, cause, code) {
  const status = cause.status || 500;
  return error(reply, status, code, cause.message, cause.data);
}

export function tokenAllowsRecord(token, record) {
  const hostnames = Array.isArray(token.allowed_hostnames) ? token.allowed_hostnames.map(normalHostname).filter(Boolean) : [];
  const types = Array.isArray(token.allowed_record_types) ? token.allowed_record_types.map((type) => String(type).toUpperCase()) : [];
  return (!hostnames.length || hostnames.includes(normalHostname(record.name)))
    && (!types.length || types.includes(String(record.record_type || '').toUpperCase()));
}

export function tokenAllowsRequest(token, body = {}) {
  const name = `${String(body.subdomain || '').trim().toLowerCase()}.${normalHostname(body.root_domain)}`;
  const records = Array.isArray(body.records) && body.records.length ? body.records : [body];
  return records.every(record => tokenAllowsRecord(token, { name, record_type: record?.record_type }));
}

export function publicIp(value) {
  let address = String(value || '').trim();
  if (address.startsWith('::ffff:') && isIP(address.slice(7)) === 4) address = address.slice(7);
  const family = isIP(address);
  if (!family) return null;
  if (family === 4) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 192 && b === 0 && parts[2] === 0) || (a === 192 && b === 2) || (a === 198 && (b === 18 || b === 19))
      || (a === 198 && b === 51 && parts[2] === 100)
      || (a === 203 && b === 0 && parts[2] === 113)) return null;
  } else {
    const lower = address.toLowerCase();
    if (lower === '::' || lower === '::1' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb') || lower.startsWith('ff') || lower.startsWith('2001:db8')) return null;
  }
  return { address, family };
}

async function requireApiIdentity(request, reply, roles, scope, raw) {
  const identity = await apiIdentity(request, raw);
  if (!identity) {
    error(reply, 401, 'invalid_token', 'Provide a valid API token using Authorization: Bearer <token>');
    return null;
  }
  if (roles && !roles.includes(identity.user.role)) {
    error(reply, 403, 'forbidden', 'This API token does not have permission to perform that action');
    return null;
  }
  if (!tokenHasScope(identity, scope)) {
    error(reply, 403, 'insufficient_scope', `This API token requires the ${scope} scope`);
    return null;
  }
  return identity;
}

async function paginated(entity, filter, query, sort = '-created_date') {
  const pagination = parsePagination(query);
  const rows = await store.filter(entity, filter, sort, pagination.limit + 1, pagination.skip);
  return {
    rows: rows.slice(0, pagination.limit),
    meta: { page: pagination.page, limit: pagination.limit, has_more: rows.length > pagination.limit },
  };
}

async function createBrowserToken(request, reply) {
  const user = await authenticateRequest(request);
  if (!user) return error(reply, 401, 'unauthorized', 'Sign in to manage API tokens');
  const name = String(request.body?.name || '').trim();
  if (!name || name.length > 80) return error(reply, 400, 'invalid_name', 'Token name must be between 1 and 80 characters');
  const allTokens = await store.filter('ApiToken', { user_id: user.id }, '-created_date', 100);
  const active = allTokens.filter((token) => token.revoked !== true);
  if (active.length >= 10) return error(reply, 409, 'token_limit_reached', 'Revoke an existing token before creating another');
  const scopes = request.body?.scopes === undefined ? DEFAULT_TOKEN_SCOPES : [...new Set((Array.isArray(request.body.scopes) ? request.body.scopes : []).map(String))];
  if (!scopes.length || scopes.some((scope) => !USER_TOKEN_SCOPES.has(scope))) return error(reply, 400, 'invalid_scopes', 'Select at least one supported token permission');
  const allowedHostnames = [...new Set((Array.isArray(request.body?.allowed_hostnames) ? request.body.allowed_hostnames : []).map(normalHostname).filter(Boolean))];
  if (allowedHostnames.length > 50 || allowedHostnames.some((hostname) => hostname.length > 253 || !/^[a-z0-9_*-]+(?:\.[a-z0-9_-]+)+$/.test(hostname) || hostname.includes('*'))) {
    return error(reply, 400, 'invalid_hostnames', 'Hostname restrictions must contain up to 50 exact DNS hostnames');
  }
  const allowedRecordTypes = [...new Set((Array.isArray(request.body?.allowed_record_types) ? request.body.allowed_record_types : []).map((type) => String(type).toUpperCase()))];
  if (allowedRecordTypes.some((type) => !DNS_RECORD_TYPES.has(type))) return error(reply, 400, 'invalid_record_types', 'One or more DNS record types are invalid');
  if (scopes.includes('dns:dynamic') && !allowedHostnames.length) return error(reply, 400, 'dynamic_scope_requires_hostname', 'Dynamic DNS tokens must be restricted to at least one hostname');
  if (scopes.includes('dns:dynamic') && (!allowedRecordTypes.length || allowedRecordTypes.some((type) => !['A', 'AAAA'].includes(type)))) {
    return error(reply, 400, 'dynamic_scope_requires_address_records', 'Dynamic DNS tokens must be restricted to A, AAAA, or both');
  }
  if (scopes.includes('dns:acme') && !allowedHostnames.length) return error(reply, 400, 'acme_scope_requires_hostname', 'ACME tokens must be restricted to at least one hostname');
  if (allowedHostnames.length) {
    const [byId, byEmail] = await Promise.all([
      store.filter('DnsRecord', { owner_id: user.id }, 'name', 10_000),
      store.filter('DnsRecord', { owner_email: user.email }, 'name', 10_000),
    ]);
    const owned = new Set([...byId, ...byEmail].map((record) => normalHostname(record.name)));
    const unowned = allowedHostnames.filter((hostname) => !owned.has(hostname));
    if (unowned.length) return error(reply, 403, 'hostname_not_owned', `You do not own: ${unowned.join(', ')}`);
  }
  const expiresInDays = Math.min(Math.max(Number.parseInt(request.body?.expires_in_days, 10) || 90, 1), 365);
  const raw = `od_${randomToken(32)}`;
  const created = await store.create('ApiToken', {
    user_id: user.id, user_email: user.email, name,
    token_hash: sha256(raw), token_prefix: raw.slice(0, 10), revoked: false,
    scopes, allowed_hostnames: allowedHostnames, allowed_record_types: allowedRecordTypes,
    expires_at: new Date(Date.now() + expiresInDays * 24 * 60 * 60 * 1000).toISOString(),
  }, user);
  return data(reply, {
    id: created.id, name: created.name, token: raw, token_prefix: created.token_prefix,
    scopes, allowed_hostnames: allowedHostnames, allowed_record_types: allowedRecordTypes,
    expires_at: created.expires_at, created_at: created.created_date,
  }, 201);
}

function openApiDocument() {
  return {
    openapi: '3.1.0',
    info: { title: 'Rootminster User API', version: API_VERSION, description: 'Versioned API for Open Domains availability, requests, DNS records, analytics, and account data.' },
    servers: [{ url: `${config.appUrl}/api/v1` }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', description: 'API token created in Settings → API Tokens' } },
      schemas: { Error: { type: 'object', properties: { error: { type: 'object', properties: { code: { type: 'string' }, message: { type: 'string' } } } } } },
    },
    paths: {
      '/domains': { get: { summary: 'List requestable domains', tags: ['Public'], responses: { 200: { description: 'Domain list' }, 429: { description: 'Rate limit exceeded' } } } },
      '/availability': { get: { summary: 'Check subdomain availability', tags: ['Public'], parameters: [{ name: 'name', in: 'query', required: true, schema: { type: 'string' } }, { name: 'domain', in: 'query', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'Availability result' } } } },
      '/availability/search': { get: { summary: 'Check one name across every root domain that accepts requests', tags: ['Public'], parameters: [{ name: 'name', in: 'query', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'One availability result per root domain' }, 400: { description: 'Invalid name' } } } },
      '/me': { get: { summary: 'Get the token owner', tags: ['Account'], security: [{ bearerAuth: [] }], responses: { 200: { description: 'Account summary' }, 401: { description: 'Invalid token' } } } },
      '/requests': {
        get: { summary: 'List requests', tags: ['Requests'], security: [{ bearerAuth: [] }], responses: { 200: { description: 'Paginated request list' } } },
        post: { summary: 'Create a request', tags: ['Requests'], security: [{ bearerAuth: [] }], responses: { 201: { description: 'Request created' }, 422: { description: 'Validation failed' } } },
      },
      '/requests/{id}': { get: { summary: 'Get one request', tags: ['Requests'], security: [{ bearerAuth: [] }], parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { 200: { description: 'Request' }, 404: { description: 'Not found' } } } },
      '/dns/records': { get: { summary: 'List public DNS records for a managed domain', tags: ['DNS'], parameters: [{ name: 'domain', in: 'query', required: true, schema: { type: 'string' } }], responses: { 200: { description: 'DNS records' } } } },
      '/dns/records/{id}': {
        patch: { summary: 'Update an owned DNS record', tags: ['DNS'], security: [{ bearerAuth: [] }], responses: { 200: { description: 'Record updated' } } },
        delete: { summary: 'Delete an owned DNS record', tags: ['DNS'], security: [{ bearerAuth: [] }], responses: { 200: { description: 'Record deleted' } } },
      },
      '/dynamic-dns': { post: { summary: 'Update authorised A and AAAA records with a public IP address', tags: ['Dynamic DNS'], security: [{ bearerAuth: [] }], responses: { 200: { description: 'Dynamic DNS update result' }, 403: { description: 'Token scope or hostname restriction failed' } } } },
      '/analytics': {
        post: {
          summary: 'Create analytics for an owned subdomain', tags: ['Analytics'], security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['subdomain'], properties: { subdomain: { type: 'string', format: 'hostname' } } } } } },
          responses: { 201: { description: 'Analytics enabled and tracking code created' }, 401: { description: 'Invalid token' }, 403: { description: 'Token scope or subdomain ownership check failed' }, 409: { description: 'Analytics could not be enabled' } },
        },
      },
      '/analytics/{subdomain}/tracking-code': {
        get: {
          summary: 'Get the tracking code for an owned subdomain', tags: ['Analytics'], security: [{ bearerAuth: [] }],
          parameters: [{ name: 'subdomain', in: 'path', required: true, schema: { type: 'string', format: 'hostname' } }],
          responses: { 200: { description: 'Analytics tracker URL and HTML tracking snippet' }, 401: { description: 'Invalid token' }, 403: { description: 'Token scope or subdomain ownership check failed' }, 409: { description: 'Analytics is not enabled' } },
        },
      },
      '/analytics/{subdomain}/stats': {
        get: {
          summary: 'Get analytics statistics for an owned subdomain', tags: ['Analytics'], security: [{ bearerAuth: [] }],
          parameters: [
            { name: 'subdomain', in: 'path', required: true, schema: { type: 'string', format: 'hostname' } },
            { name: 'days', in: 'query', required: false, schema: { type: 'integer', minimum: 1, maximum: 365, default: 30 } },
            { name: 'timezone', in: 'query', required: false, schema: { type: 'string', default: 'UTC' } },
          ],
          responses: { 200: { description: 'Summary, traffic history, active visitors, pages, referrers, countries, and devices' }, 400: { description: 'Invalid date range or timezone' }, 401: { description: 'Invalid token' }, 403: { description: 'Token scope or subdomain ownership check failed' }, 409: { description: 'Analytics is not enabled' } },
        },
      },
      '/acme/present': {
        post: {
          summary: 'Publish an ACME DNS-01 challenge TXT record', tags: ['ACME'], security: [{ bearerAuth: [] }],
          description: 'Compatible with the lego httpreq provider. The token may also be sent as the HTTP Basic password. Records expire after 24 hours.',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['fqdn', 'value'], properties: { fqdn: { type: 'string', example: '_acme-challenge.home.example.com.' }, value: { type: 'string' } } } } } },
          responses: { 200: { description: 'Challenge record published' }, 400: { description: 'Invalid challenge name or value' }, 403: { description: 'Token scope or hostname restriction failed' } },
        },
      },
      '/acme/cleanup': {
        post: {
          summary: 'Remove an ACME DNS-01 challenge TXT record', tags: ['ACME'], security: [{ bearerAuth: [] }],
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['fqdn', 'value'], properties: { fqdn: { type: 'string' }, value: { type: 'string' } } } } } },
          responses: { 200: { description: 'Challenge record removed, or it was already gone' }, 403: { description: 'Token scope or hostname restriction failed' } },
        },
      },
      '/device/code': { post: { summary: 'Start device authorization', tags: ['Device authorization'], responses: { 200: { description: 'Device and user codes' } } } },
      '/device/token': { post: { summary: 'Poll device authorization', tags: ['Device authorization'], responses: { 200: { description: 'Authorization state or API token' } } } },
    },
  };
}

export async function registerPublicApiRoutes(app) {
  app.addHook('onSend', async (request, reply, payload) => {
    if (!request.url.startsWith('/api/v1')) return payload;
    reply.header('Access-Control-Allow-Origin', '*');
    reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    reply.header('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    reply.header('X-API-Version', API_VERSION);
    return payload;
  });

  app.options('/api/v1/*', { config: { rateLimit: false } }, async (_request, reply) => reply.code(204).send());

  app.get('/api/v1', { config: { rateLimit: publicLimit } }, async (_request, reply) => data(reply, {
    name: 'Rootminster User API', version: API_VERSION, documentation: `${config.appUrl}/api-docs`, openapi: `${config.appUrl}/api/v1/openapi.json`,
  }));
  app.get('/api/v1/openapi.json', { config: { rateLimit: publicLimit } }, async (_request, reply) => reply.send(openApiDocument()));

  app.get('/api/v1/domains', { config: { rateLimit: publicLimit } }, async (_request, reply) => {
    const domains = await store.list('Domain', 'name', 1000);
    return data(reply, domains.map((domain) => ({
      name: domain.name, requests_enabled: Boolean(domain.allow_new_requests), status: domain.status,
    })));
  });

  app.get('/api/v1/availability', { config: { rateLimit: publicLimit } }, async (request, reply) => {
    try {
      const result = await invokeInternal('checkAvailability', { subdomain: request.query?.name, root_domain: request.query?.domain }, { id: null, email: null, role: 'user' });
      return data(reply, result);
    } catch (cause) {
      return error(reply, cause.status || 400, 'availability_check_failed', cause.message);
    }
  });

  // One name checked across every root domain that takes requests, for the
  // public Subdomain Checker tool (no sign-in).
  app.get('/api/v1/availability/search', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (request, reply) => {
    const name = String(request.query?.name || '').trim().toLowerCase();
    if (!name) return error(reply, 400, 'missing_name', 'The name query parameter is required');
    if (name.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(name)) {
      return error(reply, 400, 'invalid_name', 'Use 1 to 63 lowercase letters, numbers and hyphens, not starting or ending with a hyphen.');
    }
    const domains = (await store.list('Domain', 'name', 1000)).filter((domain) => domain.allow_new_requests && domain.status !== 'inactive');
    const results = await Promise.all(domains.map(async (domain) => {
      try {
        const result = await invokeInternal('checkAvailability', { subdomain: name, root_domain: domain.name }, { id: null, email: null, role: 'user' });
        return { domain: domain.name, status: result.status, message: result.message };
      } catch (cause) {
        return { domain: domain.name, status: 'error', message: cause.message || 'Could not check this domain' };
      }
    }));
    return data(reply, { name, results });
  });

  app.get('/api/v1/rdap/:domain', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    try {
      const result = await invokeInternal('rdapLookup', { domain: request.params.domain }, null);
      return data(reply, result);
    } catch (cause) {
      return error(reply, cause.status || 400, 'rdap_lookup_failed', cause.message);
    }
  });

  app.get('/api/v1/dns/records', { config: { rateLimit: publicLimit } }, async (request, reply) => {
    const domain = String(request.query?.domain || '').trim().toLowerCase();
    if (!domain) return error(reply, 400, 'missing_domain', 'The domain query parameter is required');
    const records = await store.filter('DnsRecord', { zone_name: domain }, 'name', 10_000);
    // Hosted names show "Managed by Hosting"; the hosting server's address and the * records stay private.
    return data(reply, hostingSafeRecords(records, await currentHostingAddresses()).map(publicRecord));
  });

  app.get('/api/v1/me', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'account:read');
    if (!identity) return;
    const [records, requests, tokens] = await Promise.all([
      store.filter('DnsRecord', { owner_id: identity.user.id }, '-created_date', 10_000),
      store.filter('SubdomainRequest', { requester_id: identity.user.id }, '-created_date', 10_000),
      store.filter('ApiToken', { user_id: identity.user.id }, '-created_date', 100),
    ]);
    return data(reply, {
      id: identity.user.id, email: identity.user.email, name: identity.user.full_name,
      role: identity.user.role, ns_unlocked: Boolean(identity.user.ns_unlocked), created_at: identity.user.created_date,
      stats: { records: records.length, requests: requests.length, pending_requests: requests.filter((item) => ACTIVE_REQUEST_STATUSES.includes(item.status)).length, api_tokens: tokens.filter((token) => token.revoked !== true).length },
    });
  });

  app.get('/api/v1/requests', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'requests:read');
    if (!identity) return;
    const filter = { requester_id: identity.user.id };
    if (request.query?.status) filter.status = String(request.query.status);
    if (request.query?.scope === 'all' && ['staff', 'admin'].includes(identity.user.role)) {
      if (!tokenHasScope(identity, 'staff:requests:read')) return error(reply, 403, 'insufficient_scope', 'This API token cannot list staff review data');
      delete filter.requester_id;
    }
    const result = await paginated('SubdomainRequest', filter, request.query);
    return data(reply, result.rows.map(publicRequest), 200, result.meta);
  });

  app.get('/api/v1/requests/:id', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'requests:read');
    if (!identity) return;
    if (!UUID_PATTERN.test(request.params.id)) return error(reply, 400, 'invalid_id', 'Request ID must be a UUID');
    const record = await store.get('SubdomainRequest', request.params.id);
    const elevated = ['staff', 'admin'].includes(identity.user.role);
    if (!record || (!elevated && record.requester_id !== identity.user.id && record.requester_email !== identity.user.email)) {
      return error(reply, 404, 'request_not_found', 'Request not found');
    }
    return data(reply, publicRequest(record));
  });

  app.post('/api/v1/requests', { config: { rateLimit: writeLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'requests:write');
    if (!identity) return;
    if (!tokenAllowsRequest(identity.token, request.body || {})) return error(reply, 403, 'token_restricted', 'This token is not permitted to request that hostname or record type');
    try {
      const result = await invokeInternal('submitRequest', request.body || {}, { ...identity.user, trusted_source: 'api' });
      return data(reply, (result.requests || []).map(publicRequest), 201);
    } catch (cause) {
      return error(reply, cause.status || 422, 'request_rejected', cause.message, cause.data);
    }
  });

  app.patch('/api/v1/dns/records/:id', { config: { rateLimit: writeLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'dns:write');
    if (!identity) return;
    if (!UUID_PATTERN.test(request.params.id)) return error(reply, 400, 'invalid_id', 'Record ID must be a UUID');
    const existing = await store.get('DnsRecord', request.params.id);
    if (!existing || (existing.owner_id !== identity.user.id && existing.owner_email !== identity.user.email)) return error(reply, 404, 'record_not_found', 'DNS record not found');
    if (!tokenAllowsRecord(identity.token, existing)) return error(reply, 403, 'token_restricted', 'This token is not permitted to modify that hostname or record type');
    if (!['content', 'ttl', 'proxied'].some((field) => request.body?.[field] !== undefined)) {
      return error(reply, 400, 'missing_changes', 'Provide at least one of content, ttl, or proxied');
    }
    try {
      const result = await invokeInternal('manageDnsRecord', {
        action: 'update', record_id: request.params.id,
        content: request.body?.content, ttl: request.body?.ttl, proxied: request.body?.proxied,
      }, { ...identity.user, trusted_source: 'api' });
      return data(reply, result.record || result);
    } catch (cause) {
      return error(reply, cause.status || 422, 'record_update_failed', cause.message, cause.data);
    }
  });

  app.delete('/api/v1/dns/records/:id', { config: { rateLimit: writeLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'dns:write');
    if (!identity) return;
    if (!UUID_PATTERN.test(request.params.id)) return error(reply, 400, 'invalid_id', 'Record ID must be a UUID');
    const existing = await store.get('DnsRecord', request.params.id);
    if (!existing || (existing.owner_id !== identity.user.id && existing.owner_email !== identity.user.email)) return error(reply, 404, 'record_not_found', 'DNS record not found');
    if (!tokenAllowsRecord(identity.token, existing)) return error(reply, 403, 'token_restricted', 'This token is not permitted to delete that hostname or record type');
    try {
      const result = await invokeInternal('manageDnsRecord', { action: 'delete', record_id: request.params.id }, { ...identity.user, trusted_source: 'api' });
      return data(reply, result);
    } catch (cause) {
      return error(reply, cause.status || 422, 'record_delete_failed', cause.message, cause.data);
    }
  });

  app.post('/api/v1/dynamic-dns', { config: { rateLimit: { max: 60, timeWindow: '1 minute', keyGenerator: apiRateKey } } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'dns:dynamic');
    if (!identity) return;
    const hostname = normalHostname(request.body?.hostname);
    if (!hostname) return error(reply, 400, 'missing_hostname', 'Provide the hostname to update');
    const allowedHostnames = Array.isArray(identity.token.allowed_hostnames) ? identity.token.allowed_hostnames.map(normalHostname) : [];
    if (!allowedHostnames.includes(hostname)) return error(reply, 403, 'token_restricted', 'This token is not permitted to update that hostname');

    const supplied = [request.body?.ip, request.body?.ipv4, request.body?.ipv6].filter(Boolean).map(publicIp);
    if (supplied.some((address) => !address)) return error(reply, 400, 'invalid_ip', 'Dynamic DNS only accepts public IPv4 or IPv6 addresses');
    let addresses = supplied.filter(Boolean);
    if (!addresses.length || request.body?.use_request_ip === true) {
      const detected = publicIp(request.ip);
      if (!detected) return error(reply, 400, 'public_ip_unavailable', 'Could not determine a public address for this request; provide ip, ipv4, or ipv6');
      addresses = [detected];
    }
    addresses = [...new Map(addresses.map((item) => [`${item.family}:${item.address}`, item])).values()];

    const [byId, byEmail] = await Promise.all([
      store.filter('DnsRecord', { owner_id: identity.user.id, name: hostname }, 'record_type', 100),
      store.filter('DnsRecord', { owner_email: identity.user.email, name: hostname }, 'record_type', 100),
    ]);
    const records = [...new Map([...byId, ...byEmail].map((record) => [record.id, record])).values()]
      .filter((record) => ['A', 'AAAA'].includes(record.record_type) && tokenAllowsRecord(identity.token, record));
    if (!records.length) return error(reply, 404, 'address_record_not_found', 'No authorised A or AAAA record exists for this hostname');

    const updated = [];
    const unchanged = [];
    for (const address of addresses) {
      const type = address.family === 4 ? 'A' : 'AAAA';
      const matches = records.filter((record) => record.record_type === type);
      if (!matches.length) return error(reply, 404, 'address_record_not_found', `No authorised ${type} record exists for this hostname`);
      for (const record of matches) {
        if (record.content === address.address) {
          unchanged.push({ id: record.id, hostname, type, address: address.address });
          continue;
        }
        try {
          const result = await invokeInternal('manageDnsRecord', { action: 'update', record_id: record.id, content: address.address }, { ...identity.user, trusted_source: 'dynamic-dns' });
          updated.push({ id: record.id, hostname, type, previous_address: record.content, address: result.record?.content || address.address });
        } catch (cause) {
          return error(reply, cause.status || 422, 'dynamic_dns_update_failed', cause.message, cause.data);
        }
      }
    }
    await store.update('ApiToken', identity.token.id, { last_used: new Date().toISOString(), last_used_ip: request.ip }).catch(() => {});
    return data(reply, { hostname, updated, unchanged, checked_at: new Date().toISOString() });
  });

  const acmeLimit = { max: 30, timeWindow: '1 minute', keyGenerator: (request) => {
    const raw = acmeCredential(request.headers?.authorization);
    return raw ? `token:${sha256(raw)}` : `ip:${request.ip}`;
  } };

  async function acmeContext(request, reply) {
    const raw = acmeCredential(request.headers.authorization);
    const identity = await requireApiIdentity(request, reply, null, null, raw);
    if (!identity) return null;
    const base = challengeBaseHostname(request.body?.fqdn);
    if (!base) {
      error(reply, 400, 'invalid_fqdn', 'fqdn must be _acme-challenge.<hostname>');
      return null;
    }
    if (!validChallengeValue(request.body?.value)) {
      error(reply, 400, 'invalid_value', 'value must be the base64url challenge digest');
      return null;
    }
    if (!tokenAllowsAcme(identity, base)) {
      error(reply, 403, 'token_restricted', 'This token is not permitted to publish ACME challenges for that hostname');
      return null;
    }
    return { identity, base, name: challengeName(base), value: request.body.value };
  }

  async function ownedChallenges(identity, name) {
    const [byId, byEmail] = await Promise.all([
      store.filter('DnsRecord', { owner_id: identity.user.id, name, record_type: 'TXT' }, 'created_date', 100),
      store.filter('DnsRecord', { owner_email: identity.user.email, name, record_type: 'TXT' }, 'created_date', 100),
    ]);
    return [...new Map([...byId, ...byEmail].map((record) => [record.id, record])).values()];
  }

  app.post('/api/v1/acme/present', { config: { rateLimit: acmeLimit } }, async (request, reply) => {
    const context = await acmeContext(request, reply);
    if (!context) return;
    const { identity, name, value } = context;
    const expiresAt = new Date(Date.now() + ACME_CHALLENGE_LIFETIME_MS).toISOString();
    const existing = (await ownedChallenges(identity, name)).find((record) => record.content === value);
    if (existing) {
      if (existing.acme_challenge) await store.update('DnsRecord', existing.id, { acme_expires_at: expiresAt });
      return data(reply, { fqdn: `${name}.`, value, record_id: existing.id, expires_at: existing.acme_challenge ? expiresAt : null });
    }
    try {
      const result = await invokeInternal('manageDnsRecord', {
        action: 'create', name, record_type: 'TXT', content: value, ttl: ACME_TTL_SECONDS,
      }, { ...identity.user, trusted_source: 'acme' });
      const record = result.record;
      await store.update('DnsRecord', record.id, { acme_challenge: true, acme_expires_at: expiresAt });
      return data(reply, { fqdn: `${name}.`, value, record_id: record.id, expires_at: expiresAt });
    } catch (cause) {
      return error(reply, cause.status || 422, 'acme_present_failed', cause.message, cause.data);
    }
  });

  app.post('/api/v1/acme/cleanup', { config: { rateLimit: acmeLimit } }, async (request, reply) => {
    const context = await acmeContext(request, reply);
    if (!context) return;
    const { identity, name, value } = context;
    // Only remove records this endpoint created, never a TXT record the owner added by hand.
    const matches = (await ownedChallenges(identity, name)).filter((record) => record.acme_challenge === true && record.content === value);
    try {
      for (const record of matches) {
        await invokeInternal('manageDnsRecord', { action: 'delete', record_id: record.id }, { ...identity.user, trusted_source: 'acme' });
      }
      return data(reply, { fqdn: `${name}.`, value, removed: matches.length });
    } catch (cause) {
      return error(reply, cause.status || 422, 'acme_cleanup_failed', cause.message, cause.data);
    }
  });

  app.post('/api/v1/analytics', { config: { rateLimit: writeLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'analytics:write');
    if (!identity) return;
    const subdomain = analyticsHostname(request.body?.subdomain);
    if (!subdomain) return error(reply, 400, 'invalid_subdomain', 'Provide a valid fully qualified subdomain');
    if (!tokenAllowsHostname(identity.token, subdomain)) return error(reply, 403, 'token_restricted', 'This token is not permitted to access that hostname');
    try {
      const result = await invokeInternal('analyticsManager', { action: 'enable', subdomain }, identity.user);
      return data(reply, {
        subdomain,
        enabled: Boolean(result.enabled),
        website_id: result.website_id,
        tracking_code: result.tracking_snippet,
        enabled_at: result.enabled_at || null,
      }, 201);
    } catch (cause) {
      return analyticsError(reply, cause, 'analytics_create_failed');
    }
  });

  app.get('/api/v1/analytics/:subdomain/tracking-code', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'analytics:read');
    if (!identity) return;
    const subdomain = analyticsHostname(request.params.subdomain);
    if (!subdomain) return error(reply, 400, 'invalid_subdomain', 'Provide a valid fully qualified subdomain');
    if (!tokenAllowsHostname(identity.token, subdomain)) return error(reply, 403, 'token_restricted', 'This token is not permitted to access that hostname');
    try {
      const result = await invokeInternal('analyticsManager', { action: 'status', subdomain }, identity.user);
      if (!result.enabled || !result.tracking_snippet) return error(reply, 409, 'analytics_not_enabled', 'Analytics is not enabled for this subdomain');
      return data(reply, {
        subdomain: result.subdomain,
        website_id: result.website_id,
        tracker_url: result.tracker_url,
        tracking_code: result.tracking_snippet,
        enabled_at: result.enabled_at,
      });
    } catch (cause) {
      return analyticsError(reply, cause, 'analytics_tracking_code_failed');
    }
  });

  app.get('/api/v1/analytics/:subdomain/stats', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, null, 'analytics:read');
    if (!identity) return;
    const subdomain = analyticsHostname(request.params.subdomain);
    if (!subdomain) return error(reply, 400, 'invalid_subdomain', 'Provide a valid fully qualified subdomain');
    if (!tokenAllowsHostname(identity.token, subdomain)) return error(reply, 403, 'token_restricted', 'This token is not permitted to access that hostname');
    const days = request.query?.days === undefined ? 30 : Number(request.query.days);
    if (!Number.isInteger(days) || days < 1 || days > 365) return error(reply, 400, 'invalid_days', 'Days must be an integer from 1 to 365');
    const timezone = String(request.query?.timezone || 'UTC');
    try {
      Intl.DateTimeFormat('en', { timeZone: timezone });
    } catch {
      return error(reply, 400, 'invalid_timezone', 'Timezone must be a valid IANA timezone name');
    }
    try {
      const result = await invokeInternal('analyticsManager', { action: 'stats', subdomain, days, timezone }, identity.user);
      return data(reply, result);
    } catch (cause) {
      return analyticsError(reply, cause, 'analytics_stats_failed');
    }
  });

  app.get('/api/v1/staff/whois', { config: { rateLimit: readLimit } }, async (request, reply) => {
    const identity = await requireApiIdentity(request, reply, ['staff', 'admin'], 'staff:read');
    if (!identity) return;
    const name = String(request.query?.name || '').trim().toLowerCase();
    const domain = String(request.query?.domain || '').trim().toLowerCase();
    if (!name || !domain) return error(reply, 400, 'missing_name', 'Both name and domain are required');
    const records = await store.filter('DnsRecord', { name: `${name}.${domain}` }, 'created_date', 100);
    if (!records.length) return error(reply, 404, 'subdomain_not_found', 'Subdomain not found');
    const requests = await store.filter('SubdomainRequest', { subdomain: name, root_domain: domain }, '-created_date', 100);
    return data(reply, { hostname: `${name}.${domain}`, owner_id: records[0].owner_id, owner_email: records[0].owner_email, records: records.map(publicRecord), requests: requests.map(publicRequest) });
  });

  app.post('/api/v1/device/code', { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, async (request, reply) => {
    try {
      return data(reply, await invokeInternal('deviceAuth', { action: 'request_code', token_name: request.body?.token_name }, null));
    } catch (cause) {
      return error(reply, cause.status || 400, 'device_authorization_failed', cause.message);
    }
  });

  app.post('/api/v1/device/token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (request, reply) => {
    try {
      return data(reply, await invokeInternal('deviceAuth', { action: 'poll', device_code: request.body?.device_code }, null));
    } catch (cause) {
      return error(reply, cause.status || 400, 'device_token_failed', cause.message);
    }
  });

  app.get('/api/auth/tokens', async (request, reply) => {
    const user = await authenticateRequest(request);
    if (!user) return error(reply, 401, 'unauthorized', 'Sign in to manage API tokens');
    const tokens = await store.filter('ApiToken', { user_id: user.id }, '-created_date', 100);
    return data(reply, tokens.filter((token) => token.revoked !== true).map((token) => ({ id: token.id, name: token.name, token_prefix: token.token_prefix, scopes: token.scopes || [], allowed_hostnames: token.allowed_hostnames || [], allowed_record_types: token.allowed_record_types || [], expires_at: token.expires_at || null, last_used: token.last_used || null, created_at: token.created_date })));
  });
  app.post('/api/auth/tokens', { config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, createBrowserToken);
  app.delete('/api/auth/tokens/:id', async (request, reply) => {
    const user = await authenticateRequest(request);
    if (!user) return error(reply, 401, 'unauthorized', 'Sign in to manage API tokens');
    if (!UUID_PATTERN.test(request.params.id)) return error(reply, 400, 'invalid_id', 'Token ID must be a UUID');
    const token = await store.get('ApiToken', request.params.id);
    if (!token || token.user_id !== user.id) return error(reply, 404, 'token_not_found', 'API token not found');
    await store.update('ApiToken', token.id, { revoked: true, revoked_by: user.email, revoked_at: new Date().toISOString() });
    return data(reply, { revoked: true });
  });
}
