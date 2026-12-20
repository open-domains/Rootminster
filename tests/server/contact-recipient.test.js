import assert from 'node:assert/strict';
import test from 'node:test';
import { store } from '../../server/core/store.js';
import { contactRecipient } from '../../server/core/mail.js';

let clock = Date.now();

// Module settings rows held in memory. Each call moves the clock past the
// module settings cache so every case reads its own rows.
function withModules(t, modules) {
  clock += 10 * 60_000;
  const now = clock;
  t.mock.method(Date, 'now', () => now);
  const rows = Object.entries(modules).map(([id, value]) => ({ id, key: `module_config:${id}`, value: JSON.stringify(value) }));
  t.mock.method(store, 'filter', async (entity, filter) => (entity === 'PlatformSettings' ? rows.filter((row) => row.key === filter.key) : []));
}

const hostinger = { enabled: true, api_token: 'token', mailbox_resource_id: 'mbx_1' };
const smtp = { enabled: true, host: 'smtp.example.com', from: 'no-reply@example.com', contact_email: 'smtp-contact@example.com' };

test('contact recipient comes from Hostinger Mail while it sends', async (t) => {
  withModules(t, { hostinger_mail: { ...hostinger, contact_email: 'support@example.com' }, email: smtp });
  assert.equal(await contactRecipient(), 'support@example.com');
});

test('a blank Hostinger Mail contact recipient falls back to the Email module', async (t) => {
  withModules(t, { hostinger_mail: { ...hostinger, contact_email: '' }, email: smtp });
  assert.equal(await contactRecipient(), 'smtp-contact@example.com');
});

test('a disabled Hostinger Mail module does not change the contact recipient', async (t) => {
  withModules(t, { hostinger_mail: { ...hostinger, enabled: false, contact_email: 'support@example.com' }, email: smtp });
  assert.equal(await contactRecipient(), 'smtp-contact@example.com');
});
