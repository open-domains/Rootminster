# AI-Assisted Bulk Review

Staff and admins connected through the Rootminster MCP server (Claude, ChatGPT or any MCP client) can review the whole request queue in two calls.

## 1. Export

`export_unreviewed_requests` returns one JSON document holding every request no staff member has looked at yet, oldest first:

- A request counts as unreviewed while its status is `pending` and it has no staff or admin comment, internal notes included.
- `include_user_responded: true` also exports `user_responded` requests, where the requester has answered a staff question.
- `needs_info` requests are never exported, because they are waiting on the requester.
- `max_requests` is 1–200 (default 100). `more_available: true` means more requests remain; submit decisions for this batch, then export again.

Each item carries `request_id`, `hostname`, `status`, `submitted_at`, `requester`, `reason`, `preview_link`, `records`, the latest `safety_assessment`, the `observer` result and the full `conversation`. The export also includes `instructions`: the decision format and review guidance for the model.

## 2. Submit

`submit_review_decisions` takes up to 100 decisions in one call:

```json
{
  "dry_run": false,
  "decisions": [
    { "request_id": "…", "decision": "approve", "admin_notes": "Personal blog on GitHub Pages" },
    { "request_id": "…", "decision": "reject", "reason": "The target imitates a bank login page." },
    { "request_id": "…", "decision": "request_info", "reason": "What will this subdomain host?" },
    { "request_id": "…", "decision": "skip" }
  ]
}
```

- `approve` runs the normal approval and creates DNS records.
- `reject` rejects and emails `reason` to the requester.
- `request_info` emails `reason` as a staff question and moves the request to `needs_info`.
- `skip` changes nothing; the request stays in the queue for a human.
- `reason` is required for `reject` and `request_info`.

The whole payload is validated before anything runs: duplicate IDs, unknown decisions or a missing reason reject the call. After that, each decision runs on its own through the same handlers as `approve_review` and `reject_review` (status checks, hostname locks, DNS provisioning, notifications and audit logs), and a failure in one does not stop the rest. The response has a `summary` count and a per-request `results` list, so the model can retry only what failed. `dry_run: true` validates without changing anything.

Every decision is recorded as made by the connected staff account. Admin notes are prefixed with `AI-assisted bulk review via MCP`, and `request_info` adds an internal note with the same marker, so staff can tell these apart from manual reviews.

Approvals call Cloudflare one request at a time, so a batch with many approvals can take a while. If a client times out, export again: requests that were already handled no longer appear.

Reconnect the Rootminster MCP connection after deploying so the client picks up the new tools.
