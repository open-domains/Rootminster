// Shared by the server (request checks) and the browser (Add Domain popup), so both agree on
// whether new requests are closed right now and why.

export const DEFAULT_REQUESTS_LOCKED_MESSAGE = 'New subdomain requests are temporarily closed.';
export const REQUEST_GATE_SETTING_KEYS = ['requests_locked', 'requests_locked_message', 'requests_lock_schedule'];
export const CLOSURE_KINDS = ['maintenance', 'event', 'other'];
const MAX_TEXT = 500;

function validTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

// Turns the stored JSON (or an array) into a clean list of closures, sorted by start time.
// Anything malformed is dropped rather than allowed to lock or unlock requests by accident.
export function parseClosureSchedule(raw) {
  let list = raw;
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw || '[]'); } catch { list = []; }
  }
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (!item || typeof item !== 'object') return null;
      const start = validTime(item.starts_at);
      const end = validTime(item.ends_at);
      if (start == null || end == null || end <= start) return null;
      return {
        id: String(item.id || `${start}-${end}`).slice(0, 64),
        title: String(item.title || '').trim().slice(0, 120),
        kind: CLOSURE_KINDS.includes(item.kind) ? item.kind : 'other',
        reason: String(item.reason || '').trim().slice(0, MAX_TEXT),
        starts_at: new Date(start).toISOString(),
        ends_at: new Date(end).toISOString(),
      };
    })
    .filter(Boolean)
    .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
}

export function closureStatus(closure, now = Date.now()) {
  const time = now instanceof Date ? now.getTime() : now;
  if (time >= Date.parse(closure.ends_at)) return 'ended';
  if (time >= Date.parse(closure.starts_at)) return 'active';
  return 'upcoming';
}

// settings: map of PlatformSettings key -> string value.
export function resolveRequestGate(settings = {}, now = Date.now()) {
  const manualMessage = String(settings.requests_locked_message || '').trim() || DEFAULT_REQUESTS_LOCKED_MESSAGE;
  const schedule = parseClosureSchedule(settings.requests_lock_schedule);
  const active = schedule.filter((closure) => closureStatus(closure, now) === 'active');
  const upcoming = schedule.filter((closure) => closureStatus(closure, now) === 'upcoming');
  const manual = settings.requests_locked === 'true';

  if (manual) {
    return { locked: true, source: 'manual', message: manualMessage, closure: null, reopens_at: null, upcoming };
  }
  if (active.length) {
    // When closures overlap, report the one that ends last so the reopening time is honest.
    const closure = active.reduce((latest, item) => (Date.parse(item.ends_at) > Date.parse(latest.ends_at) ? item : latest));
    return {
      locked: true,
      source: 'schedule',
      message: closure.reason || manualMessage,
      closure,
      reopens_at: closure.ends_at,
      upcoming,
    };
  }
  return { locked: false, source: null, message: manualMessage, closure: null, reopens_at: null, upcoming };
}
