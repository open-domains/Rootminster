# Hosting by Open Domains (Rootminster side)

Hosting by Open Domains is a separate service in
[open-domains/hosting](https://github.com/open-domains/hosting). It stores and serves the
files, runs the SFTP/FTPS upload server and the malware scans. Rootminster only does three
things for it:

1. **Sign in with Open Domains.** An authorization code + PKCE flow, the same shape as the
   Design integration, with client ID `hosting`.
2. **Ownership and eligibility.** The hosting service asks whether a user still owns a
   subdomain, whether it is suspended or has an open abuse report, and whether the account is
   active, verified, old enough or a donor.
3. **DNS.** A proxied `*` record on every main domain, plus explicit records for hosted names
   that already have records of their own.

Code: `server/routes/hosting-service.js`, `server/lib/hosting-dns.js`, the hourly job in
`server/jobs.js`, and the `hosting_auth_*` tables in `server/schema.sql`.

## Setting it up

In **Admin → Modules → Hosting by Open Domains**:

| Field | Value |
| --- | --- |
| Hosting service URL | The public dashboard, e.g. `https://hosting.open-domains.com`. The sign-in callback is `<this URL>/auth/callback`. |
| Hosting service secret | A long random value. Set the same value as `ROOTMINSTER_CLIENT_SECRET` in the hosting service. |
| Hosting server IPv4 / IPv6 | The VPS address. Records point here through the Cloudflare proxy. |
| Keep a wildcard record on every main domain | On by default. |

Turning the module on starts the hourly job (minute 35), which adds the wildcard records.
Admins can also run it straight away, or take the records away again:

```sh
# Add or repair the wildcard records now
curl -X POST https://<rootminster>/api/admin/hosting-service/wildcards -H 'Origin: https://<rootminster>' -b 'session cookie' -H 'content-type: application/json' -d '{}'
# Remove hosting's wildcard records from every domain
curl ... -d '{"remove": true}'
```

## How the wildcard works

Each active main domain gets a proxied `*.<domain>` A record (and AAAA if an IPv6 address is
set) with the comment `Hosting by Open Domains`.

- A name with **no records at all** matches the wildcard and reaches the hosting server. If
  someone hosts a site there, it is served. If nobody owns it, the hosting server shows
  "this subdomain is available to register" with a link to
  `/tools/subdomain-checker?name=<name>`, which runs the check straight away.
- A name with **any records of its own** does not match the wildcard (that is how DNS
  wildcards work), so it keeps working exactly as before. To host a site on it, the hosting
  service calls `/dns/apply`, which adds proxied A/AAAA records. Existing A, AAAA or CNAME
  records are only replaced after the owner confirms them in the hosting dashboard. MX and
  TXT records are kept.
- A name delegated with **NS records** cannot be hosted.
- If a domain already has a `*` record that hosting did not make, the job leaves it alone and
  reports it.
- If the server address changes, the job also moves every per-name hosting record to the
  new address.

Deleting a hosted site removes hosting's per-name records only when the name has other
records too. Otherwise they stay, because a subdomain with no records is suspended.

### Keeping the server address private

Users never see the hosting server's address:

- A hosted name's records reach their owner as one **Managed by Hosting** row in the DNS
  manager (and as `Managed by Hosting` in the entity API, the public API, MCP tools and the
  account export). Staff and admins still see the real records.
- The `*` records are left out of every user-facing list, including the public
  `/api/v1/dns/records`.
- Owners can't edit or delete hosting records; the hosting dashboard removes them when a
  site is deleted. Staff can.
- The DNS preview sent to the hosting dashboard describes the records without addresses.
- Browsers only get the hosting dashboard URL (`/api/config` → `hosting.url`).

Records count as hosting records when they carry `hosting: true`, the comment
`Hosting by Open Domains`, or an A/AAAA value equal to the module's server address
(`server/lib/hosting-dns.js`, `hostingSafeRecords`).

### Certificates

Cloudflare proxies every hosted name, so visitors see Cloudflare's certificate. Between
Cloudflare and the VPS the hosting server uses a **Cloudflare Origin CA wildcard certificate
per main domain** (SSL mode Full (strict)). On-demand Let's Encrypt is not used: it allows
only 50 new certificates per registered domain per week. Origin certificates for `*.domain`
cover one level, so `a.b.domain` names are not hosted.

## Service API

All calls are `POST` with `Authorization: Bearer <service secret>` and a JSON body. They return
404 while the module is off.

| Path | Body | Returns |
| --- | --- | --- |
| `/api/hosting-service/token` | `code`, `code_verifier`, `redirect_uri` | Profile: `subject`, `email`, `role`, `session_id`, `account` |
| `/api/hosting-service/session` | `subject`, `session_id` | The same profile, or 401 once the Rootminster session ends |
| `/api/hosting-service/subdomains` | `subject` | `subdomains: [{hostname, root_domain, status, managed}]` |
| `/api/hosting-service/ownership` | `items: [{hostname, subject}]` (max 500) | `results: {hostname: {owned, suspended, open_abuse_report, account}}` |
| `/api/hosting-service/dns/preview` | `subject`, `hostname` | What `/dns/apply` would change, and a `revision` |
| `/api/hosting-service/dns/apply` | `subject`, `hostname`, `confirm_overwrite`, `dns_revision` | Changes made, or 409 with `confirmation_required` and `dns_preview` |
| `/api/hosting-service/dns/remove` | `subject`, `hostname` | `removed`, `kept` |
| `/api/hosting-service/screening` | `hosts` | `listed` (threat-feed hits) and protected `brands` |
| `/api/hosting-service/availability` | `hostname` | `available`, `status`, `register_url` |

`account` is `{status, role, created_at, email_verified, donor}`. Donor means a legacy donor or
any succeeded donation. The sign-in flow requires MFA for staff and admins, and refuses
impersonated sessions.
