import { OPEN_REQUEST_STATUSES } from '../../shared/subdomain-requests.js';
import { requestBundle, bundleComments } from '../lib/request-bundles.js';
import crypto from 'node:crypto';
import { authenticateRequest } from './auth.js';
import { config } from '../core/config.js';
import { pool } from '../core/database.js';
import { invokeInternal } from '../core/function-runner.js';
import { recordUserActivity } from '../lib/inactive-accounts.js';
import { getModuleConfig } from '../core/module-settings.js';
import { jwksFromPrivateKey, oidcDiscoveryMetadata, oidcUserInfoFromUser, scopeIncludesOpenId, signOidcIdToken } from '../lib/oidc.js';
import { randomToken, sha256 } from '../core/security.js';
import { serializeUser, store } from '../core/store.js';
import { escapeHtml } from '../lib/html.js';
import { currentHostingAddresses, hostingSafeRecords } from '../lib/hosting-dns.js';
import {
  AI_REVIEW_DEFAULT_EXPORT, AI_REVIEW_INSTRUCTIONS, AI_REVIEW_MAX_DECISIONS, AI_REVIEW_MAX_EXPORT,
  aiReviewNotes, applyReviewDecisions, compactReviewItem, isUnreviewed, parseReviewDecisions,
} from '../lib/ai-review.js';

const MCP_RESOURCE = `${config.appUrl}/mcp`;
const STAFF_ROLES = new Set(['staff', 'admin']);
const PROTOCOL_VERSIONS = new Set(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);

async function requireMcpModule(_request, reply) {
  if (!(await getModuleConfig('mcp')).enabled) return reply.code(404).send({ error: 'Not found' });
}

function oauthError(reply, status, error, description) {
  return reply.code(status).send({ error, error_description: description });
}

function redirectWithParams(uri, values) {
  const target = new URL(uri);
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') target.searchParams.set(key, value);
  }
  return target.toString();
}

function validRedirectUri(value) {
  try {
    const url = new URL(value);
    if (url.hash || url.username || url.password) return false;
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname));
  } catch {
    return false;
  }
}

export function mcpBearerToken(value) {
  const match = /^Bearer\s+(\S+)$/i.exec(String(value || '').trim());
  return match?.[1] || null;
}

export function mcpConsentContentSecurityPolicy(redirectUri) {
  const redirectOrigin = new URL(redirectUri).origin;
  return [
    "default-src 'none'",
    "style-src 'unsafe-inline'",
    `form-action 'self' ${redirectOrigin}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join('; ');
}


async function getOauthClient(clientId) {
  const result = await pool.query('SELECT * FROM mcp_oauth_clients WHERE client_id = $1', [clientId]);
  return result.rows[0] || null;
}

async function authenticateOauthClient(request, body) {
  let clientId = String(body.client_id || '');
  let clientSecret = String(body.client_secret || '');
  let presentedMethod = clientSecret ? 'client_secret_post' : 'none';
  const authorization = String(request.headers.authorization || '');
  if (/^Basic\s+/i.test(authorization)) {
    try {
      const decoded = Buffer.from(authorization.replace(/^Basic\s+/i, ''), 'base64').toString('utf8');
      const separator = decoded.indexOf(':');
      if (separator < 0) return null;
      clientId = decodeURIComponent(decoded.slice(0, separator));
      clientSecret = decodeURIComponent(decoded.slice(separator + 1));
      presentedMethod = 'client_secret_basic';
    } catch {
      return null;
    }
  }
  if (!clientId) return null;
  const client = await getOauthClient(clientId);
  if (!client) return null;
  const method = client.token_endpoint_auth_method || 'none';
  if (method !== presentedMethod) return null;
  if (method === 'none') return client;
  if (!clientSecret || !client.client_secret_hash || sha256(clientSecret) !== client.client_secret_hash) return null;
  return client;
}

function validateAuthorizeRequest(query, client) {
  if (query.response_type !== 'code') return 'Only the authorization code flow is supported';
  if (!client) return 'Unknown OAuth client';
  if (!Array.isArray(client.redirect_uris) || !client.redirect_uris.includes(query.redirect_uri)) return 'Unregistered redirect URI';
  if (!query.code_challenge || query.code_challenge_method !== 'S256') return 'PKCE with S256 is required';
  if (query.resource && query.resource !== MCP_RESOURCE) return 'The requested resource is not this MCP server';
  return null;
}

async function issueTokens({ clientId, userId, resource, scope, mfaVerifiedAt = null, nonce = '' }) {
  const accessToken = `rmcp_at_${randomToken(32)}`;
  const refreshToken = `rmcp_rt_${randomToken(32)}`;
  await pool.query(
    `INSERT INTO mcp_oauth_tokens(
       client_id, user_id, access_token_hash, refresh_token_hash, resource, scope,
       access_expires_at, refresh_expires_at, mfa_verified_at
     ) VALUES ($1, $2, $3, $4, $5, $6, now() + interval '1 hour', now() + interval '30 days', $7)`,
    [clientId, userId, sha256(accessToken), sha256(refreshToken), resource || MCP_RESOURCE, scope || 'rootminster', mfaVerifiedAt],
  );
  const response = {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: 3600,
    refresh_token: refreshToken,
    scope: scope || 'rootminster',
    resource: resource || MCP_RESOURCE,
  };
  if (scopeIncludesOpenId(scope)) {
    const userResult = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    const user = serializeUser(userResult.rows[0]);
    response.id_token = signOidcIdToken({ issuer: config.appUrl, audience: clientId, nonce, user, privateKeyPem: config.oidcPrivateKey, keyId: config.oidcKeyId });
  }
  return response;
}

async function authenticateMcp(request) {
  const raw = mcpBearerToken(request.headers.authorization);
  if (!raw) return null;
  const result = await pool.query(
    `SELECT u.* FROM mcp_oauth_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.access_token_hash = $1 AND t.access_expires_at > now()
       AND t.revoked_at IS NULL AND u.status = 'active'
       AND (u.role = 'user' OR t.mfa_verified_at IS NOT NULL)`,
    [sha256(raw)],
  );
  if (result.rows[0]) recordUserActivity(pool, result.rows[0].id).catch(() => {});
  return serializeUser(result.rows[0]);
}

const requestSearchProperties = {
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 },
  offset: { type: 'integer', minimum: 0, default: 0 },
  hostname: { type: 'string', description: 'Exact full hostname, for example askfowzan.localplayer.dev' },
};
const userTools = [
  {
    name: 'get_my_account',
    title: 'Get my Rootminster account',
    description: 'Return the signed-in Rootminster account profile and current role.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'list_my_subdomains',
    title: 'List my subdomains',
    description: 'List DNS records owned by the signed-in Rootminster account.',
    inputSchema: { type: 'object', properties: { limit: { type: 'integer', minimum: 1, maximum: 100, default: 25 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'list_my_requests',
    title: 'List my requests',
    description: 'Search your requests by exact hostname, or follow next_offset to browse all requests. Records are bundled into one request.',
    inputSchema: { type: 'object', properties: requestSearchProperties, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
];

const staffTools = [
  {
    name: 'list_pending_reviews',
    title: 'List pending reviews',
    description: 'Search open requests including needs_info and user_responded. Filter by hostname to find older requests; follow next_offset until null. Each item includes all records and conversation messages.',
    inputSchema: { type: 'object', properties: requestSearchProperties, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'get_review_request',
    title: 'Get a review request',
    description: 'Return a complete request and conversation by request ID, or search all statuses by exact hostname. Multiple matches are returned as requests with pagination.',
    inputSchema: { type: 'object', anyOf: [{ required: ['request_id'] }, { required: ['hostname'] }], properties: { request_id: { type: 'string', format: 'uuid' }, ...requestSearchProperties }, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'approve_review',
    title: 'Approve a subdomain request',
    description: 'Approve a pending subdomain request and create all its compatible DNS records. This changes external DNS.',
    inputSchema: { type: 'object', required: ['request_id'], properties: { request_id: { type: 'string', format: 'uuid' }, admin_notes: { type: 'string', maxLength: 2000 } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'reject_review',
    title: 'Reject a subdomain request',
    description: 'Reject a pending subdomain request and notify its requester.',
    inputSchema: { type: 'object', required: ['request_id', 'rejection_reason'], properties: { request_id: { type: 'string', format: 'uuid' }, rejection_reason: { type: 'string', minLength: 1, maxLength: 2000 }, admin_notes: { type: 'string', maxLength: 2000 } }, additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
  {
    name: 'export_unreviewed_requests',
    title: 'Export unreviewed requests for AI review',
    description: 'Export every pending request no staff member has looked at yet (no staff comments or notes) as one JSON document, oldest first, with records, the requester\'s reason, safety and Observer results and the conversation. Review them all, then send every verdict back in one submit_review_decisions call. Set include_user_responded to also export requests where the requester has answered a staff question.',
    inputSchema: {
      type: 'object',
      properties: {
        max_requests: { type: 'integer', minimum: 1, maximum: AI_REVIEW_MAX_EXPORT, default: AI_REVIEW_DEFAULT_EXPORT },
        include_user_responded: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'submit_review_decisions',
    title: 'Submit AI review decisions in bulk',
    description: `Apply up to ${AI_REVIEW_MAX_DECISIONS} review decisions in one call: approve (creates DNS records), reject (reason is sent to the requester), request_info (reason is emailed as a question) or skip (left for a human). Each decision runs on its own and reports its own result, so one failure does not stop the rest. Use dry_run first to validate. Staff notes are marked as an AI-assisted review.`,
    inputSchema: {
      type: 'object',
      required: ['decisions'],
      properties: {
        dry_run: { type: 'boolean', default: false },
        decisions: {
          type: 'array',
          minItems: 1,
          maxItems: AI_REVIEW_MAX_DECISIONS,
          items: {
            type: 'object',
            required: ['request_id', 'decision'],
            properties: {
              request_id: { type: 'string', format: 'uuid' },
              decision: { type: 'string', enum: ['approve', 'reject', 'request_info', 'skip'] },
              reason: { type: 'string', maxLength: 2000, description: 'Required for reject and request_info; the requester sees it' },
              admin_notes: { type: 'string', maxLength: 1900, description: 'Internal note for staff' },
            },
            additionalProperties: false,
          },
        },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];

function limitValue(value) {
  return Math.min(Math.max(Number(value) || 25, 1), 100);
}

function toolResult(data) {
  return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
}

async function ownedRecords(entity, user, limit) {
  const byId = await store.filter(entity, { [entity === 'SubdomainRequest' ? 'requester_id' : 'owner_id']: user.id }, '-created_date', limit);
  if (byId.length >= limit) return byId;
  const key = entity === 'SubdomainRequest' ? 'requester_email' : 'owner_email';
  const byEmail = await store.filter(entity, { [key]: user.email }, '-created_date', limit);
  return [...new Map([...byId, ...byEmail].map((item) => [item.id, item])).values()].slice(0, limit);
}

const requestEntities = Object.fromEntries(['SubdomainRequest', 'RequestComment'].map(entity => [entity, {
  filter: (...args) => store.filter(entity, ...args),
}]));
async function reviewWithSafety(request, elevated = true) {
  const bundle = await requestBundle(requestEntities, request);
  const comments = await bundleComments(requestEntities, bundle, elevated);
  const assessments = elevated ? await store.filter('SafetyAssessment', { request_id: { $in: bundle._request_ids } }, '-created_date', 100) : [];
  return { ...bundle, records: bundle._records, comments, ...(elevated ? { safety_assessments: assessments, safety_assessment: assessments[0] || null } : {}) };
}
function searchOptions(args) {
  const limit = args.limit ?? 25;
  const offset = args.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new Error('limit must be 1–100 and offset a nonnegative integer');
  const hostname = args.hostname === undefined ? undefined : String(args.hostname).trim().toLowerCase().replace(/\.$/, '');
  if (hostname !== undefined && (!hostname.includes('.') || hostname.length > 253 || !/^[a-z0-9_.~-]+$/.test(hostname))) throw new Error('Provide a full hostname, without a URL path');
  return { limit, offset, hostname };
}
async function searchRequestResults(args, user, statuses, own = false) {
  const options = searchOptions(args);
  const rows = await store.searchRequests({ ...options, limit: options.limit + 1, statuses, ...(own ? { owner: user } : {}) });
  const bundles = await Promise.all(rows.slice(0, options.limit).map(row => reviewWithSafety(row, !own && STAFF_ROLES.has(user.role))));
  return { requests: [...new Map(bundles.map(bundle => [bundle.id, bundle])).values()], next_offset: rows.length > options.limit ? options.offset + options.limit : null };
}

const EXPORT_PAGE_SIZE = 100;
const EXPORT_SCAN_LIMIT = 5000;
async function exportUnreviewedRequests(args) {
  const max = args.max_requests ?? AI_REVIEW_DEFAULT_EXPORT;
  if (!Number.isInteger(max) || max < 1 || max > AI_REVIEW_MAX_EXPORT) throw Object.assign(new Error(`max_requests must be 1–${AI_REVIEW_MAX_EXPORT}`), { status: 400 });
  if (args.include_user_responded !== undefined && typeof args.include_user_responded !== 'boolean') throw Object.assign(new Error('include_user_responded must be a boolean'), { status: 400 });
  const includeUserResponded = args.include_user_responded === true;
  const statuses = includeUserResponded ? ['pending', 'user_responded'] : ['pending'];
  const seen = new Set();
  const items = [];
  let moreAvailable = false;
  for (let offset = 0; offset < EXPORT_SCAN_LIMIT && !moreAvailable; offset += EXPORT_PAGE_SIZE) {
    const rows = await store.searchRequests({ statuses, limit: EXPORT_PAGE_SIZE, offset, oldestFirst: true });
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      const bundle = await reviewWithSafety(row);
      for (const id of bundle._request_ids) seen.add(id);
      if (!isUnreviewed(bundle, { includeUserResponded })) continue;
      if (items.length === max) { moreAvailable = true; break; }
      items.push(compactReviewItem(bundle));
    }
    if (rows.length < EXPORT_PAGE_SIZE) break;
  }
  return {
    exported_at: new Date().toISOString(),
    scope: includeUserResponded ? 'pending requests with no staff activity, plus requests where the requester answered staff' : 'pending requests with no staff activity',
    count: items.length,
    more_available: moreAvailable,
    instructions: AI_REVIEW_INSTRUCTIONS,
    requests: items,
  };
}

async function applyAiDecision(item, user) {
  const adminNotes = aiReviewNotes(item.admin_notes);
  if (item.decision === 'approve') return (await callTool('approve_review', { request_id: item.request_id, admin_notes: adminNotes }, user)).structuredContent;
  if (item.decision === 'reject') return (await callTool('reject_review', { request_id: item.request_id, rejection_reason: item.reason, admin_notes: adminNotes }, user)).structuredContent;
  const review = await store.get('SubdomainRequest', item.request_id);
  if (!review) throw Object.assign(new Error('Request not found'), { status: 404 });
  if (!OPEN_REQUEST_STATUSES.includes(review.status)) throw Object.assign(new Error(`Request is already ${review.status || 'not pending'}`), { status: 409 });
  const question = await invokeInternal('postComment', { request_id: item.request_id, message: item.reason, message_type: 'question', notify_user: true }, user);
  await invokeInternal('postComment', { request_id: item.request_id, message: adminNotes, message_type: 'comment', is_internal: true }, user);
  return { success: true, comment: question?.comment || null };
}

export async function callTool(name, args, user) {
  if (name === 'get_my_account') return toolResult({ account: { id: user.id, email: user.email, full_name: user.full_name, role: user.role } });
  if (name === 'list_my_subdomains') return toolResult({ subdomains: hostingSafeRecords(await ownedRecords('DnsRecord', user, limitValue(args.limit)), await currentHostingAddresses()) });
  if (name === 'list_my_requests') return toolResult(await searchRequestResults(args, user, undefined, true));
  if (!STAFF_ROLES.has(user.role)) throw Object.assign(new Error('This tool requires a staff or admin role'), { status: 403 });
  if (name === 'list_pending_reviews') {
    return toolResult(await searchRequestResults(args, user, OPEN_REQUEST_STATUSES));
  }
  if (name === 'get_review_request') {
    if (!args.request_id) {
      if (!args.hostname) throw new Error('request_id or hostname is required');
      return toolResult(await searchRequestResults(args, user));
    }
    const request = await store.get('SubdomainRequest', args.request_id);
    if (!request) throw Object.assign(new Error('Request not found'), { status: 404 });
    return toolResult({ request: await reviewWithSafety(request) });
  }
  if (name === 'export_unreviewed_requests') return toolResult(await exportUnreviewedRequests(args));
  if (name === 'submit_review_decisions') {
    return toolResult(await applyReviewDecisions(parseReviewDecisions(args), item => applyAiDecision(item, user)));
  }
  if (name === 'approve_review' || name === 'reject_review') {
    if (!args.request_id) throw Object.assign(new Error('request_id is required'), { status: 400 });
    const review = await store.get('SubdomainRequest', args.request_id);
    if (!review) throw Object.assign(new Error('Request not found'), { status: 404 });
    if (!OPEN_REQUEST_STATUSES.includes(review.status)) throw Object.assign(new Error(`Request is already ${review.status || 'not pending'}`), { status: 409 });
  }
  if (name === 'approve_review') return toolResult(await invokeInternal('approveRequest', { request_id: args.request_id, admin_notes: args.admin_notes || '' }, user));
  if (name === 'reject_review') {
    if (!String(args.rejection_reason || '').trim()) throw Object.assign(new Error('rejection_reason is required'), { status: 400 });
    return toolResult(await invokeInternal('rejectRequest', { request_id: args.request_id, rejection_reason: String(args.rejection_reason).trim(), admin_notes: args.admin_notes || '' }, user));
  }
  throw Object.assign(new Error(`Unknown tool: ${name}`), { status: 404 });
}

async function handleMcp(request, reply) {
  const user = await authenticateMcp(request);
  if (!user) {
    reply.header('WWW-Authenticate', `Bearer resource_metadata="${config.appUrl}/.well-known/oauth-protected-resource/mcp", scope="rootminster"`);
    return reply.code(401).send({ error: 'Unauthorized' });
  }
  const body = request.body || {};
  const id = body.id ?? null;
  if (body.method === 'initialize') {
    const requestedVersion = String(body.params?.protocolVersion || '');
    const protocolVersion = PROTOCOL_VERSIONS.has(requestedVersion) ? requestedVersion : '2025-06-18';
    return { jsonrpc: '2.0', id, result: { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'Rootminster', version: '2.0.0' } } };
  }
  if (body.method === 'notifications/initialized') return reply.code(202).send();
  if (body.method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (body.method === 'tools/list') {
    return { jsonrpc: '2.0', id, result: { tools: STAFF_ROLES.has(user.role) ? [...userTools, ...staffTools] : userTools } };
  }
  if (body.method === 'tools/call') {
    try {
      const result = await callTool(String(body.params?.name || ''), body.params?.arguments || {}, user);
      return { jsonrpc: '2.0', id, result };
    } catch (error) {
      return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: error.message }], isError: true } };
    }
  }
  return reply.code(400).send({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
}

export async function registerMcpRoutes(app) {
  app.get('/.well-known/openid-configuration', { preHandler: requireMcpModule }, async () => oidcDiscoveryMetadata(config.appUrl));
  app.get('/.well-known/oauth-protected-resource', { preHandler: requireMcpModule }, async () => ({
    resource: MCP_RESOURCE,
    authorization_servers: [config.appUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: ['rootminster'],
  }));
  app.get('/.well-known/oauth-protected-resource/mcp', { preHandler: requireMcpModule }, async () => ({
    resource: MCP_RESOURCE,
    authorization_servers: [config.appUrl],
    bearer_methods_supported: ['header'],
    scopes_supported: ['rootminster'],
  }));
  app.get('/.well-known/oauth-authorization-server', { preHandler: requireMcpModule }, async () => ({
    ...oidcDiscoveryMetadata(config.appUrl),
    registration_endpoint: `${config.appUrl}/oauth/register`,
  }));

  app.get('/oauth/jwks', { preHandler: requireMcpModule }, async () => jwksFromPrivateKey(config.oidcPrivateKey, config.oidcKeyId));

  app.get('/oauth/userinfo', { preHandler: requireMcpModule }, async (request, reply) => {
    const user = await authenticateMcp(request);
    if (!user) return reply.header('WWW-Authenticate', 'Bearer scope="openid email profile"').code(401).send({ error: 'Unauthorized' });
    return oidcUserInfoFromUser(user);
  });

  app.post('/oauth/register', { preHandler: requireMcpModule, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (request, reply) => {
    const redirectUris = request.body?.redirect_uris;
    if (!Array.isArray(redirectUris) || !redirectUris.length || redirectUris.length > 10 || !redirectUris.every(validRedirectUri)) {
      return oauthError(reply, 400, 'invalid_redirect_uri', 'Provide one to ten HTTPS redirect URIs');
    }
    const authMethod = String(request.body?.token_endpoint_auth_method || 'none');
    if (!['none', 'client_secret_post', 'client_secret_basic'].includes(authMethod)) {
      return oauthError(reply, 400, 'invalid_client_metadata', 'Unsupported token endpoint authentication method');
    }
    const clientId = `rmcp_client_${randomToken(24)}`;
    const clientName = String(request.body?.client_name || 'MCP client').slice(0, 120);
    const clientSecret = authMethod === 'none' ? null : `rmcp_secret_${randomToken(32)}`;
    await pool.query(
      'INSERT INTO mcp_oauth_clients(client_id, client_name, redirect_uris, token_endpoint_auth_method, client_secret_hash) VALUES ($1, $2, $3::jsonb, $4, $5)',
      [clientId, clientName, JSON.stringify(redirectUris), authMethod, clientSecret ? sha256(clientSecret) : null],
    );
    return reply.code(201).send({
      client_id: clientId,
      client_id_issued_at: Math.floor(Date.now() / 1000),
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: authMethod,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    });
  });

  app.get('/oauth/authorize', { preHandler: requireMcpModule }, async (request, reply) => {
    const query = Object.fromEntries(Object.entries(request.query || {}).map(([key, value]) => [key, String(value)]));
    const client = await getOauthClient(query.client_id);
    const problem = validateAuthorizeRequest(query, client);
    if (problem) return reply.code(400).type('text/plain').send(problem);
    const user = await authenticateRequest(request, { allowMfaPending: true });
    if (!user) return reply.redirect(`/login?return_to=${encodeURIComponent(request.url)}`);
    if (user.mfa_required && !user.mfa_verified) {
      return reply.redirect(`/user-dashboard?return_to=${encodeURIComponent(request.url)}`);
    }
    const consentToken = randomToken(32);
    const requestData = Object.fromEntries(
      ['client_id', 'redirect_uri', 'response_type', 'state', 'code_challenge', 'code_challenge_method', 'resource', 'scope', 'nonce']
        .map((key) => [key, query[key] || '']),
    );
    await pool.query(
      `INSERT INTO mcp_oauth_consents(token_hash, user_id, client_id, request_data, expires_at)
       VALUES ($1, $2, $3, $4::jsonb, now() + interval '10 minutes')`,
      [sha256(consentToken), user.id, query.client_id, JSON.stringify(requestData)],
    );
    const fields = `<input type="hidden" name="consent_token" value="${escapeHtml(consentToken)}">`;
    reply.header('Cache-Control', 'no-store');
    // Chromium applies form-action to the redirect after the POST as well as
    // the form target. Permit only this registered client's validated origin.
    reply.header('Content-Security-Policy', mcpConsentContentSecurityPolicy(query.redirect_uri));
    return reply.type('text/html; charset=utf-8').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize Rootminster</title><style>body{font-family:system-ui;background:#111827;color:#f9fafb;display:grid;min-height:100vh;place-items:center;margin:0}.card{max-width:520px;padding:32px;border:1px solid #374151;border-radius:16px;background:#1f2937}button{padding:12px 18px;border:0;border-radius:8px;font-weight:700;cursor:pointer}.allow{background:#7c3aed;color:white}.deny{background:#374151;color:white}form{display:flex;gap:12px}</style></head><body><main class="card"><h1>Connect ${escapeHtml(client.client_name)}</h1><p>This connection uses your Rootminster account as <strong>${escapeHtml(user.email)}</strong>. It can read your account data. Staff and admins can also review, approve, and reject subdomain requests according to their current Rootminster role.</p><form method="post" action="/oauth/authorize">${fields}<button class="allow" name="decision" value="allow">Authorize</button><button class="deny" name="decision" value="deny">Cancel</button></form></main></body></html>`);
  });

  app.post('/oauth/authorize', { preHandler: requireMcpModule }, async (request, reply) => {
    const user = await authenticateRequest(request);
    if (!user) return reply.code(401).type('text/plain').send('Sign in before authorizing this connection');
    const consentToken = String(request.body?.consent_token || '');
    const consentResult = await pool.query(
      `DELETE FROM mcp_oauth_consents
       WHERE token_hash = $1 AND user_id = $2 AND expires_at > now()
       RETURNING request_data`,
      [sha256(consentToken), user.id],
    );
    if (!consentResult.rowCount) return reply.code(400).type('text/plain').send('This authorization request is invalid or has expired');
    const body = Object.fromEntries(Object.entries(consentResult.rows[0].request_data || {}).map(([key, value]) => [key, String(value)]));
    const client = await getOauthClient(body.client_id);
    const problem = validateAuthorizeRequest(body, client);
    if (problem) return reply.code(400).type('text/plain').send(problem);
    if (String(request.body?.decision || '') !== 'allow') return reply.redirect(redirectWithParams(body.redirect_uri, { error: 'access_denied', state: body.state }));
    const code = `rmcp_code_${randomToken(32)}`;
    await pool.query(
      `INSERT INTO mcp_oauth_codes(code_hash, client_id, user_id, redirect_uri, code_challenge, resource, scope, nonce, expires_at, mfa_verified_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + interval '10 minutes', now())`,
      [sha256(code), body.client_id, user.id, body.redirect_uri, body.code_challenge, body.resource || MCP_RESOURCE, body.scope || 'rootminster', body.nonce || ''],
    );
    return reply.redirect(redirectWithParams(body.redirect_uri, { code, state: body.state }));
  });

  app.post('/oauth/token', { preHandler: requireMcpModule, config: { rateLimit: { max: 60, timeWindow: '15 minutes' } } }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    reply.header('Pragma', 'no-cache');
    const body = request.body || {};
    if (body.grant_type === 'authorization_code') {
      const client = await authenticateOauthClient(request, body);
      if (!client) return oauthError(reply, 401, 'invalid_client', 'Client authentication failed');
      body.client_id = client.client_id;
      const verifier = String(body.code_verifier || '');
      const result = await pool.query(
        `DELETE FROM mcp_oauth_codes WHERE code_hash = $1 AND client_id = $2 AND redirect_uri = $3 AND expires_at > now() RETURNING *`,
        [sha256(String(body.code || '')), String(body.client_id || ''), String(body.redirect_uri || '')],
      );
      const saved = result.rows[0];
      if (!saved) return oauthError(reply, 400, 'invalid_grant', 'Invalid or expired authorization code');
      const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      if (!verifier || challenge !== saved.code_challenge) return oauthError(reply, 400, 'invalid_grant', 'PKCE verification failed');
      return issueTokens({ clientId: saved.client_id, userId: saved.user_id, resource: saved.resource, scope: saved.scope, mfaVerifiedAt: saved.mfa_verified_at, nonce: saved.nonce });
    }
    if (body.grant_type === 'refresh_token') {
      const client = await authenticateOauthClient(request, body);
      if (!client) return oauthError(reply, 401, 'invalid_client', 'Client authentication failed');
      body.client_id = client.client_id;
      const result = await pool.query(
        `DELETE FROM mcp_oauth_tokens WHERE refresh_token_hash = $1 AND client_id = $2 AND refresh_expires_at > now() AND revoked_at IS NULL RETURNING *`,
        [sha256(String(body.refresh_token || '')), String(body.client_id || '')],
      );
      const saved = result.rows[0];
      if (!saved) return oauthError(reply, 400, 'invalid_grant', 'Invalid or expired refresh token');
      return issueTokens({ clientId: saved.client_id, userId: saved.user_id, resource: saved.resource, scope: saved.scope, mfaVerifiedAt: saved.mfa_verified_at });
    }
    return oauthError(reply, 400, 'unsupported_grant_type', 'Use authorization_code or refresh_token');
  });

  app.post('/mcp', { preHandler: requireMcpModule, config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, handleMcp);
  app.get('/mcp', { preHandler: requireMcpModule }, async (_request, reply) => reply.code(405).send({ error: 'Use POST for MCP requests' }));
}
