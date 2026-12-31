import { format } from 'date-fns';
import { timeUntilExpiry } from '../../shared/domain-expiry';

const TONE_CLASSES = {
  ok: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-400',
  danger: 'border-destructive/30 bg-destructive/10 text-destructive',
  expired: 'border-destructive/40 bg-destructive/15 text-destructive',
};

// "11 months, 3 days left" pill for a main domain's registration expiry.
export function DomainExpiryBadge({ expiresAt, className = '' }) {
  const left = timeUntilExpiry(expiresAt);
  if (!left) return null;
  const text = left.tone === 'expired' || left.days === 0 ? left.label : `${left.label} left`;
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${TONE_CLASSES[left.tone]} ${className}`}
      title={`Expires ${format(new Date(expiresAt), 'MMM d, yyyy')} (${left.days} days)`}
    >
      {text}
    </span>
  );
}

export function formatExpiryDate(expiresAt) {
  const time = Date.parse(expiresAt);
  return Number.isFinite(time) ? format(new Date(time), 'MMM d, yyyy') : null;
}
