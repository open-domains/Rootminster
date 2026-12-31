import { store } from '../core/store.js';

// Registration expiry for the main domains Rootminster hands out subdomains under. The date
// comes from the registry's public RDAP service, found through IANA's bootstrap file, and is
// stored on the Domain record (registrar_expires_at) so pages can show the time left without
// asking the registry each time. A daily job refreshes it; staff can also refresh it by hand.

export const IANA_RDAP_BOOTSTRAP = 'https://data.iana.org/rdap/dns.json';
const BOOTSTRAP_TTL = 24 * 60 * 60 * 1000;
const TIMEOUT = 15_000;
const HEADERS = { Accept: 'application/rdap+json, application/json', 'User-Agent': 'Rootminster domain expiry check' };

let bootstrapCache = null;

export function resetRdapBootstrapCache() {
  bootstrapCache = null;
}

// IANA's bootstrap file maps groups of TLDs to RDAP base URLs.
export function rdapBaseForTld(bootstrap, tld) {
  const wanted = String(tld || '').toLowerCase();
  for (const service of bootstrap?.services || []) {
    const [tlds, urls] = Array.isArray(service) ? service : [];
    if (!Array.isArray(tlds) || !tlds.some((value) => String(value).toLowerCase() === wanted)) continue;
    const base = (urls || []).find((url) => /^https:\/\//i.test(url)) || null;
    if (base) return base.endsWith('/') ? base : `${base}/`;
  }
  return null;
}

// The "expiration" event of an RDAP domain object, as an ISO string.
export function parseRdapExpiry(rdap) {
  const event = (rdap?.events || []).find((item) => String(item?.eventAction || '').toLowerCase() === 'expiration');
  const time = Date.parse(event?.eventDate);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

async function loadBootstrap(fetchImpl, now) {
  if (bootstrapCache && now - bootstrapCache.at < BOOTSTRAP_TTL) return bootstrapCache.data;
  const response = await fetchImpl(IANA_RDAP_BOOTSTRAP, { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT) });
  if (!response.ok) throw new Error(`IANA RDAP bootstrap returned ${response.status}`);
  const data = await response.json();
  bootstrapCache = { at: now, data };
  return data;
}

export async function lookupDomainExpiry(name, { fetchImpl = fetch, now = Date.now() } = {}) {
  const domain = String(name || '').trim().toLowerCase().replace(/\.$/, '');
  if (!/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(domain)) throw new Error('Not a valid domain name');
  const tld = domain.split('.').pop();
  const base = rdapBaseForTld(await loadBootstrap(fetchImpl, now), tld);
  if (!base) throw new Error(`The .${tld} registry has no RDAP service`);
  const response = await fetchImpl(new URL(`domain/${encodeURIComponent(domain)}`, base).toString(), { headers: HEADERS, signal: AbortSignal.timeout(TIMEOUT) });
  if (response.status === 404) throw new Error(`The .${tld} registry has no record of ${domain}`);
  if (!response.ok) throw new Error(`The .${tld} registry returned ${response.status}`);
  const expiresAt = parseRdapExpiry(await response.json());
  if (!expiresAt) throw new Error(`The .${tld} registry did not give an expiry date`);
  return expiresAt;
}

// Looks one domain up and saves the result. A failed lookup keeps the last known date.
export async function refreshDomainExpiry(entities, domain, { fetchImpl = fetch, now = Date.now() } = {}) {
  const checkedAt = new Date(now).toISOString();
  try {
    const expiresAt = await lookupDomainExpiry(domain.name, { fetchImpl, now });
    await entities.Domain.update(domain.id, { registrar_expires_at: expiresAt, expiry_checked_at: checkedAt, expiry_error: null });
    return { domain: domain.name, expires_at: expiresAt, changed: expiresAt !== domain.registrar_expires_at, error: null };
  } catch (error) {
    const message = String(error?.message || error).slice(0, 300);
    await entities.Domain.update(domain.id, { expiry_checked_at: checkedAt, expiry_error: message });
    return { domain: domain.name, expires_at: domain.registrar_expires_at || null, changed: false, error: message };
  }
}

export async function refreshAllDomainExpiry({ entities = null, fetchImpl = fetch, now = Date.now() } = {}) {
  const domainEntity = entities?.Domain || {
    list: () => store.list('Domain', 'name', 1000),
    update: (id, data) => store.update('Domain', id, data),
  };
  const domains = await domainEntity.list();
  const results = [];
  for (const domain of domains) {
    if (!domain?.name) continue;
    results.push(await refreshDomainExpiry({ Domain: domainEntity }, domain, { fetchImpl, now }));
  }
  return results;
}
