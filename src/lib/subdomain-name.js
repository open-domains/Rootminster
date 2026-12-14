const NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

// Lower-cases and trims what someone typed, and keeps only the first label so
// pasting "alex.is-cool.dev" checks "alex".
export function normalizeName(value) {
  return String(value || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '').split('.')[0];
}

// The same rules the request form and the public API enforce for one DNS label.
export function nameProblem(name) {
  if (!name) return 'Enter a name to check.';
  if (name.length > 63) return 'Names can be at most 63 characters long.';
  if (!NAME_PATTERN.test(name)) return 'Use lowercase letters, numbers and hyphens only, and do not start or end with a hyphen.';
  return '';
}
