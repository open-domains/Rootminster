import crypto from 'node:crypto';
import { pool, withAdvisoryLock } from '../core/database.js';
import { getModuleConfig } from '../core/module-settings.js';
import { store } from '../core/store.js';
import { scanFiles, pingClamav } from '../integrations/clamav.js';
import { isOpenReport } from './abuse-reports.js';
import { loadProtectedBrands } from './brand-protection.js';
import { applyHostingDns, inspectHostingDns, removeHostingDns } from './hosting-dns.js';
import { contentFlags, formatBytes, limitsFrom, linkedHosts, prepareUpload, quotaProblem, validHostname, versionsToPrune } from './hosting-policy.js';
import * as storage from './hosting-storage.js';
import { lookupFeedHosts } from './threat-intel.js';

// Hosting by Open Domains: publishing, versions, rollback and staff takedown.
// Rootminster is the only writer of the hosting volume. See docs/hosting.md.

const fail = (status, message, extra = {}) => Object.assign(new Error(message), { status, ...extra });

export async function hostingSettings({ fresh = false } = {}) {
  return getModuleConfig('hosting', { fresh });
}

async function requireEnabled() {
  const settings = await hostingSettings();
  if (!settings.enabled) throw fail(404, 'Hosting is not available');
  return settings;
}

function clamavOptions(settings) {
  return { host: settings.clamav_host || 'clamav', port: Number(settings.clamav_port) || 3310 };
}

const staffRole = (user) => ['admin', 'staff'].includes(user?.role);

function siteView(site) {
  if (!site) return null;
  return {
    id: site.id, hostname: site.hostname, status: site.status, owner_email: site.owner_email,
    live_version_id: site.live_version_id, url: `https://${site.hostname}`,
    takedown_reason: site.status === 'taken_down' ? site.takedown_reason || '' : '',
    taken_down_at: site.taken_down_at, created_at: site.created_at, updated_at: site.updated_at,
  };
}

function versionView(version) {
  return {
    id: version.id, number: version.version_number, status: version.status, bytes: Number(version.bytes),
    file_count: version.file_count, source: version.source, flags: version.flags || [],
    review_note: version.status === 'rejected' ? version.review_note || '' : '', created_at: version.created_at,
  };
}

export async function getSite(hostname, db = pool) {
  const result = await db.query('SELECT * FROM hosted_sites WHERE hostname = $1', [hostname]);
  return result.rows[0] || null;
}

async function siteVersions(siteId, db = pool) {
  const result = await db.query('SELECT * FROM hosted_site_versions WHERE site_id = $1 ORDER BY version_number DESC', [siteId]);
  return result.rows;
}

export async function accountUsage(ownerId, db = pool) {
  const result = await db.query(`SELECT coalesce(sum(v.bytes), 0)::bigint AS bytes
    FROM hosted_site_versions v JOIN hosted_sites s ON s.id = v.site_id
    WHERE s.owner_id = $1 AND v.status IN ('ready', 'held')`, [ownerId]);
  return Number(result.rows[0].bytes);
}

export async function poolUsage(db = pool) {
  const result = await db.query("SELECT coalesce(sum(bytes), 0)::bigint AS bytes, count(DISTINCT site_id)::int AS sites FROM hosted_site_versions WHERE status IN ('ready', 'held')");
  return { bytes: Number(result.rows[0].bytes), sites: result.rows[0].sites };
}

// Who may publish: active, verified accounts that are old enough or have donated.
// Staff and admins always can; admins_only limits the test to administrators.
export async function eligibility(user, settings, db = pool) {
  if (!user) return { ok: false, reason: 'Sign in to publish a site.' };
  if (settings.admins_only && user.role !== 'admin') return { ok: false, reason: 'Hosting is being tested and is open to administrators only for now.' };
  if (staffRole(user)) return { ok: true };
  const result = await db.query(`SELECT u.status, u.created_at, u.legacy_donor, u.email_verified_at,
      EXISTS (SELECT 1 FROM entity_records r WHERE r.entity_type = 'Donation' AND r.data->>'status' = 'succeeded'
        AND (r.data->>'user_id' = u.id::text OR lower(r.data->>'user_email') = lower(u.email))) AS donated
    FROM users u WHERE u.id = $1`, [user.id]);
  const row = result.rows[0];
  if (!row || row.status !== 'active' || !row.email_verified_at) return { ok: false, reason: 'Hosting needs an active account with a verified email address.' };
  if (row.legacy_donor || row.donated) return { ok: true };
  const days = Number(settings.min_account_age_days) || 0;
  const ageDays = (Date.now() - new Date(row.created_at).getTime()) / 86_400_000;
  if (ageDays < days) {
    const wait = Math.ceil(days - ageDays);
    return { ok: false, reason: `Hosting opens to accounts ${days} days after sign-up, or straight away for donors. Yours will be eligible in ${wait} day${wait === 1 ? '' : 's'}.` };
  }
  return { ok: true };
}

async function ownedSubdomain(user, hostname) {
  const rows = await store.filter('SubdomainOwnership', { full_name: hostname, owner_id: user.id }, '-created_date', 5);
  const ownership = rows.find((row) => row.status !== 'released');
  if (!ownership) throw fail(403, 'You can only host a site on a subdomain you own.');
  if (ownership.status === 'suspended') throw fail(409, 'This subdomain is suspended, so it cannot host a site.');
  if (!ownership.zone_id) throw fail(409, 'This subdomain is not managed by Open Domains DNS.');
  return ownership;
}

async function openReportFor(hostname) {
  const reports = await store.filter('AbuseReport', { normalized_host: hostname }, '-created_date', 50);
  return reports.some(isOpenReport);
}

async function audit(actor, action, siteId, description) {
  await store.create('AuditLog', {
    actor_email: actor?.email || 'system', actor_role: actor?.role || 'system', action,
    entity_type: 'HostedSite', entity_id: siteId, description,
  }, actor?.id ? { id: actor.id, email: actor.email, role: actor.role || 'user' } : null).catch(() => {});
}

const brandEntities = { PlatformSettings: { filter: (query) => store.filter('PlatformSettings', query) } };

// Runs the checks that decide whether a version goes live now or waits for staff.
async function reviewFlags(files, hostname, db) {
  const { brands } = await loadProtectedBrands(brandEntities).catch(() => ({ brands: [] }));
  const flags = contentFlags(files, { brands, hostname });
  const hosts = new Set();
  for (const file of files) {
    if (/\.(html?|svg|css)$/i.test(file.path)) linkedHosts(file.buffer.toString('utf8')).forEach((host) => hosts.add(host));
  }
  hosts.add(hostname);
  const listed = await lookupFeedHosts(db, [...hosts]).catch(() => new Map());
  for (const [host, sources] of listed) flags.push({ flag: 'threat_feed', path: '', detail: `${host} is listed by ${sources.join(', ')}` });
  return flags;
}

// The whole publish: checks, scan, write, go live (or hold), DNS, prune, log.
// `deps` lets tests swap the scanner and Cloudflare.
export async function publishSite({ user, hostname: rawHostname, files, source = 'design', ip = '', confirmOverwrite = false, dnsRevision = '', deps = {} }) {
  const settings = deps.settings || await requireEnabled();
  const db = deps.db || pool;
  const hostname = validHostname(rawHostname);
  if (!hostname) throw fail(400, 'Invalid hostname');
  const allowed = await eligibility(user, settings, db);
  if (!allowed.ok) throw fail(403, allowed.reason);
  const limits = limitsFrom(settings);
  const ownership = await ownedSubdomain(user, hostname);
  if (await openReportFor(hostname)) throw fail(409, 'This subdomain has an open abuse report, so it cannot be published until staff have looked at it.');

  const recent = await db.query("SELECT count(*)::int AS count FROM hosted_site_versions WHERE uploaded_by = $1 AND created_at > now() - interval '1 hour'", [user.id]);
  if (recent.rows[0].count >= limits.publishesPerHour) throw fail(429, `You can publish ${limits.publishesPerHour} times an hour. Please wait a little and try again.`);

  const prepared = prepareUpload(files, limits);
  if (prepared.error) throw fail(400, prepared.error);

  const ready = await storage.storageReady(settings.storage_root);
  if (!ready.ok) throw fail(503, 'Hosting storage is not available right now.');

  const result = await withAdvisoryLock(`hosting:${hostname}`, async () => {
    let site = await getSite(hostname, db);
    if (site && site.owner_id !== user.id) {
      // The subdomain changed hands since the old site was published. It doesn't carry over.
      await storage.removeSite(settings.storage_root, hostname);
      await db.query('DELETE FROM hosted_sites WHERE id = $1', [site.id]);
      site = null;
    }
    if (site?.status === 'taken_down') throw fail(403, 'This site was taken down by Open Domains staff. Contact support if you think this was a mistake.');
    if (!site) {
      const count = await db.query('SELECT count(*)::int AS count FROM hosted_sites WHERE owner_id = $1', [user.id]);
      if (count.rows[0].count >= limits.maxSites) throw fail(409, `Each account can host ${limits.maxSites} site${limits.maxSites === 1 ? '' : 's'} for now. Delete your other site first.`);
    }

    // DNS first, so a confirmation prompt comes back before the slow part.
    const dns = await inspectHostingDns(ownership, settings, { cfFetch: deps.cfFetch });
    if (dns.plan.blocking.length) throw fail(409, 'This subdomain is delegated with NS records. Remove the delegation before hosting a site on it.', { dns_preview: dns.preview });
    if (dns.plan.conflicts.length && (!confirmOverwrite || dnsRevision !== dns.plan.revision)) {
      throw fail(409, 'Confirm the existing web records that hosting will replace.', { confirmation_required: true, dns_preview: dns.preview });
    }

    const versions = site ? await siteVersions(site.id, db) : [];
    const pruned = versionsToPrune(versions, { maxVersions: limits.maxVersions, liveVersionId: site?.live_version_id });
    const prunedBytes = pruned.reduce((sum, version) => sum + Number(version.bytes), 0);
    const usage = await accountUsage(user.id, db);
    const poolUsed = await poolUsage(db);
    const quota = quotaProblem({ newBytes: prepared.bytes, keptAccountBytes: usage - prunedBytes, poolUsedBytes: poolUsed.bytes, prunedBytes }, limits);
    if (quota) throw fail(413, quota);

    const scan = await (deps.scanFiles || scanFiles)(prepared.files, clamavOptions(settings)).catch((error) => {
      throw fail(503, `Uploads can't be scanned right now, so nothing was published. (${error.message})`);
    });
    if (!scan.clean) {
      await audit(user, 'hosting_upload_blocked', site?.id || hostname, `ClamAV found ${scan.signature} in ${scan.path} for ${hostname}; nothing was published`);
      throw fail(422, `${scan.path} was flagged as malware (${scan.signature}), so nothing was published.`);
    }

    const flags = await reviewFlags(prepared.files, hostname, db);
    const held = Boolean(settings.hold_suspicious) && flags.length > 0 && !staffRole(user);

    if (!site) {
      const created = await db.query('INSERT INTO hosted_sites(hostname, owner_id, owner_email) VALUES ($1, $2, $3) RETURNING *', [hostname, user.id, user.email]);
      site = created.rows[0];
    }
    const versionId = crypto.randomUUID();
    const number = (versions[0]?.version_number || 0) + 1;
    await storage.writeVersion(settings.storage_root, hostname, versionId, prepared.files);
    await db.query(`INSERT INTO hosted_site_versions(id, site_id, version_number, status, bytes, file_count, source, uploaded_by, uploaded_by_email, uploader_ip, flags, scan)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [versionId, site.id, number, held ? 'held' : 'ready', prepared.bytes, prepared.files.length, source, user.id, user.email, String(ip || '').slice(0, 64), JSON.stringify(flags), JSON.stringify({ clamav: 'clean', scanned_at: new Date().toISOString() })]);

    if (!held) {
      await storage.activateVersion(settings.storage_root, hostname, versionId);
      await db.query("UPDATE hosted_sites SET status = 'live', live_version_id = $2, updated_at = now() WHERE id = $1", [site.id, versionId]);
    } else if (site.status === 'pending') {
      await db.query('UPDATE hosted_sites SET updated_at = now() WHERE id = $1', [site.id]);
    }
    for (const version of pruned) {
      await storage.removeVersion(settings.storage_root, hostname, version.id);
      await db.query('DELETE FROM hosted_site_versions WHERE id = $1', [version.id]);
    }
    // The files are saved by now, so a DNS failure is reported rather than undoing the
    // publish. Publishing again retries the DNS change.
    let dnsError = null;
    if (dns.plan.missing.length || dns.plan.conflicts.length) {
      dnsError = await applyHostingDns(ownership, dns.plan, user, { cfFetch: deps.cfFetch }).then(() => null, (error) => error.message);
    }

    await audit(user, held ? 'hosting_version_held' : 'hosting_published', site.id,
      `${held ? 'Held for review' : 'Published'} version ${number} of ${hostname} (${prepared.files.length} files, ${formatBytes(prepared.bytes)}) via ${source}${flags.length ? `; flags: ${flags.map((flag) => flag.flag).join(', ')}` : ''}${dnsError ? `; DNS update failed: ${dnsError}` : ''}`);
    return {
      hostname, url: `https://${hostname}`, version: number, version_id: versionId,
      status: held ? 'held' : 'live', flags: held ? flags.map((flag) => flag.detail) : [],
      message: held ? 'Your site was saved and is waiting for a quick check by our team before it goes live.' : 'Your site is live.',
      removed_versions: pruned.map((version) => version.version_number),
      ...(dnsError ? { dns_error: `Your files are saved, but the DNS records could not be updated: ${dnsError}. Publish again to retry.` } : {}),
    };
  });
  if (result?.skipped) throw fail(409, 'Another publish for this site is still running. Try again in a moment.');
  return result;
}

// What the owner sees: site, versions, usage and limits.
export async function ownerSummary(user, hostname, { settings } = {}) {
  settings = settings || await requireEnabled();
  const host = validHostname(hostname);
  if (!host) throw fail(400, 'Invalid hostname');
  await ownedSubdomain(user, host);
  const limits = limitsFrom(settings);
  let site = await getSite(host);
  if (site && site.owner_id !== user.id) site = null;
  const allowed = await eligibility(user, settings);
  return {
    enabled: true,
    eligible: allowed.ok, reason: allowed.reason || null,
    site: siteView(site),
    versions: site ? (await siteVersions(site.id)).map(versionView) : [],
    usage: { bytes: await accountUsage(user.id), limit_bytes: limits.maxAccountBytes },
    limits: { max_files: limits.maxFiles, max_versions: limits.maxVersions, max_file_bytes: limits.maxFileBytes, max_sites: limits.maxSites },
  };
}

async function ownerSite(user, hostname) {
  const host = validHostname(hostname);
  if (!host) throw fail(400, 'Invalid hostname');
  const site = await getSite(host);
  if (!site || site.owner_id !== user.id) throw fail(404, 'No hosted site on this subdomain.');
  return site;
}

// Owner actions: rollback / go live again, unpublish, delete a version, delete the site.
export async function ownerAction(user, hostname, action, { versionId } = {}) {
  const settings = await requireEnabled();
  const site = await ownerSite(user, hostname);
  const root = settings.storage_root;
  const run = await withAdvisoryLock(`hosting:${site.hostname}`, async () => {
    if (action === 'activate') {
      if (site.status === 'taken_down') throw fail(403, 'This site was taken down by Open Domains staff.');
      const version = (await siteVersions(site.id)).find((item) => item.id === versionId);
      if (!version) throw fail(404, 'Version not found.');
      if (version.status !== 'ready') throw fail(409, version.status === 'held' ? 'This version is waiting for review.' : 'This version was not approved.');
      await storage.activateVersion(root, site.hostname, version.id);
      await pool.query("UPDATE hosted_sites SET status = 'live', live_version_id = $2, updated_at = now() WHERE id = $1", [site.id, version.id]);
      await audit(user, 'hosting_rollback', site.id, `Made version ${version.version_number} of ${site.hostname} live`);
      return;
    }
    if (action === 'unpublish') {
      await storage.deactivateSite(root, site.hostname);
      if (site.status !== 'taken_down') await pool.query("UPDATE hosted_sites SET status = 'unpublished', updated_at = now() WHERE id = $1", [site.id]);
      await audit(user, 'hosting_unpublished', site.id, `Took ${site.hostname} offline`);
      return;
    }
    if (action === 'delete_version') {
      const version = (await siteVersions(site.id)).find((item) => item.id === versionId);
      if (!version) throw fail(404, 'Version not found.');
      if (version.id === site.live_version_id && site.status === 'live') throw fail(409, 'This version is live. Make another version live or unpublish the site first.');
      await storage.removeVersion(root, site.hostname, version.id);
      await pool.query('DELETE FROM hosted_site_versions WHERE id = $1', [version.id]);
      if (version.id === site.live_version_id) await pool.query('UPDATE hosted_sites SET live_version_id = NULL WHERE id = $1', [site.id]);
      await audit(user, 'hosting_version_deleted', site.id, `Deleted version ${version.version_number} of ${site.hostname}`);
      return;
    }
    if (action === 'delete_site') {
      if (site.status === 'taken_down') throw fail(403, 'A site taken down by staff is kept until staff close the case.');
      await storage.removeSite(root, site.hostname);
      await pool.query('DELETE FROM hosted_sites WHERE id = $1', [site.id]);
      const [ownership] = await store.filter('SubdomainOwnership', { full_name: site.hostname, owner_id: user.id }, '-created_date', 1);
      await removeHostingDns(ownership, settings).catch(() => 0);
      await audit(user, 'hosting_site_deleted', site.id, `Deleted the hosted site on ${site.hostname} and its files`);
      return;
    }
    throw fail(400, 'Unknown action');
  });
  if (run?.skipped) throw fail(409, 'Another change to this site is still running. Try again in a moment.');
}

// Staff view: held versions, every site, scanner and storage health.
export async function staffOverview({ search = '' } = {}) {
  const settings = await hostingSettings();
  const limits = limitsFrom(settings);
  const held = await pool.query(`SELECT v.*, s.hostname, s.owner_email FROM hosted_site_versions v JOIN hosted_sites s ON s.id = v.site_id
    WHERE v.status = 'held' ORDER BY v.created_at LIMIT 200`);
  const term = String(search || '').trim().toLowerCase().slice(0, 100);
  const sites = await pool.query(`SELECT s.*, coalesce(sum(v.bytes) FILTER (WHERE v.status IN ('ready','held')), 0)::bigint AS bytes, count(v.id)::int AS versions
    FROM hosted_sites s LEFT JOIN hosted_site_versions v ON v.site_id = s.id
    WHERE ($1 = '' OR s.hostname LIKE '%' || $1 || '%' OR lower(s.owner_email) LIKE '%' || $1 || '%')
    GROUP BY s.id ORDER BY s.updated_at DESC LIMIT 200`, [term]);
  const used = await poolUsage();
  return {
    enabled: settings.enabled,
    held: held.rows.map((row) => ({ ...versionView(row), hostname: row.hostname, owner_email: row.owner_email, uploaded_by_email: row.uploaded_by_email, uploader_ip: row.uploader_ip })),
    sites: sites.rows.map((row) => ({ ...siteView(row), bytes: Number(row.bytes), versions: row.versions })),
    pool: { used_bytes: used.bytes, limit_bytes: limits.poolBytes, sites: used.sites },
    storage: settings.enabled ? await storage.storageReady(settings.storage_root) : null,
    clamav: settings.enabled ? await pingClamav(clamavOptions(settings)) : null,
  };
}

// Staff actions: approve/reject a held version, take a site down or restore it.
export async function staffAction(user, action, { siteId, versionId, note = '' } = {}) {
  if (!staffRole(user)) throw fail(403, 'Forbidden');
  const settings = await hostingSettings();
  const root = settings.storage_root;
  const reason = String(note || '').trim().slice(0, 500);
  let site;
  let version;
  if (versionId) {
    const result = await pool.query('SELECT v.*, s.hostname FROM hosted_site_versions v JOIN hosted_sites s ON s.id = v.site_id WHERE v.id = $1', [versionId]);
    version = result.rows[0];
    if (!version) throw fail(404, 'Version not found.');
    siteId = version.site_id;
  }
  if (siteId) site = (await pool.query('SELECT * FROM hosted_sites WHERE id = $1', [siteId])).rows[0];
  if (!site) throw fail(404, 'Site not found.');

  if (action === 'approve') {
    if (version?.status !== 'held') throw fail(409, 'Only held versions can be approved.');
    if (site.status !== 'taken_down') await storage.activateVersion(root, site.hostname, version.id);
    await pool.query("UPDATE hosted_site_versions SET status = 'ready', reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1", [version.id, user.email, reason]);
    if (site.status !== 'taken_down') {
      await pool.query("UPDATE hosted_sites SET status = 'live', live_version_id = $2, updated_at = now() WHERE id = $1", [site.id, version.id]);
    }
    await audit(user, 'hosting_version_approved', site.id, `Approved version ${version.version_number} of ${site.hostname}`);
  } else if (action === 'reject') {
    if (version?.status !== 'held') throw fail(409, 'Only held versions can be rejected.');
    await storage.removeVersion(root, site.hostname, version.id);
    await pool.query("UPDATE hosted_site_versions SET status = 'rejected', bytes = 0, reviewed_by = $2, reviewed_at = now(), review_note = $3 WHERE id = $1", [version.id, user.email, reason]);
    await audit(user, 'hosting_version_rejected', site.id, `Rejected version ${version.version_number} of ${site.hostname}${reason ? `: ${reason}` : ''}`);
  } else if (action === 'takedown') {
    if (!reason) throw fail(400, 'Give a reason for the takedown. The owner sees it.');
    // Files stay on disk as evidence; only the live link goes.
    await storage.deactivateSite(root, site.hostname);
    await pool.query("UPDATE hosted_sites SET status = 'taken_down', takedown_reason = $2, taken_down_by = $3, taken_down_at = now(), updated_at = now() WHERE id = $1", [site.id, reason, user.email]);
    await audit(user, 'hosting_taken_down', site.id, `Took down ${site.hostname}: ${reason}`);
  } else if (action === 'restore') {
    if (site.status !== 'taken_down') throw fail(409, 'This site is not taken down.');
    const live = site.live_version_id && (await siteVersions(site.id)).find((item) => item.id === site.live_version_id && item.status === 'ready');
    if (live) await storage.activateVersion(root, site.hostname, live.id);
    await pool.query("UPDATE hosted_sites SET status = $2, takedown_reason = NULL, taken_down_by = NULL, taken_down_at = NULL, updated_at = now() WHERE id = $1", [site.id, live ? 'live' : 'unpublished']);
    await audit(user, 'hosting_restored', site.id, `Restored ${site.hostname}${reason ? `: ${reason}` : ''}`);
  } else {
    throw fail(400, 'Unknown action');
  }
  return { ok: true };
}

// Caddy's on-demand TLS "ask": only hostnames with a live hosted site get a certificate.
export async function certificateAllowed(hostname, db = pool) {
  const host = validHostname(hostname);
  if (!host) return false;
  const result = await db.query("SELECT 1 FROM hosted_sites WHERE hostname = $1 AND status = 'live'", [host]);
  return result.rowCount > 0;
}

// Daily upkeep: take sites offline when their subdomain is gone, suspended or has
// changed hands, clear folders with no database row, and re-scan live versions with
// the latest ClamAV signatures.
export async function runHostingMaintenance({ log = console } = {}) {
  const settings = await hostingSettings({ fresh: true });
  if (!settings.enabled) return { skipped: true };
  const root = settings.storage_root;
  const summary = { offline: 0, orphans: 0, rescanned: 0, infected: 0 };
  const { rows: sites } = await pool.query("SELECT * FROM hosted_sites WHERE status = 'live'");
  for (const site of sites) {
    const owned = await store.filter('SubdomainOwnership', { full_name: site.hostname, owner_id: site.owner_id }, '-created_date', 5);
    if (!owned.some((row) => row.status === 'active')) {
      await storage.deactivateSite(root, site.hostname);
      await pool.query("UPDATE hosted_sites SET status = 'unpublished', updated_at = now() WHERE id = $1", [site.id]);
      await audit(null, 'hosting_unpublished', site.id, `Took ${site.hostname} offline because the subdomain is no longer active for its owner`);
      summary.offline += 1;
      continue;
    }
    if (!site.live_version_id) continue;
    try {
      const files = await storage.readVersionFiles(root, site.hostname, site.live_version_id);
      const scan = await scanFiles(files, clamavOptions(settings));
      summary.rescanned += 1;
      if (!scan.clean) {
        await storage.deactivateSite(root, site.hostname);
        await pool.query("UPDATE hosted_sites SET status = 'taken_down', takedown_reason = $2, taken_down_by = 'clamav', taken_down_at = now(), updated_at = now() WHERE id = $1",
          [site.id, `Malware found in ${scan.path} (${scan.signature}) during a routine re-scan`]);
        await audit(null, 'hosting_taken_down', site.id, `Re-scan found ${scan.signature} in ${scan.path} on ${site.hostname}; taken offline`);
        summary.infected += 1;
      }
    } catch (error) {
      log.warn?.(`[hosting] Re-scan of ${site.hostname} failed: ${error.message}`);
    }
  }
  const { rows: known } = await pool.query('SELECT hostname FROM hosted_sites');
  const names = new Set(known.map((row) => row.hostname));
  for (const folder of await storage.siteFolders(root)) {
    if (!names.has(folder) && validHostname(folder) === folder) {
      await storage.removeSite(root, folder);
      summary.orphans += 1;
    }
  }
  return summary;
}
