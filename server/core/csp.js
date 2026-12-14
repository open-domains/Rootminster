// Each HTML response gets a fresh nonce. The built index.html carries this
// placeholder on its script and preload tags (vite.config.js html.cspNonce) and
// the server swaps it for the request's nonce before sending the page.
export const CSP_NONCE_PLACEHOLDER = '__ROOTMINSTER_CSP_NONCE__';

// Google AdSense only supports a strict, nonce-based script policy because the
// hosts its scripts load from change over time. With 'strict-dynamic', scripts
// carrying the nonce (our bundle) may load further scripts (analytics,
// Turnstile, AdSense and its consent message); host lists and 'unsafe-inline'
// below are only fallbacks for browsers without CSP level 3 support.
// https://support.google.com/adsense/answer/16283098
const scriptNonce = (_request, response) => `'nonce-${response.cspNonce}'`;

// Hosts used by AdSense ads, ad-quality checks and Google's consent message
// (Privacy & messaging). Ad creatives render inside these frames, so their own
// resources are governed by the frame, not by this page's policy.
export const AD_SOURCES = Object.freeze([
  'https://*.googlesyndication.com',
  'https://*.doubleclick.net',
  'https://*.google.com',
  'https://*.googleadservices.com',
  'https://*.adtrafficquality.google',
  'https://*.gstatic.com',
]);

export const contentSecurityPolicy = Object.freeze({
  defaultSrc: ["'self'"],
  scriptSrc: [
    scriptNonce,
    "'strict-dynamic'",
    "'unsafe-inline'",
    "'unsafe-eval'",
    "'self'",
    'https:',
  ],
  scriptSrcAttr: ["'none'"],
  styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
  fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
  imgSrc: [
    "'self'",
    'data:',
    'blob:',
    'https://media.rootminster.com',
    'https://flagcdn.com',
    'https://www.google-analytics.com',
    'https://*.google-analytics.com',
    ...AD_SOURCES,
  ],
  connectSrc: [
    "'self'",
    'https://analytics.open-domains.com',
    'https://www.google-analytics.com',
    'https://*.google-analytics.com',
    'https://*.analytics.google.com',
    'https://challenges.cloudflare.com',
    ...AD_SOURCES,
  ],
  frameSrc: ['https://challenges.cloudflare.com', ...AD_SOURCES],
  frameAncestors: ["'none'"],
  baseUri: ["'self'"],
  formAction: ["'self'"],
  objectSrc: ["'none'"],
});
