// SRV records are entered and stored as one line, "priority weight port target", the same
// order public DNS answers use. Cloudflare takes the parts separately in its `data` map.

export const SRV_CONTENT_EXAMPLE = '10 5 25565 mc.example.com';
export const SRV_NAME_EXAMPLE = '_minecraft._tcp';

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/i;
const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;

function uint16(value) {
  if (!/^\d{1,5}$/.test(value)) return null;
  const number = Number(value);
  return number <= 65535 ? number : null;
}

// Returns { priority, weight, port, target } or null when the content is not a valid SRV value.
export function parseSrvContent(raw) {
  const parts = String(raw ?? '').trim().split(/\s+/);
  if (parts.length !== 4) return null;
  const [priority, weight, port] = parts.slice(0, 3).map(uint16);
  if (priority === null || weight === null || port === null) return null;
  const target = parts[3] === '.' ? '.' : parts[3].replace(/\.$/, '').toLowerCase();
  if (target !== '.' && (IPV4.test(target) || target.includes(':') || !HOSTNAME.test(target))) return null;
  return { priority, weight, port, target };
}

export function srvContentError(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return 'Required';
  const parts = value.split(/\s+/);
  if (parts.length !== 4) return `SRV needs priority, weight, port and target, e.g. "${SRV_CONTENT_EXAMPLE}"`;
  if (parts.slice(0, 3).some(part => uint16(part) === null)) return 'SRV priority, weight and port must be whole numbers from 0 to 65535';
  const target = parts[3].replace(/\.$/, '');
  if (IPV4.test(target) || target.includes(':')) return 'SRV target must be a hostname, not an IP address';
  if (!parseSrvContent(value)) return 'Invalid SRV target hostname';
  return null;
}

export function formatSrvContent({ priority, weight, port, target }) {
  return `${Number(priority)} ${Number(weight)} ${Number(port)} ${String(target || '').replace(/\.$/, '') || '.'}`;
}

// SRV owner names start with the service and protocol labels, e.g. _sip._udp.example.com.
export function srvNameError(name) {
  return /^_[a-z0-9][a-z0-9-]*\._[a-z0-9][a-z0-9-]*(\.|$)/i.test(String(name || '').trim())
    ? null
    : `SRV names must start with _service._protocol, e.g. "${SRV_NAME_EXAMPLE}"`;
}

// Cloudflare reports SRV as content "weight port target" plus a separate priority,
// and also as a data map. Store it in the one-line form the rest of the app uses.
export function srvContentFromCloudflare(record) {
  const data = record?.data;
  if (data && data.port !== undefined && data.target !== undefined) {
    return formatSrvContent({ priority: data.priority ?? record.priority ?? 0, weight: data.weight ?? 0, port: data.port, target: data.target });
  }
  const content = String(record?.content ?? '').trim();
  const parts = content.split(/\s+/);
  if (parts.length === 3) return formatSrvContent({ priority: record?.priority ?? 0, weight: parts[0], port: parts[1], target: parts[2] });
  return content;
}
