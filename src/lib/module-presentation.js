export const MODULE_CATEGORIES = {
  cloudflare: 'DNS', email: 'Email', hostinger_mail: 'Email', google_oauth: 'Authentication', github_oauth: 'Authentication', social_signup_only: 'Authentication',
  r2_backup: 'Storage', glitchtip: 'Monitoring', observer: 'Monitoring', analytics: 'Monitoring', discord: 'Integrations',
  donations: 'Payments', adsense: 'Payments', branding: 'Appearance', mcp: 'Integrations', turnstile: 'Security',
  disposable_email: 'Security', instant_approval: 'Security', inactive_accounts: 'Security', threat_intel: 'Security',
  docker_engine: 'Infrastructure', design: 'Integrations',
};

// requiredWhen names switches (boolean fields) that make the field required.
export function fieldRequired(field, values) {
  if (field.required) return true;
  return Boolean(field.requiredWhen?.some((key) => values[key] === true || values[key] === 'true'));
}

export function moduleCategory(module) {
  return MODULE_CATEGORIES[module.id] || 'Other';
}

// Configuration completeness is not a live provider health check.
export function moduleStatus(module) {
  if (!module.enabled) return { key: 'disabled', label: 'Disabled', missing: [] };
  const values = Object.fromEntries(module.fields.map((field) => [field.key, field.value]));
  const missing = module.fields.filter((field) => fieldRequired(field, values) && (field.type === 'secret'
    ? !field.configured
    : field.value == null || String(field.value).trim() === ''));
  return missing.length
    ? { key: 'attention', label: 'Needs Attention', missing }
    : { key: 'configured', label: 'Configured', missing: [] };
}
