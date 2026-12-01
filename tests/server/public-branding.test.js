import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_DISCORD_INVITE_URL, resolvePublicBranding, sanitizeDiscordInviteUrl } from '../../server/lib/public-branding.js';

test('accepts Discord invite links only', () => {
  assert.equal(sanitizeDiscordInviteUrl('https://discord.gg/abc123'), 'https://discord.gg/abc123');
  assert.equal(sanitizeDiscordInviteUrl(' https://discord.com/invite/abc123 '), 'https://discord.com/invite/abc123');
  assert.equal(sanitizeDiscordInviteUrl('http://discord.gg/abc123'), '');
  assert.equal(sanitizeDiscordInviteUrl('https://evil.example/discord.gg/abc'), '');
  assert.equal(sanitizeDiscordInviteUrl('https://discord.gg.evil.example/abc'), '');
  assert.equal(sanitizeDiscordInviteUrl('https://discord.com/login'), '');
  assert.equal(sanitizeDiscordInviteUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeDiscordInviteUrl(''), '');
});

test('uses the configured invite when branding is disabled', () => {
  assert.equal(resolvePublicBranding({ enabled: false }).discord_url, DEFAULT_DISCORD_INVITE_URL);
  assert.equal(resolvePublicBranding({ enabled: false }, { discordInviteUrl: 'https://discord.gg/env' }).discord_url, 'https://discord.gg/env');
  assert.equal(resolvePublicBranding({ enabled: false }, { discordInviteUrl: '' }).discord_url, '');
});

test('branding can override the invite and falls back on invalid values', () => {
  const base = { enabled: true, platform_name: 'X', short_name: 'X', logo_url: '/x.png', primary_color: '#000000' };
  assert.equal(resolvePublicBranding({ ...base, discord_invite_url: 'https://discord.gg/brand' }, { discordInviteUrl: 'https://discord.gg/env' }).discord_url, 'https://discord.gg/brand');
  assert.equal(resolvePublicBranding({ ...base, discord_invite_url: 'https://example.com' }, { discordInviteUrl: 'https://discord.gg/env' }).discord_url, 'https://discord.gg/env');
  assert.equal(resolvePublicBranding({ ...base, support_url: 'javascript:alert(1)' }).support_url, '/contact');
});
