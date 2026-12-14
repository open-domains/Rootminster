// Google Consent Mode v2 defaults, set before any Google tag (Analytics or
// AdSense) loads.
//
// In the EEA, the UK and Switzerland, advertising signals start denied and are
// updated by Google's certified consent message (AdSense Privacy & messaging,
// IAB TCF v2.2). Elsewhere they start granted, as Google's own default.
// analytics_storage always follows the site's own Cookie Settings choice.

// EU member states, the other EEA countries, the UK and Switzerland.
export const CONSENT_REQUIRED_REGIONS = Object.freeze([
  'AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL',
  'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE', 'IS', 'LI', 'NO', 'GB', 'CH',
]);

const AD_SIGNALS = ['ad_storage', 'ad_user_data', 'ad_personalization'];

export function consentModeDefaults(analyticsAllowed) {
  const analytics_storage = analyticsAllowed ? 'granted' : 'denied';
  const signals = (value) => Object.fromEntries(AD_SIGNALS.map((key) => [key, value]));
  return [
    { ...signals('denied'), analytics_storage, region: [...CONSENT_REQUIRED_REGIONS], wait_for_update: 500 },
    { ...signals('granted'), analytics_storage },
  ];
}

export function ensureGtag() {
  window.dataLayer = window.dataLayer || [];
  window.gtag = window.gtag || function gtag() { window.dataLayer.push(arguments); };
  return window.gtag;
}

let initialized = false;

export function initializeConsentMode(analyticsAllowed) {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;
  const gtag = ensureGtag();
  for (const defaults of consentModeDefaults(analyticsAllowed)) gtag('consent', 'default', defaults);
}

export function updateAnalyticsConsent(analyticsAllowed) {
  if (typeof window === 'undefined') return;
  ensureGtag()('consent', 'update', { analytics_storage: analyticsAllowed ? 'granted' : 'denied' });
}
