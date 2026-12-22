import { rootminster } from '@/api/rootminsterClient';
import { REQUEST_GATE_SETTING_KEYS, resolveRequestGate } from '../../shared/request-gate';

// Reads the public request gate settings and works out whether requests are closed now.
export async function loadRequestGate(now = Date.now()) {
  const rows = await rootminster.entities.PlatformSettings.filter({ key: { $in: REQUEST_GATE_SETTING_KEYS } });
  const settings = Object.fromEntries((rows || []).map((row) => [row.key, row.value]));
  return resolveRequestGate(settings, now);
}
