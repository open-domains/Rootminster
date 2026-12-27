// /ticket-actions: a staff-only control panel for the ticket in the current
// channel. The panel is private to the staff member who ran it; the result of
// every action is posted in the ticket so the user can see what was done.
// Account Info is the exception: it is a lookup for staff, not an action.
//
// "Log in as User" asks the ticket opener to approve in the ticket. Once they
// do, the staff member who asked gets a link that starts a view-as session on
// the website, ending 30 minutes after approval at the latest.
import crypto from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB_LOGIN = /^@?[a-z\d](?:[a-z\d-]{0,38})$/i;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const ACCOUNT_ACTIONS = new Set(['assigned', 'migrated', 'reset', 'subs', 'ns', 'info', 'verify', 'signout', 'login']);
export const LOGIN_APPROVAL_MINUTES = 10;
export const LOGIN_SESSION_MINUTES = 30;
const LOGIN_REASON_MAX = 500;

const staff = (actor) => ['staff', 'admin'].includes(actor?.role);
const fail = (message) => { throw Object.assign(new Error(message), { userMessage: true }); };
const clip = (value, max = 1000) => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text || '—';
};
const safe = (value, max) => clip(String(value ?? '').replace(/([\\`*_~|>])/g, '\\$1'), max);
const button = (label, custom_id, style = 2, disabled = false) => ({ type: 2, style, label, custom_id, disabled });
const linkButton = (label, url) => ({ type: 2, style: 5, label, url });
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');
const when = (date) => `<t:${Math.floor(new Date(date).getTime() / 1000)}:t>`;
const day = (date) => (date ? new Date(date).toISOString().slice(0, 10) : 'never');
const row = (...components) => ({ type: 1, components });
const message = (content, components = []) => ({ content: clip(content, 1950), components, embeds: [], allowed_mentions: { parse: [] } });
const field = (custom_id, label, { required = true, placeholder } = {}) => ({ type: 18, label, component: { type: 4, custom_id, style: 1, required, max_length: 254, ...(placeholder ? { placeholder } : {}) } });
const formValue = (components, id) => {
  for (const component of components || []) {
    if (component.custom_id === id && typeof component.value === 'string') return component.value.trim();
    const nested = formValue(component.components || (component.component ? [component.component] : []), id);
    if (nested !== undefined) return nested;
  }
  return undefined;
};

// u***@example.com: enough for the user to recognise their address without
// putting it in full in the channel.
export function maskEmail(email) {
  const [name, domain] = String(email || '').split('@');
  return domain ? `${name.slice(0, 1)}***@${domain}` : '***';
}

export function createTicketActions({
  db, api, tickets, platformName, migrateDomains, sendPasswordReset, assignSubdomain,
  setNsUnlocked, resendVerification, signOutEverywhere, followUp = async () => {},
  appUrl = '', audit = async () => {},
}) {
  async function load(id) {
    if (!UUID.test(String(id || ''))) fail('This ticket control is invalid.');
    const result = await db.query('SELECT * FROM discord_tickets WHERE id = $1', [id]);
    if (!result.rowCount) fail('This ticket no longer exists.');
    return result.rows[0];
  }

  async function accountFor(ticket) {
    if (!ticket.user_id) return null;
    const result = await db.query('SELECT id, email, role, status, created_at, ns_unlocked, email_verified_at FROM users WHERE id = $1', [ticket.user_id]);
    return result.rows[0] || null;
  }

  // The newest login grant that still matters: waiting for an answer, or
  // approved and not yet past its 30 minutes.
  async function liveGrant(ticketId) {
    const result = await db.query(
      `SELECT * FROM discord_login_grants WHERE ticket_id = $1 AND status IN ('pending', 'approved') AND expires_at > now()
       ORDER BY created_at DESC LIMIT 1`, [ticketId]);
    return result.rows[0] || null;
  }

  // A fresh single-use link each time the panel is drawn, so an older panel's
  // link stops working. Only the staff member who asked gets one.
  async function sessionLink(grant) {
    const token = crypto.randomBytes(32).toString('base64url');
    const updated = await db.query('UPDATE discord_login_grants SET token_hash = $2 WHERE id = $1 AND used_at IS NULL RETURNING id', [grant.id, sha256(token)]);
    return updated.rowCount ? `${appUrl}/api/discord/login-session?token=${encodeURIComponent(token)}` : null;
  }

  async function loginControls(ticket, account, actor) {
    const id = ticket.id;
    if (!account || account.role !== 'user' || account.status !== 'active') return { buttons: [button('Log in as User', `ta:login:${id}`, 2, true)], line: '' };
    const grant = await liveGrant(id);
    if (!grant) return { buttons: [button('Log in as User', `ta:login:${id}`)], line: '' };
    if (grant.status === 'pending') return { buttons: [button('Awaiting Approval', `ta:login:${id}`, 2, true)], line: `Login request waiting for the user to approve (until ${when(grant.expires_at)}).` };
    const end = button('End Login Session', `tl:end:${grant.id}`, 4);
    if (grant.staff_user_id === actor?.id && !grant.used_at) {
      const url = await sessionLink(grant);
      if (url) return { buttons: [linkButton('Open Login Session', url), end], line: `The user approved your login. The link works once and the session ends ${when(grant.expires_at)}. Sign in to the website as yourself first.` };
    }
    return { buttons: [end], line: `${grant.used_at ? 'A staff member is logged in as this user' : 'A login is approved for another staff member'} until ${when(grant.expires_at)}.` };
  }

  async function panelFor(ticket, notice = '', actor = null) {
    const account = await accountFor(ticket);
    const site = await platformName();
    const id = ticket.id;
    const login = await loginControls(ticket, account, actor);
    const lines = [
      notice,
      `**Ticket #${ticket.number} actions** · only you can see this panel. Results are posted in the ticket.`,
      `Opened by <@${ticket.discord_user_id}> · ${ticket.status}`,
      account ? `${site} account: ${safe(account.email, 200)} (${account.role}, ${account.status}) · NS records ${account.ns_unlocked ? 'enabled' : 'not enabled'}` : `Not bound to a ${site} account yet.`,
      login.line,
    ].filter(Boolean);
    const none = !account;
    return message(lines.join('\n'), [
      row(button(account ? 'Change Account' : 'Bind to Account', `ta:bind:${id}`, account ? 2 : 1), button('Assign Subdomain', `ta:assign:${id}`, 2, none), button('Migrate GitHub Domains', `ta:migrate:${id}`, 2, none)),
      row(button('Account Info', `ta:info:${id}`, 2, none), button('Show Subdomains', `ta:subs:${id}`, 2, none), button(account?.ns_unlocked ? 'Disable NS Records' : 'Enable NS Records', `ta:ns:${id}`, account?.ns_unlocked ? 2 : 3, none)),
      row(button('Send Password Reset', `ta:reset:${id}`, 2, none), button('Resend Verification', `ta:verify:${id}`, 2, none || Boolean(account.email_verified_at)), button('Sign Out Everywhere', `ta:signout:${id}`, 4, none)),
      row(...login.buttons, button('Refresh', `ta:panel:${id}`)),
    ]);
  }

  async function panel(actor, channelId) {
    if (!staff(actor)) fail('Only staff can use ticket actions.');
    return panelFor(await tickets.inChannel(channelId), '', actor);
  }

  // Forms must be the immediate interaction response, so they open before the
  // staff check; submitting one checks the account's role.
  function modal(interaction) {
    const [prefix, action, id] = String(interaction.data?.custom_id || '').split(':');
    if (prefix !== 'ta' || interaction.type !== 3 || !UUID.test(id || '')) return null;
    if (action === 'bind') return { type: 9, data: { custom_id: `ta:bound:${id}`, title: 'Bind to Account', components: [field('email', 'Account email')] } };
    if (action === 'assign') return { type: 9, data: { custom_id: `ta:assigned:${id}`, title: 'Assign Subdomain', components: [field('hostname', 'Subdomain', { placeholder: 'name.example.com' })] } };
    if (action === 'migrate') return { type: 9, data: { custom_id: `ta:migrated:${id}`, title: 'Migrate GitHub Domains', components: [field('github_email', 'Old registry email or GitHub username', { required: false, placeholder: 'Blank: linked GitHub account and account email' })] } };
    return null;
  }

  async function post(ticket, content) {
    if (!ticket.channel_id || ticket.channel_deleted_at) return false;
    await api.call('POST', `/channels/${ticket.channel_id}/messages`, { ...message(content), allowed_mentions: { parse: [], users: [ticket.discord_user_id] } });
    return true;
  }

  async function bind(ticket, actor, identity, email) {
    if (!EMAIL.test(email || '')) fail('Enter the email address of the account.');
    const found = await db.query('SELECT id, email, role, status FROM users WHERE email = $1', [email.toLowerCase()]);
    const account = found.rows[0];
    if (!account) fail(`No ${await platformName()} account uses ${email}.`);
    if (await liveGrant(ticket.id)) fail('End or wait out the login request on this ticket before changing its account.');
    await db.query('UPDATE discord_tickets SET user_id = $2, updated_at = now() WHERE id = $1', [ticket.id, account.id]);
    await audit({ action: 'discord_ticket_bound', entity_type: 'DiscordTicket', entity_id: ticket.id, description: `Bound Discord ticket #${ticket.number} to ${account.email}` }, actor);
    const posted = await post(ticket, `<@${identity.id}> linked this ticket to the ${await platformName()} account ${maskEmail(account.email)}.`);
    return { ticket: { ...ticket, user_id: account.id }, notice: `Bound to ${account.email}.${posted ? '' : ' The ticket channel is gone, so nothing was posted.'}` };
  }

  async function accountAction(action, ticket, account, actor, identity, interaction) {
    const site = await platformName();
    if (action === 'assigned') {
      const hostname = String(formValue(interaction.data?.components, 'hostname') || '').toLowerCase().replace(/\.$/, '');
      if (!HOSTNAME.test(hostname)) fail('Enter a full subdomain, such as name.example.com.');
      const result = await assignSubdomain({ hostname, owner: account, actor });
      await post(ticket, `<@${identity.id}> added **${safe(result.name, 200)}** to your ${site} account (${result.records} DNS record${result.records === 1 ? '' : 's'}).`);
      return `Assigned ${result.name} (${result.records} record${result.records === 1 ? '' : 's'}) to ${account.email}.${result.moved ? ` ${result.moved} record${result.moved === 1 ? ' was' : 's were'} moved from another account.` : ''}`;
    }
    if (action === 'migrated') {
      const githubEmail = formValue(interaction.data?.components, 'github_email') || account.email;
      if (!EMAIL.test(githubEmail) && !GITHUB_LOGIN.test(githubEmail)) fail('Enter the email or GitHub username used on the old registry.');
      const result = await migrateDomains({ githubEmail, owner: account, actor });
      const imported = [...new Set((result.details || []).filter((item) => item.status === 'imported').map((item) => item.full_name))];
      const summary = result.found
        ? `imported ${result.imported} DNS record${result.imported === 1 ? '' : 's'} and skipped ${result.skipped}.${imported.length ? `\nNow on your account: ${imported.slice(0, 20).map((name) => safe(name, 100)).join(', ')}${imported.length > 20 ? ` and ${imported.length - 20} more` : ''}.` : ''}${result.legacy_granted ? '\nNS records are now unlocked on your account.' : ''}`
        : 'found no domains registered with that GitHub email.';
      await post(ticket, `<@${identity.id}> ran the GitHub domain migration for ${githubEmail.includes('@') ? maskEmail(githubEmail) : githubEmail}: ${summary}`);
      return `Migration for ${githubEmail}: found ${result.found || 0}, imported ${result.imported || 0}, skipped ${result.skipped || 0}.`;
    }
    if (action === 'reset') {
      if (account.status !== 'active') fail(`The account is ${account.status}, so a password reset would not help.`);
      await sendPasswordReset(account);
      await audit({ action: 'password_reset_sent', entity_type: 'User', entity_id: account.id, description: `Password reset sent to ${account.email} from Discord ticket #${ticket.number}` }, actor);
      await post(ticket, `<@${identity.id}> sent a password reset link to the email address on your ${site} account (${maskEmail(account.email)}). It expires in 1 hour.`);
      return `Password reset sent to ${account.email}.`;
    }
    if (action === 'ns') {
      const enabled = !account.ns_unlocked;
      await setNsUnlocked({ account, enabled, actor });
      await audit({ action: enabled ? 'ns_records_enabled' : 'ns_records_disabled', entity_type: 'User', entity_id: account.id, description: `${enabled ? 'Enabled' : 'Disabled'} NS records for ${account.email} from Discord ticket #${ticket.number}` }, actor);
      await post(ticket, enabled
        ? `<@${identity.id}> enabled NS records on your ${site} account. You can now add NS records to your subdomains.`
        : `<@${identity.id}> turned off NS records on your ${site} account. NS records already in place are not removed.`);
      return `NS records ${enabled ? 'enabled' : 'disabled'} for ${account.email}.`;
    }
    if (action === 'info') return accountInfo(account);
    if (action === 'verify') {
      if (account.email_verified_at) fail('That email address is already verified.');
      if (account.status === 'disabled') fail('The account is disabled.');
      await resendVerification(account);
      await audit({ action: 'verification_email_sent', entity_type: 'User', entity_id: account.id, description: `Verification email resent to ${account.email} from Discord ticket #${ticket.number}` }, actor);
      await post(ticket, `<@${identity.id}> sent a new verification email to ${maskEmail(account.email)}. The link in it expires in 24 hours.`);
      return `Verification email sent to ${account.email}.`;
    }
    if (action === 'signout') {
      const count = await signOutEverywhere(account);
      await audit({ action: 'sessions_revoked', entity_type: 'User', entity_id: account.id, description: `Signed ${account.email} out of ${count} session${count === 1 ? '' : 's'} from Discord ticket #${ticket.number}` }, actor);
      await post(ticket, `<@${identity.id}> signed your ${site} account out of every browser. Sign in again to carry on.`);
      return `Ended ${count} session${count === 1 ? '' : 's'} for ${account.email}.`;
    }
    if (action === 'login') return requestLogin(ticket, account, actor, identity, interaction);
    const names = await tickets.ownedSubdomains(account);
    await post(ticket, `Subdomains on your ${site} account: ${names.length ? names.slice(0, 30).map((item) => `${safe(item.name, 100)}${item.kind === 'request' ? ` (request ${item.status.replace('_', ' ')})` : ''}`).join(', ') : 'none yet'}.`);
    return `Posted ${names.length} subdomain${names.length === 1 ? '' : 's'} in the ticket.`;
  }

  // A private summary for staff. Nothing is posted in the ticket.
  async function accountInfo(account) {
    const result = await db.query(
      `SELECT u.created_at, u.last_active_at, u.email_verified_at, u.totp_enabled, u.ns_unlocked, u.legacy_donor,
              (SELECT discord_username FROM discord_accounts WHERE user_id = u.id LIMIT 1) AS discord_username,
              (SELECT string_agg(provider, ', ' ORDER BY provider) FROM user_identities WHERE user_id = u.id) AS providers,
              EXISTS(SELECT 1 FROM webauthn_credentials WHERE user_id = u.id) AS passkey
       FROM users u WHERE u.id = $1`, [account.id]);
    const info = result.rows[0] || {};
    const names = await tickets.ownedSubdomains(account);
    const live = names.filter((item) => item.kind !== 'request').length;
    return [
      `**${safe(account.email, 200)}** · ${account.role}, ${account.status}`,
      `Joined ${day(info.created_at)} · last active ${day(info.last_active_at)} · email ${info.email_verified_at ? 'verified' : 'not verified'}`,
      `Two-factor ${info.totp_enabled ? 'on' : 'off'} · passkey ${info.passkey ? 'yes' : 'no'} · sign-in with ${safe(info.providers || 'password only', 100)}`,
      `Discord ${info.discord_username ? safe(info.discord_username, 100) : 'not linked'} · NS records ${info.ns_unlocked ? 'enabled' : 'not enabled'}${info.legacy_donor ? ' · legacy donor' : ''}`,
      `${live} subdomain${live === 1 ? '' : 's'} · ${names.length - live} open request${names.length - live === 1 ? '' : 's'}`,
    ].join('\n');
  }

  async function requestLogin(ticket, account, actor, identity, interaction) {
    const site = await platformName();
    if (account.role !== 'user') fail('Staff and admin accounts cannot be logged into from a ticket.');
    if (account.status !== 'active') fail(`The account is ${account.status}, so it cannot be logged into.`);
    if (ticket.status !== 'open') fail('Reopen the ticket first, so the user can answer.');
    if (!ticket.channel_id || ticket.channel_deleted_at) fail('The ticket channel is gone, so the user cannot be asked.');
    // Only the account's own Discord user may approve, so a ticket bound to
    // someone else's account cannot hand out a login to it.
    const linked = await db.query('SELECT user_id FROM discord_accounts WHERE discord_user_id = $1', [ticket.discord_user_id]);
    if (linked.rows[0]?.user_id !== account.id) fail(`The person who opened this ticket has not linked their Discord to ${account.email}, so they cannot approve a login to it.`);
    const existing = await liveGrant(ticket.id);
    if (existing?.status === 'approved') fail('A login is already approved for this ticket. End it first.');
    await db.query("UPDATE discord_login_grants SET status = 'cancelled', interaction_token = NULL WHERE ticket_id = $1 AND status = 'pending'", [ticket.id]);
    const created = await db.query(
      `INSERT INTO discord_login_grants(ticket_id, target_user_id, staff_user_id, staff_discord_id, interaction_token, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + make_interval(mins => $6)) RETURNING *`,
      [ticket.id, account.id, actor.id, identity.id, interaction.token || null, LOGIN_APPROVAL_MINUTES]);
    const grant = created.rows[0];
    const sent = await api.call('POST', `/channels/${ticket.channel_id}/messages`, {
      ...message([
        `<@${ticket.discord_user_id}>, <@${identity.id}> from the staff team is asking to log in to your ${site} account to help with this ticket.`,
        `If you approve, they can see and change what you can on the website for up to ${LOGIN_SESSION_MINUTES} minutes. Security settings such as two-factor, passkeys and linked accounts stay locked, and everything they do is logged.`,
        `Only approve if you want this help. Only you can answer, and this request expires ${when(grant.expires_at)}.`,
      ].join('\n\n'), [row(button('Approve Login', `tl:approve:${grant.id}`, 3), button('Deny', `tl:deny:${grant.id}`, 4))]),
      allowed_mentions: { parse: [], users: [ticket.discord_user_id] },
    });
    if (sent?.id) await db.query('UPDATE discord_login_grants SET message_id = $2 WHERE id = $1', [grant.id, sent.id]);
    await audit({ action: 'discord_login_requested', entity_type: 'User', entity_id: account.id, description: `Asked to log in as ${account.email} from Discord ticket #${ticket.number}` }, actor);
    return `Asked <@${ticket.discord_user_id}> to approve in the ticket. Once they do, a login button is sent to you here, or press Refresh.`;
  }

  async function loadGrant(id) {
    if (!UUID.test(String(id || ''))) fail('This login control is invalid.');
    const result = await db.query(
      `SELECT g.*, t.number, t.discord_user_id AS opener_discord_id, t.channel_id, t.channel_deleted_at
       FROM discord_login_grants g JOIN discord_tickets t ON t.id = g.ticket_id WHERE g.id = $1`, [id]);
    if (!result.rowCount) fail('This login request no longer exists.');
    return result.rows[0];
  }

  async function editRequest(grant, content, components = []) {
    if (!grant.message_id || !grant.channel_id || grant.channel_deleted_at) return;
    await api.call('PATCH', `/channels/${grant.channel_id}/messages/${grant.message_id}`, { ...message(content, components) }).catch(() => {});
  }

  // Answer the staff member's own panel, privately, while Discord still
  // accepts it (15 minutes). Refresh on the panel is the fallback.
  async function tellStaff(grant, payload) {
    if (!grant.interaction_token) return;
    await db.query('UPDATE discord_login_grants SET interaction_token = NULL WHERE id = $1', [grant.id]);
    await followUp(grant.interaction_token, payload).catch(() => {});
  }

  // Approve, Deny and End Login Session buttons. Approve and Deny belong to
  // the ticket opener alone; End is open to the opener and to staff.
  async function loginControl(interaction, actor, identity) {
    const [, action, id] = String(interaction.data?.custom_id || '').split(':');
    const grant = await loadGrant(id);
    const opener = identity.id === grant.opener_discord_id && actor.id === grant.target_user_id;
    const end = button('End Login Session', `tl:end:${grant.id}`, 4);
    if (action === 'approve' || action === 'deny') {
      if (!opener) fail('Only the person who opened this ticket can answer this request.');
      const approve = action === 'approve';
      const result = await db.query(
        `UPDATE discord_login_grants SET status = $2, decided_at = now(),
           expires_at = CASE WHEN $2 = 'approved' THEN now() + make_interval(mins => $3) ELSE expires_at END
         WHERE id = $1 AND status = 'pending' AND expires_at > now() RETURNING *`,
        [grant.id, approve ? 'approved' : 'denied', LOGIN_SESSION_MINUTES]);
      if (!result.rowCount) fail('This login request has expired or was already answered.');
      const decided = { ...grant, ...result.rows[0] };
      await audit({ action: approve ? 'discord_login_approved' : 'discord_login_denied', entity_type: 'User', entity_id: grant.target_user_id, description: `${approve ? 'Approved' : 'Denied'} a staff login from Discord ticket #${grant.number}` }, actor);
      if (approve) {
        await editRequest(decided, `<@${grant.opener_discord_id}> approved a login by <@${grant.staff_discord_id}>. It ends ${when(decided.expires_at)} at the latest. Either of you can end it sooner with the button below.`, [row(end)]);
        const url = await sessionLink(decided);
        await tellStaff(decided, message(`<@${grant.opener_discord_id}> approved your login for ticket #${grant.number}. The link works once and the session ends ${when(decided.expires_at)}. Sign in to the website as yourself first.`, [row(...(url ? [linkButton('Open Login Session', url)] : []), end)]));
        return message(`You approved the login. It ends ${when(decided.expires_at)} at the latest, and you can end it sooner with End Login Session in the ticket.`);
      }
      await editRequest(decided, `<@${grant.opener_discord_id}> declined the login request from <@${grant.staff_discord_id}>.`);
      await tellStaff(decided, message(`<@${grant.opener_discord_id}> declined your login request for ticket #${grant.number}.`));
      return message('You declined the login request.');
    }
    if (action !== 'end') fail('This login control has expired.');
    if (!opener && !staff(actor)) fail('Only the ticket opener or staff can end this login.');
    const result = await db.query(
      "UPDATE discord_login_grants SET status = 'ended', token_hash = NULL, interaction_token = NULL WHERE id = $1 AND status IN ('pending', 'approved') RETURNING *", [grant.id]);
    if (!result.rowCount) fail('This login has already ended.');
    if (result.rows[0].session_id) await db.query('DELETE FROM sessions WHERE id = $1', [result.rows[0].session_id]);
    await audit({ action: 'discord_login_ended', entity_type: 'User', entity_id: grant.target_user_id, description: `Ended a staff login from Discord ticket #${grant.number}` }, actor);
    await editRequest(grant, `The login by <@${grant.staff_discord_id}> was ended by <@${identity.id}>.`);
    return message('The login session has ended.');
  }

  // The website side of "Open Login Session": a signed-in staff member trades
  // the single-use token for the grant. The caller starts the session.
  async function redeemLogin(token, actor) {
    if (!staff(actor) || actor.impersonation?.active) fail('Sign in to the website with your own staff account first.');
    const result = await db.query(
      `UPDATE discord_login_grants SET used_at = now(), token_hash = NULL
       WHERE token_hash = $1 AND staff_user_id = $2 AND status = 'approved' AND used_at IS NULL AND expires_at > now() RETURNING *`,
      [sha256(token || ''), actor.id]);
    if (!result.rowCount) fail('This login link has expired, was already used, or was made for another staff member. Run /ticket-actions again for a new one.');
    const grant = result.rows[0];
    const target = (await db.query('SELECT id, email, role, status FROM users WHERE id = $1', [grant.target_user_id])).rows[0];
    if (!target || target.role !== 'user' || target.status !== 'active') fail('That account can no longer be logged into.');
    const ticket = await load(grant.ticket_id);
    return { grant, target, ticket, reason: clip(`Discord ticket #${ticket.number}: login approved by the user in the ticket`, LOGIN_REASON_MAX) };
  }

  async function loginStarted({ grant, ticket, sessionId }) {
    await db.query('UPDATE discord_login_grants SET session_id = $2 WHERE id = $1', [grant.id, sessionId]);
    await post(ticket, `<@${grant.staff_discord_id}> is now logged in to your ${await platformName()} account. The session ends ${when(grant.expires_at)} at the latest.`).catch(() => {});
  }

  async function component(interaction, actor, identity) {
    if (!staff(actor)) fail('Only staff can use ticket actions.');
    const [, action, id] = String(interaction.data?.custom_id || '').split(':');
    const ticket = await load(id);
    if (action === 'panel') return panelFor(ticket, '', actor);
    if (action === 'bound' && interaction.type === 5) {
      const result = await bind(ticket, actor, identity, formValue(interaction.data?.components, 'email'));
      return panelFor(result.ticket, result.notice, actor);
    }
    if (!ACCOUNT_ACTIONS.has(action)) fail('This ticket control has expired. Run /ticket-actions again.');
    const account = await accountFor(ticket);
    if (!account) fail('Bind the ticket to an account first.');
    return panelFor(ticket, await accountAction(action, ticket, account, actor, identity, interaction), actor);
  }

  return { panel, modal, component, loginControl, redeemLogin, loginStarted };
}
