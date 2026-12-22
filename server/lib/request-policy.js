import { REQUEST_GATE_SETTING_KEYS, resolveRequestGate } from '../../shared/request-gate.js';

// Requests are closed when the manual lock is on or a scheduled closure is running now.
export async function getRequestPolicy(platform, now = Date.now()) {
  const rows = await platform.asServiceRole.entities.PlatformSettings.filter({
    key: { $in: REQUEST_GATE_SETTING_KEYS },
  });
  const settings = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return resolveRequestGate(settings, now);
}

export function isReservedName(name, rules = []) {
  const candidate = String(name || '').trim().toLowerCase();
  return rules.some((rawRule) => {
    const rule = String(rawRule || '').trim().toLowerCase();
    if (!rule) return false;
    if (rule === '*') return true;
    const escaped = rule.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    return new RegExp(`^${escaped}$`, 'i').test(candidate);
  });
}
