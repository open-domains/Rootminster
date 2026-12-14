# DNS record limit

DNS providers cap how many records one zone can hold. Cloudflare, for example, has a per-zone record quota that depends on the plan. When a zone is full the provider refuses new records, which would otherwise surface as a failure halfway through an approval.

Each main domain can have an optional **DNS Record Limit**, set in **Admin Settings → Zones & Requests** on the domain's card. Leave it empty for no limit. Set it at or below your provider's quota.

## What is counted

The count is the zone's total record count from Cloudflare, so records Rootminster does not manage (such as the domain's own mail or verification records) count too, the same way the provider counts them. If Cloudflare cannot be reached, Rootminster falls back to the records it has stored for that zone.

## Closing the domain to new requests

New subdomain requests close automatically, before the domain is actually full:

- when only **5** records are left, so existing users still have room to add records; or
- when open requests (pending, needs info or user responded) would create as many records as are left.

Closing turns off **Accept New Requests** for that domain, and its card says it was closed automatically. It reopens on its own once records are removed, open requests are rejected or the limit is raised. A domain that staff closed by hand is never reopened automatically, and turning the switch by hand takes over from the automatic closure.

The state is refreshed when records are created or deleted, when requests are submitted, approved or rejected, when the limit is saved, and hourly by the job runner (`npm run jobs`) to catch anything else, such as records changed directly in Cloudflare.

A request submitted while the domain is nearly full is refused with a message asking the user to choose another domain or try later.

## Hard limit on new records

Once adding records would take a domain past its limit, these are refused with an error that names the domain and its limit:

- creating a record from the dashboard, the public API or the ACME DNS-01 helper (all go through `manageDnsRecord`);
- approving a request, by staff (including through MCP) or by instant approval, before any record is created (instant approval leaves the request for staff with the reason recorded);
- publishing a site through the GitHub Pages design flow, counting the records it would replace.

Editing and deleting existing records are never limited, so users can always free up room. Records that an interrupted approval already created are not counted twice when the approval is retried.

Two changes arriving at the same moment can each see room for one more record, so a domain can briefly pass its limit by a record or two. The 5-record request headroom usually absorbs this.
