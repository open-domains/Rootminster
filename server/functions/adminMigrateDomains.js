import { createPlatformClientFromRequest } from '../lib/platform-client.js';
import { giveDonorRole } from '../lib/discord-donor-role.js';
import { pool, transaction } from '../core/database.js';
import { claimLegacyEntries, findLegacyEntries, grantLegacyDonor, legacyRegistryStatus, linkedGithubId, parseLegacyLookup } from '../lib/legacy-registry.js';

// Staff migration from the legacy GitHub registry (also used by the Discord
// bot). Matches the target user's linked GitHub account, plus an optional
// email or GitHub username that staff type in.
export default async function (req) {
    const platform = createPlatformClientFromRequest(req);
    const actor = await platform.auth.me();
    if (!actor)
        return Response.json({ error: 'Unauthorized' }, { status: 401 });
    if (actor.role !== 'admin' && actor.role !== 'staff')
        return Response.json({ error: 'Forbidden' }, { status: 403 });
    const body = await req.json();
    const lookup = String(body.github ?? body.github_email ?? '').trim();
    const { target_user_id } = body;
    if (!target_user_id)
        return Response.json({ error: 'target_user_id is required' }, { status: 400 });
    const targetUsers = await platform.asServiceRole.entities.User.filter({ id: target_user_id });
    if (targetUsers.length === 0)
        return Response.json({ error: 'Target user not found' }, { status: 404 });
    const targetUser = targetUsers[0];
    const db = { query: (text, values) => pool.query(text, values), transaction };
    if (!(await legacyRegistryStatus(db)).entries)
        return Response.json({ error: 'Sync the legacy registry in the GitHub OAuth module first' }, { status: 503 });
    const githubId = await linkedGithubId(db, targetUser.id);
    const { emails, logins } = parseLegacyLookup(lookup);
    if (!githubId && !emails.length && !logins.length)
        return Response.json({ error: 'This user has not linked GitHub. Enter their old registry email or GitHub username.' }, { status: 400 });
    const matched = await findLegacyEntries(db, { githubIds: [githubId], emails, logins });
    if (matched.length === 0) {
        return Response.json({ found: 0, imported: 0, skipped: 0, details: [], message: 'No legacy registry domains matched.' });
    }
    const { imported, skipped, details, donor_eligible } = await claimLegacyEntries(platform, targetUser, matched);
    const legacyGranted = donor_eligible && await grantLegacyDonor(platform, targetUser, { giveDonorRole });
    const matchedBy = [...new Set(matched.map(entry => entry.matched_by))].join(', ');
    await platform.asServiceRole.entities.AuditLog.create({
        actor_email: actor.email, actor_role: actor.role,
        action: 'admin_migration', entity_type: 'DnsRecord',
        description: `Admin migration: ${imported} records${lookup ? ` from "${lookup.toLowerCase()}"` : ''} assigned to ${targetUser.email} (matched by ${matchedBy}). Legacy Donor: ${legacyGranted ? 'granted' : 'no change'}`
    });
    return Response.json({ found: matched.length, imported, skipped, details, legacy_granted: Boolean(legacyGranted) });
}
