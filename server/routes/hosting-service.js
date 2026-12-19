import crypto from 'node:crypto';
import { authenticateRequest } from './auth.js';
import { requireAdmin } from './route-guards.js';
import { config } from '../core/config.js';
import { pool } from '../core/database.js';
import { invokeInternal } from '../core/function-runner.js';
import { getModuleConfig } from '../core/module-settings.js';
import { randomToken, sha256 } from '../core/security.js';
import { store } from '../core/store.js';
import { isOpenReport } from '../lib/abuse-reports.js';
import { loadProtectedBrands } from '../lib/brand-protection.js';
import { applyHostingDns, inspectHostingDns, removeHostingDns, syncWildcards } from '../lib/hosting-dns.js';
import { escapeHtml } from '../lib/html.js';
import { lookupFeedHosts } from '../lib/threat-intel.js';

// Rootminster's side of Hosting by Open Domains, the separate service in
// open-domains/hosting. Rootminster keeps accounts, subdomains and DNS; the hosting
// service keeps files and asks these endpoints:
//
// - /api/hosting-auth/authorize: "Sign in with Open Domains" (auth code + PKCE, like Design).
// - /api/hosting-service/*: server-to-server calls with the shared service secret.
// - /api/admin/hosting-service/wildcards: admins add (or remove) the `*` records.

const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const MAX_ITEMS = 500;

const pkce = (value) => crypto.createHash('sha256').update(value).digest('base64url');
const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

function bearer(request) {
  return /^Bearer\s+(.+)$/i.exec(String(request.headers.authorization || ''))?.[1] || '';
}

function sameSecret(left, right) {
  const a = Buffer.from(sha256(String(left || '')), 'hex');
  const b = Buffer.from(sha256(String(right || '')), 'hex');
  return crypto.timingSafeEqual(a, b);
}

export function normalHostname(value) {
  const name = String(value || '').trim().toLowerCase().replace(/\.$/, '');
  return HOSTNAME.test(name) ? name : '';
}

function hostingOrigin(module) {
  const url = new URL(module.base_url);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw fail(400, 'Hosting service URL must use HTTPS');
  }
  return url.origin;
}

const callbackUrl = (module) => `${hostingOrigin(module)}/auth/callback`;

async function hostingModule() {
  const module = await getModuleConfig('hosting_service');
  if (!module.enabled) throw fail(404, 'Hosting is not available');
  return module;
}

async function serviceModule(request) {
  const module = await hostingModule();
  if (!module.service_secret || !sameSecret(bearer(request), module.service_secret)) throw fail(401, 'Invalid hosting client');
  return module;
}

// What the hosting service needs to decide eligibility: account state, age, donor status.
export async function accountsFor(ids, db = pool) {
  const list = [...new Set(ids.map(String).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
  if (!list.length) return new Map();
  const result = await db.query(`SELECT u.id::text AS id, u.status, u.role, u.created_at, u.email_verified_at IS NOT NULL AS email_verified,
      (coalesce(u.legacy_donor, false) OR EXISTS (SELECT 1 FROM entity_records r WHERE r.entity_type = 'Donation' AND r.data->>'status' = 'succeeded'
        AND (r.data->>'user_id' = u.id::text OR lower(r.data->>'user_email') = lower(u.email)))) AS donor
    FROM users u WHERE u.id::text = ANY($1::text[])`, [list]);
  return new Map(result.rows.map((row) => [row.id, {
    status: row.status, role: row.role, created_at: row.created_at, email_verified: row.email_verified, donor: row.donor,
  }]));
}

// The signed-in user behind a hosting session. Staff and admins must have passed MFA.
async function profile(subject, sessionId) {
  const result = await pool.query(`SELECT u.id, u.email, u.role, s.id AS session_id
    FROM users u JOIN sessions s ON s.user_id = u.id
    WHERE u.id::text = $1 AND s.id::text = $2
      AND u.status = 'active' AND u.email_verified_at IS NOT NULL
      AND s.expires_at > now() AND s.impersonator_user_id IS NULL
      AND (s.mfa_verified_at IS NOT NULL OR
        (NOT coalesce(u.totp_enabled, false) AND u.role NOT IN ('staff', 'admin')
          AND NOT EXISTS(SELECT 1 FROM webauthn_credentials w WHERE w.user_id = u.id)))`, [subject, sessionId]);
  const user = result.rows[0];
  if (!user) return null;
  const account = (await accountsFor([user.id])).get(String(user.id)) || {};
  return {
    issuer: new URL(config.appUrl).origin, audience: 'hosting', subject: String(user.id), email: user.email,
    email_verified: true, role: user.role, session_id: String(user.session_id), account,
  };
}

function subjectOf(body) {
  const subject = String(body?.subject || '');
  if (!/^[0-9a-f-]{36}$/i.test(subject)) throw fail(400, 'Invalid subject');
  return subject;
}

async function activeAccount(subject) {
  const account = (await accountsFor([subject])).get(subject);
  if (!account || account.status !== 'active') throw fail(403, 'This Open Domains account is not active');
  return account;
}

// The subject's claim on a hostname, or a refusal the hosting service can show as-is.
async function ownedName(subject, hostname) {
  const name = normalHostname(hostname);
  if (!name) throw fail(400, 'Invalid hostname');
  const rows = await store.filter('SubdomainOwnership', { full_name: name, owner_id: subject }, '-created_date', 5);
  const ownership = rows.find((row) => row.status !== 'released');
  if (!ownership) throw fail(403, 'You can only host a site on a subdomain you own.');
  if (ownership.status === 'suspended') throw fail(409, 'This subdomain is suspended, so it cannot host a site.');
  if (!ownership.zone_id) throw fail(409, 'This subdomain is not managed by Open Domains DNS.');
  return ownership;
}

async function openReport(hostname) {
  const reports = await store.filter('AbuseReport', { normalized_host: hostname }, '-created_date', 50);
  return reports.some(isOpenReport);
}

export async function ownershipResults(items) {
  const list = (Array.isArray(items) ? items : []).slice(0, MAX_ITEMS)
    .map((item) => ({ hostname: normalHostname(item?.hostname), subject: String(item?.subject || '') }))
    .filter((item) => item.hostname && item.subject);
  const accounts = await accountsFor(list.map((item) => item.subject));
  const results = {};
  for (const item of list) {
    const rows = await store.filter('SubdomainOwnership', { full_name: item.hostname, owner_id: item.subject }, '-created_date', 5);
    const ownership = rows.find((row) => row.status !== 'released');
    const account = accounts.get(item.subject) || null;
    results[item.hostname] = {
      owned: Boolean(ownership) && account?.status === 'active',
      suspended: ownership ? ownership.status === 'suspended' || !ownership.zone_id : false,
      open_abuse_report: ownership ? await openReport(item.hostname) : false,
      account,
    };
  }
  return results;
}

// Splits a hostname under one of the main domains into its first-level name.
// `a.b.example.org` belongs to whoever owns `b.example.org`.
export function splitHostname(hostname, domains) {
  const zone = domains
    .filter((domain) => hostname.endsWith(`.${domain.name}`))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) return null;
  const labels = hostname.slice(0, -(zone.name.length + 1)).split('.');
  return { label: labels[labels.length - 1], root: zone.name, nested: labels.length > 1 };
}

// What the hosting server's fallback page says about a name nobody hosts on.
export async function availability(hostname) {
  const name = normalHostname(hostname);
  if (!name) throw fail(400, 'Invalid hostname');
  const domains = await store.filter('Domain', { status: 'active' }, 'name', 500);
  const parts = splitHostname(name, domains);
  if (!parts) return { hostname: name, available: false, status: 'unknown', reason: 'This name is not on an Open Domains main domain.' };
  const registerUrl = `${new URL(config.appUrl).origin}/tools/subdomain-checker?name=${encodeURIComponent(parts.label)}`;
  const owned = await store.filter('SubdomainOwnership', { full_name: `${parts.label}.${parts.root}` }, '-created_date', 5);
  if (owned.some((row) => row.status !== 'released')) return { hostname: name, available: false, status: 'taken', register_url: null };
  const result = await invokeInternal('checkAvailability', { subdomain: parts.label, root_domain: parts.root }, { id: null, email: null, role: 'user' });
  const available = result?.status === 'available';
  return {
    hostname: name, name: `${parts.label}.${parts.root}`, available, status: result?.status || 'unknown',
    reason: available ? null : result?.message || null, register_url: available ? registerUrl : null,
  };
}

async function screening(hosts) {
  const list = (Array.isArray(hosts) ? hosts : []).slice(0, MAX_ITEMS).map((host) => String(host || '').toLowerCase()).filter(Boolean);
  const listed = await lookupFeedHosts(pool, list).catch(() => new Map());
  const { brands } = await loadProtectedBrands({ PlatformSettings: { filter: (query) => store.filter('PlatformSettings', query) } }).catch(() => ({ brands: [] }));
  return { listed: Object.fromEntries(listed), brands };
}

async function auditDns(subject, action, entityId, description) {
  const [user] = (await pool.query('SELECT id, email, role FROM users WHERE id::text = $1', [subject])).rows;
  await store.create('AuditLog', {
    actor_email: user?.email || 'hosting', actor_role: 'user', action, entity_type: 'SubdomainOwnership', entity_id: entityId, description,
  }, user ? { id: String(user.id), email: user.email, role: 'user' } : null).catch(() => {});
}

function send(handler) {
  return async (request, reply) => {
    try {
      reply.header('Cache-Control', 'no-store');
      return await handler(request, reply);
    } catch (error) {
      const body = { error: error.message };
      for (const keyName of ['confirmation_required', 'dns_preview']) if (error[keyName] !== undefined) body[keyName] = error[keyName];
      return reply.code(error.status || 400).send(body);
    }
  };
}

const CONSENT_STYLE = 'body{font-family:system-ui;background:#071a2d;color:#f8fbff;display:grid;min-height:100vh;place-items:center;margin:0}.card{width:min(520px,calc(100% - 48px));padding:32px;border:1px solid #244764;border-radius:18px;background:#0d263c}p{color:#b8cad8;line-height:1.6}form{display:flex;gap:12px;margin-top:24px}button{padding:12px 18px;border:0;border-radius:10px;font-weight:700;cursor:pointer}.allow{background:#0c5da1;color:white}.deny{background:#263f53;color:white}';

export async function registerHostingServiceRoutes(app) {
  app.get('/api/hosting-auth/authorize', { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (request, reply) => {
    try {
      const module = await hostingModule();
      const hostingBase = hostingOrigin(module);
      const rootminsterBase = new URL(config.appUrl).origin;
      const redirectUri = callbackUrl(module);
      const query = request.query || {};
      reply
        .header('Cache-Control', 'no-store, no-transform')
        .header('Cloudflare-CDN-Cache-Control', 'no-store, no-transform')
        .header('Referrer-Policy', 'no-referrer');
      if (query.client_id !== 'hosting' || query.redirect_uri !== redirectUri || query.response_type !== 'code' || query.code_challenge_method !== 'S256' || !TOKEN.test(query.state || '') || !TOKEN.test(query.code_challenge || '')) return reply.code(400).send({ error: 'Invalid authorization request' });
      const user = await authenticateRequest(request, { allowMfaPending: true });
      if (!user) return reply.redirect(`/login?return_to=${encodeURIComponent(request.url)}`);
      if (user.mfa_required && !user.mfa_verified) return reply.redirect(`/user-dashboard?return_to=${encodeURIComponent(request.url)}`);
      if (user.impersonation?.active || !await profile(user.id, user._session_id)) {
        return reply.code(403).send({ error: 'Use your own verified, active account to sign in to Hosting by Open Domains.' });
      }
      const consent = randomToken(32);
      await pool.query('DELETE FROM hosting_auth_requests WHERE expires_at < now()');
      await pool.query(`INSERT INTO hosting_auth_requests(request_hash,user_id,session_id,state,challenge,redirect_uri,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,now() + interval '10 minutes')`, [sha256(consent), user.id, user._session_id, query.state, query.code_challenge, redirectUri]);
      reply.header('Content-Security-Policy', `default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; form-action ${rootminsterBase} ${hostingBase}; frame-ancestors 'none'; base-uri 'none'`);
      return reply.type('text/html; charset=utf-8').send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Authorize Hosting</title><style>${CONSENT_STYLE}</style></head><body><main class="card"><h1>Continue to Hosting?</h1><p>Hosting by Open Domains will receive your account ID, email address, and whether your account can host a site. It will not receive your password or Open Domains session token.</p><p>Signed in as <strong><!--email_off-->${escapeHtml(user.email)}<!--/email_off--></strong></p><form method="post" action="${rootminsterBase}/api/hosting-auth/authorize"><input type="hidden" name="consent" value="${escapeHtml(consent)}"><button class="allow" name="decision" value="allow">Continue</button><button class="deny" name="decision" value="deny">Cancel</button></form></main></body></html>`);
    } catch (error) {
      return reply.code(error.status || 400).send({ error: error.message });
    }
  });

  app.post('/api/hosting-auth/authorize', async (request, reply) => {
    const user = await authenticateRequest(request);
    if (!user) return reply.code(401).send({ error: 'Sign in before continuing' });
    const result = await pool.query('DELETE FROM hosting_auth_requests WHERE request_hash=$1 AND user_id=$2 AND session_id=$3 AND expires_at>now() RETURNING *', [sha256(String(request.body?.consent || '')), user.id, user._session_id]);
    const grant = result.rows[0];
    if (!grant) return reply.code(400).send({ error: 'Authorization request expired' });
    const destination = new URL(grant.redirect_uri);
    if (request.body?.decision !== 'allow') {
      destination.search = new URLSearchParams({ error: 'access_denied', state: grant.state }).toString();
      return reply.redirect(destination.href);
    }
    const code = randomToken(32);
    await pool.query("INSERT INTO hosting_auth_codes(code_hash,user_id,session_id,challenge,redirect_uri,expires_at) VALUES($1,$2,$3,$4,$5,now() + interval '60 seconds')", [sha256(code), user.id, user._session_id, grant.challenge, grant.redirect_uri]);
    destination.search = new URLSearchParams({ code, state: grant.state }).toString();
    return reply.redirect(destination.href);
  });

  app.post('/api/hosting-service/token', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, send(async (request, reply) => {
    const module = await serviceModule(request);
    const redirectUri = callbackUrl(module);
    const body = request.body || {};
    if (body.redirect_uri !== redirectUri || !TOKEN.test(body.code || '') || !TOKEN.test(body.code_verifier || '')) return reply.code(400).send({ error: 'Invalid exchange' });
    await pool.query('DELETE FROM hosting_auth_codes WHERE expires_at < now()');
    const result = await pool.query('DELETE FROM hosting_auth_codes WHERE code_hash=$1 AND challenge=$2 AND redirect_uri=$3 AND expires_at > now() RETURNING user_id,session_id', [sha256(body.code), pkce(body.code_verifier), redirectUri]);
    const grant = result.rows[0];
    const user = grant && await profile(String(grant.user_id), String(grant.session_id));
    if (!user) return reply.code(401).send({ error: 'Expired or invalid code' });
    return user;
  }));

  app.post('/api/hosting-service/session', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, send(async (request) => {
    await serviceModule(request);
    const subject = subjectOf(request.body);
    const sessionId = String(request.body?.session_id || '');
    if (!sessionId || sessionId.length > 128) throw fail(400, 'Invalid session');
    const user = await profile(subject, sessionId);
    if (!user) throw fail(401, 'Inactive session');
    return user;
  }));

  app.post('/api/hosting-service/subdomains', send(async (request) => {
    await serviceModule(request);
    const subject = subjectOf(request.body);
    const rows = await store.filter('SubdomainOwnership', { owner_id: subject }, 'full_name', 500);
    return {
      subdomains: rows.filter((row) => row.status !== 'released').map((row) => ({
        hostname: String(row.full_name).toLowerCase(), root_domain: row.root_domain, status: row.status, managed: Boolean(row.zone_id),
      })),
    };
  }));

  app.post('/api/hosting-service/ownership', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, send(async (request) => {
    await serviceModule(request);
    return { results: await ownershipResults(request.body?.items) };
  }));

  app.post('/api/hosting-service/dns/preview', { config: { rateLimit: { max: 120, timeWindow: '10 minutes' } } }, send(async (request) => {
    const module = await serviceModule(request);
    const subject = subjectOf(request.body);
    const ownership = await ownedName(subject, request.body?.hostname);
    return (await inspectHostingDns(ownership, module)).preview;
  }));

  app.post('/api/hosting-service/dns/apply', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, send(async (request) => {
    const module = await serviceModule(request);
    const subject = subjectOf(request.body);
    await activeAccount(subject);
    const ownership = await ownedName(subject, request.body?.hostname);
    const { plan, preview } = await inspectHostingDns(ownership, module);
    if (plan.blocking.length) throw fail(409, 'This subdomain is delegated with NS records, so it cannot be hosted here. Remove the delegation first.', { confirmation_required: false, dns_preview: preview });
    if (plan.conflicts.length && (!request.body?.confirm_overwrite || request.body?.dns_revision !== preview.revision)) {
      throw fail(409, 'Confirm the existing web records that will be replaced.', { confirmation_required: true, dns_preview: preview });
    }
    const [owner] = (await pool.query('SELECT id::text AS id, email FROM users WHERE id::text = $1', [subject])).rows;
    const created = await applyHostingDns(ownership, plan, owner);
    if (created.length || plan.conflicts.length) {
      await auditDns(subject, 'hosting_dns_applied', ownership.id, `Pointed ${ownership.full_name} at Hosting by Open Domains: replaced ${plan.conflicts.length} web record(s), added ${created.length}, kept ${plan.preserved.length}`);
    }
    return { hostname: ownership.full_name, wildcard: plan.wildcard, created: created.length, replaced: plan.conflicts.length, preserved: preview.preserved };
  }));

  app.post('/api/hosting-service/dns/remove', { config: { rateLimit: { max: 30, timeWindow: '10 minutes' } } }, send(async (request) => {
    const module = await serviceModule(request);
    const subject = subjectOf(request.body);
    const name = normalHostname(request.body?.hostname);
    if (!name) throw fail(400, 'Invalid hostname');
    const rows = await store.filter('SubdomainOwnership', { full_name: name, owner_id: subject }, '-created_date', 5);
    const ownership = rows.find((row) => row.status !== 'released');
    if (!ownership) return { hostname: name, removed: 0, kept: 0 };
    const result = await removeHostingDns(ownership, module);
    if (result.removed) await auditDns(subject, 'hosting_dns_removed', ownership.id, `Removed ${result.removed} Hosting by Open Domains record(s) from ${name}`);
    return { hostname: name, ...result };
  }));

  app.post('/api/hosting-service/screening', send(async (request) => {
    await serviceModule(request);
    return screening(request.body?.hosts);
  }));

  // Called by the hosting server's fallback page for names with no site, so it is
  // rate limited generously; the hosting service also caches answers.
  app.post('/api/hosting-service/availability', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, send(async (request) => {
    await serviceModule(request);
    return availability(request.body?.hostname);
  }));

  app.post('/api/admin/hosting-service/wildcards', async (request, reply) => {
    const actor = await requireAdmin(request, reply);
    if (!actor) return;
    try {
      const module = await getModuleConfig('hosting_service');
      const remove = request.body?.remove === true;
      if (!remove && !module.enabled) return reply.code(409).send({ error: 'Turn on the Hosting by Open Domains module first.' });
      const report = await syncWildcards(module, { remove });
      await store.create('AuditLog', {
        actor_email: actor.email, actor_role: actor.role, action: remove ? 'hosting_wildcards_removed' : 'hosting_wildcards_synced',
        entity_type: 'Domain', entity_id: 'all', description: `${remove ? 'Removed' : 'Synced'} Hosting by Open Domains wildcard records on ${report.length} domain(s)`,
      }, { id: actor.id, email: actor.email, role: actor.role }).catch(() => {});
      return { domains: report };
    } catch (error) {
      return reply.code(error.status || 400).send({ error: error.message });
    }
  });
}
