// Gives donors a Discord role. A donor is a user with a succeeded donation or
// the legacy donor flag. The role is added (never removed) when a donation
// succeeds, when a donor links Discord, when a legacy donor flag is granted, and
// for everyone at once from the Discord bot module's "Sync Donor Roles" button.
// The bot has no gateway connection, so a donor who joins the server after
// linking gets the role on the next sync.

import { pool } from '../core/database.js';
import { getModuleConfig } from '../core/module-settings.js';
import { createDiscordApi } from './discord-tickets.js';

const SNOWFLAKE = /^\d{15,22}$/;
const UNKNOWN_MEMBER = 10007;

// Discord IDs for users, from the bot link first and then Discord sign-in.
const LINKED_DISCORD = `
  SELECT u.id AS user_id, coalesce(d.discord_user_id, i.provider_user_id) AS discord_user_id
  FROM users u
  LEFT JOIN discord_accounts d ON d.user_id = u.id
  LEFT JOIN user_identities i ON i.user_id = u.id AND i.provider = 'discord'
  WHERE (d.discord_user_id IS NOT NULL OR i.provider_user_id IS NOT NULL)
    AND (u.legacy_donor OR EXISTS (
      SELECT 1 FROM entity_records r
      WHERE r.entity_type = 'Donation' AND r.data->>'status' = 'succeeded'
        AND (r.data->>'user_id' = u.id::text OR lower(r.data->>'user_email') = lower(u.email))
    ))`;

export function donorRoleTarget(settings) {
  if (!settings?.enabled || !settings.bot_token) return null;
  const roleId = String(settings.donor_role_id || '').trim();
  const guildId = String(settings.donor_guild_id || settings.guild_id || '').trim();
  if (!SNOWFLAKE.test(roleId) || !SNOWFLAKE.test(guildId)) return null;
  return { roleId, guildId };
}

// Checked when the Discord bot module is saved.
export function validateDonorRoleSettings(settings) {
  const roleId = String(settings.donor_role_id || '').trim();
  const guildId = String(settings.donor_guild_id || '').trim();
  const fail = (message) => { throw Object.assign(new Error(message), { status: 400 }); };
  if (guildId && !SNOWFLAKE.test(guildId)) fail('Donor role server ID must be a Discord ID (15 to 22 digits)');
  if (!roleId) return;
  if (!SNOWFLAKE.test(roleId)) fail('Donor role ID must be a Discord ID (15 to 22 digits)');
  if (!guildId && !SNOWFLAKE.test(String(settings.guild_id || '').trim())) fail('Set the donor role server ID, or the development guild ID, before setting a donor role');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createDonorRoles({ db, settings, api, wait = sleep }) {
  async function addRole(target, discordUserId) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        await api(target).call('PUT', `/guilds/${target.guildId}/members/${discordUserId}/roles/${target.roleId}`);
        return 'assigned';
      } catch (error) {
        if (error.status === 404 && (error.discordCode === UNKNOWN_MEMBER || error.discordCode === undefined)) return 'not_in_server';
        if (error.status === 429 && attempt < 3) { await wait(2000 * (attempt + 1)); continue; }
        throw error;
      }
    }
  }

  async function target() {
    const current = await settings();
    const resolved = donorRoleTarget(current);
    return resolved ? { ...resolved, token: current.bot_token } : null;
  }

  // Gives one user the role if they are a donor with a linked Discord account.
  async function syncUser(userId) {
    const current = await target();
    if (!current || !userId) return { status: 'not_configured' };
    const result = await db.query(`${LINKED_DISCORD} AND u.id = $1`, [userId]);
    const row = result.rows[0];
    if (!row) return { status: 'not_eligible' };
    return { status: await addRole(current, row.discord_user_id) };
  }

  // Gives every linked donor the role. Members who left or never joined the
  // server are counted, not treated as failures.
  async function syncAll() {
    const current = await target();
    if (!current) throw Object.assign(new Error('Set a donor role ID in the Discord bot module and save it before syncing'), { status: 400 });
    const result = await db.query(LINKED_DISCORD, []);
    const summary = { donors: result.rows.length, assigned: 0, not_in_server: 0, failed: 0 };
    for (const row of result.rows) {
      try {
        summary[await addRole(current, row.discord_user_id)] += 1;
      } catch (error) {
        summary.failed += 1;
        // Missing permissions apply to everyone, so stop and say so.
        if (error.status === 403) throw Object.assign(new Error('Discord refused to add the role. Give the bot Manage Roles and move its role above the donor role.'), { status: 502, summary });
        if (error.status === 404) throw Object.assign(new Error('Discord could not find the donor role or server. Check the IDs.'), { status: 502, summary });
      }
    }
    return summary;
  }

  return { syncUser, syncAll };
}

export const donorRoles = createDonorRoles({
  db: { query: (text, values) => pool.query(text, values) },
  settings: () => getModuleConfig('discord'),
  api: (target) => createDiscordApi(target.token),
});

// For donation, link and legacy-grant paths: never lets a Discord problem
// fail the action that triggered it.
export function giveDonorRole(userId, logger = console) {
  return donorRoles.syncUser(userId).catch((error) => {
    logger.warn?.({ err: error, userId }, 'Could not give the Discord donor role');
    return { status: 'failed' };
  });
}
