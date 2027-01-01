const crypto = require('crypto');
const db = require('../db');

// The key comes from the Google client secret, so no extra setting is needed. If that secret is
// changed, saved connections can't be read and sellers connect again.
const key = () =>
  crypto
    .createHash('sha256')
    .update(`cc-google-calendar:${process.env.GOOGLE_CLIENT_SECRET}`)
    .digest();

const encrypt = text => {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
};

const decrypt = stored => {
  const raw = Buffer.from(stored, 'base64');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
};

exports.encrypt = encrypt;
exports.decrypt = decrypt;

exports.save = (userId, googleEmail, refreshToken) =>
  db.query(
    `insert into google_calendar_connections (user_id, google_email, refresh_token)
     values ($1, $2, $3)
     on conflict (user_id) do update
       set google_email = $2, refresh_token = $3, connected_at = now()`,
    [userId, googleEmail, encrypt(refreshToken)]
  );

/** @returns {Promise<{ googleEmail: string, refreshToken: string }|null>} */
exports.find = async userId => {
  const { rows } = await db.query(
    'select google_email, refresh_token from google_calendar_connections where user_id = $1',
    [userId]
  );
  if (!rows[0]) return null;
  return { googleEmail: rows[0].google_email, refreshToken: decrypt(rows[0].refresh_token) };
};

exports.remove = userId =>
  db.query('delete from google_calendar_connections where user_id = $1', [userId]);
