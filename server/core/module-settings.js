import { config } from './config.js';
import { decryptSettingSecret, encryptSettingSecret } from './security.js';
import { store } from './store.js';

const MODULE_PREFIX = 'module_config:';
export const DEFAULT_TICKET_CATEGORIES = [
  'DNS help: What are you trying to set up? | Which records have you tried? | Any error messages or links?',
  'Request help: What do you need help with on your request? | Anything staff should know?',
  'Abuse report: Which site or subdomain is involved? | What is happening? | Links or evidence',
  'Account: What do you need help with? | When did the problem start?',
  'Other: How can we help?',
].join('\n');
const cache = new Map();
const CACHE_MS = 15_000;

export const MODULE_DEFINITIONS = Object.freeze({
  docker_engine: {
    name: 'Docker Engine', description: 'Monitor and control Docker Compose projects through the Hostinger VPS Docker Manager API.', defaultEnabled: false,
    fields: [
      { key: 'api_token', label: 'Hostinger API token', type: 'secret', required: true, description: 'Create a token in hPanel with access to the VPS containing these Docker projects.' },
      { key: 'virtual_machine_id', label: 'Virtual machine ID', type: 'text', required: true },
      { key: 'protected_projects', label: 'Additional protected projects', type: 'text', description: 'Comma-separated project names to hide and block. OpenDomains and Rootminster projects are always protected.' },
    ],
    env: () => ({
      enabled: Boolean(process.env.HOSTINGER_API_KEY && process.env.HOSTINGER_VIRTUAL_MACHINE_ID),
      api_token: process.env.HOSTINGER_API_KEY || '',
      virtual_machine_id: process.env.HOSTINGER_VIRTUAL_MACHINE_ID || '',
      protected_projects: process.env.HOSTINGER_PROTECTED_DOCKER_PROJECTS || '',
    }),
  },
  r2_backup: {
    name: 'Cloudflare R2 Backup', description: 'Encrypted PostgreSQL backups with strict free-tier storage and operation budgets.', defaultEnabled: false,
    fields: [
      { key: 'account_id', label: 'Cloudflare account ID', type: 'text', required: true },
      { key: 'bucket_name', label: 'R2 bucket name', type: 'text', required: true, description: 'Use a Standard storage bucket dedicated to Rootminster backups.' },
      { key: 'access_key_id', label: 'R2 access key ID', type: 'secret', required: true },
      { key: 'secret_access_key', label: 'R2 secret access key', type: 'secret', required: true },
      { key: 'path_prefix', label: 'Object path prefix', type: 'text', required: true },
      { key: 'frequency', label: 'Automatic backup frequency', type: 'select', options: [{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'manual', label: 'Manual only' }] },
      { key: 'backup_hour_utc', label: 'Backup hour (UTC)', type: 'number', min: 0, max: 23, step: 1 },
      { key: 'backup_weekday_utc', label: 'Weekly backup day', type: 'select', options: [{ value: '0', label: 'Sunday' }, { value: '1', label: 'Monday' }, { value: '2', label: 'Tuesday' }, { value: '3', label: 'Wednesday' }, { value: '4', label: 'Thursday' }, { value: '5', label: 'Friday' }, { value: '6', label: 'Saturday' }] },
      { key: 'retention_count', label: 'Backups to retain', type: 'number', min: 1, max: 365, step: 1 },
      { key: 'max_storage_gb', label: 'Maximum backup storage (GB)', type: 'number', min: 1, max: 9, step: 0.1, description: 'Hard-capped at 9 GB to retain 10% free-tier headroom.' },
      { key: 'max_class_a_monthly', label: 'Monthly Class A operation limit', type: 'number', min: 1, max: 900000, step: 1 },
      { key: 'max_class_b_monthly', label: 'Monthly Class B operation limit', type: 'number', min: 1, max: 9000000, step: 1 },
      { key: 'notify_on_failure', label: 'Email the platform contact when a backup fails', type: 'boolean' },
    ],
    env: () => ({ enabled: false, account_id: '', bucket_name: '', access_key_id: '', secret_access_key: '', path_prefix: 'rootminster', frequency: 'daily', backup_hour_utc: 2, backup_weekday_utc: '0', retention_count: 30, max_storage_gb: 9, max_class_a_monthly: 900000, max_class_b_monthly: 9000000, notify_on_failure: true }),
  },
  observer: {
    name: 'Observer', description: 'Policy scanner integration for approved subdomains, findings and screenshot evidence.', defaultEnabled: false,
    fields: [
      { key: 'shared_secret', label: 'Observer shared secret', type: 'secret', required: true, description: 'Must match OBSERVER_SHARED_SECRET in Observer.' },
      { key: 'observer_url', label: 'Observer staff URL', type: 'url', required: true, description: 'Staff-facing Observer origin protected by Cloudflare Access.' },
      { key: 'observer_internal_url', label: 'Observer internal URL', type: 'url', required: true, description: 'Internal URL Rootminster uses to trigger Observer scans, for example http://observer:8080.' },
    ],
    env: () => {
      const observerUrl = process.env.OBSERVER_URL || 'https://observer.open-domains.com';
      return {
        enabled: Boolean(process.env.OBSERVER_SHARED_SECRET),
        shared_secret: process.env.OBSERVER_SHARED_SECRET || '',
        observer_url: observerUrl,
        observer_internal_url: process.env.OBSERVER_INTERNAL_URL || observerUrl,
      };
    },
  },
  instant_approval: {
    name: 'Instant approval', description: 'Approve low-risk subdomain requests automatically once Observer finds nothing, then keep re-scanning them and pull them back to review if Observer later flags serious abuse.', defaultEnabled: false,
    fields: [
      { key: 'allowed_record_types', label: 'Record types eligible for instant approval', type: 'text', required: true, description: 'Comma-separated. Requests with any other record type always go to staff review. NS and MX are excluded by default because Observer cannot see what they serve.' },
      { key: 'min_account_age_days', label: 'Minimum account age (days)', type: 'number', min: 0, max: 365, step: 1 },
      { key: 'max_per_account_per_day', label: 'Instant approvals per account per day', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'max_per_day', label: 'Instant approvals per day (all accounts)', type: 'number', min: 1, max: 10000, step: 1, description: 'Once reached, further requests wait for staff review until the next UTC day.' },
      { key: 'recheck_minutes', label: 'First re-scan after approval (minutes)', type: 'number', min: 5, max: 1440, step: 1, description: 'Observer re-scans the live hostname after this delay, then daily.' },
      { key: 'monitoring_days', label: 'Monitoring period (days)', type: 'number', min: 1, max: 90, step: 1, description: 'How long instantly approved hostnames keep being re-scanned.' },
      { key: 'revoke_severity', label: 'Pull back to review at Observer severity', type: 'select', options: [{ value: 'critical', label: 'Critical only' }, { value: 'high', label: 'High or critical' }], description: 'Matching findings remove the DNS records and return the request to the staff queue.' },
    ],
    env: () => ({ enabled: false, allowed_record_types: 'A, AAAA, CNAME, TXT', min_account_age_days: 1, max_per_account_per_day: 1, max_per_day: 50, recheck_minutes: 30, monitoring_days: 14, revoke_severity: 'critical' }),
  },
  inactive_accounts: {
    name: 'Inactive account cleanup', description: 'Email accounts with no domains and no recent sign-in or activity, then close them if they stay inactive through a grace period. Any sign-in, including through a linked Google, GitHub or Discord account, cancels the closure.', defaultEnabled: false,
    fields: [
      { key: 'inactivity_days', label: 'Inactive after (days)', type: 'number', min: 30, max: 3650, step: 1, description: 'Accounts with no sign-in or other activity for this long, and no subdomains, DNS records, open requests or donations, get a notice.' },
      { key: 'grace_days', label: 'Grace period after notice (days)', type: 'number', min: 7, max: 365, step: 1, description: 'The account is closed this long after the notice unless the user signs in or is otherwise active again.' },
      { key: 'reminder_days', label: 'Reminder before closure (days)', type: 'number', min: 0, max: 30, step: 1, description: 'Send one reminder this many days before closure. Set to 0 for no reminder.' },
      { key: 'closure_action', label: 'When an account is closed', type: 'select', options: [{ value: 'delete', label: 'Delete the account and its data' }, { value: 'disable', label: 'Disable the account (reversible)' }] },
      { key: 'max_notices_per_run', label: 'Notices per daily run', type: 'number', min: 1, max: 1000, step: 1, description: 'Caps how many accounts are notified each day, so enabling this on a large backlog ramps up gradually.' },
      { key: 'max_closures_per_run', label: 'Closures per daily run', type: 'number', min: 1, max: 1000, step: 1 },
      { key: 'skip_emails', label: 'Skip notification emails', type: 'boolean', description: 'Send no notice, reminder or closure emails. Accounts are still listed under Notified Accounts and closed after the grace period unless they become active again, but their owners are not warned. Email delivery does not need to be set up while this is on.' },
    ],
    env: () => ({ enabled: false, inactivity_days: 365, grace_days: 30, reminder_days: 7, closure_action: 'delete', max_notices_per_run: 100, max_closures_per_run: 50, skip_emails: false }),
  },
  threat_intel: {
    name: 'Threat intelligence', description: 'Check live subdomains and new requests against Google Safe Browsing and public malware and phishing feeds. Matches open an abuse report for staff; nothing is suspended automatically.', defaultEnabled: false,
    fields: [
      { key: 'safe_browsing_api_key', label: 'Google Safe Browsing API key', type: 'secret', description: 'Optional. Safe Browsing Lookup API v4 key from Google Cloud. The free API is for non-commercial use.' },
      { key: 'feed_urlhaus', label: 'Import the URLhaus malware host list', type: 'boolean' },
      { key: 'feed_openphish', label: 'Import the OpenPhish phishing feed', type: 'boolean' },
      { key: 'block_feed_targets', label: 'Refuse new DNS records that point at a listed hostname', type: 'boolean', description: 'Applies to CNAME, MX, NS and SRV targets. Listed IP addresses are only flagged, since many sites share hosting IPs. Shared hosts such as github.io are never blocked as a whole.' },
      { key: 'feed_expiry_days', label: 'Drop feed entries not seen for (days)', type: 'number', min: 1, max: 90, step: 1 },
      { key: 'ignored_hosts', label: 'Hosts to ignore', type: 'text', description: 'Comma-separated hostnames or IPs that feeds list wrongly. They are never flagged or blocked.' },
      { key: 'notify_staff', label: 'Email staff a summary of new matches', type: 'boolean' },
    ],
    env: () => ({ enabled: false, safe_browsing_api_key: process.env.SAFE_BROWSING_API_KEY || '', feed_urlhaus: true, feed_openphish: true, block_feed_targets: true, feed_expiry_days: 7, ignored_hosts: '', notify_staff: true }),
  },
  glitchtip: {
    name: 'GlitchTip monitoring', description: 'Optional privacy-conscious browser and server error reporting with browser performance traces.', defaultEnabled: false,
    fields: [
      { key: 'dsn', label: 'Project DSN (public ingestion key)', type: 'url', required: true },
      { key: 'environment', label: 'Environment name', type: 'text', required: true },
      { key: 'error_sample_rate', label: 'Error sample rate', type: 'number', min: 0, max: 1, step: 0.05 },
      { key: 'trace_sample_rate', label: 'Performance trace sample rate', type: 'number', min: 0, max: 1, step: 0.05 },
    ],
    env: () => ({ enabled: false, dsn: '', environment: config.production ? 'production' : 'development', error_sample_rate: 1, trace_sample_rate: 0 }),
  },
  disposable_email: {
    name: 'Disposable Email Detection', description: 'Block registrations from known temporary email services and administrator-supplied domains.', defaultEnabled: false,
    fields: [
      { key: 'source_url', label: 'Disposable domain source URL', type: 'url', required: true },
      { key: 'additional_domains', label: 'Additional blocked domains (comma separated)', type: 'text' },
    ],
    env: () => ({ enabled: false, source_url: 'https://raw.githubusercontent.com/eramitgupta/disposable-email/refs/heads/main/disposable_email.json', additional_domains: '' }),
  },
  branding: {
    name: 'Branding Manager', description: 'Customize the platform name, logo, accent color, support link and Discord support invite.', defaultEnabled: false,
    fields: [
      { key: 'platform_name', label: 'Platform name', type: 'text', required: true },
      { key: 'short_name', label: 'Short name', type: 'text', required: true },
      { key: 'logo_url', label: 'Logo URL', type: 'url', required: true },
      { key: 'primary_color', label: 'Primary color (hex)', type: 'text', required: true },
      { key: 'support_url', label: 'Support URL', type: 'url' },
      { key: 'discord_invite_url', label: 'Discord support invite URL (discord.gg or discord.com/invite)', type: 'url' },
    ],
    env: () => ({ enabled: false, platform_name: 'Open Domains', short_name: 'Open Domains', logo_url: '/open-domains-icon.png', primary_color: '#2563eb', support_url: '/contact', discord_invite_url: config.discordInviteUrl }),
  },
  cloudflare: {
    name: 'Cloudflare DNS', description: 'Cloudflare zones, DNS records and synchronisation.', defaultEnabled: true,
    fields: [
      { key: 'api_token', label: 'API token', type: 'secret', required: true },
    ],
    env: () => ({ enabled: Boolean(config.cloudflareToken), api_token: config.cloudflareToken }),
  },
  email: {
    name: 'Email', description: 'SMTP delivery for verification links, password resets and status updates.', defaultEnabled: true,
    fields: [
      { key: 'host', label: 'SMTP host', type: 'text', required: true },
      { key: 'port', label: 'SMTP port', type: 'number', required: true },
      { key: 'secure', label: 'Use implicit TLS', type: 'boolean' },
      { key: 'user', label: 'SMTP username', type: 'text' },
      { key: 'password', label: 'SMTP password', type: 'secret' },
      { key: 'from', label: 'From address', type: 'text', required: true },
      { key: 'contact_email', label: 'Contact recipient', type: 'text', required: true },
      { key: 'require_verification', label: 'Require email verification for registration', type: 'boolean' },
    ],
    env: () => ({ enabled: Boolean(config.smtp.host), ...config.smtp, contact_email: config.contactEmail, require_verification: config.emailVerificationRequired }),
  },
  hostinger_mail: {
    name: 'Hostinger Mail', description: 'Send verification links, password resets and status updates through the Hostinger Mail API instead of SMTP.', defaultEnabled: false,
    fields: [
      { key: 'api_token', label: 'Hostinger Mail API token', type: 'secret', required: true, description: 'Create a Mail API token in hPanel for the email order that holds the sending mailbox.' },
      { key: 'mailbox_resource_id', label: 'Mailbox resource ID', type: 'text', description: 'Leave blank when the token manages a single mailbox; it is filled in on save.' },
      { key: 'display_name', label: 'Sender display name', type: 'text', description: 'Shown next to the mailbox address. Defaults to the name in the Email module From address.' },
    ],
    env: () => ({
      enabled: Boolean(process.env.HOSTINGER_MAIL_API_TOKEN),
      api_token: process.env.HOSTINGER_MAIL_API_TOKEN || '',
      mailbox_resource_id: process.env.HOSTINGER_MAIL_MAILBOX_ID || '',
      display_name: process.env.HOSTINGER_MAIL_DISPLAY_NAME || '',
    }),
  },
  turnstile: {
    name: 'Cloudflare Turnstile', description: 'Bot protection for public registration and request forms.', defaultEnabled: false,
    fields: [
      { key: 'site_key', label: 'Site key', type: 'text', required: true },
      { key: 'secret_key', label: 'Secret key', type: 'secret', required: true },
    ],
    env: () => ({ enabled: Boolean(config.turnstileSiteKey && config.turnstileSecret), site_key: config.turnstileSiteKey, secret_key: config.turnstileSecret }),
  },
  adsense: {
    name: 'Google AdSense', description: 'Show AdSense ads on guides, blog posts and their index pages. Ads never show on the homepage, account, legal or tool pages, or to signed-in staff and admins.', defaultEnabled: false,
    fields: [
      { key: 'publisher_id', label: 'Publisher ID', type: 'text', required: true, description: 'Your AdSense client ID, such as ca-pub-3119327652471615. It must match the line in public/ads.txt.' },
      { key: 'in_article_slot', label: 'In-article ad unit ID', type: 'text', description: 'Slot ID of an in-article ad unit, shown after the first few sections of each guide and post. Leave blank to show no ad there.' },
      { key: 'article_end_slot', label: 'End-of-article ad unit ID', type: 'text', description: 'Slot ID of a display ad unit, shown before Related Articles.' },
      { key: 'index_slot', label: 'Index page ad unit ID', type: 'text', description: 'Slot ID of a display ad unit, shown below the cards on the Guides and Blog pages.' },
    ],
    env: () => ({
      enabled: false,
      publisher_id: process.env.ADSENSE_PUBLISHER_ID || 'ca-pub-3119327652471615',
      in_article_slot: process.env.ADSENSE_IN_ARTICLE_SLOT || '',
      article_end_slot: process.env.ADSENSE_ARTICLE_END_SLOT || '',
      index_slot: process.env.ADSENSE_INDEX_SLOT || '',
    }),
  },
  donations: {
    name: 'Donations and Stripe', description: 'Stripe donations and donation-gated NS records.', defaultEnabled: false,
    fields: [
      { key: 'secret_key', label: 'Stripe secret key', type: 'secret', required: true },
      { key: 'webhook_secret', label: 'Stripe webhook secret', type: 'secret', required: true },
    ],
    env: () => ({ enabled: config.donationsEnabled, secret_key: config.stripeSecret, webhook_secret: config.stripeWebhookSecret }),
  },
  google_oauth: {
    name: 'Google OAuth', description: 'Allow users to register and sign in with Google.', defaultEnabled: false,
    fields: [
      { key: 'client_id', label: 'Client ID', type: 'text', required: true },
      { key: 'client_secret', label: 'Client secret', type: 'secret', required: true },
    ],
    env: () => ({ enabled: Boolean(config.googleClientId && config.googleClientSecret), client_id: config.googleClientId, client_secret: config.googleClientSecret }),
  },
  github_oauth: {
    name: 'GitHub OAuth', description: 'Allow users to register and sign in with GitHub.', defaultEnabled: false,
    fields: [
      { key: 'client_id', label: 'Client ID', type: 'text', required: true },
      { key: 'client_secret', label: 'Client secret', type: 'secret', required: true },
      { key: 'registry_url', label: 'Migration registry URL', type: 'url', description: 'The legacy registry index with each domain file and its owner email.' },
      { key: 'registry_repo', label: 'Legacy registry repository', type: 'text', description: 'owner/name of the old GitHub registry. Its merged pull requests tie each domain to the GitHub account that asked for it.' },
      { key: 'registry_token', label: 'GitHub token for the legacy registry', type: 'secret', description: 'Optional. A read-only token (no scopes needed for a public repository) used when syncing to read pull request authors. Without it, a sync keeps owner emails only.' },
    ],
    env: () => ({ enabled: Boolean(config.githubClientId && config.githubClientSecret), client_id: config.githubClientId, client_secret: config.githubClientSecret, registry_url: config.githubRegistryUrl, registry_repo: process.env.GITHUB_REGISTRY_REPO || 'open-domains/register', registry_token: process.env.GITHUB_REGISTRY_TOKEN || '' }),
  },
  social_signup_only: {
    name: 'Social-only sign-ups', description: 'Only let new users sign up with Google, GitHub or Discord. Creating an account with an email and password is turned off, including through the API. Existing password accounts can still sign in, verify their email and reset their password. Needs at least one sign-in provider module set up.', defaultEnabled: false,
    fields: [], env: () => ({ enabled: false }),
  },
  discord: {
    name: 'Discord', description: 'Discord sign-in, the slash command bot, support tickets, donor roles and /deploy, all from one Discord application. Turn on the parts you use below.', defaultEnabled: false,
    fields: [
      { key: 'application_id', label: 'Application ID', type: 'text', required: true, section: 'Application', description: 'From the Discord developer portal. Also used as the OAuth client ID unless you set one below.' },
      { key: 'sign_in_enabled', label: 'Discord sign-in', type: 'boolean', section: 'Sign-In', description: 'Let users register, sign in and link their account with Discord.' },
      { key: 'oauth_client_id', label: 'OAuth client ID', type: 'text', section: 'Sign-In', description: 'Leave blank to use the application ID.' },
      { key: 'oauth_client_secret', label: 'OAuth client secret', type: 'secret', section: 'Sign-In', requiredWhen: ['sign_in_enabled'] },
      { key: 'bot_enabled', label: 'Slash command bot', type: 'boolean', section: 'Bot', description: 'Signed slash commands for users and staff request management. Tickets, donor roles and /deploy need it.' },
      { key: 'public_key', label: 'Public key', type: 'secret', section: 'Bot', requiredWhen: ['bot_enabled'] },
      { key: 'bot_token', label: 'Bot token', type: 'secret', section: 'Bot', requiredWhen: ['bot_enabled'] },
      { key: 'guild_id', label: 'Development guild ID', type: 'text', section: 'Bot' },
      { key: 'donor_role_id', label: 'Donor role ID', type: 'text', section: 'Donor Role', description: 'Optional. Donors, including legacy donors, get this role when they donate, when they link Discord, and when you press Sync Donor Roles. The bot needs Manage Roles, and its own role must sit above this one.' },
      { key: 'donor_guild_id', label: 'Donor role server ID', type: 'text', section: 'Donor Role', description: 'The server that has the donor role. Leave blank to use the development guild ID.' },
      { key: 'tickets_enabled', label: 'Support tickets', type: 'boolean', section: 'Tickets', description: 'Support tickets in Discord with intake questions and subdomain selection from the linked account.' },
      { key: 'open_category_id', label: 'Open tickets category ID', type: 'text', section: 'Tickets', requiredWhen: ['tickets_enabled'], description: 'Each ticket gets its own private channel in this category. The bot needs Manage Channels, Manage Roles, View Channel, Send Messages, Read Message History and Embed Links on it.' },
      { key: 'closed_category_id', label: 'Closed tickets category ID', type: 'text', section: 'Tickets', requiredWhen: ['tickets_enabled'], description: 'Closed ticket channels move here and become read-only: the ticket opener and staff can still read them but not post. A category holds at most 50 channels, so set an automatic delete below.' },
      { key: 'staff_role_id', label: 'Staff role ID', type: 'text', section: 'Tickets', description: 'Can see and reply in every open ticket, and is pinged when one opens.' },
      { key: 'transcript_channel_id', label: 'Transcript log channel ID', type: 'text', section: 'Tickets', description: 'Optional staff-only channel that receives a transcript file when a ticket closes. Transcripts are always kept on the Tickets page.' },
      { key: 'delete_closed_after_days', label: 'Delete closed ticket channels after (days)', type: 'number', min: 0, max: 365, step: 1, section: 'Tickets', description: '0 keeps closed channels. The saved transcript is kept either way.' },
      { key: 'max_open_tickets', label: 'Open tickets per user', type: 'number', min: 1, max: 10, step: 1, section: 'Tickets' },
      { key: 'ticket_categories', label: 'Categories and questions', type: 'textarea', section: 'Tickets', description: 'One category per line: "Name: first question | second question". Up to 10 categories and 5 questions each; questions are cut to 45 characters.' },
      { key: 'deploy_enabled', label: 'Redeploy with /deploy', type: 'boolean', section: 'Deploy', description: 'Lets admins, or staff, redeploy the site with /deploy in Discord. Runs the update script through the deploy runner on the server.' },
      { key: 'deploy_runner_url', label: 'Deploy runner URL', type: 'url', section: 'Deploy', requiredWhen: ['deploy_enabled'], description: 'Where the app reaches the runner on the host, for example http://host.docker.internal:9787. See docs/discord-deploy.md.' },
      { key: 'deploy_shared_secret', label: 'Runner shared secret', type: 'secret', section: 'Deploy', requiredWhen: ['deploy_enabled'], description: 'Must match DEPLOY_RUNNER_SECRET on the server. At least 32 characters.' },
      { key: 'deploy_allowed_roles', label: 'Who can redeploy', type: 'select', section: 'Deploy', options: [{ value: 'admin', label: 'Admins only' }, { value: 'staff', label: 'Staff and admins' }] },
      { key: 'deploy_log_channel_id', label: 'Deploy log channel ID', type: 'text', section: 'Deploy', description: 'Optional staff channel that gets a message when a redeploy starts and finishes.' },
    ],
    env: () => {
      const signIn = Boolean(config.discordClientId && config.discordClientSecret);
      const deploy = Boolean(process.env.DEPLOY_RUNNER_URL && process.env.DEPLOY_RUNNER_SECRET);
      return {
        enabled: config.discordBot.enabled || signIn,
        application_id: config.discordBot.applicationId || config.discordClientId,
        sign_in_enabled: signIn,
        bot_enabled: config.discordBot.enabled,
        oauth_client_id: config.discordClientId && config.discordClientId !== config.discordBot.applicationId ? config.discordClientId : '',
        oauth_client_secret: config.discordClientSecret,
        public_key: config.discordBot.publicKey,
        bot_token: config.discordBot.token,
        guild_id: config.discordBot.guildId,
        donor_role_id: process.env.DISCORD_DONOR_ROLE_ID || '',
        donor_guild_id: process.env.DISCORD_DONOR_GUILD_ID || '',
        tickets_enabled: false, open_category_id: '', closed_category_id: '', staff_role_id: '', transcript_channel_id: '', delete_closed_after_days: 14, max_open_tickets: 3, ticket_categories: DEFAULT_TICKET_CATEGORIES,
        deploy_enabled: deploy,
        deploy_runner_url: process.env.DEPLOY_RUNNER_URL || '',
        deploy_shared_secret: process.env.DEPLOY_RUNNER_SECRET || '',
        deploy_allowed_roles: process.env.DEPLOY_ALLOWED_ROLES === 'staff' ? 'staff' : 'admin',
        deploy_log_channel_id: process.env.DEPLOY_LOG_CHANNEL_ID || '',
      };
    },
  },
  mcp: {
    name: 'MCP server', description: 'Role-aware ChatGPT and Claude account tools.', defaultEnabled: true,
    fields: [], env: () => ({ enabled: config.mcpEnabled }),
  },
  analytics: {
    name: 'Umami analytics', description: 'Per-subdomain analytics dashboards.', defaultEnabled: false,
    fields: [
      { key: 'base_url', label: 'Umami base URL', type: 'url', required: true },
      { key: 'api_endpoint', label: 'API endpoint', type: 'url' },
      { key: 'user_id', label: 'API user ID', type: 'text' },
      { key: 'api_secret', label: 'API client secret', type: 'secret' },
      { key: 'website_id', label: 'Website ID', type: 'text' },
    ],
    env: () => ({ enabled: Boolean(process.env.UMAMI_URL || process.env.UMAMI_API_URL), base_url: process.env.UMAMI_URL || process.env.UMAMI_BASE_URL || config.umami.apiUrl, api_endpoint: process.env.UMAMI_API_CLIENT_ENDPOINT || '', user_id: process.env.UMAMI_API_CLIENT_USER_ID || process.env.UMAMI_USER_ID || config.umami.username, api_secret: process.env.UMAMI_API_CLIENT_SECRET || process.env.UMAMI_APP_SECRET || config.umami.password, website_id: process.env.UMAMI_WEBSITE_ID || config.umami.websiteId }),
  },
  hosting: {
    name: 'Hosting by Open Domains', description: 'Free static site hosting on the Open Domains server. Rootminster checks, scans with ClamAV and stores each upload as a versioned folder; Caddy serves the folder read-only behind the Cloudflare proxy. See docs/hosting.md.', defaultEnabled: false,
    fields: [
      { key: 'storage_root', label: 'Hosting volume path', type: 'text', required: true, description: 'Where the hosting volume is mounted in the Rootminster and jobs containers, for example /srv/hosting. Caddy mounts the same folder read-only.' },
      { key: 'origin_ipv4', label: 'Hosting server IPv4 address', type: 'text', required: true, description: 'Hosted subdomains get a proxied A record pointing here.' },
      { key: 'origin_ipv6', label: 'Hosting server IPv6 address', type: 'text', description: 'Optional. Adds a proxied AAAA record too.' },
      { key: 'clamav_host', label: 'ClamAV host', type: 'text', required: true, description: 'The clamd container name on the Docker network, for example clamav.' },
      { key: 'clamav_port', label: 'ClamAV port', type: 'number', min: 1, max: 65535, step: 1 },
      { key: 'admins_only', label: 'Only allow administrators to publish', type: 'boolean', description: 'Keep this on while hosting is being tested.' },
      { key: 'min_account_age_days', label: 'Minimum account age (days)', type: 'number', min: 0, max: 365, step: 1, description: 'Donors can host straight away.' },
      { key: 'max_sites_per_account', label: 'Sites per account', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'max_account_mb', label: 'Storage per account (MB)', type: 'number', min: 1, max: 2048, step: 1, description: 'Saved versions count toward it.' },
      { key: 'max_files', label: 'Files per site', type: 'number', min: 1, max: 20000, step: 1 },
      { key: 'max_file_mb', label: 'Largest single file (MB)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'max_versions', label: 'Saved versions per site', type: 'number', min: 1, max: 20, step: 1 },
      { key: 'pool_gb', label: 'Total hosting storage (GB)', type: 'number', min: 1, max: 10000, step: 1, description: 'Uploads are refused once every site together would pass this.' },
      { key: 'publishes_per_hour', label: 'Publishes per account per hour', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'hold_suspicious', label: 'Hold suspicious sites for staff review', type: 'boolean', description: 'Pages with password or card boxes, forms that mention a protected brand, forms that send elsewhere, or links to hosts on the threat feeds wait for staff instead of going live.' },
    ],
    env: () => ({
      enabled: false,
      storage_root: process.env.HOSTING_ROOT || '/srv/hosting',
      origin_ipv4: process.env.HOSTING_ORIGIN_IPV4 || '',
      origin_ipv6: process.env.HOSTING_ORIGIN_IPV6 || '',
      clamav_host: process.env.CLAMAV_HOST || 'clamav',
      clamav_port: Number(process.env.CLAMAV_PORT) || 3310,
      admins_only: true,
      min_account_age_days: 30,
      max_sites_per_account: 1,
      max_account_mb: 100,
      max_files: 1000,
      max_file_mb: 25,
      max_versions: 5,
      pool_gb: 50,
      publishes_per_hour: 10,
      hold_suspicious: true,
    }),
  },
  design: {
    name: 'Design by Open-Domains', description: 'Rootminster authorization, GitHub publishing and Open-Domains DNS for the Design site builder.', defaultEnabled: false,
    fields: [
      { key: 'base_url', label: 'Design base URL', type: 'url', required: true, description: 'The public Design origin. Production should use https://design.open-domains.com.' },
      { key: 'service_secret', label: 'Design service secret', type: 'secret', required: true, description: 'Use the same secret as ROOTMINSTER_CLIENT_SECRET in the Design service.' },
      { key: 'admins_only', label: 'Only allow Rootminster administrators', type: 'boolean', description: 'Keep this enabled while Design is being tested.' },
      { key: 'github_client_id', label: 'GitHub OAuth client ID', type: 'text', required: true },
      { key: 'github_client_secret', label: 'GitHub OAuth client secret', type: 'secret', required: true },
      { key: 'repository_visibility', label: 'Generated repository visibility', type: 'select', options: [{ value: 'public', label: 'Public' }, { value: 'private', label: 'Private' }] },
    ],
    env: () => ({
      enabled: false,
      base_url: 'https://design.open-domains.com',
      service_secret: '',
      admins_only: true,
      github_client_id: '',
      github_client_secret: '',
      repository_visibility: 'public',
    }),
  },
});

// The Discord module holds sign-in, the bot, tickets and /deploy together.
// These read-only views give each part the settings shape it has always used.
const discordBotReady = (discord) => Boolean(discord.enabled && discord.bot_enabled && discord.application_id && discord.public_key && discord.bot_token);
const MODULE_VIEWS = Object.freeze({
  discord_bot: {
    from: 'discord',
    view: (discord) => ({
      enabled: discordBotReady(discord),
      application_id: discord.application_id, public_key: discord.public_key, bot_token: discord.bot_token, guild_id: discord.guild_id,
      donor_role_id: discord.donor_role_id, donor_guild_id: discord.donor_guild_id,
    }),
  },
  discord_oauth: {
    from: 'discord',
    view: (discord) => ({
      enabled: Boolean(discord.enabled && discord.sign_in_enabled),
      client_id: discord.oauth_client_id || discord.application_id,
      client_secret: discord.oauth_client_secret,
    }),
  },
  discord_tickets: {
    from: 'discord',
    view: (discord) => ({
      enabled: Boolean(discordBotReady(discord) && discord.tickets_enabled),
      open_category_id: discord.open_category_id, closed_category_id: discord.closed_category_id, staff_role_id: discord.staff_role_id,
      transcript_channel_id: discord.transcript_channel_id, delete_closed_after_days: discord.delete_closed_after_days,
      max_open_tickets: discord.max_open_tickets, categories: discord.ticket_categories,
    }),
  },
  discord_deploy: {
    from: 'discord',
    view: (discord) => ({
      enabled: Boolean(discordBotReady(discord) && discord.deploy_enabled),
      runner_url: discord.deploy_runner_url, shared_secret: discord.deploy_shared_secret,
      allowed_roles: discord.deploy_allowed_roles, log_channel_id: discord.deploy_log_channel_id,
    }),
  },
});

// A field is required when the module is on and, for requiredWhen, when any of
// the named switches is on too.
function fieldRequired(field, values) {
  if (field.required) return true;
  return Boolean(field.requiredWhen?.some((key) => values[key] === true));
}

function secretKeys(definition) {
  return new Set(definition.fields.filter((field) => field.type === 'secret').map((field) => field.key));
}

function normaliseField(field, value) {
  if (field.type === 'boolean') return value === true || value === 'true';
  if (field.type === 'number') {
    const minimum = Number.isFinite(field.min) ? field.min : 0;
    const maximum = Number.isFinite(field.max) ? field.max : 10_000_000;
    return Math.max(minimum, Math.min(Number(value) || 0, maximum));
  }
  if (field.type === 'select') {
    const selected = String(value ?? '');
    return field.options?.some((option) => option.value === selected) ? selected : String(field.options?.[0]?.value || '');
  }
  return String(value ?? '').trim().slice(0, field.type === 'secret' ? 10_000 : field.type === 'textarea' ? 5_000 : 2_000);
}

async function storedModule(id) {
  const rows = await store.filter('PlatformSettings', { key: `${MODULE_PREFIX}${id}` }, '-created_date', 1);
  if (!rows[0]?.value) return null;
  try { return { record: rows[0], value: JSON.parse(rows[0].value) }; } catch { return null; }
}

export async function getModuleConfig(id, { fresh = false } = {}) {
  const moduleView = MODULE_VIEWS[id];
  if (moduleView) return moduleView.view(await getModuleConfig(moduleView.from, { fresh }));
  const definition = MODULE_DEFINITIONS[id];
  if (!definition) throw Object.assign(new Error('Unknown module'), { status: 404 });
  const cached = cache.get(id);
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const stored = await storedModule(id);
  const environment = definition.env();
  const source = stored ? stored.value : environment;
  const secrets = secretKeys(definition);
  const value = { enabled: source.enabled ?? definition.defaultEnabled };
  for (const field of definition.fields) {
    const raw = source[field.key];
    if (secrets.has(field.key) && String(raw || '').startsWith('enc:v1:')) {
      try {
        value[field.key] = decryptSettingSecret(raw);
      } catch (error) {
        // During upgrades an encrypted database setting can outlive the bootstrap
        // key in one process. Keep legacy ENV credentials usable as a recovery
        // path, but only for the explicit "key missing" case. Authentication
        // failures from a changed/wrong key must still surface.
        if (error?.status === 503 && environment[field.key]) value[field.key] = normaliseField(field, environment[field.key]);
        else throw error;
      }
    } else {
      value[field.key] = normaliseField(field, raw);
    }
  }
  cache.set(id, { at: Date.now(), value });
  return value;
}

export async function saveModule(id, input, actor, { importEnvironment = false } = {}) {
  const definition = MODULE_DEFINITIONS[id];
  if (!definition) throw Object.assign(new Error('Unknown module'), { status: 404 });
  const existing = await storedModule(id);
  const current = existing?.value || {};
  const environment = definition.env();
  const secrets = secretKeys(definition);
  const output = { enabled: input.enabled ?? current.enabled ?? environment.enabled ?? definition.defaultEnabled };
  for (const field of definition.fields) {
    let supplied = importEnvironment ? environment[field.key] : input.settings?.[field.key];
    if (secrets.has(field.key)) {
      if (input.clear_secrets?.includes(field.key)) supplied = '';
      if (supplied === undefined || supplied === '') {
        output[field.key] = current[field.key] || (environment[field.key] ? encryptSettingSecret(environment[field.key]) : '');
      } else output[field.key] = encryptSettingSecret(normaliseField(field, supplied));
    } else {
      output[field.key] = normaliseField(field, supplied === undefined ? (current[field.key] ?? environment[field.key]) : supplied);
    }
  }
  if (id === 'discord' && output.enabled && !output.bot_enabled && (output.tickets_enabled || output.deploy_enabled)) {
    throw Object.assign(new Error('Turn on the slash command bot before support tickets or /deploy'), { status: 400 });
  }
  if (output.enabled) {
    const missing = definition.fields.filter((field) => fieldRequired(field, output) && !output[field.key]).map((field) => field.label);
    if (missing.length) throw Object.assign(new Error(`Configure ${missing.join(', ')} before enabling ${definition.name}`), { status: 400 });
  }
  if (id === 'glitchtip' && output.enabled) {
    const { buildEnvelopeEndpoint } = await import('../integrations/glitchtip.js');
    buildEnvelopeEndpoint(output.dsn);
  }
  if (id === 'hostinger_mail' && output.enabled) {
    const { resolveHostingerMailbox } = await import('../integrations/hostinger-mail.js');
    const mailbox = await resolveHostingerMailbox({ ...output, api_token: decryptSettingSecret(output.api_token) });
    output.mailbox_resource_id = mailbox.resourceId;
  }
  if (id === 'discord' && output.enabled && output.deploy_enabled) {
    let url;
    try { url = new URL(output.deploy_runner_url); } catch { url = null; }
    if (!url || !['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw Object.assign(new Error('Deploy runner URL must be an http or https address'), { status: 400 });
    if (decryptSettingSecret(output.deploy_shared_secret).length < 32) throw Object.assign(new Error('Runner shared secret must be at least 32 characters'), { status: 400 });
  }
  if (id === 'discord') {
    const { validateDonorRoleSettings } = await import('../lib/discord-donor-role.js');
    validateDonorRoleSettings(output);
  }
  if (id === 'social_signup_only' && output.enabled) {
    const { configuredSocialProviders } = await import('../lib/signup-policy.js');
    if (!(await configuredSocialProviders({ fresh: true })).length) throw Object.assign(new Error('Set up Google, GitHub or Discord sign-in before turning on social-only sign-ups'), { status: 400 });
  }
  if (id === 'r2_backup' && output.enabled) {
    const { validateR2Settings } = await import('../lib/backup-service.js');
    validateR2Settings(output);
  }
  const data = { key: `${MODULE_PREFIX}${id}`, value: JSON.stringify(output), description: `${definition.name} module configuration` };
  if (existing?.record) await store.update('PlatformSettings', existing.record.id, data);
  else await store.create('PlatformSettings', data, actor);
  cache.delete(id);
  return getModuleConfig(id, { fresh: true });
}

// Discord sign-in, tickets and /deploy used to be separate modules. Fold any
// saved copies into the Discord module and delete them. Secrets stay encrypted
// with the same key, so they are copied as they are.
const LEGACY_DISCORD_MODULES = Object.freeze({
  discord_oauth: { enabled: 'sign_in_enabled', client_id: 'oauth_client_id', client_secret: 'oauth_client_secret' },
  discord_tickets: {
    enabled: 'tickets_enabled', open_category_id: 'open_category_id', closed_category_id: 'closed_category_id', staff_role_id: 'staff_role_id',
    transcript_channel_id: 'transcript_channel_id', delete_closed_after_days: 'delete_closed_after_days', max_open_tickets: 'max_open_tickets', categories: 'ticket_categories',
  },
  discord_deploy: { enabled: 'deploy_enabled', runner_url: 'deploy_runner_url', shared_secret: 'deploy_shared_secret', allowed_roles: 'deploy_allowed_roles', log_channel_id: 'deploy_log_channel_id' },
});

export async function mergeLegacyDiscordModules() {
  const legacy = {};
  for (const id of Object.keys(LEGACY_DISCORD_MODULES)) {
    const rows = await store.filter('PlatformSettings', { key: `${MODULE_PREFIX}${id}` }, '-created_date', 10);
    if (rows.length) legacy[id] = { rows, value: (() => { try { return JSON.parse(rows[0].value || '{}'); } catch { return {}; } })() };
  }
  const definition = MODULE_DEFINITIONS.discord;
  const existing = await storedModule('discord');
  // A saved bot from before the merge has no bot switch yet: its old on/off becomes it.
  const needsBotSwitch = Boolean(existing && existing.value.bot_enabled === undefined);
  if (!Object.keys(legacy).length && !needsBotSwitch) return { merged: [] };
  let merged;
  if (existing) {
    merged = { ...existing.value, bot_enabled: Boolean(existing.value.bot_enabled ?? existing.value.enabled) };
  } else {
    // The bot ran from environment variables. Keep them, encrypting the secrets.
    const environment = definition.env();
    const secrets = secretKeys(definition);
    merged = { ...environment, sign_in_enabled: false, deploy_enabled: false };
    for (const key of secrets) merged[key] = environment[key] ? encryptSettingSecret(environment[key]) : '';
  }
  for (const [id, { value }] of Object.entries(legacy)) {
    for (const [from, to] of Object.entries(LEGACY_DISCORD_MODULES[id])) {
      if (value[from] !== undefined) merged[to] = from === 'enabled' ? value[from] === true : value[from];
    }
  }
  if (legacy.discord_oauth) {
    if (!merged.application_id) merged.application_id = merged.oauth_client_id || '';
    if (merged.oauth_client_id === merged.application_id) merged.oauth_client_id = '';
  }
  merged.enabled = Boolean(existing?.value.enabled || merged.sign_in_enabled || merged.tickets_enabled || merged.deploy_enabled);
  const data = { key: `${MODULE_PREFIX}discord`, value: JSON.stringify(merged), description: `${definition.name} module configuration` };
  if (existing?.record) await store.update('PlatformSettings', existing.record.id, data);
  else await store.create('PlatformSettings', data);
  for (const { rows } of Object.values(legacy)) {
    for (const row of rows) await store.delete('PlatformSettings', row.id);
  }
  cache.delete('discord');
  return { merged: Object.keys(legacy) };
}

function adminView(id, definition, runtime, stored) {
  const secrets = secretKeys(definition);
  return {
    id, name: definition.name, description: definition.description, enabled: Boolean(runtime.enabled),
    source: stored ? 'database' : 'environment',
    fields: definition.fields.filter((field) => !field.internal).map((field) => ({
      ...field,
      value: secrets.has(field.key) ? '' : runtime[field.key],
      configured: secrets.has(field.key) ? Boolean(runtime[field.key]) : undefined,
    })),
  };
}

export async function registerModuleSettingsRoutes(app) {
  app.get('/api/admin/modules', async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    const modules = await Promise.all(Object.entries(MODULE_DEFINITIONS).map(async ([id, definition]) => {
      const [runtime, stored] = await Promise.all([getModuleConfig(id, { fresh: true }), storedModule(id)]);
      return adminView(id, definition, runtime, stored);
    }));
    return { modules, encryption_configured: Boolean(process.env.MODULE_ENCRYPTION_KEY || process.env.TOTP_ENCRYPTION_KEY) };
  });

  app.get('/api/admin/modules/inactive_accounts/notices', async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    const [{ pool }, { inactivitySettings, listInactiveAccountNotices }] = await Promise.all([import('./database.js'), import('../lib/inactive-accounts.js')]);
    const settings = inactivitySettings(await getModuleConfig('inactive_accounts', { fresh: true }));
    return { settings, notices: await listInactiveAccountNotices(pool, settings) };
  });

  app.post('/api/admin/modules/discord/sync-donor-roles', { config: { rateLimit: { max: 3, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    const { donorRoles } = await import('../lib/discord-donor-role.js');
    try {
      const summary = await donorRoles.syncAll();
      await store.create('AuditLog', { actor_email: actor.email, actor_role: actor.role, action: 'discord_donor_roles_synced', entity_type: 'PlatformSettings', description: `Synced the Discord donor role: ${summary.assigned} assigned, ${summary.not_in_server} not in the server, ${summary.failed} failed, of ${summary.donors} linked donors` }, actor).catch(() => {});
      return { success: true, ...summary };
    } catch (error) {
      if (!error.status) request.log.error({ err: error }, 'Discord donor role sync failed');
      return reply.code(error.status || 500).send({ error: error.status ? error.message : 'Could not sync donor roles', ...(error.summary || {}) });
    }
  });

  app.post('/api/admin/modules/inactive_accounts/test-email', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    const [{ sendEmail }, { sendInactivityTestEmail }, { platformName }] = await Promise.all([import('./mail.js'), import('../lib/inactive-accounts.js'), import('../lib/platform-name.js')]);
    try {
      const result = await sendInactivityTestEmail({
        to: request.body?.email,
        kind: request.body?.kind,
        actor,
        settings: await getModuleConfig('inactive_accounts', { fresh: true }),
        sendEmail,
        appUrl: config.appUrl,
        platformName: await platformName(),
      });
      return { success: true, ...result };
    } catch (error) {
      return reply.code(error.status || 500).send({ error: error.status ? error.message : 'Could not send the test email' });
    }
  });

  app.put('/api/admin/modules/:id', async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    try {
      const runtime = await saveModule(request.params.id, request.body || {}, actor);
      if (request.params.id === 'glitchtip') {
        const { configureServerGlitchTip } = await import('../integrations/glitchtip.js');
        await configureServerGlitchTip(runtime);
      }
      await store.create('AuditLog', { actor_email: actor.email, actor_role: actor.role, action: 'module_configuration_updated', entity_type: 'PlatformSettings', description: `${MODULE_DEFINITIONS[request.params.id].name} module updated; enabled=${runtime.enabled}` }, actor);
      return { module: adminView(request.params.id, MODULE_DEFINITIONS[request.params.id], runtime, true) };
    } catch (error) {
      return reply.code(error.status || 400).send({ error: error.message });
    }
  });

  app.post('/api/admin/modules/import-environment', async (request, reply) => {
    const { authenticateRequest } = await import('../routes/auth.js');
    const actor = await authenticateRequest(request);
    if (!actor || actor.role !== 'admin') return reply.code(403).send({ error: 'Forbidden' });
    if (!process.env.MODULE_ENCRYPTION_KEY && !process.env.TOTP_ENCRYPTION_KEY) return reply.code(503).send({ error: 'Configure MODULE_ENCRYPTION_KEY before importing secrets' });
    await Promise.all(Object.keys(MODULE_DEFINITIONS).map((id) => saveModule(id, {}, actor, { importEnvironment: true })));
    await store.create('AuditLog', { actor_email: actor.email, actor_role: actor.role, action: 'module_environment_imported', entity_type: 'PlatformSettings', description: 'Imported optional module configuration from environment variables into encrypted database settings' }, actor);
    return { success: true };
  });
}
