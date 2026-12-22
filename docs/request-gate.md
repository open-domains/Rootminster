# Global Request Gate

Admin Settings → Zones & Requests → **Global Request Gate** controls whether people can submit new subdomain requests.

- **Lock All New Requests** (`requests_locked`) closes requests until it is switched off. Users see **Message Shown While Requests Are Locked** (`requests_locked_message`).
- **Scheduled Closures** (`requests_lock_schedule`, a JSON list) close requests automatically between a start and end time, for events or maintenance. Each closure has a title, a type (maintenance, event or other), and an optional reason; without a reason the locked message is used. Times are entered in the admin's local time and stored in UTC. Ended closures are dropped the next time the list is saved.

While either is active, clicking **Add Domain** shows a "requests closed" popup with the reason and, for scheduled closures, when requests reopen. Staff and admins get a **Continue as Staff** button so they can still test submissions.

The same rules run on the server in `server/lib/request-policy.js` (submitRequest, checkAvailability and the public API), using the shared logic in `shared/request-gate.js`. No job is needed: closures take effect and end as soon as their window starts or finishes.
