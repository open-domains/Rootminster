import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { pool } from './core/database.js';

const here = dirname(fileURLToPath(import.meta.url));
const sql = await readFile(join(here, 'schema.sql'), 'utf8');

try {
  await pool.query(sql);
  console.log('Database schema is up to date.');
  const { mergeLegacyDiscordModules } = await import('./core/module-settings.js');
  try {
    const discord = await mergeLegacyDiscordModules();
    if (discord.merged.length) console.log(`Merged ${discord.merged.join(', ')} into the Discord module.`);
  } catch (error) {
    // Leave the old settings in place and start anyway; the next migrate retries.
    console.error('Could not merge the old Discord modules into the Discord module:', error.message);
  }
} finally {
  await pool.end();
}
