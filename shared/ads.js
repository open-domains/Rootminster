// Google AdSense placement rules shared by the server (which adds the loader to
// the page head) and the client (which renders ad units).

export const DEFAULT_ADSENSE_CLIENT = 'ca-pub-3119327652471615';
export const ADSENSE_SCRIPT_ORIGIN = 'https://pagead2.googlesyndication.com';
export const ADSENSE_ACCOUNT_META_NAME = 'google-adsense-account';
export const AD_PLACEMENTS = Object.freeze(['in_article', 'article_end', 'index']);

const CLIENT_PATTERN = /^ca-pub-\d{10,20}$/;
const SLOT_PATTERN = /^\d{6,20}$/;

// Ads only run on article content and the article indexes. The homepage, the
// product, sign-in, dashboard, legal, tool and showcase pages stay ad-free.
const AD_PATHS = /^\/(?:guides|blog)(?:\/[a-z0-9-]+)*$/;

export function normalizeAdPath(pathname = '/') {
  return String(pathname || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
}

export function adsAllowedOnPath(pathname) {
  return AD_PATHS.test(normalizeAdPath(pathname));
}

// Signed-in admins and staff never see ads, so their own visits cannot create
// invalid impressions or accidental clicks.
export function adsAllowedForUser(user) {
  return !['admin', 'staff'].includes(user?.role);
}

export function adsenseScriptUrl(client) {
  return `${ADSENSE_SCRIPT_ORIGIN}/pagead/js/adsbygoogle.js?client=${encodeURIComponent(client)}`;
}

// The publisher ID for the google-adsense-account meta tag: the module's when
// valid, otherwise the account that public/ads.txt names.
export function adsenseAccount(settings = {}) {
  const client = String(settings.publisher_id || '').trim();
  return CLIENT_PATTERN.test(client) ? client : DEFAULT_ADSENSE_CLIENT;
}

// Turns the stored module settings into the public ads config. Placeholder or
// malformed slot IDs are dropped so no unit ever requests an ad with a fake ID.
export function publicAdsConfig(settings = {}) {
  const client = String(settings.publisher_id || '').trim();
  if (!settings.enabled || !CLIENT_PATTERN.test(client)) return { enabled: false };
  const slots = {};
  for (const placement of AD_PLACEMENTS) {
    const slot = String(settings[`${placement}_slot`] || '').trim();
    if (SLOT_PATTERN.test(slot) && !/^(\d)\1+$/.test(slot)) slots[placement] = slot;
  }
  return { enabled: true, client, slots };
}
