import { randomBytes } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { ROOT_ELEMENT, loadPrerenderedPages } from './core/prerendered-pages.js';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import rawBody from 'fastify-raw-body';
import { assertProductionConfiguration, config } from './core/config.js';
import { pool } from './core/database.js';
import { authenticateRequest, registerAuthRoutes } from './routes/auth.js';
import { registerEntityRoutes } from './routes/entity-routes.js';
import { registerFunctionRoutes } from './core/function-runner.js';
import { registerMcpRoutes } from './routes/mcp.js';
import { shouldServeSpaFallback } from './core/static-fallback.js';
import { isKnownAppPath, publicSitemapEntries, resolveSeo } from '../shared/seo.js';
import { articleStructuredData, structuredDataScript } from '../shared/authors.js';
import { ADSENSE_ACCOUNT_META_NAME, DEFAULT_ADSENSE_CLIENT, adsAllowedForUser, adsenseAccount, adsAllowedOnPath, adsenseScriptUrl, publicAdsConfig } from '../shared/ads.js';
import { registerSetupRoutes } from './routes/setup.js';
import { registerDiscordRoutes } from './integrations/discord.js';
import { registerPublicApiRoutes } from './routes/public-api.js';
import { getModuleConfig, registerModuleSettingsRoutes } from './core/module-settings.js';
import { registerDesignRoutes } from './routes/design.js';
import { registerHostingServiceRoutes } from './routes/hosting-service.js';
import { resolvePublicBranding } from './lib/public-branding.js';
import { CSP_NONCE_PLACEHOLDER, contentSecurityPolicy } from './core/csp.js';
import { captureServerException, closeServerGlitchTip, configureServerGlitchTip, registerGlitchTipRoutes } from './integrations/glitchtip.js';
import { backupRestoreInProgress } from './lib/backup-service.js';
import { registerBackupRoutes } from './routes/backup-routes.js';
import { registerTermsRoutes } from './routes/terms-routes.js';
import { registerAccountDeletionRoutes } from './routes/account-deletion-routes.js';
import { registerPasskeyRoutes } from './routes/passkeys.js';
import { registerImpersonationRoutes } from './routes/impersonation-routes.js';
import { registerDockerManagerRoutes } from './integrations/docker-manager.js';
import { registerObserverRoutes } from './integrations/observer.js';
import { registerContactRoutes } from './routes/contact-routes.js';
import { registerDomainProviderRoutes } from './routes/domain-provider-routes.js';

assertProductionConfiguration();

const app = Fastify({
  logger: {
    level: process.env.LOG_LEVEL || 'info',
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: request.url,
          host: request.host,
          remoteAddress: request.ip,
          remotePort: request.socket?.remotePort,
        };
      },
    },
  },
  trustProxy: config.trustProxy,
  bodyLimit: 1_048_576,
});

try {
  await configureServerGlitchTip(await getModuleConfig('glitchtip'));
} catch (error) {
  app.log.error({ err: error }, 'GlitchTip monitoring could not start');
}

await app.register(cookie);
// Runs before helmet so the policy header and the page share one nonce.
app.addHook('onRequest', async (_request, reply) => {
  reply.raw.cspNonce = randomBytes(16).toString('base64');
});
await app.register(helmet, {
  contentSecurityPolicy: {
    directives: contentSecurityPolicy,
  },
});
await app.register(rateLimit, {
  max: 300,
  timeWindow: '1 minute',
  errorResponseBuilder: (_request, context) => ({
    error: {
      code: 'rate_limit_exceeded',
      message: `Too many requests. Try again in ${context.after}.`,
    },
  }),
});
await app.register(rawBody, { field: 'rawBody', global: false, encoding: 'utf8', runFirst: true });
app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_request, body, done) => {
  try {
    done(null, Object.fromEntries(new URLSearchParams(body)));
  } catch (error) {
    done(error);
  }
});

app.addHook('onRequest', async (request, reply) => {
  if (backupRestoreInProgress() && request.url.split('?')[0] !== '/api/health') {
    return reply.header('Retry-After', '60').code(503).send({ error: 'Rootminster is restoring a database backup' });
  }
});

const applicationOrigin = new URL(config.appUrl).origin;
app.addHook('preHandler', async (request, reply) => {
  if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return;
  if (!request.cookies?.[config.cookieName]) return;
  if (request.url === '/api/webhooks/stripe') return;
  if (request.method === 'POST' && request.url.split('?')[0] === '/api/auth/logout') return;
  if (request.method === 'POST' && ['/oauth/authorize', '/api/design-auth/authorize', '/api/hosting-auth/authorize'].includes(request.url.split('?')[0])) return;
  const origin = request.headers.origin;
  if (!origin || origin !== applicationOrigin) {
    return reply.code(403).send({ error: 'Cross-origin request rejected' });
  }
});

app.get('/api/health', async (_request, reply) => {
  try {
    await pool.query('SELECT 1');
    return { status: 'ok', database: 'connected' };
  } catch {
    return reply.code(503).send({ status: 'degraded', database: 'unavailable' });
  }
});

app.get('/api/config', async () => {
  const [donations, google, github, discordOauth, discord, branding, glitchtip, socialSignupOnly, adsense, hosting] = await Promise.all([
    getModuleConfig('donations'), getModuleConfig('google_oauth'), getModuleConfig('github_oauth'), getModuleConfig('discord_oauth'), getModuleConfig('discord_bot'),
    getModuleConfig('branding'), getModuleConfig('glitchtip'), getModuleConfig('social_signup_only'), getModuleConfig('adsense'), getModuleConfig('hosting_service'),
  ]);
  const publicBranding = resolvePublicBranding(branding, { discordInviteUrl: config.discordInviteUrl });
  return {
    features: { donations: donations.enabled, nsRequiresDonation: donations.enabled, passwordSignup: !socialSignupOnly.enabled },
    oauth: { google: Boolean(google.enabled && google.client_id && google.client_secret), github: Boolean(github.enabled && github.client_id && github.client_secret), discord: Boolean(discordOauth.enabled && discordOauth.client_id && discordOauth.client_secret) },
    discordBot: Boolean(discord.enabled && discord.application_id && discord.public_key && discord.bot_token),
    glitchtip: glitchtip.enabled && glitchtip.dsn ? {
      enabled: true,
      dsn: glitchtip.dsn,
      environment: glitchtip.environment || (config.production ? 'production' : 'development'),
      errorSampleRate: Math.max(0, Math.min(Number(glitchtip.error_sample_rate) || 0, 1)),
      traceSampleRate: Math.max(0, Math.min(Number(glitchtip.trace_sample_rate) || 0, 1)),
      tunnel: '/api/observability/envelope',
    } : { enabled: false },
    branding: publicBranding,
    ads: publicAdsConfig(adsense),
    // Only the public dashboard link: the hosting server's address is never sent to browsers.
    hosting: hosting.enabled && hosting.base_url ? { enabled: true, url: hosting.base_url } : { enabled: false },
  };
});

await registerImpersonationRoutes(app);
await registerAuthRoutes(app);
await registerPasskeyRoutes(app);
await registerSetupRoutes(app);
await registerDiscordRoutes(app);
await registerPublicApiRoutes(app);
await registerModuleSettingsRoutes(app);
await registerDockerManagerRoutes(app);
await registerObserverRoutes(app);
await registerContactRoutes(app);
await registerDomainProviderRoutes(app);
await registerDesignRoutes(app);
await registerHostingServiceRoutes(app);
await registerBackupRoutes(app);
await registerTermsRoutes(app);
await registerAccountDeletionRoutes(app);
await registerGlitchTipRoutes(app);
await registerEntityRoutes(app);
await registerFunctionRoutes(app);
await registerMcpRoutes(app);

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, '..', 'dist');
let hasDist = false;
try {
  await access(join(dist, 'index.html'));
  hasDist = true;
} catch {}

if (hasDist) {
  const indexTemplate = await readFile(join(dist, 'index.html'), 'utf8');
  const prerendered = await loadPrerenderedPages(join(dist, 'prerender'));
  const escapeHtml = (value) => String(value).replace(/[&<>\"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]));
  const adsTags = async (pathname, request) => {
    try {
      const settings = await getModuleConfig('adsense');
      const ads = publicAdsConfig(settings);
      // The account meta tag goes on every page, even with ads switched off, so
      // AdSense can verify the site from the homepage; it serves no ads.
      const tags = [`<meta name="${ADSENSE_ACCOUNT_META_NAME}" content="${escapeHtml(adsenseAccount(settings))}">`];
      if (!ads.enabled || !adsAllowedOnPath(pathname)) return tags;
      // Signed-in staff and admins (or anyone impersonating a user) never get
      // the loader, so Auto ads cannot reach them either.
      if (request.cookies?.[config.cookieName]) {
        const user = await authenticateRequest(request, { allowMfaPending: true }).catch(() => null);
        if (user && (!adsAllowedForUser(user) || user.impersonation)) return tags;
      }
      // Loaded once in the head of ad pages; the client loads it on demand when
      // someone navigates in from another page.
      return [...tags, `<script async src="${escapeHtml(adsenseScriptUrl(ads.client))}" crossorigin="anonymous" nonce="${CSP_NONCE_PLACEHOLDER}"></script>`];
    } catch {
      return [`<meta name="${ADSENSE_ACCOUNT_META_NAME}" content="${DEFAULT_ADSENSE_CLIENT}">`];
    }
  };
  const renderIndex = async (request, reply) => {
    const pathname = new URL(request.url, config.appUrl).pathname;
    const seo = resolveSeo(pathname, config.appUrl);
    const tags = [
      `<title>${escapeHtml(seo.title)}</title>`,
      `<meta name="description" content="${escapeHtml(seo.description)}">`,
      `<meta name="robots" content="${escapeHtml(seo.robots)}">`,
      `<link rel="canonical" href="${escapeHtml(seo.canonical)}">`,
      '<link rel="icon" type="image/png" href="/open-domains-icon.png">',
      '<link rel="apple-touch-icon" href="/open-domains-icon.png">',
      `<meta property="og:site_name" content="${escapeHtml(seo.siteName)}">`,
      `<meta property="og:type" content="${escapeHtml(seo.type)}">`,
      `<meta property="og:title" content="${escapeHtml(seo.title)}">`,
      `<meta property="og:description" content="${escapeHtml(seo.description)}">`,
      `<meta property="og:url" content="${escapeHtml(seo.canonical)}">`,
      `<meta property="og:image" content="${escapeHtml(seo.image)}">`,
      '<meta name="twitter:card" content="summary_large_image">',
      `<meta name="twitter:title" content="${escapeHtml(seo.title)}">`,
      `<meta name="twitter:description" content="${escapeHtml(seo.description)}">`,
      `<meta name="twitter:image" content="${escapeHtml(seo.image)}">`,
      structuredDataScript(articleStructuredData(seo, config.appUrl)),
      ...(await adsTags(pathname, request)),
    ].filter(Boolean).join('\n    ');
    return indexTemplate
      .replace('<!--rootminster-meta-->', tags)
      .replace(ROOT_ELEMENT, (match) => `${match.slice(0, -'</div>'.length)}${prerendered.get(seo.path) || ''}</div>`)
      .replaceAll(CSP_NONCE_PLACEHOLDER, reply.raw.cspNonce || '');
  };

  app.get('/robots.txt', async (_request, reply) => reply
    .type('text/plain; charset=utf-8')
    .send(`User-agent: *\nAllow: /\nSitemap: ${new URL('/sitemap.xml', config.appUrl).href}\n`));

  app.get('/sitemap.xml', async (_request, reply) => {
    const urls = publicSitemapEntries(config.appUrl).map(({ loc, lastmod }) => `  <url><loc>${escapeHtml(loc)}</loc>${lastmod ? `<lastmod>${escapeHtml(lastmod)}</lastmod>` : ''}</url>`).join('\n');
    return reply.type('application/xml; charset=utf-8').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`);
  });

  await app.register(fastifyStatic, {
    root: dist,
    wildcard: false,
    etag: true,
    index: false,
    // index.html is a template; it is only ever sent through renderIndex.
    allowedPath: (pathName) => pathName !== '/index.html',
  });

  app.get('/', async (request, reply) => reply.type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(await renderIndex(request, reply)));

  app.setNotFoundHandler(async (request, reply) => {
    if (!shouldServeSpaFallback(request.url)) {
      return reply.header('Cache-Control', 'no-store').code(404).send({ error: 'Not found' });
    }
    // Unknown paths still get the app (so it can show its Page Not Found
    // screen) but with a real 404 status instead of a soft 404.
    const status = isKnownAppPath(new URL(request.url, config.appUrl).pathname) ? 200 : 404;
    return reply.code(status).type('text/html; charset=utf-8').header('Cache-Control', 'no-store').send(await renderIndex(request, reply));
  });
}

app.setErrorHandler((error, request, reply) => {
  request.log.error(error);
  const status = Number(error.statusCode || error.status || 500);
  const responseStatus = status >= 400 && status < 600 ? status : 500;
  if (responseStatus >= 500) {
    captureServerException(error, {
      method: request.method,
      route: request.routeOptions?.url || request.url.split('?')[0],
      requestId: request.id,
    });
  }
  reply.header('Cache-Control', 'no-store').code(responseStatus).send({
    error: status >= 500 && config.production ? 'Internal server error' : error.message,
  });
});

const shutdown = async () => {
  await app.close();
  await closeServerGlitchTip();
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

await app.listen({ host: config.host, port: config.port });
