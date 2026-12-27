CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  password_hash text,
  full_name text,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'staff', 'admin', 'domain_provider')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'disabled')),
  email_verified_at timestamptz,
  tos_accepted_at timestamptz,
  ns_unlocked boolean NOT NULL DEFAULT false,
  legacy_donor boolean NOT NULL DEFAULT false,
  disable_email_notifications boolean NOT NULL DEFAULT false,
  totp_secret text,
  totp_enabled boolean NOT NULL DEFAULT false,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Consolidate the retired display-name field into full_name on upgrades.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'display_name'
  ) THEN
    UPDATE users
    SET full_name = coalesce(nullif(trim(full_name), ''), nullif(trim(display_name), ''));
    ALTER TABLE users DROP COLUMN display_name;
  END IF;
END $$;

-- Migration: extend role CHECK constraint to include 'domain_provider'
DO $$
BEGIN
  -- Only needed when the constraint still has the old value set (fresh installs get it from CREATE TABLE above)
  IF EXISTS (
    SELECT 1 FROM information_schema.table_constraints
    WHERE table_schema = 'public' AND table_name = 'users' AND constraint_type = 'CHECK'
      AND constraint_name LIKE '%role%'
  ) THEN
    -- Drop any check constraint on role (name varies by Postgres version) and re-add the expanded one
    EXECUTE (
      SELECT 'ALTER TABLE users DROP CONSTRAINT ' || quote_ident(constraint_name)
      FROM information_schema.table_constraints
      WHERE table_schema = 'public' AND table_name = 'users' AND constraint_type = 'CHECK'
        AND constraint_name LIKE '%role%'
      LIMIT 1
    );
  END IF;
  -- Add (or re-add) the constraint with all valid roles
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.check_constraints
    WHERE constraint_schema = 'public' AND check_clause LIKE '%domain_provider%'
      AND constraint_name IN (
        SELECT constraint_name FROM information_schema.table_constraints
        WHERE table_name = 'users' AND constraint_type = 'CHECK'
      )
  ) THEN
    ALTER TABLE users ADD CONSTRAINT users_role_check
      CHECK (role IN ('user', 'staff', 'admin', 'domain_provider'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS users_role_idx ON users(role);
CREATE INDEX IF NOT EXISTS users_status_idx ON users(status);

CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  user_agent text,
  ip inet,
  expires_at timestamptz NOT NULL,
  last_used_at timestamptz NOT NULL DEFAULT now(),
  mfa_verified_at timestamptz,
  impersonator_user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  impersonation_reason text,
  impersonation_started_at timestamptz,
  parent_session_id uuid REFERENCES sessions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE sessions ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonator_user_id uuid REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonation_reason text;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS impersonation_started_at timestamptz;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS parent_session_id uuid REFERENCES sessions(id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS sessions_impersonator_idx ON sessions(impersonator_user_id) WHERE impersonator_user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  credential_id text NOT NULL UNIQUE,
  public_key bytea NOT NULL,
  counter bigint NOT NULL DEFAULT 0,
  transports jsonb NOT NULL DEFAULT '[]'::jsonb,
  device_type text,
  backed_up boolean NOT NULL DEFAULT false,
  name text NOT NULL DEFAULT 'Passkey',
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webauthn_credentials_user_idx ON webauthn_credentials(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS webauthn_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE CASCADE,
  challenge text NOT NULL,
  purpose text NOT NULL CHECK (purpose IN ('register', 'authenticate', 'mfa')),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS webauthn_challenges_expiry_idx ON webauthn_challenges(expires_at);

CREATE TABLE IF NOT EXISTS discord_accounts (
  discord_user_id text PRIMARY KEY,
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  discord_username text,
  linked_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS discord_link_tokens (
  token_hash text PRIMARY KEY,
  discord_user_id text NOT NULL,
  discord_username text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS discord_link_tokens_expiry_idx ON discord_link_tokens(expires_at);

CREATE TABLE IF NOT EXISTS discord_interactions (
  interaction_id text PRIMARY KEY,
  received_at timestamptz NOT NULL DEFAULT now()
);

-- Discord support tickets. Each ticket is a private channel in the open
-- tickets category, moved to the closed category when it closes; the row keeps the intake answers and, once closed, the
-- transcript. Tickets belong to the account and are removed with it.
CREATE SEQUENCE IF NOT EXISTS discord_ticket_number_seq;
CREATE TABLE IF NOT EXISTS discord_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number bigint NOT NULL UNIQUE DEFAULT nextval('discord_ticket_number_seq'),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  discord_user_id text NOT NULL,
  discord_username text,
  guild_id text,
  category text NOT NULL,
  category_label text NOT NULL,
  subdomain text,
  answers jsonb NOT NULL DEFAULT '[]'::jsonb,
  status text NOT NULL DEFAULT 'opening' CHECK (status IN ('opening', 'open', 'closed')),
  channel_id text UNIQUE,
  channel_deleted_at timestamptz,
  claimed_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  claimed_at timestamptz,
  closed_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  close_reason text,
  closed_at timestamptz,
  transcript jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Staff can open a ticket from anyone's message, linked or not. user_id stays
-- empty until the Discord user links an account or staff bind one.
ALTER TABLE discord_tickets ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE discord_tickets ADD COLUMN IF NOT EXISTS opened_by_id uuid REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE discord_tickets ADD COLUMN IF NOT EXISTS source_message jsonb;

CREATE INDEX IF NOT EXISTS discord_tickets_user_idx ON discord_tickets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS discord_tickets_unbound_idx ON discord_tickets(discord_user_id) WHERE user_id IS NULL;
CREATE INDEX IF NOT EXISTS discord_tickets_status_idx ON discord_tickets(status, created_at DESC);

-- "Log in as User" from /ticket-actions. The ticket opener approves or denies
-- in the ticket channel; an approved grant lets that one staff member start a
-- view-as session that ends 30 minutes after approval. expires_at is the
-- approval deadline while pending and the session end once approved.
-- interaction_token lets the approval reach the staff member's private panel;
-- it is cleared once used and expires on Discord's side after 15 minutes.
CREATE TABLE IF NOT EXISTS discord_login_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES discord_tickets(id) ON DELETE CASCADE,
  target_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  staff_discord_id text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'cancelled', 'ended')),
  message_id text,
  interaction_token text,
  token_hash text UNIQUE,
  session_id uuid REFERENCES sessions(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS discord_login_grants_ticket_idx ON discord_login_grants(ticket_id, created_at DESC);

-- Redeploys started from Discord /deploy and carried out by the host-side
-- deploy runner. The partial unique index allows one active run at a time.
-- interaction_token lets the result edit the original Discord message; it is
-- cleared when the run finishes and expires on Discord's side after 15 minutes.
CREATE TABLE IF NOT EXISTS deploy_runs (
  id uuid PRIMARY KEY,
  requested_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_by_email text,
  discord_user_id text,
  discord_username text,
  interaction_token text,
  channel_id text,
  status text NOT NULL CHECK (status IN ('starting', 'running', 'succeeded', 'failed', 'unknown')),
  exit_code integer,
  error text,
  log_tail text,
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  finished_at timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS deploy_runs_one_active ON deploy_runs((true)) WHERE status IN ('starting', 'running');
CREATE INDEX IF NOT EXISTS deploy_runs_created_idx ON deploy_runs(created_at DESC);

CREATE TABLE IF NOT EXISTS email_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text,
  token_hash text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE email_verifications ALTER COLUMN code_hash DROP NOT NULL;
ALTER TABLE email_verifications ADD COLUMN IF NOT EXISTS token_hash text;
CREATE UNIQUE INDEX IF NOT EXISTS email_verifications_token_idx ON email_verifications(token_hash) WHERE token_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS email_verifications_user_idx ON email_verifications(user_id, expires_at DESC);

CREATE TABLE IF NOT EXISTS password_resets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS oauth_states (
  state_hash text PRIMARY KEY,
  verifier text NOT NULL,
  provider text NOT NULL DEFAULT 'google',
  return_to text NOT NULL DEFAULT '/user-dashboard',
  expires_at timestamptz NOT NULL
);

ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'google';
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS purpose text NOT NULL DEFAULT 'login';
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS user_id uuid REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE oauth_states ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES sessions(id) ON DELETE CASCADE;

-- Social accounts bound to a Rootminster user. A provider account belongs to at
-- most one user, and a user links at most one account per provider. Sign-in
-- looks up this binding before falling back to the provider's verified email.
CREATE TABLE IF NOT EXISTS user_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('google', 'github', 'discord')),
  provider_user_id text NOT NULL,
  provider_email text,
  display_name text,
  linked_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  UNIQUE (provider, provider_user_id),
  UNIQUE (user_id, provider)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS tos_accepted_version text;

CREATE TABLE IF NOT EXISTS design_auth_codes (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  challenge text NOT NULL,
  redirect_uri text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS design_auth_codes_expiry_idx ON design_auth_codes(expires_at);

CREATE TABLE IF NOT EXISTS design_auth_requests (
  request_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  state text NOT NULL,
  challenge text NOT NULL,
  redirect_uri text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS design_auth_requests_expiry_idx ON design_auth_requests(expires_at);

CREATE TABLE IF NOT EXISTS terms_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version text NOT NULL UNIQUE,
  title text NOT NULL,
  summary text NOT NULL DEFAULT '',
  content text NOT NULL,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  is_current boolean NOT NULL DEFAULT false,
  effective_at timestamptz,
  published_at timestamptz,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email citext,
  published_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  published_by_email citext,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (NOT is_current OR status = 'published')
);

CREATE UNIQUE INDEX IF NOT EXISTS terms_versions_current_unique
  ON terms_versions(is_current) WHERE is_current;
CREATE INDEX IF NOT EXISTS terms_versions_published_idx
  ON terms_versions(published_at DESC) WHERE status = 'published';

CREATE TABLE IF NOT EXISTS terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  terms_version_id uuid NOT NULL REFERENCES terms_versions(id),
  version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip inet,
  user_agent text,
  UNIQUE(user_id, terms_version_id)
);

CREATE INDEX IF NOT EXISTS terms_acceptances_user_idx
  ON terms_acceptances(user_id, accepted_at DESC);

INSERT INTO terms_versions(version, title, summary, content, status, is_current, effective_at, published_at)
VALUES (
  '2026-08',
  'Terms of Service',
  'Open Domains is for lawful, non-commercial projects. Malicious use, phishing, spam, malware, gambling, adult content, impersonation and rights violations are prohibited.',
  $terms$## 1. Acceptance of Terms

By using Open Domains ("the Platform"), you agree to these Terms of Service. If you do not agree, do not use the Platform. We may update these terms at any time; continued use constitutes acceptance.

## 2. Eligibility

You must be at least 13 years old to use Open Domains. By using the Platform, you represent that you are legally capable of entering into a binding agreement. If you are under 18, you must have parental consent.

## 3. Acceptable Use

You may use Open Domains subdomains only for lawful purposes. You agree not to use any subdomain for:

- Adult or sexually explicit content of any kind
- Gambling or betting services of any kind
- Phishing, fraud, or deceptive practices
- Distributing malware, spyware, or ransomware
- Spam or unsolicited bulk communications
- Child sexual abuse material (CSAM) or any illegal content
- Hosting content that infringes intellectual property rights
- DDoS attacks, port scanning, or network abuse
- Impersonating other people, companies, or services
- Any activity that violates applicable laws

## 4. Subdomain Ownership and Approval

Subdomains are granted through a manual review process. Approval is at our sole discretion. We do not guarantee approval of any request. Approved subdomains remain the property of Open Domains — we grant you a revocable license to use them.

Open Domains reserves the right to delete, suspend, or revoke any domain or subdomain at any time, for any reason, and without prior notice or explanation. This includes but is not limited to violations of these Terms, abuse, inactivity, or any other reason at our sole discretion.

## 4a. Legal Responsibility

You accept full and sole legal responsibility for all content hosted under your subdomain. Open Domains bears no liability whatsoever for any content, claims, damages, fines, or legal proceedings arising from your use of the service or the content you host.

You agree to indemnify and hold harmless Open Domains, its operators, and affiliates from any claim, loss, liability, or expense (including legal fees) arising from your use of the Platform or violation of these Terms.

## 5. Non-Commercial Use and Fair Usage

Open Domains is provided exclusively for personal, educational, community, open-source, hobby, and other non-commercial projects. Commercial or business use is not permitted.

You must not use a subdomain for a business, company, paid service, revenue-generating project, client project, commercial promotion, advertising operation, online shop, or any other activity intended primarily for commercial gain.

You also agree not to abuse the service by hoarding subdomains, automating requests, or consuming disproportionate platform resources. We may reject, suspend, or revoke any subdomain that we reasonably believe is being used for a commercial or business purpose.

## 6. DNS Changes and Edits

All changes to DNS records require admin approval. You may not attempt to bypass the approval process. Any unauthorized or fraudulent attempts to modify DNS records will result in immediate account suspension.

## 7. Availability and Uptime

We provide the Platform "as is" and make no guarantees about uptime, availability, or continuity of service. DNS is provided through Cloudflare's infrastructure, which has its own terms and service levels. We are not liable for Cloudflare outages or changes to their service.

## 8. Termination

We may terminate or suspend your account and revoke all associated subdomains at any time, with or without notice, if you violate these Terms or for any other reason at our discretion. You may close your account at any time by contacting support.

## 9. Limitation of Liability

To the maximum extent permitted by law, Open Domains is not liable for any direct, indirect, incidental, special, or consequential damages arising from your use of the Platform, including loss of data, revenue, or business. Your sole remedy for dissatisfaction is to stop using the Platform.

## 10. Governing Law

These Terms of Service are governed by and construed in accordance with the laws of England and Wales, United Kingdom. You agree to submit to the exclusive jurisdiction of the courts of England and Wales in respect of any dispute or claim arising out of or in connection with these Terms or your use of the Platform.

## 11. Contact

For questions about these Terms, contact us at hello@open-domains.net or through our [Contact page](/contact).$terms$,
  'published', true, '2026-08-01T00:00:00Z', '2026-08-01T00:00:00Z'
)
ON CONFLICT (version) DO NOTHING;

INSERT INTO terms_acceptances(user_id, terms_version_id, version, accepted_at)
SELECT users.id, terms_versions.id, terms_versions.version, users.tos_accepted_at
FROM users
JOIN terms_versions ON terms_versions.version = users.tos_accepted_version
WHERE users.tos_accepted_at IS NOT NULL
ON CONFLICT (user_id, terms_version_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  client_id text PRIMARY KEY,
  client_name text NOT NULL,
  redirect_uris jsonb NOT NULL,
  token_endpoint_auth_method text NOT NULL DEFAULT 'none',
  client_secret_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mcp_oauth_clients ADD COLUMN IF NOT EXISTS token_endpoint_auth_method text NOT NULL DEFAULT 'none';
ALTER TABLE mcp_oauth_clients ADD COLUMN IF NOT EXISTS client_secret_hash text;

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  code_hash text PRIMARY KEY,
  client_id text NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  resource text,
  scope text NOT NULL DEFAULT 'rootminster',
  nonce text,
  mfa_verified_at timestamptz,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mcp_oauth_codes ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz;
ALTER TABLE mcp_oauth_codes ADD COLUMN IF NOT EXISTS nonce text;

CREATE TABLE IF NOT EXISTS mcp_oauth_consents (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id text NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  request_data jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_oauth_consents_expiry_idx ON mcp_oauth_consents(expires_at);

CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id text NOT NULL REFERENCES mcp_oauth_clients(client_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  access_token_hash text NOT NULL UNIQUE,
  refresh_token_hash text NOT NULL UNIQUE,
  resource text,
  scope text NOT NULL DEFAULT 'rootminster',
  mfa_verified_at timestamptz,
  access_expires_at timestamptz NOT NULL,
  refresh_expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mcp_oauth_tokens ADD COLUMN IF NOT EXISTS mfa_verified_at timestamptz;

CREATE INDEX IF NOT EXISTS mcp_oauth_tokens_user_idx ON mcp_oauth_tokens(user_id);
CREATE INDEX IF NOT EXISTS mcp_oauth_tokens_access_expiry_idx ON mcp_oauth_tokens(access_expires_at);

CREATE TABLE IF NOT EXISTS entity_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email citext,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entity_records_type_created_idx ON entity_records(entity_type, created_at DESC);
CREATE INDEX IF NOT EXISTS entity_records_data_gin_idx ON entity_records USING gin(data jsonb_path_ops);
CREATE INDEX IF NOT EXISTS entity_records_owner_idx ON entity_records(entity_type, (data->>'owner_id'));
CREATE INDEX IF NOT EXISTS entity_records_requester_idx ON entity_records(entity_type, (data->>'requester_id'));
CREATE INDEX IF NOT EXISTS entity_records_status_idx ON entity_records(entity_type, (data->>'status'));
CREATE INDEX IF NOT EXISTS entity_records_name_idx ON entity_records(entity_type, lower(data->>'name'));
CREATE INDEX IF NOT EXISTS entity_records_full_name_idx ON entity_records(entity_type, lower(data->>'full_name'));
CREATE INDEX IF NOT EXISTS entity_records_key_idx ON entity_records(entity_type, (data->>'key'));
CREATE UNIQUE INDEX IF NOT EXISTS domains_name_unique ON entity_records(lower(data->>'name')) WHERE entity_type = 'Domain';
CREATE UNIQUE INDEX IF NOT EXISTS platform_settings_key_unique ON entity_records((data->>'key')) WHERE entity_type = 'PlatformSettings';
CREATE UNIQUE INDEX IF NOT EXISTS cloudflare_record_unique ON entity_records((data->>'cloudflare_record_id'))
  WHERE entity_type = 'DnsRecord' AND data->>'cloudflare_record_id' IS NOT NULL AND data->>'cloudflare_record_id' <> '';

CREATE TABLE IF NOT EXISTS account_deletion_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  user_email citext NOT NULL,
  user_name text,
  user_role text,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied', 'failed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  decided_by_email citext,
  decision_reason text NOT NULL DEFAULT '',
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  deletion_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  notification_status text NOT NULL DEFAULT 'pending' CHECK (notification_status IN ('pending', 'sent', 'failed', 'not_required')),
  notification_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS account_deletion_requests_status_idx
  ON account_deletion_requests(status, requested_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS account_deletion_requests_pending_user_unique
  ON account_deletion_requests(user_id) WHERE status = 'pending' AND user_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS deleted_user_tombstones (
  user_id uuid PRIMARY KEY,
  user_email citext NOT NULL,
  user_role text,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  deleted_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  deleted_by_email citext,
  source text NOT NULL DEFAULT 'account_deletion'
);

CREATE INDEX IF NOT EXISTS deleted_user_tombstones_email_idx
  ON deleted_user_tombstones(lower(user_email));

CREATE TABLE IF NOT EXISTS schema_migrations (
  version text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS backup_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  trigger text NOT NULL CHECK (trigger IN ('manual', 'scheduled', 'pre_restore')),
  provider text NOT NULL DEFAULT 'cloudflare_r2',
  file_name text NOT NULL,
  object_key text,
  size_bytes bigint,
  checksum_sha256 text,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  verified_at timestamptz,
  deleted_at timestamptz,
  error_message text,
  created_by_id uuid REFERENCES users(id) ON DELETE SET NULL,
  created_by_email citext
);

ALTER TABLE backup_runs ADD COLUMN IF NOT EXISTS object_key text;
ALTER TABLE backup_runs ALTER COLUMN provider SET DEFAULT 'cloudflare_r2';

CREATE INDEX IF NOT EXISTS backup_runs_started_idx ON backup_runs(started_at DESC);
CREATE INDEX IF NOT EXISTS backup_runs_status_idx ON backup_runs(status, completed_at DESC);

CREATE TABLE IF NOT EXISTS backup_usage_monthly (
  month_key text PRIMARY KEY,
  class_a_operations integer NOT NULL DEFAULT 0 CHECK (class_a_operations >= 0),
  class_b_operations integer NOT NULL DEFAULT 0 CHECK (class_b_operations >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Inactive account cleanup. users.last_active_at is a durable activity marker,
-- because sessions are deleted once they expire. One open notice per user; a
-- notice is deleted as soon as the user is active again.
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_active_at timestamptz;
CREATE INDEX IF NOT EXISTS entity_records_created_by_idx ON entity_records(created_by_id) WHERE created_by_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS inactive_account_notices (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  user_email citext NOT NULL,
  last_activity_at timestamptz,
  notified_at timestamptz NOT NULL DEFAULT now(),
  closes_at timestamptz NOT NULL,
  reminder_sent_at timestamptz,
  closed_at timestamptz
);

CREATE INDEX IF NOT EXISTS inactive_account_notices_open_idx
  ON inactive_account_notices(closes_at) WHERE closed_at IS NULL;

CREATE TABLE IF NOT EXISTS scheduled_notifications (
  notification_key text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('sending', 'sent')),
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

-- Hosts listed by public malware and phishing feeds (threat_intel module). Kept apart
-- from staff blocklist entries and expired when a feed stops listing them.
CREATE TABLE IF NOT EXISTS threat_feed_hosts (
  host text NOT NULL,
  source text NOT NULL,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host, source)
);

CREATE INDEX IF NOT EXISTS threat_feed_hosts_host_idx ON threat_feed_hosts(host);
CREATE INDEX IF NOT EXISTS threat_feed_hosts_last_seen_idx ON threat_feed_hosts(last_seen_at);

-- The retired Google Drive integration stored OAuth credentials in module
-- settings. Remove those credentials and its short-lived authorization state
-- when upgrading an installation that tested the previous backup provider.
DELETE FROM entity_records
WHERE entity_type = 'PlatformSettings' AND data->>'key' = 'module:google_drive_backup';
DROP TABLE IF EXISTS backup_oauth_states;

-- Observer is the only store of findings and screenshot evidence, with its own
-- retention. Remove the copies Rootminster used to keep.
DELETE FROM entity_records WHERE entity_type = 'ObserverFinding';

-- Frozen copy of the retired GitHub registry (open-domains/register), refreshed
-- from the GitHub OAuth module. github_user_id is the numeric ID of the person
-- who opened the PR that added the domain file, when that PR names its owner.
CREATE TABLE IF NOT EXISTS legacy_domains (
  filename text PRIMARY KEY,
  subdomain text NOT NULL,
  domain text NOT NULL,
  owner_email text,
  owner_login text,
  github_user_id text,
  github_login text,
  pr_number integer,
  has_ns boolean NOT NULL DEFAULT false,
  record jsonb NOT NULL DEFAULT '{}'::jsonb,
  proxied boolean NOT NULL DEFAULT false,
  synced_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS legacy_domains_github_user_idx ON legacy_domains(github_user_id) WHERE github_user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS legacy_domains_owner_email_idx ON legacy_domains(lower(owner_email));

-- "Sign in with Open Domains" for the Hosting by Open Domains service
-- (server/routes/hosting-service.js). Same shape as the Design tables: one-use,
-- short-lived consent requests and PKCE authorization codes.
CREATE TABLE IF NOT EXISTS hosting_auth_requests (
  request_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  state text NOT NULL,
  challenge text NOT NULL,
  redirect_uri text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS hosting_auth_requests_expiry_idx ON hosting_auth_requests(expires_at);

CREATE TABLE IF NOT EXISTS hosting_auth_codes (
  code_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  challenge text NOT NULL,
  redirect_uri text NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE INDEX IF NOT EXISTS hosting_auth_codes_expiry_idx ON hosting_auth_codes(expires_at);
