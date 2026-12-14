import assert from 'node:assert/strict';
import test from 'node:test';
import { store } from '../../server/core/store.js';
import { encryptSettingSecret } from '../../server/core/security.js';
import { getModuleConfig, mergeLegacyDiscordModules, saveModule } from '../../server/core/module-settings.js';

process.env.MODULE_ENCRYPTION_KEY ||= 'test-module-encryption-key-for-discord-settings';

const admin = { id: 'admin', email: 'admin@example.test', role: 'admin' };

// PlatformSettings rows held in memory.
function settingsStore(t, modules) {
  const rows = Object.entries(modules).map(([id, value]) => ({ id, key: `module_config:${id}`, value: JSON.stringify(value) }));
  t.mock.method(store, 'filter', async (entity, filter) => (entity === 'PlatformSettings' ? structuredClone(rows.filter((row) => row.key === filter.key)) : []));
  t.mock.method(store, 'create', async (entity, value) => { const row = { ...value, id: value.key.replace('module_config:', '') }; rows.push(row); return row; });
  t.mock.method(store, 'update', async (_entity, id, patch) => { const row = rows.find((item) => item.id === id); Object.assign(row, patch); return row; });
  t.mock.method(store, 'delete', async (_entity, id) => { rows.splice(rows.findIndex((item) => item.id === id), 1); });
  return rows;
}

const saved = (rows, id) => JSON.parse(rows.find((row) => row.key === `module_config:${id}`).value);

test('old Discord sign-in, tickets and deploy settings move into the Discord module', async (t) => {
  const botToken = encryptSettingSecret('bot-token');
  const clientSecret = encryptSettingSecret('client-secret');
  const runnerSecret = encryptSettingSecret('r'.repeat(40));
  const rows = settingsStore(t, {
    discord: { enabled: true, application_id: '111111111111111111', public_key: encryptSettingSecret('ab'), bot_token: botToken, guild_id: '222222222222222222' },
    discord_oauth: { enabled: true, client_id: '111111111111111111', client_secret: clientSecret },
    discord_tickets: { enabled: true, open_category_id: '333333333333333333', closed_category_id: '444444444444444444', categories: 'Other: How can we help?', max_open_tickets: 2 },
    discord_deploy: { enabled: false, runner_url: 'http://runner:9787', shared_secret: runnerSecret, allowed_roles: 'staff', log_channel_id: '555555555555555555' },
  });

  assert.deepEqual((await mergeLegacyDiscordModules()).merged, ['discord_oauth', 'discord_tickets', 'discord_deploy']);
  assert.deepEqual(rows.map((row) => row.key), ['module_config:discord']);
  const merged = saved(rows, 'discord');
  assert.equal(merged.enabled, true);
  assert.equal(merged.bot_enabled, true);
  assert.equal(merged.sign_in_enabled, true);
  assert.equal(merged.oauth_client_id, '', 'a client ID equal to the application ID is not repeated');
  assert.equal(merged.oauth_client_secret, clientSecret, 'secrets are copied still encrypted');
  assert.equal(merged.tickets_enabled, true);
  assert.equal(merged.ticket_categories, 'Other: How can we help?');
  assert.equal(merged.deploy_enabled, false);
  assert.equal(merged.deploy_shared_secret, runnerSecret);
  assert.equal(merged.deploy_allowed_roles, 'staff');

  await getModuleConfig('discord', { fresh: true });
  assert.deepEqual(await getModuleConfig('discord_oauth'), { enabled: true, client_id: '111111111111111111', client_secret: 'client-secret' });
  const tickets = await getModuleConfig('discord_tickets');
  assert.equal(tickets.enabled, true);
  assert.equal(tickets.categories, 'Other: How can we help?');
  assert.equal(tickets.max_open_tickets, 2);
  const deploy = await getModuleConfig('discord_deploy');
  assert.equal(deploy.enabled, false);
  assert.equal(deploy.shared_secret, 'r'.repeat(40));
  assert.equal((await getModuleConfig('discord_bot')).bot_token, 'bot-token');

  assert.deepEqual((await mergeLegacyDiscordModules()).merged, [], 'running it again changes nothing');
});

test('a sign-in-only setup keeps the bot off after the merge', async (t) => {
  const rows = settingsStore(t, {
    discord: { enabled: false, application_id: '', public_key: '', bot_token: '' },
    discord_oauth: { enabled: true, client_id: '999999999999999999', client_secret: encryptSettingSecret('secret') },
  });
  await mergeLegacyDiscordModules();
  const merged = saved(rows, 'discord');
  assert.equal(merged.enabled, true);
  assert.equal(merged.bot_enabled, false);
  assert.equal(merged.application_id, '999999999999999999');
  await getModuleConfig('discord', { fresh: true });
  assert.equal((await getModuleConfig('discord_bot')).enabled, false);
  assert.equal((await getModuleConfig('discord_oauth')).enabled, true);
});

test('a saved bot from before the merge gets its bot switch from the old on/off', async (t) => {
  const rows = settingsStore(t, { discord: { enabled: true, application_id: '1', public_key: '', bot_token: '' } });
  assert.deepEqual((await mergeLegacyDiscordModules()).merged, []);
  assert.equal(saved(rows, 'discord').bot_enabled, true);
});

test('tickets and deploy need the bot, and switches make their fields required', async (t) => {
  settingsStore(t, {});
  await assert.rejects(saveModule('discord', { enabled: true, settings: { application_id: '1', tickets_enabled: true } }, admin), /Turn on the slash command bot/);
  await assert.rejects(saveModule('discord', { enabled: true, settings: { application_id: '1', sign_in_enabled: true } }, admin), /OAuth client secret/);
  await assert.rejects(
    saveModule('discord', { enabled: true, settings: { application_id: '1', bot_enabled: true, public_key: 'ab', bot_token: 't', deploy_enabled: true, deploy_runner_url: 'http://runner', deploy_shared_secret: 'short' } }, admin),
    /at least 32 characters/,
  );
  const value = await saveModule('discord', { enabled: true, settings: { application_id: '1', bot_enabled: true, public_key: 'ab', bot_token: 't', tickets_enabled: true, open_category_id: '3', closed_category_id: '4' } }, admin);
  assert.equal(value.tickets_enabled, true);
  assert.equal((await getModuleConfig('discord_tickets')).enabled, true);
  assert.equal((await getModuleConfig('discord_deploy')).enabled, false);
});
