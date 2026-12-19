# Module: Modules, Integrations, and Configuration

`server/core/module-settings.js` defines Rootminster's optional integration modules and how their settings are loaded, normalized, encrypted, cached, and exposed to admins.

## Responsibilities

- Declare module IDs, names, descriptions, default enabled state, fields, and environment fallbacks.
- Normalize field values by type: boolean, number, select, text, URL, secret.
- Encrypt/decrypt secret fields using security helpers.
- Cache loaded module config briefly to reduce database reads.
- Support admin updates and environment import.
- Provide safe public config through `server/index.js`.

## Module Definitions

Defined modules include:

- `docker_engine`
- `r2_backup`
- `glitchtip`
- `disposable_email`
- `branding`
- `cloudflare`
- `email`
- `hostinger_mail`
- `turnstile`
- `donations`
- `google_oauth`
- `github_oauth`
- `discord` (sign-in, bot, donor role, tickets and `/deploy`; read through the `discord_oauth`, `discord_bot`, `discord_tickets` and `discord_deploy` views)
- `mcp`
- `analytics`
- `hosting_service` (Hosting by Open Domains, see `docs/hosting-service.md`)
- `design`

## Key Files

- `server/core/module-settings.js` — module definitions and admin routes.
- `server/core/config.js` — bootstrap environment config.
- `server/core/security.js` — setting secret encryption/decryption.
- `server/core/mail.js` — SMTP integration.
- `server/integrations/discord.js`, `server/lib/discord-requests.js` and `server/lib/discord-tickets.js` — Discord interactions and support tickets.
- `server/integrations/r2.js` and `server/lib/backup-service.js` — R2 backups.
- `server/integrations/glitchtip.js` / `src/lib/glitchtip.js` — monitoring.
- `server/integrations/docker-manager.js` — Hostinger VPS Docker manager integration.
- `server/routes/hosting-service.js` and `server/lib/hosting-dns.js` — Hosting by Open Domains sign-in, ownership checks and wildcard DNS.
- `server/routes/design.js` — Design site-builder authorization/publishing integration.

## Data Storage

Module values are stored as `PlatformSettings` records with keys prefixed by `module_config:`. Secret fields are encrypted before persistence and decrypted when loading module config. Browser-safe flags are returned from `/api/config`; secret values should not be returned to the browser.

## Dependencies

- **Uses:** store, environment config, encryption helpers.
- **Used by:** auth, mail, Cloudflare, Turnstile, donations, Discord, backups, public config, analytics, Docker manager, MCP, Design integration.

## Gotchas

- `getModuleConfig(id, { fresh: true })` bypasses the short cache and should be used where immediate admin changes matter.
- Some modules default to enabled if environment bootstrap values exist; others require explicit admin configuration.
- Keep README/docs synchronized when adding module fields because operators configure most integrations from Admin → Module Settings.
