# Hosting by Open Domains

Free static site hosting for Open Domains subdomains, run on the Open Domains server.
No Cloudflare R2 or Workers are used. This is phase 1 of the plan in the
"Hosting by Open Domains" overview: publishing from the Design site builder, with
versions, rollback, scanning and staff takedown.

## How it fits together

```text
Design ──publish──▶ Rootminster ──writes──▶ /srv/hosting (50 GB volume) ◀──reads (ro)── Caddy ◀── Cloudflare proxy ◀── visitors
                       │  checks, limits, ClamAV scan, DNS
                       └──── ClamAV (clamd container)
```

- **Rootminster** is the only writer. Each publish is checked (account, ownership,
  limits, file types), every file is scanned with ClamAV, and the site is written as
  a new version folder. The site goes live by switching one link, so visitors never
  see half an upload.
- **Caddy** mounts the volume read-only and serves `sites/<hostname>/current`. Every
  response carries a sandbox Content Security Policy (no scripts, no form posts) and
  `nosniff`. Caddy issues certificates on demand, but asks
  `GET /api/hosting/tls-ask?domain=` first, which only says yes for live sites.
- **Cloudflare** proxies every hosted subdomain (Rootminster creates proxied A/AAAA
  records), so its caching, DDoS protection and the CSAM Scanning Tool sit in front.
  A and AAAA records are used rather than a CNAME so the name can keep MX and TXT records.
- **ClamAV** runs as its own container and keeps its signatures current with freshclam.

### Volume layout

```text
/srv/hosting/
  sites/<hostname>/versions/<version id>/…   one folder per saved version
  sites/<hostname>/current -> versions/<id>    only while the site is live
  incoming/                                   uploads being written
```

The database tables `hosted_sites` and `hosted_site_versions` record owners, the live
version, sizes, scan results, review flags and who uploaded each version from where.

## Limits (Module Settings → Hosting by Open Domains)

| Setting | Default |
| --- | --- |
| Sites per account | 1 |
| Storage per account | 100 MB, saved versions included |
| Files per site | 1,000 |
| Largest single file | 25 MB |
| Saved versions per site | 5 (the live version and versions in review are always kept) |
| Total hosting storage | 50 GB |
| Publishes per account per hour | 10 |
| Minimum account age | 30 days (donors straight away; staff and admins always) |
| Administrators only | On, for the test |

Uploads that would pass the account or total limit are refused with a clear message.

## Safeguards in phase 1

- **File types:** static files only (HTML, CSS, text, JSON, images, fonts, audio, video,
  PDF). Executables, app packages, archives, scripts and server code are refused, and
  so is any file whose content starts like an executable or archive, whatever its name.
- **Paths:** no `..`, no hidden files, no backslashes or control characters, no
  duplicate names in different case. `index.html` is required.
- **Malware:** every file goes through ClamAV. A detection refuses the whole publish and
  is written to the audit log. If ClamAV can't be reached, publishing is refused
  (fail closed). A daily job re-scans live sites with the latest signatures and takes
  down any that now match.
- **Phishing and brand checks:** pages with password or card boxes, forms that post to
  another host, forms on pages that mention a protected brand, and links to hosts on the
  threat feeds are held for staff review instead of going live (Requests → Hosted Sites).
- **Eligibility:** verified active accounts that are old enough or have donated, with no
  open abuse report on the subdomain. Suspended subdomains can't host.
- **Takedown:** staff can take a site down in one click with a reason. The files are
  kept as evidence, the owner sees the reason and can't publish again until staff
  restore it. Every action is in the audit log.
- **Ownership:** a site stays with the account that owns the subdomain. If the subdomain
  is released, suspended or changes hands, the daily job takes the site offline; a new
  owner starts fresh.

Not in phase 1 yet: the image moderation model and AI text review, zip uploads, the
`hosting:deploy` API scope and GitHub Action (phase 2), and custom 404 settings,
redirects and stats (phase 3). A site's own `404.html` is already used by Caddy.

## Design integration

Design calls these with its service secret, like the other `/api/design-auth/*` routes,
passing the signed-in user's `subject` and `session_id`:

| Route | Body | Returns |
| --- | --- | --- |
| `POST /api/design-auth/hosting/preview` | `hostname` | eligibility, usage, limits, current site and versions, and `dns_preview` (records that will be replaced or kept) |
| `POST /api/design-auth/hosting/publish` | `hostname`, `files: [{ path, content, encoding }]`, `confirm_overwrite`, `dns_revision`, optional `client_ip` | `{ status: 'live' \| 'held', url, version, message }` |
| `POST /api/design-auth/hosting/site` | `hostname` | the site, its versions and usage |

`content` is base64 unless `encoding` is `utf8`. When the subdomain already has web
records (for example GitHub Pages), publish answers `409` with `confirmation_required`
and a `dns_preview`; show the user what will be replaced and retry with
`confirm_overwrite: true` and the preview's `revision`. Request bodies can be up to
150 MB. Cloudflare's free plan stops request bodies at 100 MB, so for the biggest sites
Design should call Rootminster over the internal Docker network rather than through
the public hostname.

Owners also manage their site from the subdomain's DNS page in Rootminster: make any
saved version live (rollback), delete versions, take the site offline or delete it.

## Setting up the server

1. Attach a 50 GB volume and mount it at `/srv/hosting`, then
   `sudo chown -R 1000:1000 /srv/hosting` (the Rootminster image runs as uid 1000).
2. Set `HOSTING_ACME_EMAIL` and `HOSTING_SNI_REGEX` in `.env`. The regex must match the
   user zones only, for example `^[a-z0-9.-]+\.(is-cool\.dev|example\.org)$`, and never
   `open-domains.com`.
3. Start everything with
   `docker compose -f compose.yml -f deploy/hosting/compose.hosting.yml up -d`.
   This adds ClamAV and Caddy, and mounts the volume into the app and jobs containers.
   Traefik keeps ports 80 and 443: it passes TLS for the user zones straight through to
   Caddy and sends their plain HTTP to Caddy for ACME challenges. If Traefik redirects
   all HTTP to HTTPS at the entry point, exempt the hosting router.
4. In Cloudflare, turn on the CSAM Scanning Tool (Caching → Configuration) for each user
   zone, and use SSL/TLS mode Full (strict) once Caddy has issued certificates (Full
   until then). Certificates use the HTTP-01 challenge through the proxy, so
   check that "Always Use HTTPS" or a redirect rule doesn't send
   `/.well-known/acme-challenge/` to HTTPS. If issuing still fails, a Cloudflare Origin
   CA certificate per zone in Caddy is a fallback.
5. In Rootminster, open Module Settings → Hosting by Open Domains, set the server's
   IPv4 (and IPv6) address, check the limits and turn it on. Keep "Only allow
   administrators" on for the test. Requests → Hosted Sites should show ClamAV and the
   storage as reachable.

Before opening hosting to everyone: finish the Online Safety Act risk assessment,
update the terms and acceptable use policy, and apply to add the hosting domains to the
Public Suffix List.
