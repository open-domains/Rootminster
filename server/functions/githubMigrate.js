import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { giveDonorRole } from '../lib/discord-donor-role.js';
import { pool, transaction } from '../core/database.js';
import { config } from '../core/config.js';
import { platformName } from '../lib/platform-name.js';
import { domainsMigratedEmail, legacyDonorEmail } from '../../shared/email-templates.js';
import { claimLegacyEntries, findLegacyEntries, grantLegacyDonor, legacyRegistryStatus, linkedGithubId } from '../lib/legacy-registry.js';

// Self-service migration from the legacy GitHub registry. Matches the caller's
// linked GitHub account by its numeric ID, then their account email.
export default async function (req) {
    const platform = createPlatformClientFromRequest(req);
    const user = await platform.auth.me();
    if (!user)
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    const db = { query: (text, values) => pool.query(text, values), transaction };
    if (!(await legacyRegistryStatus(db)).entries) {
        return Response.json({ error: 'The legacy registry has not been imported yet. Please ask staff on Discord.' }, { status: 503 });
    }
    const githubId = await linkedGithubId(db, user.id);
    const matched = await findLegacyEntries(db, { githubIds: [githubId], emails: [user.email] });
    if (matched.length === 0) {
        return Response.json({
            found: 0, imported: 0, skipped: 0, details: [],
            message: githubId ? 'No domains found for your GitHub account or email in the old system.' : 'No domains found for your email in the old system. Link your GitHub account in Settings and try again.',
        });
    }
    const { imported, skipped, details, donor_eligible } = await claimLegacyEntries(platform, user, matched);
    const donorGranted = donor_eligible && await grantLegacyDonor(platform, user, { giveDonorRole });
    if (donorGranted) {
        await platform.asServiceRole.integrations.Core.SendEmail({
            to: user.email,
            ...legacyDonorEmail({ platform: await platformName(), appUrl: config.appUrl, fromMigration: true }),
        });
    }
    await platform.asServiceRole.entities.AuditLog.create({
        actor_email: user.email, actor_role: user.role || 'user',
        action: 'github_migration', entity_type: 'DnsRecord',
        description: `GitHub migration: ${imported} records claimed, ${skipped} skipped (matched by ${[...new Set(matched.map(entry => entry.matched_by))].join(', ')})`
    });
    if (imported > 0) {
        const importedDomains = details.filter(d => d.status === 'imported');
        const domainListText = importedDomains.map(d => `• ${d.full_name} (${d.type})`).join('\n');
        await platform.asServiceRole.integrations.Core.SendEmail({
            to: user.email,
            ...domainsMigratedEmail({ platform: await platformName(), appUrl: config.appUrl, domains: importedDomains }),
        });
        const webhookSettings = await platform.asServiceRole.entities.PlatformSettings.filter({ key: 'discord_webhook_url' });
        const webhookUrl = webhookSettings?.[0]?.value;
        if (webhookUrl) {
            await fetch(webhookUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    embeds: [{
                            title: '🚀 GitHub Migration Completed',
                            color: 0x6366f1,
                            fields: [
                                { name: 'User', value: `${user.full_name || ''} (${user.email})`, inline: true },
                                { name: 'Records Claimed', value: `${imported}`, inline: true },
                                { name: 'Records Skipped', value: `${skipped}`, inline: true },
                                { name: 'Legacy Donor Granted', value: donorGranted ? 'Yes ✦' : 'No', inline: true },
                                { name: 'Domains', value: domainListText || '—', inline: false }
                            ],
                            timestamp: new Date().toISOString()
                        }]
                })
            });
        }
    }
    return Response.json({ found: matched.length, imported, skipped, details, legacy_granted: Boolean(donorGranted) });
}
