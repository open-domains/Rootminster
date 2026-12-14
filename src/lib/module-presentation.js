export const MODULE_CATEGORIES = {
  cloudflare: 'DNS', dns_record_limit: 'DNS', email: 'Email', hostinger_mail: 'Email', google_oauth: 'Authentication', github_oauth: 'Authentication', discord_oauth: 'Authentication', social_signup_only: 'Authentication',
  r2_backup: 'Storage', glitchtip: 'Monitoring', observer: 'Monitoring', analytics: 'Monitoring', discord: 'Integrations', discord_tickets: 'Integrations', discord_deploy: 'Infrastructure',
  donations: 'Payments', branding: 'Appearance', mcp: 'Integrations', turnstile: 'Security',
  safety: 'Security', disposable_email: 'Security', instant_approval: 'Security', inactive_accounts: 'Security', threat_intel: 'Security',
  docker_engine: 'Infrastructure', design: 'Integrations',
};

export function moduleCategory(module) {
  return MODULE_CATEGORIES[module.id] || 'Other';
}

// Configuration completeness is not a live provider health check.
export function moduleStatus(module) {
  if (!module.enabled) return { key: 'disabled', label: 'Disabled', missing: [] };
  const missing = module.fields.filter((field) => field.required && (field.type === 'secret'
    ? !field.configured
    : field.value == null || String(field.value).trim() === ''));
  return missing.length
    ? { key: 'attention', label: 'Needs Attention', missing }
    : { key: 'configured', label: 'Configured', missing: [] };
}
