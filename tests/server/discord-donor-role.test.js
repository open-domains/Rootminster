import test from 'node:test';
import assert from 'node:assert/strict';
import { createDonorRoles, donorRoleTarget, validateDonorRoleSettings } from '../../server/lib/discord-donor-role.js';

const ROLE = '900000000000000001';
const GUILD = '800000000000000001';
const base = { enabled: true, bot_token: 'token', guild_id: GUILD, donor_role_id: ROLE, donor_guild_id: '' };

function setup({ settings = base, rows = [{ user_id: 'u1', discord_user_id: '100000000000000001' }], fail = {} } = {}) {
  const calls = [];
  const queries = [];
  const roles = createDonorRoles({
    db: { query: async (text, values) => { queries.push({ text, values }); return { rows: values[0] ? rows.filter((row) => row.user_id === values[0]) : rows }; } },
    settings: async () => settings,
    api: (target) => ({ call: async (method, path) => {
      calls.push({ method, path, token: target.token });
      const member = path.split('/')[4];
      const error = Array.isArray(fail[member]) ? fail[member].shift() : fail[member];
      if (error) throw Object.assign(new Error('discord'), error);
      return null;
    } }),
    wait: async () => {},
  });
  return { roles, calls, queries };
}

test('donor role target falls back to the development guild and needs a role', () => {
  assert.deepEqual(donorRoleTarget(base), { roleId: ROLE, guildId: GUILD });
  assert.deepEqual(donorRoleTarget({ ...base, donor_guild_id: '700000000000000001' }), { roleId: ROLE, guildId: '700000000000000001' });
  assert.equal(donorRoleTarget({ ...base, donor_role_id: '' }), null);
  assert.equal(donorRoleTarget({ ...base, enabled: false }), null);
  assert.equal(donorRoleTarget({ ...base, guild_id: '' }), null);
});

test('saving rejects bad IDs and a role with no server', () => {
  assert.doesNotThrow(() => validateDonorRoleSettings({ donor_role_id: '' }));
  assert.doesNotThrow(() => validateDonorRoleSettings(base));
  assert.throws(() => validateDonorRoleSettings({ ...base, donor_role_id: 'abc' }), /Donor role ID/);
  assert.throws(() => validateDonorRoleSettings({ ...base, donor_guild_id: '12' }), /server ID/);
  assert.throws(() => validateDonorRoleSettings({ donor_role_id: ROLE, guild_id: '' }), /development guild ID/);
});

test('syncUser adds the role to a linked donor', async () => {
  const { roles, calls, queries } = setup();
  assert.deepEqual(await roles.syncUser('u1'), { status: 'assigned' });
  assert.deepEqual(calls, [{ method: 'PUT', path: `/guilds/${GUILD}/members/100000000000000001/roles/${ROLE}`, token: 'token' }]);
  // Legacy donors and succeeded donations both count.
  assert.match(queries[0].text, /u\.legacy_donor OR EXISTS/);
  assert.match(queries[0].text, /'succeeded'/);
});

test('syncUser does nothing for non-donors or without a role', async () => {
  const notDonor = setup();
  assert.deepEqual(await notDonor.roles.syncUser('u2'), { status: 'not_eligible' });
  assert.equal(notDonor.calls.length, 0);
  const off = setup({ settings: { ...base, donor_role_id: '' } });
  assert.deepEqual(await off.roles.syncUser('u1'), { status: 'not_configured' });
  assert.equal(off.queries.length, 0);
});

test('syncUser reports donors who are not in the server', async () => {
  const { roles } = setup({ fail: { '100000000000000001': { status: 404, discordCode: 10007 } } });
  assert.deepEqual(await roles.syncUser('u1'), { status: 'not_in_server' });
});

test('syncAll counts results and retries rate limits', async () => {
  const rows = [
    { user_id: 'u1', discord_user_id: '100000000000000001' },
    { user_id: 'u2', discord_user_id: '100000000000000002' },
    { user_id: 'u3', discord_user_id: '100000000000000003' },
  ];
  const { roles, calls } = setup({ rows, fail: { '100000000000000002': [{ status: 429 }], '100000000000000003': { status: 404, discordCode: 10007 } } });
  assert.deepEqual(await roles.syncAll(), { donors: 3, assigned: 2, not_in_server: 1, failed: 0 });
  assert.equal(calls.length, 4);
});

test('syncAll stops with a clear message when the bot lacks permission', async () => {
  const { roles } = setup({ fail: { '100000000000000001': { status: 403, discordCode: 50013 } } });
  await assert.rejects(roles.syncAll(), /Manage Roles/);
});

test('syncAll needs a donor role', async () => {
  const { roles } = setup({ settings: { ...base, donor_role_id: '' } });
  await assert.rejects(roles.syncAll(), (error) => error.status === 400);
});
