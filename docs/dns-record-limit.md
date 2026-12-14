# DNS record limit

DNS providers cap how many records one zone can hold. Cloudflare, for example, has a per-zone record quota that depends on the plan. When a zone is full the provider refuses new records, which would otherwise surface as a failure halfway through an approval.

The optional **DNS Record Limit** module (Admin → Modules, under DNS) lets staff set a cap per main domain at or below the provider's quota. It is off by default, and while it is off there is no limit.

## Settings

- **Default Limit per Main Domain**: the most records any main domain can hold. It applies to every domain without an override.
- **Per-Domain Limits**: optional overrides, one per line or comma-separated, as `domain=limit`, such as `example.com=1000`. Use `0` to remove the limit for one domain.

## What is counted

The count is the zone's total record count from Cloudflare, so records Rootminster does not manage (such as the domain's own mail or verification records) count too, the same way the provider counts them. If Cloudflare cannot be reached, Rootminster falls back to the records it has stored for that zone.

## What is refused

Once adding records would take a domain past its cap, these are refused with an error that names the domain and its limit:

- creating a record from the dashboard, the public API or the ACME DNS-01 helper (all go through `manageDnsRecord`);
- submitting a new subdomain request for that domain;
- approving a request, by staff (including through MCP) or by instant approval, before any record is created (instant approval leaves the request for staff with the reason recorded);
- publishing a site through the GitHub Pages design flow, counting the records it would replace.

Editing and deleting existing records are never limited, so users can always free up room. Records that an interrupted approval already created are not counted twice when the approval is retried.

Two requests arriving at the same moment can each see room for one more record, so a domain can briefly pass its cap by a record or two. Set the cap a little below the provider's quota if that matters.
