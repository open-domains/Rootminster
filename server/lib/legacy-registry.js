// The legacy registry is the retired GitHub-based open-domains/register repo. A
// sync copies it into the legacy_domains table once, so every migration reads
// the same frozen data instead of a live file anyone with commit access can edit.
//
// Each row keeps the owner email from the domain file and, when a GitHub token
// is set, the numeric GitHub user ID of whoever opened the pull request that
// added the file. Users are matched on their linked GitHub account's ID first
// and their email second. PRs that cannot name the real owner give no ID:
// branches in the registry's own organisation (bulk imports), bots, and
// maintainers, who sometimes opened PRs on someone else's behalf.

import { findNamespaceConflict, syncOwnershipForNamespace } from './subdomain-ownership.js';

export const DEFAULT_REGISTRY_URL = 'https://raw.githubusercontent.com/open-domains/raw/refs/heads/main/scripts/raw/index.json';
export const DEFAULT_REGISTRY_REPO = 'open-domains/register';
const GITHUB_GRAPHQL = 'https://api.github.com/graphql';
const ADDING_CHANGES = new Set(['ADDED', 'RENAMED', 'COPIED']);
const MAINTAINER_ASSOCIATIONS = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);
const RECORD_TYPES = ['CNAME', 'A', 'AAAA', 'TXT', 'MX', 'NS'];
const PROXIABLE = new Set(['CNAME', 'A', 'AAAA']);
const MATCH_LIST_LIMIT = 200;

const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const lower = (value) => String(value || '').trim().toLowerCase();

export function domainFilename(entry) {
  return `${entry.subdomain}.${entry.domain}.json`;
}

export function extractRecords(record, proxied) {
  const results = [];
  if (!record) return results;
  for (const type of RECORD_TYPES) {
    if (!record[type]) continue;
    const values = Array.isArray(record[type]) ? record[type] : [record[type]];
    for (const value of values) results.push({ type, value, proxied: PROXIABLE.has(type) ? Boolean(proxied) : false });
  }
  return results;
}

// A GitHub login written in the domain file itself. Informational only: logins
// can be renamed and reused, so matching relies on the PR author's numeric ID.
function fileLogin(owner = {}) {
  const direct = owner.username || owner.github;
  const fromRepo = /^https?:\/\/github\.com\/([^/\s]+)/i.exec(String(owner.repo || direct || ''))?.[1];
  const login = fromRepo || direct;
  return login && /^[a-z\d](?:[a-z\d-]{0,38})$/i.test(String(login)) ? String(login) : null;
}

// Wildcard entries were never migrated, so they are left out.
export function normaliseIndex(entries) {
  if (!Array.isArray(entries)) throw failure('The legacy registry index is not a list', 502);
  const rows = new Map();
  for (const entry of entries) {
    if (!entry?.subdomain || !entry?.domain || String(entry.subdomain).startsWith('*.')) continue;
    const filename = domainFilename(entry).toLowerCase();
    rows.set(filename, {
      filename,
      subdomain: String(entry.subdomain).toLowerCase(),
      domain: String(entry.domain).toLowerCase(),
      owner_email: lower(entry.owner?.email) || null,
      owner_login: fileLogin(entry.owner),
      has_ns: Boolean(entry.record?.NS && extractRecords({ NS: entry.record.NS }).length),
      record: entry.record || {},
      proxied: Boolean(entry.proxied),
    });
  }
  return [...rows.values()];
}

// Maps each domain file to the author of the latest merged PR that added it.
// A later PR that cannot name the owner clears an earlier author.
export function authorsFromPulls(pulls, repoOwner) {
  const authors = new Map();
  const ordered = [...pulls].sort((a, b) => String(a.mergedAt).localeCompare(String(b.mergedAt)));
  for (const pull of ordered) {
    const author = pull.author;
    const trusted = author?.__typename === 'User' && author.databaseId
      && lower(pull.headRepositoryOwner?.login) !== lower(repoOwner)
      && !MAINTAINER_ASSOCIATIONS.has(pull.authorAssociation);
    for (const file of pull.files?.nodes || []) {
      const path = String(file.path || '');
      if (!ADDING_CHANGES.has(file.changeType) || !path.startsWith('domains/') || !path.endsWith('.json')) continue;
      const filename = path.slice('domains/'.length).toLowerCase();
      authors.set(filename, trusted
        ? { github_user_id: String(author.databaseId), github_login: author.login, pr_number: pull.number }
        : { github_user_id: null, github_login: null, pr_number: pull.number });
    }
  }
  return authors;
}

const PULLS_QUERY = `query($owner: String!, $name: String!, $after: String, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: $first, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        number mergedAt authorAssociation
        author { __typename login ... on User { databaseId } }
        headRepositoryOwner { login }
        files(first: 100) { nodes { path changeType } }
      }
    }
  }
}`;

export function parseRepo(value) {
  const match = /^([a-z\d][a-z\d-]*)\/([\w.-]+)$/i.exec(String(value || '').trim());
  if (!match) throw failure('Legacy registry repository must look like owner/name');
  return { owner: match[1], name: match[2] };
}

const PAGE_SIZES = [25, 10, 5];
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// GitHub's GraphQL API times out (502, or an error saying so) on heavy pages,
// and listing files for many PRs is heavy. A failed page is retried with
// fewer PRs, down to 5, before the sync gives up.
export async function fetchMergedPulls({ repo, token, fetchImpl = fetch, maxPages = 1000, wait = sleep, onProgress = () => {} }) {
  const { owner, name } = parseRepo(repo);
  const pulls = [];
  let after = null;
  let total = null;
  for (let page = 0; page < maxPages; page += 1) {
    let result = null;
    let lastReason = '';
    for (let attempt = 0; attempt < PAGE_SIZES.length * 2 && !result; attempt += 1) {
      const first = PAGE_SIZES[Math.min(Math.floor(attempt / 2), PAGE_SIZES.length - 1)];
      let response;
      try {
        response = await fetchImpl(GITHUB_GRAPHQL, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'User-Agent': 'Rootminster-V2' },
          body: JSON.stringify({ query: PULLS_QUERY, variables: { owner, name, after, first } }),
        });
      } catch (error) {
        lastReason = error.message || 'network error';
        await wait(1000 * (attempt + 1));
        continue;
      }
      const body = await response.json().catch(() => ({}));
      const reason = body.errors?.[0]?.message || body.message || `HTTP ${response.status}`;
      if (response.ok && !body.errors?.length && body.data?.repository) { result = body.data.repository.pullRequests; break; }
      lastReason = reason;
      const timedOut = RETRYABLE_STATUS.has(response.status) || /timeout|something went wrong/i.test(reason);
      if (!timedOut) {
        const status = response.status === 401 ? 'The GitHub token was refused' : `GitHub could not list the registry's pull requests: ${reason}`;
        throw failure(status, 502);
      }
      await wait(1000 * (attempt + 1));
    }
    if (!result) throw failure(`GitHub kept timing out while listing the registry's pull requests (${lastReason}). Try the sync again later.`, 502);
    const { nodes = [], pageInfo, totalCount } = result;
    if (typeof totalCount === 'number') total = totalCount;
    pulls.push(...nodes);
    onProgress({ read: pulls.length, total });
    if (!pageInfo?.hasNextPage) return pulls;
    after = pageInfo.endCursor;
  }
  throw failure('The registry has too many pull requests to read', 502);
}

export async function fetchRegistryIndex(url, fetchImpl = fetch) {
  const response = await fetchImpl(url || DEFAULT_REGISTRY_URL, { headers: { 'User-Agent': 'OpenDomains-Platform' } });
  if (!response.ok) throw failure('Failed to fetch the legacy registry index', 502);
  return response.json();
}

export function registrySettings(github = {}) {
  return {
    url: github.registry_url || DEFAULT_REGISTRY_URL,
    repo: github.registry_repo || DEFAULT_REGISTRY_REPO,
    token: github.registry_token || '',
  };
}

// Replaces the legacy_domains table with the registry as it is now. The
// downloads finish before the write transaction starts.
export async function syncLegacyRegistry({ db, settings, fetchImpl = fetch, wait, onProgress }) {
  const rows = normaliseIndex(await fetchRegistryIndex(settings.url, fetchImpl));
  if (!rows.length) throw failure('The legacy registry index is empty', 502);
  const withIds = Boolean(settings.token);
  const authors = withIds
    ? authorsFromPulls(await fetchMergedPulls({ repo: settings.repo, token: settings.token, fetchImpl, wait, onProgress }), parseRepo(settings.repo).owner)
    : new Map();
  const records = rows.map((row) => ({ ...row, ...(authors.get(row.filename) || { github_user_id: null, github_login: null, pr_number: null }) }));
  await db.transaction(async (client) => {
    await client.query('DELETE FROM legacy_domains');
    await client.query(
      `INSERT INTO legacy_domains (filename, subdomain, domain, owner_email, owner_login, github_user_id, github_login, pr_number, has_ns, record, proxied)
       SELECT filename, subdomain, domain, owner_email, owner_login, github_user_id, github_login, pr_number, has_ns, record, proxied
       FROM jsonb_to_recordset($1::jsonb) AS r(filename text, subdomain text, domain text, owner_email text, owner_login text,
         github_user_id text, github_login text, pr_number integer, has_ns boolean, record jsonb, proxied boolean)`,
      [JSON.stringify(records)],
    );
  });
  return {
    entries: records.length,
    with_github_id: records.filter((row) => row.github_user_id).length,
    email_only: records.filter((row) => !row.github_user_id && row.owner_email).length,
    unmatchable: records.filter((row) => !row.github_user_id && !row.owner_email).length,
    ns_entries: records.filter((row) => row.has_ns).length,
    github_ids_included: withIds,
  };
}

export async function legacyRegistryStatus(db) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS entries, count(github_user_id)::int AS with_github_id,
       count(*) FILTER (WHERE has_ns)::int AS ns_entries, max(synced_at) AS synced_at
     FROM legacy_domains`);
  return rows[0] || { entries: 0, with_github_id: 0, ns_entries: 0, synced_at: null };
}

export async function linkedGithubId(db, userId) {
  const { rows } = await db.query("SELECT provider_user_id FROM user_identities WHERE user_id = $1 AND provider = 'github'", [userId]);
  return rows[0]?.provider_user_id || null;
}

// The one matcher every migration uses. Each row says what it matched on.
export async function findLegacyEntries(db, { githubIds = [], emails = [], logins = [] }) {
  const ids = [...new Set(githubIds.filter(Boolean).map(String))];
  const mails = [...new Set(emails.map(lower).filter(Boolean))];
  const names = [...new Set(logins.map(lower).filter(Boolean))];
  if (!ids.length && !mails.length && !names.length) return [];
  const { rows } = await db.query(
    `SELECT * FROM legacy_domains
     WHERE github_user_id = ANY($1::text[]) OR lower(owner_email) = ANY($2::text[])
       OR lower(github_login) = ANY($3::text[]) OR lower(owner_login) = ANY($3::text[])
     ORDER BY filename`,
    [ids, mails, names],
  );
  return rows.map((row) => ({
    ...row,
    matched_by: ids.includes(row.github_user_id) ? 'github_id'
      : mails.includes(lower(row.owner_email)) ? 'email' : 'github_login',
  }));
}

// Parses what staff typed in the admin migration: an email or a GitHub login.
export function parseLegacyLookup(value) {
  const text = String(value || '').trim();
  if (!text) return { emails: [], logins: [] };
  if (text.includes('@') && !text.startsWith('@')) return { emails: [text], logins: [] };
  return { emails: [], logins: [text.replace(/^@/, '')] };
}

// Claims matched entries for one user: creates or adopts their DNS records and
// skips names another account already holds. Legacy donor status needs an NS
// entry that was not blocked by another account's ownership.
export async function claimLegacyEntries(platform, owner, entries) {
  const entities = platform.asServiceRole.entities;
  const domains = await entities.Domain.filter({ status: 'active' });
  const domainMap = Object.fromEntries(domains.map((domain) => [domain.name, domain]));
  let imported = 0;
  let skipped = 0;
  let donorEligible = false;
  const details = [];
  for (const entry of entries) {
    const fullName = `${entry.subdomain}.${entry.domain}`;
    const conflict = await findNamespaceConflict(entities, owner, fullName, { zoneName: entry.domain });
    if (conflict) {
      details.push({ full_name: fullName, status: 'skipped', reason: 'Owned by another account' });
      skipped += 1;
      continue;
    }
    if (entry.has_ns) donorEligible = true;
    const domain = domainMap[entry.domain];
    if (!domain) {
      details.push({ full_name: fullName, status: 'skipped', reason: `Domain ${entry.domain} not on this platform` });
      skipped += 1;
      continue;
    }
    const records = extractRecords(entry.record, entry.proxied);
    if (!records.length) {
      details.push({ full_name: fullName, status: 'skipped', reason: 'No supported record types found' });
      skipped += 1;
      continue;
    }
    let shouldSyncOwnership = false;
    for (const rec of records) {
      const existing = await entities.DnsRecord.filter({ name: fullName, record_type: rec.type, zone_id: domain.zone_id });
      const dnsRecord = existing.find((row) => row.content === rec.value) || existing[0] || null;
      if (dnsRecord?.managed && dnsRecord.owner_email) {
        if (dnsRecord.owner_id === owner.id || dnsRecord.owner_email === owner.email) shouldSyncOwnership = true;
        details.push({ full_name: fullName, type: rec.type, status: 'skipped', reason: 'Already managed' });
        skipped += 1;
        continue;
      }
      if (dnsRecord) {
        await entities.DnsRecord.update(dnsRecord.id, { managed: true, owner_email: owner.email, owner_id: owner.id, status: 'active' });
      } else {
        await entities.DnsRecord.create({
          zone_id: domain.zone_id, zone_name: entry.domain, record_type: rec.type, name: fullName, subdomain: entry.subdomain,
          content: rec.value, proxied: rec.proxied, ttl: 3600, managed: true, owner_email: owner.email, owner_id: owner.id,
          status: 'active', last_synced: new Date().toISOString(),
        });
      }
      shouldSyncOwnership = true;
      details.push({ full_name: fullName, type: rec.type, value: rec.value, status: 'imported' });
      imported += 1;
    }
    if (shouldSyncOwnership) {
      await syncOwnershipForNamespace(platform, { owner, fullName, zone: { name: entry.domain, zone_id: domain.zone_id } });
    }
  }
  return { found: entries.length, imported, skipped, details, donor_eligible: donorEligible };
}

export async function grantLegacyDonor(platform, user, { giveDonorRole }) {
  if (user.legacy_donor) return false;
  await platform.asServiceRole.entities.User.update(user.id, { legacy_donor: true, ns_unlocked: true });
  await giveDonorRole(user.id);
  return true;
}

// Every user with a linked GitHub account, checked against the registry by
// GitHub ID. A domain counts as claimable when no managed record holds its
// name yet. Returns the users that have claimable domains or donor status due.
export async function planBulkLegacyMatches(db) {
  const { rows } = await db.query(
    `SELECT u.id AS user_id, u.email, u.ns_unlocked, u.legacy_donor, i.display_name AS github_login,
       l.filename, l.subdomain, l.domain, l.has_ns,
       (SELECT r.data->>'owner_id' FROM entity_records r
        WHERE r.entity_type = 'DnsRecord' AND lower(r.data->>'name') = lower(l.subdomain || '.' || l.domain)
          AND r.data->>'managed' = 'true' AND coalesce(r.data->>'owner_email', '') <> ''
        LIMIT 1) AS managed_by
     FROM user_identities i
     JOIN users u ON u.id = i.user_id
     JOIN legacy_domains l ON l.github_user_id = i.provider_user_id
     WHERE i.provider = 'github' AND u.status = 'active'
     ORDER BY u.email, l.filename`);
  const { rows: [{ linked }] } = await db.query("SELECT count(*)::int AS linked FROM user_identities WHERE provider = 'github'");
  const users = new Map();
  for (const row of rows) {
    const user = users.get(row.user_id) || {
      user_id: row.user_id, email: row.email, github_login: row.github_login, ns_unlocked: row.ns_unlocked,
      legacy_donor: row.legacy_donor, claimable: [], already_theirs: [], held_by_others: [], donor_due: false,
    };
    const name = `${row.subdomain}.${row.domain}`;
    if (!row.managed_by) user.claimable.push(name);
    else if (row.managed_by === row.user_id) user.already_theirs.push(name);
    else user.held_by_others.push(name);
    if (row.has_ns && !row.legacy_donor && (!row.managed_by || row.managed_by === row.user_id)) user.donor_due = true;
    users.set(row.user_id, user);
  }
  const matched = [...users.values()];
  const actionable = matched.filter((user) => user.claimable.length || user.donor_due);
  return {
    linked_github_users: linked,
    users_with_registry_domains: matched.length,
    users_to_update: actionable.length,
    domains_claimable: actionable.reduce((sum, user) => sum + user.claimable.length, 0),
    domains_already_theirs: matched.reduce((sum, user) => sum + user.already_theirs.length, 0),
    domains_held_by_others: matched.reduce((sum, user) => sum + user.held_by_others.length, 0),
    donors_to_grant: actionable.filter((user) => user.donor_due).length,
    users: actionable,
  };
}

export function bulkSummary(plan) {
  const { users, ...counts } = plan;
  return {
    ...counts,
    matches: users.slice(0, MATCH_LIST_LIMIT).map((user) => ({
      email: user.email, github_login: user.github_login, claimable: user.claimable, held_by_others: user.held_by_others, donor_due: user.donor_due,
    })),
    matches_truncated: users.length > MATCH_LIST_LIMIT,
  };
}

export const LEGACY_LIST_FILTERS = Object.freeze(['all', 'github_id', 'email_only', 'ns', 'on_platform', 'not_on_platform', 'linked_unclaimed']);
const LIST_FILTER_SQL = {
  all: 'TRUE',
  github_id: 'l.github_user_id IS NOT NULL',
  email_only: 'l.github_user_id IS NULL',
  ns: 'l.has_ns',
  on_platform: 'held.owner_email IS NOT NULL',
  not_on_platform: 'held.owner_email IS NULL',
  linked_unclaimed: 'lu.id IS NOT NULL AND held.owner_email IS NULL',
};

// Staff browser for the stored registry. Each row also says which user has the
// matching GitHub account linked and who holds the name here now, if anyone.
export async function listLegacyEntries(db, { q = '', filter = 'all', page = 1, page_size: pageSize = 50 } = {}) {
  const where = LIST_FILTER_SQL[filter];
  if (!where) throw failure('Unknown filter');
  const size = Math.min(Math.max(Number.parseInt(pageSize, 10) || 50, 1), 200);
  const current = Math.max(Number.parseInt(page, 10) || 1, 1);
  const search = String(q || '').trim().toLowerCase().slice(0, 200).replace(/[\\%_]/g, (char) => `\\${char}`);
  const { rows } = await db.query(
    `SELECT l.filename, l.subdomain, l.domain, l.owner_email, l.owner_login, l.github_user_id, l.github_login,
       l.pr_number, l.has_ns, l.record, l.proxied, l.synced_at,
       lu.id AS linked_user_id, lu.email AS linked_user_email,
       held.owner_email AS held_by_email, held.owner_id AS held_by_id,
       count(*) OVER () AS total
     FROM legacy_domains l
     LEFT JOIN user_identities i ON i.provider = 'github' AND i.provider_user_id = l.github_user_id
     LEFT JOIN users lu ON lu.id = i.user_id
     LEFT JOIN LATERAL (
       SELECT r.data->>'owner_email' AS owner_email, r.data->>'owner_id' AS owner_id FROM entity_records r
       WHERE r.entity_type = 'DnsRecord' AND lower(r.data->>'name') = lower(l.subdomain || '.' || l.domain)
         AND r.data->>'managed' = 'true' AND coalesce(r.data->>'owner_email', '') <> ''
       LIMIT 1
     ) held ON TRUE
     WHERE ($1 = '' OR (l.subdomain || '.' || l.domain) LIKE '%' || $1 || '%' OR lower(coalesce(l.owner_email, '')) LIKE '%' || $1 || '%'
       OR lower(coalesce(l.github_login, '')) LIKE '%' || $1 || '%' OR lower(coalesce(l.owner_login, '')) LIKE '%' || $1 || '%'
       OR l.github_user_id = $1)
       AND ${where}
     ORDER BY l.domain, l.subdomain
     LIMIT $2 OFFSET $3`,
    [search, size, (current - 1) * size],
  );
  return {
    page: current,
    page_size: size,
    total: Number(rows[0]?.total || 0),
    entries: rows.map(({ total: _total, ...row }) => ({ ...row, full_name: `${row.subdomain}.${row.domain}`, records: extractRecords(row.record, row.proxied) })),
  };
}
