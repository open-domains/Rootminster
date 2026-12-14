import { useEffect, useState } from 'react';
import { rootminster } from '@/api/rootminsterClient';

const EMPTY_CONFIG = Object.freeze({
  features: { donations: false, nsRequiresDonation: true, passwordSignup: true },
  oauth: { google: false, github: false, discord: false },
  glitchtip: { enabled: false },
  branding: { platform_name: 'Open Domains', short_name: 'Open Domains', logo_url: '/open-domains-icon.png', primary_color: '#2563eb', support_url: '/contact', discord_url: 'https://discord.gg/rRjgTNxhx9' },
});

let cachedConfig = null;
let pendingConfig = null;

export async function getPublicConfig() {
  if (cachedConfig) return cachedConfig;
  if (!pendingConfig) {
    pendingConfig = rootminster.config.getPublic()
      .then((value) => {
        cachedConfig = value;
        return value;
      })
      .finally(() => { pendingConfig = null; });
  }
  return pendingConfig;
}

export function usePublicConfig() {
  const [value, setValue] = useState(cachedConfig || EMPTY_CONFIG);
  const [loading, setLoading] = useState(!cachedConfig);

  useEffect(() => {
    let active = true;
    getPublicConfig()
      .then((next) => { if (active) setValue(next); })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  return { config: value, loading };
}
