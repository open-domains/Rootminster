import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { giveDonorRole } from '../lib/discord-donor-role.js';
import { pool, transaction, withAdvisoryLock } from '../core/database.js';
import { getModuleConfig } from '../core/module-settings.js';
import { config } from '../core/config.js';
import { platformName } from '../lib/platform-name.js';
import { domainsMigratedEmail, legacyDonorEmail } from '../../shared/email-templates.js';
import {
    bulkSummary, claimLegacyEntries, findLegacyEntries, grantLegacyDonor, legacyRegistryStatus, listLegacyEntries,
    planBulkLegacyMatches, registrySettings, syncLegacyRegistry,
} from '../lib/legacy-registry.js';

// Admin tools for the legacy GitHub registry, shown in the GitHub OAuth module:
//   status  how many registry entries are stored and when they were synced
//   list    browse the stored entries (search, filter, page)
//   sync    re-import the registry, with PR authors' GitHub IDs when a token is set.
//           Reading every PR takes minutes, so it runs in the background and
//           status reports its progress.
//   check   match every linked GitHub account against the registry by GitHub ID;
//           dry_run (the default) only counts, otherwise the matches are migrated
// One sync at a time per server process; the advisory lock covers other processes.
const syncJob = { running: false, started_at: null, finished_at: null, progress: null, result: null, error: null };

function startSync(db, settings, audit) {
    Object.assign(syncJob, { running: true, started_at: new Date().toISOString(), finished_at: null, progress: null, result: null, error: null });
    const onProgress = (progress) => { syncJob.progress = progress; };
    withAdvisoryLock('legacy-registry-sync', () => syncLegacyRegistry({ db, settings, onProgress }))
        .then(async (result) => {
            if (result.skipped)
                throw Object.assign(new Error('A sync is already running on another server'), { status: 409 });
            syncJob.result = result;
            await audit('legacy_registry_synced', `Legacy registry synced: ${result.entries} entries, ${result.with_github_id} with a GitHub ID, ${result.email_only} email only`).catch(() => {});
        })
        .catch((error) => {
            syncJob.error = error.status ? error.message : 'The sync failed. Check the server log.';
            console.error('Legacy registry sync failed', error);
        })
        .finally(() => {
            syncJob.running = false;
            syncJob.finished_at = new Date().toISOString();
        });
}

export default async function (req) {
    const platform = createPlatformClientFromRequest(req);
    const actor = await platform.auth.me();
    if (!actor)
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (actor.role !== 'admin')
        return Response.json({ error: 'Forbidden' }, { status: 403 });
    const body = await req.json().catch(() => ({}));
    const db = { query: (text, values) => pool.query(text, values), transaction };
    const audit = (action, description) => platform.asServiceRole.entities.AuditLog.create({
        actor_email: actor.email, actor_role: actor.role, action, entity_type: 'DnsRecord', description,
    });
    try {
        if (body.action === 'status')
            return Response.json({ status: await legacyRegistryStatus(db), sync: syncJob });
        if (body.action === 'list') {
            const { repo } = registrySettings(await getModuleConfig('github_oauth'));
            return Response.json({ repo, ...(await listLegacyEntries(db, body)) });
        }
        if (body.action === 'sync') {
            if (syncJob.running)
                return Response.json({ error: 'A sync is already running', sync: syncJob }, { status: 409 });
            const settings = registrySettings(await getModuleConfig('github_oauth', { fresh: true }));
            startSync(db, settings, audit);
            return Response.json({ started: true, sync: syncJob }, { status: 202 });
        }
        if (body.action === 'check') {
            if (!(await legacyRegistryStatus(db)).entries)
                return Response.json({ error: 'Sync the legacy registry first' }, { status: 400 });
            const plan = await planBulkLegacyMatches(db);
            if (body.dry_run !== false)
                return Response.json({ dry_run: true, ...bulkSummary(plan) });
            const outcome = await withAdvisoryLock('legacy-registry-bulk', () => migrateAll(platform, db, plan, { sendEmails: body.send_emails !== false }));
            if (outcome.skipped)
                return Response.json({ error: 'A bulk migration is already running' }, { status: 409 });
            await audit('legacy_registry_bulk_migration', `Legacy bulk migration by GitHub ID: ${outcome.users_migrated} users, ${outcome.records_imported} records imported, ${outcome.donors_granted} legacy donors granted, ${outcome.failed} failed`);
            return Response.json({ dry_run: false, ...bulkSummary(plan), ...outcome });
        }
        return Response.json({ error: 'Unknown action' }, { status: 400 });
    } catch (error) {
        return Response.json({ error: error.status ? error.message : 'Legacy registry action failed' }, { status: error.status || 500 });
    }
}

async function migrateAll(platform, db, plan, { sendEmails }) {
    const name = await platformName();
    const outcome = { users_migrated: 0, records_imported: 0, donors_granted: 0, failed: 0 };
    for (const planned of plan.users) {
        try {
            const [user] = await platform.asServiceRole.entities.User.filter({ id: planned.user_id });
            const githubId = (await db.query("SELECT provider_user_id FROM user_identities WHERE user_id = $1 AND provider = 'github'", [planned.user_id])).rows[0]?.provider_user_id;
            if (!user || !githubId)
                continue;
            const entries = await findLegacyEntries(db, { githubIds: [githubId] });
            const result = await claimLegacyEntries(platform, user, entries);
            const donorGranted = result.donor_eligible && await grantLegacyDonor(platform, user, { giveDonorRole });
            outcome.users_migrated += 1;
            outcome.records_imported += result.imported;
            if (donorGranted)
                outcome.donors_granted += 1;
            if (!sendEmails || user.disable_email_notifications)
                continue;
            const importedDomains = result.details.filter(detail => detail.status === 'imported');
            if (importedDomains.length)
                await platform.asServiceRole.integrations.Core.SendEmail({ to: user.email, ...domainsMigratedEmail({ platform: name, appUrl: config.appUrl, domains: importedDomains }) });
            if (donorGranted)
                await platform.asServiceRole.integrations.Core.SendEmail({ to: user.email, ...legacyDonorEmail({ platform: name, appUrl: config.appUrl, fromMigration: true }) });
        } catch (error) {
            outcome.failed += 1;
            console.error('Legacy bulk migration failed for a user', error);
        }
    }
    return outcome;
}
