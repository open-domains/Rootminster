import { pool } from '../core/database.js';
import { certificateAllowed, hostingSettings, ownerSummary, publishSite } from '../lib/hosting.js';
import { inspectHostingDns } from '../lib/hosting-dns.js';
import { validHostname } from '../lib/hosting-policy.js';
import { store } from '../core/store.js';
import { serviceModule, serviceProfile } from './design.js';

// Base64 adds a third, so this fits a 100 MB site with room for the JSON around it.
// Cloudflare's free plan caps request bodies at 100 MB, so Design should call
// Rootminster on the internal network for the largest sites (docs/hosting.md).
const PUBLISH_BODY_LIMIT = 150 * 1024 * 1024;

// The Design service passes the signed-in user's session; look up the role too, since
// eligibility depends on it.
async function designUser(request) {
  const module = await serviceModule(request);
  const profile = await serviceProfile(request, module);
  const result = await pool.query('SELECT id, email, role FROM users WHERE id = $1', [profile.subject]);
  if (!result.rows[0]) throw Object.assign(new Error('Inactive session'), { status: 401 });
  return { id: result.rows[0].id, email: result.rows[0].email, role: result.rows[0].role };
}

function sendError(reply, error) {
  const body = { error: error.message };
  if (error.confirmation_required) body.confirmation_required = true;
  if (error.dns_preview) body.dns_preview = error.dns_preview;
  return reply.code(error.status || 500).send(body);
}

export async function registerHostingRoutes(app) {
  // Caddy on-demand TLS asks here before it requests a certificate for a hostname.
  app.get('/api/hosting/tls-ask', { config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (request, reply) => {
    const settings = await hostingSettings().catch(() => ({ enabled: false }));
    if (!settings.enabled) return reply.code(404).send('hosting disabled');
    return await certificateAllowed(request.query?.domain) ? reply.send('ok') : reply.code(404).send('not hosted');
  });

  // Design: what publishing to this subdomain would do (eligibility, limits, DNS changes).
  app.post('/api/design-auth/hosting/preview', { config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } }, async (request, reply) => {
    try {
      const user = await designUser(request);
      const summary = await ownerSummary(user, request.body?.hostname);
      const settings = await hostingSettings();
      const [ownership] = await store.filter('SubdomainOwnership', { full_name: validHostname(request.body?.hostname), owner_id: user.id }, '-created_date', 1);
      const { preview } = await inspectHostingDns(ownership, settings);
      reply.header('Cache-Control', 'no-store');
      return { ...summary, dns_preview: preview };
    } catch (error) {
      return sendError(reply, error);
    }
  });

  // Design: publish a site. Body: { subject, session_id, hostname, files: [{ path, content, encoding }],
  // confirm_overwrite, dns_revision, client_ip }.
  app.post('/api/design-auth/hosting/publish', { bodyLimit: PUBLISH_BODY_LIMIT, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } }, async (request, reply) => {
    try {
      const user = await designUser(request);
      const body = request.body || {};
      reply.header('Cache-Control', 'no-store');
      return await publishSite({
        user, hostname: body.hostname, files: body.files, source: 'design',
        ip: String(body.client_ip || request.ip || ''),
        confirmOverwrite: body.confirm_overwrite === true, dnsRevision: String(body.dns_revision || ''),
      });
    } catch (error) {
      if (!error.status) request.log.error({ err: error }, 'Hosting publish failed');
      return sendError(reply, error);
    }
  });

  // Design: the site's status and versions.
  app.post('/api/design-auth/hosting/site', { config: { rateLimit: { max: 120, timeWindow: '10 minutes' } } }, async (request, reply) => {
    try {
      const user = await designUser(request);
      reply.header('Cache-Control', 'no-store');
      return await ownerSummary(user, request.body?.hostname);
    } catch (error) {
      return sendError(reply, error);
    }
  });
}
