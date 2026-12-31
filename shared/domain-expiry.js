// Time left until a main domain's registration expires. Shared by the server (alerts, tests)
// and the browser (Admin Overview and Admin Settings), so both describe it the same way.

const DAY = 24 * 60 * 60 * 1000;

// Under 30 days is urgent, under 90 days is a warning, anything else is fine.
export const EXPIRY_DANGER_DAYS = 30;
export const EXPIRY_WARNING_DAYS = 90;

function startOfUtcDay(time) {
  const date = new Date(time);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

function plural(count, word) {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Whole calendar months between two UTC days, and the days left over after them.
function monthsAndDays(fromDay, toDay) {
  const from = new Date(fromDay);
  const to = new Date(toDay);
  let months = (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth());
  if (to.getUTCDate() < from.getUTCDate()) months -= 1;
  const anchor = Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + months, 1);
  const anchorMonthDays = new Date(Date.UTC(new Date(anchor).getUTCFullYear(), new Date(anchor).getUTCMonth() + 1, 0)).getUTCDate();
  const anchorDay = Date.UTC(new Date(anchor).getUTCFullYear(), new Date(anchor).getUTCMonth(), Math.min(from.getUTCDate(), anchorMonthDays));
  return { months, days: Math.round((toDay - anchorDay) / DAY) };
}

/**
 * Describes how long is left until `expiresAt`.
 * Returns null when there is no valid date, otherwise:
 *   { days, label, tone }  where tone is 'ok', 'warning', 'danger' or 'expired'
 * and label reads like "1 year, 11 months", "3 months, 4 days", "12 days", "Expires today"
 * or "Expired 5 days ago".
 */
export function timeUntilExpiry(expiresAt, now = new Date()) {
  const time = Date.parse(expiresAt);
  if (!Number.isFinite(time)) return null;
  const today = startOfUtcDay(now);
  const expiryDay = startOfUtcDay(time);
  const days = Math.round((expiryDay - today) / DAY);

  if (days < 0) {
    return { days, tone: 'expired', label: `Expired ${plural(-days, 'day')} ago` };
  }
  if (days === 0) return { days, tone: 'danger', label: 'Expires today' };

  const tone = days < EXPIRY_DANGER_DAYS ? 'danger' : days < EXPIRY_WARNING_DAYS ? 'warning' : 'ok';
  if (days < 31) return { days, tone, label: plural(days, 'day') };

  const span = monthsAndDays(today, expiryDay);
  const years = Math.floor(span.months / 12);
  const months = span.months % 12;
  const parts = [];
  if (years) parts.push(plural(years, 'year'));
  if (months) parts.push(plural(months, 'month'));
  // Days only matter while less than a year is left.
  if (!years && span.days) parts.push(plural(span.days, 'day'));
  return { days, tone, label: parts.join(', ') || plural(days, 'day') };
}
