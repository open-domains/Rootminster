// Stores a user's answer to the "migrate your old GitHub domains" popup in
// users.metadata, which serializeUser spreads onto the user object.

export const GITHUB_MIGRATE_SNOOZE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export function githubMigratePromptUpdate(action, now = new Date()) {
  if (action === 'dismiss') return { github_migrate_prompt_dismissed_at: now.toISOString() };
  if (action === 'snooze') {
    return { github_migrate_prompt_snoozed_until: new Date(now.getTime() + GITHUB_MIGRATE_SNOOZE_DAYS * DAY_MS).toISOString() };
  }
  return null;
}
