import cron from 'node-cron';
import { pool, withAdvisoryLock } from './core/database.js';
import { invokeInternal } from './core/function-runner.js';
import { runScheduledBackup } from './lib/backup-service.js';
import { purgeApprovedAccountDeletionRequests } from './lib/account-deletion-retention.js';
import { config } from './core/config.js';
import { sendEmail } from './core/mail.js';
import { getModuleConfig } from './core/module-settings.js';
import { store } from './core/store.js';
import { deleteUserAccounts } from './lib/admin-user-deletion.js';
import { runInactiveAccountCleanup } from './lib/inactive-accounts.js';
import { cleanupExpiredAcmeChallenges } from './lib/acme-challenges.js';
import { syncFeeds } from './lib/threat-intel.js';
import { scanLiveSubdomains } from './lib/threat-intel-scan.js';
import { refreshShowcaseHealth } from './lib/showcase-health.js';
import { createDiscordApi, createDiscordTickets } from './lib/discord-tickets.js';
import { refreshAllDomainCapacity } from './lib/zone-record-limit.js';
import { refreshAllDomainExpiry } from './lib/domain-expiry.js';
import { syncWildcards } from './lib/hosting-dns.js';

const systemActor = { id: null, email: 'system@rootminster.local', role: 'admin', full_name: 'Rootminster Jobs' };

async function run(name, body = {}) {
  return withAdvisoryLock(`rootminster:${name}`, async () => {
    try {
      await invokeInternal(name, body, systemActor);
      console.log(`[jobs] ${name} completed`);
    } catch (error) {
      console.error(`[jobs] ${name} failed`, error);
    }
  });
}

cron.schedule('15 3 * * *', () => run('cleanupPendingDonations'), { timezone: 'UTC' });
// Ownership integrity is important application state, not just UI state. Reconcile every day
// rather than waiting a week, and also run once when the job process starts below.
cron.schedule('30 3 * * *', () => run('cleanupSuspendedRecords'), { timezone: 'UTC' });
cron.schedule('0 2 */6 * *', () => run('scheduledSync'), { timezone: 'UTC' });
cron.schedule('0 3 1 */2 *', () => run('verifyDnsRecords'), { timezone: 'UTC' });
cron.schedule('0 4,12,20 * * *', () => run('observerScanAll'), { timezone: 'UTC' });
// Re-scan instantly approved subdomains during their monitoring period.
cron.schedule('*/5 * * * *', () => run('instantApprovalRecheck'), { timezone: 'UTC' });
cron.schedule('0 23 * * 0', () => run('weeklyStatsDiscord'), { timezone: 'UTC' });
// ACME DNS-01 challenge TXT records live for at most a day.
cron.schedule('20 * * * *', () => withAdvisoryLock('rootminster:acmeChallengeCleanup', async () => {
  try {
    const summary = await cleanupExpiredAcmeChallenges({
      store,
      deleteRecord: (record) => invokeInternal('manageDnsRecord', { action: 'delete', record_id: record.id }, systemActor),
    });
    if (summary.deleted || summary.failed) console.log('[jobs] ACME challenge cleanup', summary);
  } catch (error) {
    console.error('[jobs] ACME challenge cleanup failed', error);
  }
}), { timezone: 'UTC' });
// Threat intelligence: refresh the imported feeds, then check every live subdomain.
cron.schedule('10 5 * * *', () => withAdvisoryLock('rootminster:threatIntel', async () => {
  try {
    const settings = await getModuleConfig('threat_intel', { fresh: true });
    if (!settings.enabled) return;
    const feeds = await syncFeeds({ db: pool, settings });
    const scan = await scanLiveSubdomains({
      store,
      db: pool,
      settings,
      sendStaffEmail: async ({ subject, body }) => {
        const staff = (await store.list('User', 'email', 10_000)).filter((user) => ['admin', 'staff'].includes(user.role) && user.status === 'active');
        await Promise.all(staff.map((user) => sendEmail({ to: user.email, subject, body }).catch(() => null)));
      },
    });
    console.log('[jobs] threat intelligence', { feeds, scan });
  } catch (error) {
    console.error('[jobs] threat intelligence failed', error);
  }
}), { timezone: 'UTC' });
// Showcase listings hide themselves while their subdomain fails its DNS health check.
cron.schedule('40 5 * * *', () => withAdvisoryLock('rootminster:showcaseHealth', async () => {
  try {
    const summary = await refreshShowcaseHealth({ store });
    if (summary.checked) console.log('[jobs] showcase health', summary);
  } catch (error) {
    console.error('[jobs] showcase health failed', error);
  }
}), { timezone: 'UTC' });
// Hosting by Open Domains: keep the proxied * record on every main domain (new domains pick it
// up within the hour) and move hosting records along if the server address changes.
cron.schedule('35 * * * *', () => withAdvisoryLock('rootminster:hostingWildcards', async () => {
  try {
    const settings = await getModuleConfig('hosting_service', { fresh: true });
    if (!settings.enabled || !settings.manage_wildcards || !settings.origin_ipv4) return;
    const report = await syncWildcards(settings);
    const changed = report.filter((item) => item.created || item.updated || item.removed || item.moved || item.error);
    if (changed.length) console.log('[jobs] hosting wildcards', changed);
  } catch (error) {
    console.error('[jobs] hosting wildcards failed', error);
  }
}), { timezone: 'UTC' });
// DNS record limits: close domains that are nearly full to new requests and reopen them once
// records or open requests free up room. Changes in the app refresh this too; this catches the rest.
cron.schedule('25 * * * *', () => withAdvisoryLock('rootminster:domainRecordCapacity', async () => {
  try {
    const results = await refreshAllDomainCapacity();
    const changed = results.filter((result) => result.changed || result.error);
    if (changed.length) console.log('[jobs] domain record capacity', changed);
  } catch (error) {
    console.error('[jobs] domain record capacity failed', error);
  }
}), { timezone: 'UTC' });
// Main domain registration expiry: refresh the dates shown on Admin Overview and Admin Settings.
cron.schedule('5 6 * * *', () => withAdvisoryLock('rootminster:domainExpiry', async () => {
  try {
    const results = await refreshAllDomainExpiry();
    const notable = results.filter((result) => result.changed || result.error);
    if (notable.length) console.log('[jobs] domain expiry', notable);
  } catch (error) {
    console.error('[jobs] domain expiry failed', error);
  }
}), { timezone: 'UTC' });
// Delete closed Discord ticket channels after the configured delay. The transcript stays.
cron.schedule('50 * * * *', () => withAdvisoryLock('rootminster:discordTicketCleanup', async () => {
  try {
    const bot = await getModuleConfig('discord_bot', { fresh: true });
    if (!bot.enabled || !bot.bot_token) return;
    const tickets = createDiscordTickets({ db: pool, database: store, settings: () => getModuleConfig('discord_tickets', { fresh: true }), api: createDiscordApi(bot.bot_token), botUserId: async () => bot.application_id });
    const summary = await tickets.pruneClosedChannels();
    if (summary.deleted) console.log('[jobs] Discord ticket channel cleanup', summary);
  } catch (error) {
    console.error('[jobs] Discord ticket channel cleanup failed', error);
  }
}), { timezone: 'UTC' });
// Notify inactive accounts with no domains, and close them after the grace period.
cron.schedule('45 3 * * *', () => withAdvisoryLock('rootminster:inactiveAccountCleanup', async () => {
  try {
    const settings = await getModuleConfig('inactive_accounts', { fresh: true });
    if (!settings.enabled) return;
    const branding = await getModuleConfig('branding').catch(() => ({}));
    const summary = await runInactiveAccountCleanup({
      db: pool,
      settings,
      sendEmail,
      deleteAccounts: deleteUserAccounts,
      store,
      appUrl: config.appUrl,
      platformName: branding.enabled && branding.platform_name ? branding.platform_name : 'Open Domains',
    });
    console.log('[jobs] inactive account cleanup completed', summary);
  } catch (error) {
    console.error('[jobs] inactive account cleanup failed', error);
  }
}), { timezone: 'UTC' });
cron.schedule('*/15 * * * *', async () => {
  try {
    const result = await runScheduledBackup();
    if (!result?.skipped) console.log('[jobs] scheduled Cloudflare R2 backup completed');
  } catch (error) {
    console.error('[jobs] scheduled Cloudflare R2 backup failed', error);
  }
}, { timezone: 'UTC' });
cron.schedule('0 4 * * *', async () => {
  await pool.query('DELETE FROM sessions WHERE expires_at <= now()');
  await pool.query('DELETE FROM email_verifications WHERE expires_at <= now()');
  await pool.query('DELETE FROM password_resets WHERE expires_at <= now() OR used_at IS NOT NULL');
  await pool.query('DELETE FROM oauth_states WHERE expires_at <= now()');
  await pool.query('DELETE FROM design_auth_codes WHERE expires_at <= now()');
  await pool.query('DELETE FROM design_auth_requests WHERE expires_at <= now()');
  const deletionRequestPurge = await purgeApprovedAccountDeletionRequests(pool);
  if (deletionRequestPurge.deleted) console.log(`[jobs] purged ${deletionRequestPurge.deleted} approved account deletion request(s)`);
}, { timezone: 'UTC' });

console.log('Rootminster job runner started.');
// Fire-and-forget startup repair. Advisory locking prevents overlap with the scheduled run.
void run('cleanupSuspendedRecords');

const shutdown = async () => {
  await pool.end();
  process.exit(0);
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
