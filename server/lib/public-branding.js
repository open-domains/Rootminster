export const DEFAULT_DISCORD_INVITE_URL = 'https://discord.gg/rRjgTNxhx9';

export const DEFAULT_BRANDING = Object.freeze({
  platform_name: 'Open Domains',
  short_name: 'Open Domains',
  logo_url: '/open-domains-icon.png',
  primary_color: '#2563eb',
  support_url: '/contact',
});

const DISCORD_HOSTS = new Set(['discord.gg', 'discord.com', 'www.discord.com', 'discordapp.com', 'www.discordapp.com']);

// Only https links to Discord itself are accepted so the support link cannot be
// pointed at an arbitrary site. An empty value means "no Discord link".
export function sanitizeDiscordInviteUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !DISCORD_HOSTS.has(url.hostname.toLowerCase()) || url.username || url.password) return '';
    if (url.hostname.toLowerCase() !== 'discord.gg' && !/^\/invite\/[^/]+\/?$/.test(url.pathname)) return '';
    if (url.hostname.toLowerCase() === 'discord.gg' && !/^\/[^/]+\/?$/.test(url.pathname)) return '';
    return url.toString();
  } catch {
    return '';
  }
}

export function resolvePublicBranding(branding = {}, { discordInviteUrl = DEFAULT_DISCORD_INVITE_URL } = {}) {
  const fallbackDiscord = sanitizeDiscordInviteUrl(discordInviteUrl);
  const defaults = { ...DEFAULT_BRANDING, discord_url: fallbackDiscord };
  if (!branding?.enabled) return defaults;
  return {
    platform_name: String(branding.platform_name || defaults.platform_name).slice(0, 80),
    short_name: String(branding.short_name || defaults.short_name).slice(0, 40),
    logo_url: /^(https:\/\/|\/)/.test(branding.logo_url) ? branding.logo_url : defaults.logo_url,
    primary_color: /^#[0-9a-f]{6}$/i.test(branding.primary_color) ? branding.primary_color : defaults.primary_color,
    support_url: /^(https:\/\/|\/)/.test(branding.support_url) ? branding.support_url : defaults.support_url,
    discord_url: sanitizeDiscordInviteUrl(branding.discord_invite_url) || fallbackDiscord,
  };
}
