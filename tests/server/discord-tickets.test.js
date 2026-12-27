import test from 'node:test';
import assert from 'node:assert/strict';
import { TICKET_MESSAGE_COMMANDS, TICKET_USER_COMMANDS, createDiscordTickets, parseTicketCategories, ticketOverwrites, transcriptText, updatesInPlace } from '../../server/lib/discord-tickets.js';
import { createTicketActions, maskEmail } from '../../server/lib/discord-ticket-actions.js';
import { DEFAULT_TICKET_CATEGORIES } from '../../server/core/module-settings.js';

const GUILD = '100000000000000001';
const BOT = '100000000000000002';
const STAFF_ROLE = '100000000000000003';
const OPEN_CATEGORY = '100000000000000004';
const CLOSED_CATEGORY = '100000000000000005';
const LOG_CHANNEL = '100000000000000006';
const USER_DISCORD = '200000000000000001';
const STAFF_DISCORD = '200000000000000002';
const owner = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'owner@example.com', role: 'user', created_date: '2026-01-01T00:00:00Z' };
const stranger = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', email: 'other@example.com', role: 'user' };
const staffUser = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'staff@example.com', role: 'staff' };
const ownerIdentity = { id: USER_DISCORD, username: 'Owner Person' };
const staffIdentity = { id: STAFF_DISCORD, username: 'Staffer' };

// An in-memory stand-in for the discord_tickets queries the module issues.
const accounts = [{ ...owner, status: 'active' }, { ...stranger, status: 'active' }];

function fakeDb() {
  const tickets = [];
  const grants = [];
  const deletedSessions = [];
  let number = 0;
  const query = async (text, values = []) => {
    const sql = text.replace(/\s+/g, ' ').trim();
    if (sql.startsWith('SELECT pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
    if (sql.startsWith('SELECT count(*)')) {
      const count = tickets.filter((ticket) => ticket.user_id === values[0] && ['opening', 'open'].includes(ticket.status)).length;
      return { rows: [{ count }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO discord_tickets')) {
      const [user_id, discord_user_id, discord_username, guild_id, category, category_label, subdomain, answers, opened_by_id = null, source_message = null] = values;
      number += 1;
      const ticket = { id: `dddddddd-dddd-4ddd-8ddd-${String(number).padStart(12, '0')}`, number, user_id, discord_user_id, discord_username, guild_id, category, category_label, subdomain, answers: JSON.parse(answers), opened_by_id, source_message: source_message && JSON.parse(source_message), status: 'opening', channel_id: null, created_at: new Date().toISOString() };
      tickets.push(ticket);
      return { rows: [{ ...ticket }], rowCount: 1 };
    }
    const byId = () => tickets.find((ticket) => ticket.id === values[0]);
    if (sql.startsWith('SELECT * FROM discord_tickets WHERE id')) { const ticket = byId(); return { rows: ticket ? [{ ...ticket }] : [], rowCount: ticket ? 1 : 0 }; }
    if (sql.startsWith('DELETE FROM discord_tickets')) { const index = tickets.findIndex((ticket) => ticket.id === values[0] && ticket.status === 'opening'); if (index >= 0) tickets.splice(index, 1); return { rows: [], rowCount: index >= 0 ? 1 : 0 }; }
    if (sql.includes("SET status = 'open', channel_id")) { Object.assign(byId(), { status: 'open', channel_id: values[1] }); return { rows: [], rowCount: 1 }; }
    if (sql.includes('SET claimed_by_id')) { Object.assign(byId(), { claimed_by_id: values[1] }); return { rows: [], rowCount: 1 }; }
    if (sql.includes("SET status = 'closed'")) {
      const ticket = byId();
      if (!ticket || ticket.status !== 'open') return { rows: [], rowCount: 0 };
      Object.assign(ticket, { status: 'closed', closed_by_id: values[1], close_reason: values[2], closed_at: new Date().toISOString(), transcript: JSON.parse(values[3]) });
      return { rows: [{ ...ticket }], rowCount: 1 };
    }
    if (sql.includes("SET status = 'open', closed_by_id = NULL")) { Object.assign(byId(), { status: 'open', closed_at: null, close_reason: null }); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith("SELECT id, channel_id FROM discord_tickets WHERE status = 'closed'")) {
      const cutoff = Date.now() - values[0] * 86_400_000;
      const rows = tickets.filter((ticket) => ticket.status === 'closed' && ticket.channel_id && !ticket.channel_deleted_at && Date.parse(ticket.closed_at) < cutoff);
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('SET channel_deleted_at')) { byId().channel_deleted_at = new Date().toISOString(); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('SELECT * FROM discord_tickets WHERE channel_id')) { const rows = tickets.filter((ticket) => ticket.channel_id === values[0] && ticket.status !== 'opening').slice(-1); return { rows, rowCount: rows.length }; }
    if (sql.startsWith('SELECT * FROM discord_tickets WHERE discord_user_id')) { const rows = tickets.filter((ticket) => ticket.discord_user_id === values[0] && ticket.status !== 'opening').reverse(); return { rows, rowCount: rows.length }; }
    if (sql.includes('FROM discord_accounts d JOIN users u')) { const rows = values[0] === USER_DISCORD ? [{ id: owner.id, email: owner.email, role: owner.role, status: 'active', created_at: owner.created_date }] : []; return { rows, rowCount: rows.length }; }
    if (sql.startsWith('SELECT id, email, role, status FROM users WHERE email')) { const rows = accounts.filter((account) => account.email === values[0]); return { rows, rowCount: rows.length }; }
    if (sql.startsWith('SELECT id, email, role, status, created_at, ns_unlocked, email_verified_at FROM users WHERE id') || sql.startsWith('SELECT id, email, role, status FROM users WHERE id')) { const rows = accounts.filter((account) => account.id === values[0]).map((account) => ({ ns_unlocked: false, email_verified_at: null, ...account })); return { rows, rowCount: rows.length }; }
    if (sql.startsWith('SELECT u.created_at, u.last_active_at')) return { rows: [{ created_at: new Date('2026-01-01T00:00:00Z'), last_active_at: null, email_verified_at: new Date('2026-01-02T00:00:00Z'), totp_enabled: true, passkey: false, providers: 'github', discord_username: 'Owner Person', ns_unlocked: false, legacy_donor: false }], rowCount: 1 };
    if (sql.startsWith('SELECT user_id FROM discord_accounts WHERE discord_user_id')) { const rows = values[0] === USER_DISCORD ? [{ user_id: owner.id }] : []; return { rows, rowCount: rows.length }; }
    // Login grants for "Log in as User".
    const live = (grant) => Date.parse(grant.expires_at) > Date.now();
    const grantById = () => grants.find((grant) => grant.id === values[0]);
    const one = (grant) => (grant ? { rows: [{ ...grant }], rowCount: 1 } : { rows: [], rowCount: 0 });
    if (sql.startsWith('SELECT * FROM discord_login_grants WHERE ticket_id')) return one(grants.filter((grant) => grant.ticket_id === values[0] && ['pending', 'approved'].includes(grant.status) && live(grant)).at(-1));
    if (sql.startsWith('UPDATE discord_login_grants SET token_hash = $2')) { const grant = grantById(); if (!grant || grant.used_at) return one(null); grant.token_hash = values[1]; return one(grant); }
    if (sql.startsWith("UPDATE discord_login_grants SET status = 'cancelled'")) { for (const grant of grants) if (grant.ticket_id === values[0] && grant.status === 'pending') Object.assign(grant, { status: 'cancelled', interaction_token: null }); return { rows: [], rowCount: 0 }; }
    if (sql.startsWith('INSERT INTO discord_login_grants')) {
      const [ticket_id, target_user_id, staff_user_id, staff_discord_id, interaction_token, minutes] = values;
      const grant = { id: `eeeeeeee-eeee-4eee-8eee-${String(grants.length + 1).padStart(12, '0')}`, ticket_id, target_user_id, staff_user_id, staff_discord_id, interaction_token, status: 'pending', expires_at: new Date(Date.now() + minutes * 60_000), used_at: null, session_id: null, token_hash: null };
      grants.push(grant);
      return one(grant);
    }
    if (sql.startsWith('UPDATE discord_login_grants SET message_id')) { grantById().message_id = values[1]; return one(grantById()); }
    if (sql.startsWith('UPDATE discord_login_grants SET interaction_token = NULL')) { grantById().interaction_token = null; return one(grantById()); }
    if (sql.startsWith('UPDATE discord_login_grants SET session_id')) { grantById().session_id = values[1]; return one(grantById()); }
    if (sql.startsWith('SELECT g.*, t.number')) {
      const grant = grantById();
      const ticket = grant && tickets.find((item) => item.id === grant.ticket_id);
      return one(grant && { ...grant, number: ticket.number, opener_discord_id: ticket.discord_user_id, channel_id: ticket.channel_id, channel_deleted_at: ticket.channel_deleted_at });
    }
    if (sql.startsWith('UPDATE discord_login_grants SET status = $2')) {
      const grant = grantById();
      if (!grant || grant.status !== 'pending' || !live(grant)) return one(null);
      Object.assign(grant, { status: values[1], decided_at: new Date(), ...(values[1] === 'approved' ? { expires_at: new Date(Date.now() + values[2] * 60_000) } : {}) });
      return one(grant);
    }
    if (sql.startsWith("UPDATE discord_login_grants SET status = 'ended'")) {
      const grant = grantById();
      if (!grant || !['pending', 'approved'].includes(grant.status)) return one(null);
      Object.assign(grant, { status: 'ended', token_hash: null, interaction_token: null });
      return one(grant);
    }
    if (sql.startsWith('UPDATE discord_login_grants SET used_at = now()')) {
      const grant = grants.find((item) => item.token_hash === values[0] && item.staff_user_id === values[1] && item.status === 'approved' && !item.used_at && live(item));
      if (grant) Object.assign(grant, { used_at: new Date(), token_hash: null });
      return one(grant);
    }
    if (sql.startsWith('DELETE FROM sessions WHERE id')) { deletedSessions.push(values[0]); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('UPDATE discord_tickets SET user_id = $2')) { Object.assign(byId(), { user_id: values[1] }); return { rows: [], rowCount: 1 }; }
    if (sql.startsWith('SELECT * FROM discord_tickets WHERE')) return { rows: [...tickets], rowCount: tickets.length };
    throw new Error(`Unexpected query: ${sql}`);
  };
  return { tickets, grants, deletedSessions, query, transaction: (callback) => callback({ query }) };
}

function setup({ settings: overrides = {}, records, failChannel = false, history } = {}) {
  const db = fakeDb();
  const calls = [];
  const settings = { enabled: true, open_category_id: OPEN_CATEGORY, closed_category_id: CLOSED_CATEGORY, staff_role_id: STAFF_ROLE, transcript_channel_id: LOG_CHANNEL, max_open_tickets: 2, delete_closed_after_days: 7, categories: DEFAULT_TICKET_CATEGORIES, ...overrides };
  const dnsRecords = records || [
    { id: 'r1', name: 'site.example.com', record_type: 'A', content: '192.0.2.1', owner_id: owner.id },
    { id: 'r2', name: 'www.site.example.com', record_type: 'CNAME', content: 'site.example.com', owner_email: owner.email },
    { id: 'r3', name: 'theirs.example.com', record_type: 'A', content: '192.0.2.9', owner_id: stranger.id },
  ];
  const database = {
    filter: async (entity, filter) => dnsRecords.filter((record) => Object.entries(filter).every(([key, value]) => record[key] === value)),
    searchRequests: async ({ owner: who }) => (who.id === owner.id ? [{ id: 'q1', subdomain: 'pending', root_domain: 'example.com', status: 'pending', requester_id: owner.id }] : []),
  };
  let channels = 0;
  const api = {
    call: async (method, path, body) => {
      calls.push({ method, path, body });
      if (method === 'POST' && path === `/guilds/${GUILD}/channels`) {
        if (failChannel) throw Object.assign(new Error('Discord API POST failed (403)'), { status: 403 });
        channels += 1;
        return { id: `30000000000000000${channels}` };
      }
      if (method === 'POST' && path.endsWith('/messages')) return { id: `50000000000000000${calls.length}` };
      if (method === 'GET') return history || [
        { id: '2', author: { id: USER_DISCORD, username: 'owner' }, timestamp: '2026-11-26T10:01:00Z', content: 'It still fails', attachments: [{ filename: 'shot.png', url: 'https://cdn.example/shot.png' }] },
        { id: '1', author: { id: BOT, username: 'bot', bot: true }, timestamp: '2026-11-26T10:00:00Z', content: '', embeds: [{ title: 'Ticket #1' }] },
      ];
      return {};
    },
    upload: async (path, payload, filename, text) => { calls.push({ method: 'UPLOAD', path, payload, filename, text }); return {}; },
  };
  const tickets = createDiscordTickets({ db, database, settings: async () => settings, api, botUserId: async () => BOT });
  return { tickets, db, calls, api };
}

const submitEvent = (category, subdomain, answers = ['Set up GitHub Pages']) => ({
  type: 5, guild_id: GUILD,
  data: { custom_id: `tk:submit:${category}:${subdomain}`, components: answers.map((value, index) => ({ type: 18, component: { type: 4, custom_id: `q${index}`, value } })) },
});
const closeEvent = (id, reason = 'Solved') => ({ type: 5, guild_id: GUILD, data: { custom_id: `tk:closed:${id}`, components: [{ type: 18, component: { type: 4, custom_id: 'reason', value: reason } }] } });
const buttons = (message) => message.components.flatMap((row) => row.components);
const overwriteFor = (list, id) => list.find((item) => item.id === id);
const has = (bits, bit) => (BigInt(bits) & (1n << BigInt(bit))) !== 0n;

test('categories parse from admin text and fall back to the defaults', () => {
  const parsed = parseTicketCategories('DNS help: One? | Two?\nbroken line\nDNS help: duplicate\nBilling:');
  assert.deepEqual(parsed.map((category) => category.id), ['dns-help', 'billing']);
  assert.deepEqual(parsed[0].questions, ['One?', 'Two?']);
  assert.deepEqual(parsed[1].questions, ['How can we help?']);
  assert.equal(parseTicketCategories('').length, 5);
  assert.ok(parseTicketCategories(`Long: ${'x'.repeat(80)}`)[0].questions[0].length <= 45);
});

test('the subdomain menu lists only names from the linked account', async () => {
  const { tickets } = setup();
  const menu = await tickets.component({ type: 3, data: { custom_id: 'tk:cat', values: ['dns-help'] } }, owner, ownerIdentity);
  const options = menu.components[0].components[0].options.map((option) => option.value);
  assert.deepEqual(options, ['pending.example.com', 'site.example.com', 'www.site.example.com', 'none']);
  assert.ok(!options.includes('theirs.example.com'));
});

test('the intake form asks the category questions and keeps the choice in its ID', async () => {
  const { tickets } = setup();
  const modal = await tickets.modal({ type: 3, data: { custom_id: 'tk:sub:dns-help', values: ['site.example.com'] } });
  assert.equal(modal.type, 9);
  assert.equal(modal.data.custom_id, 'tk:submit:dns-help:site.example.com');
  assert.equal(modal.data.components.length, 3);
  assert.equal(await tickets.modal({ type: 3, data: { custom_id: 'tk:sub:dns-help', values: ['bad host!'] } }), null);
  assert.equal(await tickets.modal({ type: 3, data: { custom_id: 'tk:sub:missing', values: ['none'] } }), null);
});

test('opening a ticket creates a private channel in the open category', async () => {
  const { tickets, db, calls } = setup();
  const result = await tickets.component(submitEvent('dns-help', 'site.example.com', ['Pages', '', 'none']), owner, ownerIdentity);
  assert.match(result.content, /Ticket #1 is open: <#300000000000000001>/);
  const create = calls.find((call) => call.path === `/guilds/${GUILD}/channels`);
  assert.equal(create.body.parent_id, OPEN_CATEGORY);
  assert.equal(create.body.name, 'ticket-0001-owner-person');
  const perms = create.body.permission_overwrites;
  assert.ok(has(overwriteFor(perms, GUILD).deny, 10), '@everyone cannot view');
  assert.ok(has(overwriteFor(perms, USER_DISCORD).allow, 10) && has(overwriteFor(perms, USER_DISCORD).allow, 11), 'opener can view and send');
  assert.ok(has(overwriteFor(perms, STAFF_ROLE).allow, 11), 'staff can send');
  assert.ok(has(overwriteFor(perms, BOT).allow, 4), 'bot keeps manage channels');
  const opening = calls.find((call) => call.method === 'POST' && call.path === '/channels/300000000000000001/messages').body;
  assert.deepEqual(opening.allowed_mentions, { parse: [], users: [USER_DISCORD], roles: [STAFF_ROLE] });
  assert.ok(opening.embeds[0].fields.some((field) => field.name === 'DNS records' && /192\.0\.2\.1/.test(field.value)));
  assert.equal(db.tickets[0].status, 'open');
  assert.deepEqual(db.tickets[0].answers.map((answer) => answer.answer), ['Pages', 'none']);
});

test('a ticket cannot name a subdomain on another account', async () => {
  const { tickets, db } = setup();
  await assert.rejects(tickets.component(submitEvent('dns-help', 'theirs.example.com'), owner, ownerIdentity), /not on your account/);
  assert.equal(db.tickets.length, 0);
});

test('the open ticket limit is enforced', async () => {
  const { tickets } = setup();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  await assert.rejects(tickets.component(submitEvent('other', 'none'), owner, ownerIdentity), /already have 2 open tickets/);
});

test('a failed channel creation leaves no ticket behind', async () => {
  const { tickets, db } = setup({ failChannel: true });
  await assert.rejects(tickets.component(submitEvent('other', 'none'), owner, ownerIdentity), /403/);
  assert.equal(db.tickets.length, 0);
});

test('tickets need both categories configured', async () => {
  const { tickets } = setup({ settings: { closed_category_id: '' } });
  await assert.rejects(tickets.start(), /not set up/);
});

test('only staff can claim and reopen, and only the opener or staff can close', async () => {
  const { tickets, db } = setup();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const id = db.tickets[0].id;
  await assert.rejects(tickets.component({ type: 3, data: { custom_id: `tk:claim:${id}` } }, owner, ownerIdentity), /Only staff/);
  await assert.rejects(tickets.component(closeEvent(id), stranger, { id: '200000000000000009', username: 'x' }), /Only staff or the person/);
  await tickets.component({ type: 3, data: { custom_id: `tk:claim:${id}` } }, staffUser, staffIdentity);
  assert.equal(db.tickets[0].claimed_by_id, staffUser.id);
  await tickets.component(closeEvent(id), owner, ownerIdentity);
  await assert.rejects(tickets.component({ type: 3, data: { custom_id: `tk:reopen:${id}` } }, owner, ownerIdentity), /Only staff/);
});

test('closing saves the transcript, moves the channel and makes it read-only', async () => {
  const { tickets, db, calls } = setup();
  await tickets.component(submitEvent('other', 'none', ['Help me']), owner, ownerIdentity);
  const ticket = db.tickets[0];
  const result = await tickets.component(closeEvent(ticket.id, 'Fixed the CNAME'), staffUser, staffIdentity);
  assert.match(result.content, /closed\. The transcript has been saved/);
  assert.equal(ticket.status, 'closed');
  assert.equal(ticket.close_reason, 'Fixed the CNAME');
  assert.deepEqual(ticket.transcript.messages.map((entry) => entry.id), ['1', '2'], 'oldest first');
  const move = calls.find((call) => call.method === 'PATCH' && call.path === `/channels/${ticket.channel_id}`);
  assert.equal(move.body.parent_id, CLOSED_CATEGORY);
  const perms = move.body.permission_overwrites;
  assert.ok(has(overwriteFor(perms, USER_DISCORD).allow, 10) && has(overwriteFor(perms, USER_DISCORD).allow, 16), 'opener can still read');
  assert.ok(has(overwriteFor(perms, USER_DISCORD).deny, 11) && !has(overwriteFor(perms, USER_DISCORD).allow, 11), 'opener cannot post');
  assert.ok(has(overwriteFor(perms, STAFF_ROLE).allow, 10) && has(overwriteFor(perms, STAFF_ROLE).deny, 11), 'staff read-only');
  const upload = calls.find((call) => call.method === 'UPLOAD');
  assert.equal(upload.path, `/channels/${LOG_CHANNEL}/messages`);
  assert.match(upload.text, /It still fails/);
  assert.match(upload.text, /\[attachment\] shot\.png/);
  await assert.rejects(tickets.component(closeEvent(ticket.id), staffUser, staffIdentity), /already closed/);

  await tickets.component({ type: 3, data: { custom_id: `tk:reopen:${ticket.id}` } }, staffUser, staffIdentity);
  const reopen = calls.filter((call) => call.method === 'PATCH').at(-1);
  assert.equal(reopen.body.parent_id, OPEN_CATEGORY);
  assert.ok(has(overwriteFor(reopen.body.permission_overwrites, USER_DISCORD).allow, 11));
  assert.ok(!has(overwriteFor(reopen.body.permission_overwrites, USER_DISCORD).deny, 11), 'reopen lets the opener post again');
  assert.equal(ticket.status, 'open');
});

test('a transcript Discord refuses is recorded as an error, and the ticket still closes', async () => {
  const { tickets, db } = setup({ history: { message: 'Missing Access' } });
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const result = await tickets.component(closeEvent(db.tickets[0].id), owner, ownerIdentity);
  assert.match(result.content, /could not be saved/);
  assert.equal(db.tickets[0].status, 'closed');
  assert.match(db.tickets[0].transcript.error, /did not return/);
});

test('closed channels are deleted after the configured days and the transcript is kept', async () => {
  const { tickets, db, calls } = setup();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  await tickets.component(closeEvent(db.tickets[0].id), owner, ownerIdentity);
  assert.deepEqual(await tickets.pruneClosedChannels(), { deleted: 0 });
  db.tickets[0].closed_at = new Date(Date.now() - 8 * 86_400_000).toISOString();
  assert.deepEqual(await tickets.pruneClosedChannels(), { deleted: 1 });
  assert.ok(calls.some((call) => call.method === 'DELETE' && call.path === `/channels/${db.tickets[0].channel_id}`));
  assert.ok(db.tickets[0].transcript);
  await assert.rejects(tickets.component({ type: 3, data: { custom_id: `tk:reopen:${db.tickets[0].id}` } }, staffUser, staffIdentity), /deleted/);
});

test('the panel is staff-only and the wizard updates in place', async () => {
  const { tickets, calls } = setup();
  await assert.rejects(tickets.postPanel(owner, '400000000000000001'), /Only staff/);
  await tickets.postPanel(staffUser, '400000000000000001');
  const panel = calls.find((call) => call.path === '/channels/400000000000000001/messages').body;
  assert.equal(buttons(panel)[0].custom_id, 'tk:open');
  assert.equal(updatesInPlace({ data: { custom_id: 'tk:cat' } }), true);
  assert.equal(updatesInPlace({ data: { custom_id: 'tk:open' } }), false);
  assert.equal(updatesInPlace({ data: { custom_id: 'rm:view:x' } }), false);
});

const messageCommand = (name, channel) => ({ type: 2, channel_id: channel, data: { type: 3, name, target_id: '500000000000000001' } });

test('right-click message commands claim, close and reopen the ticket in that channel', async () => {
  const { tickets, db } = setup();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const ticket = db.tickets[0];
  const claim = messageCommand(TICKET_MESSAGE_COMMANDS.claim, ticket.channel_id);
  assert.equal(tickets.isContextCommand(claim), true);
  assert.equal(tickets.isContextCommand({ type: 2, data: { type: 1, name: 'Claim Ticket' } }), false);
  await assert.rejects(tickets.contextCommand(claim, owner, ownerIdentity), /Only staff/);
  assert.match((await tickets.contextCommand(claim, staffUser, staffIdentity)).content, /claimed ticket #1/);
  assert.equal(ticket.claimed_by_id, staffUser.id);

  const modal = await tickets.modal(messageCommand(TICKET_MESSAGE_COMMANDS.close, ticket.channel_id));
  assert.equal(modal.type, 9);
  assert.equal(modal.data.custom_id, `tk:closed:${ticket.id}`);
  await tickets.component(closeEvent(ticket.id), owner, ownerIdentity);
  await assert.rejects(tickets.modal(messageCommand(TICKET_MESSAGE_COMMANDS.close, ticket.channel_id)), /already closed/);

  const reopen = messageCommand(TICKET_MESSAGE_COMMANDS.reopen, ticket.channel_id);
  await assert.rejects(tickets.contextCommand(reopen, owner, ownerIdentity), /Only staff/);
  await tickets.contextCommand(reopen, staffUser, staffIdentity);
  assert.equal(ticket.status, 'open');
});

test('right-click commands outside a ticket channel explain where to use them', async () => {
  const { tickets } = setup();
  await assert.rejects(tickets.contextCommand(messageCommand(TICKET_MESSAGE_COMMANDS.claim, '400000000000000009'), staffUser, staffIdentity), /not a ticket/);
  await assert.rejects(tickets.modal(messageCommand(TICKET_MESSAGE_COMMANDS.close, '400000000000000009')), /not a ticket/);
  assert.equal(await tickets.modal({ type: 2, data: { type: 1, name: 'ticket' } }), null);
});

test('View Tickets on a member is staff-only and shows their account and tickets', async () => {
  const { tickets } = setup();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const view = { type: 2, channel_id: '400000000000000001', data: { type: 2, name: TICKET_USER_COMMANDS.view, target_id: USER_DISCORD, resolved: { users: { [USER_DISCORD]: { username: 'owner_*' } } } } };
  assert.equal(tickets.isContextCommand(view), true);
  await assert.rejects(tickets.contextCommand(view, owner, ownerIdentity), /Only staff/);
  const result = await tickets.contextCommand(view, staffUser, staffIdentity);
  assert.match(result.content, /Tickets for owner\\_\\\*/);
  assert.match(result.content, /owner@example\.com · user · joined 2026-01-01/);
  assert.match(result.content, /#1 · Other · open · <#300000000000000001>/);
  const unknown = await tickets.contextCommand({ ...view, data: { ...view.data, target_id: '200000000000000009', resolved: {} } }, staffUser, staffIdentity);
  assert.match(unknown.content, /Not linked/);
  assert.match(unknown.content, /No tickets/);
});

const SOURCE_CHANNEL = '400000000000000002';
const openFromMessage = (author = { id: '200000000000000009', username: 'newbie' }, extra = {}) => ({
  type: 2, guild_id: GUILD, channel_id: SOURCE_CHANNEL,
  data: { type: 3, name: TICKET_MESSAGE_COMMANDS.open, target_id: '600000000000000001', resolved: { messages: { '600000000000000001': { id: '600000000000000001', channel_id: SOURCE_CHANNEL, author, content: 'My site is down *help*', attachments: [{ filename: 'err.png', url: 'https://cdn.example/err.png' }], ...extra } } } },
});

test('staff open a ticket from anyone\'s message, linked or not, and reply to it', async () => {
  const { tickets, db, calls } = setup();
  await assert.rejects(tickets.contextCommand(openFromMessage(), owner, ownerIdentity), /Only staff/);
  const result = await tickets.contextCommand(openFromMessage(), staffUser, staffIdentity);
  const ticket = db.tickets[0];
  assert.equal(ticket.user_id, null, 'not linked, so no account yet');
  assert.equal(ticket.opened_by_id, staffUser.id);
  assert.equal(ticket.status, 'open');
  assert.equal(ticket.answers[0].answer, 'My site is down *help*\n[attachment] err.png https://cdn.example/err.png');
  assert.equal(ticket.source_message.url, `https://discord.com/channels/${GUILD}/${SOURCE_CHANNEL}/600000000000000001`);
  assert.match(result.content, /Ticket #1 opened for <@200000000000000009>.*bind one/);

  const create = calls.find((call) => call.path === `/guilds/${GUILD}/channels`);
  assert.ok(has(overwriteFor(create.body.permission_overwrites, '200000000000000009').allow, 10), 'the author can see the channel');
  const opening = calls.find((call) => call.path === `/channels/${ticket.channel_id}/messages`).body;
  assert.match(opening.embeds[0].description, /My site is down \\\*help\\\*/);
  assert.ok(opening.embeds[0].fields.some((field) => /Not linked yet/.test(field.value)));
  const reply = calls.find((call) => call.path === `/channels/${SOURCE_CHANNEL}/messages`).body;
  assert.equal(reply.message_reference.message_id, '600000000000000001');
  assert.match(reply.content, new RegExp(`<#${ticket.channel_id}>`));
  assert.deepEqual(reply.allowed_mentions, { parse: [], users: ['200000000000000009'], replied_user: true });

  await tickets.contextCommand(openFromMessage(ownerIdentity && { id: USER_DISCORD, username: 'owner' }), staffUser, staffIdentity);
  assert.equal(db.tickets[1].user_id, owner.id, 'a linked author\'s ticket joins their account');
  await assert.rejects(tickets.contextCommand(openFromMessage({ id: BOT, username: 'bot', bot: true }), staffUser, staffIdentity), /not bots/);
});

test('a failed reply to the original message still opens the ticket', async () => {
  const { tickets, db, api } = setup();
  const call = api.call;
  api.call = async (method, path, body) => { if (path === `/channels/${SOURCE_CHANNEL}/messages`) throw Object.assign(new Error('Missing Access'), { status: 403 }); return call(method, path, body); };
  const result = await tickets.contextCommand(openFromMessage(), staffUser, staffIdentity);
  assert.equal(db.tickets[0].status, 'open');
  assert.match(result.content, /could not reply/);
});

function setupActions() {
  const base = setup();
  const done = [];
  const actions = createTicketActions({
    db: base.db, api: base.api, tickets: base.tickets, platformName: async () => 'Open Domains',
    sendPasswordReset: async (account) => { done.push(['reset', account.email]); },
    migrateDomains: async ({ githubEmail, owner: target }) => { done.push(['migrate', githubEmail, target.id]); return { found: 2, imported: 3, skipped: 1, legacy_granted: false, details: [{ full_name: 'a.example.com', status: 'imported' }, { full_name: 'a.example.com', status: 'imported' }, { full_name: 'b.example.com', status: 'imported' }] }; },
    assignSubdomain: async ({ hostname, owner: target }) => { done.push(['assign', hostname, target.id]); return { name: hostname, records: 2, moved: 0 }; },
    audit: async (entry) => { done.push(['audit', entry.action]); },
    setNsUnlocked: async ({ account, enabled }) => { done.push(['ns', account.id, enabled]); accounts.find((item) => item.id === account.id).ns_unlocked = enabled; },
    resendVerification: async (account) => { done.push(['verify', account.email]); },
    signOutEverywhere: async (account) => { done.push(['signout', account.email]); return 3; },
    followUp: async (token, payload) => { done.push(['followUp', token, payload]); },
    appUrl: 'https://example.test',
  });
  return { ...base, actions, done };
}
const form = (custom_id, values) => ({ type: 5, data: { custom_id, components: Object.entries(values).map(([id, value]) => ({ type: 18, component: { type: 4, custom_id: id, value } })) } });
const posted = (calls, channel) => calls.filter((call) => call.method === 'POST' && call.path === `/channels/${channel}/messages`).map((call) => call.body.content);

test('/ticket-actions is staff-only and binds an unlinked ticket to an account', async () => {
  const { tickets, actions, db, calls, done } = setupActions();
  await tickets.contextCommand(openFromMessage(), staffUser, staffIdentity);
  const ticket = db.tickets[0];
  await assert.rejects(actions.panel(owner, ticket.channel_id), /Only staff/);
  await assert.rejects(actions.component({ type: 3, data: { custom_id: `ta:panel:${ticket.id}` } }, owner, ownerIdentity), /Only staff/);
  await assert.rejects(actions.panel(staffUser, '400000000000000009'), /not a ticket/);

  const panel = await actions.panel(staffUser, ticket.channel_id);
  assert.match(panel.content, /only you can see this panel/);
  assert.match(panel.content, /Not bound/);
  const controls = buttons(panel);
  assert.equal(controls.find((control) => control.custom_id === `ta:bind:${ticket.id}`).label, 'Bind to Account');
  assert.ok(controls.filter((control) => /^ta:(assign|migrate|reset|subs):/.test(control.custom_id)).every((control) => control.disabled));
  await assert.rejects(actions.component({ type: 3, data: { custom_id: `ta:reset:${ticket.id}` } }, staffUser, staffIdentity), /Bind the ticket/);

  assert.equal(actions.modal({ type: 3, data: { custom_id: `ta:bind:${ticket.id}` } }).data.custom_id, `ta:bound:${ticket.id}`);
  await assert.rejects(actions.component(form(`ta:bound:${ticket.id}`, { email: 'nobody@example.com' }), staffUser, staffIdentity), /No Open Domains account/);
  const bound = await actions.component(form(`ta:bound:${ticket.id}`, { email: 'Owner@Example.com' }), staffUser, staffIdentity);
  assert.equal(ticket.user_id, owner.id);
  assert.match(bound.content, /Bound to owner@example\.com/);
  assert.equal(buttons(bound).find((control) => control.custom_id === `ta:bind:${ticket.id}`).label, 'Change Account');
  assert.match(posted(calls, ticket.channel_id).at(-1), /linked this ticket to the Open Domains account o\*\*\*@example\.com/);
  assert.deepEqual(done, [['audit', 'discord_ticket_bound']]);
});

test('ticket actions post their results in the ticket for the user to see', async () => {
  const { tickets, actions, db, calls, done } = setupActions();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const ticket = db.tickets[0];
  const run = (custom_id, values) => actions.component(values ? form(custom_id, values) : { type: 3, data: { custom_id } }, staffUser, staffIdentity);

  assert.match((await run(`ta:reset:${ticket.id}`)).content, /Password reset sent to owner@example\.com/);
  assert.match(posted(calls, ticket.channel_id).at(-1), /sent a password reset link .*o\*\*\*@example\.com/);

  await run(`ta:migrated:${ticket.id}`, { github_email: '' });
  assert.deepEqual(done.find((item) => item[0] === 'migrate'), ['migrate', owner.email, owner.id], 'blank uses the account email');
  assert.match(posted(calls, ticket.channel_id).at(-1), /imported 3 DNS records and skipped 1\.\nNow on your account: a\.example\.com, b\.example\.com/);

  await assert.rejects(run(`ta:assigned:${ticket.id}`, { hostname: 'not a host' }), /full subdomain/);
  await run(`ta:assigned:${ticket.id}`, { hostname: 'New.Example.com.' });
  assert.deepEqual(done.find((item) => item[0] === 'assign'), ['assign', 'new.example.com', owner.id]);
  assert.match(posted(calls, ticket.channel_id).at(-1), /added \*\*new\.example\.com\*\* to your Open Domains account \(2 DNS records\)/);

  await run(`ta:subs:${ticket.id}`);
  assert.match(posted(calls, ticket.channel_id).at(-1), /Subdomains on your Open Domains account: pending\.example\.com \(request pending\), site\.example\.com, www\.site\.example\.com\./);
  assert.equal(maskEmail('someone@example.com'), 's***@example.com');
});

test('closed overwrites leave the opener read-only', () => {
  const list = ticketOverwrites({ guildId: GUILD, botUserId: BOT, staffRoleId: '', userId: USER_DISCORD, closed: true });
  assert.equal(list.length, 3);
  const opener = overwriteFor(list, USER_DISCORD);
  assert.equal(opener.allow, String((1n << 10n) | (1n << 16n)), 'view and read history only');
  assert.ok(has(opener.deny, 11), 'no sending');
});

test('transcript text includes the intake answers', () => {
  const text = transcriptText({ number: 7, category_label: 'Other', discord_username: 'owner', created_at: '2026-11-26T10:00:00Z', subdomain: null, answers: [{ question: 'How can we help?', answer: 'Line one\nLine two' }], transcript: { messages: [] } });
  assert.match(text, /Ticket #7 · Other/);
  assert.match(text, /How can we help\?\n {2}Line one\n {2}Line two/);
  assert.match(text, /No messages were recorded/);
});

test('ticket text uses the branded site name', async () => {
  const db = fakeDb();
  const calls = [];
  const tickets = createDiscordTickets({
    db, database: { filter: async () => [], searchRequests: async () => [] },
    settings: async () => ({ enabled: true, open_category_id: OPEN_CATEGORY, closed_category_id: CLOSED_CATEGORY, categories: DEFAULT_TICKET_CATEGORIES }),
    api: { call: async (method, path, body) => { calls.push(body); return { id: '300000000000000001' }; } },
    botUserId: async () => BOT, platformName: async () => 'Acme Hosting',
  });
  const menu = await tickets.component({ type: 3, data: { custom_id: 'tk:cat', values: ['other'] } }, owner, ownerIdentity);
  assert.match(menu.content, /your Acme Hosting account/);
  await tickets.postPanel(staffUser, '400000000000000001');
  assert.match(calls.at(-1).embeds[0].description, /linked Acme Hosting account/);
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  assert.ok(calls.at(-1).embeds[0].fields.some((field) => field.name === 'Acme Hosting account'));
  assert.ok(!JSON.stringify(calls).includes('Rootminster'));
});

test('staff can toggle NS records, view account info, resend verification and sign the user out', async () => {
  const { tickets, actions, db, calls, done } = setupActions();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const ticket = db.tickets[0];
  const run = (action) => actions.component({ type: 3, data: { custom_id: `ta:${action}:${ticket.id}` } }, staffUser, staffIdentity);
  try {
    const panel = await actions.panel(staffUser, ticket.channel_id);
    assert.equal(buttons(panel).find((control) => control.custom_id === `ta:ns:${ticket.id}`).label, 'Enable NS Records');

    const enabled = await run('ns');
    assert.deepEqual(done.find((item) => item[0] === 'ns'), ['ns', owner.id, true]);
    assert.match(enabled.content, /NS records enabled for owner@example\.com/);
    assert.equal(buttons(enabled).find((control) => control.custom_id === `ta:ns:${ticket.id}`).label, 'Disable NS Records');
    assert.match(posted(calls, ticket.channel_id).at(-1), /enabled NS records on your Open Domains account/);
    await run('ns');
    assert.match(posted(calls, ticket.channel_id).at(-1), /turned off NS records/);

    const before = posted(calls, ticket.channel_id).length;
    const info = await run('info');
    assert.match(info.content, /Two-factor on · passkey no · sign-in with github/);
    assert.match(info.content, /2 subdomains · 1 open request/);
    assert.equal(posted(calls, ticket.channel_id).length, before, 'account info stays private to staff');

    await run('verify');
    assert.deepEqual(done.find((item) => item[0] === 'verify'), ['verify', owner.email]);
    assert.match(posted(calls, ticket.channel_id).at(-1), /new verification email to o\*\*\*@example\.com/);

    assert.match((await run('signout')).content, /Ended 3 sessions/);
    assert.match(posted(calls, ticket.channel_id).at(-1), /signed your Open Domains account out of every browser/);
  } finally {
    accounts[0].ns_unlocked = false;
  }
});

test('log in as user needs the opener to approve, then gives staff a single-use 30-minute link', async () => {
  const { tickets, actions, db, calls, done } = setupActions();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const ticket = db.tickets[0];
  const press = (custom_id, actor, identity, token) => actions.component({ type: 3, token, data: { custom_id } }, actor, identity);
  const answer = (custom_id, actor, identity) => actions.loginControl({ type: 3, data: { custom_id } }, actor, identity);

  const asked = await press(`ta:login:${ticket.id}`, staffUser, staffIdentity, 'staff-interaction-token');
  assert.match(asked.content, /Asked <@200000000000000001> to approve/);
  assert.equal(buttons(asked).find((control) => control.custom_id === `ta:login:${ticket.id}`).label, 'Awaiting Approval');
  const request = calls.filter((call) => call.method === 'POST' && call.path === `/channels/${ticket.channel_id}/messages`).at(-1).body;
  assert.match(request.content, /is asking to log in to your Open Domains account/);
  assert.deepEqual(request.allowed_mentions.users, [USER_DISCORD]);
  const grant = db.grants[0];
  assert.deepEqual(buttons(request).map((control) => control.custom_id), [`tl:approve:${grant.id}`, `tl:deny:${grant.id}`]);

  // Nobody but the opener, signed in to the bound account, can approve.
  await assert.rejects(answer(`tl:approve:${grant.id}`, staffUser, staffIdentity), /Only the person who opened this ticket/);
  await assert.rejects(answer(`tl:approve:${grant.id}`, stranger, ownerIdentity), /Only the person who opened this ticket/);

  const approved = await answer(`tl:approve:${grant.id}`, owner, ownerIdentity);
  assert.match(approved.content, /You approved the login/);
  assert.equal(grant.status, 'approved');
  const minutes = (grant.expires_at - Date.now()) / 60_000;
  assert.ok(minutes > 29 && minutes <= 30, 'the session window is 30 minutes from approval');
  assert.ok(calls.some((call) => call.method === 'PATCH' && call.path === `/channels/${ticket.channel_id}/messages/${grant.message_id}` && /approved a login/.test(call.body.content)));
  await assert.rejects(answer(`tl:approve:${grant.id}`, owner, ownerIdentity), /already answered/);

  const followUp = done.find((item) => item[0] === 'followUp');
  assert.equal(followUp[1], 'staff-interaction-token');
  assert.equal(grant.interaction_token, null, 'the staff interaction token is used once');
  const link = buttons(followUp[2]).find((control) => control.style === 5);
  assert.equal(link.label, 'Open Login Session');
  const token = new URL(link.url).searchParams.get('token');
  assert.ok(link.url.startsWith('https://example.test/api/discord/login-session?token='));

  // A refreshed panel rotates the token, so the old link stops working.
  const refreshed = await press(`ta:panel:${ticket.id}`, staffUser, staffIdentity);
  const fresh = new URL(buttons(refreshed).find((control) => control.style === 5).url).searchParams.get('token');
  await assert.rejects(actions.redeemLogin(token, staffUser), /expired, was already used/);
  await assert.rejects(actions.redeemLogin(fresh, { ...staffUser, id: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }), /expired, was already used/);
  await assert.rejects(actions.redeemLogin(fresh, owner), /own staff account/);

  const redeemed = await actions.redeemLogin(fresh, staffUser);
  assert.equal(redeemed.target.id, owner.id);
  assert.match(redeemed.reason, /Discord ticket #1/);
  await assert.rejects(actions.redeemLogin(fresh, staffUser), /expired, was already used/, 'single use');
  await actions.loginStarted({ ...redeemed, sessionId: 'session-1' });
  assert.match(posted(calls, ticket.channel_id).at(-1), /is now logged in to your Open Domains account/);

  // The opener can end it from the ticket, which deletes the session.
  await actions.loginControl({ type: 3, data: { custom_id: `tl:end:${grant.id}` } }, owner, ownerIdentity);
  assert.equal(grant.status, 'ended');
  assert.deepEqual(db.deletedSessions, ['session-1']);
  assert.ok(done.some((item) => item[1] === 'discord_login_ended'));
});

test('log in as user is refused when the opener cannot approve for the bound account', async () => {
  const { tickets, actions, db } = setupActions();
  await tickets.contextCommand(openFromMessage(), staffUser, staffIdentity);
  const ticket = db.tickets[0];
  await actions.component(form(`ta:bound:${ticket.id}`, { email: 'other@example.com' }), staffUser, staffIdentity);
  await assert.rejects(actions.component({ type: 3, data: { custom_id: `ta:login:${ticket.id}` } }, staffUser, staffIdentity), /has not linked their Discord to other@example\.com/);
  assert.equal(db.grants.length, 0);
});

test('a denied login request tells staff and gives no link', async () => {
  const { tickets, actions, db, done } = setupActions();
  await tickets.component(submitEvent('other', 'none'), owner, ownerIdentity);
  const ticket = db.tickets[0];
  await actions.component({ type: 3, token: 't', data: { custom_id: `ta:login:${ticket.id}` } }, staffUser, staffIdentity);
  const grant = db.grants[0];
  assert.match((await actions.loginControl({ type: 3, data: { custom_id: `tl:deny:${grant.id}` } }, owner, ownerIdentity)).content, /declined/);
  assert.equal(grant.status, 'denied');
  assert.match(done.find((item) => item[0] === 'followUp')[2].content, /declined your login request/);
  const panel = await actions.component({ type: 3, data: { custom_id: `ta:panel:${ticket.id}` } }, staffUser, staffIdentity);
  assert.equal(buttons(panel).find((control) => control.custom_id === `ta:login:${ticket.id}`).disabled, false);
  assert.ok(!buttons(panel).some((control) => control.style === 5));
});
