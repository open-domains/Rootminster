// Decides when to show the "migrate your old GitHub domains" popup. It is
// shown to signed-in users who have not linked GitHub, while GitHub sign-in is
// available, until they link it, choose "Don't Show Again", or while a
// "Remind Me Later" snooze is running.

export const GITHUB_MIGRATE_AFTER_LINK_KEY = 'od_github_migrate_after_link';

function time(value) {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

export function githubProvider(identities) {
  return identities?.providers?.find((item) => item.provider === 'github') || null;
}

export function shouldShowGithubMigratePrompt({ user, identities, now = Date.now() }) {
  if (!user || user.impersonation?.active) return false;
  const github = githubProvider(identities);
  if (!github || github.linked || !github.available) return false;
  if (user.github_migrate_prompt_dismissed_at) return false;
  const snoozedUntil = time(user.github_migrate_prompt_snoozed_until);
  return snoozedUntil === null || snoozedUntil <= now;
}
