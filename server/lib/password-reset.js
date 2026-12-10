import { config } from '../core/config.js';
import { pool } from '../core/database.js';
import { sendEmail } from '../core/mail.js';
import { randomToken, sha256 } from '../core/security.js';
import { passwordResetEmail } from '../../shared/email-templates.js';
import { platformName } from './platform-name.js';

// Emails a one-hour reset link to the account. Returns the raw token so
// development builds can show it.
export async function sendPasswordReset(user) {
  const token = randomToken(32);
  await pool.query("INSERT INTO password_resets(user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [user.id, sha256(token)]);
  const resetUrl = `${config.appUrl}/reset-password?token=${encodeURIComponent(token)}`;
  await sendEmail({ to: user.email, ...passwordResetEmail({ platform: await platformName(), resetUrl }) });
  return token;
}
