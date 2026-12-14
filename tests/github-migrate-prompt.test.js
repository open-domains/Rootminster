import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldShowGithubMigratePrompt } from '../src/lib/github-migrate-prompt.js';
import { githubMigratePromptUpdate, GITHUB_MIGRATE_SNOOZE_DAYS } from '../server/lib/github-migrate-prompt.js';

const now = Date.parse('2026-12-14T12:00:00Z');
const identities = (github) => ({ providers: [{ provider: 'google', available: true, linked: null }, ...(github ? [{ provider: 'github', ...github }] : [])] });
const notLinked = identities({ available: true, linked: null });

test('shows the prompt to a user without GitHub linked', () => {
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1' }, identities: notLinked, now }), true);
});

test('hides the prompt once GitHub is linked', () => {
  const linked = identities({ available: true, linked: { username: 'octo' } });
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1' }, identities: linked, now }), false);
});

test('hides the prompt when GitHub sign-in is not configured', () => {
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1' }, identities: identities({ available: false, linked: null }), now }), false);
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1' }, identities: identities(null), now }), false);
});

test('hides the prompt during a view-as session or before identities load', () => {
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1', impersonation: { active: true } }, identities: notLinked, now }), false);
  assert.equal(shouldShowGithubMigratePrompt({ user: { id: 'u1' }, identities: null, now }), false);
  assert.equal(shouldShowGithubMigratePrompt({ user: null, identities: notLinked, now }), false);
});

test('dismissing hides the prompt for good', () => {
  const user = { id: 'u1', ...githubMigratePromptUpdate('dismiss', new Date(now)) };
  assert.equal(shouldShowGithubMigratePrompt({ user, identities: notLinked, now: now + 365 * 86400000 }), false);
});

test('snoozing hides the prompt until the snooze ends', () => {
  const user = { id: 'u1', ...githubMigratePromptUpdate('snooze', new Date(now)) };
  const days = GITHUB_MIGRATE_SNOOZE_DAYS * 86400000;
  assert.equal(shouldShowGithubMigratePrompt({ user, identities: notLinked, now: now + days - 1 }), false);
  assert.equal(shouldShowGithubMigratePrompt({ user, identities: notLinked, now: now + days }), true);
});

test('only known actions produce a stored update', () => {
  assert.equal(githubMigratePromptUpdate('nope'), null);
  assert.equal(githubMigratePromptUpdate(undefined), null);
  assert.deepEqual(Object.keys(githubMigratePromptUpdate('dismiss')), ['github_migrate_prompt_dismissed_at']);
  assert.deepEqual(Object.keys(githubMigratePromptUpdate('snooze')), ['github_migrate_prompt_snoozed_until']);
});
