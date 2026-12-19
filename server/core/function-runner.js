import { authenticateRequest } from '../routes/auth.js';
import { config } from './config.js';
import { sendEmail } from './mail.js';
import { bindRequestActor } from '../lib/platform-client.js';
import { getModuleConfig } from './module-settings.js';
import { captureServerMessage } from '../integrations/glitchtip.js';

const FUNCTION_NAMES = new Set([
  'adminAssignDomainProvider', 'adminDirectCfOp', 'adminDomainRecordLimit', 'adminLegacyRegistry', 'adminListUsers', 'adminMigrateDomains', 'analyticsManager',
  'appealRequest', 'approveRequest', 'checkAvailability', 'checkDomainHealth', 'cleanupPendingDonations',
  'cleanupSuspendedRecords', 'createDonationSession', 'createNestedSubdomain',
  'deviceAuth', 'getAbuseReportStatus', 'getCloudflareZones', 'getQueueStatus',
  'getShowcase', 'getThreatIntelSummary', 'getTurnstileSiteKey', 'githubMigrate',
  'githubMigrateVerify', 'instantApprovalRecheck', 'manageDnsRecord', 'manageHosting', 'manageInstantApproval', 'manageProtectedBrands', 'manageShowcase', 'observerScanAll', 'postComment', 'publicApi',
  'getRequestConversation',
  'rdapLookup', 'rejectRequest', 'repairMissingCfRecords', 'reviewHeldDnsChange', 'reviewShowcase', 'scheduledSync', 'staffHosting',
  'sendDiscordNotification', 'stripeWebhook', 'submitAbuseReport', 'submitRequest',
  'syncCloudflare', 'twoFactorAuth', 'updateAbuseReport', 'updateDnsRecord', 'verifyDnsRecords',
  'weeklyStatsDiscord',
]);

const HTTP_FUNCTION_NAMES = new Set([
  ...FUNCTION_NAMES,
]);
// Scheduled-job handlers. observerScanAll performs no caller authorization of its own,
// so it must only be reachable through invokeInternal from the job runner.
for (const internalOnly of ['cleanupPendingDonations', 'instantApprovalRecheck', 'observerScanAll', 'scheduledSync', 'weeklyStatsDiscord']) {
  HTTP_FUNCTION_NAMES.delete(internalOnly);
}

async function handlerFor(name) {
  if (!FUNCTION_NAMES.has(name)) throw Object.assign(new Error(`Unknown function: ${name}`), { status: 404 });
  return (await import(`../functions/${name}.js`)).default;
}

function webRequest(name, body, actor, options = {}) {
  const method = options.method || 'POST';
  const headers = new Headers(options.headers || {});
  let payload;
  if (body !== undefined && method !== 'GET' && method !== 'HEAD') {
    if (typeof body === 'string' || body instanceof Uint8Array) payload = body;
    else {
      headers.set('content-type', 'application/json');
      payload = JSON.stringify(body);
    }
  }
  const request = new Request(`${config.appUrl}/functions/${name}${options.search || ''}`, { method, headers, body: payload });
  return bindRequestActor(request, actor);
}

async function decodeResponse(response) {
  const type = response.headers.get('content-type') || '';
  if (type.includes('application/json')) return response.json();
  return response.text();
}

export async function invokeInternal(name, body = {}, actor = null, options = {}) {
  const handler = await handlerFor(name);
  const response = await handler(webRequest(name, body, actor, options));
  if (!(response instanceof Response)) return response;
  const data = await decodeResponse(response);
  if (!response.ok) {
    const error = Object.assign(new Error(data?.error || `Function ${name} failed`), {
      status: response.status,
      data,
      response: { status: response.status, data },
    });
    throw error;
  }
  return data;
}

async function executeHttp(name, request, reply, rawBody) {
  if (!HTTP_FUNCTION_NAMES.has(name)) return reply.code(404).send({ error: 'Not found' });
  const actor = await authenticateRequest(request, { allowMfaPending: name === 'twoFactorAuth' });
  const handler = await handlerFor(name);
  const headers = new Headers();
  for (const [key, value] of Object.entries(request.headers || {})) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(',') : String(value));
  }
  const body = rawBody ?? request.body;
  const web = webRequest(name, body, actor, {
    method: request.method,
    headers,
    search: request.url.includes('?') ? request.url.slice(request.url.indexOf('?')) : '',
  });
  const response = await handler(web);
  if (!(response instanceof Response)) return response;
  const data = await decodeResponse(response);
  // Only capture and replace genuine internal server errors (500).
  // 502 responses from functions like manageDnsRecord indicate an upstream
  // (Cloudflare API) failure — not a Rootminster bug — and must be passed
  // through to the client with the original error body so the user can see
  // what failed. Logging every Cloudflare blip as a GlitchTip "server error"
  // creates noise that obscures real issues (ROOTMINSTER-1R).
  if (response.status === 500 && config.production) {
    request.log?.error?.({ function: name, status: response.status }, 'Function returned a server error');
    captureServerMessage(`Function ${name} returned HTTP ${response.status}`, { function: name, requestId: request.id });
    return reply.code(response.status).send({ error: 'Internal server error' });
  }
  reply.code(response.status);
  for (const [key, value] of response.headers.entries()) {
    if (!['content-length', 'content-encoding'].includes(key.toLowerCase())) reply.header(key, value);
  }
  return data;
}

function cleanContactBody(value) {
  return String(value || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/on\w+\s*=\s*(['"]).*?\1/gi, '')
    .slice(0, 20_000);
}

export async function registerFunctionRoutes(app) {
  app.post('/api/functions/sendEmail', { config: { rateLimit: { max: 8, timeWindow: '15 minutes' } } }, async (request, reply) => {
    const actor = await authenticateRequest(request);
    const input = request.body || {};
    // Only these fields reach sendEmail(): its layout options (footer, preheader)
    // are for server-written emails, not for callers of this route.
    const message = { to: input.to, subject: input.subject, body: input.body, text: input.text };
    if (!actor) {
      delete message.text;
      const email = await getModuleConfig('email');
      message.to = email.contact_email || config.contactEmail;
      message.subject = cleanContactBody(message.subject).slice(0, 200);
      message.body = cleanContactBody(message.body);
    } else if (actor.role !== 'admin') {
      return reply.code(403).send({ error: 'Forbidden' });
    }
    await sendEmail(message);
    return { success: true };
  });

  for (const prefix of ['/api/functions', '/functions']) {
    app.get(`${prefix}/publicApi`, { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, (request, reply) => executeHttp('publicApi', request, reply));
    app.post(`${prefix}/twoFactorAuth`, { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }, (request, reply) => executeHttp('twoFactorAuth', request, reply));
    app.post(`${prefix}/deviceAuth`, { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } }, (request, reply) => executeHttp('deviceAuth', request, reply));
    app.post(`${prefix}/getAbuseReportStatus`, { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, (request, reply) => executeHttp('getAbuseReportStatus', request, reply));
    app.options(`${prefix}/*`, { config: { rateLimit: false } }, async (_request, reply) => reply.code(204).send());
    app.post(`${prefix}/:name`, (request, reply) => executeHttp(request.params.name, request, reply));
  }
  app.post('/api/webhooks/stripe', { config: { rawBody: true } }, (request, reply) => executeHttp('stripeWebhook', request, reply, request.rawBody));
}
