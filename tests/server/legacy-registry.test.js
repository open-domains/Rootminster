import assert from 'node:assert/strict';
import test from 'node:test';
import {
  authorsFromPulls,
  claimLegacyEntries,
  extractRecords,
  fetchMergedPulls,
  findLegacyEntries,
  listLegacyEntries,
  normaliseIndex,
  parseLegacyLookup,
  parseRepo,
  planBulkLegacyMatches,
  syncLegacyRegistry,
} from '../../server/lib/legacy-registry.js';

const INDEX = [
  { subdomain: 'alice', domain: 'is-cool.dev', owner: { email: 'Alice@Example.com', repo: 'https://github.com/alice-gh/site' }, record: { CNAME: 'alice.github.io' }, proxied: true },
  { subdomain: 'bob', domain: 'is-cool.dev', owner: { email: 'bob@example.com', username: 'bobby' }, record: { NS: ['ns1.host.test', 'ns2.host.test'] } },
  { subdomain: '*.wild', domain: 'is-cool.dev', owner: { email: 'wild@example.com' }, record: { A: '192.0.2.1' } },
  { subdomain: 'nomail', domain: 'is-local.org', owner: { repo: 'https://github.com/nomail' }, record: { A: ['192.0.2.2'] } },
];

const pull = (number, mergedAt, author, files, extra = {}) => ({
  number, mergedAt, authorAssociation: 'CONTRIBUTOR',
  author: author && { __typename: 'User', login: author.login, databaseId: author.id },
  headRepositoryOwner: { login: author?.login || 'someone' },
  files: { nodes: files.map((path) => ({ path, changeType: 'ADDED' })) },
  ...extra,
});

test('normaliseIndex keeps owner details, flags NS and drops wildcard entries', () => {
  const rows = normaliseIndex(INDEX);
  assert.deepEqual(rows.map((row) => row.filename), ['alice.is-cool.dev.json', 'bob.is-cool.dev.json', 'nomail.is-local.org.json']);
  const [alice, bob, nomail] = rows;
  assert.equal(alice.owner_email, 'alice@example.com');
  assert.equal(alice.owner_login, 'alice-gh');
  assert.equal(alice.has_ns, false);
  assert.equal(bob.owner_login, 'bobby');
  assert.equal(bob.has_ns, true);
  assert.equal(nomail.owner_email, null);
  assert.throws(() => normaliseIndex({}), /not a list/);
});

test('extractRecords only proxies CNAME, A and AAAA records', () => {
  assert.deepEqual(extractRecords({ CNAME: 'x.test', TXT: ['a', 'b'], MX: 'mx.test' }, true), [
    { type: 'CNAME', value: 'x.test', proxied: true },
    { type: 'TXT', value: 'a', proxied: false },
    { type: 'TXT', value: 'b', proxied: false },
    { type: 'MX', value: 'mx.test', proxied: false },
  ]);
});

test('authorsFromPulls trusts contributor fork PRs only, and the latest add wins', () => {
  const alice = { login: 'alice-gh', id: 101 };
  const authors = authorsFromPulls([
    pull(5, '2024-02-01T00:00:00Z', { login: 'carol', id: 303 }, ['domains/carol.is-cool.dev.json']),
    pull(1, '2023-01-01T00:00:00Z', alice, ['domains/alice.is-cool.dev.json', 'README.md']),
    pull(2, '2023-02-01T00:00:00Z', { login: 'staffer', id: 202 }, ['domains/bulk.is-cool.dev.json'], { headRepositoryOwner: { login: 'open-domains' } }),
    pull(3, '2023-03-01T00:00:00Z', { login: 'maint', id: 404 }, ['domains/helped.is-cool.dev.json'], { authorAssociation: 'MEMBER' }),
    pull(4, '2023-04-01T00:00:00Z', null, ['domains/ghost.is-cool.dev.json'], { author: { __typename: 'Bot', login: 'bot' } }),
    pull(0, '2022-01-01T00:00:00Z', { login: 'old', id: 1 }, ['domains/carol.is-cool.dev.json']),
    pull(6, '2024-03-01T00:00:00Z', { login: 'carol', id: 303 }, [], { files: { nodes: [{ path: 'domains/alice.is-cool.dev.json', changeType: 'MODIFIED' }] } }),
  ], 'open-domains');
  assert.deepEqual(authors.get('alice.is-cool.dev.json'), { github_user_id: '101', github_login: 'alice-gh', pr_number: 1 }, 'an edit by someone else does not change the owner');
  assert.equal(authors.get('carol.is-cool.dev.json').github_user_id, '303', 'a later re-add replaces the earlier author');
  for (const name of ['bulk', 'helped', 'ghost']) assert.equal(authors.get(`${name}.is-cool.dev.json`).github_user_id, null, `${name} has no trusted author`);
  assert.equal(authors.has('README.md'), false);
});

test('a later org-branch re-add clears an earlier contributor author', () => {
  const authors = authorsFromPulls([
    pull(1, '2023-01-01T00:00:00Z', { login: 'first', id: 1 }, ['domains/x.is-cool.dev.json']),
    pull(2, '2023-05-01T00:00:00Z', { login: 'staffer', id: 2 }, ['domains/x.is-cool.dev.json'], { headRepositoryOwner: { login: 'Open-Domains' } }),
  ], 'open-domains');
  assert.equal(authors.get('x.is-cool.dev.json').github_user_id, null);
});

test('fetchMergedPulls pages through GraphQL with the token', async () => {
  const requests = [];
  const pages = [
    { nodes: [{ number: 1 }], pageInfo: { hasNextPage: true, endCursor: 'c1' } },
    { nodes: [{ number: 2 }], pageInfo: { hasNextPage: false, endCursor: null } },
  ];
  const fetchImpl = async (url, init) => {
    requests.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ data: { repository: { pullRequests: pages[requests.length - 1] } } }) };
  };
  const pulls = await fetchMergedPulls({ repo: 'open-domains/register', token: 'tok', fetchImpl });
  assert.deepEqual(pulls.map((item) => item.number), [1, 2]);
  assert.equal(requests[0].url, 'https://api.github.com/graphql');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer tok');
  assert.deepEqual(requests[0].body.variables, { owner: 'open-domains', name: 'register', after: null, first: 25 });
  assert.equal(requests[1].body.variables.after, 'c1');

  const failing = async () => ({ ok: true, status: 200, json: async () => ({ errors: [{ message: 'Bad credentials' }] }) });
  await assert.rejects(fetchMergedPulls({ repo: 'open-domains/register', token: 'bad', fetchImpl: failing }), /Bad credentials/);
  assert.throws(() => parseRepo('not a repo'), /owner\/name/);
});

test('fetchMergedPulls retries GitHub timeouts with smaller pages, then gives up', async () => {
  const sizes = [];
  const waits = [];
  let calls = 0;
  const flaky = async (_url, init) => {
    sizes.push(JSON.parse(init.body).variables.first);
    calls += 1;
    if (calls === 1) return { ok: false, status: 502, json: async () => ({ message: 'Bad Gateway' }) };
    if (calls === 2) return { ok: true, status: 200, json: async () => ({ errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout' }] }) };
    if (calls === 3) throw new Error('socket hang up');
    return { ok: true, status: 200, json: async () => ({ data: { repository: { pullRequests: { totalCount: 1, nodes: [{ number: 7 }], pageInfo: { hasNextPage: false } } } } }) };
  };
  const progress = [];
  const pulls = await fetchMergedPulls({ repo: 'open-domains/register', token: 't', fetchImpl: flaky, wait: async (ms) => waits.push(ms), onProgress: (item) => progress.push(item) });
  assert.deepEqual(pulls.map((item) => item.number), [7]);
  assert.deepEqual(sizes, [25, 25, 10, 10]);
  assert.equal(waits.length, 3);
  assert.deepEqual(progress, [{ read: 1, total: 1 }]);

  const alwaysDown = async () => ({ ok: false, status: 504, json: async () => ({}) });
  await assert.rejects(fetchMergedPulls({ repo: 'open-domains/register', token: 't', fetchImpl: alwaysDown, wait: async () => {} }), /kept timing out/);
  const refused = async () => ({ ok: false, status: 401, json: async () => ({ message: 'Bad credentials' }) });
  await assert.rejects(fetchMergedPulls({ repo: 'open-domains/register', token: 't', fetchImpl: refused, wait: async () => {} }), /token was refused/);
});

function fakeDb(handlers = []) {
  const calls = [];
  const query = async (sql, values) => {
    calls.push({ sql, values });
    const handler = handlers.find(([fragment]) => sql.includes(fragment));
    return handler ? handler[1](values) : { rows: [], rowCount: 0 };
  };
  return { calls, query, transaction: async (callback) => callback({ query }) };
}

test('syncLegacyRegistry stores emails and GitHub IDs in one replace', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('graphql')) {
      return { ok: true, status: 200, json: async () => ({ data: { repository: { pullRequests: {
        nodes: [pull(9, '2023-01-01T00:00:00Z', { login: 'alice-gh', id: 101 }, ['domains/alice.is-cool.dev.json'])],
        pageInfo: { hasNextPage: false },
      } } } }) };
    }
    return { ok: true, status: 200, json: async () => INDEX };
  };
  const db = fakeDb();
  const result = await syncLegacyRegistry({ db, settings: { url: 'https://index.test/index.json', repo: 'open-domains/register', token: 'tok' }, fetchImpl });
  assert.deepEqual(result, { entries: 3, with_github_id: 1, email_only: 1, unmatchable: 1, ns_entries: 1, github_ids_included: true });
  assert.match(db.calls[0].sql, /DELETE FROM legacy_domains/);
  const stored = JSON.parse(db.calls[1].values[0]);
  assert.equal(stored.find((row) => row.filename === 'alice.is-cool.dev.json').github_user_id, '101');
  assert.equal(stored.find((row) => row.filename === 'bob.is-cool.dev.json').github_user_id, null);

  const noToken = await syncLegacyRegistry({ db: fakeDb(), settings: { url: 'https://index.test/index.json', repo: 'open-domains/register', token: '' }, fetchImpl });
  assert.equal(noToken.github_ids_included, false);
  assert.equal(noToken.with_github_id, 0);
});

test('findLegacyEntries matches by GitHub ID, email or login and says which', async () => {
  const rows = [
    { filename: 'a', github_user_id: '101', owner_email: 'x@example.com' },
    { filename: 'b', github_user_id: null, owner_email: 'Me@Example.com' },
    { filename: 'c', github_user_id: null, owner_email: null, github_login: 'Octo' },
  ];
  const db = fakeDb([['FROM legacy_domains', () => ({ rows })]]);
  const found = await findLegacyEntries(db, { githubIds: [101, null], emails: [' ME@example.com '], logins: ['octo'] });
  assert.deepEqual(found.map((row) => row.matched_by), ['github_id', 'email', 'github_login']);
  assert.deepEqual(db.calls[0].values, [['101'], ['me@example.com'], ['octo']]);
  assert.deepEqual(await findLegacyEntries(db, {}), [], 'no keys never queries everything');
  assert.equal(db.calls.length, 1);
});

test('parseLegacyLookup tells an email from a GitHub username', () => {
  assert.deepEqual(parseLegacyLookup('a@b.test'), { emails: ['a@b.test'], logins: [] });
  assert.deepEqual(parseLegacyLookup('@octocat'), { emails: [], logins: ['octocat'] });
  assert.deepEqual(parseLegacyLookup('  '), { emails: [], logins: [] });
});

function fakePlatform(seed = {}) {
  const tables = { Domain: [], DnsRecord: [], SubdomainOwnership: [], SubdomainRequest: [], ...seed };
  let next = 1;
  const matches = (row, filter = {}) => Object.entries(filter).every(([key, value]) => row[key] === value);
  const entity = (name) => ({
    filter: async (filter, _sort, limit = 1000, skip = 0) => tables[name].filter((row) => matches(row, filter)).slice(skip, skip + limit),
    list: async (_sort, limit = 1000, skip = 0) => tables[name].slice(skip, skip + limit),
    create: async (data) => { const row = { id: `id${next++}`, ...data }; tables[name].push(row); return row; },
    update: async (id, data) => Object.assign(tables[name].find((row) => row.id === id), data),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((name) => [name, entity(name)]));
  const platform = { entities };
  platform.asServiceRole = platform;
  return { platform, tables };
}

test('claimLegacyEntries imports records and an NS entry held by someone else grants nothing', async () => {
  const owner = { id: 'u1', email: 'me@example.com' };
  const { platform, tables } = fakePlatform({
    Domain: [{ id: 'd1', name: 'is-cool.dev', zone_id: 'z1', status: 'active' }],
    DnsRecord: [{ id: 'r9', name: 'taken.is-cool.dev', zone_name: 'is-cool.dev', zone_id: 'z1', record_type: 'NS', content: 'ns.other.test', managed: true, owner_id: 'u2', owner_email: 'other@example.com', status: 'active' }],
  });
  const result = await claimLegacyEntries(platform, owner, [
    { subdomain: 'mine', domain: 'is-cool.dev', record: { CNAME: 'me.github.io' }, proxied: false, has_ns: false },
    { subdomain: 'taken', domain: 'is-cool.dev', record: { NS: ['ns1.test'] }, proxied: false, has_ns: true },
  ]);
  assert.equal(result.imported, 1);
  assert.equal(result.donor_eligible, false);
  assert.deepEqual(result.details.map((item) => [item.full_name, item.status, item.reason]), [
    ['mine.is-cool.dev', 'imported', undefined],
    ['taken.is-cool.dev', 'skipped', 'Owned by another account'],
  ]);
  const created = tables.DnsRecord.find((row) => row.name === 'mine.is-cool.dev');
  assert.equal(created.owner_id, 'u1');
  assert.equal(tables.SubdomainOwnership[0].full_name, 'mine.is-cool.dev');

  const again = await claimLegacyEntries(platform, owner, [{ subdomain: 'ns', domain: 'gone.dev', record: { NS: 'ns1.test' }, has_ns: true }]);
  assert.equal(again.donor_eligible, true, 'a legacy NS entry counts even when its zone is no longer offered');
});

test('planBulkLegacyMatches groups by user and counts only unheld domains', async () => {
  const row = (user, name, extra = {}) => ({ user_id: user, email: `${user}@example.com`, github_login: `${user}-gh`, ns_unlocked: false, legacy_donor: false, subdomain: name, domain: 'is-cool.dev', filename: `${name}.is-cool.dev.json`, has_ns: false, managed_by: null, ...extra });
  const db = fakeDb([
    ['JOIN legacy_domains', () => ({ rows: [
      row('u1', 'one'), row('u1', 'two', { has_ns: true }), row('u1', 'mine', { managed_by: 'u1' }),
      row('u2', 'held', { managed_by: 'u9', has_ns: true }),
      row('u3', 'done', { managed_by: 'u3', has_ns: true, legacy_donor: true }),
    ] })],
    ['count(*)::int AS linked', () => ({ rows: [{ linked: 7 }] })],
  ]);
  const plan = await planBulkLegacyMatches(db);
  assert.equal(plan.linked_github_users, 7);
  assert.equal(plan.users_with_registry_domains, 3);
  assert.equal(plan.users_to_update, 1);
  assert.equal(plan.domains_claimable, 2);
  assert.equal(plan.domains_already_theirs, 2);
  assert.equal(plan.domains_held_by_others, 1);
  assert.equal(plan.donors_to_grant, 1);
  assert.deepEqual(plan.users[0].claimable, ['one.is-cool.dev', 'two.is-cool.dev']);
});

test('listLegacyEntries escapes the search, clamps paging and rejects unknown filters', async () => {
  const db = fakeDb([['FROM legacy_domains l', () => ({ rows: [{ filename: 'a.is-cool.dev.json', subdomain: 'a', domain: 'is-cool.dev', record: { A: '192.0.2.1' }, proxied: false, total: '51' }] })]]);
  const result = await listLegacyEntries(db, { q: ' 100%_Off\\ ', filter: 'linked_unclaimed', page: 3, page_size: 500 });
  assert.deepEqual(db.calls[0].values, ['100\\%\\_off\\\\', 200, 400]);
  assert.match(db.calls[0].sql, /lu\.id IS NOT NULL AND held\.owner_email IS NULL/);
  assert.equal(result.total, 51);
  assert.equal(result.entries[0].full_name, 'a.is-cool.dev');
  assert.deepEqual(result.entries[0].records, [{ type: 'A', value: '192.0.2.1', proxied: false }]);
  assert.equal('total' in result.entries[0], false);
  await assert.rejects(listLegacyEntries(db, { filter: "x' OR 1=1" }), /Unknown filter/);
});
