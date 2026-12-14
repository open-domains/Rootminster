// /ticket-actions: a staff-only control panel for the ticket in the current
// channel. The panel is private to the staff member who ran it; the result of
// every action is posted in the ticket so the user can see what was done.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GITHUB_LOGIN = /^@?[a-z\d](?:[a-z\d-]{0,38})$/i;
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;
const ACCOUNT_ACTIONS = new Set(['assigned', 'migrated', 'reset', 'subs']);

const staff = (actor) => ['staff', 'admin'].includes(actor?.role);
const fail = (message) => { throw Object.assign(new Error(message), { userMessage: true }); };
const clip = (value, max = 1000) => {
  const text = String(value ?? '').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text || '—';
};
const safe = (value, max) => clip(String(value ?? '').replace(/([\\`*_~|>])/g, '\\$1'), max);
const button = (label, custom_id, style = 2, disabled = false) => ({ type: 2, style, label, custom_id, disabled });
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

export function createTicketActions({ db, api, tickets, platformName, migrateDomains, sendPasswordReset, assignSubdomain, audit = async () => {} }) {
  async function load(id) {
    if (!UUID.test(String(id || ''))) fail('This ticket control is invalid.');
    const result = await db.query('SELECT * FROM discord_tickets WHERE id = $1', [id]);
    if (!result.rowCount) fail('This ticket no longer exists.');
    return result.rows[0];
  }

  async function accountFor(ticket) {
    if (!ticket.user_id) return null;
    const result = await db.query('SELECT id, email, role, status, created_at FROM users WHERE id = $1', [ticket.user_id]);
    return result.rows[0] || null;
  }

  async function panelFor(ticket, notice = '') {
    const account = await accountFor(ticket);
    const site = await platformName();
    const id = ticket.id;
    const lines = [
      notice,
      `**Ticket #${ticket.number} actions** · only you can see this panel. Results are posted in the ticket.`,
      `Opened by <@${ticket.discord_user_id}> · ${ticket.status}`,
      account ? `${site} account: ${safe(account.email, 200)} (${account.role}, ${account.status})` : `Not bound to a ${site} account yet.`,
    ].filter(Boolean);
    return message(lines.join('\n'), [
      row(button(account ? 'Change Account' : 'Bind to Account', `ta:bind:${id}`, account ? 2 : 1), button('Assign Subdomain', `ta:assign:${id}`, 2, !account), button('Migrate GitHub Domains', `ta:migrate:${id}`, 2, !account)),
      row(button('Send Password Reset', `ta:reset:${id}`, 2, !account), button('Show Subdomains', `ta:subs:${id}`, 2, !account), button('Refresh', `ta:panel:${id}`)),
    ]);
  }

  async function panel(actor, channelId) {
    if (!staff(actor)) fail('Only staff can use ticket actions.');
    return panelFor(await tickets.inChannel(channelId));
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
    const names = await tickets.ownedSubdomains(account);
    await post(ticket, `Subdomains on your ${site} account: ${names.length ? names.slice(0, 30).map((item) => `${safe(item.name, 100)}${item.kind === 'request' ? ` (request ${item.status.replace('_', ' ')})` : ''}`).join(', ') : 'none yet'}.`);
    return `Posted ${names.length} subdomain${names.length === 1 ? '' : 's'} in the ticket.`;
  }

  async function component(interaction, actor, identity) {
    if (!staff(actor)) fail('Only staff can use ticket actions.');
    const [, action, id] = String(interaction.data?.custom_id || '').split(':');
    const ticket = await load(id);
    if (action === 'panel') return panelFor(ticket);
    if (action === 'bound' && interaction.type === 5) {
      const result = await bind(ticket, actor, identity, formValue(interaction.data?.components, 'email'));
      return panelFor(result.ticket, result.notice);
    }
    if (!ACCOUNT_ACTIONS.has(action)) fail('This ticket control has expired. Run /ticket-actions again.');
    const account = await accountFor(ticket);
    if (!account) fail('Bind the ticket to an account first.');
    return panelFor(ticket, await accountAction(action, ticket, account, actor, identity, interaction));
  }

  return { panel, modal, component };
}
