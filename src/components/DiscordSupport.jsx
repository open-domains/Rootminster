import { ExternalLink } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import DiscordIcon from '@/components/DiscordIcon';
import { usePublicConfig } from '@/lib/public-config';
import { cn } from '@/lib/utils';

// The Discord support invite comes from /api/config (DISCORD_INVITE_URL or the
// Branding Manager module). An empty value hides every Discord support link.
export function useDiscordInviteUrl() {
  const { config } = usePublicConfig();
  return config.branding?.discord_url || '';
}

export function DiscordSupportLink({ className, children, showIcon = false, onClick }) {
  const url = useDiscordInviteUrl();
  const { t } = useTranslation();
  if (!url) return null;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" onClick={onClick} className={className}>
      {showIcon && <DiscordIcon className="h-3.5 w-3.5 shrink-0" />}
      {children || t('nav.discord')}
    </a>
  );
}

const tones = {
  // Semantic tokens for the dashboard and auth screens.
  app: {
    box: 'border-[#5865F2]/25 bg-[#5865F2]/[0.06] dark:bg-[#5865F2]/10',
    title: 'text-foreground',
    body: 'text-muted-foreground',
  },
  // Matches the slate cards used by the older public pages (Contact, FAQ).
  slate: {
    box: 'border-indigo-500/30 bg-indigo-500/10',
    title: 'text-white',
    body: 'text-slate-400',
  },
};

// A visible "support happens on Discord" notice with an invite button.
export function DiscordSupportCallout({ className, tone = 'app', title, description, compact = false }) {
  const url = useDiscordInviteUrl();
  const { t } = useTranslation();
  if (!url) return null;
  const styles = tones[tone] || tones.app;
  return (
    <section
      aria-label={t('support.discordTitle')}
      className={cn('flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center', styles.box, className)}
    >
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#5865F2] text-white">
          <DiscordIcon className="h-5 w-5" />
        </span>
        <div className="min-w-0">
          <p className={cn('text-sm font-semibold', styles.title)}>{title || t('support.discordTitle')}</p>
          {!compact && <p className={cn('mt-0.5 text-xs leading-relaxed', styles.body)}>{description || t('support.discordBody')}</p>}
        </div>
      </div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-md bg-[#5865F2] px-4 text-sm font-medium text-white transition-colors hover:bg-[#4752C4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#5865F2] focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        {t('support.joinDiscord')}
        <ExternalLink size={14} aria-hidden="true" />
        <span className="sr-only">{t('support.opensInNewTab')}</span>
      </a>
    </section>
  );
}

// One line of text for tight spaces, such as under the sign-in card.
export function DiscordSupportNote({ className }) {
  const url = useDiscordInviteUrl();
  const { t } = useTranslation();
  if (!url) return null;
  return (
    <p className={cn('flex flex-wrap items-center justify-center gap-x-1.5 text-sm text-muted-foreground', className)}>
      <DiscordIcon className="h-4 w-4 text-[#5865F2]" />
      <span>{t('support.needHelp')}</span>
      <a href={url} target="_blank" rel="noopener noreferrer" className="font-medium text-primary hover:underline">{t('support.joinDiscordShort')}</a>
    </p>
  );
}
